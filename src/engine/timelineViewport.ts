export const TIMELINE_MIN_PX_PER_SECOND = 4;
export const TIMELINE_BASE_PX_PER_SECOND = 72;
// 2,400 px/s gives 40 px per frame at 60 fps, without allowing browser-sized
// timeline canvases to explode into tens of millions of pixels.
export const TIMELINE_MAX_PX_PER_SECOND = 2400;

export interface TimelineTimeSpan {
  start: number;
  duration: number;
}

export interface TimelineVisibleRange {
  start: number;
  end: number;
}

export function timelineZoomFromSliderValue(value: number): number {
  const normalized = Math.max(0, Math.min(1000, Number.isFinite(value) ? value : 0)) / 1000;
  const ratio = TIMELINE_MAX_PX_PER_SECOND / TIMELINE_MIN_PX_PER_SECOND;
  return TIMELINE_MIN_PX_PER_SECOND * Math.pow(ratio, normalized);
}

export function timelineZoomSliderValue(pixelsPerSecond: number): number {
  const safeScale = Math.max(
    TIMELINE_MIN_PX_PER_SECOND,
    Math.min(TIMELINE_MAX_PX_PER_SECOND, Number.isFinite(pixelsPerSecond) ? pixelsPerSecond : TIMELINE_BASE_PX_PER_SECOND)
  );
  const ratio = TIMELINE_MAX_PX_PER_SECOND / TIMELINE_MIN_PX_PER_SECOND;
  return Math.round((Math.log(safeScale / TIMELINE_MIN_PX_PER_SECOND) / Math.log(ratio)) * 1000);
}

export function resolveTimelineFitScale(viewportWidth: number, duration: number, padding = 32): number {
  if (!Number.isFinite(viewportWidth) || !Number.isFinite(duration) || duration <= 0) {
    return TIMELINE_BASE_PX_PER_SECOND;
  }
  const usableWidth = Math.max(1, viewportWidth - Math.max(0, padding));
  return Math.max(TIMELINE_MIN_PX_PER_SECOND, Math.min(TIMELINE_MAX_PX_PER_SECOND, usableWidth / duration));
}

export function resolveTimelineVisibleRange(
  scrollLeft: number,
  viewportWidth: number,
  pixelsPerSecond: number,
  sequenceEnd: number,
  overscanRatio = 0.75
): TimelineVisibleRange {
  const scale = Number.isFinite(pixelsPerSecond) && pixelsPerSecond > 0 ? pixelsPerSecond : TIMELINE_BASE_PX_PER_SECOND;
  const safeScroll = Math.max(0, Number.isFinite(scrollLeft) ? scrollLeft : 0);
  const safeWidth = Math.max(0, Number.isFinite(viewportWidth) ? viewportWidth : 0);
  const safeEnd = Math.max(0, Number.isFinite(sequenceEnd) ? sequenceEnd : 0);
  const visibleDuration = safeWidth / scale;
  const overscan = Math.max(2, visibleDuration * Math.max(0, Number.isFinite(overscanRatio) ? overscanRatio : 0));
  return {
    start: Math.max(0, Math.min(safeEnd, safeScroll / scale - overscan)),
    end: Math.max(0, Math.min(safeEnd, (safeScroll + safeWidth) / scale + overscan)),
  };
}

export function getVisibleTimelineItems<T extends TimelineTimeSpan>(
  items: readonly T[],
  start: number,
  end: number
): T[] {
  const rangeStart = Math.min(start, end);
  const rangeEnd = Math.max(start, end);
  return items.filter((item) => item.start <= rangeEnd && item.start + Math.max(0, item.duration) >= rangeStart);
}

export function resolveTimelineClipWidth(duration: number, pixelsPerSecond: number): number {
  const safeDuration = Math.max(0, Number.isFinite(duration) ? duration : 0);
  const safeScale = Math.max(TIMELINE_MIN_PX_PER_SECOND, Number.isFinite(pixelsPerSecond) ? pixelsPerSecond : TIMELINE_BASE_PX_PER_SECOND);
  return Math.max(0.75, safeDuration * safeScale);
}

export function sampleTimelineWaveform(samples: readonly number[], maximumBars: number): number[] {
  const count = Math.max(0, Math.floor(Number.isFinite(maximumBars) ? maximumBars : 0));
  if (!count || samples.length === 0) return [];
  if (samples.length <= count) return samples.map((sample) => Math.max(0, Math.abs(Number.isFinite(sample) ? sample : 0)));
  const result = new Array<number>(count);
  for (let index = 0; index < count; index += 1) {
    const start = Math.floor(index * samples.length / count);
    const end = Math.max(start + 1, Math.floor((index + 1) * samples.length / count));
    let peak = 0;
    for (let sampleIndex = start; sampleIndex < end; sampleIndex += 1) {
      const sample = samples[sampleIndex];
      if (Number.isFinite(sample)) peak = Math.max(peak, Math.abs(sample));
    }
    result[index] = peak;
  }
  return result;
}
