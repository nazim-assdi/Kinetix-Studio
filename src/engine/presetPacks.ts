import type {
  CatalogAssetTemplate,
  CatalogMotionVariant,
  EffectType,
  MotionPresetItem,
  PresetCategory,
  TimelineTransitionStyle,
} from '../types/editor';

export const KINETIX_PRESET_PACK_FORMAT = 'kinetix-preset-pack' as const;
export const KINETIX_PRESET_PACK_VERSION = 1 as const;

export interface KinetixPresetPackDocument {
  format: typeof KINETIX_PRESET_PACK_FORMAT;
  version: typeof KINETIX_PRESET_PACK_VERSION;
  pack: { id: string; name: string; description: string; author: string };
  presets: MotionPresetItem[];
}

export interface InstalledKinetixPresetPack {
  id: string;
  name: string;
  description: string;
  author: string;
  enabled: boolean;
  presets: MotionPresetItem[];
}

const CATEGORIES: readonly PresetCategory[] = [
  'Animation', 'Transition', 'Graphics', '3D Rig', 'Effects', 'Color LUT',
  'Titles', 'Shapes', 'Backgrounds', 'Particles', 'Visualizers', 'Icons',
  'Frames', 'Callouts', 'Dividers', 'Captions', 'Infographics', 'Social Kits',
  'UI Elements', 'Decorative', 'Textures', 'Icon Sets', 'PNG Assets',
];

const EFFECT_TYPES = new Set<string>([
  'blur', 'motionblur', 'glow', 'color', 'hue_sat', 'tint', 'vignette',
  'chromatic', 'glitch', 'dropshadow', 'filmgrain', 'lensflare', 'wavewarp',
  'posterize', 'chromakey', 'lumakey', 'spill_suppress', 'sharpen', 'pixelate',
  'halation', 'invert', 'threshold', 'solarize', 'emboss', 'edges', 'mirror',
  'radialblur', 'fastboxblur', 'directionalblur', 'channelblur', 'unsharpmask',
  'crossblur', 'blackwhite', 'exposure', 'vibrance', 'duotone', 'channelmixer',
  'bulge', 'spherize', 'twirl', 'ripple', 'offset', 'kaleidoscope',
  'turbulentdisplace', 'fourcolorgradient', 'checkerboard', 'grid', 'lightsweep',
  'edgeglow', 'noise', 'fractalnoise', 'scanlines', 'halftone', 'filmdamage',
  'vhs', 'lensdistortion', 'bevelalpha', 'channelshift', 'mattechoker',
]);

const TRANSITION_STYLES = new Set<string>([
  'cross-dissolve', 'dip-black', 'dip-white', 'wipe', 'push', 'zoom',
  'whip', 'spin', 'glitch', 'flash', 'film-burn', 'blur-dissolve',
  'iris', 'radial', 'tile-shatter', 'card-flip-3d',
]);
const EASINGS = new Set<string>(['linear', 'ease-in', 'ease-out', 'ease-in-out', 'bezier', 'elastic', 'overshoot']);
const DIRECTIONS = new Set<string>(['left', 'right', 'up', 'down', 'top-left', 'top-right', 'bottom-left', 'bottom-right', 'center']);
const LUT_MOODS = new Set<string>(['cinema', 'commercial', 'documentary', 'music-video', 'wedding', 'sci-fi', 'travel', 'tech']);
const ASSET_KINDS = new Set<string>(['text', 'shape', 'solid', 'particles', 'visualizer', 'path', 'caption']);
const CORE_MOTION_IDS = new Set([
  'elastic_pop_in', 'smooth_slide_in', 'flip_3d_in', 'kinetic_scale_drop',
  'parallax_float', 'fade_lift_in', 'zoom_reveal', 'spin_reveal',
  'flip_x_reveal', 'rubber_pop', 'tilt_settle',
  'whip_pan_transition', 'zoom_punch_transition', 'glitch_flicker_in',
  'film_burn_flash', 'cyber_neon_title', 'lower_third_pack',
  'hud_callout_pack', 'camera_3d_push', 'three_point_light',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function cleanText(value: unknown, fallback = '', limit = 240): string {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, limit) : fallback;
}

function slug(value: string): string {
  return value.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'custom-pack';
}

function finite(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

/** Bounded JSON-only clone: imported packs can never carry executable code or prototype keys. */
function cleanJson(value: unknown, depth = 0): unknown {
  if (depth > 8) throw new Error('Preset data is nested too deeply.');
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Preset data contains a non-finite number.');
    return value;
  }
  if (typeof value === 'string') {
    if (value.length > 3000) throw new Error('Preset text is too long.');
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length > 500) throw new Error('Preset array exceeds the allowed size.');
    return value.map((entry) => cleanJson(entry, depth + 1));
  }
  if (!isRecord(value)) throw new Error('Preset data must contain plain JSON values only.');
  const entries = Object.entries(value);
  if (entries.length > 250) throw new Error('Preset object contains too many fields.');
  const result: Record<string, unknown> = {};
  for (const [key, entry] of entries) {
    if (['__proto__', 'prototype', 'constructor'].includes(key.toLowerCase())) continue;
    if (/^(script|code|jsx|javascript|eval|onload|onerror)$/i.test(key)) continue;
    if (entry === undefined) continue;
    result[key] = cleanJson(entry, depth + 1);
  }
  return result;
}

