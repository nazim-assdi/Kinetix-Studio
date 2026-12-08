import { Keyframe, TextAnimatorLayer, TextAnimatorNumericProperty, TextAnimatorSelector } from '../types/editor';
import { applyEasing } from './keyframes';

export interface EvaluatedTextAnimatorProperty {
  [property: string]: number | string | undefined;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}
function wrapPercent(value: number): number {
  return ((value % 100) + 100) % 100;
}
function stableNoise(seed: number): number {
  const value = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return value - Math.floor(value);
}

/** Returns one selector weight for each Unicode glyph in the supplied text. */
export function evaluateTextAnimatorWeights(
  text: string,
  selector: TextAnimatorSelector,
  localTime: number,
): number[] {
  const lines = text.split('\n');
  const glyphs = lines.flatMap((line) => Array.from(line));
  if (!glyphs.length) return [];

  const wordIndexes: number[] = [];
  const lineIndexes: number[] = [];
  let wordIndex = 0;
  let glyphIndex = 0;
  lines.forEach((line, lineIndex) => {
    const chars = Array.from(line);
    let inWord = false;
    chars.forEach((character) => {
      if (/\s/.test(character)) {
        inWord = false;
        wordIndexes[glyphIndex] = Math.max(0, wordIndex - 1);
      } else {
        if (!inWord) wordIndex += 1;
        inWord = true;
        wordIndexes[glyphIndex] = wordIndex - 1;
      }
      lineIndexes[glyphIndex] = lineIndex;
      glyphIndex += 1;
    });
  });

  const units = selector.basedOn === 'words'
    ? wordIndexes
    : selector.basedOn === 'lines'
      ? lineIndexes
      : glyphs.map((_, index) => index);
  const unitCount = Math.max(1, selector.basedOn === 'words'
    ? wordIndex
    : selector.basedOn === 'lines' ? lines.length : glyphs.length);
  const amount = clamp01(selector.amount / 100);
  const start = wrapPercent(selector.start + selector.offset);
  const end = wrapPercent(selector.end + selector.offset);
  const rawSpan = selector.end - selector.start;
  const span = wrapPercent(end - start);
  const fullRange = Math.abs(rawSpan) >= 99.999;
  const effectiveSpan = span;

  return glyphs.map((_, index) => {
    if (selector.mode === 'wiggly') {
      const frequency = Math.max(0, selector.frequency);
      const correlation = clamp01(selector.correlation / 100);
      const seed = selector.randomSeed + units[index] * (1 - correlation) * 21.73;
      const phase = stableNoise(seed) * Math.PI * 2;
      const motion = 0.5 + 0.5 * Math.sin(localTime * frequency * Math.PI * 2 + phase);
      return clamp01(motion * amount);
    }

    const unitPosition = ((units[index] + 0.5) / unitCount) * 100;
    const distance = wrapPercent(unitPosition - start);
    if (!fullRange && effectiveSpan < 0.0001) return 0;
    if (!fullRange && distance > effectiveSpan) return 0;
    const progress = fullRange ? 1 : clamp01(distance / effectiveSpan);
    switch (selector.shape) {
      case 'ramp-up': return progress * amount;
      case 'ramp-down': return (1 - progress) * amount;
      case 'triangle': return (1 - Math.abs(progress * 2 - 1)) * amount;
      case 'round': return Math.sin(progress * Math.PI) * amount;
      case 'smooth': return progress * progress * (3 - 2 * progress) * amount;
      case 'square':
      default: return amount;
    }
  });
}

export function evaluateTextAnimatorProperty(
  layer: TextAnimatorLayer,
  property: TextAnimatorNumericProperty,
  localTime: number,
): number | undefined {
  const base = layer.properties[property];
  if (typeof base !== 'number') return undefined;
  const keyframes = layer.keyframes?.[property];
  if (!keyframes?.length) return base;
  const sorted = [...keyframes].sort((a, b) => a.time - b.time);
  if (localTime <= sorted[0].time) return sorted[0].value;
  const last = sorted[sorted.length - 1];
  if (localTime >= last.time) return last.value;
  for (let index = 0; index < sorted.length - 1; index += 1) {
    const first = sorted[index];
    const second = sorted[index + 1];
    if (localTime < first.time || localTime > second.time) continue;
    const span = second.time - first.time;
    if (span <= 0.000001) return second.value;
    const progress = clamp01((localTime - first.time) / span);
    const eased = applyEasing(progress, first.easing, first.bezier);
    return first.value + (second.value - first.value) * eased;
  }
  return base;
}

