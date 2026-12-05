import type { ContentAwareFillSettings } from '../types/editor';

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Fast-marching style RGB inpainting for an explicitly selected region.
 * It propagates edge colors inward and blends nearby samples to avoid leaving a
 * transparent hole. Work is capped to a preview-sized crop so it remains usable
 * on ordinary desktop hardware.
 */
export function inpaintRgba(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  mask: Uint8Array,
  quality: ContentAwareFillSettings['quality'] = 'standard'
): Uint8ClampedArray {
  if (pixels.length !== width * height * 4 || mask.length !== width * height) {
    throw new Error('Inpaint buffer dimensions do not match.');
  }
  const output = new Uint8ClampedArray(pixels);
  const known = new Uint8Array(width * height);
  let remaining = 0;
  for (let i = 0; i < known.length; i++) {
    known[i] = mask[i] ? 0 : 1;
    if (mask[i]) remaining++;
  }
  if (!remaining) return output;

  const radius = quality === 'high' ? 5 : quality === 'fast' ? 2 : 3;
  const maxPasses = Math.min(Math.max(width, height), quality === 'high' ? 640 : quality === 'fast' ? 160 : 320);
  const nextFrontier = new Int32Array(frontier.length);

  const read = (index: number, channel: number) => output[index * 4 + channel];
  for (let pass = 0; pass < maxPasses && remaining > 0; pass++) {
    let frontierCount = 0;
    const yStart = Math.max(0, 0);
    for (let y = yStart; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const index = y * width + x;
        if (known[index]) continue;
        let sumWeight = 0;
        const sums = [0, 0, 0, 0];
        let samples = 0;
        for (let oy = -radius; oy <= radius; oy++) {
          const sy = y + oy;
          if (sy < 0 || sy >= height) continue;
          for (let ox = -radius; ox <= radius; ox++) {
            if (!ox && !oy) continue;
            const sx = x + ox;
            if (sx < 0 || sx >= width) continue;
            const neighbor = sy * width + sx;
            if (!known[neighbor]) continue;
            const distance = Math.hypot(ox, oy);
            const weight = 1 / (distance * distance + 0.65);
            sumWeight += weight;
            for (let channel = 0; channel < 4; channel++) sums[channel] += read(neighbor, channel) * weight;
            samples++;
          }
        }
        if (samples < 2 || sumWeight <= 0) continue;
        if (frontierCount < nextFrontier.length) nextFrontier[frontierCount++] = index;
        // Temporarily store the estimated value. It is committed after the scan
        // so pixels in the same wave do not bias their neighbours.
        const base = index * 4;
        for (let channel = 0; channel < 4; channel++) {
          output[base + channel] = Math.round(sums[channel] / sumWeight);
        }
      }
    }
    if (!frontierCount) break;
    for (let i = 0; i < frontierCount; i++) {
      const index = nextFrontier[i];
      known[index] = 1;
      remaining--;
    }
  }
  return output;
}

export function applyContentAwareFill(
  canvas: HTMLCanvasElement,
  settings: ContentAwareFillSettings
): void {
  if (!settings.enabled || canvas.width < 4 || canvas.height < 4) return;
  const centerX = clamp(settings.x, 0, 100) / 100 * canvas.width;
  const centerY = clamp(settings.y, 0, 100) / 100 * canvas.height;
  const regionWidth = clamp(settings.width, 1, 100) / 100 * canvas.width;
  const regionHeight = clamp(settings.height, 1, 100) / 100 * canvas.height;
  const padding = Math.max(24, Math.max(regionWidth, regionHeight) * 0.75);
  const left = Math.max(0, Math.floor(centerX - regionWidth / 2 - padding));
  const top = Math.max(0, Math.floor(centerY - regionHeight / 2 - padding));
  const right = Math.min(canvas.width, Math.ceil(centerX + regionWidth / 2 + padding));
  const bottom = Math.min(canvas.height, Math.ceil(centerY + regionHeight / 2 + padding));
  const cropWidth = Math.max(1, right - left);
  const cropHeight = Math.max(1, bottom - top);
  const maxDimension = settings.quality === 'high' ? 640 : settings.quality === 'fast' ? 320 : 448;
  const scale = Math.min(1, maxDimension / Math.max(cropWidth, cropHeight));
  const width = Math.max(1, Math.round(cropWidth * scale));
  const height = Math.max(1, Math.round(cropHeight * scale));
  const work = document.createElement('canvas');
  work.width = width;
  work.height = height;
  const workContext = work.getContext('2d', { willReadFrequently: true });
  if (!workContext) return;
  workContext.imageSmoothingEnabled = true;
  workContext.drawImage(canvas, left, top, cropWidth, cropHeight, 0, 0, width, height);

  const image = workContext.getImageData(0, 0, width, height);
  const mask = new Uint8Array(width * height);
  const x1 = clamp((centerX - regionWidth / 2 - left) / cropWidth, 0, 1) * width;
  const x2 = clamp((centerX + regionWidth / 2 - left) / cropWidth, 0, 1) * width;
  const y1 = clamp((centerY - regionHeight / 2 - top) / cropHeight, 0, 1) * height;
  const y2 = clamp((centerY + regionHeight / 2 - top) / cropHeight, 0, 1) * height;
  const feather = clamp(settings.feather, 0, 80) / 100;
  const featherPixels = Math.max(0, feather * Math.min(x2 - x1, y2 - y1) * 0.22);
  for (let y = Math.floor(y1); y < Math.ceil(y2); y++) {
    for (let x = Math.floor(x1); x < Math.ceil(x2); x++) {
      if (x >= 0 && x < width && y >= 0 && y < height) mask[y * width + x] = 1;
    }
  }
  const original = new Uint8ClampedArray(image.data);
  const filled = inpaintRgba(image.data, width, height, mask, settings.quality);
  for (let y = Math.floor(y1); y < Math.ceil(y2); y++) {
    for (let x = Math.floor(x1); x < Math.ceil(x2); x++) {
      const index = y * width + x;
      if (!mask[index]) continue;
      const edgeDistance = Math.min(x - x1, x2 - x, y - y1, y2 - y);
      const alpha = featherPixels > 0 ? clamp(edgeDistance / featherPixels, 0, 1) : 1;
      for (let channel = 0; channel < 4; channel++) {
        image.data[index * 4 + channel] = Math.round(original[index * 4 + channel] * (1 - alpha) + filled[index * 4 + channel] * alpha);
      }
    }
  }
  workContext.putImageData(image, 0, 0);

  const destination = canvas.getContext('2d');
  if (!destination) return;
  destination.save();
  if (feather > 0) {
    destination.globalAlpha = 1;
    destination.globalCompositeOperation = 'source-over';
  }
  destination.drawImage(work, left, top, cropWidth, cropHeight);
  destination.restore();
}
