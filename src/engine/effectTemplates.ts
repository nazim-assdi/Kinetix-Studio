import type { EffectItem, EffectType, Keyframe } from '../types/editor';
import { EFFECT_LIBRARY } from './timelineOps';

export interface EffectStackTemplate {
  format: 'kinetix-effect-stack-template';
  version: 1;
  id: string;
  name: string;
  description: string;
  effects: EffectItem[];
}

type EffectSpec = {
  type: EffectType;
  name?: string;
  params: Record<string, number>;
};

function makeTemplate(id: string, name: string, description: string, specs: EffectSpec[]): EffectStackTemplate {
  return {
    format: 'kinetix-effect-stack-template',
    version: 1,
    id,
    name,
    description,
    effects: specs.map((spec, index) => {
      const definition = EFFECT_LIBRARY.find((entry) => entry.type === spec.type);
      return {
        id: `builtin_${id}_${index}`,
        type: spec.type,
        name: spec.name ?? definition?.name ?? spec.type,
        enabled: true,
        params: { ...spec.params },
        ...(definition?.pluginId ? { pluginId: definition.pluginId, pluginEffectId: definition.pluginEffectId } : {}),
      };
    }),
  };
}

/** Curated, immediately usable starter looks. Every effect remains editable after applying. */
export const BUILT_IN_EFFECT_TEMPLATES: EffectStackTemplate[] = [
  makeTemplate('cinematic-soft', 'Cinematic Soft Glow', 'Soft highlight bloom, restrained saturation and a gentle film-frame vignette.', [
    { type: 'color', params: { exposure: 104, contrast: 112, saturation: 92, hue: -2 } },
    { type: 'glow', params: { intensity: 28, radius: 26 } },
    { type: 'vignette', params: { amount: 38, softness: 78 } },
    { type: 'filmgrain', params: { amount: 12, size: 1.5 } },
  ]),
  makeTemplate('warm-film', 'Warm Film Print', 'Warm analogue tone with fine grain and subtle highlight halation.', [
    { type: 'tint', params: { warmth: 34, amount: 22 } },
    { type: 'filmgrain', params: { amount: 24, size: 2.2 } },
    { type: 'halation', params: { intensity: 22, spread: 28 } },
    { type: 'vignette', params: { amount: 28, softness: 72 } },
  ]),
  makeTemplate('neon-cyber', 'Neon Cyberpunk', 'Saturated neon colour, chromatic edge separation and controlled digital glitch.', [
    { type: 'hue_sat', params: { hue: -18, saturation: 145, lightness: 104 } },
    { type: 'glow', params: { intensity: 68, radius: 24 } },
    { type: 'chromatic', params: { shift: 12 } },
    { type: 'glitch', params: { amount: 14, slices: 12 } },
  ]),
  makeTemplate('clean-detail', 'Clean Detail', 'Crisp detail with a balanced contrast and gentle colour lift.', [
    { type: 'color', params: { exposure: 103, contrast: 106, saturation: 108, hue: 0 } },
    { type: 'sharpen', params: { amount: 52 } },
  ]),
  makeTemplate('dream-bloom', 'Dream Bloom', 'A dreamy soft-focus bloom with low-contrast pastel colour.', [
    { type: 'blur', params: { radius: 2 } },
    { type: 'glow', params: { intensity: 54, radius: 34 } },
    { type: 'tint', params: { warmth: 12, amount: 12 } },
    { type: 'vignette', params: { amount: 14, softness: 92 } },
  ]),
  makeTemplate('action-motion', 'Action Motion', 'Directional action smear with extra subject definition.', [
    { type: 'motionblur', params: { amount: 44, angle: 0 } },
    { type: 'sharpen', params: { amount: 38 } },
    { type: 'chromatic', params: { shift: 4 } },
  ]),
  makeTemplate('green-screen', 'Green Screen Key', 'Starter chroma-key settings for green-screen footage. Fine-tune hue and spill on your shot.', [
    { type: 'chromakey', params: { hueTarget: 120, tolerance: 42, softness: 16 } },
  ]),
  makeTemplate('retro-vhs', 'Retro VHS', 'Analogue noise, scan-slice distortion and a limited colour palette.', [
    { type: 'glitch', params: { amount: 28, slices: 16 } },
    { type: 'chromatic', params: { shift: 13 } },
    { type: 'filmgrain', params: { amount: 34, size: 3 } },
    { type: 'posterize', params: { levels: 18 } },
  ]),
  makeTemplate('anamorphic-cinema', 'Anamorphic Cinema', 'Wide cinematic bloom, streak and colour-separated highlights.', [
    { type: 'plugin:kinetix-optics/anamorphic-bloom', params: { intensity: 80, radius: 26, streak: 88 } },
    { type: 'plugin:kinetix-optics/lens-dirt', params: { amount: 22, scale: 1.1 } },
    { type: 'vignette', params: { amount: 24, softness: 80 } },
  ]),
  makeTemplate('prism-dream', 'Prism Dream', 'Soft prism bloom with a subtle RGB spectral split.', [
    { type: 'plugin:kinetix-optics/prism-bloom', params: { amount: 58, spread: 12 } },
    { type: 'plugin:kinetix-design/spectral-split', params: { distance: 4, mix: 28 } },
  ]),
  makeTemplate('volumetric-sun', 'Volumetric Sun', 'A controllable radial light source with restrained cinema bloom.', [
    { type: 'plugin:kinetix-optics/volumetric-rays', params: { x: 50, y: 22, intensity: 60 } },
    { type: 'glow', params: { intensity: 32, radius: 24 } },
  ]),
  makeTemplate('analogue-film-pro', 'Analogue Film Pro', 'Warm halation, gate weave, fine grain and subtle gate vignette.', [
    { type: 'plugin:kinetix-analogue/film-halation-pro', params: { intensity: 48, spread: 30 } },
    { type: 'plugin:kinetix-analogue/gate-weave', params: { amount: 1.5, frequency: 1.2 } },
    { type: 'filmgrain', params: { amount: 18, size: 1.5 } },
    { type: 'vignette', params: { amount: 28, softness: 74 } },
  ]),
  makeTemplate('tape-archive', 'Tape Archive', 'VHS tracking, chroma bleed and a little analogue texture.', [
    { type: 'plugin:kinetix-analogue/tape-tracking', params: { amount: 48, bands: 8 } },
    { type: 'plugin:kinetix-analogue/chroma-bleed', params: { amount: 9, opacity: 55 } },
    { type: 'noise', params: { amount: 12, monochrome: 1 } },
  ]),
  makeTemplate('neon-sign', 'Neon Sign', 'Cyan neon outline with a spectral edge for titles and graphic layers.', [
    { type: 'plugin:kinetix-design/neon-outline', params: { intensity: 90, radius: 14 } },
    { type: 'plugin:kinetix-design/spectral-split', params: { distance: 3, mix: 22 } },
  ]),
  makeTemplate('comic-print', 'Comic Print', 'High contrast comic treatment with a printed dither finish.', [
    { type: 'plugin:kinetix-design/comic-ink', params: { contrast: 175, saturation: 145 } },
    { type: 'plugin:kinetix-design/print-dither', params: { cell: 3, contrast: 1.4 } },
  ]),
];

