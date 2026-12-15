import type { MotionPresetItem } from '../types/editor';
import { GRAPHIC_CONCEPTS, type GraphicConceptMotif } from './graphicConceptCatalog';

export interface GraphicAssetPreset {
  id: string;
  category: string;
  motif: GraphicConceptMotif;
  name: string;
  description: string;
  index: number;
  seed: number;
  accent: string;
  base: string;
  detail: string;
  kind: 'icon' | 'png';
}

const palettes = [
  ['#5B8DEF', '#DCE9FF', '#244778'], ['#16A68A', '#D2F7E9', '#145247'],
  ['#9B7BEA', '#E9DEFF', '#4C347F'], ['#E58B47', '#FFE7D1', '#7B4621'],
  ['#DB668C', '#FFE0EA', '#74344F'], ['#36A9C8', '#D8F5FC', '#1E586A'],
  ['#66758C', '#E3EAF3', '#303C4E'], ['#C19A4A', '#FFF0C6', '#66501F'],
  ['#E46B50', '#FFE3D9', '#7D3829'], ['#51A66A', '#DFF5E2', '#245A37'],
] as const;

function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function hslToHex(hue: number, saturation: number, lightness: number): string {
  const h = ((hue % 360) + 360) % 360 / 360, s = Math.max(0, Math.min(1, saturation)), l = Math.max(0, Math.min(1, lightness));
  const hueToRgb = (p: number, q: number, t: number) => { let v=t; if(v<0)v+=1; if(v>1)v-=1; if(v<1/6)return p+(q-p)*6*v; if(v<1/2)return q; if(v<2/3)return p+(q-p)*(2/3-v)*6; return p; };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  return '#' + [hueToRgb(p,q,h+1/3),hueToRgb(p,q,h),hueToRgb(p,q,h-1/3)].map(c=>Math.round(c*255).toString(16).padStart(2,'0')).join('').toUpperCase();
}
function uniqueGradientPalette(index: number, seed: number): readonly [string, string, string] {
  const hue = (index * 137.507764 + (seed % 41) * 0.29) % 360;
  return [hslToHex(hue,0.78,0.57),hslToHex(hue+36+(seed%13),0.72,0.76),hslToHex(hue+188+(seed%29),0.62,0.29)];
}

function makePresets(kind: 'icon' | 'png'): GraphicAssetPreset[] {
  return GRAPHIC_CONCEPTS.map((concept, index) => {
    const seed = hashString(concept.category + '|' + concept.name + '|' + kind);
    const palette = kind === 'png' ? uniqueGradientPalette(index, seed) : palettes[seed % palettes.length];
    const id = (kind === 'icon' ? 'iconset_' : 'pngasset_') + String(index + 1).padStart(4, '0');
    return {
      id,
      category: concept.category,
      motif: concept.motif,
      name: concept.name,
      description: 'Distinct ' + concept.name.toLowerCase() + ' artwork in ' + concept.category +
        '. Individual silhouette, geometry and detail layout; this is not a recolour of another asset.',
      index: index + 1,
      seed,
      accent: palette[0],
      base: palette[1],
      detail: palette[2],
      kind,
    };
  });
}

export const GRAPHIC_ICON_PRESETS: readonly GraphicAssetPreset[] = makePresets('icon');
export const GRADIENT_ARTWORK_PRESETS: readonly GraphicAssetPreset[] = makePresets('png');
/** Backward-compatible alias for existing saved projects and external extensions. */
export const TRANSPARENT_PNG_PRESETS = GRADIENT_ARTWORK_PRESETS;

export const GRAPHIC_ICON_CATALOG: MotionPresetItem[] = GRAPHIC_ICON_PRESETS.map((preset) => ({
  id: 'lib_' + preset.id,
  name: preset.name,
  vendor: 'FX',
  category: 'Icon Sets',
  assetSubcategory: preset.category,
  description: preset.description,
  accentColor: preset.accent,
  iconPresetId: preset.id,
}));

