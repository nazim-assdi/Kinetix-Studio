/**
 * Canvas layers are composited in draw order from back to front.
 * Pointer hit-testing must walk that order backwards so the visually topmost
 * layer receives the interaction first.
 */
export function getPreviewHitTestOrder<T>(renderOrder: readonly T[]): T[] {
  return [...renderOrder].reverse();
}
