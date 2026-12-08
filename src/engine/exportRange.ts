import type { TimelineClip, WorkAreaRange } from '../types/editor';

export type ExportRangeMode = 'full' | 'workArea';

export interface ResolvedExportRange {
  /** The furthest point reached by either the sequence or any timeline layer. */
  sequenceEndTime: number;
  startSec: number;
  endSec: number;
  exportDuration: number;
}

/**
 * Resolve the render interval. Full Sequence is the default and always reaches
 * the latest sequence/layer endpoint; Work Area is applied only by explicit choice.
 */
export function resolveExportRange(
  compositionDuration: number,
  clips: Array<Pick<TimelineClip, 'start' | 'duration'>>,
  mode: ExportRangeMode = 'full',
  workArea?: WorkAreaRange
): ResolvedExportRange {
  const lastLayerEnd = clips.reduce((end, clip) => {
    const start = Number.isFinite(clip.start) ? Math.max(0, clip.start) : 0;
    const duration = Number.isFinite(clip.duration) ? Math.max(0, clip.duration) : 0;
    return Math.max(end, start + duration);
  }, 0);
  const declaredSequenceEnd = Number.isFinite(compositionDuration)
    ? Math.max(0, compositionDuration)
    : 0;
  const sequenceEndTime = Math.max(0.2, declaredSequenceEnd, lastLayerEnd);

  if (mode !== 'workArea' || !workArea || !Number.isFinite(workArea.inTime) || !Number.isFinite(workArea.outTime)) {
    return { sequenceEndTime, startSec: 0, endSec: sequenceEndTime, exportDuration: sequenceEndTime };
  }

  const startSec = Math.min(
    Math.max(0, workArea.inTime),
    Math.max(0, sequenceEndTime - 0.2)
  );
  const endSec = Math.min(
    sequenceEndTime,
    Math.max(startSec + 0.2, workArea.outTime)
  );
  return {
    sequenceEndTime,
    startSec,
    endSec,
    exportDuration: Math.max(0.2, endSec - startSec),
  };
}