export const GRADIENT_ARTWORK_CATALOG: MotionPresetItem[] = GRADIENT_ARTWORK_PRESETS.map((preset) => ({
  id: 'lib_' + preset.id,
  name: preset.name,
  vendor: 'FX',
  category: 'PNG Assets',
  assetSubcategory: preset.category,
  description: preset.description,
  accentColor: preset.accent,
  pngAssetPresetId: preset.id,
}));
export const TRANSPARENT_PNG_CATALOG = GRADIENT_ARTWORK_CATALOG;

const previewCache = new Map<string, string>();
type GraphicPoint = { x: number; y: number };
type GraphicGeometry = {
  outer: GraphicPoint[];
  inner: GraphicPoint[];
  nodes: Array<GraphicPoint & { radius: number }>;
  segments: Array<[GraphicPoint, GraphicPoint]>;
  orbits: Array<{ rx: number; ry: number; rotation: number }>;
  rotation: number;
  scale: number;
};

function createGraphicGeometry(preset: GraphicAssetPreset): GraphicGeometry {
  let state = preset.seed >>> 0;
  const random = () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  const sides = 7 + Math.floor(random() * 8);
  const outer = Array.from({ length: sides }, (_, index) => {
    const angle = (index / sides) * Math.PI * 2 - Math.PI / 2 + (random() - 0.5) * 0.18;
    const radius = 105 + random() * 48;
    return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
  });
  const innerCount = 5 + Math.floor(random() * 5);
  const inner = Array.from({ length: innerCount }, (_, index) => {
    const angle = (index / innerCount) * Math.PI * 2 - Math.PI / 2 + (random() - 0.5) * 0.22;
    const radius = 38 + random() * 52;
    return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
  });
  const nodes = Array.from({ length: 4 + Math.floor(random() * 7) }, () => {
    const angle = random() * Math.PI * 2;
    const radius = 42 + random() * 126;
    return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius, radius: 5 + random() * 11 };
  });
  const segments: Array<[GraphicPoint, GraphicPoint]> = [];
  for (let index = 0; index < 3 + Math.floor(random() * 6); index++) {
    const a = nodes[Math.floor(random() * nodes.length)];
    const b = nodes[Math.floor(random() * nodes.length)];
    if (a !== b) segments.push([a, b]);
  }
  const orbits = Array.from({ length: 1 + Math.floor(random() * 3) }, () => ({
    rx: 70 + random() * 110,
    ry: 28 + random() * 78,
    rotation: Math.round(random() * 170 - 85),
  }));
  return { outer, inner, nodes, segments, orbits, rotation: Math.round(random() * 34 - 17), scale: 0.91 + random() * 0.14 };
}

