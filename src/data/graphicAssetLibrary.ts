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

const GRAPHIC_VARIANTS_PER_FAMILY = 40;

function makePresets(kind: 'icon' | 'png'): GraphicAssetPreset[] {
  return families.flatMap((family, familyIndex) =>
    Array.from({ length: GRAPHIC_VARIANTS_PER_FAMILY }, (_, variantIndex) => {
      const index = variantIndex + 1;
      const palette = palettes[(familyIndex + variantIndex) % palettes.length];
      const id = (kind === 'icon' ? 'iconset_' : 'pngasset_') + family.id + '_' + String(index).padStart(2, '0');
      return {
        id,
        familyId: family.id,
        familyName: family.name,
        name: family.name + ' · ' + String(index).padStart(2, '0'),
        description: family.desc + '. Variation ' + String(index).padStart(2, '0') + ' with a distinct deterministic geometry, zigzag-gradient backdrop and surface texture. Add it as editable ' + (kind === 'icon' ? 'vector icon' : 'opaque gradient-texture artwork') + ' and recolour it on the Timeline.',
        index,
        seed: 3571 * (familyIndex + 1) + 104729 * index,
        accent: palette[0],
        base: palette[1],
        detail: palette[2],
        kind,
      };
    })
  );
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
  const textureMode = preset.index % 4;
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
  } else {
    for (let y = 12; y < 512; y += 28) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(128, y - 14, 256, y + 14, 512, y);
      ctx.stroke();
    }
  }
  ctx.restore();

  const vignette = ctx.createRadialGradient(256, 230, 80, 256, 256, 380);
  vignette.addColorStop(0, 'rgba(0,0,0,0)');
  vignette.addColorStop(1, 'rgba(0,0,0,0.22)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, 512, 512);
}

function resolvePreset(id: string, kind: 'icon' | 'png'): GraphicAssetPreset | undefined {
  const presets = kind === 'icon' ? GRAPHIC_ICON_PRESETS : TRANSPARENT_PNG_PRESETS;
  const exact = presets.find((preset) => preset.id === id);
  if (exact) return exact;
  const legacy = /^(?:iconset_|pngasset_)(.+)_\d{2}$/.exec(id);
  return legacy ? presets.find((preset) => preset.familyId === legacy[1]) : undefined;
}

