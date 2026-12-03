import * as MP4Box from 'mp4box';
import {
  HardwareVideoDecoderSession,
  type DecodedVideoFrameLike,
  type EncodedVideoChunkLike,
  type HardwareVideoDecoderConfig,
} from './videoDecoder';

interface Mp4Sample {
  cts: number;
  dts: number;
  duration: number;
  is_sync: boolean;
  number: number;
  timescale: number;
  data?: Uint8Array | ArrayBuffer;
}

interface Mp4TrackInfo {
  id: number;
  codec: string;
  duration?: number;
  timescale?: number;
  track_width?: number;
  track_height?: number;
  video?: { width: number; height: number };
}

interface Mp4MovieInfo {
  videoTracks?: Mp4TrackInfo[];
  duration?: number;
  timescale?: number;
}

interface Mp4WritableBox {
  write(stream: unknown): void;
}

interface Mp4SampleEntry {
  avcC?: Mp4WritableBox;
  hvcC?: Mp4WritableBox;
  vpcC?: Mp4WritableBox;
  av1C?: Mp4WritableBox;
}

interface Mp4TrackBox {
  mdia?: {
    minf?: {
      stbl?: {
        stsd?: { entries?: Mp4SampleEntry[] };
      };
    };
  };
}

interface Mp4File {
  onReady?: (info: Mp4MovieInfo) => void;
  onSamples?: (trackId: number, user: unknown, samples: Mp4Sample[]) => void;
  onError?: (module: string, message: string) => void;
  appendBuffer(buffer: ArrayBuffer & { fileStart: number }): number;
  flush(): void;
  start(): void;
  setExtractionOptions(trackId: number, user: unknown, options: { nbSamples: number }): void;
  releaseUsedSamples(trackId: number, sampleNumber: number): void;
  getTrackById(trackId: number): Mp4TrackBox;
}

interface Mp4DataStream {
  buffer: ArrayBuffer;
}

interface Mp4BoxApi {
  createFile(keepMdatData?: boolean): Mp4File;
  DataStream: new (buffer?: ArrayBuffer | number, byteOffset?: number, endianness?: number) => Mp4DataStream;
  Endianness: { BIG_ENDIAN: number };
}

export interface DemuxedVideoSample extends EncodedVideoChunkLike {
  presentationTimeUs: number;
  decodeTimeUs: number;
  sampleNumber: number;
}

export type DecodedVideoFrameSource = CanvasImageSource & DecodedVideoFrameLike;

/** Find a random-access sample and include enough decode-order lookahead for B-frame reordering. */
export function selectKeyframeAlignedSamples(
  samples: DemuxedVideoSample[],
  targetTimeUs: number,
  reorderLookahead = 16,
): DemuxedVideoSample[] {
  if (samples.length === 0) return [];
  const target = Math.max(0, targetTimeUs);
  let targetIndex = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let index = 0; index < samples.length; index++) {
    const distance = Math.abs(samples[index].presentationTimeUs - target);
    if (distance < bestDistance) {
      bestDistance = distance;
      targetIndex = index;
    }
  }

  let keyframeIndex = -1;
  for (let index = targetIndex; index >= 0; index--) {
    if (samples[index].type === 'key') {
      keyframeIndex = index;
      break;
    }
  }
  if (keyframeIndex < 0) {
    keyframeIndex = samples.findIndex((sample) => sample.type === 'key');
  }
  if (keyframeIndex < 0) {
    throw new Error('The MP4 video track has no random-access/keyframe sample.');
  }

  const end = Math.min(samples.length, Math.max(targetIndex + 1, keyframeIndex + 1) + Math.max(0, reorderLookahead));
  return samples.slice(keyframeIndex, end);
}

function copySampleBytes(data: Uint8Array | ArrayBuffer): Uint8Array {
  return data instanceof ArrayBuffer ? new Uint8Array(data.slice(0)) : data.slice();
}

function extractDecoderDescription(file: Mp4File, trackId: number): ArrayBuffer | undefined {
  const track = file.getTrackById(trackId);
  const entries = track.mdia?.minf?.stbl?.stsd?.entries ?? [];
  const entry = entries.find((candidate) => candidate.avcC || candidate.hvcC || candidate.vpcC || candidate.av1C);
  const configBox = entry?.avcC ?? entry?.hvcC ?? entry?.vpcC ?? entry?.av1C;
  if (!configBox) return undefined;

  const api = MP4Box as unknown as Mp4BoxApi;
  const stream = new api.DataStream(undefined, 0, api.Endianness.BIG_ENDIAN);
  configBox.write(stream);
  // WebCodecs expects the codec configuration record, not its 8-byte MP4 box header.
  return new Uint8Array(stream.buffer, 8).slice().buffer;
}