function drawGlyph(ctx: CanvasRenderingContext2D, preset: GraphicAssetPreset, rich: boolean) {
  const g = createGraphicGeometry(preset);
  ctx.save();
  ctx.translate(256, 256);
  ctx.rotate((g.rotation * Math.PI) / 180);
  ctx.scale(g.scale, g.scale);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.lineWidth = rich ? 11 : 14;
  ctx.strokeStyle = rich ? preset.detail : preset.accent;
  ctx.fillStyle = rich ? preset.accent : 'rgba(255,255,255,0.035)';
  ctx.shadowColor = rich ? 'rgba(4,10,18,0.28)' : 'transparent';
  ctx.shadowBlur = rich ? 12 : 0;
  ctx.shadowOffsetY = rich ? 7 : 0;

  const polygon = (points: GraphicPoint[]) => {
    ctx.beginPath();
    points.forEach((point, index) => index === 0 ? ctx.moveTo(point.x, point.y) : ctx.lineTo(point.x, point.y));
    ctx.closePath();
  };
  polygon(g.outer);
  if (rich) ctx.fill();
  ctx.stroke();

  ctx.save();
  ctx.scale(0.64, 0.64);
  polygon(g.inner);
  ctx.fillStyle = rich ? preset.base : 'rgba(255,255,255,0.06)';
  if (rich) ctx.fill();
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.shadowBlur = 0;
  ctx.globalAlpha = 0.86;
  ctx.lineWidth = rich ? 6 : 8;
  for (const [start, end] of g.segments) {
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.quadraticCurveTo((start.x + end.x) * 0.18, (start.y + end.y) * 0.18, end.x, end.y);
    ctx.stroke();
  }
  for (const orbit of g.orbits) {
    ctx.beginPath();
    ctx.ellipse(0, 0, orbit.rx, orbit.ry, (orbit.rotation * Math.PI) / 180, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.fillStyle = rich ? preset.base : preset.accent;
  for (const node of g.nodes) {
    ctx.beginPath();
    ctx.arc(node.x, node.y, node.radius, 0, Math.PI * 2);
    if (rich) ctx.fill();
    ctx.stroke();
  }
  ctx.restore();

  ctx.save();
  ctx.lineWidth = rich ? 8 : 10;
  ctx.strokeStyle = rich ? preset.base : preset.accent;
  ctx.fillStyle = rich ? preset.detail : 'rgba(255,255,255,0.08)';
  switch (preset.motif) {
    case 'architecture': case 'construction': case 'home': case 'furniture': case 'office':
      for (let i = 0; i < 3; i++) {
        const x = -68 + i * 48, h = 46 + ((preset.seed >>> (i * 3)) % 64);
        ctx.strokeRect(x, 64 - h, 29, h);
        ctx.beginPath(); ctx.moveTo(x + 8, 64 - h + 15); ctx.lineTo(x + 21, 64 - h + 15); ctx.stroke();
      }
      break;
    case 'network': case 'device': case 'machine': case 'logistics':
      ctx.beginPath(); ctx.arc(0, 0, 27, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, 11, 0, Math.PI * 2); ctx.fill();
      break;
    case 'transport': case 'marine':
      for (const x of [-62, 62]) {
        ctx.beginPath(); ctx.arc(x, 90, 24, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.arc(x, 90, 7, 0, Math.PI * 2); ctx.fill();
      }
      ctx.beginPath(); ctx.moveTo(-104, 55); ctx.lineTo(104, 55); ctx.stroke();
      break;
    case 'nature': case 'animal': case 'weather':
      ctx.beginPath(); ctx.moveTo(-74, 38); ctx.quadraticCurveTo(-18, -76, 74, -38);
      ctx.quadraticCurveTo(19, 75, -74, 38); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-60, 29); ctx.quadraticCurveTo(0, 0, 61, -30); ctx.stroke();
      break;
    case 'science': case 'medical': case 'optics':
      ctx.beginPath(); ctx.ellipse(0, 0, 96, 35, Math.PI / 4, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(0, 0, 96, 35, -Math.PI / 4, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, 10, 0, Math.PI * 2); ctx.fill();
      break;
    case 'commerce': case 'food':
      for (let i = 0; i < 4; i++) {
        const h = 24 + ((preset.seed >>> (i * 4)) % 76);
        ctx.fillRect(-72 + i * 43, 82 - h, 25, h);
      }
      break;
    case 'security': case 'safety': case 'law':
      ctx.beginPath(); ctx.moveTo(0, -94); ctx.lineTo(82, -56); ctx.lineTo(72, 42);
      ctx.quadraticCurveTo(54, 104, 0, 121); ctx.quadraticCurveTo(-54, 104, -72, 42);
      ctx.lineTo(-82, -56); ctx.closePath(); ctx.stroke();
      break;
    case 'audio': case 'music': case 'broadcast': case 'stage':
      for (let i = 0; i < 5; i++) {
        const x = -72 + i * 36, h = 18 + ((preset.seed >>> (i * 5)) % 65);
        ctx.beginPath(); ctx.moveTo(x, -h); ctx.lineTo(x, h); ctx.stroke();
      }
      break;
    default:
      ctx.beginPath(); ctx.moveTo(-75, 0); ctx.quadraticCurveTo(0, -80, 75, 0);
      ctx.quadraticCurveTo(0, 80, -75, 0); ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, 16 + (preset.index % 17), 0, Math.PI * 2); ctx.stroke();
      break;
  }
  ctx.restore();
  ctx.restore();
}

function drawGraphicTextureBackdrop(ctx: CanvasRenderingContext2D, preset: GraphicAssetPreset) {
  const gradient = ctx.createLinearGradient(0, 0, 512, 512);
  gradient.addColorStop(0, preset.accent);
  gradient.addColorStop(0.48, preset.base);
  gradient.addColorStop(1, preset.detail);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 512, 512);

  // Full-bleed repeating zigzag bands give every artwork a recognisable graphic surface.
  ctx.save();
  ctx.globalAlpha = 0.27;
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 5 + (preset.index % 5) * 1.5;
  const bandHeight = 34 + (preset.index % 3) * 8;
  const bandWidth = 48 + (preset.index % 4) * 8;
  for (let y = -bandHeight; y < 512 + bandHeight; y += bandHeight * 1.35) {
    ctx.beginPath();
    ctx.moveTo(-bandWidth, y);
    let step = 0;
    for (let x = -bandWidth; x <= 512 + bandWidth; x += bandWidth / 2) {
      ctx.lineTo(x, y + (step % 2 === 0 ? 0 : bandHeight * 0.5));
      step += 1;
    }
    ctx.stroke();
  }
  ctx.restore();

  // Rotate between dots, crosshatch, fine grain and grid so all 40 variations feel distinct.
  ctx.save();
  ctx.globalAlpha = 0.16;
  ctx.strokeStyle = preset.base;
  ctx.fillStyle = '#FFFFFF';
  ctx.lineWidth = 1.4;
  const textureMode = preset.index % 12;
  if (textureMode === 0) {
    for (let y = 10; y < 512; y += 22) for (let x = 10; x < 512; x += 22) {
      ctx.beginPath();
      ctx.arc(x + ((y / 22) % 2) * 8, y, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (textureMode === 1) {
    for (let offset = -512; offset <= 512; offset += 18) {
      ctx.beginPath();
      ctx.moveTo(offset, 0);
      ctx.lineTo(offset + 512, 512);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(offset + 512, 0);
      ctx.lineTo(offset, 512);
      ctx.stroke();
    }
  } else if (textureMode === 2) {
    for (let x = 0; x <= 512; x += 28) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 512); ctx.stroke();
    }
    for (let y = 0; y <= 512; y += 28) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(512, y); ctx.stroke();
    }
  } else if (textureMode === 3) {
    for (let y=12;y<512;y+=28){ctx.beginPath();ctx.moveTo(0,y);ctx.bezierCurveTo(128,y-14,256,y+14,512,y);ctx.stroke();}
  } else if (textureMode === 4) {
    for(let r=12;r<300;r+=22){ctx.beginPath();ctx.ellipse(256,256,r*1.25,r,preset.index%9,0,Math.PI*2);ctx.stroke();}
  } else if (textureMode === 5) {
    for(let y=-60;y<570;y+=34)for(let x=-60;x<570;x+=34){ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+17,y+29);ctx.lineTo(x+34,y);ctx.stroke();}
  } else if (textureMode === 6) {
    for(let y=10;y<512;y+=18)for(let x=10;x<512;x+=18){ctx.beginPath();ctx.arc(x,y,1.2+((x+y+preset.seed)%5)*.32,0,Math.PI*2);ctx.fill();}
  } else if (textureMode === 7) {
    for(let o=-512;o<=512;o+=30){ctx.beginPath();ctx.moveTo(o,0);ctx.lineTo(o+512,512);ctx.stroke();}
  } else if (textureMode === 8) {
    for(let y=14;y<512;y+=24){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(512,y+((preset.seed%9)-4));ctx.stroke();}
  } else if (textureMode === 9) {
    for(let y=0;y<512;y+=42)for(let x=0;x<512;x+=42){ctx.beginPath();ctx.rect(x+5,y+5,30,30);ctx.stroke();}
  } else if (textureMode === 10) {
    for(let y=-512;y<1024;y+=32){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(512,y+512);ctx.moveTo(0,y+512);ctx.lineTo(512,y);ctx.stroke();}
  } else {
    for(let y=12;y<512;y+=28)for(let x=12;x<512;x+=28){ctx.beginPath();ctx.arc(x,y,8,0,Math.PI*2);ctx.stroke();}
  }
  ctx.restore();

  const vignette = ctx.createRadialGradient(256, 230, 80, 256, 256, 380);
  vignette.addColorStop(0, 'rgba(0,0,0,0)');
  vignette.addColorStop(1, 'rgba(0,0,0,0.22)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, 512, 512);
}

function resolvePreset(id: string, kind: 'icon' | 'png'): GraphicAssetPreset | undefined {
  const presets = kind === 'icon' ? GRAPHIC_ICON_PRESETS : GRADIENT_ARTWORK_PRESETS;
  const exact = presets.find((preset) => preset.id === id);
  if (exact) return exact;
  const legacy = /^(?:iconset_|pngasset_)(.+)_\d{2}$/.exec(id);
  if (!legacy) return undefined;
  return presets[hashString(legacy[1] + ':' + legacy[2]) % presets.length];
}

function mixGraphicHex(hex: string, target: number, amount: number): string {
  const channels = [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16));
  return '#' + channels.map((channel) => Math.round(channel + (target - channel) * amount).toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** Renders a full-bleed opaque PNG with zigzag-gradient bands and a deterministic surface texture. */

function graphicPointsPath(points: GraphicPoint[]): string {
  return points.map((point, index) => (index === 0 ? 'M' : 'L') +
    point.x.toFixed(2) + ' ' + point.y.toFixed(2)).join(' ') + ' Z';
}

function buildGraphicSvgMarkup(preset: GraphicAssetPreset, colourOverride?: string): string {
  const rich = preset.kind === 'png';
  const customColour = colourOverride && /^#[0-9a-f]{6}$/i.test(colourOverride) ? colourOverride.toUpperCase() : undefined;
  const color = customColour ?? preset.accent;
  const pale = customColour ? mixGraphicHex(customColour, 255, 0.76) : preset.base;
  const dark = customColour ? mixGraphicHex(customColour, 0, 0.58) : preset.detail;
  const g = createGraphicGeometry(preset);
  const body = graphicPointsPath(g.outer);
  const inner = graphicPointsPath(g.inner);
  const segments = g.segments.map(([a, b]) =>
    "<path d='M" + a.x.toFixed(2) + " " + a.y.toFixed(2) + " Q" +
    ((a.x + b.x) * 0.18).toFixed(2) + " " + ((a.y + b.y) * 0.18).toFixed(2) +
    " " + b.x.toFixed(2) + " " + b.y.toFixed(2) + "' fill='none' stroke='" +
    (rich ? pale : color) + "' stroke-width='7' stroke-linecap='round'/>"
  ).join('');
  const orbits = g.orbits.map((orbit) =>
    "<ellipse cx='0' cy='0' rx='" + orbit.rx.toFixed(2) + "' ry='" + orbit.ry.toFixed(2) +
    "' transform='rotate(" + orbit.rotation + ")' fill='none' stroke='" + (rich ? pale : color) +
    "' stroke-width='6' opacity='.86'/>"
  ).join('');
  const nodes = g.nodes.map((node) =>
    "<circle cx='" + node.x.toFixed(2) + "' cy='" + node.y.toFixed(2) + "' r='" + node.radius.toFixed(2) +
    "' fill='" + (rich ? pale : 'none') + "' stroke='" + (rich ? dark : color) + "' stroke-width='5'/>"
  ).join('');
  let motif = '';
  if (['architecture', 'construction', 'home', 'furniture', 'office'].includes(preset.motif)) {
    motif = Array.from({ length: 3 }, (_, i) => {
      const x = -68 + i * 48, h = 46 + ((preset.seed >>> (i * 3)) % 64);
      return "<rect x='" + x + "' y='" + (64 - h) + "' width='29' height='" + h +
        "' fill='none' stroke='" + (rich ? dark : color) + "' stroke-width='7'/><path d='M" +
        (x + 8) + " " + (64 - h + 15) + " h13' stroke='" + (rich ? dark : color) + "' stroke-width='6'/>";
    }).join('');
  } else if (['network', 'device', 'machine', 'logistics'].includes(preset.motif)) {
    motif = "<circle cx='0' cy='0' r='27' fill='none' stroke='" + (rich ? pale : color) +
      "' stroke-width='8'/><circle cx='0' cy='0' r='10' fill='" + (rich ? dark : color) + "'/>";
  } else if (['transport', 'marine'].includes(preset.motif)) {
    motif = [-62, 62].map((x) =>
      "<circle cx='" + x + "' cy='90' r='24' fill='" + (rich ? dark : 'none') +
      "' stroke='" + (rich ? pale : color) + "' stroke-width='7'/><circle cx='" + x +
      "' cy='90' r='7' fill='" + (rich ? pale : color) + "'/>"
    ).join('') + "<path d='M-104 55 H104' stroke='" + (rich ? pale : color) + "' stroke-width='8'/>";
  } else if (['nature', 'animal', 'weather'].includes(preset.motif)) {
    motif = "<path d='M-74 38 Q-18 -76 74 -38 Q19 75 -74 38Z M-60 29 Q0 0 61 -30' fill='none' stroke='" +
      (rich ? pale : color) + "' stroke-width='8' stroke-linecap='round'/>";
  } else if (['science', 'medical', 'optics'].includes(preset.motif)) {
    motif = "<ellipse cx='0' cy='0' rx='96' ry='35' transform='rotate(45)' fill='none' stroke='" +
      (rich ? pale : color) + "' stroke-width='7'/><ellipse cx='0' cy='0' rx='96' ry='35' transform='rotate(-45)' fill='none' stroke='" +
      (rich ? pale : color) + "' stroke-width='7'/><circle cx='0' cy='0' r='10' fill='" + (rich ? dark : color) + "'/>";
  } else if (['commerce', 'food'].includes(preset.motif)) {
    motif = Array.from({ length: 4 }, (_, i) => {
      const h = 24 + ((preset.seed >>> (i * 4)) % 76);
      return "<rect x='" + (-72 + i * 43) + "' y='" + (82 - h) + "' width='25' height='" + h +
        "' rx='3' fill='" + (rich ? pale : 'none') + "' stroke='" + (rich ? dark : color) + "' stroke-width='6'/>";
    }).join('');
  } else if (['security', 'safety', 'law'].includes(preset.motif)) {
    motif = "<path d='M0 -94 L82 -56 L72 42 Q54 104 0 121 Q-54 104 -72 42 L-82 -56Z' fill='none' stroke='" +
      (rich ? pale : color) + "' stroke-width='8'/>";
  } else if (['audio', 'music', 'broadcast', 'stage'].includes(preset.motif)) {
    motif = Array.from({ length: 5 }, (_, i) => {
      const x = -72 + i * 36, h = 18 + ((preset.seed >>> (i * 5)) % 65);
      return "<path d='M" + x + " " + (-h) + " V" + h + "' stroke='" + (rich ? pale : color) +
        "' stroke-width='9' stroke-linecap='round'/>";
    }).join('');
  } else {
    motif = "<path d='M-75 0 Q0 -80 75 0 Q0 80 -75 0Z' fill='none' stroke='" +
      (rich ? pale : color) + "' stroke-width='8'/><circle cx='0' cy='0' r='" +
      (16 + (preset.index % 17)) + "' fill='none' stroke='" + (rich ? dark : color) + "' stroke-width='7'/>";
  }
  const background = rich
    ? "<rect width='100%' height='100%' fill='url(#graphic-backdrop)'/><rect width='100%' height='100%' fill='url(#graphic-zigzag)' opacity='.30'/><rect width='100%' height='100%' fill='url(#graphic-texture)' opacity='.18'/>"
    : '';
  const texturePatterns = [
    "<pattern id='graphic-texture' width='22' height='22' patternUnits='userSpaceOnUse'><circle cx='5' cy='5' r='2.4' fill='#FFFFFF'/><circle cx='16' cy='16' r='1.8' fill='#FFFFFF'/></pattern>",
    "<pattern id='graphic-texture' width='18' height='18' patternUnits='userSpaceOnUse'><path d='M-4 0 L18 22 M5 -5 L23 13' stroke='#FFFFFF' stroke-width='1.5' fill='none'/></pattern>",
    "<pattern id='graphic-texture' width='26' height='26' patternUnits='userSpaceOnUse'><path d='M0 0 H26 M0 0 V26' stroke='#FFFFFF' stroke-width='1.2' fill='none'/></pattern>",
    "<pattern id='graphic-texture' width='28' height='28' patternUnits='userSpaceOnUse'><path d='M0 14 Q7 2 14 14 T28 14' stroke='#FFFFFF' stroke-width='1.5' fill='none'/></pattern>",
    "<pattern id='graphic-texture' width='36' height='36' patternUnits='userSpaceOnUse'><circle cx='18' cy='18' r='14' fill='none' stroke='#FFFFFF' stroke-width='1.5'/></pattern>",
    "<pattern id='graphic-texture' width='36' height='30' patternUnits='userSpaceOnUse'><path d='M0 0 L18 15 L36 0' fill='none' stroke='#FFFFFF' stroke-width='2'/></pattern>",
    "<pattern id='graphic-texture' width='18' height='18' patternUnits='userSpaceOnUse'><circle cx='4' cy='4' r='1.4' fill='#FFFFFF'/><circle cx='13' cy='13' r='1.4' fill='#FFFFFF'/></pattern>",
    "<pattern id='graphic-texture' width='24' height='24' patternUnits='userSpaceOnUse'><path d='M0 24 L24 0 M-6 6 L6 -6 M18 30 L30 18' stroke='#FFFFFF' stroke-width='1.4'/></pattern>",
    "<pattern id='graphic-texture' width='32' height='32' patternUnits='userSpaceOnUse'><path d='M0 16 H32 M16 0 V32' stroke='#FFFFFF' stroke-width='1.2'/></pattern>",
    "<pattern id='graphic-texture' width='34' height='34' patternUnits='userSpaceOnUse'><rect x='4' y='4' width='26' height='26' rx='5' fill='none' stroke='#FFFFFF' stroke-width='1.4'/></pattern>",
    "<pattern id='graphic-texture' width='28' height='28' patternUnits='userSpaceOnUse'><path d='M0 0 L28 28 M28 0 L0 28' stroke='#FFFFFF' stroke-width='1.1'/></pattern>",
    "<pattern id='graphic-texture' width='30' height='30' patternUnits='userSpaceOnUse'><circle cx='15' cy='15' r='8' fill='none' stroke='#FFFFFF' stroke-width='1.4'/></pattern>",
  ];
  const texturePattern = texturePatterns[(preset.index - 1) % texturePatterns.length];
  const accentFill = rich ? 'url(#graphic-accent)' : 'none';
  return "<svg xmlns='http://www.w3.org/2000/svg' width='2048' height='2048' viewBox='0 0 512 512' role='img' aria-label='" +
    preset.name.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') +
    "'><defs><linearGradient id='graphic-accent' x1='0' y1='0' x2='1' y2='1'><stop offset='0%' stop-color='" + color +
    "'/><stop offset='100%' stop-color='" + dark + "'/></linearGradient><linearGradient id='graphic-backdrop' x1='0' y1='0' x2='1' y2='1' gradientTransform='rotate(" +
    ((preset.seed % 360) + 360) % 360 + " .5 .5)'><stop offset='0%' stop-color='" + color + "'/><stop offset='48%' stop-color='" + pale +
    "'/><stop offset='100%' stop-color='" + dark + "'/></linearGradient><pattern id='graphic-zigzag' width='56' height='40' patternUnits='userSpaceOnUse'><path d='M-14 0 L14 20 L42 0 L70 20' fill='none' stroke='#FFFFFF' stroke-width='8' stroke-linecap='round' stroke-linejoin='round'/></pattern>" +
    texturePattern + "<filter id='graphic-shadow' x='-30%' y='-30%' width='160%' height='160%'><feDropShadow dx='0' dy='8' stdDeviation='7' flood-color='#0B1220' flood-opacity='.18'/></filter></defs>" + background +
    "<g transform='translate(256 256) rotate(" + g.rotation + ") scale(" + g.scale.toFixed(3) + ")' stroke-width='" + (rich ? 11 : 14) +
    "' stroke-linecap='round' stroke-linejoin='round' filter='url(#graphic-shadow)'><path d='" + body + "' fill='" + accentFill +
    "' stroke='" + (rich ? dark : color) + "'/><path d='" + inner + "' transform='scale(.64)' fill='" + (rich ? pale : 'none') +
    "' stroke='" + (rich ? dark : color) + "' stroke-width='8'/>" + orbits + segments + nodes + motif + "</g></svg>";
}

/** Returns editable SVG vectors; icon masters stay transparent while gradient artwork has a full-canvas opaque surface. */
export function renderGraphicSvgMarkup(presetId: string, kind: 'icon' | 'png' = 'png', colourOverride?: string): string | null {
  const preset = resolvePreset(presetId, kind);
  return preset ? buildGraphicSvgMarkup(preset, colourOverride) : null;
}

export function renderGraphicSvgDataUrl(presetId: string, kind: 'icon' | 'png' = 'png', colourOverride?: string): string | null {
  const markup = renderGraphicSvgMarkup(presetId, kind, colourOverride);
  return markup ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(markup) : null;
}

export function renderGraphicPngDataUrl(presetId: string, size = 2048, kind: 'icon' | 'png' = 'png'): string | null {
  const outputSize = Math.max(64, Math.min(4096, Math.round(Number.isFinite(size) ? size : 2048)));
  const cacheKey = presetId + ':' + outputSize + ':' + kind;
  const cached = previewCache.get(cacheKey);
  if (cached) return cached;
  const preset = resolvePreset(presetId, kind);
  if (!preset || typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = outputSize;
  canvas.height = outputSize;
  const context = canvas.getContext('2d', { alpha: true, willReadFrequently: true });
  if (!context) return null;
  context.clearRect(0, 0, outputSize, outputSize);
  context.save();
  context.scale(outputSize / 512, outputSize / 512);
  if (kind === 'png') drawGraphicTextureBackdrop(context, preset);
  drawGlyph(context, preset, kind === 'png');
  context.restore();
  const result = canvas.toDataURL('image/png');
  if (previewCache.size > 200) previewCache.clear();
  previewCache.set(cacheKey, result);
  return result;
}

export function renderIconPngDataUrl(presetId: string, size = 2048): string | null {
  return renderGraphicPngDataUrl(presetId, size, 'icon');
}

export function renderTransparentPngDataUrl(presetId: string, size = 2048): string | null {
  return renderGraphicPngDataUrl(presetId, size, 'png');
}