const EFFECT_TYPES = new Set<EffectType>(EFFECT_LIBRARY.map((effect) => effect.type));
const EASINGS = new Set(['linear', 'ease-in', 'ease-out', 'ease-in-out', 'bezier', 'elastic', 'overshoot']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function safeKeyframes(value: unknown, effectId: string): Record<string, Keyframe[]> | undefined {
  if (!isRecord(value)) return undefined;
  const result: Record<string, Keyframe[]> = {};
  for (const [key, frames] of Object.entries(value)) {
    if (!Array.isArray(frames)) continue;
    const clean = frames.flatMap((frame, index) => {
      if (!isRecord(frame)) return [];
      const time = Number(frame.time);
      const frameValue = Number(frame.value);
      const easing = typeof frame.easing === 'string' && EASINGS.has(frame.easing) ? frame.easing as Keyframe['easing'] : 'ease-in-out';
      if (!Number.isFinite(time) || time < 0 || !Number.isFinite(frameValue)) return [];
      const bezier = Array.isArray(frame.bezier) && frame.bezier.length === 4 && frame.bezier.every((point) => Number.isFinite(Number(point)))
        ? frame.bezier.map(Number) as [number, number, number, number]
        : undefined;
      return [{
        id: `kf_import_${effectId}_${key}_${index}`,
        time,
        value: frameValue,
        easing,
        ...(bezier ? { bezier } : {}),
      }];
    });
    if (clean.length) result[key] = clean.sort((a, b) => a.time - b.time);
  }
  return Object.keys(result).length ? result : undefined;
}

export function createEffectStackTemplate(name: string, effects: EffectItem[], description = 'Saved from the current Kinetix Editor effect stack.'): EffectStackTemplate {
  const cleanName = name.trim().slice(0, 80);
  if (!cleanName) throw new Error('Enter a name for this effect template.');
  if (!effects.length) throw new Error('Add at least one effect before saving a template.');
  return {
    format: 'kinetix-effect-stack-template',
    version: 1,
    id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: cleanName,
    description: description.slice(0, 240),
    effects: effects.map((effect) => ({
      ...effect,
      id: `template_source_${effect.type}`,
      params: { ...effect.params },
      keyframes: effect.keyframes
        ? Object.fromEntries(Object.entries(effect.keyframes).map(([key, frames]) => [key, frames.map((frame) => ({ ...frame, ...(frame.bezier ? { bezier: [...frame.bezier] as [number, number, number, number] } : {}) }))]))
        : undefined,
    })),
  };
}

/** Validate imported files and discard unknown/unsafe fields before they reach a timeline clip. */
export function parseEffectStackTemplate(input: string | unknown): EffectStackTemplate {
  let parsed: unknown = input;
  if (typeof input === 'string') {
    try {
      parsed = JSON.parse(input);
    } catch {
      throw new Error('This file is not valid JSON. Import a .kxtemplate file exported from Kinetix Editor.');
    }
  }
  if (!isRecord(parsed) || parsed.format !== 'kinetix-effect-stack-template' || parsed.version !== 1 || !Array.isArray(parsed.effects)) {
    throw new Error('Unsupported template format. Choose a Kinetix .kxtemplate file.');
  }
  const effects: EffectItem[] = [];
  const seen = new Set<EffectType>();
  for (const [index, candidate] of parsed.effects.entries()) {
    if (!isRecord(candidate) || typeof candidate.type !== 'string' || !EFFECT_TYPES.has(candidate.type as EffectType)) continue;
    const type = candidate.type as EffectType;
    if (seen.has(type)) continue;
    seen.add(type);
    const definition = EFFECT_LIBRARY.find((entry) => entry.type === type)!;
    const rawParams = isRecord(candidate.params) ? candidate.params : {};
    const params = { ...definition.defaultParams };
    for (const [key, value] of Object.entries(rawParams)) {
      if (key in definition.defaultParams && Number.isFinite(Number(value))) {
        params[key] = Number(value);
      }
    }
    const id = `imported_${type}_${index}`;
    effects.push({
      id,
      type,
      name: typeof candidate.name === 'string' ? candidate.name.slice(0, 80) : definition.name,
      enabled: typeof candidate.enabled === 'boolean' ? candidate.enabled : true,
      params,
      keyframes: safeKeyframes(candidate.keyframes, id),
      ...(definition.pluginId ? { pluginId: definition.pluginId, pluginEffectId: definition.pluginEffectId } : {}),
    });
  }
  if (!effects.length) throw new Error('This template contains no supported effects.');
  const name = typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim().slice(0, 80) : 'Imported Effect Template';
  const description = typeof parsed.description === 'string' ? parsed.description.slice(0, 240) : 'Imported Kinetix effect template.';
  return {
    format: 'kinetix-effect-stack-template',
    version: 1,
    id: typeof parsed.id === 'string' ? parsed.id.slice(0, 100) : `imported_${Date.now()}`,
    name,
    description,
    effects,
  };
}

/** Give every applied stack a fresh identity while preserving parameter animation. */
export function instantiateEffectStack(effects: EffectItem[]): EffectItem[] {
  const stamp = Date.now();
  return effects.map((effect, index) => {
    const id = `fx_template_${stamp}_${index}_${Math.random().toString(36).slice(2, 6)}`;
    return {
      ...effect,
      id,
      params: { ...effect.params },
      keyframes: effect.keyframes
        ? Object.fromEntries(Object.entries(effect.keyframes).map(([key, frames]) => [key, frames.map((frame, frameIndex) => ({
            ...frame,
            id: `kf_${id}_${key}_${frameIndex}`,
            ...(frame.bezier ? { bezier: [...frame.bezier] as [number, number, number, number] } : {}),
          }))]))
        : undefined,
    };
  });
}
