import type { MotionPresetItem } from '../types/editor';

export interface ProceduralTexturePreset {
  id: string;
  familyId: string;
  familyName: string;
  name: string;
  description: string;
  index: number;
  seed: number;
  scale: number;
  roughness: number;
  palette: readonly [number, number, number, number, number, number];
  pattern: 'stone' | 'marble' | 'wood' | 'metal' | 'fabric' | 'paper' | 'tile' | 'glass' | 'organic' | 'grunge' | 'water' | 'digital' | 'geometric' | 'rubber' | 'sand';
}

const families: Array<{
  id: string; name: string; pattern: ProceduralTexturePreset['pattern'];
  palette: readonly [number, number, number, number, number, number];
  roughness: number; description: string;
}> = [
  { id: 'concrete', name: 'Concrete & Cement', pattern: 'stone', palette: [78, 78, 76, 184, 181, 170], roughness: .92, description: 'Architectural concrete, poured cement and aggregate surfaces' },
  { id: 'marble', name: 'Marble & Veined Stone', pattern: 'marble', palette: [54, 62, 72, 226, 221, 211], roughness: .24, description: 'Luxury marble with fine mineral veins and natural depth' },
  { id: 'granite', name: 'Granite & Terrazzo', pattern: 'stone', palette: [48, 51, 54, 190, 184, 166], roughness: .72, description: 'Granular granite, speckled terrazzo and composite stone' },
  { id: 'slate', name: 'Slate & Shale', pattern: 'stone', palette: [25, 37, 48, 132, 145, 151], roughness: .84, description: 'Layered slate, dark shale and cleft stone' },
  { id: 'sandstone', name: 'Sandstone & Limestone', pattern: 'sand', palette: [105, 78, 50, 222, 194, 147], roughness: .88, description: 'Sedimentary stone, warm limestone and carved sandstone' },
  { id: 'oak', name: 'Oak & Natural Timber', pattern: 'wood', palette: [54, 29, 14, 190, 125, 65], roughness: .72, description: 'Natural oak grain, timber pores and saw-cut wood' },
  { id: 'walnut', name: 'Walnut & Dark Wood', pattern: 'wood', palette: [28, 16, 12, 126, 76, 43], roughness: .58, description: 'Rich walnut, dark hardwood and figured veneer' },
  { id: 'bamboo', name: 'Bamboo & Rattan', pattern: 'wood', palette: [74, 67, 34, 205, 181, 111], roughness: .68, description: 'Bamboo fibers, cane and woven rattan' },
  { id: 'aluminum', name: 'Brushed Aluminum', pattern: 'metal', palette: [63, 72, 83, 215, 222, 228], roughness: .28, description: 'Anodized and brushed aluminium with directional grain' },
  { id: 'steel', name: 'Steel & Stainless', pattern: 'metal', palette: [35, 43, 53, 180, 192, 201], roughness: .3, description: 'Stainless steel, cold rolled metal and satin steel' },
  { id: 'copper', name: 'Copper & Brass', pattern: 'metal', palette: [54, 30, 18, 208, 139, 82], roughness: .38, description: 'Copper, brass, bronze and warm metal patina' },
  { id: 'rust', name: 'Rust & Corroded Metal', pattern: 'grunge', palette: [45, 24, 14, 184, 103, 51], roughness: .95, description: 'Oxidized metal, rust bloom and corroded industrial surfaces' },
  { id: 'leather', name: 'Leather & Suede', pattern: 'organic', palette: [35, 20, 14, 153, 97, 59], roughness: .76, description: 'Fine leather pores, suede nap and embossed hides' },
  { id: 'denim', name: 'Denim & Canvas', pattern: 'fabric', palette: [14, 32, 56, 105, 138, 171], roughness: .9, description: 'Denim weave, canvas, twill and heavy cotton' },
  { id: 'linen', name: 'Linen & Silk', pattern: 'fabric', palette: [88, 79, 64, 230, 220, 194], roughness: .54, description: 'Natural linen, silk, satin and woven cloth' },
  { id: 'wool', name: 'Wool & Knit', pattern: 'fabric', palette: [55, 48, 43, 185, 170, 151], roughness: .98, description: 'Wool fibers, knit loops, felt and carpet pile' },
  { id: 'paper', name: 'Paper & Cardstock', pattern: 'paper', palette: [115, 104, 82, 244, 235, 213], roughness: .82, description: 'Uncoated paper, handmade stock, pulp and cardboard' },
  { id: 'ceramic', name: 'Ceramic & Porcelain', pattern: 'tile', palette: [72, 86, 96, 230, 229, 217], roughness: .22, description: 'Glazed ceramic, porcelain, enamel and fired clay' },
  { id: 'brick', name: 'Brick & Masonry', pattern: 'tile', palette: [66, 30, 21, 184, 98, 65], roughness: .94, description: 'Brickwork, mortar, masonry and reclaimed brick' },
  { id: 'glass', name: 'Glass & Crystal', pattern: 'glass', palette: [45, 91, 111, 206, 232, 237], roughness: .1, description: 'Frosted, etched, translucent and faceted glass' },
  { id: 'ice', name: 'Ice & Frost', pattern: 'glass', palette: [100, 145, 169, 238, 250, 255], roughness: .16, description: 'Ice crystals, frost bloom and frozen surfaces' },
  { id: 'water', name: 'Water & Liquid', pattern: 'water', palette: [5, 38, 61, 67, 163, 190], roughness: .08, description: 'Ripples, liquid caustics and flowing water' },
  { id: 'sand', name: 'Sand & Soil', pattern: 'sand', palette: [75, 54, 33, 210, 177, 126], roughness: .98, description: 'Fine sand, earth, soil, gravel and sediment' },
  { id: 'plaster', name: 'Plaster & Paint', pattern: 'organic', palette: [66, 66, 62, 226, 220, 204], roughness: .78, description: 'Painted walls, stucco, plaster and limewash' },
  { id: 'grunge', name: 'Grunge & Distressed', pattern: 'grunge', palette: [25, 25, 25, 172, 147, 118], roughness: .98, description: 'Scratches, dust, stains, peeling paint and distressed overlays' },
];

