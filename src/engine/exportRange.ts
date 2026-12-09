import type { TimelineClip } from '../types/editor';
import { findAdjacentIncomingClip, findAdjacentOutgoingClip } from './transitions';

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


/**
 * Resolve the time range for an isolated timeline layer. Keep its own clip
 * interval, extending only across edit-point transitions that involve it.
 */
export function resolveLayerExportRange(
  selectedClip: TimelineClip,
  clips: TimelineClip[],
  fps: number
): ResolvedExportRange {
  const clipStart = Number.isFinite(selectedClip.start) ? Math.max(0, selectedClip.start) : 0;
  const clipEnd = clipStart + (Number.isFinite(selectedClip.duration) ? Math.max(0, selectedClip.duration) : 0);
  let startSec = clipStart;
  let endSec = clipEnd;

  if (selectedClip.transitionIn) {
    const outgoing = findAdjacentOutgoingClip(clips, selectedClip, fps);
    if (outgoing) {
      startSec = Math.max(0, selectedClip.start - selectedClip.transitionIn.duration / 2);
    }
  }

  const incoming = findAdjacentIncomingClip(clips, selectedClip, fps);
  if (incoming?.transitionIn) {
    endSec = Math.max(endSec, incoming.start + incoming.transitionIn.duration / 2);
  }

  endSec = Math.max(startSec + 0.05, endSec);
  return {
    lastLayerEndTime: endSec,
    startSec,
    endSec,
    exportDuration: endSec - startSec,
  };
}
