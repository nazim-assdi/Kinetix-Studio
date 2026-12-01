import { MotionTrackPoint, TimelineClip } from '../types/editor';
import { evaluateClipTransform, getClipSourceElapsedTime } from './keyframes';

function waitForVideoMetadata(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve, reject) => {
    if (video.readyState >= HTMLMediaElement.HAVE_METADATA) {
      resolve();
      return;
    }
    const onLoaded = () => { cleanup(); resolve(); };
    const onError = () => { cleanup(); reject(new Error('The video source could not be decoded by the browser.')); };
    const cleanup = () => {
      video.removeEventListener('loadedmetadata', onLoaded);
      video.removeEventListener('error', onError);
    };
    video.addEventListener('loadedmetadata', onLoaded, { once: true });
    video.addEventListener('error', onError, { once: true });
    video.load();
  });
}

function seekVideo(video: HTMLVideoElement, time: number): Promise<void> {
  const target = Math.max(0, Math.min(Math.max(0, video.duration - 0.001), time));
  if (Math.abs(video.currentTime - target) < 0.0005 && !video.seeking) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let timeout = 0;
    const cleanup = () => {
      window.clearTimeout(timeout);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
    };
    const onSeeked = () => { cleanup(); resolve(); };
    const onError = () => { cleanup(); reject(new Error('Video frame decode failed during tracking.')); };
    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onError, { once: true });
    timeout = window.setTimeout(() => {
      cleanup();
      reject(new Error('Timed out while decoding a video frame. Try a local MP4/H.264 clip.'));
    }, 8000);
    video.currentTime = target;
  });
}

function toGrayscale(image: ImageData): Float32Array {
  const output = new Float32Array(image.width * image.height);
  const data = image.data;
  for (let i = 0, pixel = 0; i < data.length; i += 4, pixel += 1) {
    output[pixel] = data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722;
  }
  return output;
}

function extractPatch(
  frame: Float32Array,
  width: number,
  height: number,
  centerX: number,
  centerY: number,
  radius: number
): Float32Array | null {
  if (centerX - radius < 0 || centerY - radius < 0 || centerX + radius >= width || centerY + radius >= height) return null;
  const patch: number[] = [];
  for (let y = -radius; y <= radius; y += 2) {
    for (let x = -radius; x <= radius; x += 2) {
      patch.push(frame[(centerY + y) * width + centerX + x]);
    }
  }
  return Float32Array.from(patch);
}

function normalizedCorrelation(template: Float32Array, frame: Float32Array, width: number, centerX: number, centerY: number, radius: number): number {
  const patch = extractPatch(frame, width, Number.MAX_SAFE_INTEGER, centerX, centerY, radius);
  if (!patch || patch.length !== template.length) return -1;
  let meanA = 0;
  let meanB = 0;
  for (let i = 0; i < template.length; i += 1) {
    meanA += template[i];
    meanB += patch[i];
  }
  meanA /= template.length;
  meanB /= patch.length;
  let covariance = 0;
  let varianceA = 0;
  let varianceB = 0;
  for (let i = 0; i < template.length; i += 1) {
    const a = template[i] - meanA;
    const b = patch[i] - meanB;
    covariance += a * b;
    varianceA += a * a;
    varianceB += b * b;
  }
  const denominator = Math.sqrt(varianceA * varianceB);
  return denominator > 0.0001 ? covariance / denominator : -1;
}

/**
 * Track a selected pixel patch through decoded source frames using normalized
 * cross-correlation. Confidence is the measured correlation score, not a preset.
 */