/**
 * Full-file ISO-BMFF demuxer for accurate MP4 timeline scrubbing.
 * The source is capped because MP4Box retains sample bytes for random access;
 * large or unsupported files continue through the existing HTMLVideoElement path.
 */
export class Mp4VideoDemuxer {
  static readonly MAX_FILE_BYTES = 256 * 1024 * 1024;

  readonly config: HardwareVideoDecoderConfig;
  readonly durationSeconds: number;
  readonly samples: DemuxedVideoSample[];

  private constructor(
    config: HardwareVideoDecoderConfig,
    durationSeconds: number,
    samples: DemuxedVideoSample[],
  ) {
    this.config = config;
    this.durationSeconds = durationSeconds;
    this.samples = samples;
  }

  static async open(blob: Blob): Promise<Mp4VideoDemuxer> {
    if (blob.size < 16) throw new Error('The selected MP4 file is empty or truncated.');
    if (blob.size > Mp4VideoDemuxer.MAX_FILE_BYTES) {
      throw new Error('WebCodecs MP4 scrubbing is limited to 256 MB; use the standard video playback path for this file.');
    }

    const api = MP4Box as unknown as Mp4BoxApi;
    const parser = api.createFile(true);
    const samples: DemuxedVideoSample[] = [];
    let config: HardwareVideoDecoderConfig | null = null;
    let durationSeconds = 0;
    let selectedTrackId = 0;

    let resolveReady!: () => void;
    let rejectReady!: (error: Error) => void;
    const ready = new Promise<void>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });

    parser.onError = (module, message) => rejectReady(new Error(`${module}: ${message}`));
    parser.onSamples = (trackId, _user, batch) => {
      if (trackId !== selectedTrackId) return;
      for (const sample of batch) {
        if (!sample.data || sample.timescale <= 0) continue;
        const data = copySampleBytes(sample.data);
        const presentationTimeUs = Math.round((sample.cts * 1_000_000) / sample.timescale);
        const decodeTimeUs = Math.round((sample.dts * 1_000_000) / sample.timescale);
        samples.push({
          type: sample.is_sync ? 'key' : 'delta',
          timestamp: presentationTimeUs,
          duration: Math.max(1, Math.round((sample.duration * 1_000_000) / sample.timescale)),
          data,
          presentationTimeUs,
          decodeTimeUs,
          sampleNumber: sample.number,
        });
      }
      const lastSample = batch[batch.length - 1];
      if (lastSample && Number.isFinite(lastSample.number)) {
        // Samples are copied above, so MP4Box can release its retained mdat buffers.
        parser.releaseUsedSamples(trackId, lastSample.number + 1);
      }
    };
    parser.onReady = (info) => {
      try {
        const track = info.videoTracks?.[0];
        if (!track) throw new Error('The MP4 file does not contain a video track.');
        selectedTrackId = track.id;
        const width = track.video?.width ?? track.track_width ?? 0;
        const height = track.video?.height ?? track.track_height ?? 0;
        if (width < 1 || height < 1) throw new Error('The MP4 video track has invalid dimensions.');
        const description = extractDecoderDescription(parser, track.id);
        config = {
          codec: track.codec.startsWith('vp08') ? 'vp8' : track.codec,
          codedWidth: width,
          codedHeight: height,
          description,
          optimizeForLatency: true,
        };
        const trackScale = track.timescale ?? info.timescale ?? 1;
        durationSeconds = track.duration && trackScale > 0
          ? track.duration / trackScale
          : info.duration && info.timescale
            ? info.duration / info.timescale
            : 0;
        parser.setExtractionOptions(track.id, null, { nbSamples: 256 });
        parser.start();
        resolveReady();
      } catch (error) {
        rejectReady(error instanceof Error ? error : new Error(String(error)));
      }
    };

    try {
      const input = await blob.arrayBuffer();
      (input as ArrayBuffer & { fileStart: number }).fileStart = 0;
      parser.appendBuffer(input as ArrayBuffer & { fileStart: number });
      parser.flush();
      await ready;
    } catch (error) {
      throw error instanceof Error ? error : new Error(String(error));
    }

    if (!config) throw new Error('Could not read the MP4 video decoder configuration.');
    if (samples.length === 0) throw new Error('No decodable video samples were found in this MP4 file.');
    if (!samples.some((sample) => sample.type === 'key')) {
      throw new Error('The MP4 video track contains no random-access/keyframe sample.');
    }
    return new Mp4VideoDemuxer(config, durationSeconds, samples);
  }

  getKeyframeStartIndex(targetTimeSeconds: number): number {
    if (!Number.isFinite(targetTimeSeconds) || targetTimeSeconds < 0) {
      throw new Error('Timeline seek time must be a non-negative finite number.');
    }
    if (this.samples.length === 0) return -1;
    const targetUs = Math.round(Math.min(targetTimeSeconds, this.durationSeconds || targetTimeSeconds) * 1_000_000);
    let targetIndex = 0;
    let distance = Number.POSITIVE_INFINITY;
    for (let index = 0; index < this.samples.length; index++) {
      const nextDistance = Math.abs(this.samples[index].presentationTimeUs - targetUs);
      if (nextDistance < distance) {
        targetIndex = index;
        distance = nextDistance;
      }
    }
    for (let index = targetIndex; index >= 0; index--) {
      if (this.samples[index].type === 'key') return index;
    }
    return this.samples.findIndex((sample) => sample.type === 'key');
  }

  getKeyframeAlignedChunks(targetTimeSeconds: number): DemuxedVideoSample[] {
    if (!Number.isFinite(targetTimeSeconds) || targetTimeSeconds < 0) {
      throw new Error('Timeline seek time must be a non-negative finite number.');
    }
    const targetUs = Math.round(Math.min(targetTimeSeconds, this.durationSeconds || targetTimeSeconds) * 1_000_000);
    return selectKeyframeAlignedSamples(this.samples, targetUs);
  }

  /** Decode a single accurately sought VideoFrame, starting from the preceding keyframe. */
  async decodeFrameAt(targetTimeSeconds: number): Promise<DecodedVideoFrameSource> {
    const targetUs = Math.round(Math.max(0, targetTimeSeconds) * 1_000_000);
    const chunks = this.getKeyframeAlignedChunks(targetTimeSeconds);
    const frameState: { best: DecodedVideoFrameSource | null } = { best: null };
    let decodeError: Error | null = null;
    const decoder = await HardwareVideoDecoderSession.create(this.config, {
      onFrame: (frame) => {
        const candidate = frame as unknown as DecodedVideoFrameSource;
        if (frame.timestamp <= targetUs && (!frameState.best || frame.timestamp > frameState.best.timestamp)) {
          frameState.best?.close();
          frameState.best = candidate;
        } else {
          frame.close();
        }
      },
      onError: (error) => { decodeError = error; },
    });

    try {
      await decoder.decodeAll(chunks);
      if (decodeError) throw decodeError;
      if (!frameState.best) {
        throw new Error('The WebCodecs decoder did not output a frame at or before the requested timeline position.');
      }
      return frameState.best;
    } catch (error) {
      frameState.best?.close();
      throw error instanceof Error ? error : new Error(String(error));
    } finally {
      decoder.close();
    }
  }
}


