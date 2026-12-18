import { EffectItem } from '../types/editor';
import { interpolateKeyframes } from './keyframes';

const KEYFRAME_EPSILON = 0.0005;

/** Checks an effect's clip-local In/Out range. An inverted range is intentionally inactive. */
export function isEffectActiveAtTime(effect: Pick<EffectItem, 'startTime' | 'endTime'>, localTime: number, clipDuration: number): boolean {
  if (!Number.isFinite(localTime) || !Number.isFinite(clipDuration) || clipDuration < 0) return false;
  const start = Math.max(0, effect.startTime ?? 0);
  const end = Math.min(clipDuration, effect.endTime ?? clipDuration);
  return end >= start && localTime >= start - KEYFRAME_EPSILON && localTime <= end + KEYFRAME_EPSILON;
}

export function evaluateEffectParamValue(effect: EffectItem, paramKey: string, localTime: number): number {
  return interpolateKeyframes(effect.keyframes?.[paramKey], localTime, effect.params[paramKey] ?? 0);
}

export function upsertEffectParamKeyframe(effect: EffectItem, paramKey: string, localTime: number, value: number): EffectItem {
  const keyframes = [...(effect.keyframes?.[paramKey] ?? [])];
  const index = keyframes.findIndex((item) => Math.abs(item.time - localTime) <= KEYFRAME_EPSILON);
  if (index >= 0) keyframes[index] = { ...keyframes[index], value };
  else keyframes.push({
    id: `kf_fx_${effect.id}_${paramKey}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    time: Math.max(0, localTime), value, easing: 'ease-in-out',
  });
  keyframes.sort((a, b) => a.time - b.time);
  return { ...effect, keyframes: { ...effect.keyframes, [paramKey]: keyframes } };
}

export function toggleEffectParamKeyframe(effect: EffectItem, paramKey: string, localTime: number): EffectItem {
  const keyframes = [...(effect.keyframes?.[paramKey] ?? [])];
  const index = keyframes.findIndex((item) => Math.abs(item.time - localTime) <= KEYFRAME_EPSILON);
  if (index >= 0) {
    keyframes.splice(index, 1);
    const next = { ...effect.keyframes };
    if (keyframes.length) next[paramKey] = keyframes;
    else delete next[paramKey];
    return { ...effect, keyframes: next };
  }
  return upsertEffectParamKeyframe(effect, paramKey, localTime, evaluateEffectParamValue(effect, paramKey, localTime));
}

export function toggleEffectParamKeyframing(effect: EffectItem, paramKey: string, localTime: number): EffectItem {
  const existing = effect.keyframes?.[paramKey] ?? [];
  if (existing.length) {
    const frozen = evaluateEffectParamValue(effect, paramKey, localTime);
    const next = { ...effect.keyframes };
    delete next[paramKey];
    return { ...effect, params: { ...effect.params, [paramKey]: Number(frozen.toFixed(3)) }, keyframes: next };
  }
  return upsertEffectParamKeyframe(effect, paramKey, localTime, effect.params[paramKey] ?? 0);
}

/**
 * Apply an inspector value to an effect. Unanimated parameters update their
 * base value; animated parameters create/update a keyframe at the edit time.
 * Returning the original reference for a no-op lets callers avoid needless
 * timeline renders and history entries.
 */
export function updateEffectParamValue(
  effect: EffectItem,
  paramKey: string,
  localTime: number,
  value: number
): EffectItem {
  if (!Number.isFinite(value) || !Object.prototype.hasOwnProperty.call(effect.params, paramKey)) return effect;
  const keyframes = effect.keyframes?.[paramKey] ?? [];
  if (keyframes.length > 0) {
    const existing = keyframes.find((frame) => Math.abs(frame.time - localTime) <= 0.0005);
    if (existing && Math.abs(existing.value - value) <= 0.000001) return effect;
    return upsertEffectParamKeyframe(effect, paramKey, localTime, value);
  }
  if (Math.abs((effect.params[paramKey] ?? 0) - value) <= 0.000001) return effect;
  return { ...effect, params: { ...effect.params, [paramKey]: value } };
}

export function evaluateEffectStackAtTime(effects: EffectItem[], localTime: number): EffectItem[] {
  return effects.map((effect) => {
    const params = { ...effect.params };
    Object.keys(effect.keyframes ?? {}).forEach((key) => { params[key] = evaluateEffectParamValue(effect, key, localTime); });
    return { ...effect, params };
  });
}
