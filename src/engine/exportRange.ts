import type { TimelineClip } from '../types/editor';

export interface ResolvedExportRange {
  /** Timeline end of the layer that finishes last. */
  lastLayerEndTime: number;
  startSec: number;
  endSec: number;
  exportDuration: number;
}

/** Always render from zero through the end of the latest layer. */
export function resolveExportRange(
  clips: Array<Pick<TimelineClip, 'start' | 'duration'>>
): ResolvedExportRange {
  const lastLayerEndTime = clips.reduce((end, clip) => {
    const start = Number.isFinite(clip.start) ? Math.max(0, clip.start) : 0;
    const duration = Number.isFinite(clip.duration) ? Math.max(0, clip.duration) : 0;
    return Math.max(end, start + duration);
  }, 0);
  const endSec = Math.max(0.2, lastLayerEndTime);
  return { lastLayerEndTime, startSec: 0, endSec, exportDuration: endSec };
}