function mixGraphicHex(hex: string, target: number, amount: number): string {
  const channels = [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16));
  return '#' + channels.map((channel) => Math.round(channel + (target - channel) * amount).toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** Renders a full-bleed opaque PNG with zigzag-gradient bands and a deterministic surface texture. */

function buildGraphicSvgMarkup(preset: GraphicAssetPreset, colourOverride?: string): string {
  const rich = preset.kind === 'png';
  const customColour = colourOverride && /^#[0-9a-f]{6}$/i.test(colourOverride) ? colourOverride.toUpperCase() : undefined;
  const color = customColour ?? preset.accent;
  const pale = customColour ? mixGraphicHex(customColour, 255, 0.76) : preset.base;
  const dark = customColour ? mixGraphicHex(customColour, 0, 0.58) : preset.detail;
  const line = 10 + (preset.index % 5);
  const outline = rich ? dark : color;
  const mainFill = rich ? 'url(#graphic-accent)' : 'none';
  const softFill = rich ? pale : 'none';
  const rect = (x: number, y: number, w: number, h: number, radius = 16, fill = softFill, stroke = outline, width = line) =>
    "<rect x='" + x + "' y='" + y + "' width='" + w + "' height='" + h + "' rx='" + radius + "' fill='" + fill + "' stroke='" + stroke + "' stroke-width='" + width + "'/>";
  const circle = (x: number, y: number, r: number, fill = mainFill, stroke = outline, width = line) =>
    "<circle cx='" + x + "' cy='" + y + "' r='" + r + "' fill='" + fill + "' stroke='" + stroke + "' stroke-width='" + width + "'/>";
  const ellipse = (x: number, y: number, rx: number, ry: number, fill = mainFill, stroke = outline, width = line) =>
    "<ellipse cx='" + x + "' cy='" + y + "' rx='" + rx + "' ry='" + ry + "' fill='" + fill + "' stroke='" + stroke + "' stroke-width='" + width + "'/>";
  const path = (d: string, fill = 'none', stroke = outline, width = line) =>
    "<path d='" + d + "' fill='" + fill + "' stroke='" + stroke + "' stroke-width='" + width + "' stroke-linecap='round' stroke-linejoin='round'/>";
  const screen = (x: number, y: number, w: number, h: number) =>
    rect(x, y, w, h, 22, rich ? dark : 'none', outline) +
    rect(x + 13, y + 13, w - 26, h - 26, 11, softFill, rich ? dark : color, Math.max(5, line - 3)) +
    rect(x + 31, y + 34, Math.max(42, w * 0.3), 10, 5, mainFill, 'none', 0) +
    rect(x + 31, y + 57, w * 0.55, 7, 3, rich ? dark : color, 'none', 0) +
    rect(x + 31, y + 77, w * 0.4, 7, 3, rich ? dark : color, 'none', 0);
  const person = (cx: number, cy: number, scale: number, jacket: string, variant: number) => {
    const hair = variant % 2 === 0
      ? "<path d='M-48 -79 Q-55 -153 0 -153 Q55 -153 48 -79 Q30 -112 0 -110 Q-30 -112 -48 -79Z' fill='" + dark + "'/>"
      : '';
    const lapel = variant % 3 === 0
      ? path('M-18 -35 L0 5 L18 -35', 'none', '#F8FAFC', 8)
      : variant % 3 === 1
        ? path('M0 -35 L0 54', 'none', '#F8FAFC', 7)
        : '';
    return "<g transform='translate(" + cx + " " + cy + ") scale(" + scale + ")'>" +
      hair +
      ellipse(0, -79, 39, 49, dark, dark, 5) +
      rect(-13, -39, 26, 27, 5, dark, dark, 2) +
      path('M-76 118 L-54 -20 Q-47 -43 -18 -47 L18 -47 Q47 -43 54 -20 L76 118 Q0 145 -76 118Z', jacket, outline, 7) +
      path('M-54 -20 L-20 -39 L0 6 L20 -39 L54 -20', 'none', outline, 6) +
      lapel +
      "</g>";
  };

  let art = '';
  const variant = preset.index;
  switch (preset.familyId) {
    case 'laptops':
      art = screen(-136, -139, 272, 207) +
        path('M-171 83 L171 83 L137 119 Q0 132 -137 119Z', mainFill, outline) +
        path('M-171 83 L171 83', 'none', outline, line + 3);
      break;
    case 'desktop-pcs':
      art = screen(-161, -139, 222, 190) +
        rect(91, -111, 99, 228, 16, mainFill) +
        rect(108, -84, 65, 10, 4, rich ? pale : color, 'none', 0) +
        rect(108, -61, 48, 8, 4, rich ? pale : color, 'none', 0) +
        circle(157, 68, 9, rich ? color : 'none', outline, 5) +
        rect(-42, 52, 44, 68, 7, mainFill) +
        rect(-119, 123, 240, 18, 8, mainFill);
      break;
    case 'monitors':
    case 'all-in-one':
      art = screen(-161, -137, 322, 218) +
        path('M0 82 L0 136 M-83 141 L83 141', 'none', outline, line + 2) +
        (preset.familyId === 'all-in-one' ? circle(0, -122, 5, rich ? pale : color, outline, 2) : '');
      break;
    case 'tablets':
      art = rect(-145, -177, 290, 354, 30, mainFill) +
        rect(-123, -151, 246, 302, 15, softFill, outline, 5) +
        circle(0, 163, 7, rich ? color : 'none', outline, 4);
      break;
    case 'smartphones':
      art = rect(-106, -181, 212, 362, 34, mainFill) +
        rect(-86, -145, 172, 286, 16, softFill, outline, 5) +
        rect(-20, -166, 40, 6, 3, rich ? pale : color, 'none', 0) +
        circle(0, 160, 7, rich ? color : 'none', outline, 4);
      break;
    case 'keyboards':
      art = rect(-187, -91, 374, 182, 22, mainFill);
      for (let row = 0; row < 4; row++) for (let col = 0; col < 12; col++) {
        art += rect(-169 + col * 28, -70 + row * 37, 21, 25, 5, rich ? pale : 'none', outline, 4);
      }
      art += rect(-90, 64, 180, 12, 5, rich ? pale : 'none', outline, 4);
      break;
    case 'mice':
      art = ellipse(0, 0, 81, 119, mainFill, outline, line + 2) +
        path('M0 -116 L0 -30', 'none', outline) +
        rect(-8, -84, 16, 30, 8, rich ? pale : 'none', outline, 4);
      break;
    case 'headphones':
      art = path('M-132 26 A132 132 0 0 1 132 26', 'none', outline, line + 8) +
        rect(-158, 2, 62, 154, 25, mainFill) +
        rect(96, 2, 62, 154, 25, mainFill) +
        path('M-127 120 Q0 175 127 120', 'none', rich ? color : outline, 7);
      break;
    case 'cameras':
      art = rect(-171, -92, 342, 205, 30, mainFill) +
        rect(-103, -128, 108, 42, 12, mainFill) +
        circle(37, 12, 82, softFill, outline, line + 2) +
        circle(37, 12, 48, mainFill, outline, 7) +
        circle(37, 12, 17, rich ? dark : 'none', outline, 5) +
        circle(-124, -52, 9, rich ? pale : 'none', outline, 4);
      break;
    case 'servers':
      for (let i = 0; i < 3; i++) {
        art += rect(-145, -150 + i * 104, 290, 84, 15, mainFill);
        art += circle(-105, -108 + i * 104, 9, rich ? pale : 'none', outline, 4);
        art += rect(-77, -116 + i * 104, 178, 8, 4, rich ? pale : color, 'none', 0);
        art += rect(-77, -96 + i * 104, 128, 7, 3, rich ? pale : color, 'none', 0);
      }
      break;
    case 'networking':
      art = circle(0, -80, 44, mainFill, outline);
      for (let i = 0; i < 4; i++) {
        const angle = i * Math.PI / 2;
        const x = Math.round(Math.cos(angle) * 143);
        const y = Math.round(-80 + Math.sin(angle) * 143);
        art += path('M0 -80 L' + x + ' ' + y, 'none', outline, 9);
        art += circle(x, y, 34, mainFill, outline);
      }
      break;
    case 'cloud':
      art = path('M-147 43 Q-177 -32 -103 -62 Q-69 -143 8 -112 Q85 -147 126 -69 Q197 -45 161 34 Q152 72 104 72 L-101 72 Q-137 72 -147 43Z', mainFill, outline, line + 2) +
        path('M0 12 L0 142 M-38 104 L0 142 L38 104', 'none', outline, line + 2);
      break;
    case 'cybersecurity':
      art = path('M0 -175 L143 -117 L126 43 Q104 130 0 177 Q-104 130 -126 43 L-143 -117Z', mainFill, outline, line + 2) +
        rect(-51, -7, 102, 82, 15, softFill, outline) +
        path('M-31 -7 L-31 -37 A31 31 0 0 1 31 -37 L31 -7', 'none', outline, line);
      break;
    case 'artificial-intelligence':
      art = rect(-125, -133, 250, 266, 42, mainFill) +
        path('M-65 -133 L-65 -174 M65 -133 L65 -174', 'none', outline, line) +
        circle(-52, -15, 19, rich ? pale : 'none', outline, 7) +
        circle(52, -15, 19, rich ? pale : 'none', outline, 7) +
        path('M-54 63 L54 63', 'none', outline, line + 2) +
        circle(0, -174, 10, rich ? color : 'none', outline, 5);
      break;
    case 'company-buildings':
      art = rect(-151, -132, 302, 281, 17, mainFill);
      for (let row = 0; row < 4 + (variant % 2); row++) for (let col = 0; col < 4; col++) {
        art += rect(-126 + col * 67, -105 + row * 47, 43, 28, 5,
          (row + col + variant) % 4 === 0 ? (rich ? pale : 'none') : (rich ? color : 'none'), outline, 4);
      }
      art += rect(-35, 93, 70, 56, 8, softFill, outline, 5);
      break;
    case 'office-workspaces':
      art = screen(-91, -165, 182, 139) +
        rect(-185, 3, 370, 22, 9, mainFill) +
        path('M-147 25 L-147 139 M147 25 L147 139', 'none', outline, line + 2) +
        path('M116 -43 L145 -95 L175 -43 M145 -95 L145 -108', 'none', outline, line) +
        circle(145, -116, 22, softFill, outline, 6);
      break;
    case 'office-furniture':
      art = rect(-110, -151, 220, 117, 28, mainFill) +
        rect(-79, -32, 158, 120, 18, softFill, outline) +
        path('M-77 87 L-77 141 M77 87 L77 141 M-135 98 L135 98', 'none', outline, line + 2) +
        path('M-127 98 L-127 142 M127 98 L127 142', 'none', outline, line);
      break;
    case 'faceless-men':
      art = person(0, 0, 1.28, mainFill, variant);
      break;
    case 'faceless-women':
      art = person(0, 0, 1.28, mainFill, variant + 1) +
        path('M-54 -91 Q-84 -197 0 -200 Q84 -197 54 -91 Q31 -133 0 -130 Q-31 -133 -54 -91Z', dark, dark, 3);
      break;
    case 'faceless-teams':
      art = person(-112, 58, 0.76, mainFill, variant) +
        person(0, 7, 1.02, softFill, variant + 1) +
        person(112, 58, 0.76, mainFill, variant + 2);
      break;
    case 'meetings':
      art = person(-112, -24, 0.55, mainFill, variant) +
        person(-38, -55, 0.62, softFill, variant + 1) +
        person(38, -55, 0.62, softFill, variant + 2) +
        person(112, -24, 0.55, mainFill, variant + 3) +
        ellipse(0, 80, 163, 57, mainFill, outline, line);
      break;
    case 'presentations':
      art = screen(-167, -139, 334, 220) +
        rect(-115, 21, 52, 42, 5, mainFill, outline, 5) +
        rect(-30, -13, 52, 76, 5, mainFill, outline, 5) +
        rect(55, -55, 52, 118, 5, mainFill, outline, 5) +
        path('M0 82 L0 139 M-80 143 L80 143', 'none', outline, line + 2);
      break;
    case 'developers-designers':
      art = person(-49, 7, 0.98, mainFill, variant) +
        rect(73, -104, 118, 187, 17, mainFill) +
        path('M97 -61 L167 -61 M97 -24 L149 -24 M97 13 L160 13 M97 50 L142 50', 'none', rich ? pale : color, 7);
      break;
    case 'finance-commerce':
      art = rect(-147, -98, 294, 207, 23, mainFill) +
        path('M-147 -37 L147 -37', 'none', outline, line + 3) +
        rect(-109, 17, 92, 18, 6, rich ? pale : color, 'none', 0) +
        circle(76, 41, 49, softFill, outline, line) +
        path('M76 12 L76 70 M96 25 Q88 8 69 15 Q48 22 68 39 Q98 45 89 64 Q78 78 55 63', 'none', outline, 7);
      break;
    default:
      art = circle(0, 0, 120, mainFill, outline, line + 2);
  }

  const scale = 0.97 + (preset.index % 5) * 0.012;
  const rotation = (preset.index % 7) - 3;
  const width = line + 2;
  const texturePattern = preset.index % 4 === 0
    ? "<pattern id='graphic-texture' width='22' height='22' patternUnits='userSpaceOnUse'><circle cx='5' cy='5' r='2.4' fill='#FFFFFF'/><circle cx='16' cy='16' r='1.8' fill='#FFFFFF'/></pattern>"
    : preset.index % 4 === 1
      ? "<pattern id='graphic-texture' width='18' height='18' patternUnits='userSpaceOnUse'><path d='M-4 0 L18 22 M5 -5 L23 13' stroke='#FFFFFF' stroke-width='1.5' fill='none'/></pattern>"
      : preset.index % 4 === 2
        ? "<pattern id='graphic-texture' width='26' height='26' patternUnits='userSpaceOnUse'><path d='M0 0 H26 M0 0 V26' stroke='#FFFFFF' stroke-width='1.2' fill='none'/></pattern>"
        : "<pattern id='graphic-texture' width='28' height='28' patternUnits='userSpaceOnUse'><path d='M0 14 Q7 2 14 14 T28 14' stroke='#FFFFFF' stroke-width='1.5' fill='none'/></pattern>";
  const richBackdrop = rich
    ? "<rect width='100%' height='100%' fill='url(#graphic-backdrop)'/><rect width='100%' height='100%' fill='url(#graphic-zigzag)' opacity='.30'/><rect width='100%' height='100%' fill='url(#graphic-texture)' opacity='.18'/>"
    : '';
  return "<svg xmlns='http://www.w3.org/2000/svg' width='2048' height='2048' viewBox='0 0 512 512' role='img' aria-label='" +
    preset.name.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') +
    "'><defs><linearGradient id='graphic-accent' x1='0' y1='0' x2='1' y2='1'><stop offset='0%' stop-color='" + color +
    "'/><stop offset='100%' stop-color='" + dark + "'/></linearGradient><linearGradient id='graphic-backdrop' x1='0' y1='0' x2='1' y2='1' gradientTransform='rotate(" + ((preset.index * 17) % 360) + " .5 .5)'><stop offset='0%' stop-color='" + color +
    "'/><stop offset='48%' stop-color='" + pale + "'/><stop offset='100%' stop-color='" + dark + "'/></linearGradient><pattern id='graphic-zigzag' width='56' height='40' patternUnits='userSpaceOnUse'><path d='M-14 0 L14 20 L42 0 L70 20' fill='none' stroke='#FFFFFF' stroke-width='8' stroke-linecap='round' stroke-linejoin='round'/></pattern>" + texturePattern +
    "<filter id='graphic-shadow' x='-30%' y='-30%' width='160%' height='160%'><feDropShadow dx='0' dy='8' stdDeviation='7' flood-color='#0B1220' flood-opacity='.18'/></filter></defs>" + richBackdrop +
    "<g transform='translate(256 256) rotate(" + rotation + ") scale(" + scale + ")' stroke-width='" + width +
    "' filter='url(#graphic-shadow)'>" + art + "</g></svg>";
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
  context.clearRect(0, 0, size, size);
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
