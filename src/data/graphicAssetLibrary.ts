import type { MotionPresetItem } from '../types/editor';

export interface GraphicAssetPreset {
  id: string;
  familyId: string;
  familyName: string;
  name: string;
  description: string;
  index: number;
  seed: number;
  accent: string;
  base: string;
  detail: string;
  kind: 'icon' | 'png';
}

const families = [
  { id: 'laptops', name: 'Laptop Computers', glyph: 'laptop', desc: 'Modern laptop computers, notebooks, ultrabooks and mobile workstations' },
  { id: 'desktop-pcs', name: 'Desktop Computers', glyph: 'desktop', desc: 'Desktop PC towers, custom builds and workstation computers' },
  { id: 'monitors', name: 'Computer Monitors', glyph: 'monitor', desc: 'Professional displays, widescreen monitors and dual-screen setups' },
  { id: 'all-in-one', name: 'All-in-One Computers', glyph: 'aio', desc: 'All-in-one desktop computers and integrated displays' },
  { id: 'tablets', name: 'Tablet Devices', glyph: 'tablet', desc: 'Tablets, digital drawing pads and pen displays' },
  { id: 'smartphones', name: 'Smartphones', glyph: 'phone', desc: 'Smartphones, mobile screens and communication devices' },
  { id: 'keyboards', name: 'Keyboards', glyph: 'keyboard', desc: 'Mechanical keyboards, compact boards and office keyboards' },
  { id: 'mice', name: 'Computer Mice', glyph: 'mouse', desc: 'Computer mice, precision pointing devices and trackpads' },
  { id: 'headphones', name: 'Headphones & Headsets', glyph: 'headset', desc: 'Headphones, headsets and audio monitoring equipment' },
  { id: 'cameras', name: 'Cameras & Webcams', glyph: 'camera', desc: 'Cameras, webcams, lenses and streaming equipment' },
  { id: 'servers', name: 'Servers & Storage', glyph: 'server', desc: 'Server racks, NAS, storage units and enterprise hardware' },
  { id: 'networking', name: 'Networking Devices', glyph: 'network', desc: 'Routers, switches, network nodes and connectivity equipment' },
  { id: 'cloud', name: 'Cloud & Data', glyph: 'cloud', desc: 'Cloud computing, databases, storage and data infrastructure' },
  { id: 'cybersecurity', name: 'Cybersecurity', glyph: 'security', desc: 'Security shields, locks, privacy and digital protection' },
  { id: 'artificial-intelligence', name: 'AI & Automation', glyph: 'ai', desc: 'Artificial intelligence, neural networks, robotics and automation' },
  { id: 'company-buildings', name: 'Company Buildings', glyph: 'building', desc: 'Company headquarters, office towers and commercial buildings' },
  { id: 'office-workspaces', name: 'Office Workspaces', glyph: 'workspace', desc: 'Office desks, workstations, studio desks and workspaces' },
  { id: 'office-furniture', name: 'Office Furniture', glyph: 'chair', desc: 'Office chairs, desks, shelves and professional furniture' },
  { id: 'faceless-men', name: 'Faceless Men', glyph: 'man', desc: 'Faceless male business people, professionals and office characters' },
  { id: 'faceless-women', name: 'Faceless Women', glyph: 'woman', desc: 'Faceless female professionals, business people and office characters' },
  { id: 'faceless-teams', name: 'Faceless Business Teams', glyph: 'team', desc: 'Faceless corporate teams, colleagues and professional groups' },
  { id: 'meetings', name: 'Meetings & Collaboration', glyph: 'meeting', desc: 'Business meetings, brainstorming, teamwork and collaboration' },
  { id: 'presentations', name: 'Presentations & Reports', glyph: 'presentation', desc: 'Business presentations, charts, reports and conference visuals' },
  { id: 'developers-designers', name: 'Developers & Designers', glyph: 'creative', desc: 'Faceless developers, designers, creators and digital freelancers' },
  { id: 'finance-commerce', name: 'Finance & Commerce', glyph: 'commerce', desc: 'Business finance, e-commerce, payments and online retail' },
] as const;

