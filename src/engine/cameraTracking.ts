import type { CameraTrackPoint, CameraTrackSolution, MotionTrackPoint } from '../types/editor';

interface GrayFrame {
  width: number;
  height: number;
  data: Uint8Array;
}
interface FeaturePair {
  before: { x: number; y: number };
  after: { x: number; y: number };
  confidence: number;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

async function seekVideo(video: HTMLVideoElement, time: number): Promise<void> {
  if (!Number.isFinite(video.duration) || video.duration <= 0) throw new Error('The source video duration is unavailable.');
  const target = clamp(time, 0, Math.max(0, video.duration - 0.001));
  if (Math.abs(video.currentTime - target) < 0.008 && video.readyState >= 2) return;
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
      if (error) reject(error); else resolve();
    };
    const onSeeked = () => finish();
    const onError = () => finish(new Error('Could not decode a frame from the source video.'));
    const timer = window.setTimeout(() => finish(new Error('Timed out while seeking the source video.')), 5000);
    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onError, { once: true });
    video.currentTime = target;
  });
}

function readGrayFrame(video: HTMLVideoElement, canvas: HTMLCanvasElement): GrayFrame {
  const sourceWidth = Math.max(1, video.videoWidth);
  const sourceHeight = Math.max(1, video.videoHeight);
  const scale = Math.min(1, 256 / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(48, Math.round(sourceWidth * scale));
  const height = Math.max(32, Math.round(sourceHeight * scale));
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Could not create a tracking canvas.');
  context.drawImage(video, 0, 0, width, height);
  const pixels = context.getImageData(0, 0, width, height).data;
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i++) {
    const offset = i * 4;
    gray[i] = Math.round(pixels[offset] * 0.299 + pixels[offset + 1] * 0.587 + pixels[offset + 2] * 0.114);
  }
  return { width, height, data: gray };
}