/**
 * Persistent WebCodecs playback session for a single imported MP4 source.
 * It decodes forward in bounded batches, retains a few output VideoFrames,
 * and restarts from a preceding random-access sample when the playhead seeks.
 */
export class Mp4VideoPlaybackSession {
  private decoder: HardwareVideoDecoderSession | null = null;
  private decoderPromise: Promise<void> | null = null;
  private readonly frames = new Map<number, DecodedVideoFrameSource>();
  private nextSampleIndex = 0;
  private generation = 0;
  private closed = false;
  private pumping = false;
  private lastTargetUs = -1;
  private pendingTargetUs = 0;
  private decodeError: Error | null = null;

  private constructor(
    private readonly demuxer: Mp4VideoDemuxer,
    private readonly onFrameReady?: () => void,
    private readonly onDecodeError?: (error: Error) => void,
  ) {}

  static create(
    demuxer: Mp4VideoDemuxer,
    onFrameReady?: () => void,
    onDecodeError?: (error: Error) => void,
  ): Mp4VideoPlaybackSession {
    return new Mp4VideoPlaybackSession(demuxer, onFrameReady, onDecodeError);
  }

  private clearFrames(): void {
    for (const frame of this.frames.values()) frame.close();
    this.frames.clear();
  }

  private restartAt(targetUs: number): void {
    if (this.closed) return;
    const startIndex = this.demuxer.getKeyframeStartIndex(targetUs / 1_000_000);
    if (startIndex < 0) {
      const error = new Error('No keyframe is available for this WebCodecs playback seek.');
      this.decodeError = error;
      this.onDecodeError?.(error);
      return;
    }

    const generation = ++this.generation;
    this.decoder?.close();
    this.decoder = null;
    this.clearFrames();
    this.nextSampleIndex = startIndex;
    this.lastTargetUs = targetUs;
    this.pendingTargetUs = targetUs;
    this.decodeError = null;

    this.decoderPromise = HardwareVideoDecoderSession.create(this.demuxer.config, {
      onFrame: (frame) => {
        if (this.closed || generation !== this.generation) {
          frame.close();
          return;
        }
        const output = frame as unknown as DecodedVideoFrameSource;
        const existing = this.frames.get(frame.timestamp);
        existing?.close();
        this.frames.set(frame.timestamp, output);
        this.trimFrames(this.pendingTargetUs);
        this.onFrameReady?.();
      },
      onError: (error) => {
        if (generation !== this.generation || this.closed) return;
        this.decodeError = error;
        this.onDecodeError?.(error);
      },
    }).then((decoder) => {
      if (this.closed || generation !== this.generation) {
        decoder.close();
        return;
      }
      this.decoder = decoder;
      this.pumpTo(this.pendingTargetUs);
    }).catch((error) => {
      if (generation !== this.generation || this.closed) return;
      this.decodeError = error instanceof Error ? error : new Error(String(error));
      this.onDecodeError?.(this.decodeError);
    });
  }

