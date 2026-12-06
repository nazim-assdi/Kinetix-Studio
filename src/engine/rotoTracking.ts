import type { RotoBrushSeed } from '../types/editor';
import { segmentRotoSubject } from './rotoBrush';

export interface RotoPropagationResult {
  width: number;
  height: number;
  alpha: Uint8Array;
  confidence: number;
  foregroundSeeds: RotoBrushSeed[];
  backgroundSeeds: RotoBrushSeed[];
}

interface GrayFrame {
  width: number;
  height: number;
  data: Uint8Array;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

function resizeRgba(source: Uint8ClampedArray, sourceWidth: number, sourceHeight: number, width: number, height: number): Uint8ClampedArray {
  const output = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(sourceHeight - 1, Math.floor((y + 0.5) * sourceHeight / height));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(sourceWidth - 1, Math.floor((x + 0.5) * sourceWidth / width));
      const from = (sy * sourceWidth + sx) * 4;
      const to = (y * width + x) * 4;
      output[to] = source[from];
      output[to + 1] = source[from + 1];
      output[to + 2] = source[from + 2];
      output[to + 3] = source[from + 3];
    }
  }
  return output;
}

function resizeAlpha(source: Uint8Array, sourceWidth: number, sourceHeight: number, width: number, height: number): Uint8Array {
  const output = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(sourceHeight - 1, Math.floor((y + 0.5) * sourceHeight / height));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(sourceWidth - 1, Math.floor((x + 0.5) * sourceWidth / width));
      output[y * width + x] = source[sy * sourceWidth + sx] ?? 0;
    }
  }
  return output;
}

function toGray(rgba: Uint8ClampedArray, width: number, height: number): GrayFrame {
  const data = new Uint8Array(width * height);
  for (let index = 0; index < data.length; index++) {
    const offset = index * 4;
    data[index] = Math.round(rgba[offset] * 0.299 + rgba[offset + 1] * 0.587 + rgba[offset + 2] * 0.114);
  }
  return { width, height, data };
}

function patchCorrelation(a: GrayFrame, b: GrayFrame, ax: number, ay: number, bx: number, by: number, radius: number): number {
  const samples = (radius * 2 + 1) ** 2;
  let sumA = 0, sumB = 0, sumAA = 0, sumBB = 0, sumAB = 0;
  for (let oy = -radius; oy <= radius; oy++) {
    for (let ox = -radius; ox <= radius; ox++) {
      const va = a.data[(ay + oy) * a.width + ax + ox];
      const vb = b.data[(by + oy) * b.width + bx + ox];
      sumA += va; sumB += vb; sumAA += va * va; sumBB += vb * vb; sumAB += va * vb;
    }
  }
  const varianceA = sumAA - sumA * sumA / samples;
  const varianceB = sumBB - sumB * sumB / samples;
  if (varianceA < 28 || varianceB < 28) return -1;
  const covariance = sumAB - sumA * sumB / samples;
  return covariance / Math.sqrt(varianceA * varianceB);
}