export function evaluateTextTrimPathValue(
  keyframes: Keyframe[] | undefined,
  localTime: number,
  fallback: number,
): number {
  if (!keyframes?.length) return fallback;
  const sorted = [...keyframes].sort((a, b) => a.time - b.time);
  if (localTime <= sorted[0].time) return sorted[0].value;
  const last = sorted[sorted.length - 1];
  if (localTime >= last.time) return last.value;
  for (let index = 0; index < sorted.length - 1; index += 1) {
    const first = sorted[index];
    const second = sorted[index + 1];
    if (localTime < first.time || localTime > second.time) continue;
    const span = second.time - first.time;
    if (span <= 0.000001) return second.value;
    const progress = clamp01((localTime - first.time) / span);
    return first.value + (second.value - first.value) * applyEasing(progress, first.easing, first.bezier);
  }
  return fallback;
}

/**
 * Smoothly transitions between editable text states by advancing each glyph
 * from the previous string to the next in reading order. Text is discrete data,
 * so this gives it a meaningful visual interpolation rather than a hard hold.
 */
export function interpolateTextContent(fromText: string, toText: string, progress: number): string {
  const from = Array.from(fromText);
  const to = Array.from(toText);
  const count = Math.max(from.length, to.length);
  if (count === 0) return '';
  const t = clamp01(progress);
  const result: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const previous = from[index];
    const next = to[index];
    const threshold = (index + 1) / (count + 1);
    if (previous === undefined) {
      if (t >= threshold && next !== undefined) result.push(next);
    } else if (next === undefined) {
      if (t < threshold) result.push(previous);
    } else {
      result.push(t >= threshold ? next : previous);
    }
  }
  return result.join('');
}

/** Character-by-character interpolation between the prior and next text keyframes. */
export function evaluateTextContentAtTime(
  baseText: string,
  keyframes: Array<{ id: string; time: number; value: string; easing?: import('../types/editor').EasingType }> | undefined,
  localTime: number,
): string {
  if (!keyframes?.length) return baseText;
  const sorted = [...keyframes].sort((a, b) => a.time - b.time);
  let previous = { time: 0, value: baseText };
  for (const keyframe of sorted) {
    if (localTime <= keyframe.time) {
      const duration = keyframe.time - previous.time;
      if (duration <= 0.000001) return keyframe.value;
      const progress = clamp01((localTime - previous.time) / duration);
      const eased = applyEasing(progress, keyframe.easing ?? 'linear');
      return interpolateTextContent(previous.value, keyframe.value, eased);
    }
    previous = keyframe;
  }
  return previous.value;
}

export function evaluateTextAnimatorColor(
  layer: TextAnimatorLayer,
  property: 'fillColor' | 'strokeColor',
  localTime: number,
): string | undefined {
  const base = layer.properties[property];
  if (typeof base !== 'string') return undefined;
  const keyframes = layer.colorKeyframes?.[property];
  if (!keyframes?.length) return base;
  const sorted = [...keyframes].sort((a, b) => a.time - b.time);
  if (localTime <= sorted[0].time) return sorted[0].value;
  const last = sorted[sorted.length - 1];
  if (localTime >= last.time) return last.value;
  for (let index = 0; index < sorted.length - 1; index += 1) {
    const first = sorted[index];
    const second = sorted[index + 1];
    if (localTime < first.time || localTime > second.time) continue;
    const span = second.time - first.time;
    if (span <= 0.000001) return second.value;
    const progress = clamp01((localTime - first.time) / span);
    return mixTextColor(first.value, second.value, applyEasing(progress, first.easing, first.bezier));
  }
  return base;
}

function parseHexColor(color: string): [number, number, number] | null {
  const match = /^#([\da-f]{6})$/i.exec(color.trim());
  if (!match) return null;
  return [
    Number.parseInt(match[1].slice(0, 2), 16),
    Number.parseInt(match[1].slice(2, 4), 16),
    Number.parseInt(match[1].slice(4, 6), 16),
  ];
}
export function mixTextColor(from: string, to: string, amount: number): string {
  const a = parseHexColor(from);
  const b = parseHexColor(to);
  if (!a || !b) return amount >= 0.5 ? to : from;
  const t = clamp01(amount);
  const rgb = a.map((channel, index) => Math.round(channel + (b[index] - channel) * t));
  return '#' + rgb.map((channel) => channel.toString(16).padStart(2, '0')).join('');
}