  private trimFrames(targetUs: number): void {
    const timestamps = [...this.frames.keys()].sort((a, b) => a - b);
    for (const timestamp of timestamps) {
      if (timestamp < targetUs - 350_000 && this.frames.size > 2) {
        this.frames.get(timestamp)?.close();
        this.frames.delete(timestamp);
      }
    }
    while (this.frames.size > 5) {
      const oldest = [...this.frames.keys()].sort((a, b) => a - b)[0];
      if (oldest === undefined) break;
      this.frames.get(oldest)?.close();
      this.frames.delete(oldest);
    }
  }

  private pumpTo(targetUs: number): void {
    if (this.closed || this.pumping || !this.decoder || this.decodeError) return;
    this.pumping = true;
    try {
      const decodeUntilUs = targetUs + 900_000;
      while (
        this.nextSampleIndex < this.demuxer.samples.length &&
        this.decoder.queuedFrames < 8
      ) {
        const sample = this.demuxer.samples[this.nextSampleIndex];
        // MP4 samples remain in decode order; keep feeding until a short
        // presentation-time lookahead has entered the hardware decoder.
        if (sample.decodeTimeUs > decodeUntilUs) break;
        this.decoder.decode(sample);
        this.nextSampleIndex += 1;
      }
    } catch (error) {
      this.decodeError = error instanceof Error ? error : new Error(String(error));
      this.onDecodeError?.(this.decodeError);
    } finally {
      this.pumping = false;
    }
  }

  requestFrame(targetTimeSeconds: number, isPlaying: boolean, playbackRate = 1): DecodedVideoFrameSource | null {
    if (this.closed || !Number.isFinite(targetTimeSeconds) || targetTimeSeconds < 0) return null;
    const targetUs = Math.round(targetTimeSeconds * 1_000_000);
    const seekDistance = this.lastTargetUs < 0 ? Number.POSITIVE_INFINITY : targetUs - this.lastTargetUs;
    const shouldRestart = !this.decoderPromise ||
      seekDistance < -120_000 ||
      seekDistance > 1_800_000 ||
      (this.decodeError !== null);

    this.pendingTargetUs = targetUs;
    if (shouldRestart) {
      this.restartAt(targetUs);
    } else {
      this.pumpTo(targetUs + Math.max(0, Math.min(8, playbackRate)) * 250_000);
    }
    this.lastTargetUs = targetUs;

    const timestamps = [...this.frames.keys()].sort((a, b) => a - b);
    let selected: number | null = null;
    for (const timestamp of timestamps) {
      if (timestamp <= targetUs) selected = timestamp;
      else break;
    }
    if (selected === null && timestamps.length > 0) selected = timestamps[0];
    this.trimFrames(targetUs);
    return selected === null ? null : this.frames.get(selected) ?? null;
  }

  get error(): Error | null {
    return this.decodeError;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.generation += 1;
    this.decoder?.close();
    this.decoder = null;
    this.clearFrames();
  }
}
