import type { AudioClip, AutomationKeyframe, FadeCurve, GridSnap } from '../types/daw';

export function dbToLinear(db: number): number {
  if (db <= -96) return 0;
  return Math.pow(10, db / 20);
}

export function linearToDb(linear: number): number {
  if (linear <= 1e-5) return -96;
  return 20 * Math.log10(linear);
}

export function snapTimeToGrid(
  timeSec: number,
  bpm: number,
  snap: GridSnap,
  timeSigNum = 4
): number {
  if (snap === 'off' || bpm <= 0) return Math.max(0, timeSec);
  const beatSec = 60 / bpm;
  let stepSec = beatSec;
  switch (snap) {
    case 'bar':
      stepSec = beatSec * timeSigNum;
      break;
    case 'beat':
      stepSec = beatSec;
      break;
    case '1/4':
      stepSec = beatSec;
      break;
    case '1/8':
      stepSec = beatSec / 2;
      break;
    case '1/16':
      stepSec = beatSec / 4;
      break;
  }
  return Math.max(0, Math.round(timeSec / stepSec) * stepSec);
}

export function formatTimecode(seconds: number): string {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.floor((safe % 1) * 1000);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

export function formatBarsBeats(seconds: number, bpm: number, timeSigNum = 4): string {
  const safe = Math.max(0, seconds);
  const beatsTotal = (safe * bpm) / 60;
  const bar = Math.floor(beatsTotal / timeSigNum) + 1;
  const beat = Math.floor(beatsTotal % timeSigNum) + 1;
  const tick = Math.floor((beatsTotal % 1) * 4) + 1;
  return `${String(bar).padStart(3, '0')}.${beat}.${tick}`;
}

export function computeFadeGain(progress01: number, curve: FadeCurve, isFadeOut = false): number {
  const p = Math.max(0, Math.min(1, progress01));
  const t = isFadeOut ? 1 - p : p;

  switch (curve) {
    case 'linear':
      return t;
    case 'exponential':
      return t * t;
    case 's-curve':
      return t * t * (3 - 2 * t);
  }
}

/**
 * Non-destructive clip split: returns [leftClip, rightClip] or null if splitTimeSec is outside clip bounds.
 */
export function splitClipAtTime(
  clip: AudioClip,
  splitTimeSec: number,
  createId: () => string
): [AudioClip, AudioClip] | null {
  const minSegment = 0.05;
  if (
    splitTimeSec <= clip.startTimeSec + minSegment ||
    splitTimeSec >= clip.startTimeSec + clip.durationSec - minSegment
  ) {
    return null;
  }

  const leftDuration = splitTimeSec - clip.startTimeSec;
  const rightDuration = clip.durationSec - leftDuration;

  const leftClip: AudioClip = {
    ...clip,
    durationSec: leftDuration,
    fadeOutSec: Math.min(clip.fadeOutSec, leftDuration * 0.5),
  };

  const rightClip: AudioClip = {
    ...clip,
    id: createId(),
    startTimeSec: splitTimeSec,
    durationSec: rightDuration,
    sourceOffsetSec: clip.sourceOffsetSec + leftDuration * clip.timeStretchRate,
    fadeInSec: Math.min(clip.fadeInSec, rightDuration * 0.5),
  };

  return [leftClip, rightClip];
}

/**
 * Non-destructive trim of clip start or end edge.
 */
export function trimClip(
  clip: AudioClip,
  edge: 'start' | 'end',
  newTimeSec: number,
  maxSourceDurationSec = 300
): AudioClip {
  const minDuration = 0.05;
  if (edge === 'start') {
    const maxStart = clip.startTimeSec + clip.durationSec - minDuration;
    const clampedStart = Math.max(0, Math.min(maxStart, newTimeSec));
    const delta = clampedStart - clip.startTimeSec;
    const nextOffset = Math.max(0, clip.sourceOffsetSec + delta * clip.timeStretchRate);
    const nextDuration = clip.durationSec - delta;
    return {
      ...clip,
      startTimeSec: clampedStart,
      sourceOffsetSec: nextOffset,
      durationSec: Math.max(minDuration, nextDuration),
      fadeInSec: Math.min(clip.fadeInSec, nextDuration * 0.5),
    };
  } else {
    const maxEnd =
      clip.startTimeSec +
      (maxSourceDurationSec - clip.sourceOffsetSec) / Math.max(0.25, clip.timeStretchRate);
    const clampedEnd = Math.max(clip.startTimeSec + minDuration, Math.min(maxEnd, newTimeSec));
    const nextDuration = clampedEnd - clip.startTimeSec;
    return {
      ...clip,
      durationSec: nextDuration,
      fadeOutSec: Math.min(clip.fadeOutSec, nextDuration * 0.5),
    };
  }
}

/**
 * Non-destructive slip edit: shifts sourceOffsetSec inside the fixed clip window.
 */
export function slipClip(
  clip: AudioClip,
  deltaOffsetSec: number,
  maxSourceDurationSec: number
): AudioClip {
  const maxOffset = Math.max(0, maxSourceDurationSec - clip.durationSec * clip.timeStretchRate);
  const nextOffset = Math.max(0, Math.min(maxOffset, clip.sourceOffsetSec + deltaOffsetSec));
  return {
    ...clip,
    sourceOffsetSec: nextOffset,
  };
}

/**
 * Linear interpolation across sorted automation keyframes at timeSec.
 */
export function interpolateAutomation(
  keyframes: AutomationKeyframe[],
  timeSec: number,
  defaultValue = 0.75
): number {
  if (!keyframes || keyframes.length === 0) return defaultValue;
  const sorted = [...keyframes].sort((a, b) => a.timeSec - b.timeSec);
  if (timeSec <= sorted[0].timeSec) return sorted[0].value;
  if (timeSec >= sorted[sorted.length - 1].timeSec) {
    return sorted[sorted.length - 1].value;
  }

  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (timeSec >= a.timeSec && timeSec <= b.timeSec) {
      const span = b.timeSec - a.timeSec;
      if (span <= 1e-6) return b.value;
      const t = (timeSec - a.timeSec) / span;
      return a.value + (b.value - a.value) * t;
    }
  }
  return defaultValue;
}