function cleanAssetTemplate(value: unknown): CatalogAssetTemplate | undefined {
  if (!isRecord(value) || !ASSET_KINDS.has(String(value.kind))) return undefined;
  const cleaned = cleanJson(value) as Record<string, unknown>;
  const duration = finite(value.duration, 6, 0.05, 600);
  const offset = isRecord(value.offset) ? value.offset : {};
  const safeOffset = {
    x: finite(offset.x, 0, -100000, 100000),
    y: finite(offset.y, 0, -100000, 100000),
    scale: finite(offset.scale, 100, 0, 10000),
    rotation: finite(offset.rotation, 0, -360000, 360000),
    opacity: finite(offset.opacity, 100, 0, 100),
  };
  return {
    ...(cleaned as unknown as CatalogAssetTemplate),
    kind: value.kind as CatalogAssetTemplate['kind'],
    duration,
    offset: safeOffset,
  };
}

function cleanMotionVariant(value: unknown): CatalogMotionVariant | undefined {
  if (!isRecord(value)) return undefined;
  const direction = typeof value.direction === 'string' && DIRECTIONS.has(value.direction) ? value.direction as CatalogMotionVariant['direction'] : undefined;
  const easing = typeof value.easing === 'string' && EASINGS.has(value.easing) ? value.easing as CatalogMotionVariant['easing'] : undefined;
  const bezierValue = Array.isArray(value.bezier) && value.bezier.length === 4 && value.bezier.every((n) => typeof n === 'number' && Number.isFinite(n))
    ? value.bezier.map((n) => finite(n, 0, -4, 4)) as [number, number, number, number]
    : undefined;
  return {
    ...(direction ? { direction } : {}),
    ...(easing ? { easing } : {}),
    ...(bezierValue ? { bezier: bezierValue } : {}),
    ...(typeof value.intensity === 'number' ? { intensity: finite(value.intensity, 1, 0.1, 3) } : {}),
    ...(typeof value.duration === 'number' ? { duration: finite(value.duration, 0.8, 0.01, 600) } : {}),
  };
}

function cleanPreset(value: unknown, packId: string, index: number): MotionPresetItem {
  if (!isRecord(value)) throw new Error('A preset entry is not a valid object.');
  const sourceId = cleanText(value.id, 'preset-' + (index + 1), 80);
  const name = cleanText(value.name, '', 100);
  if (!name) throw new Error('Every preset must have a name.');
  if (typeof value.category !== 'string' || !CATEGORIES.includes(value.category as PresetCategory)) {
    throw new Error('Unsupported preset category for "' + name + '".');
  }
  const category = value.category as PresetCategory;
  const accentColor = typeof value.accentColor === 'string' && /^#[0-9a-f]{6}$/i.test(value.accentColor)
    ? value.accentColor.toUpperCase()
    : '#5B8DEF';
  const result: MotionPresetItem = {
    id: sourceId.startsWith('custom_' + packId + '_') && /^[a-z0-9_-]{1,120}$/i.test(sourceId)
      ? sourceId
      : 'custom_' + packId + '_' + slug(sourceId) + '_' + (index + 1),
    name,
    vendor: 'FX',
    category,
    description: cleanText(value.description, 'Imported Kinetix preset.', 500),
    accentColor,
  };

  const assetSubcategory = cleanText(value.assetSubcategory, '', 80);
  if (assetSubcategory) result.assetSubcategory = assetSubcategory;
  if (typeof value.sfxPreset === 'string' && /^(sfx-(whoosh|glitch|boom|shimmer)|sfx-pack-\d{1,4})$/.test(value.sfxPreset)) {
    result.sfxPreset = value.sfxPreset as MotionPresetItem['sfxPreset'];
  }
  if (typeof value.transitionStyle === 'string' && TRANSITION_STYLES.has(value.transitionStyle)) {
    result.transitionStyle = value.transitionStyle as TimelineTransitionStyle;
  }
  if (typeof value.basePresetId === 'string' && CORE_MOTION_IDS.has(value.basePresetId)) {
    result.basePresetId = value.basePresetId;
  }
  if (typeof value.effectType === 'string' && EFFECT_TYPES.has(value.effectType)) {
    result.effectType = value.effectType as EffectType;
  }
  if (isRecord(value.effectParams)) {
    const params: Record<string, number> = {};
    for (const [key, raw] of Object.entries(value.effectParams).slice(0, 100)) {
      if (/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(key) && typeof raw === 'number' && Number.isFinite(raw)) {
        params[key] = finite(raw, 0, -1000000, 1000000);
      }
    }
    if (Object.keys(params).length) result.effectParams = params;
  }
  const lutName = cleanText(value.lutName, '', 100);
  if (lutName) result.lutName = lutName;
  if (typeof value.lutStrength === 'number') result.lutStrength = finite(value.lutStrength, 1, 0, 1);
  if (typeof value.lutMood === 'string' && LUT_MOODS.has(value.lutMood)) result.lutMood = value.lutMood as NonNullable<MotionPresetItem['lutMood']>;
  const motionVariant = cleanMotionVariant(value.motionVariant);
  if (motionVariant) result.motionVariant = motionVariant;

  if (isRecord(value.assetTemplate)) {
    const template = cleanAssetTemplate(value.assetTemplate);
    if (template) result.assetTemplate = template;
  }
  if (Array.isArray(value.assetTemplates)) {
    const templates = value.assetTemplates.slice(0, 24).map(cleanAssetTemplate).filter((item): item is CatalogAssetTemplate => Boolean(item));
    if (templates.length) result.assetTemplates = templates;
  }
  return result;
}

