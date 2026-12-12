import type { TimelineClip } from '../types/editor';
import { splitClipAtTime } from './timelineOps';

export interface SpeechInterval { start: number; end: number; }
export interface SpeechCutResult { clips: TimelineClip[]; removedDuration: number; keptDuration: number; }
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function mergeSpeechIntervals(intervals: SpeechInterval[], mergeGapSeconds = 0.08, durationSeconds = Number.POSITIVE_INFINITY): SpeechInterval[] {
  const sorted = intervals
    .filter((item) => Number.isFinite(item.start) && Number.isFinite(item.end) && item.end > item.start)
    .map((item) => ({ start: clamp(item.start, 0, durationSeconds), end: clamp(item.end, 0, durationSeconds) }))
    .filter((item) => item.end > item.start)
    .sort((a, b) => a.start - b.start);
  const merged: SpeechInterval[] = [];
  for (const item of sorted) {
    const previous = merged[merged.length - 1];
    if (previous && item.start <= previous.end + Math.max(0, mergeGapSeconds)) previous.end = Math.max(previous.end, item.end);
    else merged.push({ ...item });
  }
  return merged;
}

/** Lightweight RMS voice-activity detection; it detects activity, not phonemes. */
export function detectSpeechIntervals(
  samples: Float32Array,
  sampleRate: number,
  options: { thresholdDb?: number; minimumSilenceSeconds?: number; minimumSpeechSeconds?: number; speechPaddingSeconds?: number } = {},
): SpeechInterval[] {
  if (!(samples instanceof Float32Array) || sampleRate < 1000 || samples.length < sampleRate * 0.1) return [];
  const thresholdDb = clamp(options.thresholdDb ?? -42, -70, -12);
  const minimumSilenceSeconds = clamp(options.minimumSilenceSeconds ?? 0.45, 0.1, 5);
  const minimumSpeechSeconds = clamp(options.minimumSpeechSeconds ?? 0.16, 0.06, 2);
  const padding = clamp(options.speechPaddingSeconds ?? 0.1, 0, 0.5);
  const windowSeconds = 0.02;
  const windowSamples = Math.max(1, Math.round(sampleRate * windowSeconds));
  const count = Math.ceil(samples.length / windowSamples);
  const threshold = Math.pow(10, thresholdDb / 20);
  const active = new Uint8Array(count);

  for (let window = 0; window < count; window++) {
    const start = window * windowSamples;
    const end = Math.min(samples.length, start + windowSamples);
    let sum = 0;
    for (let index = start; index < end; index++) {
      const sample = samples[index] ?? 0;
      sum += sample * sample;
    }
    active[window] = Math.sqrt(sum / Math.max(1, end - start)) >= threshold ? 1 : 0;
  }

  // Bridge pauses shorter than the configured silence length.
  const maxBridge = Math.floor(minimumSilenceSeconds / windowSeconds);
  let cursor = 0;
  while (cursor < count) {
    if (active[cursor]) { cursor++; continue; }
    const start = cursor;
    while (cursor < count && !active[cursor]) cursor++;
    if (start > 0 && cursor < count && cursor - start <= maxBridge) active.fill(1, start, cursor);
  }

  const intervals: SpeechInterval[] = [];
  const minSpeechWindows = Math.ceil(minimumSpeechSeconds / windowSeconds);
  cursor = 0;
  while (cursor < count) {
    if (!active[cursor]) { cursor++; continue; }
    const start = cursor;
    while (cursor < count && active[cursor]) cursor++;
    if (cursor - start < minSpeechWindows) continue;
    intervals.push({
      start: Math.max(0, start * windowSeconds - padding),
      end: Math.min(samples.length / sampleRate, cursor * windowSeconds + padding),
    });
  }
  return mergeSpeechIntervals(intervals, 0.04, samples.length / sampleRate);
}

/** Keep spoken portions, slice keyframes/effects at cut points, and close the gaps. */
export function createSpeechCutPieces(clip: TimelineClip, speechRanges: SpeechInterval[], fps: number): SpeechCutResult {
  const safeFps = clamp(Number.isFinite(fps) ? fps : 30, 1, 240);
  const frame = 1 / safeFps;
  const ranges = mergeSpeechIntervals(
    speechRanges.map((range) => ({
      start: Math.round(clamp(range.start, 0, clip.duration) * safeFps) / safeFps,
      end: Math.round(clamp(range.end, 0, clip.duration) * safeFps) / safeFps,
    })),
    frame * 0.5,
    clip.duration,
  ).filter((range) => range.end - range.start >= frame);
  if (!ranges.length) return { clips: [], removedDuration: clip.duration, keptDuration: 0 };

  const boundaries = [...new Set(ranges.flatMap((range) => [
    range.start > frame * 0.5 ? range.start : null,
    range.end < clip.duration - frame * 0.5 ? range.end : null,
  ]).filter((value): value is number => value !== null))]
    .sort((a, b) => a - b)
    .map((offset) => Number((clip.start + offset).toFixed(3)));

  let pieces = [clip];
  for (const boundary of boundaries) {
    pieces = pieces.flatMap((piece) => {
      if (boundary <= piece.start + frame * 0.5 || boundary >= piece.start + piece.duration - frame * 0.5) return [piece];
      return splitClipAtTime(piece, boundary, frame) ?? [piece];
    });
  }
  const kept = pieces.filter((piece) => {
    const midpoint = piece.start + piece.duration / 2 - clip.start;
    return ranges.some((range) => midpoint >= range.start - frame * 0.5 && midpoint <= range.end + frame * 0.5);
  }).sort((a, b) => a.start - b.start);

  let cursor = clip.start;
  const packed = kept.map((piece) => {
    const next = { ...piece, start: Number(cursor.toFixed(3)) };
    cursor += piece.duration;
    return next;
  });
  const keptDuration = packed.reduce((sum, piece) => sum + piece.duration, 0);
  return { clips: packed, keptDuration, removedDuration: Math.max(0, clip.duration - keptDuration) };
}
