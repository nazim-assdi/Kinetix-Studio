/**
 * CPU keying primitives shared by preview, offline rendering and the visual test suite.
 * Chroma matching uses hue/saturation distance so exposure variation on a screen
 * is less destructive than a raw RGB threshold. RGB mode remains available for
 * exact sampled colors; luma mode is used by the dedicated Luma Key effect.
 */
export type KeyingKind = 'chroma' | 'luma';

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const clamp01 = (value: number) => clamp(value, 0, 1);
const smoothstep = (edge0: number, edge1: number, value: number) => {
  const t = clamp01((value - edge0) / Math.max(1e-6, edge1 - edge0));
  return t * t * (3 - 2 * t);
};

function hueToRgb(hue: number): [number, number, number] {
  const h = ((hue % 360) + 360) % 360;
  const chroma = 255;
  const x = chroma * (1 - Math.abs((h / 60) % 2 - 1));
  if (h < 60) return [chroma, x, 0];
  if (h < 120) return [x, chroma, 0];
  if (h < 180) return [0, chroma, x];
  if (h < 240) return [0, x, chroma];
  if (h < 300) return [x, 0, chroma];
  return [chroma, 0, x];
}

function rgbToHsv(r: number, g: number, b: number): { hue: number; saturation: number; value: number } {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const delta = max - min;
  let hue = 0;
  if (delta > 1e-6) {
    if (max === rn) hue = 60 * (((gn - bn) / delta) % 6);
    else if (max === gn) hue = 60 * ((bn - rn) / delta + 2);
    else hue = 60 * ((rn - gn) / delta + 4);
  }
  if (hue < 0) hue += 360;
  return { hue, saturation: max <= 1e-6 ? 0 : delta / max, value: max };
}

function hueDistance(a: number, b: number): number {
  return Math.abs(((a - b + 540) % 360) - 180);
}

function getKeyColor(params: Record<string, number>): [number, number, number] {
  if ((params.customColor ?? 0) >= 0.5) {
    return [
      clamp(params.keyRed ?? 0, 0, 255),
      clamp(params.keyGreen ?? 255, 0, 255),
      clamp(params.keyBlue ?? 0, 0, 255),
    ];
  }
  return hueToRgb(params.hueTarget ?? 120);
}

function shapeAlpha(alpha: number, params: Record<string, number>): number {
  let result = clamp01(alpha);
  const blackClip = clamp(params.blackClip ?? 0, 0, 99.5) / 100;
  const whiteClip = clamp(params.whiteClip ?? 100, blackClip + 0.5, 100) / 100;
  if (result <= blackClip) result = 0;
  else if (result >= whiteClip) result = 1;
  else result = (result - blackClip) / (whiteClip - blackClip);
  const contrast = clamp(params.alphaContrast ?? 100, 0, 300) / 100;
  const bias = clamp(params.alphaBias ?? 0, -100, 100) / 100;
  result = clamp01((result - 0.5) * contrast + 0.5 + bias * 0.5);
  const gamma = clamp(params.alphaGamma ?? 1, 0.1, 4);
  return clamp01(Math.pow(result, 1 / gamma));
}

function despillPixel(
  r: number,
  g: number,
  b: number,
  keyHue: number,
  amount: number,
  edgeWeight: number
): [number, number, number] {
  if (amount <= 0 || edgeWeight <= 0) return [r, g, b];
  const hsv = rgbToHsv(r, g, b);
  const hueMask = 1 - smoothstep(24, 92, hueDistance(hsv.hue, keyHue));
  const blend = clamp01((amount / 100) * edgeWeight * hueMask * clamp01(hsv.saturation * 1.4));
  if (blend <= 1e-5) return [r, g, b];
  const luma = r * 0.2126 + g * 0.7152 + b * 0.0722;
  return [
    r + (luma - r) * blend,
    g + (luma - g) * blend,
    b + (luma - b) * blend,
  ];
}