const palettes = [
  ['#5B8DEF', '#DCE9FF', '#244778'], ['#16A68A', '#D2F7E9', '#145247'],
  ['#9B7BEA', '#E9DEFF', '#4C347F'], ['#E58B47', '#FFE7D1', '#7B4621'],
  ['#DB668C', '#FFE0EA', '#74344F'], ['#36A9C8', '#D8F5FC', '#1E586A'],
  ['#66758C', '#E3EAF3', '#303C4E'], ['#C19A4A', '#FFF0C6', '#66501F'],
  ['#E46B50', '#FFE3D9', '#7D3829'], ['#51A66A', '#DFF5E2', '#245A37'],
] as const;

const variantNames = [
  'Minimal Outline', 'Bold Outline', 'Rounded Solid', 'Soft Gradient', 'Monochrome',
  'Duotone', 'Corporate Blue', 'Studio Teal', 'Violet Accent', 'Warm Neutral',
  'Compact', 'Wide Format', 'Tall Format', 'Isometric Style', 'Front View',
  'Three Quarter View', 'Dark Accent', 'Light Accent', 'Glass Detail', 'Metal Detail',
  'Soft Shadow', 'Hard Shadow', 'Filled Silhouette', 'Line Art', 'Geometric',
  'Premium Finish', 'Classic Finish', 'Modern Finish', 'Creative Finish', 'Professional',
  'Compact Pro', 'Large Format', 'Rounded Pro', 'Technical', 'Clean UI',
  'High Contrast', 'Subtle Detail', 'Layered Detail', 'Signature', 'Studio Edition',
] as const;

function makePresets(kind: 'icon' | 'png'): GraphicAssetPreset[] {
  const result: GraphicAssetPreset[] = [];
  families.forEach((family, familyIndex) => {
    for (let index = 0; index < 40; index++) {
      const palette = palettes[(familyIndex * 3 + index * 7) % palettes.length];
      const id = (kind === 'icon' ? 'iconset_' : 'pngasset_') + family.id + '_' + String(index + 1).padStart(2, '0');
      result.push({
        id,
        familyId: family.id,
        familyName: family.name,
        name: family.name + ' · ' + variantNames[index],
        description: family.desc + '. ' + variantNames[index] + ' transparent ' + (kind === 'icon' ? 'icon artwork' : 'PNG cutout artwork') + ' with a unique palette and geometry variation.',
        index: index + 1,
        seed: 3571 * (familyIndex + 1) + 104729 * (index + 1),
        accent: palette[0],
        base: palette[1],
        detail: palette[2],
        kind,
      });
    }
  });
  return result;
}

export const GRAPHIC_ICON_PRESETS: readonly GraphicAssetPreset[] = makePresets('icon');
export const TRANSPARENT_PNG_PRESETS: readonly GraphicAssetPreset[] = makePresets('png');

export const GRAPHIC_ICON_CATALOG: MotionPresetItem[] = GRAPHIC_ICON_PRESETS.map((preset) => ({
  id: 'lib_' + preset.id,
  name: preset.name,
  vendor: 'FX',
  category: 'Icon Sets',
  description: preset.description,
  accentColor: preset.accent,
  iconPresetId: preset.id,
}));

export const TRANSPARENT_PNG_CATALOG: MotionPresetItem[] = TRANSPARENT_PNG_PRESETS.map((preset) => ({
  id: 'lib_' + preset.id,
  name: preset.name,
  vendor: 'FX',
  category: 'PNG Assets',
  description: preset.description,
  accentColor: preset.accent,
  pngAssetPresetId: preset.id,
}));

