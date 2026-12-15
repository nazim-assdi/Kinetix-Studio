import type { MotionPresetItem } from '../types/editor';
import { SURFACE_CONCEPTS, SURFACE_CATEGORIES, type SurfacePattern } from './surfaceConceptCatalog';

export interface ProceduralTexturePreset {
  id: string;
  category: string;
  categoryId: string;
  name: string;
  description: string;
  index: number;
  seed: number;
  scale: number;
  roughness: number;
  palette: readonly [number, number, number, number, number, number];
  pattern: SurfacePattern;
}

function hashString(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

const presets: ProceduralTexturePreset[] = SURFACE_CONCEPTS.map((concept, index) => {
  const seed = hashString(concept.category + '|' + concept.name);
  const scale = 0.58 + (seed % 2731) / 1000;
  const roughness = Math.max(0.04, Math.min(1, concept.roughness + (((seed >>> 9) % 17) - 8) / 180));
  return {
    id: 'texture_' + String(index + 1).padStart(4, '0'),
    category: concept.category,
    categoryId: concept.categoryId,
    name: concept.name,
    description: concept.name + ' — ' + concept.category +
      '. Individually named procedural surface with its own deterministic grain, relief, scale, roughness and seamless material pattern.',
    index: index + 1,
    seed,
    scale,
    roughness,
    palette: concept.palette,
    pattern: concept.pattern,
  };
});

const leatherPresets = presets.filter((preset) => preset.pattern === 'leather');
if (presets.length !== 1480 || new Set(presets.map((preset) => preset.categoryId + '|' + preset.name)).size !== 1480 ||
  new Set(presets.map((preset) => preset.seed)).size !== 1480 || leatherPresets.length !== 500 || new Set(leatherPresets.map((preset) => preset.categoryId)).size !== 25) {
  throw new Error('Kinetix must expose 1,480 unique materials, including 500 leather designs across 25 categories.');
}

export const PROCEDURAL_TEXTURE_PRESETS: readonly ProceduralTexturePreset[] = presets;
export const LEATHER_TEXTURE_PRESETS: readonly ProceduralTexturePreset[] = leatherPresets;
export const LEATHER_TEXTURE_COUNT = LEATHER_TEXTURE_PRESETS.length;
export const LEATHER_TEXTURE_PRESET_IDS: ReadonlySet<string> = new Set(LEATHER_TEXTURE_PRESETS.map((preset) => preset.id));
export const PROCEDURAL_TEXTURE_CATEGORIES = SURFACE_CATEGORIES;
export const PROCEDURAL_TEXTURE_CATALOG: MotionPresetItem[] = presets.map((preset) => ({
  id: 'lib_' + preset.id,
  name: preset.name,
  vendor: 'FX',
  category: 'Textures',
  assetSubcategory: preset.category,
  description: preset.description,
  accentColor: '#' + preset.palette.slice(3, 6).map((value) => Math.round(value).toString(16).padStart(2, '0')).join(''),
  texturePresetId: preset.id,
}));

const thumbnailCache = new Map<string, string>();

function hashNoise(x: number, y: number, seed: number): number {
  const value = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return value - Math.floor(value);
}
function smoothNoise(x: number): number {
  return x * x * (3 - 2 * x);
}
function valueNoise(u: number, v: number, frequency: number, seed: number): number {
  const x = u * frequency, y = v * frequency;
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const tx = smoothNoise(x - x0), ty = smoothNoise(y - y0);
  const sample = (ix: number, iy: number) => hashNoise((ix % frequency + frequency) % frequency, (iy % frequency + frequency) % frequency, seed);
  const a = sample(x0, y0) * (1 - tx) + sample(x0 + 1, y0) * tx;
  const b = sample(x0, y0 + 1) * (1 - tx) + sample(x0 + 1, y0 + 1) * tx;
  return a * (1 - ty) + b * ty;
}
function mix(a: number, b: number, t: number): number { return a + (b - a) * t; }
function smoothStep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / Math.max(0.0001, b - a)));
  return t * t * (3 - 2 * t);
}