/** Mutates ImageData RGBA in place and preserves its source alpha in the unkeyed foreground. */
export function applyKeyingToPixels(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  params: Record<string, number>,
  kind: KeyingKind = 'chroma'
): void {
  const pixelCount = Math.min(Math.floor(data.length / 4), Math.max(0, width * height));
  if (pixelCount === 0) return;
  const original = new Uint8ClampedArray(data);
  const alpha = new Float32Array(pixelCount);
  const keyColor = getKeyColor(params);
  const keyHsv = rgbToHsv(keyColor[0], keyColor[1], keyColor[2]);
  const mode = Math.round(params.mode ?? 0);
  const similarity = clamp(params.tolerance ?? 42, 0, kind === 'luma' ? 255 : mode === 1 ? 441 : 180);
  const softness = Math.max(0.1, clamp(params.softness ?? 16, 0, kind === 'luma' ? 255 : 100));
  // Balance controls how much of the selected screen-colour spill amount is applied.
  const spillBalance = clamp(params.spillBalance ?? 50, 0, 100) / 100;
  const spillAmount = kind === 'luma' ? 0 : clamp(params.spillSuppression ?? 68, 0, 100) * spillBalance;
  const edgeDecontaminate = kind === 'luma' ? 0 : clamp(params.edgeDecontaminate ?? 35, 0, 100);
  const threshold = clamp(params.threshold ?? 32, 0, 255);
  const keySide = Math.round(params.keySide ?? 0);

  for (let pixel = 0; pixel < pixelCount; pixel++) {
    const i = pixel * 4;
    const r = original[i], g = original[i + 1], b = original[i + 2];
    const sourceAlpha = original[i + 3] / 255;
    if (sourceAlpha <= 0) { alpha[pixel] = 0; continue; }
    let keyedAmount = 0;
    const luma = r * 0.2126 + g * 0.7152 + b * 0.0722;
    if (kind === 'luma') {
      keyedAmount = keySide === 1
        ? smoothstep(threshold - softness, threshold + softness, luma)
        : 1 - smoothstep(threshold - softness, threshold + softness, luma);
    } else if (mode === 1) {
      const distance = Math.hypot(r - keyColor[0], g - keyColor[1], b - keyColor[2]);
      keyedAmount = 1 - smoothstep(similarity, similarity + softness, distance);
    } else {
      const hsv = rgbToHsv(r, g, b);
      const distance = hueDistance(hsv.hue, keyHsv.hue) + Math.max(0, keyHsv.saturation - hsv.saturation) * 55;
      keyedAmount = 1 - smoothstep(similarity, similarity + softness, distance);
    }
    const shapedAlpha = shapeAlpha(sourceAlpha * (1 - keyedAmount), params);
    alpha[pixel] = shapedAlpha;
    if (spillAmount > 0 && kind === 'chroma') {
      const edgeWeight = clamp01((1 - shapedAlpha) * 0.72 + (edgeDecontaminate / 100) * 0.28);
      const [nr, ng, nb] = despillPixel(r, g, b, keyHsv.hue, spillAmount, edgeWeight);
      data[i] = nr; data[i + 1] = ng; data[i + 2] = nb;
    }
  }

  // Real spatial matte choke: repeated 3x3 erosion (positive) or dilation (negative).
  // Radius is capped at four pixels to keep CPU cost predictable on long-form footage.
  const choke = clamp(params.matteChoke ?? 0, -40, 40);
  if (Math.abs(choke) > 0.01 && width > 1 && height > 1) {
    const passes = Math.max(1, Math.min(4, Math.ceil(Math.abs(choke) / 10)));
    const influence = Math.abs(choke) / 40;
    const dilate = choke < 0;
    const originalAlpha = new Float32Array(alpha);
    let current = new Float32Array(alpha);
    let next = new Float32Array(pixelCount);
    for (let pass = 0; pass < passes; pass++) {
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const pixel = y * width + x;
          if (pixel >= pixelCount) continue;
          let value = dilate ? 0 : 1;
          for (let oy = -1; oy <= 1; oy++) {
            const sy = clamp(y + oy, 0, height - 1);
            for (let ox = -1; ox <= 1; ox++) {
              const sx = clamp(x + ox, 0, width - 1);
              const sample = current[sy * width + sx];
              value = dilate ? Math.max(value, sample) : Math.min(value, sample);
            }
          }
          next[pixel] = value;
        }
      }
      const swap = current;
      current = next;
      next = swap;
    }
    for (let pixel = 0; pixel < pixelCount; pixel++) {
      alpha[pixel] = originalAlpha[pixel] * (1 - influence) + current[pixel] * influence;
    }
  }

  const feather = clamp(params.edgeFeather ?? 0, 0, 100) / 100;
  if (feather > 0 && width > 1 && height > 1) {
    const softened = new Float32Array(alpha);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const pixel = y * width + x;
        if (pixel >= pixelCount) continue;
        const left = y * width + Math.max(0, x - 1);
        const right = y * width + Math.min(width - 1, x + 1);
        const up = Math.max(0, y - 1) * width + x;
        const down = Math.min(height - 1, y + 1) * width + x;
        const average = (alpha[pixel] * 2 + alpha[left] + alpha[right] + alpha[up] + alpha[down]) / 6;
        softened[pixel] = alpha[pixel] * (1 - feather * 0.35) + average * feather * 0.35;
      }
    }
    alpha.set(softened);
  }
  for (let pixel = 0; pixel < pixelCount; pixel++) data[pixel * 4 + 3] = Math.round(clamp01(alpha[pixel]) * 255);
}

/** Neutralises selected screen-colour contamination without changing alpha or luminance. */
export function applySpillSuppressToPixels(
  output: Uint8ClampedArray,
  source: Uint8ClampedArray,
  params: Record<string, number>
): void {
  const keyHue = params.hueTarget ?? 120;
  const amount = clamp(params.amount ?? 70, 0, 100) / 100;
  const threshold = clamp(params.threshold ?? 18, 0, 100) / 100;
  const edgeProtect = clamp(params.edgeProtect ?? 55, 0, 100) / 100;
  const pixelCount = Math.min(Math.floor(output.length / 4), Math.floor(source.length / 4));
  for (let pixel = 0; pixel < pixelCount; pixel++) {
    const i = pixel * 4;
    const r = source[i], g = source[i + 1], b = source[i + 2];
    const hsv = rgbToHsv(r, g, b);
    const hueMask = 1 - smoothstep(24, 92, hueDistance(hsv.hue, keyHue));
    const saturationMask = smoothstep(threshold, Math.min(1, threshold + 0.28), hsv.saturation);
    const alpha = source[i + 3] / 255;
    const blend = clamp01(amount * hueMask * saturationMask * (1 - alpha * edgeProtect * 0.8));
    const luma = r * 0.2126 + g * 0.7152 + b * 0.0722;
    output[i] = r + (luma - r) * blend;
    output[i + 1] = g + (luma - g) * blend;
    output[i + 2] = b + (luma - b) * blend;
    output[i + 3] = source[i + 3];
  }
}