function collectSeeds(alpha: Uint8Array, width: number, height: number, foreground: boolean): RotoBrushSeed[] {
  const seeds: RotoBrushSeed[] = [];
  const spacing = Math.max(5, Math.round(Math.min(width, height) / 14));
  const threshold = foreground ? 218 : 24;
  for (let y = spacing; y < height - spacing; y += spacing) {
    for (let x = spacing; x < width - spacing; x += spacing) {
      const value = alpha[y * width + x];
      if (foreground ? value >= threshold : value <= threshold) {
        seeds.push({ x: x / Math.max(1, width - 1), y: y / Math.max(1, height - 1) });
        if (seeds.length >= 12) return seeds;
      }
    }
  }
  if (seeds.length < 3) {
    const wanted = foreground ? 255 : 0;
    const candidates: Array<{ x: number; y: number; score: number }> = [];
    for (let y = 2; y < height - 2; y += 3) {
      for (let x = 2; x < width - 2; x += 3) {
        const value = alpha[y * width + x];
        const score = foreground ? value : 255 - value;
        if (score > wanted - 48) candidates.push({ x, y, score });
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    for (const point of candidates) {
      if (seeds.every((seed) => Math.hypot(seed.x * width - point.x, seed.y * height - point.y) > spacing * 1.5)) {
        seeds.push({ x: point.x / Math.max(1, width - 1), y: point.y / Math.max(1, height - 1) });
        if (seeds.length >= 6) break;
      }
    }
  }
  return seeds;
}

/**
 * Propagates a roto matte from the previous decoded frame to the next.
 * A compact backward block-matching optical-flow field warps the alpha mask.
 * Low-confidence frames are selectively refined with the existing seeded graph cut.
 */
export function propagateRotoMatteFrame(
  previousRgba: Uint8ClampedArray,
  currentRgba: Uint8ClampedArray,
  frameWidth: number,
  frameHeight: number,
  previousAlpha: Uint8Array,
  previousMaskWidth: number,
  previousMaskHeight: number,
  maxDimension = 192
): RotoPropagationResult {
  if (frameWidth < 8 || frameHeight < 8 || previousRgba.length < frameWidth * frameHeight * 4 || currentRgba.length < frameWidth * frameHeight * 4) {
    throw new Error('Roto tracking needs two readable consecutive video frames.');
  }
  if (previousAlpha.length < previousMaskWidth * previousMaskHeight) {
    throw new Error('The previous Roto Brush matte is incomplete.');
  }

  const scale = Math.min(1, clamp(maxDimension, 96, 256) / Math.max(frameWidth, frameHeight), Math.sqrt(18000 / (frameWidth * frameHeight)));
  const width = Math.max(24, Math.round(frameWidth * scale));
  const height = Math.max(24, Math.round(frameHeight * scale));
  const previousSmall = resizeRgba(previousRgba, frameWidth, frameHeight, width, height);
  const currentSmall = resizeRgba(currentRgba, frameWidth, frameHeight, width, height);
  const previousMask = resizeAlpha(previousAlpha, previousMaskWidth, previousMaskHeight, width, height);
  const previousGray = toGray(previousSmall, width, height);
  const currentGray = toGray(currentSmall, width, height);

  const radius = 2;
  // Wider adaptive search handles faster subject motion on the compact analysis frame.
  const search = Math.max(12, Math.min(20, Math.round(Math.min(width, height) * 0.14)));
  const gridStep = 8;
  const gridStart = radius + 1;
  const gridWidth = Math.max(2, Math.ceil((width - gridStart * 2) / gridStep) + 1);
  const gridHeight = Math.max(2, Math.ceil((height - gridStart * 2) / gridStep) + 1);
  const flowX = new Float32Array(gridWidth * gridHeight);
  const flowY = new Float32Array(gridWidth * gridHeight);
  const flowConfidence = new Float32Array(gridWidth * gridHeight);

  for (let gy = 0; gy < gridHeight; gy++) {
    const y = Math.min(height - radius - 1, gridStart + gy * gridStep);
    for (let gx = 0; gx < gridWidth; gx++) {
      const x = Math.min(width - radius - 1, gridStart + gx * gridStep);
      let bestScore = -1, secondBestScore = -1;
      let bestX = x, bestY = y;
      for (let py = Math.max(radius, y - search); py <= Math.min(height - radius - 1, y + search); py++) {
        for (let px = Math.max(radius, x - search); px <= Math.min(width - radius - 1, x + search); px++) {
          const score = patchCorrelation(currentGray, previousGray, x, y, px, py, radius);
          if (score > bestScore) { secondBestScore = bestScore; bestScore = score; bestX = px; bestY = py; }
          else if (score > secondBestScore) secondBestScore = score;
        }
      }
      const index = gy * gridWidth + gx;
      const reverseScore = bestScore >= 0.22
        ? patchCorrelation(previousGray, currentGray, bestX, bestY, x, y, radius)
        : -1;
      const consistency = reverseScore >= 0.18 ? clamp((reverseScore - 0.08) / 0.82, 0, 1) : 0.08;
      const uniqueness = secondBestScore >= 0 ? clamp((bestScore - secondBestScore + 0.035) / 0.24, 0.25, 1) : 1;
      const confidence = bestScore >= 0.22 ? clamp((bestScore - 0.12) / 0.78, 0, 1) * consistency * uniqueness : 0.05;
      flowX[index] = bestScore >= 0.22 && consistency > 0.2 ? bestX - x : 0;
      flowY[index] = bestScore >= 0.22 && consistency > 0.2 ? bestY - y : 0;
      flowConfidence[index] = confidence;
    }
  }

  const alpha = new Uint8Array(width * height);
  const sampleAlpha = (x: number, y: number): number => {
    const px = clamp(x, 0, width - 1), py = clamp(y, 0, height - 1);
    const x0 = Math.floor(px), y0 = Math.floor(py);
    const x1 = Math.min(width - 1, x0 + 1), y1 = Math.min(height - 1, y0 + 1);
    const tx = px - x0, ty = py - y0;
    const a = previousMask[y0 * width + x0] * (1 - tx) + previousMask[y0 * width + x1] * tx;
    const b = previousMask[y1 * width + x0] * (1 - tx) + previousMask[y1 * width + x1] * tx;
    return Math.round(a * (1 - ty) + b * ty);
  };

  for (let y = 0; y < height; y++) {
    const gy = clamp((y - gridStart) / gridStep, 0, gridHeight - 1);
    const gy0 = Math.floor(gy), gy1 = Math.min(gridHeight - 1, gy0 + 1), ty = gy - gy0;
    for (let x = 0; x < width; x++) {
      const gx = clamp((x - gridStart) / gridStep, 0, gridWidth - 1);
      const gx0 = Math.floor(gx), gx1 = Math.min(gridWidth - 1, gx0 + 1), tx = gx - gx0;
      const i00 = gy0 * gridWidth + gx0, i10 = gy0 * gridWidth + gx1;
      const i01 = gy1 * gridWidth + gx0, i11 = gy1 * gridWidth + gx1;
      const dx0 = flowX[i00] * (1 - tx) + flowX[i10] * tx;
      const dx1 = flowX[i01] * (1 - tx) + flowX[i11] * tx;
      const dy0 = flowY[i00] * (1 - tx) + flowY[i10] * tx;
      const dy1 = flowY[i01] * (1 - tx) + flowY[i11] * tx;
      const dx = dx0 * (1 - ty) + dx1 * ty;
      const dy = dy0 * (1 - ty) + dy1 * ty;
      alpha[y * width + x] = sampleAlpha(x + dx, y + dy);
    }
  }

  let foregroundSeeds = collectSeeds(alpha, width, height, true);
  let backgroundSeeds = collectSeeds(alpha, width, height, false);
  // Evaluate tracking quality over the subject region, not across the entire background.
  let confidenceSum = 0, confidenceCount = 0;
  for (let gy = 0; gy < gridHeight; gy++) {
    const y = Math.min(height - radius - 1, gridStart + gy * gridStep);
    for (let gx = 0; gx < gridWidth; gx++) {
      const x = Math.min(width - radius - 1, gridStart + gx * gridStep);
      const index = gy * gridWidth + gx;
      if (sampleAlpha(x + flowX[index], y + flowY[index]) > 48) {
        confidenceSum += flowConfidence[index];
        confidenceCount++;
      }
    }
  }
  const confidence = confidenceCount > 0
    ? confidenceSum / confidenceCount
    : flowConfidence.reduce((sum, value) => sum + value, 0) / Math.max(1, flowConfidence.length);
  const foregroundRatio = alpha.reduce((sum, value) => sum + (value > 127 ? 1 : 0), 0) / alpha.length;

  // Re-run the bounded graph-cut only when tracking is uncertain or the matte collapses.
  if ((confidence < 0.42 || foregroundSeeds.length < 3 || foregroundRatio < 0.002 || foregroundRatio > 0.985) && foregroundSeeds.length > 0) {
    try {
      const refined = segmentRotoSubject(currentSmall, width, height, {
        foregroundSeeds,
        backgroundSeeds,
        maxDimension: 192,
        maxPixels: 18000,
        iterations: 1,
      });
      const refinedRatio = refined.reduce((sum, value) => sum + (value > 127 ? 1 : 0), 0) / refined.length;
      if (refinedRatio > 0.002 && refinedRatio < 0.985) {
        alpha.set(refined);
        foregroundSeeds = collectSeeds(alpha, width, height, true);
        backgroundSeeds = collectSeeds(alpha, width, height, false);
      }
    } catch {
      // Keep the flow-warped matte when a low-confidence refinement cannot be solved.
    }
  }

  return { width, height, alpha, confidence, foregroundSeeds, backgroundSeeds };
}
