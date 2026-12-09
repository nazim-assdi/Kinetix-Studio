export type PlayheadFollowMode = 'page' | 'center' | 'off';

/**
 * Returns a new horizontal scroll position for playhead-follow navigation.
 * Page mode lets the playhead travel through most of the viewport before
 * advancing the visible page. Center mode continuously keeps it centred.
 */
export function resolvePlayheadFollowScrollLeft(
  mode: PlayheadFollowMode,
  playheadX: number,
  scrollLeft: number,
  viewportWidth: number,
  contentWidth: number,
): number | null {
  if (
    mode === 'off' ||
    !Number.isFinite(playheadX) ||
    !Number.isFinite(scrollLeft) ||
    !Number.isFinite(viewportWidth) ||
    !Number.isFinite(contentWidth) ||
    viewportWidth <= 0
  ) {
    return null;
  }

  const maxScroll = Math.max(0, contentWidth - viewportWidth);
  const clampScroll = (value: number) => Math.max(0, Math.min(maxScroll, value));

  if (mode === 'center') {
    return clampScroll(playheadX - viewportWidth * 0.5);
  }

  const playheadInView = playheadX - scrollLeft;
  if (playheadInView > viewportWidth * 0.78) {
    return clampScroll(playheadX - viewportWidth * 0.68);
  }

  if (playheadInView < viewportWidth * 0.08) {
    return clampScroll(playheadX - viewportWidth * 0.22);
  }

  return null;
}
