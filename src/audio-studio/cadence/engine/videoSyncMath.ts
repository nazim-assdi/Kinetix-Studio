import type { SmpteFps, VideoHitpoint } from '../types/daw';

/**
 * Formats seconds into SMPTE Timecode HH:MM:SS:FF for 23.976, 24, 25, 30, or 60 fps.
 */
export function formatSmpteTimecode(seconds: number, fps: SmpteFps): string {
  const safeSec = Math.max(0, seconds);
  const nominalFps = fps === 23.976 ? 24 : Math.round(fps);
  const totalFrames = Math.floor(safeSec * fps + 1e-6);

  const ff = totalFrames % nominalFps;
  const totalWholeSeconds = Math.floor(totalFrames / nominalFps);
  const ss = totalWholeSeconds % 60;
  const mm = Math.floor(totalWholeSeconds / 60) % 60;
  const hh = Math.floor(totalWholeSeconds / 3600);

  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}:${String(ff).padStart(2, '0')}`;
}

export function timeToFrameIndex(seconds: number, fps: SmpteFps): number {
  return Math.max(0, Math.round(seconds * fps));
}

export function frameIndexToTime(frameIndex: number, fps: SmpteFps): number {
  return Math.max(0, frameIndex / fps);
}

/**
 * Computes audio-vs-video clock drift in milliseconds given audio sample clock
 * and decoded video presentation timestamp (PTS).
 */
export function computeAudioVideoDriftMs(
  audioSamplesElapsed: number,
  sampleRate: number,
  videoPtsSec: number
): number {
  const audioClockSec = audioSamplesElapsed / Math.max(1, sampleRate);
  return (audioClockSec - videoPtsSec) * 1000;
}

/**
 * Pure Computer Vision Auto-Hitpoint Detector:
 * Analyzes per-frame mean luma / motion delta series (0..1) and detects
 * scene cuts and high-impact frames, enforcing a minimum debounce window.
 */
export function detectVideoHitpoints(
  frameEnergyDeltas: number[],
  fps: SmpteFps,
  threshold = 0.28,
  minSpacingSec = 0.45
): VideoHitpoint[] {
  const hitpoints: VideoHitpoint[] = [];
  let lastHitSec = -minSpacingSec;

  for (let i = 1; i < frameEnergyDeltas.length; i++) {
    const delta = Math.abs(frameEnergyDeltas[i]);
    const timeSec = frameIndexToTime(i, fps);
    if (delta >= threshold && timeSec - lastHitSec >= minSpacingSec) {
      const isSceneCut = delta >= threshold * 1.45;
      hitpoints.push({
        id: `hp-${i}`,
        timeSec: Number(timeSec.toFixed(3)),
        frameNumber: i,
        confidence: Math.min(1, Number((delta / Math.max(0.01, threshold * 1.6)).toFixed(2))),
        label: isSceneCut ? `Scene Cut @ F${i}` : `Visual Impact @ F${i}`,
        type: isSceneCut ? 'scene-cut' : 'impact',
      });
      lastHitSec = timeSec;
    }
  }

  return hitpoints;
}
