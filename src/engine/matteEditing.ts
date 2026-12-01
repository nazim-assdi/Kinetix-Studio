export interface MatteBrushPoint {
  x: number;
  y: number;
}

export type MatteBrushMode = 'add' | 'erase';

/**
 * Applies an interpolated circular brush stroke to an 8-bit person alpha mask.
 * Coordinates are in matte pixels; the input mask is not mutated.
 */
export function applyMatteBrushStroke(
  source: Uint8Array,
  width: number,
  height: number,
  points: readonly MatteBrushPoint[],
  diameter: number,
  mode: MatteBrushMode
): Uint8Array {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      source.length !== width * height) {
    throw new Error('Matte brush dimensions do not match the alpha buffer.');
  }
  if (!Number.isFinite(diameter) || diameter < 1 || diameter > 512) {
    throw new Error('Matte brush size must be between 1 and 512 pixels.');
  }
  if (mode !== 'add' && mode !== 'erase') throw new Error('Matte brush mode is invalid.');
  if (!points.length) return new Uint8Array(source);
  if (!points.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y))) {
    throw new Error('Matte brush coordinates must be finite.');
  }

  const alpha = new Uint8Array(source);
  const radius = diameter / 2;
  const paintCircle = (centerX: number, centerY: number) => {
    const left = Math.max(0, Math.floor(centerX - radius));
    const right = Math.min(width - 1, Math.ceil(centerX + radius));
    const top = Math.max(0, Math.floor(centerY - radius));
    const bottom = Math.min(height - 1, Math.ceil(centerY + radius));
    const squaredRadius = radius * radius;
    for (let y = top; y <= bottom; y++) {
      for (let x = left; x <= right; x++) {
        const dx = x - centerX;
        const dy = y - centerY;
        if (dx * dx + dy * dy <= squaredRadius) {
          alpha[y * width + x] = mode === 'add' ? 255 : 0;
        }
      }
    }
  };

  if (points.length === 1) {
    paintCircle(points[0].x, points[0].y);
    return alpha;
  }
  for (let segment = 1; segment < points.length; segment++) {
    const start = points[segment - 1];
    const end = points[segment];
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const distance = Math.hypot(dx, dy);
    const steps = Math.max(1, Math.ceil(distance / Math.max(1, radius * 0.35)));
    for (let step = segment === 1 ? 0 : 1; step <= steps; step++) {
      const t = step / steps;
      paintCircle(start.x + dx * t, start.y + dy * t);
    }
  }
  return alpha;
}