export async function analyzeVideoMotionTrack(
  sourceUrl: string,
  clip: TimelineClip,
  targetX: number,
  targetY: number,
  fps: number,
  compositionWidth: number,
  compositionHeight: number,
  onProgress?: (progress: number) => void
): Promise<MotionTrackPoint[]> {
  if (!sourceUrl) throw new Error('This layer has no decoded video source. Re-import the video file.');
  const video = document.createElement('video');
  video.crossOrigin = 'anonymous';
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;
  video.src = sourceUrl;
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Could not create a video frame reader for motion tracking.');

  try {
    await waitForVideoMetadata(video);
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height || !Number.isFinite(video.duration)) {
      throw new Error('The selected video has no readable frame dimensions or duration.');
    }
    canvas.width = width;
    canvas.height = height;

    const radius = 8;
    const startX = Math.round(Math.max(radius + 2, Math.min(width - radius - 2, width / 2 + targetX)));
    const startY = Math.round(Math.max(radius + 2, Math.min(height - radius - 2, height / 2 + targetY)));
    const base = evaluateClipTransform(clip, clip.start);
    const scaleX = compositionWidth / width;
    const scaleY = compositionHeight / height;
    const stepSeconds = Math.max(2 / Math.max(1, fps), 0.08, clip.duration / 480);
    const sampleCount = Math.min(480, Math.max(1, Math.floor(clip.duration / stepSeconds)));
    const points: MotionTrackPoint[] = [];

    const sourceTimeAt = (localTime: number) => {
      const elapsedSourceTime = getClipSourceElapsedTime(clip, localTime);
      const clipSourceOffset = clip.reversed
        ? Math.max(0, clip.duration - elapsedSourceTime)
        : elapsedSourceTime;
      return clip.sourceIn + clipSourceOffset;
    };
    const frameAt = async (localTime: number) => {
      const sourceTime = sourceTimeAt(localTime);
      if (sourceTime >= video.duration) return null;
      await seekVideo(video, sourceTime);
      context.drawImage(video, 0, 0, width, height);
      return toGrayscale(context.getImageData(0, 0, width, height));
    };

    const firstFrame = await frameAt(0);
    if (!firstFrame) throw new Error('The clip starts beyond the source video duration.');
    let template = extractPatch(firstFrame, width, height, startX, startY, radius);
    if (!template) throw new Error('The selected track point is too close to the video edge. Move the point toward the center.');
    let lastX = startX;
    let lastY = startY;
    const toProjectPoint = (x: number, y: number, time: number, confidence: number): MotionTrackPoint => {
      const localX = base.x + (x - startX) * scaleX;
      const localY = base.y + (y - startY) * scaleY;
      return {
        time,
        x: Number(localX.toFixed(2)),
        y: Number(localY.toFixed(2)),
        confidence: Number(Math.max(0, Math.min(1, confidence)).toFixed(4)),
      };
    };
    points.push(toProjectPoint(startX, startY, 0, 1));

    onProgress?.(0);
    for (let index = 1; index <= sampleCount; index += 1) {
      const localTime = Math.min(clip.duration, index * stepSeconds);
      const frame = await frameAt(localTime);
      if (!frame) break;
      let bestScore = -1;
      let bestX = lastX;
      let bestY = lastY;
      const searchRadius = 40;
      for (let y = Math.max(radius + 1, lastY - searchRadius); y <= Math.min(height - radius - 2, lastY + searchRadius); y += 2) {
        for (let x = Math.max(radius + 1, lastX - searchRadius); x <= Math.min(width - radius - 2, lastX + searchRadius); x += 2) {
          const score = normalizedCorrelation(template, frame, width, x, y, radius);
          if (score > bestScore) {
            bestScore = score;
            bestX = x;
            bestY = y;
          }
        }
      }
      if (bestScore < 0.25) {
        throw new Error('The tracked feature was lost near ' + localTime.toFixed(2) + 's (correlation ' + bestScore.toFixed(2) + '). Choose a higher-contrast point and try again.');
      }
      lastX = bestX;
      lastY = bestY;
      points.push(toProjectPoint(lastX, lastY, localTime, bestScore));
      if (index % 3 === 0 || index === sampleCount) onProgress?.(index / sampleCount);
      // Slowly adapt the template to modest scale/lighting changes without
      // replacing it wholesale, which limits long-term drift.
      if (index % 5 === 0) {
        const fresh = extractPatch(frame, width, height, lastX, lastY, radius);
        if (fresh && fresh.length === template.length) {
          for (let patchIndex = 0; patchIndex < template.length; patchIndex += 1) {
            template[patchIndex] = template[patchIndex] * 0.85 + fresh[patchIndex] * 0.15;
          }
        }
      }
    }

    if (points.length < 2) throw new Error('The selected clip is too short to track.');
    return points;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Motion tracking failed.';
    if (/tainted|cross-origin|security/i.test(message)) {
      throw new Error('This remote video blocks frame access (CORS). Import it as a local media file and retry.');
    }
    throw error;
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** @deprecated Use analyzeVideoMotionTrack with an actual source video. */
export function analyzeMotionTrack(
  _clip: TimelineClip,
  _targetX: number,
  _targetY: number,
  _fps = 30
): MotionTrackPoint[] {
  return [];
}

/**
 * Bakes tracked points into smooth x/y keyframes on any target overlay clip (Text, Shape, HUD, Null).
 */
export function applyTrackPointsToTargetClip(
  targetClip: TimelineClip,
  points: MotionTrackPoint[]
): TimelineClip {
  if (points.length === 0) return targetClip;
  const idBase = `${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;

  return {
    ...targetClip,
    keyframes: {
      ...targetClip.keyframes,
      x: points.map((pt, idx) => ({
        id: `kf_trx_${idBase}_${idx}`,
        time: Math.min(targetClip.duration, pt.time),
        value: pt.x,
        easing: 'linear',
      })),
      y: points.map((pt, idx) => ({
        id: `kf_try_${idBase}_${idx}`,
        time: Math.min(targetClip.duration, pt.time),
        value: pt.y,
        easing: 'linear',
      })),
    },
  };
}
