import type { TimelineClip, TimelineTrack } from '../types/editor';
import { evaluateClipTransform, getClipSourceElapsedTime, getClipSpeedAtLocalTime } from '../engine/keyframes';
import { shouldPlayAudioLayer } from '../engine/layerSwitches';

const SAMPLE_RATE = 48_000;

function getOfflineContext(channels: number, length: number, sampleRate: number): OfflineAudioContext {
  const Context = window.OfflineAudioContext ||
    (window as Window & { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  if (!Context) throw new Error('Offline audio rendering is not supported by this runtime.');
  return new Context(channels, length, sampleRate);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Maps a clip-local render interval to the corresponding range in the decoded
 * source buffer. Reversed buffers are physically reversed before scheduling,
 * so their offset is measured from the original interval's upper source bound.
 */
export function getClipAudioSourceWindow(
  clip: TimelineClip,
  bufferDuration: number,
  clipLocalStart: number,
  clipLocalEnd: number,
): { sourceOffset: number; sourceDuration: number } {
  const safeBufferDuration = Number.isFinite(bufferDuration) ? Math.max(0, bufferDuration) : 0;
  const clipDuration = Number.isFinite(clip.duration) ? Math.max(0, clip.duration) : 0;
  if (safeBufferDuration <= 0 || clipDuration <= 0) return { sourceOffset: 0, sourceDuration: 0 };

  const localStart = clamp(clipLocalStart, 0, clipDuration);
  const localEnd = clamp(clipLocalEnd, localStart, clipDuration);
  const elapsedStart = getClipSourceElapsedTime(clip, localStart);
  const elapsedEnd = getClipSourceElapsedTime(clip, localEnd);
  const sourceIn = Number.isFinite(clip.sourceIn) ? Math.max(0, clip.sourceIn) : 0;

  const sourceStart = clamp(sourceIn + elapsedStart, 0, safeBufferDuration);
  const sourceEnd = clamp(sourceIn + elapsedEnd, sourceStart, safeBufferDuration);
  const sourceDuration = Math.max(0, sourceEnd - sourceStart);
  const sourceOffset = clip.reversed
    ? Math.max(0, safeBufferDuration - sourceEnd)
    : sourceStart;

  return { sourceOffset, sourceDuration };
}

function makeReversedBuffer(context: OfflineAudioContext, input: AudioBuffer): AudioBuffer {
  const output = context.createBuffer(input.numberOfChannels, input.length, input.sampleRate);
  for (let channel = 0; channel < input.numberOfChannels; channel++) {
    const source = input.getChannelData(channel);
    const target = output.getChannelData(channel);
    for (let i = 0, j = source.length - 1; i < source.length; i++, j--) target[i] = source[j];
  }
  return output;
}

/**
 * Offline, timeline-accurate PCM mixer used by the native FFmpeg export path.
 * The result is interleaved stereo Float32 PCM at 48 kHz (little-endian).
 */
export async function renderTimelineAudioPcm(options: {
  clips: TimelineClip[];
  tracks: TimelineTrack[];
  startSec: number;
  endSec: number;
  fps: number;
  onProgress?: (completed: number, total: number) => void;
  /** Desktop file paths keyed by ProjectAsset id; used when Chromium cannot decode the container codec. */
  sourcePathsByAssetId?: Record<string, string>;
}): Promise<Float32Array> {
  const duration = Math.max(0.05, options.endSec - options.startSec);
  const frameCount = Math.ceil(duration * SAMPLE_RATE);
  const context = getOfflineContext(2, frameCount, SAMPLE_RATE);
  const master = context.createDynamicsCompressor();
  master.threshold.value = -2;
  master.knee.value = 4;
  master.ratio.value = 8;
  master.attack.value = 0.003;
  master.release.value = 0.18;
  master.connect(context.destination);

  const hasSoloTrack = options.tracks.some((track) => track.solo);
  const audible = options.clips.filter((clip) =>
    shouldPlayAudioLayer(clip, options.clips) &&
    Boolean(clip.src) &&
    clip.duration > 0 &&
    options.tracks.some((track) => track.id === clip.trackId && !track.muted && (!hasSoloTrack || track.solo)) &&
    clip.start < options.endSec &&
    clip.start + clip.duration > options.startSec
  );
  const decoded = new Map<string, Promise<AudioBuffer | null>>();
  const sampleStep = 1 / Math.max(24, Math.min(60, options.fps || 30));

  for (let clipIndex = 0; clipIndex < audible.length; clipIndex++) {
    const clip = audible[clipIndex];
    const track = options.tracks.find((item) => item.id === clip.trackId);
    if (!track) continue;
    try {
      let decodeTask = decoded.get(clip.src!);
      if (!decodeTask) {
        decodeTask = (async () => {
          try {
            const response = await fetch(clip.src!);
            if (!response.ok) throw new Error(`Media request failed (${response.status}).`);
            const bytes = await response.arrayBuffer();
            return await context.decodeAudioData(bytes.slice(0));
          } catch (browserDecodeError) {
            const sourcePath = options.sourcePathsByAssetId?.[clip.assetId];
            const nativeDecode = window.kinetixDesktop?.decodeAudioFile;
            if (!sourcePath || !nativeDecode) throw browserDecodeError;

            // Chromium may play a video while decodeAudioData rejects the same
            // container (for example, an MP4 with an unsupported audio codec).
            // Use the desktop's bundled FFmpeg to decode the original file.
            const nativePcm = await nativeDecode(sourcePath);
            if (!nativePcm) return null; // A valid video with no audio stream.
            if (nativePcm.sampleRate !== SAMPLE_RATE || nativePcm.channelCount !== 2 ||
                nativePcm.samples.length < 2 || nativePcm.samples.length % 2 !== 0) {
              throw new Error('FFmpeg returned an incompatible audio buffer; expected 48 kHz stereo Float32 PCM.');
            }
            const frameLength = nativePcm.samples.length / 2;
            const decodedBuffer = context.createBuffer(2, frameLength, SAMPLE_RATE);
            const left = new Float32Array(frameLength);
            const right = new Float32Array(frameLength);
            for (let frame = 0, sample = 0; frame < frameLength; frame++, sample += 2) {
              left[frame] = nativePcm.samples[sample];
              right[frame] = nativePcm.samples[sample + 1];
            }
            decodedBuffer.copyToChannel(left, 0);
            decodedBuffer.copyToChannel(right, 1);
            return decodedBuffer;
          }
        })();
        decoded.set(clip.src!, decodeTask);
      }
      let buffer: AudioBuffer | null;
      try {
        buffer = await decodeTask;
      } catch (decodeError) {
        // Many video files contain no audio track. Those clips contribute silence;
        // a dedicated audio clip failing to decode is a genuine project error.
        if (clip.kind === 'video') continue;
        throw decodeError;
      }
      if (!buffer) continue;
      if (clip.reversed) buffer = makeReversedBuffer(context, buffer);

      const timelineStart = Math.max(options.startSec, clip.start);
      const timelineEnd = Math.min(options.endSec, clip.start + clip.duration);
      const clipLocalStart = Math.max(0, timelineStart - clip.start);
      const clipLocalEnd = Math.max(clipLocalStart, timelineEnd - clip.start);
      const renderAt = timelineStart - options.startSec;
      const sourceWindow = getClipAudioSourceWindow(clip, buffer.duration, clipLocalStart, clipLocalEnd);
      if (sourceWindow.sourceDuration <= 0) continue;

      const source = context.createBufferSource();
      source.buffer = buffer;
      const firstSpeed = clamp(getClipSpeedAtLocalTime(clip, clipLocalStart), 0.1, 8);
      source.playbackRate.setValueAtTime(firstSpeed, renderAt);
      if (clip.speedRamp?.length) {
        for (let t = clipLocalStart; t <= clipLocalEnd; t += sampleStep) {
          const at = Math.max(0, clip.start + t - options.startSec);
          source.playbackRate.setValueAtTime(
            clamp(getClipSpeedAtLocalTime(clip, t), 0.1, 8),
            at
          );
        }
      }

      const rumble = context.createBiquadFilter();
      rumble.type = 'highpass';
      const noiseReduction = clamp(clip.noiseReduction ?? 0, 0, 100);
      rumble.frequency.value = noiseReduction > 0 ? 30 + noiseReduction * 0.9 : 25;
      rumble.Q.value = 0.7;

      const low = context.createBiquadFilter();
      low.type = 'lowshelf';
      low.frequency.value = 120;
      low.gain.value = track.eqLow ?? 0;
      const mid = context.createBiquadFilter();
      mid.type = 'peaking';
      mid.frequency.value = 1000;
      mid.Q.value = 1;
      mid.gain.value = track.eqMid ?? 0;
      const high = context.createBiquadFilter();
      high.type = 'highshelf';
      high.frequency.value = 6000;
      high.gain.value = track.eqHigh ?? 0;

      const trackCompressor = context.createDynamicsCompressor();
      trackCompressor.threshold.value = track.compressor ? -20 : 0;
      trackCompressor.ratio.value = track.compressor ? 4 : 1;
      const pan = context.createStereoPanner();
      pan.pan.value = clamp(track.pan ?? 0, -1, 1);
      const gain = context.createGain();

      source.connect(rumble);
      rumble.connect(low);
      low.connect(mid);
      mid.connect(high);
      high.connect(trackCompressor);
      trackCompressor.connect(pan);
      pan.connect(gain);
      gain.connect(master);

      const baseLevel = Math.pow(10, clamp(track.volumeDb ?? 0, -60, 12) / 20);
      const steps = Math.max(1, Math.ceil((timelineEnd - timelineStart) / sampleStep));
      for (let step = 0; step <= steps; step++) {
        const localTime = Math.min(clipLocalEnd, clipLocalStart + step * sampleStep);
        const timelineTime = clip.start + localTime;
        const at = Math.max(0, timelineTime - options.startSec);
        const transformed = evaluateClipTransform(clip, timelineTime);
        const animatedVolume = transformed.volume ?? clip.volume;
        let level = (clamp(animatedVolume, 0, 200) / 100) * baseLevel;
        if (clip.fadeIn > 0) level *= clamp(localTime / clip.fadeIn, 0, 1);
        if (clip.fadeOut > 0) level *= clamp((clip.duration - localTime) / clip.fadeOut, 0, 1);

        const voiceoverDuck = audible.reduce((duck, voice) => {
          if (!voice.isVoiceover || voice.duckingEnabled === false) return duck;
          const voiceTrack = options.tracks.find((item) => item.id === voice.trackId);
          const active = timelineTime >= voice.start &&
            timelineTime < voice.start + voice.duration &&
            voiceTrack && !voiceTrack.muted && (!hasSoloTrack || voiceTrack.solo);
          return active ? Math.max(duck, voice.duckingAmount ?? 12) : duck;
        }, 0);
        if (!clip.isVoiceover && voiceoverDuck > 0) level *= Math.pow(10, -voiceoverDuck / 20);
        gain.gain.setValueAtTime(clamp(level, 0, 1.8), at);
      }

      source.start(renderAt, sourceWindow.sourceOffset, sourceWindow.sourceDuration);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`Could not render audio from "${clip.name}": ${detail}`);
    }
    options.onProgress?.(clipIndex + 1, audible.length);
  }

  const rendered = await context.startRendering();
  const left = rendered.getChannelData(0);
  const right = rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : left;
  const interleaved = new Float32Array(rendered.length * 2);
  for (let i = 0, out = 0; i < rendered.length; i++, out += 2) {
    interleaved[out] = left[i];
    interleaved[out + 1] = right[i];
  }
  return interleaved;
}
