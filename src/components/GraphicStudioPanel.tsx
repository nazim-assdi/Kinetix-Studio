import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { GraphicAssetPreset } from '../data/graphicAssetLibrary';
import { GRAPHIC_ICON_PRESETS, TRANSPARENT_PNG_PRESETS, renderGraphicSvgMarkup } from '../data/graphicAssetLibrary';
import type { ProjectAsset } from '../types/editor';
import { GraphicPathEditor } from './GraphicPathEditor';

type GraphicKind = 'icon' | 'png';
type ExportFormat = 'svg' | 'png' | 'webp';
type GraphicStyle = 'Original' | 'Monochrome' | 'Neon' | 'Isometric';
interface GraphicCollection { id: string; name: string; presetIds: string[]; }
export interface SvgMeshRequest { name: string; markup: string; depth: number; bevel: number; requestId: number; }
interface GraphicStudioPanelProps { onAddAssetToTimeline: (asset: ProjectAsset) => void; onCreateSvgMesh?: (request: SvgMeshRequest) => void; }

const STORAGE_KEY = 'kinetix_graphic_studio_collections_v1';

function readCollections(): GraphicCollection[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter((item) => item && typeof item.id === 'string' && typeof item.name === 'string' && Array.isArray(item.presetIds));
  } catch { return []; }
}
function sanitizeSvg(source: string): string {
  return source.replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject\b[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(['"])[\s\S]*?\1/gi, '')
    .replace(/\s(?:href|xlink:href)\s*=\s*(['"])\s*(?:javascript:|https?:|\/\/)[\s\S]*?\1/gi, '')
    .replace(/url\(\s*['"]?\s*(?:https?:|\/\/)[^)]+\)/gi, 'none');
}
function svgUrl(markup: string): string { return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(markup); }
function recolorSvg(markup: string, preset: GraphicAssetPreset, colors: { accent: string; base: string; detail: string }, style: GraphicStyle, strokeWidth: number): string {
  let result = markup;
  const markers = { accent: '__KX_ACCENT__', base: '__KX_BASE__', detail: '__KX_DETAIL__' };
  result = result.split(preset.accent).join(markers.accent);
  result = result.split(preset.base).join(markers.base);
  result = result.split(preset.detail).join(markers.detail);
  result = result.split(markers.accent).join(colors.accent);
  result = result.split(markers.base).join(style === 'Monochrome' ? '#F3F6FA' : colors.base);
  result = result.split(markers.detail).join(style === 'Monochrome' ? colors.accent : colors.detail);
  result = result.replace(/stroke-width='[\d.]+x?'/g, "stroke-width='" + strokeWidth + "'");
  if (style === 'Neon') {
    result = result.replace('</defs>', "<filter id='graphic-studio-neon' x='-60%' y='-60%' width='220%' height='220%'><feGaussianBlur stdDeviation='6' result='blur'/><feMerge><feMergeNode/><feMergeNode in='SourceGraphic'/></feMerge></filter></defs>");
    result = result.replace("filter='url(#graphic-shadow)'", "filter='url(#graphic-studio-neon)'");
  } else if (style === 'Isometric') {
    result = result.replace(/<g transform='([^']*)'/, (_match, transform: string) => "<g transform='" + transform + " skewY(11) rotate(-7 256 256)'");
  }
  return sanitizeSvg(result);
}
function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = filename; document.body.appendChild(link); link.click(); link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
async function rasterizeSvg(markup: string, size: number, mime: 'image/png' | 'image/webp', crop: boolean): Promise<{ blob: Blob; width: number; height: number }> {
  const objectUrl = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(new Error('SVG rendering failed.')); image.src = objectUrl; });
    const source = document.createElement('canvas');
    source.width = size; source.height = size;
    const ctx = source.getContext('2d', { alpha: true, willReadFrequently: crop });
    if (!ctx) throw new Error('Canvas is unavailable.');
    ctx.clearRect(0, 0, size, size); ctx.drawImage(image, 0, 0, size, size);
    let left = 0, top = 0, width = size, height = size;
    if (crop) {
      const data = ctx.getImageData(0, 0, size, size).data;
      let minX = size, minY = size, maxX = -1, maxY = -1;
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        if (data[(y * size + x) * 4 + 3] > 8) {
          minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
        }
      }
      if (maxX >= minX && maxY >= minY) {
        const pad = Math.max(2, Math.round(Math.max(maxX - minX + 1, maxY - minY + 1) * 0.045));
        left = Math.max(0, minX - pad); top = Math.max(0, minY - pad);
        width = Math.min(size - left, maxX - minX + 1 + pad * 2);
        height = Math.min(size - top, maxY - minY + 1 + pad * 2);
      }
    }
    const output = document.createElement('canvas'); output.width = width; output.height = height;
    const out = output.getContext('2d', { alpha: true });
    if (!out) throw new Error('Canvas output is unavailable.');
    out.clearRect(0, 0, width, height); out.drawImage(source, left, top, width, height, 0, 0, width, height);
    const blob = await new Promise<Blob>((resolve, reject) => output.toBlob((value) => value ? resolve(value) : reject(new Error('Raster export failed.')), mime, 0.94));
    return { blob, width, height };
  } finally { URL.revokeObjectURL(objectUrl); }
}
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) { crc ^= bytes[i]; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1)); }
  return (crc ^ 0xffffffff) >>> 0;
}
async function makeZip(files: Array<{ name: string; blob: Blob }>): Promise<Blob> {
  const encoder = new TextEncoder(); const local: BlobPart[] = []; const central: BlobPart[] = []; let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name); const data = new Uint8Array(await file.blob.arrayBuffer()); const crc = crc32(data);
    const lh = new Uint8Array(30 + name.length); const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x0800, true); lv.setUint16(8, 0, true);
    lv.setUint32(14, crc, true); lv.setUint32(18, data.length, true); lv.setUint32(22, data.length, true); lv.setUint16(26, name.length, true); lh.set(name, 30);
    local.push(lh, data);
    const ch = new Uint8Array(46 + name.length); const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true);
    cv.setUint32(16, crc, true); cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true); cv.setUint16(28, name.length, true); cv.setUint32(42, offset, true); ch.set(name, 46);
    central.push(ch); offset += lh.length + data.length;
  }
  const centralSize = central.reduce((sum, item) => sum + (item as Uint8Array).length, 0);
  const end = new Uint8Array(22); const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true); ev.setUint32(16, offset, true);
  return new Blob([...local, ...central, end], { type: 'application/zip' });
}
function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('File read failed.')); reader.onerror = () => reject(new Error('File read failed.')); reader.readAsDataURL(blob); });
}
function makeProjectAsset(name: string, src: string, width: number, height: number): ProjectAsset {
  return { id: 'graphic_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8), name, kind: 'image', src, thumbnail: src, duration: 8, width, height };
}

export const GraphicStudioPanel: React.FC<GraphicStudioPanelProps> = ({ onAddAssetToTimeline, onCreateSvgMesh }) => {
  const [kind, setKind] = useState<GraphicKind>('icon');
  const [search, setSearch] = useState('');
  const [topic, setTopic] = useState('All topics');
  const [activeId, setActiveId] = useState(GRAPHIC_ICON_PRESETS[0]?.id ?? '');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [visibleCount, setVisibleCount] = useState(48);
  const [size, setSize] = useState<2048 | 4096>(2048);
  const [format, setFormat] = useState<ExportFormat>('png');
  const [crop, setCrop] = useState(true);
  const [style, setStyle] = useState<GraphicStyle>('Original');
  const [stroke, setStroke] = useState(12);
  const [accent, setAccent] = useState('#5B8DEF');
  const [base, setBase] = useState('#DCE9FF');
  const [detail, setDetail] = useState('#244778');
  const [sourceOverride, setSourceOverride] = useState('');
  const [collections, setCollections] = useState<GraphicCollection[]>(readCollections);
  const [collectionId, setCollectionId] = useState('');
  const [collectionName, setCollectionName] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [meshDepth, setMeshDepth] = useState(5);
  const [meshBevel, setMeshBevel] = useState(0.5);
  const [aiPrompt, setAiPrompt] = useState('A clean modern vector illustration, centered subject, crisp edges, professional graphic design, transparent background');
  const [aiAspectRatio, setAiAspectRatio] = useState('1:1');
  const [aiResult, setAiResult] = useState<{ dataUrl: string; text: string; width: number; height: number } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const presets = kind === 'icon' ? GRAPHIC_ICON_PRESETS : TRANSPARENT_PNG_PRESETS;
  const allPresets = useMemo(() => [...GRAPHIC_ICON_PRESETS, ...TRANSPARENT_PNG_PRESETS], []);
  const categoryOptions = useMemo(() => [...new Set(presets.map((item) => item.category))].sort(), [presets]);
  const filtered = useMemo(() => presets.filter((item) => {
    const term = search.trim().toLowerCase();
    return (topic === 'All topics' || item.category === topic) &&
      (!term || (item.name + ' ' + item.description + ' ' + item.category).toLowerCase().includes(term));
  }), [presets, topic, search]);
  const active = allPresets.find((item) => item.id === activeId) ?? presets[0] ?? null;
  const visiblePresets = filtered.slice(0, visibleCount);

  useEffect(() => { setVisibleCount(48); }, [kind, topic, search]);

  useEffect(() => {
    if (!active) return;
    setAccent(active.accent); setBase(active.base); setDetail(active.detail);
    setSourceOverride(''); setStroke(12); setStyle('Original');
  }, [active?.id]);
  useEffect(() => { try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(collections)); } catch { setStatus('Collections could not be saved in this browser session.'); } }, [collections]);

  const buildSvg = (preset: GraphicAssetPreset): string => {
    const original = renderGraphicSvgMarkup(preset.id, preset.kind);
    return original ? recolorSvg(original, preset, { accent, base, detail }, style, stroke) : '';
  };
  const generated = active ? buildSvg(active) : '';
  const workingSvg = sanitizeSvg(sourceOverride.trim() || generated);
  const preview = workingSvg.startsWith('<svg') ? svgUrl(workingSvg) : '';
  const toggleSelected = (id: string) => setSelectedIds((prev) => prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]);
  const resolvePresets = (ids: string[]) => ids.map((id) => allPresets.find((item) => item.id === id)).filter((item): item is GraphicAssetPreset => Boolean(item));

  const generateAiGraphic = async () => {
    const prompt = aiPrompt.trim();
    if (!prompt) { setStatus('Enter a prompt for the AI graphic generator.'); return; }
    if (prompt.length > 2400) { setStatus('Keep the image prompt under 2,400 characters.'); return; }
    setBusy(true); setStatus('Generating image with Gemini…'); setAiResult(null);
    const sendRequest = (accessKey = '', geminiApiKey = '') => fetch('/api/graphic-generate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(accessKey ? { 'X-Kinetix-Access-Key': accessKey } : {}),
        ...(geminiApiKey ? { 'X-Kinetix-Gemini-Key': geminiApiKey } : {}),
      },
      body: JSON.stringify({ prompt, aspectRatio: aiAspectRatio }),
    });
    try {
      let accessKey = '', geminiApiKey = '';
      try {
        accessKey = window.sessionStorage.getItem('kinetix_ai_access_key') ?? '';
        geminiApiKey = window.sessionStorage.getItem('kinetix_gemini_api_key') ?? '';
      } catch { /* Session storage may be disabled in private contexts. */ }
      let response = await sendRequest(accessKey, geminiApiKey);
      if (response.status === 401) {
        const entered = window.prompt('This Kinetix Studio server requires an AI access key. Enter the key provided by the server owner:');
        if (!entered?.trim()) throw new Error('AI access key is required by this server.');
        accessKey = entered.trim();
        try { window.sessionStorage.setItem('kinetix_ai_access_key', accessKey); } catch { /* Use for this request only. */ }
        response = await sendRequest(accessKey, geminiApiKey);
      }
      const payload = await response.json() as { imageDataUrl?: string; text?: string; error?: string; code?: string };
      if (!response.ok) {
        if (payload.code === 'AI_NOT_CONFIGURED') throw new Error('Gemini image generation is not configured. Add your Gemini API key in the AI panel or set GEMINI_API_KEY on the Kinetix server.');
        throw new Error(payload.error || 'Gemini image generation failed.');
      }
      if (!payload.imageDataUrl?.startsWith('data:image/')) throw new Error('The image provider returned no usable image.');
      const dimensions = await new Promise<{ width: number; height: number }>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
        image.onerror = () => reject(new Error('The generated image could not be decoded by this browser.'));
        image.src = payload.imageDataUrl as string;
      });
      setAiResult({ dataUrl: payload.imageDataUrl, text: payload.text ?? '', ...dimensions });
      setStatus('AI graphic generated successfully.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'AI graphic generation failed.');
    } finally { setBusy(false); }
  };

  const addAiGraphicToTimeline = () => {
    if (!aiResult) return;
    const title = aiPrompt.trim().replace(/\\s+/g, ' ').slice(0, 48) || 'AI Graphic';
    onAddAssetToTimeline(makeProjectAsset('AI Graphic · ' + title, aiResult.dataUrl, aiResult.width, aiResult.height));
    setStatus('AI-generated graphic added to the Project Bin and timeline.');
  };

  const createSvgMesh = () => {
    if (!workingSvg.startsWith('<svg') || !onCreateSvgMesh) return;
    onCreateSvgMesh({ name: active?.name ?? 'Graphic Mesh', markup: workingSvg, depth: meshDepth, bevel: meshBevel, requestId: Date.now() });
  };

  const exportOne = async (preset: GraphicAssetPreset, exportFormat: ExportFormat, svg: string) => {
    if (exportFormat === 'svg') {
      downloadBlob(new Blob([sanitizeSvg(svg)], { type: 'image/svg+xml;charset=utf-8' }), preset.id + '.svg'); return;
    }
    const raster = await rasterizeSvg(svg, size, exportFormat === 'webp' ? 'image/webp' : 'image/png', crop);
    downloadBlob(raster.blob, preset.id + '-' + raster.width + 'x' + raster.height + '.' + exportFormat);
  };
  const exportActive = async () => {
    if (!active || !workingSvg.startsWith('<svg')) return;
    setBusy(true); setStatus(null);
    try { await exportOne(active, format, workingSvg); setStatus(active.name + ' exported as ' + format.toUpperCase() + '.'); }
    catch (error) { setStatus(error instanceof Error ? error.message : 'Export failed.'); }
    finally { setBusy(false); }
  };
  const addSelectedToTimeline = async () => {
    const chosen = resolvePresets(selectedIds).slice(0, size === 4096 ? 6 : 12);
    if (!chosen.length) { setStatus('Select assets first.'); return; }
    setBusy(true); setStatus(null);
    try {
      for (const preset of chosen) {
        const svg = preset.id === activeId ? workingSvg : buildSvg(preset);
        if (!svg.startsWith('<svg')) continue;
        const raster = await rasterizeSvg(svg, size, 'image/png', crop);
        const dataUrl = await readBlobAsDataUrl(raster.blob);
        onAddAssetToTimeline(makeProjectAsset(preset.name, dataUrl, raster.width, raster.height));
      }
      setStatus(chosen.length + ' selected graphic(s) added to the Project Bin and timeline.');
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Could not add selected graphics.'); }
    finally { setBusy(false); }
  };

  const addActive = async () => {
    if (!active || !workingSvg.startsWith('<svg')) return;
    setBusy(true); setStatus(null);
    try {
      const raster = await rasterizeSvg(workingSvg, size, 'image/png', crop);
      const dataUrl = await readBlobAsDataUrl(raster.blob);
      onAddAssetToTimeline(makeProjectAsset(active.name, dataUrl, raster.width, raster.height));
      setStatus('Added ' + active.name + ' to the Project Bin and timeline.');
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Could not add this graphic.'); }
    finally { setBusy(false); }
  };
  const batchExport = async (ids: string[], fromCollection = false) => {
    const selected = resolvePresets(ids);
    const limit = format === 'svg' ? 40 : size === 4096 ? 6 : 12;
    const chosen = selected.slice(0, limit);
    if (!chosen.length) { setStatus('Select assets first.'); return; }
    setBusy(true); setStatus(null);
    try {
      const files: Array<{ name: string; blob: Blob }> = [];
      for (const preset of chosen) {
        const svg = buildSvg(preset);
        if (!svg) continue;
        if (format === 'svg') files.push({ name: preset.category.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '/' + preset.id + '.svg', blob: new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }) });
        else {
          const raster = await rasterizeSvg(svg, size, format === 'webp' ? 'image/webp' : 'image/png', crop);
          files.push({ name: preset.category.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '/' + preset.id + '-' + raster.width + 'x' + raster.height + '.' + format, blob: raster.blob });
        }
      }
      downloadBlob(await makeZip(files), 'kinetix-' + (fromCollection ? 'collection' : 'graphic-batch') + '-' + Date.now() + '.zip');
      setStatus('ZIP ready: ' + files.length + ' assets exported.');
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Batch export failed.'); }
    finally { setBusy(false); }
  };

  const createCollection = () => {
    const name = collectionName.trim(); if (!name) return;
    const item = { id: 'collection_' + Date.now().toString(36), name, presetIds: selectedIds.length ? selectedIds : (active ? [active.id] : []) };
    setCollections((prev) => [...prev, item]); setCollectionId(item.id); setCollectionName('');
    setStatus('Collection "' + name + '" saved on this device.');
  };
  const addToCollection = () => {
    if (!collectionId) return;
    const additions = selectedIds.length ? selectedIds : (active ? [active.id] : []);
    setCollections((prev) => prev.map((item) => item.id === collectionId ? { ...item, presetIds: [...new Set([...item.presetIds, ...additions])] } : item));
    setStatus('Selected assets added to collection.');
  };
  const removeFromCollection = () => {
    if (!collectionId || !selectedIds.length) return;
    setCollections((prev) => prev.map((item) => item.id === collectionId
      ? { ...item, presetIds: item.presetIds.filter((id) => !selectedIds.includes(id)) }
      : item));
    setStatus('Selected assets removed from the collection.');
  };
  const deleteCollection = () => {
    if (!collectionId) return;
    setCollections((prev) => prev.filter((item) => item.id !== collectionId));
    setCollectionId('');
    setStatus('Collection deleted from this device.');
  };
    const currentCollection = collections.find((item) => item.id === collectionId) ?? null;
  const currentCollectionPresets = currentCollection ? resolvePresets(currentCollection.presetIds) : [];

  const importFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true); setStatus(null);
    try {
      let imported = 0;
      for (const file of Array.from(files)) {
        const accepted = file.type === 'image/png' || file.type === 'image/webp' || file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);
        if (!accepted) continue;
        let dataUrl = '';
        if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)) {
          const source = await file.text();
          const safeSource = sanitizeSvg(source);
          const svgStart = safeSource.search(/<svg\b/i);
          if (svgStart < 0) continue;
          dataUrl = svgUrl(safeSource.slice(svgStart));
        } else {
          dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader(); reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Import read failed.'));
            reader.onerror = () => reject(new Error('Import read failed.')); reader.readAsDataURL(file);
          });
        }
        const image = new Image();
        const dimensions = await new Promise<{ width: number; height: number }>((resolve) => {
          image.onload = () => resolve({ width: image.naturalWidth || 2048, height: image.naturalHeight || 2048 });
          image.onerror = () => resolve({ width: 2048, height: 2048 }); image.src = dataUrl;
        });
        onAddAssetToTimeline(makeProjectAsset(file.name.replace(/\.[^.]+$/, ''), dataUrl, dimensions.width, dimensions.height)); imported++;
      }
      setStatus(imported ? imported + ' asset(s) imported to the Project Bin and timeline.' : 'Choose SVG, PNG or WebP files.');
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Import failed.'); }
    finally { setBusy(false); if (fileRef.current) fileRef.current.value = ''; }
  };

  return (
    <section className="overflow-hidden rounded-xl border border-[#34485E] bg-[#111821] shadow-[0_8px_28px_rgba(0,0,0,.18)]">
      <header className="flex items-center justify-between gap-2 border-b border-[#2B3A4B] bg-gradient-to-r from-[#1A2B40] via-[#172536] to-[#1B2330] px-3 py-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[.12em] text-[#D9E9FC]"><span className="text-base">✦</span> Kinetix Graphic Studio</div>
          <p className="mt-0.5 text-[9px] text-[#8FA7C0]">Browse · Recolor · Edit SVG · Batch export · Collections</p>
        </div>
        <span className="shrink-0 rounded-full border border-[#3B5B7B] bg-[#1C3550] px-2 py-1 text-[9px] font-semibold text-[#B8D8FA]">2,000 assets</span>
      </header>

      <div className="space-y-3 p-3">
        <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-[#0D131B] p-1">
          <button type="button" onClick={() => { setKind('icon'); setTopic('All topics'); setActiveId(GRAPHIC_ICON_PRESETS[0]?.id ?? ''); setSourceOverride(''); }}
            className={'rounded-md px-2 py-2 text-[10px] font-semibold ' + (kind === 'icon' ? 'bg-[#294B70] text-white shadow' : 'text-[#8FA0B5] hover:text-white')}>Icon Sets · 1,000</button>
          <button type="button" onClick={() => { setKind('png'); setTopic('All topics'); setActiveId(TRANSPARENT_PNG_PRESETS[0]?.id ?? ''); setSourceOverride(''); }}
            className={'rounded-md px-2 py-2 text-[10px] font-semibold ' + (kind === 'png' ? 'bg-[#715033] text-white shadow' : 'text-[#A99884] hover:text-white')}>Gradient Artwork · 1,000</button>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="block"><span className="mb-1 block text-[9px] font-semibold uppercase tracking-wide text-[#8294AA]">Search assets</span>
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Laptop, robot, timber, glass..." className="w-full rounded-md border border-[#344354] bg-[#0B1118] px-2.5 py-2 text-[10px] text-[#E6EDF6] outline-none focus:border-[#5F92C6]" />
          </label>
          <label className="block"><span className="mb-1 block text-[9px] font-semibold uppercase tracking-wide text-[#8294AA]">Topic</span>
            <select value={topic} onChange={(event) => setTopic(event.target.value)} className="w-full rounded-md border border-[#344354] bg-[#0B1118] px-2.5 py-2 text-[10px] text-[#E6EDF6]">
              <option>All topics</option>{categoryOptions.map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
        </div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,.9fr)]">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[9px] font-semibold uppercase tracking-wide text-[#90A4BB]">{filtered.length.toLocaleString()} assets found · {selectedIds.length} selected</span>
              <div className="flex gap-1">
                <button type="button" onClick={() => setSelectedIds((prev) => Array.from(new Set([...prev, ...filtered.map((item) => item.id)])))} className="rounded bg-[#223B54] px-1.5 py-1 text-[8px] text-[#CDE3F8]">Select filtered</button>
                <button type="button" onClick={() => setSelectedIds([])} disabled={!selectedIds.length} className="rounded bg-[#2B303A] px-1.5 py-1 text-[8px] text-[#C7D0DC] disabled:opacity-40">Clear</button>
              </div>
            </div>
            <div className="grid max-h-[290px] grid-cols-3 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-4">
              {visiblePresets.map((preset) => {
                const activeCard = activeId === preset.id; const checked = selectedIds.includes(preset.id);
                const thumb = renderGraphicSvgMarkup(preset.id, preset.kind) ?? '';
                return <div key={preset.id} className={'relative overflow-hidden rounded-lg border ' + (activeCard ? 'border-[#6CA3DD] bg-[#1A2B3E]' : 'border-[#2D3948] bg-[#111720]')}>
                  <button type="button" onClick={() => { setActiveId(preset.id); setSourceOverride(''); }} className="block w-full p-1.5" title={preset.description}>
                    <div className="flex aspect-square items-center justify-center rounded-md border border-[#354456] bg-[linear-gradient(45deg,#26313A_25%,transparent_25%,transparent_75%,#26313A_75%),linear-gradient(45deg,#26313A_25%,#101820_25%,#101820_75%,#26313A_75%)] bg-[length:14px_14px] bg-[position:0_0,7px_7px]">
                      <img src={svgUrl(thumb)} alt={preset.name} loading="lazy" className="h-full w-full object-contain p-1" />
                    </div>
                    <span className="mt-1 block truncate text-[8px] font-medium text-[#D4DFEC]">{preset.name}</span>
                  </button>
                  <label className="absolute right-1 top-1 flex h-5 w-5 cursor-pointer items-center justify-center rounded border border-[#54708E] bg-[#0C131C]/90">
                    <input type="checkbox" checked={checked} onChange={() => toggleSelected(preset.id)} aria-label={'Select ' + preset.name} className="h-3 w-3 accent-[#65A5E8]" />
                  </label>
                </div>;
              })}
            </div>
            {filtered.length > visibleCount && <button type="button" onClick={() => setVisibleCount((count) => Math.min(filtered.length, count + 48))} className="w-full rounded bg-[#202F40] px-2 py-1.5 text-[8px] font-semibold text-[#B8D1E9] hover:bg-[#2B4057]">Load 48 more ({(filtered.length - visibleCount).toLocaleString()} remaining)</button>}
          </div>

          <div className="min-w-0 space-y-2.5 rounded-lg border border-[#2D3D4F] bg-[#0D141D] p-2.5">
            {active ? <>
              <div className="flex items-start justify-between gap-2"><div className="min-w-0"><div className="truncate text-[10px] font-semibold text-[#E0ECF9]">{active.name}</div><p className="mt-0.5 text-[8px] text-[#8094AA]">{active.category}</p></div><span className="shrink-0 rounded bg-[#1D2B3B] px-1.5 py-1 text-[8px] text-[#9EB8D3]">SVG vector</span></div>
              <div className="flex aspect-square max-h-[185px] items-center justify-center rounded-lg border border-[#35465A] bg-[linear-gradient(45deg,#222E3B_25%,transparent_25%,transparent_75%,#222E3B_75%),linear-gradient(45deg,#222E3B_25%,#101820_25%,#101820_75%,#222E3B_75%)] bg-[length:18px_18px] bg-[position:0_0,9px_9px] p-2">
                {preview && <img src={preview} alt="Graphic asset preview" className="h-full w-full object-contain" />}
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {[{ label: 'Accent', value: accent, set: setAccent }, { label: 'Base', value: base, set: setBase }, { label: 'Detail', value: detail, set: setDetail }].map((item) =>
                  <label key={item.label} className="flex min-w-0 items-center gap-1 rounded border border-[#344354] bg-[#131D28] p-1.5">
                    <input type="color" value={item.value} onChange={(event) => { item.set(event.target.value); setSourceOverride(''); }} className="h-5 w-6 shrink-0 cursor-pointer bg-transparent" />
                    <span className="truncate text-[8px] text-[#AFC0D4]">{item.label}</span>
                  </label>
                )}
              </div>
              <div className="grid grid-cols-[1fr_auto] items-center gap-2">
                <label className="block text-[8px] text-[#8DA1B7]">Outline thickness · {stroke}
                  <input type="range" min="3" max="28" value={stroke} onChange={(event) => { setStroke(Number(event.target.value)); setSourceOverride(''); }} className="mt-1 w-full accent-[#6EA6DF]" />
                </label>
                <label className="block text-[8px] text-[#8DA1B7]">Style
                  <select value={style} onChange={(event) => { setStyle(event.target.value as GraphicStyle); setSourceOverride(''); }} className="mt-1 block rounded border border-[#344354] bg-[#111923] px-1.5 py-1.5 text-[8px] text-[#E0E8F2]">
                    <option>Original</option><option>Monochrome</option><option>Neon</option><option>Isometric</option>
                  </select>
                </label>
              </div>

              <details className="rounded border border-[#354457] bg-[#121C27]">
                <summary className="cursor-pointer px-2 py-1.5 text-[9px] font-semibold text-[#B7CBE0]">SVG Source / Path Editor</summary>
                <div className="space-y-1.5 p-2">
                  <p className="text-[8px] leading-3 text-[#8195AA]">Drag anchor nodes and gold Bézier handles. This focused editor edits the first SVG path; use the source editor below for other paths and markup.</p>
                  <GraphicPathEditor svgMarkup={workingSvg} onChange={setSourceOverride} />
                  <textarea value={sourceOverride || generated} onChange={(event) => setSourceOverride(event.target.value)} spellCheck={false} rows={7} className="w-full resize-y rounded border border-[#35475A] bg-[#080E15] p-2 font-mono text-[8px] leading-3 text-[#B8D4ED] outline-none focus:border-[#6298CF]" />
                  {sourceOverride && <button type="button" onClick={() => setSourceOverride('')} className="rounded bg-[#2C3D51] px-2 py-1 text-[8px] text-[#D1E4F8]">Reset vector</button>}
                </div>
              </details>

              <details className="rounded border border-[#354457] bg-[#121C27]">
                <summary className="cursor-pointer px-2 py-1.5 text-[9px] font-semibold text-[#B7CBE0]">3D Mesh Integration · Extrude to Scene</summary>
                <div className="space-y-2 p-2">
                  <p className="text-[8px] leading-3 text-[#8195AA]">Convert the current SVG fill shapes into editable Three.js extruded meshes directly in Kinetix's Orbit 3D preview. Open paths remain flat strokes; complex gradients and filters are not converted to 3D materials.</p>
                  <label className="block text-[8px] text-[#8DA1B7]">Extrusion depth · {meshDepth.toFixed(1)}
                    <input type="range" min="0.5" max="24" step="0.5" value={meshDepth} onChange={(event) => setMeshDepth(Number(event.target.value))} className="mt-1 w-full accent-[#6EA6DF]" />
                  </label>
                  <label className="block text-[8px] text-[#8DA1B7]">Bevel amount · {meshBevel.toFixed(2)}
                    <input type="range" min="0" max="2.5" step="0.05" value={meshBevel} onChange={(event) => setMeshBevel(Number(event.target.value))} className="mt-1 w-full accent-[#6EA6DF]" />
                  </label>
                  <button type="button" disabled={!onCreateSvgMesh || !workingSvg.startsWith('<svg')} onClick={createSvgMesh} className="w-full rounded-md bg-[#59442F] px-2 py-2 text-[9px] font-semibold text-[#FFE7C5] hover:bg-[#72583B] disabled:opacity-40">Build 3D Mesh in Kinetix Preview</button>
                </div>
              </details>

              <details className="rounded border border-[#354457] bg-[#121C27]">
                <summary className="cursor-pointer px-2 py-1.5 text-[9px] font-semibold text-[#B7CBE0]">AI Graphic Generator · Gemini Image</summary>
                <div className="space-y-2 p-2">
                  <p className="text-[8px] leading-3 text-[#8195AA]">Online image generation using your existing Gemini API key from AI settings. Your key is sent per request and is not saved by this panel. Internet access and a billable/eligible API key may be required.</p>
                  <textarea value={aiPrompt} onChange={(event) => setAiPrompt(event.target.value)} rows={3} maxLength={2400} placeholder="Describe the graphic you want…" className="w-full resize-y rounded border border-[#35475A] bg-[#080E15] p-2 text-[9px] leading-4 text-[#C6D8EB] outline-none focus:border-[#6298CF]" />
                  <div className="grid grid-cols-[1fr_auto] items-center gap-2">
                    <label className="block text-[8px] text-[#8DA1B7]">Aspect ratio
                      <select value={aiAspectRatio} onChange={(event) => setAiAspectRatio(event.target.value)} className="mt-1 block w-full rounded border border-[#344354] bg-[#111923] px-1.5 py-1.5 text-[9px] text-[#E0E8F2]">
                        <option value="1:1">Square · 1:1</option><option value="16:9">Landscape · 16:9</option><option value="9:16">Portrait · 9:16</option><option value="4:3">Classic · 4:3</option><option value="3:2">Photo · 3:2</option>
                      </select>
                    </label>
                    <button type="button" disabled={busy || !aiPrompt.trim()} onClick={() => void generateAiGraphic()} className="mt-4 rounded-md bg-[#365B75] px-3 py-2 text-[9px] font-semibold text-[#E6F5FF] hover:bg-[#47789A] disabled:opacity-40">{busy ? 'Generating…' : '✦ Generate'}</button>
                  </div>
                  {aiResult && <div className="space-y-1.5 rounded border border-[#3A5269] bg-[#0B131C] p-2">
                    <img src={aiResult.dataUrl} alt="AI-generated graphic" className="mx-auto max-h-[240px] max-w-full rounded object-contain" />
                    <p className="text-center text-[8px] text-[#8FA6BC]">{aiResult.width} × {aiResult.height} · Gemini Image</p>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button type="button" onClick={addAiGraphicToTimeline} className="rounded bg-[#245548] px-2 py-2 text-[8px] font-semibold text-[#DBFFF2]">Add to Timeline</button>
                      <button type="button" onClick={() => downloadBlob(new Blob([Uint8Array.from(atob(aiResult.dataUrl.split(',')[1] ?? ''), (char) => char.charCodeAt(0))], { type: aiResult.dataUrl.slice(5, aiResult.dataUrl.indexOf(';')) }), 'kinetix-ai-graphic.png')} className="rounded bg-[#2A4056] px-2 py-2 text-[8px] font-semibold text-[#D8E9FA]">Download Image</button>
                    </div>
                  </div>}
                </div>
              </details>

              <div className="grid grid-cols-2 gap-1.5">
                <label className="block text-[8px] text-[#8DA1B7]">PNG size
                  <select value={size} onChange={(event) => setSize(Number(event.target.value) === 4096 ? 4096 : 2048)} className="mt-1 block w-full rounded border border-[#344354] bg-[#111923] px-1.5 py-1.5 text-[9px] text-[#E0E8F2]">
                    <option value={2048}>2048 × 2048</option><option value={4096}>4096 × 4096</option>
                  </select>
                </label>
                <label className="block text-[8px] text-[#8DA1B7]">Export format
                  <select value={format} onChange={(event) => setFormat(event.target.value as ExportFormat)} className="mt-1 block w-full rounded border border-[#344354] bg-[#111923] px-1.5 py-1.5 text-[9px] text-[#E0E8F2]">
                    <option value="svg">SVG Vector</option><option value="png">PNG Transparent</option><option value="webp">WebP</option>
                  </select>
                </label>
              </div>
              <label className="flex items-center gap-2 text-[8px] text-[#9AAEC3]"><input type="checkbox" checked={crop} onChange={(event) => setCrop(event.target.checked)} className="accent-[#6EA6DF]" /> Crop transparent margins on raster export</label>
              <div className="grid grid-cols-2 gap-1.5">
                <button type="button" disabled={busy || !workingSvg.startsWith('<svg')} onClick={() => void exportActive()} className="rounded-md bg-[#294A6B] px-2 py-2 text-[9px] font-semibold text-[#E2F0FF] hover:bg-[#365F89] disabled:opacity-50">{busy ? 'Working…' : 'Export ' + format.toUpperCase()}</button>
                <button type="button" disabled={busy || !workingSvg.startsWith('<svg')} onClick={() => void addActive()} className="rounded-md bg-[#245548] px-2 py-2 text-[9px] font-semibold text-[#DBFFF2] hover:bg-[#2F6B5A] disabled:opacity-50">Add to Timeline</button>
              </div>
            </> : <p className="py-8 text-center text-[10px] text-[#7F91A5]">No asset selected.</p>}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 rounded-lg border border-[#2C3B4C] bg-[#0E151E] p-2.5 sm:grid-cols-[1fr_auto] sm:items-end">
          <div>
            <div className="text-[9px] font-semibold uppercase tracking-wide text-[#A8BDD3]">Custom Collections</div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <input value={collectionName} onChange={(event) => setCollectionName(event.target.value)} placeholder="New collection name" className="min-w-[130px] flex-1 rounded border border-[#344354] bg-[#0A1118] px-2 py-1.5 text-[9px] text-[#E6EDF6]" />
              <button type="button" onClick={createCollection} disabled={!collectionName.trim()} className="rounded bg-[#2A4563] px-2.5 py-1.5 text-[8px] font-semibold text-[#D9EAFE] disabled:opacity-40">Create & Save</button>
              <select value={collectionId} onChange={(event) => setCollectionId(event.target.value)} className="min-w-[120px] rounded border border-[#344354] bg-[#0A1118] px-2 py-1.5 text-[9px] text-[#D9E4EF]">
                <option value="">Choose collection</option>{collections.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
              <button type="button" disabled={!collectionId} onClick={addToCollection} className="rounded bg-[#274B43] px-2.5 py-1.5 text-[8px] font-semibold text-[#D5F5EA] disabled:opacity-40">Add selected</button>
              <button type="button" disabled={!collectionId || !selectedIds.length} onClick={removeFromCollection} className="rounded bg-[#4A3533] px-2 py-1.5 text-[8px] font-semibold text-[#F4D5D0] disabled:opacity-40">Remove selected</button>
              <button type="button" disabled={!collectionId} onClick={deleteCollection} className="rounded bg-[#3B2B2B] px-2 py-1.5 text-[8px] font-semibold text-[#E8C5C5] disabled:opacity-40">Delete collection</button>
            </div>
            {currentCollection && <p className="mt-1 text-[8px] text-[#7F95AA]">{currentCollectionPresets.length} saved assets in “{currentCollection.name}”.</p>}
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" disabled={busy || selectedIds.length === 0} onClick={() => void batchExport(selectedIds)} className="rounded bg-[#31536F] px-2.5 py-2 text-[8px] font-semibold text-white disabled:opacity-40">Batch ZIP ({selectedIds.length})</button>
            <button type="button" disabled={busy || selectedIds.length === 0} onClick={() => void addSelectedToTimeline()} className="rounded bg-[#245548] px-2.5 py-2 text-[8px] font-semibold text-[#DBFFF2] disabled:opacity-40">Add selected to Timeline</button>
            <button type="button" disabled={busy || !currentCollection || !currentCollectionPresets.length} onClick={() => void batchExport(currentCollection?.presetIds ?? [], true)} className="rounded bg-[#3A4355] px-2.5 py-2 text-[8px] font-semibold text-[#E1E8F2] disabled:opacity-40">Export Collection</button>
            <button type="button" onClick={() => fileRef.current?.click()} className="rounded border border-[#45617E] bg-[#1A2A3B] px-2.5 py-2 text-[8px] font-semibold text-[#D6E9FC]">Import SVG / PNG / WebP</button>
            <input ref={fileRef} type="file" accept=".svg,image/svg+xml,image/png,image/webp" multiple className="hidden" onChange={(event) => void importFiles(event.target.files)} />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#273545] pt-2">
          <p className="text-[8px] leading-3 text-[#778DA4]">SVG scales without pixelation. 4K PNG is raster; choose SVG for unlimited scaling. Batch raster limit: 12 files at 2K or 6 files at 4K.</p>
          {status && <p role="status" className="text-[8px] font-medium text-[#9FD7C5]">{status}</p>}
        </div>
      </div>
    </section>
  );
};
