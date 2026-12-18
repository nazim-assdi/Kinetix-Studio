import React, { useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import { Check, Clock, Download, Layers, Package, Play, Search, Settings2, Sparkles, Star, Trash2, Upload, X, Zap } from 'lucide-react';
import type { MotionPresetItem, TimelineClip } from '../types/editor';
import { MEGA_CATALOG } from '../data/megaCatalog';
import { createKinetixPresetPack, parseKinetixPresetPack, readInstalledKinetixPresetPacks, type InstalledKinetixPresetPack } from '../engine/presetPacks';

type NMotionTab = 'Animation' | 'Transition' | 'Effects' | 'Titles' | '3D' | 'Favorites' | 'Installed' | 'All';
type Easing = Exclude<NonNullable<MotionPresetItem['motionVariant']>['easing'], undefined>;
type Direction = Exclude<NonNullable<MotionPresetItem['motionVariant']>['direction'], undefined>;

interface NMotionPanelProps {
  selectedClip: TimelineClip | null;
  selectedClipIds: string[];
  applicableLayerCount: number;
  onApplyPreset: (item: MotionPresetItem) => void;
  onPreviewPreset: (item: MotionPresetItem | null) => void;
  onClose: () => void;
}

const FAVORITES_KEY = 'kinetix_library_favorites_v1';
const PACKS_KEY = 'kinetix_custom_preset_packs_v1';
const RECENTS_KEY = 'n_motion_recent_v1';
const MOTION_CATEGORIES = new Set(['Animation', 'Transition', 'Effects', 'Color LUT', 'Titles', 'Graphics', '3D Rig', 'Callouts', 'Captions', 'Shapes', 'Backgrounds', 'Particles', 'Visualizers', 'Icons', 'Frames', 'Dividers', 'Infographics', 'Social Kits', 'UI Elements', 'Decorative', 'Textures', 'Icon Sets', 'PNG Assets']);
const NAV: Array<{ id: NMotionTab; label: string }> = [
  { id: 'Animation', label: 'Animations' }, { id: 'Transition', label: 'Transitions' },
  { id: 'Effects', label: 'Effects' }, { id: 'Titles', label: 'Titles & Text' },
  { id: '3D', label: '3D & Camera' }, { id: 'Favorites', label: 'Favorites' },
  { id: 'Installed', label: 'My Packs' }, { id: 'All', label: 'All Presets' },
];

function readStringArray(key: string): string[] {
  try {
    const value = JSON.parse(window.localStorage.getItem(key) || '[]');
    return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string').slice(0, 2000) : [];
  } catch { return []; }
}

function configurePreset(
  item: MotionPresetItem,
  settings: { direction: Direction; easing: Easing; duration: number; intensity: number },
  overrideVariant: boolean,
): MotionPresetItem {
  if (item.category !== 'Animation' && item.category !== 'Transition') return item;
  return {
    ...item,
    motionVariant: {
      ...(item.motionVariant ?? {}),
      ...(overrideVariant ? settings : {}),
    },
  };
}

function tabMatches(item: MotionPresetItem, tab: NMotionTab): boolean {
  if (tab === 'All') return MOTION_CATEGORIES.has(item.category);
  if (tab === 'Animation') return item.category === 'Animation';
  if (tab === 'Transition') return item.category === 'Transition';
  if (tab === 'Effects') return item.category === 'Effects';
  if (tab === 'Titles') return ['Titles', 'Graphics', 'Callouts', 'Captions', 'Infographics', 'Social Kits', 'UI Elements', 'Decorative'].includes(item.category);
  if (tab === '3D') return item.category === '3D Rig' || /\b3d\b|camera|parallax|orbit/i.test(item.name);
  return true;
}

export const NMotionPanel: React.FC<NMotionPanelProps> = ({ selectedClip, selectedClipIds, applicableLayerCount, onApplyPreset, onPreviewPreset, onClose }) => {
  const [activeTab, setActiveTab] = useState<NMotionTab>('Animation');
  const [query, setQuery] = useState('');
  const [sortMode, setSortMode] = useState<'featured' | 'name' | 'recent'>('featured');
  const [favorites, setFavorites] = useState<string[]>(() => readStringArray(FAVORITES_KEY));
  const [recentIds, setRecentIds] = useState<string[]>(() => readStringArray(RECENTS_KEY));
  const [customPacks, setCustomPacks] = useState<InstalledKinetixPresetPack[]>(() => {
    try { return readInstalledKinetixPresetPacks(window.localStorage.getItem(PACKS_KEY)); } catch { return []; }
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [packManagerOpen, setPackManagerOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [direction, setDirection] = useState<Direction>('left');
  const [easing, setEasing] = useState<Easing>('ease-out');
  const [duration, setDuration] = useState(0.8);
  const [intensity, setIntensity] = useState(1);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [visibleCount, setVisibleCount] = useState(72);
  const packInputRef = useRef<HTMLInputElement>(null);

  const installedItems = useMemo(() => customPacks.filter((pack) => pack.enabled).flatMap((pack) => pack.presets), [customPacks]);
  const installedIds = useMemo(() => new Set(installedItems.map((item) => item.id)), [installedItems]);
  const allPresets = useMemo(() => {
    const seen = new Set<string>();
    return [...installedItems, ...MEGA_CATALOG.filter((item) => MOTION_CATEGORIES.has(item.category))].filter((item) => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
  }, [installedItems]);

  const filteredPresets = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const items = allPresets.filter((item) => {
      if (activeTab === 'Favorites' && !favorites.includes(item.id)) return false;
      if (activeTab === 'Installed' && !installedIds.has(item.id)) return false;
      if (activeTab !== 'Favorites' && activeTab !== 'Installed' && !tabMatches(item, activeTab)) return false;
      return !needle || [item.name, item.description, item.category, item.vendor].join(' ').toLowerCase().includes(needle);
    });
    if (sortMode === 'name') items.sort((a, b) => a.name.localeCompare(b.name));
    if (sortMode === 'recent') {
      const rank = new Map<string, number>(recentIds.map((id, index) => [id, index] as const));
      items.sort((a, b) => (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER) || a.name.localeCompare(b.name));
    }
    return items;
  }, [allPresets, activeTab, query, favorites, installedIds, sortMode, recentIds]);

  const selectedPreset = filteredPresets.find((item) => item.id === selectedId) ?? allPresets.find((item) => item.id === selectedId) ?? null;
  const targetCount = selectedClipIds.length || (selectedClip ? 1 : 0);
  const settings = { direction, easing, duration, intensity };
  const isStandalonePreset = (item: MotionPresetItem) => Boolean(
    item.assetTemplate || item.assetTemplates?.length || item.iconPresetId || item.pngAssetPresetId || item.texturePresetId || item.category === '3D Rig' || ['camera_3d_push', 'three_point_light', 'lower_third_pack', 'hud_callout_pack', 'cyber_neon_title'].includes(item.id)
  );
  const canApplyPreset = (item: MotionPresetItem) => Boolean(isStandalonePreset(item) || applicableLayerCount > 0);
  const canPreviewPreset = (item: MotionPresetItem) => Boolean(
    isStandalonePreset(item) ||
    item.category === 'Animation' ||
    (item.category === 'Effects' && Boolean(item.effectType)) ||
    (item.category === 'Color LUT' && Boolean(item.lutName)) ||
    (applicableLayerCount > 0 && (item.category === 'Transition' || item.effectType || item.lutName))
  );
  const configured = (item: MotionPresetItem) => configurePreset(item, settings, settingsDirty);

  const rememberUse = (id: string) => {
    setRecentIds((previous) => {
      const next = [id, ...previous.filter((value) => value !== id)].slice(0, 80);
      try { window.localStorage.setItem(RECENTS_KEY, JSON.stringify(next)); } catch { /* optional local history */ }
      return next;
    });
  };

  const toggleFavorite = (id: string) => {
    setFavorites((previous) => {
      const next = previous.includes(id) ? previous.filter((value) => value !== id) : [id, ...previous].slice(0, 2000);
      try { window.localStorage.setItem(FAVORITES_KEY, JSON.stringify(next)); } catch { /* session favorite remains active */ }
      return next;
    });
  };

  const applyPreset = (item: MotionPresetItem) => {
    if (!canApplyPreset(item)) { setNotice('Select an unlocked timeline layer first. Titles, graphics and 3D rigs can be added at the playhead without a selection.'); return; }
    rememberUse(item.id);
    onPreviewPreset(null);
    onApplyPreset(configured(item));
    setNotice('Applied ' + item.name + ' to ' + targetCount + (targetCount === 1 ? ' layer.' : ' layers.'));
  };

  const previewPreset = (item: MotionPresetItem) => {
    setSelectedId(item.id);
    rememberUse(item.id);
    const previewSettings = settingsDirty ? settings : {
      direction: item.motionVariant?.direction ?? 'left',
      easing: item.motionVariant?.easing ?? 'ease-out',
      duration: item.motionVariant?.duration ?? 0.8,
      intensity: item.motionVariant?.intensity ?? 1,
    };
    if (!settingsDirty) {
      setDirection(previewSettings.direction);
      setEasing(previewSettings.easing);
      setDuration(previewSettings.duration);
      setIntensity(previewSettings.intensity);
    }
    onPreviewPreset(configurePreset(item, previewSettings, settingsDirty));
    setNotice('Previewing ' + item.name + ' in the Program Monitor.');
  };

  const startDrag = (event: React.DragEvent<HTMLButtonElement>, item: MotionPresetItem) => {
    const payload = configured(item);
    rememberUse(item.id);
    event.dataTransfer.setData('application/x-kinetix-preset', JSON.stringify(payload));
    if (payload.category === 'Transition') event.dataTransfer.setData('application/x-kinetix-transition', 'true');
    event.dataTransfer.effectAllowed = 'copy';
  };

  const persistPacks = (next: InstalledKinetixPresetPack[]) => {
    setCustomPacks(next);
    try { window.localStorage.setItem(PACKS_KEY, JSON.stringify(next)); }
    catch { setNotice('Pack storage is full. Export or remove an installed pack to free space.'); }
  };

  const importPacks = async (files?: FileList | File[]) => {
    const selectedFiles = Array.from(files ?? []);
    if (!selectedFiles.length) return;
    try {
      if (selectedFiles.length > 20 || selectedFiles.reduce((sum, file) => sum + file.size, 0) > 24 * 1024 * 1024) {
        throw new Error('Select up to 20 preset packs with a combined size under 24 MB.');
      }
      const imported: InstalledKinetixPresetPack[] = [];
      const failures: string[] = [];
      for (const file of selectedFiles) {
        try {
          if (file.size > 8 * 1024 * 1024) throw new Error('File exceeds 8 MB.');
          let manifestText = '';
          if (/\.(kxtpack|zip)$/i.test(file.name)) {
            const archive = await JSZip.loadAsync(file);
            const manifestFile = archive.file('manifest.json') ?? archive.file('preset-pack.json');
            if (!manifestFile) throw new Error('Missing manifest.json.');
            const uncompressedSize = (manifestFile as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0;
            if (uncompressedSize > 8 * 1024 * 1024) throw new Error('Manifest is too large.');
            manifestText = await manifestFile.async('string');
          } else manifestText = await file.text();
          const parsed = parseKinetixPresetPack(manifestText);
          imported.push({ ...parsed.pack, presets: parsed.presets, enabled: true });
        } catch (error) {
          failures.push(file.name + ': ' + (error instanceof Error ? error.message : 'invalid pack'));
        }
      }
      if (imported.length) {
        const next = [...imported.reverse(), ...customPacks.filter((pack) => !imported.some((item) => item.id === pack.id))].slice(0, 100);
        persistPacks(next);
        setActiveTab('Installed');
        setNotice('Installed ' + imported.length + ' pack(s), ' + imported.reduce((sum, pack) => sum + pack.presets.length, 0) + ' presets.' + (failures.length ? ' Skipped ' + failures.length + ' file(s).' : ''));
      } else setNotice('No packs installed. ' + failures.join(' · '));
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not import preset pack.');
    } finally { if (packInputRef.current) packInputRef.current.value = ''; }
  };

  const exportPack = async () => {
    if (filteredPresets.length > 500) {
      setNotice('A .kxtpack supports up to 500 presets. Narrow your search or category before exporting.');
      return;
    }
    const name = window.prompt('Name this N Motion preset pack', 'My N Motion Pack');
    if (!name?.trim()) return;
    try {
      const pack = createKinetixPresetPack(name.trim(), filteredPresets, 'N Motion preset collection.', 'NTech');
      const archive = new JSZip();
      archive.file('manifest.json', JSON.stringify(pack, null, 2));
      archive.file('README.txt', 'N Motion preset pack for Kinetix Studio.\nOnly Kinetix-native JSON preset data is included; no executable scripts or proprietary third-party assets.');
      const blob = await archive.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = pack.pack.id + '.kxtpack';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      setNotice('Exported ' + pack.presets.length + ' presets to ' + pack.pack.name + '.kxtpack.');
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Could not export this preset collection.'); }
  };

  const saveConfiguredPreset = (item: MotionPresetItem) => {
    const name = window.prompt('Name this custom motion preset', item.name + ' Custom');
    if (!name?.trim()) return;
    const packId = 'my-n-motion-presets';
    const current = customPacks.find((pack) => pack.id === packId);
    const custom: MotionPresetItem = { ...configured(item), id: 'custom_' + packId + '_' + Date.now().toString(36), name: name.trim().slice(0, 100) };
    const nextPack: InstalledKinetixPresetPack = {
      id: packId, name: 'My N Motion Presets', description: 'Custom presets saved from N Motion.', author: 'NTech', enabled: true,
      presets: [...(current?.presets ?? []), custom].slice(-500),
    };
    persistPacks(current ? customPacks.map((pack) => pack.id === packId ? nextPack : pack) : [nextPack, ...customPacks].slice(0, 100));
    setActiveTab('Installed');
    setSelectedId(custom.id);
    setNotice('Saved ' + custom.name + ' to My N Motion Presets.');
  };

  const selectPreset = (item: MotionPresetItem) => {
    setSelectedId(item.id);
    setDirection(item.motionVariant?.direction ?? 'left');
    setEasing(item.motionVariant?.easing ?? 'ease-out');
    setDuration(item.motionVariant?.duration ?? 0.8);
    setIntensity(item.motionVariant?.intensity ?? 1);
    setSettingsDirty(false);
    setNotice('');
  };

  const removePack = (id: string) => persistPacks(customPacks.filter((pack) => pack.id !== id));

  return (
    <div className="fixed inset-0 z-[240] flex items-center justify-center bg-black/65 p-3 sm:p-5" role="dialog" aria-modal="true" aria-label="N Motion extension">
      <style>{'@keyframes nmotion-float{0%{transform:translate3d(-12px,8px,0) rotate(-8deg) scale(.82);opacity:.42}100%{transform:translate3d(12px,-7px,0) rotate(8deg) scale(1.06);opacity:1}}@keyframes nmotion-orbit{0%{transform:rotate(0deg) translateX(13px) rotate(0deg)}100%{transform:rotate(360deg) translateX(13px) rotate(-360deg)}}@keyframes nmotion-pulse{0%,100%{transform:scale(.72);opacity:.5}50%{transform:scale(1.12);opacity:1}}.nmotion-stage{background:radial-gradient(circle at 50% 40%,rgba(74,120,190,.2),transparent 62%),#101722}.nmotion-art{animation:nmotion-float 2.1s ease-in-out infinite alternate}.nmotion-orbit{animation:nmotion-orbit 3.4s linear infinite}.nmotion-pulse{animation:nmotion-pulse 1.45s ease-in-out infinite}@media(prefers-reduced-motion:reduce){.nmotion-art,.nmotion-orbit,.nmotion-pulse{animation:none!important}}'}</style>
      <div className="flex h-full max-h-[920px] w-full max-w-[1500px] flex-col overflow-hidden rounded-2xl border border-[#334155] bg-[#131922] shadow-[0_28px_100px_rgba(0,0,0,.65)]">
        <header className="flex shrink-0 items-center gap-3 border-b border-[#293647] bg-[#192230] px-4 py-3 sm:px-5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#4A6FA5] bg-gradient-to-br from-[#315B96] to-[#1B3153] text-white shadow-lg"><Sparkles className="h-5 w-5" /></div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2"><h2 className="text-sm font-bold tracking-[.16em] text-white">N MOTION</h2><span className="rounded-full border border-[#345C81] bg-[#1D344D] px-2 py-0.5 text-[8px] font-semibold tracking-wider text-[#A9D4FF]">KINETIX EXTENSION</span></div>
            <p className="mt-0.5 text-[10px] text-[#94A6BC]">Motion graphics, transitions, titles and effects library</p>
          </div>
          <div className="hidden items-center gap-2 rounded-lg border border-[#304259] bg-[#111A26] px-3 py-2 text-[10px] text-[#B7C7DA] sm:flex"><Layers className="h-3.5 w-3.5 text-[#83B7F8]" />{targetCount ? targetCount + ' layer' + (targetCount === 1 ? '' : 's') + ' selected' : 'No layer selected'}</div>
          <button type="button" onClick={() => { onPreviewPreset(null); onClose(); }} aria-label="Close N Motion" className="rounded-lg border border-[#35475D] p-2 text-[#AFC0D4] hover:bg-[#29384A] hover:text-white"><X className="h-4 w-4" /></button>
        </header>

        <div className="flex min-h-0 flex-1">
          <aside className="hidden w-[190px] shrink-0 flex-col border-r border-[#283648] bg-[#151E2A] p-3 md:flex">
            <div className="mb-2 px-2 text-[9px] font-bold tracking-[.16em] text-[#71859E]">LIBRARY</div>
            <nav className="space-y-1">
              {NAV.map((tab) => {
                const count = tab.id === 'Favorites' ? favorites.length : tab.id === 'Installed' ? installedItems.length : allPresets.filter((item) => tabMatches(item, tab.id)).length;
                return <button key={tab.id} type="button" onClick={() => { setActiveTab(tab.id); setVisibleCount(72); setSelectedId(null); onPreviewPreset(null); }}
                  className={'flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-[11px] transition-colors ' + (activeTab === tab.id ? 'border border-[#3B5C82] bg-[#213852] text-white shadow-inner' : 'text-[#A7B5C7] hover:bg-[#202D3E] hover:text-white')}>
                  <span>{tab.label}</span><span className={'text-[9px] tabular-nums ' + (activeTab === tab.id ? 'text-[#A8D1FF]' : 'text-[#71849B]')}>{count.toLocaleString()}</span>
                </button>;
              })}
            </nav>
            <div className="mt-auto rounded-xl border border-[#30435A] bg-[#111A26] p-3"><div className="flex items-center gap-2 text-[10px] font-semibold text-[#D4E2F3]"><Zap className="h-3.5 w-3.5 text-[#83B7F8]" />Quick workflow</div><p className="mt-1.5 text-[9px] leading-4 text-[#8FA2B9]">Select a layer, preview a preset, then Apply or drag it directly onto a timeline clip.</p></div>
          </aside>

          <main className="flex min-w-0 flex-1 flex-col">
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[#283648] bg-[#17212E] px-3 py-3 sm:px-4">
              <div className="relative min-w-[180px] flex-1"><Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#748AA4]" /><input value={query} onChange={(event) => { setQuery(event.target.value); setVisibleCount(72); }} placeholder="Search motion, transition, effect…" aria-label="Search N Motion presets" className="h-9 w-full rounded-lg border border-[#35485F] bg-[#101821] pl-9 pr-3 text-[11px] text-[#E7EFF8] placeholder:text-[#72839A] focus:border-[#5A91CC] focus:outline-none" /></div>
              <select value={sortMode} onChange={(event) => setSortMode(event.target.value as typeof sortMode)} aria-label="Sort presets" className="h-9 rounded-lg border border-[#35485F] bg-[#101821] px-2.5 text-[10px] text-[#C7D4E4]"><option value="featured">Featured</option><option value="recent">Recently used</option><option value="name">Name A–Z</option></select>
              <button type="button" onClick={() => setSettingsOpen((open) => !open)} aria-expanded={settingsOpen} className={'flex h-9 items-center gap-2 rounded-lg border px-3 text-[10px] font-semibold ' + (settingsOpen ? 'border-[#5B86B8] bg-[#294463] text-white' : 'border-[#35485F] bg-[#101821] text-[#C7D4E4] hover:bg-[#202F41]')}><Settings2 className="h-3.5 w-3.5" /> Motion Settings</button>
              <button type="button" onClick={() => void exportPack()} disabled={!filteredPresets.length} className="flex h-9 items-center gap-2 rounded-lg border border-[#3D665E] bg-[#1D3C38] px-3 text-[10px] font-semibold text-[#BDE9DC] hover:bg-[#285047] disabled:opacity-40"><Download className="h-3.5 w-3.5" /> Export</button>
              <button type="button" onClick={() => setPackManagerOpen((open) => !open)} aria-expanded={packManagerOpen} className="flex h-9 items-center gap-2 rounded-lg border border-[#35485F] bg-[#101821] px-3 text-[10px] font-semibold text-[#C7D4E4] hover:bg-[#202F41]"><Package className="h-3.5 w-3.5" /> Packs</button>
            </div>

            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#253448] px-4 py-2 md:hidden">
              <select value={activeTab} onChange={(event) => { setActiveTab(event.target.value as NMotionTab); setVisibleCount(72); }} className="h-8 flex-1 rounded-lg border border-[#35485F] bg-[#101821] px-2 text-[10px] text-white">{NAV.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select>
              <span className="text-[9px] text-[#8194AB]">{filteredPresets.length.toLocaleString()} presets</span>
            </div>

            {settingsOpen && <section className="grid shrink-0 grid-cols-2 gap-3 border-b border-[#30445B] bg-[#192738] px-4 py-3 lg:grid-cols-4">
              <label className="text-[9px] font-semibold text-[#AFC2D8]">Direction<select value={direction} onChange={(event) => { setDirection(event.target.value as Direction); setSettingsDirty(true); }} className="mt-1.5 h-8 w-full rounded-md border border-[#3A526C] bg-[#101A26] px-2 text-[10px] text-white"><option value="left">From Left</option><option value="right">From Right</option><option value="up">From Top</option><option value="down">From Bottom</option><option value="top-left">Top Left</option><option value="top-right">Top Right</option><option value="bottom-left">Bottom Left</option><option value="bottom-right">Bottom Right</option><option value="center">Center</option></select></label>
              <label className="text-[9px] font-semibold text-[#AFC2D8]">Easing<select value={easing} onChange={(event) => { setEasing(event.target.value as Easing); setSettingsDirty(true); }} className="mt-1.5 h-8 w-full rounded-md border border-[#3A526C] bg-[#101A26] px-2 text-[10px] text-white"><option value="linear">Linear</option><option value="ease-in">Ease In</option><option value="ease-out">Ease Out</option><option value="ease-in-out">Ease In Out</option><option value="bezier">Bezier</option><option value="elastic">Elastic</option><option value="overshoot">Overshoot</option></select></label>
              <label className="text-[9px] font-semibold text-[#AFC2D8]">Duration <span className="float-right font-mono text-[#D6E7FC]">{duration.toFixed(2)}s</span><input type="range" min="0.1" max="3.5" step="0.05" value={duration} onChange={(event) => { setDuration(Number(event.target.value)); setSettingsDirty(true); }} className="mt-3 w-full accent-[#65A7F5]" /></label>
              <label className="text-[9px] font-semibold text-[#AFC2D8]">Intensity <span className="float-right font-mono text-[#D6E7FC]">{intensity.toFixed(2)}×</span><input type="range" min="0.1" max="3" step="0.05" value={intensity} onChange={(event) => { setIntensity(Number(event.target.value)); setSettingsDirty(true); }} className="mt-3 w-full accent-[#65A7F5]" /></label>
            </section>}

            {packManagerOpen && <section className="shrink-0 border-b border-[#30445B] bg-[#131F2D] px-4 py-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><div className="text-[10px] font-semibold text-[#D6E4F4]">Preset Pack Manager <span className="ml-1 text-[#8097B2]">{customPacks.length} installed</span></div><label className="flex h-8 cursor-pointer items-center gap-2 rounded-lg border border-[#3C6088] bg-[#203A57] px-3 text-[10px] font-semibold text-[#D2E7FF] hover:bg-[#2B4D70]"><Upload className="h-3.5 w-3.5" /> Import .kxtpack<input ref={packInputRef} type="file" accept=".kxtpack,.zip,.json,application/json,application/zip" multiple className="hidden" onChange={(event) => void importPacks(event.target.files ?? undefined)} /></label></div>
              {customPacks.length ? <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{customPacks.map((pack) => <div key={pack.id} className="flex items-center gap-2 rounded-lg border border-[#2C4159] bg-[#101A26] p-2"><input type="checkbox" checked={pack.enabled} aria-label={'Enable ' + pack.name} onChange={(event) => persistPacks(customPacks.map((entry) => entry.id === pack.id ? { ...entry, enabled: event.target.checked } : entry))} className="h-3.5 w-3.5 accent-[#69A9F5]" /><span className="min-w-0 flex-1"><span className="block truncate text-[10px] font-semibold text-[#D8E5F4]">{pack.name}</span><span className="block text-[8px] text-[#879DB6]">{pack.presets.length} presets · {pack.author}</span></span><button type="button" onClick={() => removePack(pack.id)} aria-label={'Remove ' + pack.name} className="rounded p-1.5 text-[#8295AC] hover:bg-[#3A252B] hover:text-[#FCA5A5]"><Trash2 className="h-3.5 w-3.5" /></button></div>)}</div> : <p className="rounded-lg border border-dashed border-[#30465E] px-3 py-3 text-center text-[9px] text-[#8298B2]">Import a Kinetix .kxtpack to add your own animations, transitions and effects.</p>}
            </section>}

            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <div className="flex shrink-0 items-center justify-between gap-2 px-4 pb-2 pt-3"><div><div className="text-[11px] font-semibold text-[#E4EDF8]">{NAV.find((item) => item.id === activeTab)?.label ?? 'Motion Library'}</div><div className="mt-0.5 text-[9px] text-[#8194AB]">{filteredPresets.length.toLocaleString()} presets · Drag to timeline or select to customize</div></div><div className="hidden items-center gap-1.5 text-[9px] text-[#748CA7] sm:flex"><Clock className="h-3 w-3" /> Recent use is saved locally</div></div>
              <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
                {filteredPresets.length ? <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
                  {filteredPresets.slice(0, visibleCount).map((item) => <article key={item.id} className={'nmotion-card group overflow-hidden rounded-xl border transition-all ' + (selectedId === item.id ? 'border-[#6999CF] bg-[#1D2B3C] ring-1 ring-[#4775A8]' : 'border-[#2B3C50] bg-[#182331] hover:border-[#49698E] hover:bg-[#1B2A3B]')}>
                    <button type="button" draggable onDragStart={(event) => startDrag(event, item)} onClick={() => selectPreset(item)} aria-pressed={selectedId === item.id} className="block w-full cursor-grab text-left active:cursor-grabbing">
                      <div className="nmotion-stage relative flex h-[82px] items-center justify-center overflow-hidden border-b border-[#2B3D52]"><div className="absolute h-16 w-16 rounded-full blur-2xl opacity-25" style={{ backgroundColor: item.accentColor }} /><div className="nmotion-art relative flex h-10 w-10 items-center justify-center rounded-lg border-2 bg-[#1B2D42] shadow-[0_8px_25px_rgba(0,0,0,.35)]" style={{ borderColor: item.accentColor, boxShadow: '0 0 22px ' + item.accentColor + '35' }}><div className="nmotion-pulse h-4 w-4 rounded-md" style={{ backgroundColor: item.accentColor }} /></div><div className="nmotion-orbit absolute h-2 w-2 rounded-full" style={{ backgroundColor: item.accentColor, boxShadow: '0 0 12px ' + item.accentColor }} /><span className="absolute bottom-2 right-2 rounded bg-black/35 px-1.5 py-0.5 text-[7px] font-semibold tracking-wider text-[#C7D7EA]">{item.category.toUpperCase()}</span></div>
                      <div className="px-2.5 pb-1 pt-2"><div className="flex min-h-[30px] items-start gap-1.5"><span className="line-clamp-2 flex-1 text-[10px] font-semibold leading-4 text-[#E2EBF6]">{item.name}</span>{installedIds.has(item.id) && <span className="mt-0.5 rounded bg-[#243D36] px-1 py-0.5 text-[7px] text-[#9DE0C8]">PACK</span>}</div><p className="mt-1 line-clamp-2 min-h-[26px] text-[8px] leading-3.5 text-[#899DB4]">{item.description}</p></div>
                    </button>
                    <div className="flex items-center gap-1 border-t border-[#293B50] px-2 py-1.5">
                      <button type="button" onClick={() => toggleFavorite(item.id)} aria-label={favorites.includes(item.id) ? 'Remove favorite' : 'Add favorite'} aria-pressed={favorites.includes(item.id)} className={'rounded-md p-1.5 ' + (favorites.includes(item.id) ? 'text-[#F6C86C]' : 'text-[#7489A2] hover:bg-[#2A3D53] hover:text-white')}><Star className={'h-3 w-3 ' + (favorites.includes(item.id) ? 'fill-current' : '')} /></button>
                      <button type="button" disabled={!canPreviewPreset(item)} onClick={() => previewPreset(item)} title={canPreviewPreset(item) ? 'Preview in Program Monitor' : 'Select an editable layer to preview'} className="rounded-md p-1.5 text-[#8CB9E8] hover:bg-[#243C58] hover:text-white disabled:cursor-not-allowed disabled:opacity-30"><Play className="h-3 w-3" /></button>
                      <button type="button" onClick={() => saveConfiguredPreset(item)} title="Save custom preset" className="rounded-md p-1.5 text-[#91A6BE] hover:bg-[#2A3D53] hover:text-white"><Download className="h-3 w-3" /></button>
                      <button type="button" disabled={!canApplyPreset(item)} onClick={() => applyPreset(item)} title={canApplyPreset(item) ? 'Apply to selected layer or add at playhead' : 'Select an unlocked layer first'} className="ml-auto flex items-center gap-1 rounded-md border border-[#426B91] bg-[#26496B] px-2 py-1 text-[8px] font-bold text-[#DDEEFF] hover:bg-[#315D87] disabled:cursor-not-allowed disabled:opacity-35"><Check className="h-3 w-3" /> Apply</button>
                    </div>
                  </article>)}
                </div> : <div className="flex min-h-[260px] flex-col items-center justify-center rounded-xl border border-dashed border-[#344A62] bg-[#151F2B] px-6 text-center"><Sparkles className="h-7 w-7 text-[#658DBA]" /><p className="mt-3 text-[11px] font-semibold text-[#D7E4F3]">No presets found</p><p className="mt-1 max-w-xs text-[9px] leading-4 text-[#859AB2]">{activeTab === 'Favorites' ? 'Star presets to build your favorites collection.' : activeTab === 'Installed' ? 'Import a .kxtpack or save a custom preset to start your collection.' : 'Try a different search term or category.'}</p></div>}
                {filteredPresets.length > visibleCount && <div className="flex justify-center py-4"><button type="button" onClick={() => setVisibleCount((count) => count + 72)} className="rounded-lg border border-[#3B526D] bg-[#1D2B3B] px-4 py-2 text-[9px] font-semibold text-[#C7D9ED] hover:bg-[#293C52]">Load more presets ({(filteredPresets.length - visibleCount).toLocaleString()} remaining)</button></div>}
              </div>
            </div>

            <footer className="flex shrink-0 flex-wrap items-center gap-2 border-t border-[#2B3D51] bg-[#172230] px-4 py-2.5"><div className="min-w-0 flex-1 text-[9px] text-[#8398B1]">{notice || (selectedPreset ? selectedPreset.name + ' selected · ' + selectedPreset.description : 'Choose a preset to preview, customize or apply.')}</div>{selectedPreset && <button type="button" disabled={!canPreviewPreset(selectedPreset)} onClick={() => previewPreset(selectedPreset)} className="rounded-lg border border-[#3A6289] bg-[#1D344C] px-3 py-2 text-[9px] font-semibold text-[#CDE4FF] hover:bg-[#284969] disabled:cursor-not-allowed disabled:opacity-35">Preview</button>}{selectedPreset && <button type="button" disabled={!canApplyPreset(selectedPreset)} onClick={() => applyPreset(selectedPreset)} className="flex items-center gap-1.5 rounded-lg bg-[#3978B8] px-4 py-2 text-[9px] font-bold text-white hover:bg-[#468BCF] disabled:opacity-35"><Check className="h-3.5 w-3.5" />Apply to Timeline</button>}</footer>
          </main>
        </div>
      </div>
    </div>
  );
};