export function parseKinetixPresetPack(input: string | unknown): KinetixPresetPackDocument {
  let raw: unknown = input;
  if (typeof input === 'string') {
    try { raw = JSON.parse(input); }
    catch { throw new Error('The selected file is not valid JSON.'); }
  }
  if (!isRecord(raw) || raw.format !== KINETIX_PRESET_PACK_FORMAT) {
    throw new Error('This is not a Kinetix preset pack. Use a .kxtpack exported from Kinetix Studio.');
  }
  if (raw.version !== KINETIX_PRESET_PACK_VERSION) throw new Error('Unsupported Kinetix preset pack version.');
  if (!isRecord(raw.pack) || !Array.isArray(raw.presets)) throw new Error('The preset pack manifest is incomplete.');
  if (raw.presets.length < 1 || raw.presets.length > 500) throw new Error('A Kinetix preset pack must contain between 1 and 500 presets.');
  const name = cleanText(raw.pack.name, '', 72);
  if (!name) throw new Error('The preset pack must have a name.');
  const id = slug(cleanText(raw.pack.id, name, 80));
  const presets = raw.presets.map((preset, index) => cleanPreset(preset, id, index));
  return {
    format: KINETIX_PRESET_PACK_FORMAT,
    version: KINETIX_PRESET_PACK_VERSION,
    pack: {
      id,
      name,
      description: cleanText(raw.pack.description, 'Kinetix custom preset collection.', 500),
      author: cleanText(raw.pack.author, 'Kinetix Studio user', 72),
    },
    presets,
  };
}

export function createKinetixPresetPack(
  name: string,
  presets: MotionPresetItem[],
  description = 'A custom Kinetix motion and effects collection.',
  author = 'Kinetix Studio user',
): KinetixPresetPackDocument {
  const title = cleanText(name, '', 72);
  if (!title) throw new Error('Enter a name for this preset pack.');
  if (!Array.isArray(presets) || presets.length < 1 || presets.length > 500) {
    throw new Error('Export between 1 and 500 presets per pack.');
  }
  return parseKinetixPresetPack({
    format: KINETIX_PRESET_PACK_FORMAT,
    version: KINETIX_PRESET_PACK_VERSION,
    pack: { id: slug(title), name: title, description, author },
    presets: presets.map((preset) => {
      const { audioAssetUrl: _audioAssetUrl, audioAssetDuration: _audioAssetDuration, audioAssetLicense: _audioAssetLicense, audioAssetSource: _audioAssetSource, ...portable } = preset;
      return cleanJson(portable);
    }),
  });
}

export function readInstalledKinetixPresetPacks(storageValue: string | null): InstalledKinetixPresetPack[] {
  if (!storageValue) return [];
  try {
    const raw: unknown = JSON.parse(storageValue);
    if (!Array.isArray(raw)) return [];
    return raw.slice(0, 100).flatMap((entry): InstalledKinetixPresetPack[] => {
      if (!isRecord(entry)) return [];
      try {
        const pack = parseKinetixPresetPack({
          format: KINETIX_PRESET_PACK_FORMAT,
          version: KINETIX_PRESET_PACK_VERSION,
          pack: entry,
          presets: entry.presets,
        });
        return [{ ...pack.pack, presets: pack.presets, enabled: entry.enabled !== false }];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}