export function renderProceduralTextureDataUrl(presetId: string, size = 256): string | null {
  const cached = thumbnailCache.get(presetId + ':' + size);
  if (cached) return cached;
  const exactPreset = presets.find((item) => item.id === presetId);
  const legacyId = /^texture_(.+)_([0-9]{2})$/.exec(presetId);
  const preset = exactPreset ?? (legacyId
    ? presets[hashString(legacyId[1] + ':' + legacyId[2]) % presets.length]
    : undefined);
  if (!preset || typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  const image = context.createImageData(size, size);
  const [r0, g0, b0, r1, g1, b1] = preset.palette;
  const timeSeed = preset.seed;
  const freq = Math.max(2, Math.round(7 * preset.scale));
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const n0 = valueNoise(u, v, freq, timeSeed);
      const n1 = valueNoise(u, v, freq * 2, timeSeed + 13);
      const n2 = valueNoise(u, v, freq * 4, timeSeed + 29);
      const n3 = valueNoise(u, v, freq * 8, timeSeed + 53);
      const broad = n0 * 0.5 + n1 * 0.27 + n2 * 0.15 + n3 * 0.08;
      const detail = n2 * 0.65 + n3 * 0.35;
      let pattern = broad;
      const grain = preset.scale * (0.6 + (preset.seed % 7) * 0.08);
      if (preset.pattern === 'wood') {
        const warp = (n0 - 0.5) * 0.2 + (n1 - 0.5) * 0.08;
        const grainCycles = 9 + (preset.seed % 9);
        const phase = (v * grainCycles + warp * 0.16 + n2 * 0.025) * Math.PI * 2;
        pattern = 0.52 + 0.23 * Math.sin(phase) + (n2 - 0.5) * 0.5;
      } else if (preset.pattern === 'metal') {
        const axis = preset.seed % 2 ? v : u;
        const cycles = 18 + (preset.seed % 17);
        pattern = 0.54 + (n3 - 0.5) * 0.35 + Math.sin(axis * cycles * Math.PI * 2) * 0.055;
      } else if (preset.pattern === 'fabric') {
        const cycles = 24 + (preset.seed % 17);
        const gx = Math.pow(Math.max(0, Math.cos(u * cycles * Math.PI * 2)), 12);
        const gy = Math.pow(Math.max(0, Math.cos(v * cycles * Math.PI * 2)), 12);
        pattern = 0.4 + (gx + gy) * 0.19 + broad * 0.25;
      } else if (preset.pattern === 'marble') {
        const vein = Math.abs(Math.sin((u * 7 + v * 4 + (n0 - 0.5) * 1.8) * Math.PI * 2 + n1 * 3));
        pattern = 0.62 - smoothStep(0.0, 0.22, vein) * 0.25 + broad * 0.22;
      } else if (preset.pattern === 'tile') {
        const cells = 4 + (preset.seed % 8);
        const gx = Math.min(u * cells % 1, 1 - (u * cells % 1));
        const gy = Math.min(v * cells % 1, 1 - (v * cells % 1));
        const grout = Math.min(gx, gy);
        pattern = broad * 0.65 + smoothStep(0.015, 0.075, grout) * 0.24 + detail * 0.1;
      } else if (preset.pattern === 'glass') {
        const rings = Math.sin((Math.sin(u * Math.PI * 8) + Math.sin(v * Math.PI * 8)) * 2.1 + n0 * 2.4 + n1 * 1.1);
        pattern = 0.55 + rings * 0.12 + (n2 - 0.5) * 0.35;
      } else if (preset.pattern === 'water') {
        const wave = Math.sin((v * 12 + n0 * 2.8 + Math.sin(u * Math.PI * 16) * 0.3) * Math.PI * 2);
        pattern = 0.5 + wave * 0.18 + broad * 0.32;
      } else if (preset.pattern === 'grunge') {
        const fleck = n3;
        pattern = broad * 0.52 + (fleck > 0.92 ? -0.45 : fleck < 0.035 ? 0.28 : 0.16) + n3 * 0.3;
      } else if (preset.pattern === 'sand') {
        const cells = Math.max(16, Math.round(32 * grain));
        const grainNoise = valueNoise(u, v, cells, timeSeed + 191);
        pattern = broad * 0.42 + grainNoise * 0.45 + n2 * 0.13;
      } else if (preset.pattern === 'paper') {
        const fiber = Math.sin((u * 6 + v * 11 + n1 * 0.4) * Math.PI * 2) * 0.06;
        pattern = 0.5 + broad * 0.34 + fiber + (n3 - 0.5) * 0.18;
      } else if (preset.pattern === 'digital') {
        const cells = 12 + (preset.seed % 13);
        const cellX = Math.floor(u * cells) % cells;
        const cellY = Math.floor(v * cells) % cells;
        const cellNoise = valueNoise(u, v, cells, timeSeed + 77);
        const stepped = Math.round(cellNoise * 8) / 8;
        pattern = 0.5 + broad * 0.25 + (stepped - 0.5) * 0.45;
      } else if (preset.pattern === 'geometric') {
        const cycles = 4 + (preset.seed % 8);
        const gx = Math.abs(Math.sin(u * Math.PI * 2 * cycles));
        const gy = Math.abs(Math.sin(v * Math.PI * 2 * cycles));
        pattern = 0.35 + Math.min(gx, gy) * 0.45 + broad * 0.2;
      } else if (preset.pattern === 'rubber') {
        const xCycles = 8 + (preset.seed % 7);
        const yCycles = 3 + (preset.seed % 5);
        const ridges = Math.sin((u * xCycles + v * yCycles) * Math.PI * 2);
        pattern = 0.42 + ridges * 0.08 + broad * 0.45;
      } else if (preset.pattern === 'organic') {
        const cells = Math.sin((n0 * 4 + n1 * 1.5) * Math.PI);
        pattern = 0.5 + cells * 0.15 + (broad - 0.5) * 0.55 + (n3 - 0.5) * 0.2;
      } else if (preset.pattern === 'leather') {
        const variant = preset.seed % 12, angle = (preset.seed % 6283) / 1000;
        const lx = u * Math.cos(angle) + v * Math.sin(angle), ly = -u * Math.sin(angle) + v * Math.cos(angle);
        const fineGrain = valueNoise(u, v, Math.max(8, freq * 5), timeSeed + 101);
        const pores = valueNoise(u, v, Math.max(12, freq * 9), timeSeed + 211);
        const grainLines = Math.sin((ly * (20 + preset.seed % 19) + (n0 - 0.5) * 0.18) * Math.PI * 2);
        const pebble = Math.sin((lx * (18 + preset.seed % 13) + Math.sin(ly * 17) * 0.045) * Math.PI * 2) * Math.sin((ly * (17 + preset.seed % 11) + Math.sin(lx * 16) * 0.04) * Math.PI * 2);
        if (variant <= 1) pattern = 0.51 + (broad - 0.5) * 0.42 + grainLines * 0.035 + (pores - 0.5) * 0.12;
        else if (variant <= 3) pattern = 0.49 + (broad - 0.5) * 0.34 + pebble * 0.12 + (fineGrain - 0.5) * 0.12;
        else if (variant === 4) {
          const rows = 6 + (preset.seed % 5), cols = 7 + ((preset.seed >>> 5) % 5);
          const sx = Math.abs(((u * cols + 0.24 * Math.sin(v * rows * Math.PI * 2)) % 1) - 0.5), sy = Math.abs(((v * rows) % 1) - 0.5);
          pattern = 0.45 + smoothStep(0.22, 0.48, Math.min(sx, sy)) * 0.18 + broad * 0.24 + pores * 0.13;
        } else if (variant === 5) {
          const nap = Math.sin((lx * (40 + preset.seed % 31) + (n1 - 0.5) * 0.3) * Math.PI * 2);
          pattern = 0.48 + (broad - 0.5) * 0.38 + nap * 0.08 + fineGrain * 0.12;
        } else if (variant === 6) {
          const cross = Math.sin(lx * (26 + preset.seed % 9) * Math.PI * 2) * Math.sin(ly * (24 + preset.seed % 7) * Math.PI * 2);
          pattern = 0.47 + (broad - 0.5) * 0.3 + Math.abs(cross) * 0.22 + (n3 - 0.5) * 0.12;
        } else if (variant === 7) {
          const gloss = Math.pow(Math.max(0, Math.sin((lx * 5 + ly * 2 + n0 * 0.4) * Math.PI * 2)), 8);
          pattern = 0.42 + broad * 0.2 + gloss * 0.26 + (fineGrain - 0.5) * 0.09;
        } else if (variant === 8) {
          const hx = Math.min((u * 30) % 1, 1 - ((u * 30) % 1)), hy = Math.min((v * 30) % 1, 1 - ((v * 30) % 1));
          pattern = 0.38 + smoothStep(0.035, 0.12, Math.hypot(hx, hy)) * 0.28 + broad * 0.2 + fineGrain * 0.14;
        } else if (variant === 9) {
          const diamond = Math.abs(((lx * 12 + ly * 12) % 1) - 0.5) + Math.abs(((lx * 12 - ly * 12) % 1) - 0.5);
          pattern = 0.43 + smoothStep(0.24, 0.72, diamond) * 0.26 + broad * 0.24 + n2 * 0.07;
        } else if (variant === 10) {
          const crease = Math.sin((ly * 7 + (n0 - 0.5) * 0.3) * Math.PI * 2), scratch = valueNoise(u, v, Math.max(5, freq * 2), timeSeed + 307);
          pattern = 0.5 + (broad - 0.5) * 0.42 + crease * 0.1 + (scratch - 0.5) * 0.16;
        } else {
          const weave = Math.sin(lx * 23 * Math.PI * 2) * Math.cos(ly * 21 * Math.PI * 2);
          pattern = 0.48 + (broad - 0.5) * 0.32 + weave * 0.11 + (fineGrain - 0.5) * 0.15;
        }
      }
      const lighting = 0.94 + 0.06 * Math.sin((u * 2 + v * 3) * Math.PI * 2);
      const t = Math.max(0, Math.min(1, pattern * lighting));
      const i = (y * size + x) * 4;
      image.data[i] = mix(r0, r1, t);
      image.data[i + 1] = mix(g0, g1, t);
      image.data[i + 2] = mix(b0, b1, t);
      image.data[i + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  if (size <= 256) {
    const url = canvas.toDataURL('image/png');
    if (thumbnailCache.size > 240) thumbnailCache.clear();
    thumbnailCache.set(presetId + ':' + size, url);
    return url;
  }
  const url = canvas.toDataURL('image/png');
  return url;
}
