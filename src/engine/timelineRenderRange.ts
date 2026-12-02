import type { TimelineClip, TimelineTrack } from '../types/editor';

export interface TimelineRenderRange {
  clips: TimelineClip[];
  hasContent: boolean;
  startSec: number;
  endSec: number;
  duration: number;
}

/**
 * Computes the union of visible video content and audible source-media content.
 * Work Area and composition duration are intentionally not inputs.
 */
export function resolveActiveTimelineContentRange(
  clips: TimelineClip[],
  tracks: TimelineTrack[]
): TimelineRenderRange {
  const trackById = new Map(tracks.map((track) => [track.id, track]));
  const hasSoloVideo = tracks.some((track) => track.kind === 'video' && track.solo);
  // The offline audio mixer treats any solo track as exclusive for source audio.
  const hasSoloAnyTrack = tracks.some((track) => track.solo);
  const activeIds = new Set<string>();

  for (const clip of clips) {
    const clipEnd = clip.start + clip.duration;
    if (
      !Number.isFinite(clip.start) ||
      !Number.isFinite(clip.duration) ||
      !Number.isFinite(clipEnd) ||
      clip.duration <= 0 ||
      clipEnd <= 0
    ) continue;

    const track = trackById.get(clip.trackId);
    if (!track) continue;

    const visibleVideo =
      track.kind === 'video' &&
      track.visible &&
      (!hasSoloVideo || track.solo);
    const audibleSource =
      (clip.kind === 'audio' || clip.kind === 'video') &&
      Boolean(clip.src) &&
      !track.muted &&
      (!hasSoloAnyTrack || track.solo);

    if (visibleVideo || audibleSource) activeIds.add(clip.id);
  }

  const activeClips = clips.filter((clip) => activeIds.has(clip.id));
  const hasContent = activeClips.length > 0;
  const startSec = hasContent
    ? Math.max(0, activeClips.reduce(
      (start, clip) => Math.min(start, clip.start),
      Number.POSITIVE_INFINITY
    ))
    : 0;
  const endSec = hasContent
    ? activeClips.reduce(
      (end, clip) => Math.max(end, clip.start + clip.duration),
      0
    )
    : 0;

  return {
    clips: activeClips,
    hasContent,
    startSec,
    endSec,
    duration: Number(Math.max(0, endSec - startSec).toFixed(3)),
  };
}