const previewCache = new Map<string, string>();

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawPerson(ctx: CanvasRenderingContext2D, cx: number, cy: number, scale: number, color: string, accent: string, variant: number) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  const head = 38 + (variant % 4) * 2;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(0, -91, head * 0.78, head, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(-13, -58, 26, 27);
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.moveTo(-54, -38);
  ctx.quadraticCurveTo(-42, -54, -18, -54);
  ctx.lineTo(18, -54);
  ctx.quadraticCurveTo(44, -54, 57, -35);
  ctx.lineTo(78, 82);
  ctx.quadraticCurveTo(0, 103, -78, 82);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(-52, -34); ctx.lineTo(-83, 30); ctx.lineTo(-70, 40); ctx.lineTo(-26, -2);
  ctx.closePath(); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(52, -34); ctx.lineTo(83, 30); ctx.lineTo(70, 40); ctx.lineTo(26, -2);
  ctx.closePath(); ctx.fill();
  // No eyes, nose or mouth: every character is intentionally faceless.
  if (variant % 3 === 0) {
    ctx.fillStyle = '#F8FAFC';
    ctx.beginPath(); ctx.moveTo(-12, -48); ctx.lineTo(0, -22); ctx.lineTo(12, -48); ctx.lineTo(0, -35); ctx.closePath(); ctx.fill();
  } else if (variant % 3 === 1) {
    ctx.fillStyle = '#F8FAFC';
    ctx.beginPath(); ctx.moveTo(-9, -49); ctx.lineTo(0, -26); ctx.lineTo(9, -49); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#E7C56F';
    ctx.beginPath(); ctx.moveTo(0, -28); ctx.lineTo(-5, 15); ctx.lineTo(0, 23); ctx.lineTo(5, 15); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}

function drawBuilding(ctx: CanvasRenderingContext2D, accent: string, base: string, detail: string, variant: number) {
  const floors = 3 + variant % 5;
  const cols = 3 + (variant % 3);
  const width = 250 + (variant % 4) * 18;
  const height = 230 + (variant % 5) * 16;
  ctx.save();
  ctx.translate(-width / 2, -height / 2 + 42);
  ctx.fillStyle = accent;
  roundRect(ctx, 0, 0, width, height, 16);
  ctx.fill();
  ctx.fillStyle = base;
  ctx.fillRect(16, 16, width - 32, height - 32);
  const gap = 12, cellW = (width - 42 - gap * (cols - 1)) / cols;
  const cellH = (height - 48 - gap * (floors - 1)) / floors;
  for (let row = 0; row < floors; row++) for (let col = 0; col < cols; col++) {
    ctx.fillStyle = (row + col + variant) % 4 === 0 ? detail : accent;
    roundRect(ctx, 22 + col * (cellW + gap), 22 + row * (cellH + gap), cellW, cellH, 4);
    ctx.fill();
  }
  ctx.fillStyle = detail;
  ctx.fillRect(width / 2 - 25, height - 48, 50, 48);
  ctx.restore();
}

function drawGlyph(ctx: CanvasRenderingContext2D, preset: GraphicAssetPreset, rich: boolean) {
  const size = 512;
  const variant = preset.index;
  const c = preset.accent;
  const pale = preset.base;
  const dark = preset.detail;
  const stroke = rich ? 13 : 17;
  ctx.save();
  ctx.translate(size / 2, size / 2);
  const scale = 0.84 + (variant % 6) * 0.025;
  ctx.scale(scale, scale);
  ctx.lineWidth = stroke;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = rich ? dark : c;
  ctx.fillStyle = rich ? c : 'rgba(255,255,255,0.035)';
  ctx.shadowColor = rich ? 'rgba(10,20,35,0.20)' : 'transparent';
  ctx.shadowBlur = rich ? 14 : 0;
  ctx.shadowOffsetY = rich ? 10 : 0;

  const screen = (x: number, y: number, w: number, h: number) => {
    roundRect(ctx, x, y, w, h, 22);
    if (rich) ctx.fill(); else ctx.stroke();
    ctx.save();
    roundRect(ctx, x + 13, y + 13, w - 26, h - 26, 12);
    ctx.clip();
    ctx.fillStyle = rich ? pale : 'rgba(91,141,239,0.12)';
    ctx.fillRect(x + 13, y + 13, w - 26, h - 26);
    ctx.fillStyle = c;
    ctx.fillRect(x + 30, y + 32, Math.max(35, w * 0.28), 12);
    ctx.fillStyle = rich ? dark : c;
    ctx.fillRect(x + 30, y + 58, w * (0.35 + (variant % 4) * 0.08), 8);
    ctx.fillRect(x + 30, y + 78, w * 0.52, 8);
    ctx.restore();
  };

  switch (preset.familyId) {
    case 'laptops':
      screen(-133, -128, 266, 205);
      ctx.beginPath(); ctx.moveTo(-166, 91); ctx.lineTo(166, 91); ctx.lineTo(130, 125); ctx.lineTo(-130, 125); ctx.closePath();
      if (rich) ctx.fillStyle = dark;
      if (rich) ctx.fill(); else ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-166, 91); ctx.lineTo(166, 91);
      break;
    case 'desktop-pcs':
      screen(-151, -129, 220, 185);
      roundRect(ctx, 96, -94, 94, 178, 15); if (rich) ctx.fill(); else ctx.stroke();
      ctx.fillStyle = rich ? pale : c; ctx.fillRect(112, -69, 60, 7); ctx.fillRect(112, -50, 42, 7);
      roundRect(ctx, -40, 63, 42, 62, 6); if (rich) ctx.fill(); else ctx.stroke();
      roundRect(ctx, -114, 130, 230, 20, 7); if (rich) ctx.fill(); else ctx.stroke();
      break;
    case 'monitors':
    case 'all-in-one':
      screen(-157, -119, 314, 210);
      ctx.beginPath(); ctx.moveTo(0, 92); ctx.lineTo(0, 139); ctx.moveTo(-80, 142); ctx.lineTo(80, 142); ctx.stroke();
      if (preset.familyId === 'all-in-one') {
        ctx.fillStyle = rich ? dark : c; ctx.beginPath(); ctx.arc(0, -105, 5, 0, Math.PI * 2); ctx.fill();
      }
      break;
    case 'tablets':
    case 'smartphones':
      if (preset.familyId === 'tablets') {
        roundRect(ctx, -135, -165, 270, 330, 30); if (rich) ctx.fill(); else ctx.stroke();
        ctx.fillStyle = rich ? pale : c; roundRect(ctx, -113, -135, 226, 260, 12); if (rich) ctx.fill(); else ctx.stroke();
      } else {
        roundRect(ctx, -97, -174, 194, 348, 34); if (rich) ctx.fill(); else ctx.stroke();
        ctx.fillStyle = rich ? pale : c; roundRect(ctx, -78, -139, 156, 278, 15); if (rich) ctx.fill(); else ctx.stroke();
        ctx.beginPath(); ctx.arc(0, 151, 7, 0, Math.PI * 2); ctx.stroke();
      }
      break;
    case 'keyboards':
      roundRect(ctx, -183, -87, 366, 174, 20); if (rich) ctx.fill(); else ctx.stroke();
      for (let row = 0; row < 4; row++) for (let col = 0; col < 12; col++) {
        ctx.fillStyle = rich ? pale : c;
        roundRect(ctx, -166 + col * 28, -68 + row * 37, 21, 25, 4); if (rich) ctx.fill(); else ctx.stroke();
      }
      break;
    case 'mice':
      ctx.beginPath(); ctx.ellipse(0, 0, 77, 115, 0, 0, Math.PI * 2); if (rich) ctx.fill(); else ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, -108); ctx.lineTo(0, -28); ctx.stroke();
      ctx.beginPath(); ctx.arc(0, -51, 9, 0, Math.PI * 2); ctx.stroke();
      break;
    case 'headphones':
      ctx.beginPath(); ctx.arc(0, -10, 130, Math.PI, Math.PI * 2); ctx.stroke();
      roundRect(ctx, -146, -10, 64, 152, 25); if (rich) ctx.fill(); else ctx.stroke();
      roundRect(ctx, 82, -10, 64, 152, 25); if (rich) ctx.fill(); else ctx.stroke();
      break;
    case 'cameras':
      roundRect(ctx, -162, -85, 324, 195, 30); if (rich) ctx.fill(); else ctx.stroke();
      roundRect(ctx, -91, -121, 105, 42, 12); if (rich) ctx.fill(); else ctx.stroke();
      ctx.beginPath(); ctx.arc(33, 12, 77, 0, Math.PI * 2); if (rich) ctx.fillStyle = pale; if (rich) ctx.fill(); else ctx.stroke();
      ctx.beginPath(); ctx.arc(33, 12, 47, 0, Math.PI * 2); ctx.stroke();
      break;
    case 'servers':
      for (let i = 0; i < 3; i++) {
        roundRect(ctx, -139, -146 + i * 101, 278, 82, 14); if (rich) ctx.fill(); else ctx.stroke();
        ctx.fillStyle = rich ? pale : c;
        ctx.beginPath(); ctx.arc(-100, -106 + i * 101, 9, 0, Math.PI * 2); ctx.fill();
        ctx.fillRect(-69, -113 + i * 101, 156, 8);
        ctx.fillRect(-69, -94 + i * 101, 117, 8);
      }
      break;
    case 'networking':
      ctx.beginPath(); ctx.arc(0, -80, 42, 0, Math.PI * 2); ctx.stroke();
      for (let i = 0; i < 4; i++) {
        const angle = i * Math.PI / 2;
        const x = Math.cos(angle) * 139, y = -80 + Math.sin(angle) * 139;
        ctx.beginPath(); ctx.moveTo(0, -80); ctx.lineTo(x, y); ctx.stroke();
        ctx.beginPath(); ctx.arc(x, y, 32, 0, Math.PI * 2); if (rich) ctx.fill(); else ctx.stroke();
      }
      break;
    case 'cloud':
      ctx.beginPath(); ctx.arc(-71, 20, 72, Math.PI * .8, Math.PI * 1.9); ctx.arc(0, -40, 94, Math.PI, Math.PI * 2); ctx.arc(82, 22, 68, Math.PI * 1.15, Math.PI * 2.1); ctx.closePath();
      if (rich) ctx.fill(); else ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, 51); ctx.lineTo(0, 133); ctx.moveTo(-34, 99); ctx.lineTo(0, 133); ctx.lineTo(34, 99); ctx.stroke();
      break;
    case 'cybersecurity':
      ctx.beginPath(); ctx.moveTo(0, -165); ctx.lineTo(135, -110); ctx.lineTo(115, 55); ctx.quadraticCurveTo(88, 135, 0, 173); ctx.quadraticCurveTo(-88, 135, -115, 55); ctx.lineTo(-135, -110); ctx.closePath();
      if (rich) ctx.fill(); else ctx.stroke();
      roundRect(ctx, -48, -9, 96, 75, 14); if (rich) ctx.fillStyle = pale; if (rich) ctx.fill(); else ctx.stroke();
      ctx.beginPath(); ctx.arc(0, -12, 34, Math.PI, 0); ctx.stroke();
      break;
    case 'artificial-intelligence':
      roundRect(ctx, -122, -125, 244, 250, 38); if (rich) ctx.fill(); else ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-62, -125); ctx.lineTo(-62, -164); ctx.moveTo(62, -125); ctx.lineTo(62, -164); ctx.stroke();
      ctx.beginPath(); ctx.arc(-51, -10, 17, 0, Math.PI * 2); ctx.arc(51, -10, 17, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-52, 62); ctx.lineTo(52, 62); ctx.stroke();
      break;
    case 'company-buildings':
      drawBuilding(ctx, c, pale, dark, variant);
      break;
    case 'office-workspaces':
      roundRect(ctx, -183, 7, 366, 22, 9); if (rich) ctx.fill(); else ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-143, 29); ctx.lineTo(-143, 129); ctx.moveTo(143, 29); ctx.lineTo(143, 129); ctx.stroke();
      screen(-85, -162, 170, 130);
      ctx.beginPath(); ctx.moveTo(110, -43); ctx.lineTo(140, -90); ctx.lineTo(170, -43); ctx.stroke();
      ctx.beginPath(); ctx.arc(140, -97, 22, 0, Math.PI * 2); ctx.stroke();
      break;
    case 'office-furniture':
      roundRect(ctx, -105, -130, 210, 105, 28); if (rich) ctx.fill(); else ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-76, -25); ctx.lineTo(-76, 95); ctx.moveTo(76, -25); ctx.lineTo(76, 95); ctx.stroke();
      roundRect(ctx, -139, 91, 278, 36, 10); if (rich) ctx.fill(); else ctx.stroke();
      break;
    case 'faceless-men':
      drawPerson(ctx, 0, 8, 1.28, dark, c, variant);
      break;
    case 'faceless-women':
      drawPerson(ctx, 0, 8, 1.28, dark, c, variant + 1);
      ctx.fillStyle = c;
      ctx.beginPath(); ctx.moveTo(-47, -124); ctx.quadraticCurveTo(-72, -184, 0, -193); ctx.quadraticCurveTo(72, -184, 47, -124); ctx.closePath(); ctx.fill();
      break;
    case 'faceless-teams':
      drawPerson(ctx, -105, 58, .78, dark, c, variant);
      drawPerson(ctx, 0, 22, 1.02, dark, pale, variant + 1);
      drawPerson(ctx, 105, 58, .78, dark, c, variant + 2);
      break;
    case 'meetings':
      ctx.beginPath(); ctx.ellipse(0, 15, 150, 81, 0, 0, Math.PI * 2); if (rich) ctx.fill(); else ctx.stroke();
      for (let i = 0; i < 4; i++) {
        const x = -112 + i * 74;
        ctx.beginPath(); ctx.arc(x, -104 + Math.abs(i - 1.5) * 13, 23, 0, Math.PI * 2); if (rich) ctx.fill(); else ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x, -77); ctx.lineTo(x, -17); ctx.stroke();
      }
      break;
    case 'presentations':
      screen(-165, -125, 330, 220);
      ctx.beginPath(); ctx.moveTo(-99, 47); ctx.lineTo(-99, 12); ctx.lineTo(-46, 12); ctx.lineTo(-46, 47); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-20, 47); ctx.lineTo(-20, -22); ctx.lineTo(34, -22); ctx.lineTo(34, 47); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(58, 47); ctx.lineTo(58, -53); ctx.lineTo(113, -53); ctx.lineTo(113, 47); ctx.stroke();
      break;
    case 'developers-designers':
      drawPerson(ctx, -38, 10, 1.06, dark, c, variant);
      roundRect(ctx, 65, -88, 116, 160, 15); if (rich) ctx.fill(); else ctx.stroke();
      ctx.beginPath(); ctx.moveTo(91, -48); ctx.lineTo(158, -48); ctx.moveTo(91, -16); ctx.lineTo(143, -16); ctx.moveTo(91, 15); ctx.lineTo(150, 15); ctx.stroke();
      break;
    case 'finance-commerce':
      roundRect(ctx, -139, -83, 278, 191, 22); if (rich) ctx.fill(); else ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-139, -32); ctx.lineTo(139, -32); ctx.stroke();
      ctx.fillStyle = rich ? pale : c;
      ctx.font = 'bold 86px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(variant % 2 === 0 ? '$' : '৳', 0, 33);
      ctx.beginPath(); ctx.arc(103, -50, 13, 0, Math.PI * 2); ctx.fill();
      break;
  }

  // Small decorative signal marks are inside the artwork, not a background plate.
  if (variant % 5 === 0 && !['faceless-men', 'faceless-women', 'faceless-teams'].includes(preset.familyId)) {
    ctx.strokeStyle = c;
    ctx.lineWidth = 7;
    ctx.beginPath(); ctx.arc(157, -153, 15, 0, Math.PI * 1.5); ctx.stroke();
  }
  ctx.restore();
}