const variants = [
  'Micro Grain', 'Fine Grain', 'Medium Grain', 'Coarse Grain', 'Soft Noise',
  'Natural Variation', 'Aged Surface', 'Weathered Surface', 'Polished Finish', 'Satin Finish',
  'Matte Finish', 'Rough Finish', 'Fine Pores', 'Deep Pores', 'Linear Grain',
  'Cross Grain', 'Broken Veins', 'Fine Veins', 'Clouded Veins', 'Speckled Detail',
  'Dense Detail', 'Sparse Detail', 'Soft Relief', 'Deep Relief', 'Worn Edges',
  'Industrial Finish', 'Studio Finish', 'Architectural Finish', 'Premium Finish', 'Vintage Finish',
  'Clean Sample', 'Organic Sample', 'Directional Pattern', 'Random Pattern', 'Layered Pattern',
  'High Contrast', 'Low Contrast', 'Warm Variation', 'Cool Variation', 'Signature Finish',
];

const presets: ProceduralTexturePreset[] = [];
const catalog: MotionPresetItem[] = [];
let serial = 1;
for (const family of families) {
  for (let variant = 0; variant < variants.length; variant++) {
    const id = 'texture_' + family.id + '_' + String(variant + 1).padStart(2, '0');
    const seed = 7919 * serial + 104729 * (variant + 1);
    const scale = 0.65 + ((variant * 17) % 41) / 18;
    const roughness = Math.max(0.04, Math.min(1, family.roughness + (((variant * 7) % 13) - 6) / 100));
    const item: ProceduralTexturePreset = {
      id, familyId: family.id, familyName: family.name,
      name: family.name + ' · ' + variants[variant] + ' ' + String(variant + 1).padStart(2, '0'),
      description: family.description + '. ' + variants[variant] + ' procedural variant with seamless pattern sampling, adjustable scale and physically-based roughness metadata.',
      index: variant + 1, seed, scale, roughness, palette: family.palette, pattern: family.pattern,
    };
    presets.push(item);
    catalog.push({
      id: 'lib_' + id,
      name: item.name,
      vendor: 'FX',
      category: 'Textures',
      description: item.description,
      accentColor: '#' + family.palette.slice(3, 6).map((v) => Math.round(v).toString(16).padStart(2, '0')).join(''),
      texturePresetId: id,
    });
    serial++;
  }
}