function detectFeatures(frame: GrayFrame, limit = 40): Array<{ x: number; y: number; score: number }> {
  const candidates: Array<{ x: number; y: number; score: number }> = [];
  for (let y = 6; y < frame.height - 6; y += 2) {
    for (let x = 6; x < frame.width - 6; x += 2) {
      const at = (px: number, py: number) => frame.data[py * frame.width + px];
      const gx = at(x + 1, y) - at(x - 1, y);
      const gy = at(x, y + 1) - at(x, y - 1);
      const d1 = at(x + 1, y + 1) - at(x - 1, y - 1);
      const d2 = at(x + 1, y - 1) - at(x - 1, y + 1);
      const score = Math.min(Math.abs(gx), Math.abs(gy)) + 0.35 * (Math.abs(d1) + Math.abs(d2));
      if (score > 18) candidates.push({ x, y, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const selected: Array<{ x: number; y: number; score: number }> = [];
  for (const candidate of candidates) {
    if (selected.every((point) => Math.hypot(point.x - candidate.x, point.y - candidate.y) >= 9)) {
      selected.push(candidate);
      if (selected.length >= limit) break;
    }
  }
  return selected;
}

function matchPatch(previous: GrayFrame, current: GrayFrame, point: { x: number; y: number }, radius = 2, search = 10): FeaturePair | null {
  const x0 = Math.round(point.x), y0 = Math.round(point.y);
  if (x0 < radius || y0 < radius || x0 >= previous.width - radius || y0 >= previous.height - radius) return null;
  const patch: number[] = [];
  for (let oy = -radius; oy <= radius; oy++) {
    for (let ox = -radius; ox <= radius; ox++) patch.push(previous.data[(y0 + oy) * previous.width + x0 + ox]);
  }
  const n = patch.length;
  const meanA = patch.reduce((sum, value) => sum + value, 0) / n;
  const varianceA = patch.reduce((sum, value) => sum + (value - meanA) ** 2, 0);
  if (varianceA < 20) return null;

  let bestScore = -1;
  let best: { x: number; y: number } | null = null;
  for (let y = Math.max(radius, y0 - search); y <= Math.min(current.height - radius - 1, y0 + search); y++) {
    for (let x = Math.max(radius, x0 - search); x <= Math.min(current.width - radius - 1, x0 + search); x++) {
      let sumB = 0, sumBB = 0, sumAB = 0;
      let index = 0;
      for (let oy = -radius; oy <= radius; oy++) {
        for (let ox = -radius; ox <= radius; ox++) {
          const b = current.data[(y + oy) * current.width + x + ox];
          sumB += b; sumBB += b * b; sumAB += patch[index++] * b;
        }
      }
      const varianceB = sumBB - (sumB * sumB) / n;
      if (varianceB < 20) continue;
      const covariance = sumAB - (meanA * sumB);
      const score = covariance / Math.sqrt(varianceA * varianceB);
      if (score > bestScore) { bestScore = score; best = { x, y }; }
    }
  }
  return best && bestScore >= 0.36 ? { before: point, after: best, confidence: clamp((bestScore + 1) / 2, 0, 1) } : null;
}

function sampleTimes(duration: number, fps: number, maxSamples = 150): number[] {
  const count = Math.max(2, Math.min(maxSamples, Math.ceil(duration * 5) + 1));
  const step = duration / (count - 1);
  const frameStep = 1 / Math.max(1, fps);
  return Array.from({ length: count }, (_, index) => Math.min(duration, Math.round(index * step / frameStep) * frameStep));
}

async function prepareVideo(video: HTMLVideoElement): Promise<void> {
  if (video.readyState >= 1 && video.videoWidth > 0) return;
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => { cleanup(); reject(new Error('Timed out while loading source video metadata.')); }, 12000);
    const onReady = () => { cleanup(); resolve(); };
    const onError = () => { cleanup(); reject(new Error('The selected source video could not be decoded.')); };
    const cleanup = () => {
      window.clearTimeout(timer);
      video.removeEventListener('loadedmetadata', onReady);
      video.removeEventListener('error', onError);
    };
    video.addEventListener('loadedmetadata', onReady, { once: true });
    video.addEventListener('error', onError, { once: true });
    video.load();
  });
}

export async function trackVideoPoint(
  video: HTMLVideoElement,
  sourceIn: number,
  duration: number,
  fps: number,
  compositionWidth: number,
  compositionHeight: number,
  offsetX: number,
  offsetY: number,
  onProgress?: (value: number) => void
): Promise<MotionTrackPoint[]> {
  await prepareVideo(video);
  if (!video.videoWidth || !video.videoHeight) throw new Error('Source video has no decodable frame size.');
  const originalTime = video.currentTime;
  const canvas = document.createElement('canvas');
  const times = sampleTimes(Math.max(0.1, Math.min(duration, video.duration - sourceIn)), fps, 150);
  const points: MotionTrackPoint[] = [];
  try {
    await seekVideo(video, sourceIn + times[0]);
    let previous = readGrayFrame(video, canvas);
    const sampleScaleX = previous.width / compositionWidth;
    const sampleScaleY = previous.height / compositionHeight;
    let point = {
      x: previous.width / 2 + offsetX * sampleScaleX,
      y: previous.height / 2 + offsetY * sampleScaleY,
    };
    const templateInitial = matchPatch(previous, previous, point, 2, 0);
    void templateInitial;
    points.push({ time: times[0], x: offsetX, y: offsetY, confidence: 1 });
    for (let index = 1; index < times.length; index++) {
      await seekVideo(video, sourceIn + times[index]);
      const current = readGrayFrame(video, canvas);
      const match = matchPatch(previous, current, point, 2, 12);
      if (match) {
        point = match.after;
        points.push({
          time: times[index],
          x: Number(((point.x - current.width / 2) / sampleScaleX).toFixed(2)),
          y: Number(((point.y - current.height / 2) / sampleScaleY).toFixed(2)),
          confidence: Number(match.confidence.toFixed(3)),
        });
      }
      previous = current;
      onProgress?.(index / Math.max(1, times.length - 1));
    }
  } finally {
    await seekVideo(video, originalTime).catch(() => undefined);
  }
  if (points.length < 2) throw new Error('The track point was lost. Choose a more detailed, high-contrast feature and try again.');
  return points;
}

export async function solveVideoCameraMotion(
  video: HTMLVideoElement,
  sourceIn: number,
  duration: number,
  fps: number,
  focalLength = 35,
  fovDegrees = 54,
  onProgress?: (value: number) => void
): Promise<CameraTrackSolution> {
  await prepareVideo(video);
  if (!video.videoWidth || !video.videoHeight) throw new Error('Source video has no decodable frame size.');
  const originalTime = video.currentTime;
  const canvas = document.createElement('canvas');
  const times = sampleTimes(Math.max(0.1, Math.min(duration, video.duration - sourceIn)), fps, 150);
  const points: CameraTrackPoint[] = [];
  const sourceWidth = video.videoWidth, sourceHeight = video.videoHeight;
  const assumedSceneDepth = Math.max(250, focalLength * 42);
  const fov = clamp(fovDegrees, 10, 140) * Math.PI / 180;
  let cameraX = 0, cameraY = 0, cameraZ = 0;
  let rotationX = 0, rotationY = 0, rotationZ = 0;
  try {
    await seekVideo(video, sourceIn + times[0]);
    let previous = readGrayFrame(video, canvas);
    let features = detectFeatures(previous, 40);
    if (features.length < 6) throw new Error('Not enough image detail for camera tracking. Choose a textured frame.');
    points.push({ time: times[0], x: 0, y: 0, z: 0, rotationX: 0, rotationY: 0, rotation: 0, confidence: 1 });

    for (let index = 1; index < times.length; index++) {
      await seekVideo(video, sourceIn + times[index]);
      const current = readGrayFrame(video, canvas);
      const pairs = features.map((feature) => matchPatch(previous, current, feature, 2, 12)).filter((pair): pair is FeaturePair => pair !== null);
      if (pairs.length >= 6) {
        const meanBefore = pairs.reduce((sum, pair) => ({ x: sum.x + pair.before.x / pairs.length, y: sum.y + pair.before.y / pairs.length }), { x: 0, y: 0 });
        const meanAfter = pairs.reduce((sum, pair) => ({ x: sum.x + pair.after.x / pairs.length, y: sum.y + pair.after.y / pairs.length }), { x: 0, y: 0 });
        let dot = 0, cross = 0, denom = 0;
        for (const pair of pairs) {
          const ax = pair.before.x - meanBefore.x, ay = pair.before.y - meanBefore.y;
          const bx = pair.after.x - meanAfter.x, by = pair.after.y - meanAfter.y;
          dot += ax * bx + ay * by;
          cross += ax * by - ay * bx;
          denom += ax * ax + ay * ay;
        }
        const a = denom > 1 ? dot / denom : 1;
        const b = denom > 1 ? cross / denom : 0;
        const scale = clamp(Math.hypot(a, b), 0.8, 1.25);
        const angle = Math.atan2(b, a);
        const translateX = meanAfter.x - (a * meanBefore.x - b * meanBefore.y);
        const translateY = meanAfter.y - (b * meanBefore.x + a * meanBefore.y);
        const pixelScale = sourceWidth / current.width;
        const fx = current.width / (2 * Math.tan(fov / 2));
        const fy = fx * current.height / current.width;
        const confidence = pairs.reduce((sum, pair) => sum + pair.confidence, 0) / pairs.length;
        const frameDelta = Math.max(0.001, times[index] - times[index - 1]);
        const damp = Math.min(1, frameDelta * 8);
        cameraX += (-translateX * pixelScale * assumedSceneDepth / fx) * damp;
        cameraY += (translateY * pixelScale * assumedSceneDepth / fy) * damp;
        cameraZ += (assumedSceneDepth * (1 / scale - 1)) * damp;
        rotationY += (-Math.atan2(translateX, fx) * 180 / Math.PI) * damp;
        rotationX += (Math.atan2(translateY, fy) * 180 / Math.PI) * damp;
        rotationZ += (-angle * 180 / Math.PI) * damp;
        points.push({
          time: times[index],
          x: Number(cameraX.toFixed(3)),
          y: Number(cameraY.toFixed(3)),
          z: Number(cameraZ.toFixed(3)),
          rotationX: Number(rotationX.toFixed(4)),
          rotationY: Number(rotationY.toFixed(4)),
          rotation: Number(rotationZ.toFixed(4)),
          confidence: Number(confidence.toFixed(3)),
        });
      } else if (points.length) {
        const last = points[points.length - 1];
        points.push({ ...last, time: times[index], confidence: 0 });
      }
      previous = current;
      features = pairs.length >= 6
        ? pairs.map((pair) => ({ ...pair.after, score: pair.confidence }))
        : detectFeatures(current, 40);
      if (features.length < 6) features = detectFeatures(current, 40);
      onProgress?.(index / Math.max(1, times.length - 1));
    }
  } finally {
    await seekVideo(video, originalTime).catch(() => undefined);
  }
  if (points.length < 2 || points.filter((point) => point.confidence > 0).length < 2) {
    throw new Error('Camera solve failed. Use a clip with visible, static background features and less motion blur.');
  }
  return { points, sourceWidth, sourceHeight, focalLength, solvedAt: new Date().toISOString() };
}