function resolvePreset(id: string, kind: 'icon' | 'png'): GraphicAssetPreset | undefined {
  return (kind === 'icon' ? GRAPHIC_ICON_PRESETS : TRANSPARENT_PNG_PRESETS).find((preset) => preset.id === id);
}

/** Renders a genuine transparent PNG using an unpainted canvas; the canvas background remains alpha=0. */
export function renderGraphicPngDataUrl(presetId: string, size = 512, kind: 'icon' | 'png' = 'png'): string | null {
  const cacheKey = presetId + ':' + size + ':' + kind;
  const cached = previewCache.get(cacheKey);
  if (cached) return cached;
  const preset = resolvePreset(presetId, kind);
  if (!preset || typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d', { alpha: true, willReadFrequently: true });
  if (!context) return null;
  context.clearRect(0, 0, size, size);
  context.save();
  context.scale(size / 512, size / 512);
  drawGlyph(context, preset, kind === 'png');
  context.restore();
  const result = canvas.toDataURL('image/png');
  if (previewCache.size > 200) previewCache.clear();
  previewCache.set(cacheKey, result);
  return result;
}

export function renderIconPngDataUrl(presetId: string, size = 256): string | null {
  return renderGraphicPngDataUrl(presetId, size, 'icon');
}

export function renderTransparentPngDataUrl(presetId: string, size = 512): string | null {
  return renderGraphicPngDataUrl(presetId, size, 'png');
}