export const PROCEDURAL_TEXTURE_PRESETS: readonly ProceduralTexturePreset[] = presets;
export const PROCEDURAL_TEXTURE_CATALOG: MotionPresetItem[] = catalog;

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
  const preset = presets.find((item) => item.id === presetId);
  if (!preset || typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  const image = context.createImageData(size, size);
  const [r0, g0, b0, r1, g1, b1] = preset.palette;
  const timeSeed = preset.seed % 997;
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
      const grain = preset.scale * (0.6 + (preset.index % 7) * 0.08);
      if (preset.pattern === 'wood') {
        const warp = (n0 - 0.5) * 0.2 + (n1 - 0.5) * 0.08;
        const grainCycles = 9 + (preset.index % 9);
        const phase = (v * grainCycles + warp * 0.16 + n2 * 0.025) * Math.PI * 2;
        pattern = 0.52 + 0.23 * Math.sin(phase) + (n2 - 0.5) * 0.5;
      } else if (preset.pattern === 'metal') {
        const axis = preset.index % 2 ? v : u;
        const cycles = 18 + (preset.index % 17);
        pattern = 0.54 + (n3 - 0.5) * 0.35 + Math.sin(axis * cycles * Math.PI * 2) * 0.055;
      } else if (preset.pattern === 'fabric') {
        const cycles = 24 + (preset.index % 17);
        const gx = Math.pow(Math.max(0, Math.cos(u * cycles * Math.PI * 2)), 12);
        const gy = Math.pow(Math.max(0, Math.cos(v * cycles * Math.PI * 2)), 12);
        pattern = 0.4 + (gx + gy) * 0.19 + broad * 0.25;
      } else if (preset.pattern === 'marble') {
        const vein = Math.abs(Math.sin((u * 7 + v * 4 + (n0 - 0.5) * 1.8) * Math.PI * 2 + n1 * 3));
        pattern = 0.62 - smoothStep(0.0, 0.22, vein) * 0.25 + broad * 0.22;
      } else if (preset.pattern === 'tile') {
        const cells = 4 + (preset.index % 8);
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
        const cells = Math.max(32, Math.round(size * 0.5));
        const cellX = Math.floor(u * cells) % cells;
        const cellY = Math.floor(v * cells) % cells;
        const fleck = hashNoise(cellX, cellY, timeSeed + 131);
        pattern = broad * 0.52 + (fleck > 0.92 ? -0.45 : fleck < 0.035 ? 0.28 : 0.16) + n3 * 0.3;
      } else if (preset.pattern === 'sand') {
        const cells = Math.max(16, Math.round(32 * grain));
        const grainNoise = hashNoise(Math.floor(u * cells) % cells, Math.floor(v * cells) % cells, timeSeed + 191);
        pattern = broad * 0.42 + grainNoise * 0.45 + n2 * 0.13;
      } else if (preset.pattern === 'paper') {
        const fiber = Math.sin((u * 6 + v * 11 + n1 * 0.4) * Math.PI * 2) * 0.06;
        pattern = 0.5 + broad * 0.34 + fiber + (n3 - 0.5) * 0.18;
      } else if (preset.pattern === 'digital') {
        const cells = 12 + (preset.index % 13);
        const cellX = Math.floor(u * cells) % cells;
        const cellY = Math.floor(v * cells) % cells;
        const cell = cellX + cellY * cells;
        pattern = 0.5 + broad * 0.25 + (hashNoise(cell, cellY, timeSeed + 77) - 0.5) * 0.45;
      } else if (preset.pattern === 'geometric') {
        const cycles = 4 + (preset.index % 8);
        const gx = Math.abs(Math.sin(u * Math.PI * 2 * cycles));
        const gy = Math.abs(Math.sin(v * Math.PI * 2 * cycles));
        pattern = 0.35 + Math.min(gx, gy) * 0.45 + broad * 0.2;
      } else if (preset.pattern === 'rubber') {
        const xCycles = 8 + (preset.index % 7);
        const yCycles = 3 + (preset.index % 5);
        const ridges = Math.sin((u * xCycles + v * yCycles) * Math.PI * 2);
        pattern = 0.42 + ridges * 0.08 + broad * 0.45;
      } else if (preset.pattern === 'organic') {
        const cells = Math.sin((n0 * 4 + n1 * 1.5) * Math.PI);
        pattern = 0.5 + cells * 0.15 + (broad - 0.5) * 0.55 + (n3 - 0.5) * 0.2;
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
