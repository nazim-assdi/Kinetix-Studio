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
