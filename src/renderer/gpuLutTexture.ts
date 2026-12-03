import type { CubeLut } from '../types/editor';

/** Pack .cube samples into a GPU-ready 3D RGBA8 texture in red-fastest row order. */
export function packCubeLutToRGBA8(lut: CubeLut): Uint8Array {
  if (!Number.isInteger(lut.size) || lut.size < 2 || lut.size > 65 ||
      lut.data.length !== lut.size * lut.size * lut.size) {
    throw new Error('Invalid 3D LUT texture dimensions or sample count.');
  }
  const pixels = new Uint8Array(lut.size * lut.size * lut.size * 4);
  let offset = 0;
  for (const sample of lut.data) {
    pixels[offset++] = Math.max(0, Math.min(255, Math.round(sample[0] * 255)));
    pixels[offset++] = Math.max(0, Math.min(255, Math.round(sample[1] * 255)));
    pixels[offset++] = Math.max(0, Math.min(255, Math.round(sample[2] * 255)));
    pixels[offset++] = 255;
  }
  return pixels;
}
