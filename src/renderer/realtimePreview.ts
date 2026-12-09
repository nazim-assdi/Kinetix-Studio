/**
 * Adaptive preview budgets for CPU-bound timeline playback.
 *
 * The values are deliberately independent from final-render quality. They only
 * constrain frames rendered while the transport is running.
 */
export interface RealtimePreviewSize {
  width: number;
  height: number;
  scale: number;
}

function safeDimension(value: number): number {
  return Number.isFinite(value) ? Math.max(1, Math.round(value)) : 1;
}

export function getRealtimeEffectPreviewSize(
  width: number,
  height: number,
  enabledEffectCount: number
): RealtimePreviewSize {
  const sourceWidth = safeDimension(width);
  const sourceHeight = safeDimension(height);
  const effectCount = Number.isFinite(enabledEffectCount)
    ? Math.max(0, Math.floor(enabledEffectCount))
    : 0;
  // One effect gets a 540p budget; stacked effects use 360p to keep the
  // number of repeated canvas passes and pixel loops bounded on low-end CPUs.
  const maxWidth = effectCount >= 2 ? 640 : 960;
  const maxHeight = effectCount >= 2 ? 360 : 540;
  const scale = Math.min(1, maxWidth / sourceWidth, maxHeight / sourceHeight);
  return {
    width: Math.max(1, Math.round(sourceWidth * scale)),
    height: Math.max(1, Math.round(sourceHeight * scale)),
    scale,
  };
}

export function getRealtimePlaybackScale(
  width: number,
  height: number,
  requestedScale = 1
): number {
  const sourceWidth = safeDimension(width);
  const sourceHeight = safeDimension(height);
  const requested = Number.isFinite(requestedScale)
    ? Math.max(0.01, Math.min(1.5, requestedScale))
    : 1;
  // Keep the displayed playback backing surface at or below 960x540 where
  // possible, without upscaling small compositions or changing export size.
  return Math.max(0.01, Math.min(requested, 960 / sourceWidth, 540 / sourceHeight));
}
