import type { TimelineClip, TimelineTrack } from '../types/editor';

export type EditPointDirection = -1 | 1;

export function findTimelineEditPoint(
  clips: TimelineClip[], tracks: TimelineTrack[], playheadTime: number,
  direction: EditPointDirection, fps: number, allTracks = false,
): number | null {
  const rate = Math.max(1, Number.isFinite(fps) ? fps : 30);
  const tolerance = 0.5 / rate;
  const eligible = new Set(tracks.filter((track) => !track.locked && (allTracks || (track.targeted ?? true))).map((track) => track.id));
  const points = new Set<number>();
  for (const clip of clips) {
    if (!eligible.has(clip.trackId) || clip.duration <= 0) continue;
    points.add(Math.max(0, Math.round(clip.start * rate) / rate));
    points.add(Math.max(0, Math.round((clip.start + clip.duration) * rate) / rate));
  }
  const ordered = [...points].sort((a, b) => a - b);
  if (direction > 0) return ordered.find((point) => point > playheadTime + tolerance) ?? null;
  for (let i = ordered.length - 1; i >= 0; i -= 1) {
    if (ordered[i] < playheadTime - tolerance) return ordered[i];
  }
  return null;
}

export function getClipIdsAtEditPoint(
  clips: TimelineClip[], tracks: TimelineTrack[], playheadTime: number, fps: number, allTracks = false,
): string[] {
  const halfFrame = 0.5 / Math.max(1, Number.isFinite(fps) ? fps : 30);
  const eligible = new Set(tracks.filter((track) => !track.locked && (allTracks || (track.targeted ?? true))).map((track) => track.id));
  return clips.filter((clip) =>
    eligible.has(clip.trackId) && !clip.locked &&
    playheadTime > clip.start + halfFrame &&
    playheadTime < clip.start + clip.duration - halfFrame
  ).map((clip) => clip.id);
}

export function nudgeTimelineClips(
  clips: TimelineClip[], tracks: TimelineTrack[], selectedClipIds: string[], frameDelta: number, fps: number,
): TimelineClip[] {
  if (!selectedClipIds.length || !Number.isFinite(frameDelta) || frameDelta === 0) return clips;
  const rate = Math.max(1, Number.isFinite(fps) ? fps : 30);
  const selected = new Set(selectedClipIds);
  const trackById = new Map(tracks.map((track) => [track.id, track]));
  let changed = false;
  const next = clips.map((clip) => {
    if (!selected.has(clip.id) || clip.locked || trackById.get(clip.trackId)?.locked) return clip;
    const start = Math.max(0, Math.round(clip.start * rate + frameDelta) / rate);
    if (Math.abs(start - clip.start) < 0.000001) return clip;
    changed = true;
    return { ...clip, start: Number(start.toFixed(6)) };
  });
  return changed ? next : clips;
}
