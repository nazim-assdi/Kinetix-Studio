/**
 * Returns whether a clip is allowed to contribute pixels to an isolated
 * layer render. Transition partners are permitted only when they belong to
 * the same edit-point transition as the selected clip.
 */
export function shouldIncludeLayerRenderClip(
  candidateClipId: string,
  selectedClipId: string | null,
  candidateTransitionId: string | null,
  selectedTransitionId: string | null
): boolean {
  if (!selectedClipId) return true;
  if (candidateClipId === selectedClipId) return true;
  return selectedTransitionId !== null && candidateTransitionId === selectedTransitionId;
}
