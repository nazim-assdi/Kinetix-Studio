import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FolderOpen,
  Eraser,
  HardDrive,
  Sparkles,
  Plus,
  Upload,
  Search,
  Film,
  Image as ImageIcon,
  Music,
  Type,
  Square,
  Layers,
  Video,
  Sun,
  Crosshair,
  Box,
  PenTool,
  Package,
  Wand2,
  Loader2,
  AlertCircle,
  Palette,
  Volume2,
  GripVertical,
  GitMerge,
  Captions,
  Sliders,
  Sparkle,
  BarChart2,
  ArrowLeftRight,
  ChevronDown,
  Star,
  Trash2,
  Check,
  X,
  Globe2,
} from 'lucide-react';
import {
  ColorWheelGrade,
  ColorNodeGraph,
  CameraTrackSolution,
  EffectItem,
  EffectType,
  FusionGraph,
  LeftDockTab,
  MotionPresetItem,
  MotionTrackData,
  PresetCategory,
  PresetPackVendor,
  ProjectAsset,
  TimelineClip,
  TimelineTrack,
  TextLayerProps,
} from '../types/editor';
import { EFFECT_CATEGORY_ORDER, EFFECT_LIBRARY } from '../engine/timelineOps';
import { isSupported3DModelExtension } from '../engine/scene3dViewportProfile';
import { MEGA_CATALOG } from '../data/megaCatalog';
import { DaVinciColorPanel } from './DaVinciColorPanel';
import { MotionTrackerPanel } from './MotionTrackerPanel';
import { FairlightMixerPanel } from './FairlightMixerPanel';
import { FusionNodesPanel } from './FusionNodesPanel';
import { CaptionsPanel } from './CaptionsPanel';
import { SourceMonitorPanel } from './SourceMonitorPanel';
import { ContentAwareFillPanel } from './ContentAwareFillPanel';
import { MediaBackupPanel } from './MediaBackupPanel';
import { GraphicStudioPanel, type SvgMeshRequest } from './GraphicStudioPanel';
import { StudioToolsPanel, type UserMotionTemplate } from './StudioToolsPanel';
import type { ContentAwareFillSettings } from '../types/editor';
import { SFX_LIBRARY } from '../data/sfxLibrary';
import { THREE_D_EFFECT_GROUPS } from './EffectControlsPanel';
import { EffectTemplateShelf } from './EffectTemplateShelf';
import { OnlineAssetLibrary } from './OnlineAssetLibrary';
import { renderProceduralTextureDataUrl } from '../data/textureLibrary';
import { PROCEDURAL_TEXTURE_CATALOG } from '../data/textureLibrary';
import { GRAPHIC_ICON_CATALOG, TRANSPARENT_PNG_CATALOG, renderGraphicPngDataUrl, renderGraphicSvgDataUrl } from '../data/graphicAssetLibrary';

export type { LeftDockTab } from '../types/editor';

const LIBRARY_CATALOG_ITEMS = MEGA_CATALOG.filter((item) => item.category !== 'Effects' && item.category !== 'Transition');
const isCatalogAsset = (item: (typeof LIBRARY_CATALOG_ITEMS)[number]) =>
  Boolean(item.assetTemplate || item.assetTemplates?.length || item.texturePresetId || item.iconPresetId || item.pngAssetPresetId);
const ASSET_LIBRARY_ITEMS = LIBRARY_CATALOG_ITEMS.filter(isCatalogAsset);
const PRESET_LIBRARY_ITEMS = LIBRARY_CATALOG_ITEMS.filter((item) => !isCatalogAsset(item));
const TRANSITION_LIBRARY_ITEMS = MEGA_CATALOG.filter((item) => item.category === 'Transition');
const SHADER_EFFECT_PRESET_ITEMS = MEGA_CATALOG.filter((item) => item.category === 'Effects');
const TRANSITION_CATEGORY_LABELS: Record<string, string> = {
  whip: 'Whip Pan', zoom: 'Zoom', glitch: 'Glitch', wipe: 'Wipe', 'card-flip-3d': '3D Flip',
  spin: 'Spin', push: 'Push', iris: 'Iris', radial: 'Radial', flash: 'Flash',
  'film-burn': 'Film Burn', 'blur-dissolve': 'Blur Dissolve', 'tile-shatter': 'Tile Shatter',
};
const getTransitionLibraryCategory = (item: MotionPresetItem) =>
  TRANSITION_CATEGORY_LABELS[item.transitionStyle ?? ''] || item.name.split('·')[0].trim() || 'Other';


type DroppedFileEntry = {
  isFile: boolean;
  isDirectory: boolean;
  file?: (success: (file: File) => void, failure?: (error: unknown) => void) => void;
  createReader?: () => {
    readEntries: (success: (entries: DroppedFileEntry[]) => void, failure?: (error: unknown) => void) => void;
  };
};

async function collectDroppedFiles(dataTransfer: DataTransfer): Promise<File[]> {
  const items = Array.from(dataTransfer.items ?? []);
  const entries: DroppedFileEntry[] = [];
  for (const item of items) {
    const extended = item as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntry | null };
    const entry = extended.webkitGetAsEntry?.();
    if (entry) entries.push(entry as unknown as DroppedFileEntry);
  }
  if (!entries.length) return Array.from(dataTransfer.files ?? []);

  const files: File[] = [];
  const walk = async (entry: DroppedFileEntry): Promise<void> => {
    if (files.length >= 5000) return;
    if (entry.isFile && entry.file) {
      const file = await new Promise<File | null>((resolve) => entry.file!(resolve, () => resolve(null)));
      if (file && !file.name.startsWith('.') && !['thumbs.db', 'desktop.ini'].includes(file.name.toLowerCase())) files.push(file);
      return;
    }
    if (!entry.isDirectory || !entry.createReader) return;
    const reader = entry.createReader();
    while (files.length < 5000) {
      const batch = await new Promise<DroppedFileEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
      if (!batch.length) break;
      for (const child of batch) await walk(child);
    }
  };
  await Promise.all(entries.map(walk));
  return files;
}

function downloadGraphicAsset(presetId: string, kind: 'icon' | 'png', format: 'svg' | 'png', size: number) {
  const dataUrl = format === 'svg'
    ? renderGraphicSvgDataUrl(presetId, kind)
    : renderGraphicPngDataUrl(presetId, size, kind);
  if (!dataUrl || typeof document === 'undefined') return;
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = presetId + '-' + (format === 'svg' ? 'vector' : size + 'x' + size) + '.' + format;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

interface ProjectBinPanelProps {
  assets: ProjectAsset[];
  projectName: string;
  tracks: TimelineTrack[];
  allClips: TimelineClip[];
  selectedClip: TimelineClip | null;
  selectedClipIds?: string[];
  playheadTime: number;
  fps: number;
  compositionWidth: number;
  compositionHeight: number;
  activeTab: LeftDockTab;
  onChangeTab: (tab: LeftDockTab) => void;
  onImportFiles: (files: FileList) => void;
  selectedAssetIds: string[];
  onAssetSelectionChange: (assetIds: string[]) => void;
  proxySupported: boolean;
  proxyProgress: Record<string, number>;
  onGenerateProxy: (asset: ProjectAsset) => void;
  autoProxyEnabled?: boolean;
  onToggleAutoProxyEnabled?: () => void;
  onUpdateSelectedTextProps: (patch: Partial<TextLayerProps>) => void;
  onAddAssetToTimeline: (asset: ProjectAsset) => void;
  onCreateMultiCamera: (assets: ProjectAsset[], offsets?: Record<string, number>) => void;
  onActivateMultiCameraAngle: (trackId: string) => void;
  onApplyUserMotionTemplate: (template: UserMotionTemplate, targetClipId: string) => void;
  onInsertAssetRange: (asset: ProjectAsset, sourceIn: number, duration: number) => void;
  onUpdateContentAwareFill: (clipId: string, settings: ContentAwareFillSettings) => void;
  onCreateProjectBackup: () => Promise<Blob>;
  onApplyEffectToSelected: (effectType: EffectType) => void;
  onApplyNativeOpenFx: (plugin: {
    identifier: string; label: string; apiVersion: number; versionMajor: number; versionMinor: number;
    context: string; contexts: string[];
    clips: Array<{ name: string; label: string; isOutput: boolean; isOptional: boolean; isMask: boolean }>;
    parameters: Array<{ id: string; label: string; type: string; defaultValue: number; min: number; max: number; step: number }>;
  }) => void;
  onApplyEffectStack: (clipId: string, effects: EffectItem[], mode: 'replace' | 'merge') => void;
  onToggleEffect: (clipId: string, effectId: string) => void;
  onRemoveEffect: (clipId: string, effectId: string) => void;
  onToggleMask: (clipId: string) => void;
  onToggleColorGrade: (clipId: string) => void;
  onToggle3D: (clipId: string) => void;
  onApplyCatalogPreset: (item: MotionPresetItem, targetClipId?: string | null, graphicSize?: number) => void;
  onPreviewCatalogPreset: (item: MotionPresetItem | null) => void;
  onPreviewSfx: (preset: NonNullable<MotionPresetItem['sfxPreset']>) => void;
  onAddSfxToTimeline: (preset: NonNullable<MotionPresetItem['sfxPreset']>) => void;
  onPreviewRecordedSfx?: (src: string) => void;
  onAddRecordedSfxToTimeline?: (preset: MotionPresetItem) => void;
  onUpdateColorGrade: (clipId: string, grade: ColorWheelGrade) => void;
  onUpdateColorGraph: (clipId: string, graph: ColorNodeGraph, recordHistory?: boolean) => void;
  onUpdateTrackData: (clipId: string, data: MotionTrackData) => void;
  onApplyTrackToLayer: (sourceClipId: string, targetClipId: string) => void;
  onApplyCameraTrack: (targetCameraId: string | null, sourceClipId: string, solution: CameraTrackSolution) => void;
  onUpdateTrackAudio: (
    trackId: string,
    patch: Partial<
      Pick<
        TimelineTrack,
        'volumeDb' | 'pan' | 'eqLow' | 'eqMid' | 'eqHigh' | 'compressor'
      >
    >
  ) => void;
  onToggleTrackFlag: (
    trackId: string,
    flag: 'visible' | 'muted' | 'solo' | 'locked'
  ) => void;
  onCreateCaptionClip: () => void;
  onUpdateCaptions: (
    clipId: string,
    patch: Partial<NonNullable<TimelineClip['captionProps']>>
  ) => void;
  onRunAiPrompt: (prompt: string) => Promise<{ summary: string }>;
  onApplySpeechCuts: (clipId: string, speechRanges: Array<{ start: number; end: number }>) => void;
  onApplyMotionCreatorCurve: (bezier: [number, number, number, number]) => void;
  onUpdateFusionGraph: (clipId: string, graph: FusionGraph) => void;
  onAdd3DLayer: (kind: 'camera' | 'light') => void;
  onCreateSvgMesh?: (request: SvgMeshRequest) => void;
  panelWidth?: number;
  onSwapDockPanels?: () => void;
}

export const ProjectBinPanel: React.FC<ProjectBinPanelProps> = ({
  assets,
  projectName,
  tracks,
  allClips,
  selectedClip,
  selectedClipIds = [],
  playheadTime,
  fps,
  compositionWidth,
  compositionHeight,
  activeTab,
  onChangeTab,
  onImportFiles,
  selectedAssetIds,
  onAssetSelectionChange,
  proxySupported,
  proxyProgress,
  onGenerateProxy,
  autoProxyEnabled = true,
  onToggleAutoProxyEnabled,
  onUpdateSelectedTextProps,
  onAddAssetToTimeline,
  onCreateMultiCamera,
  onActivateMultiCameraAngle,
  onInsertAssetRange,
  onUpdateContentAwareFill,
  onCreateProjectBackup,
  onApplyEffectToSelected,
  onApplyNativeOpenFx,
  onApplyEffectStack,
  onToggleEffect,
  onRemoveEffect,
  onToggleMask,
  onToggleColorGrade,
  onToggle3D,
  onApplyCatalogPreset,
  onPreviewCatalogPreset,
  onApplyUserMotionTemplate,
  onPreviewSfx,
  onAddSfxToTimeline,
  onPreviewRecordedSfx,
  onAddRecordedSfxToTimeline,
  onUpdateColorGrade,
  onUpdateColorGraph,
  onUpdateTrackData,
  onApplyTrackToLayer,
  onApplyCameraTrack,
  onUpdateTrackAudio,
  onToggleTrackFlag,
  onCreateCaptionClip,
  onUpdateCaptions,
  onRunAiPrompt,
  onApplySpeechCuts,
  onApplyMotionCreatorCurve,
  onUpdateFusionGraph,
  onAdd3DLayer,
  onCreateSvgMesh,
  panelWidth = 320,
  onSwapDockPanels,
}) => {
  const [query, setQuery] = useState('');
  const [vendorFilter, setVendorFilter] = useState<'All' | PresetPackVendor>('All');
  const [categoryFilter, setCategoryFilter] = useState<'All' | PresetCategory>('All');
  const [packLimit, setPackLimit] = useState(60);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [expandedEffectId, setExpandedEffectId] = useState<string | null>(null);
  const [nativeOpenFxScanning, setNativeOpenFxScanning] = useState(false);
  const [nativeOpenFxFolder, setNativeOpenFxFolder] = useState('');
  const [nativeOpenFxPlugins, setNativeOpenFxPlugins] = useState<Array<{
    library: string; api: string; identifier: string; apiVersion: number; versionMajor: number; versionMinor: number;
  }>>([]);
  const [nativeOpenFxMessage, setNativeOpenFxMessage] = useState('');
  const [nativeOpenFxError, setNativeOpenFxError] = useState('');
  const [expandedPresetId, setExpandedPresetId] = useState<string | null>(null);
  const [transitionDurationOverrides, setTransitionDurationOverrides] = useState<Record<string, string>>({});
  const [graphicExportSize, setGraphicExportSize] = useState<2048 | 4096>(2048);
  const [recordedSfxPresets, setRecordedSfxPresets] = useState<MotionPresetItem[]>([]);
  const [favoriteIds, setFavoriteIds] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem('kinetix_library_favorites_v1') || '[]');
      return Array.isArray(saved) ? saved.filter((item): item is string => typeof item === 'string') : [];
    } catch {
      return [];
    }
  });
  const [sortMode, setSortMode] = useState<'catalog' | 'name' | 'favorites'>('catalog');
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiApiKey, setAiApiKey] = useState('');
  const [aiKeySaved, setAiKeySaved] = useState(false);
  const [aiKeyEditing, setAiKeyEditing] = useState(true);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiStatus, setAiStatus] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [curve, setCurve] = useState<[number, number, number, number]>([
    0.16, 1, 0.3, 1,
  ]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const [projectBinDropActive, setProjectBinDropActive] = useState(false);
  const [projectBinDropMessage, setProjectBinDropMessage] = useState('');
  const [systemFonts, setSystemFonts] = useState<string[]>([
    'Arial', 'Calibri', 'Cambria', 'Consolas', 'Georgia', 'Segoe UI', 'Times New Roman', 'Verdana',
  ]);
  const assetSelectionAnchorRef = useRef<string | null>(null);

  useEffect(() => {
    folderInputRef.current?.setAttribute('webkitdirectory', '');
    folderInputRef.current?.setAttribute('directory', '');
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadKeyStatus = async () => {
      try {
        if (window.kinetixDesktop) {
          const saved = await window.kinetixDesktop.hasGeminiApiKey();
          if (!cancelled) {
            setAiKeySaved(saved);
            setAiKeyEditing(!saved);
          }
          return;
        }
        const saved = Boolean(window.sessionStorage.getItem('kinetix_gemini_api_key'));
        if (!cancelled) {
          setAiKeySaved(saved);
          setAiKeyEditing(!saved);
        }
      } catch {
        if (!cancelled) setAiKeyEditing(true);
      }
    };
    void loadKeyStatus();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadRecordedSfx = async () => {
      try {
        const basePath = (import.meta.env.BASE_URL || '/').replace(/\/$/, '') + '/audio/recorded-sfx/manifest.json';
        const response = await fetch(basePath);
        if (!response.ok) return;
        const manifest = await response.json() as { assets?: Array<{
          id: string; name: string; category: string; description?: string; file: string;
          durationSeconds?: number | null; license?: string; source?: string; sourceUrl?: string;
        }> };
        if (cancelled || !Array.isArray(manifest.assets)) return;
        const baseUrl = (import.meta.env.BASE_URL || '/').replace(/\/$/, '');
        setRecordedSfxPresets(manifest.assets.filter((asset) => asset && typeof asset.file === 'string').map((asset) => ({
          id: asset.id,
          name: asset.name,
          vendor: 'FX',
          category: 'Effects',
          description: (asset.category || 'Sound Effect') + ' · ' + (asset.source || 'Recorded') + ' · ' + (asset.license || 'CC0'),
          accentColor: '#14B8A6',
          audioAssetUrl: baseUrl + '/audio/recorded-sfx/' + asset.file.split('/').map(encodeURIComponent).join('/'),
          audioAssetDuration: asset.durationSeconds ?? 2.5,
          audioAssetLicense: asset.license || 'CC0-1.0',
          audioAssetSource: asset.sourceUrl || 'https://kenney.nl/assets',
        })));
      } catch {
        // The procedural SFX library remains available when the recorded pack is not bundled.
      }
    };
    void loadRecordedSfx();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadSystemFonts = async () => {
      try {
        const fonts = await window.kinetixDesktop?.listSystemFonts();
        if (!cancelled && Array.isArray(fonts) && fonts.length > 0) {
          setSystemFonts([...new Set(fonts)].sort((a, b) => a.localeCompare(b)));
        }
      } catch {
        // The fallback list remains available when the desktop font service is unavailable.
      }
    };
    void loadSystemFonts();
    return () => { cancelled = true; };
  }, []);

  const scanNativeOpenFxPlugins = async () => {
    const bridge = window.kinetixDesktop;
    if (!bridge?.scanOpenFxPlugins) {
      setNativeOpenFxError('Native OpenFX scanning requires the packaged desktop build with its C++ worker.');
      return;
    }
    setNativeOpenFxScanning(true);
    setNativeOpenFxError('');
    setNativeOpenFxMessage('');
    try {
      const result = await bridge.scanOpenFxPlugins();
      if (!result) {
        setNativeOpenFxMessage('OpenFX scan cancelled.');
        return;
      }
      setNativeOpenFxFolder(result.folder);
      setNativeOpenFxPlugins(result.plugins);
      setNativeOpenFxMessage(result.plugins.length
        ? result.plugins.length + ' native effect plug-in(s) discovered. Enable only trusted publishers.'
        : 'No compatible OpenFX bundles were found in this folder.');
      if (result.errors.length) {
        setNativeOpenFxMessage((previous) => (previous ? previous + ' ' : '') + result.errors.length + ' candidate bundle(s) could not be inspected.');
      }
    } catch (error) {
      setNativeOpenFxError(error instanceof Error ? error.message : 'Native OpenFX scan failed.');
    } finally {
      setNativeOpenFxScanning(false);
    }
  };

  const enableNativeOpenFxPlugin = async (plugin: typeof nativeOpenFxPlugins[number]) => {
    if (!selectedClip || ['audio', 'camera', 'light', 'null'].includes(selectedClip.kind)) {
      setNativeOpenFxError('Select a compatible visual timeline clip before adding a native effect.');
      return;
    }
    if (!window.kinetixDesktop?.enableOpenFxPlugin || !nativeOpenFxFolder) {
      setNativeOpenFxError('Native plug-in approval is unavailable. Scan the plug-in folder again.');
      return;
    }
    setNativeOpenFxError('');
    try {
      const enabled = await window.kinetixDesktop.enableOpenFxPlugin({
        pluginFolder: nativeOpenFxFolder,
        library: plugin.library,
        identifier: plugin.identifier,
      });
      if (!enabled) {
        setNativeOpenFxMessage('Plug-in enable was cancelled.');
        return;
      }
      const descriptor = await window.kinetixDesktop.describeOpenFxPlugin(plugin.identifier);
      onApplyNativeOpenFx({
        ...plugin,
        label: descriptor.label,
        context: descriptor.context,
        contexts: descriptor.contexts,
        clips: descriptor.clips,
        parameters: descriptor.parameters,
      });
      setNativeOpenFxMessage('Added ' + descriptor.label + ' · ' + descriptor.context.replace('OfxImageEffectContext', '') +
        ' · ' + descriptor.parameters.length + ' numeric control(s) · ' +
        descriptor.clips.filter((clip) => !clip.isOutput && clip.name !== 'Source').length + ' auxiliary input(s).');
    } catch (error) {
      setNativeOpenFxError(error instanceof Error ? error.message : 'The native OpenFX plug-in could not be enabled.');
    }
  };

  const q = query.trim().toLowerCase();
  const filteredAssets = assets.filter((a) => a.name.toLowerCase().includes(q));
  const handleProjectAssetSelection = (assetId: string, event: Pick<React.MouseEvent<HTMLDivElement>, 'shiftKey' | 'ctrlKey' | 'metaKey'>) => {
    const visibleIds = filteredAssets.map((asset) => asset.id);
    const anchorId = assetSelectionAnchorRef.current;
    let nextIds: string[];
    if (event.shiftKey && anchorId && visibleIds.includes(anchorId)) {
      const anchorIndex = visibleIds.indexOf(anchorId);
      const targetIndex = visibleIds.indexOf(assetId);
      const range = visibleIds.slice(Math.min(anchorIndex, targetIndex), Math.max(anchorIndex, targetIndex) + 1);
      nextIds = range;
    } else if (event.ctrlKey || event.metaKey) {
      nextIds = selectedAssetIds.includes(assetId)
        ? selectedAssetIds.filter((id) => id !== assetId)
        : [...selectedAssetIds, assetId];
      assetSelectionAnchorRef.current = assetId;
    } else {
      nextIds = [assetId];
      assetSelectionAnchorRef.current = assetId;
    }
    onAssetSelectionChange(nextIds);
  };
  const filteredFonts = systemFonts.filter((font) => font.toLowerCase().includes(q));
  const selectedTextProps = selectedClip?.kind === 'text' ? selectedClip.textProps ?? null : null;
  const filteredEffects = EFFECT_LIBRARY.filter(
    (e) =>
      e.name.toLowerCase().includes(q) || e.category.toLowerCase().includes(q)
  );
  const filteredEffectGroups = EFFECT_CATEGORY_ORDER
    .map((category) => ({ category, items: filteredEffects.filter((effect) => effect.category === category) }))
    .filter((group) => group.items.length > 0);
  const filteredEffectPresets = SHADER_EFFECT_PRESET_ITEMS.filter((item) =>
    !q || [item.name, item.description, item.effectType ?? ''].join(' ').toLowerCase().includes(q)
  );
  const filteredThreeDEffectGroups = THREE_D_EFFECT_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => !q || [item.name, item.detail, group.category].join(' ').toLowerCase().includes(q)),
  })).filter((group) => group.items.length > 0);

  const toggleFavorite = (id: string) => {
    setFavoriteIds((previous) => {
      const next = previous.includes(id) ? previous.filter((item) => item !== id) : [...previous, id];
      try {
        window.localStorage.setItem('kinetix_library_favorites_v1', JSON.stringify(next));
      } catch {
        // Favorites remain available for this session when storage is unavailable.
      }
      return next;
    });
  };

  const previewSfxPreset = (preset: MotionPresetItem) => {
    if (preset.audioAssetUrl) onPreviewRecordedSfx?.(preset.audioAssetUrl);
    else if (preset.sfxPreset) onPreviewSfx(preset.sfxPreset);
  };
  const addSfxPreset = (preset: MotionPresetItem) => {
    if (preset.audioAssetUrl) onAddRecordedSfxToTimeline?.(preset);
    else if (preset.sfxPreset) onAddSfxToTimeline(preset.sfxPreset);
  };

  const filteredPacks = useMemo(() => {
    const source = activeTab === 'sfx'
      ? (recordedSfxPresets.length > 0 ? recordedSfxPresets : SFX_LIBRARY)
      : activeTab === 'transitions'
        ? TRANSITION_LIBRARY_ITEMS
        : activeTab === 'assets'
          ? ASSET_LIBRARY_ITEMS
          : PRESET_LIBRARY_ITEMS;
    const filtered = source.filter(
      (p) =>
        (activeTab !== 'sfx' || Boolean(p.sfxPreset || p.audioAssetUrl)) &&
        (vendorFilter === 'All' || p.vendor === vendorFilter) &&
        (activeTab !== 'packs' && activeTab !== 'assets' || categoryFilter === 'All' || p.category === categoryFilter) &&
        (!favoritesOnly || activeTab === 'sfx' || favoriteIds.includes(p.id)) &&
        (!q ||
          p.name.toLowerCase().includes(q) ||
          p.vendor.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q))
    );
    if (sortMode === 'name') return filtered.sort((a, b) => a.name.localeCompare(b.name));
    if (sortMode === 'favorites') return filtered.sort((a, b) =>
      Number(favoriteIds.includes(b.id)) - Number(favoriteIds.includes(a.id)) || a.name.localeCompare(b.name)
    );
    return filtered;
  }, [vendorFilter, categoryFilter, q, activeTab, favoritesOnly, favoriteIds, sortMode, recordedSfxPresets]);
  const filteredAnimationPresets = filteredPacks.filter((item) => item.category === 'Animation');
  const filteredEffectPresetGroups = Array.from(new Set(filteredEffectPresets.map((preset) =>
    EFFECT_LIBRARY.find((effect) => effect.type === preset.effectType)?.category ?? 'Looks'
  ))).map((category) => ({
    category,
    items: filteredEffectPresets.filter((preset) =>
      (EFFECT_LIBRARY.find((effect) => effect.type === preset.effectType)?.category ?? 'Looks') === category
    ),
  }));
  const visiblePackGroups = (() => {
    const visible = filteredPacks.slice(0, packLimit);
    if (activeTab !== 'packs' && activeTab !== 'transitions') {
      return [{ category: '', items: visible }];
    }
    const grouped = new Map<string, MotionPresetItem[]>();
    visible.forEach((item) => {
      const category = activeTab === 'transitions' ? getTransitionLibraryCategory(item) : item.category;
      const group = grouped.get(category) ?? [];
      group.push(item);
      grouped.set(category, group);
    });
    return Array.from(grouped, ([category, items]) => ({ category, items }));
  })();
  const getCatalogDragItem = (item: MotionPresetItem): MotionPresetItem => {
    if (item.category !== 'Transition') return item;
    const rawDuration = transitionDurationOverrides[item.id];
    const entered = rawDuration?.trim() ? Number(rawDuration) : Number.NaN;
    const duration = Number.isFinite(entered) ? entered : item.motionVariant?.duration ?? 0.75;
    return { ...item, motionVariant: { ...(item.motionVariant ?? {}), duration: Math.max(0.05, Math.min(3.5, duration)) } };
  };
  const startCatalogPresetDrag = (event: React.DragEvent<HTMLElement>, item: MotionPresetItem) => {
    const payload = getCatalogDragItem(item);
    event.dataTransfer.setData('application/x-kinetix-preset', JSON.stringify(payload));
    if (payload.category === 'Transition') event.dataTransfer.setData('application/x-kinetix-transition', 'true');
    event.dataTransfer.effectAllowed = 'copy';
  };
  const startCoreEffectDrag = (event: React.DragEvent<HTMLElement>, effectType: EffectType) => {
    event.dataTransfer.setData('application/x-kinetix-effect', effectType);
    event.dataTransfer.effectAllowed = 'copy';
  };

  const saveAiApiKey = async () => {
    const key = aiApiKey.trim();
    if (!key) return;
    try {
      if (window.kinetixDesktop) {
        await window.kinetixDesktop.saveGeminiApiKey(key);
      } else {
        window.sessionStorage.setItem('kinetix_gemini_api_key', key);
      }
      // Clear the input immediately; only a saved/unsaved indicator remains visible.
      setAiApiKey('');
      setAiKeySaved(true);
      setAiKeyEditing(false);
      setAiError(null);
    } catch (error) {
      setAiKeySaved(false);
      setAiError(error instanceof Error ? error.message : 'Could not securely save the Gemini API key.');
    }
  };

  const removeAiApiKey = async () => {
    try {
      if (window.kinetixDesktop) await window.kinetixDesktop.removeGeminiApiKey();
      else window.sessionStorage.removeItem('kinetix_gemini_api_key');
      setAiApiKey('');
      setAiKeySaved(false);
      setAiKeyEditing(true);
      setAiError(null);
    } catch (error) {
      setAiError(error instanceof Error ? error.message : 'Could not remove the saved Gemini API key.');
    }
  };

  const handleAiSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiPrompt.trim() || aiLoading) return;
    setAiLoading(true);
    setAiError(null);
    setAiStatus(null);
    try {
      const res = await onRunAiPrompt(aiPrompt.trim());
      setAiStatus(res.summary);
      setAiPrompt('');
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'AI request failed.');
    } finally {
      setAiLoading(false);
    }
  };

  const renderAssetIcon = (asset: ProjectAsset) => {
    switch (asset.kind) {
      case 'video':
        return <Film className="w-3.5 h-3.5 text-[#60A5FA]" />;
      case 'image':
        return <ImageIcon className="w-3.5 h-3.5 text-[#38BDF8]" />;
      case 'audio':
        return <Music className="w-3.5 h-3.5 text-[#14B8A6]" />;
      case 'text':
        return <Type className="w-3.5 h-3.5 text-[#A78BFA]" />;
      case 'shape':
        return <Square className="w-3.5 h-3.5 text-[#818CF8]" />;
      case 'path':
        return <PenTool className="w-3.5 h-3.5 text-[#60A5FA]" />;
      case 'solid':
        return <Box className="w-3.5 h-3.5 text-[#38BDF8]" />;
      case 'null':
        return <Crosshair className="w-3.5 h-3.5 text-[#F59E0B]" />;
      case 'camera':
        return <Video className="w-3.5 h-3.5 text-[#F59E0B]" />;
      case 'light':
        return <Sun className="w-3.5 h-3.5 text-[#FDE047]" />;
      case 'adjustment':
        return <Layers className="w-3.5 h-3.5 text-[#F472B6]" />;
      case 'particles':
        return <Sparkle className="w-3.5 h-3.5 text-[#F59E0B]" />;
      case 'visualizer':
        return <BarChart2 className="w-3.5 h-3.5 text-[#14B8A6]" />;
      case 'caption':
        return <Captions className="w-3.5 h-3.5 text-[#3B82F6]" />;
      case 'precomp':
        return <Layers className="w-3.5 h-3.5 text-[#C4B5FD]" />;
      case 'file':
        return <Package className="w-3.5 h-3.5 text-[#FBBF24]" />;
    }
  };

  const tabs: { id: LeftDockTab; label: string; icon: React.ReactNode }[] = [
    { id: 'bin', label: 'Project', icon: <FolderOpen className="w-3 h-3" /> },
    { id: 'assets', label: 'Assets', icon: <ImageIcon className="w-3 h-3" /> },
    { id: 'source', label: 'Source', icon: <Film className="w-3 h-3" /> },
    { id: 'fonts', label: 'Fonts', icon: <Type className="w-3 h-3" /> },
    { id: 'effects', label: 'Effects', icon: <Sparkles className="w-3 h-3" /> },
    { id: 'transitions', label: 'Transitions', icon: <ArrowLeftRight className="w-3 h-3" /> },
    { id: 'packs', label: 'Presets', icon: <Package className="w-3 h-3" /> },
    { id: 'sfx', label: 'SFX', icon: <Volume2 className="w-3 h-3" /> },
    { id: 'color', label: 'Color', icon: <Palette className="w-3 h-3" /> },
    { id: 'audio', label: 'Audio', icon: <Sliders className="w-3 h-3" /> },
    { id: 'fusion', label: 'Fusion', icon: <GitMerge className="w-3 h-3" /> },
    { id: 'tracker', label: 'Tracker', icon: <Crosshair className="w-3 h-3" /> },
    { id: 'remove', label: 'Remove', icon: <Eraser className="w-3 h-3" /> },
    { id: 'backup', label: 'Backup', icon: <HardDrive className="w-3 h-3" /> },
    { id: 'captions', label: 'Captions', icon: <Captions className="w-3 h-3" /> },
    { id: 'studio', label: 'Studio', icon: <Video className="w-3 h-3" /> },
    { id: 'online', label: 'Online', icon: <Globe2 className="w-3 h-3" /> },
    { id: 'ai', label: 'AI', icon: <Wand2 className="w-3 h-3" /> },
  ];

  const [x1, y1, x2, y2] = curve;

  return (
    <aside
      aria-label="Project Bin, Assets Library, Effects Library, Transitions Library, Presets Library, SFX, DaVinci Color, Fairlight Audio, Fusion, Tracker, Captions, and AI Studio"
      style={{ width: panelWidth }}
      className="shrink-0 h-full w-full bg-gradient-to-b from-[#1B2028] via-[#171B22] to-[#14171D] border-x border-[#303A49] shadow-[0_8px_28px_rgba(0,0,0,0.16)] flex flex-col min-h-0"
    >
      {/* Draggable Panel Swap Bar + Studio Tab Matrix */}
      <div
        draggable
        onDragStart={(e) => e.dataTransfer.setData('application/x-kinetix-panel', 'dock')}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          if (e.dataTransfer.getData('application/x-kinetix-panel') === 'inspector') {
            onSwapDockPanels?.();
          }
        }}
        title="Drag tab bar to swap panel side"
        className="grid grid-cols-6 border-b border-[#2B303A] px-1 pt-1 pb-0.5 gap-0.5 bg-[#14161A] cursor-grab"
      >
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => {
              if (tab.id === 'packs' || tab.id === 'assets') setCategoryFilter('All');
              setPackLimit(60);
              onChangeTab(tab.id);
            }}
            title={tab.label}
            aria-label={tab.label}
            className={`flex flex-col items-center justify-center gap-0.5 px-0.5 py-1.5 text-[9px] font-medium rounded border-b-2 transition-colors whitespace-nowrap ${
              activeTab === tab.id
                ? 'border-[#3B82F6] text-white bg-[#181A1F]'
                : 'border-transparent text-[#9BA1AD] hover:text-white'
            }`}
          >
            {tab.icon}
          </button>
        ))}
      </div>

      {/* Search Bar for Bin / Effects / Packs */}
      {(['bin', 'assets', 'fonts', 'effects', 'packs', 'sfx', 'transitions'] as LeftDockTab[]).includes(activeTab) && (
        <div className="p-2.5 border-b border-[#242831] flex flex-col gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#6E7685] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPackLimit(60);
              }}
              placeholder={
                activeTab === 'bin'
                  ? 'Search project media...'
                  : activeTab === 'fonts'
                  ? 'Search installed system fonts...'
                  : activeTab === 'effects'
                  ? `Search ${EFFECT_LIBRARY.length + SHADER_EFFECT_PRESET_ITEMS.length} effects and shader looks...`
                  : activeTab === 'assets'
                  ? `Search ${ASSET_LIBRARY_ITEMS.length.toLocaleString()} assets...`
                  : activeTab === 'sfx' ? 'Search recorded and procedural SFX...' : activeTab === 'transitions' ? 'Search transitions...' : `Search ${PRESET_LIBRARY_ITEMS.length.toLocaleString()} presets...`
              }
              aria-label="Search dock items"
              className="w-full bg-[#111215] border border-[#2B303A] rounded pl-8 pr-2.5 py-1.5 text-[10px] text-[#E6E8EC] placeholder:text-[#6E7685] focus:outline-none focus:border-[#3B82F6]"
            />
          </div>

          {activeTab === 'bin' && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="video/*,image/*,audio/*,.psd,.ai,.svg"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    onImportFiles(e.target.files);
                    e.target.value = '';
                  }
                }}
              />
              <input
                ref={folderInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    onImportFiles(e.target.files);
                    setProjectBinDropMessage(`Imported ${e.target.files.length} files from folder.`);
                    e.target.value = '';
                  }
                }}
              />
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center justify-center gap-1.5 py-1.5 px-2 rounded bg-[#232730] hover:bg-[#2C313D] border border-[#323845] text-[10px] font-medium text-[#E6E8EC] transition-colors"
                >
                  <Upload className="w-3.5 h-3.5 text-[#3B82F6]" /> Import Files
                </button>
                <button
                  type="button"
                  onClick={() => folderInputRef.current?.click()}
                  className="flex items-center justify-center gap-1.5 py-1.5 px-2 rounded bg-[#1A2B3B] hover:bg-[#223B53] border border-[#344C65] text-[10px] font-medium text-[#D7E9FC] transition-colors"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-[#7CB8F3]" /> Import Folder
                </button>
              </div>
              <div className="text-[9px] text-[#718197]">Click to select · Ctrl/Shift for multiple · drag selected media to Timeline · Delete to remove from Project Bin.</div>
              {projectBinDropMessage && <div role="status" className="text-[9px] text-[#8EDDC3]">{projectBinDropMessage}</div>}
            </>
          )}

          {(activeTab === 'packs' || activeTab === 'assets') && (
            <div className="space-y-1.5">
              {activeTab === 'packs' && (
                <details className="group overflow-hidden rounded border border-[#303744] bg-[#11151B]">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-2 bg-[#192231] px-2.5 py-2 text-[10px] font-semibold text-[#C7D7EA]">
                    <span>Effect Stacks</span>
                    <ChevronDown className="h-3.5 w-3.5 text-[#8FA7C5] transition-transform group-open:rotate-180" />
                  </summary>
                  <div className="p-2">
                    <EffectTemplateShelf
                      effects={selectedClip?.effects ?? []}
                      disabled={!selectedClip || selectedClip.kind === 'audio' || selectedClip.kind === 'camera' || selectedClip.kind === 'light' || selectedClip.kind === 'null'}
                      onApply={(effects, mode) => {
                        if (selectedClip) onApplyEffectStack(selectedClip.id, effects, mode);
                      }}
                    />
                  </div>
                </details>
              )}
              <div className="flex items-center justify-end text-[10px] text-[#8D95A5]">
                <GripVertical className="w-3 h-3 text-[#4B5261]" />
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => { setFavoritesOnly((value) => !value); setPackLimit(60); }}
                  aria-pressed={favoritesOnly}
                  className={`flex-1 flex items-center justify-center gap-1 px-2 py-1 rounded border text-[10px] ${favoritesOnly ? 'bg-[#3A2C18] border-[#F59E0B]/50 text-[#FBBF24]' : 'bg-[#111215] border-[#262B34] text-[#9BA1AD] hover:text-white'}`}
                ><Star className="w-3 h-3" /> Favorites ({favoriteIds.length})</button>
                <select
                  aria-label={activeTab === 'assets' ? 'Sort Assets' : 'Sort Presets'}
                  value={sortMode}
                  onChange={(e) => setSortMode(e.target.value as 'catalog' | 'name' | 'favorites')}
                  className="flex-1 min-w-0 bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-[10px] text-[#C8CDD6]"
                >
                  <option value="catalog">Catalog Order</option>
                  <option value="name">Name A–Z</option>
                  <option value="favorites">Favorites First</option>
                </select>
              </div>

              {activeTab === 'packs' && (
              <div className="flex items-center gap-1 bg-[#111215] p-0.5 rounded border border-[#262B34] overflow-x-auto">
                {(['All', 'FX'] as const).map(
                  (v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setVendorFilter(v)}
                      className={`px-1.5 py-1 text-[10px] font-medium rounded transition-colors whitespace-nowrap ${
                        vendorFilter === v
                          ? 'bg-[#282D37] text-white'
                          : 'text-[#8D95A5] hover:text-white'
                      }`}
                    >
                      {v}
                    </button>
                  )
                )}
              </div>
              )}

              {(activeTab === 'packs' || activeTab === 'assets') && <select
                aria-label={activeTab === 'assets' ? 'Filter Asset Category' : 'Filter Preset Category'}
                value={categoryFilter}
                onChange={(e) =>
                  setCategoryFilter(e.target.value as 'All' | PresetCategory)
                }
                className="w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-[10px] text-[#C8CDD6] focus:outline-none"
              >
                <option value="All">{activeTab === 'assets' ? 'All Asset Categories (' + ASSET_LIBRARY_ITEMS.length.toLocaleString() + ')' : 'All Preset Categories (' + PRESET_LIBRARY_ITEMS.length.toLocaleString() + ')'}</option>
                <option value="Titles">Titles &amp; Typography</option>
                <option value="Icons">Vector Icon Kits</option>
                <option value="Frames">Frames &amp; Borders</option>
                <option value="Callouts">Callouts &amp; Labels</option>
                <option value="Dividers">Dividers &amp; Line Accents</option>
                <option value="Captions">Subtitle &amp; Caption Styles</option>
                <option value="Infographics">Infographics &amp; Data Cards</option>
                <option value="Social Kits">Social Media Kits</option>
                <option value="UI Elements">UI Elements &amp; Widgets</option>
                <option value="Decorative">Decorative Overlays</option>
                <option value="Textures">Texture &amp; Finishing Effects</option>
                <option value="Icon Sets">1,000 Transparent Icon Sets</option>
                <option value="PNG Assets">1,000 Transparent PNG Assets</option>
                <option value="Shapes">Vector Shapes</option>
                <option value="Backgrounds">Backgrounds &amp; Solids</option>
                <option value="Particles">Particles &amp; Atmosphere</option>
                <option value="Visualizers">Audio Visualizers</option>
                <option value="Animation">Motion Animations</option>
                <option value="Color LUT">Color Looks &amp; LUTs</option>
                <option value="Graphics">Graphics &amp; Motion Packs</option>
                <option value="3D Rig">3D Camera &amp; Light Rigs</option>
              </select>}
            </div>
          )}
        </div>
      )}

      {/* Content Area */}
      <div className={activeTab === 'online' ? 'flex min-h-0 flex-1 flex-col overflow-hidden p-2' : 'flex-1 overflow-y-auto p-2 space-y-1.5 min-h-0'}>
        {activeTab === 'online' && <OnlineAssetLibrary onImportFiles={onImportFiles} onOpenProjectBin={() => onChangeTab('bin')} />}
        {activeTab === 'source' && <SourceMonitorPanel assets={assets} fps={fps} onInsertAssetRange={onInsertAssetRange} />}
        {activeTab === 'remove' && <ContentAwareFillPanel selectedClip={selectedClip} onUpdate={onUpdateContentAwareFill} />}
        {activeTab === 'backup' && <MediaBackupPanel projectName={projectName} createProjectBackup={onCreateProjectBackup} />}
        {activeTab === 'studio' && (
          <StudioToolsPanel
            assets={assets}
            tracks={tracks}
            selectedClip={selectedClip}
            playheadTime={playheadTime}
            onAddAssetToTimeline={onAddAssetToTimeline}
            onCreateMultiCamera={onCreateMultiCamera}
            onActivateMultiCameraAngle={onActivateMultiCameraAngle}
            onApplyMotionPreset={onApplyCatalogPreset}
            onPreviewMotionPreset={onPreviewCatalogPreset}
            onApplyUserMotionTemplate={onApplyUserMotionTemplate}
            onApplyEssentialGraphic={(props) => onUpdateSelectedTextProps(props)}
            onChangeDockTab={onChangeTab}
          />
        )}
        {activeTab === 'bin' && (
          <>
          {proxySupported && (
            <label className="mb-2 flex items-center gap-2 rounded-md border border-[#2D4055] bg-[#121D2A] px-2.5 py-2 text-[10px] text-[#C9D8E8]">
              <input
                type="checkbox"
                checked={autoProxyEnabled}
                onChange={onToggleAutoProxyEnabled}
                className="accent-[#60A5FA]"
              />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-[#DCEBFA]">Auto Proxy for heavy video</span>
                <span className="block text-[9px] text-[#8195AC]">1080p+ or 80 MB+ · 540p · one at a time</span>
              </span>
              <span className="rounded bg-[#20364D] px-1.5 py-0.5 text-[8px] text-[#9CCBEB]">{autoProxyEnabled ? 'ON' : 'OFF'}</span>
            </label>
          )}
          <div
            role="listbox"
            aria-label="Project media"
            aria-multiselectable="true"
            className="relative min-h-full"
            onDragOver={(event) => {
              if (Array.from(event.dataTransfer.types).includes('Files')) {
                event.preventDefault();
                event.dataTransfer.dropEffect = 'copy';
                setProjectBinDropActive(true);
              }
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setProjectBinDropActive(false);
            }}
            onDrop={(event) => {
              if (!Array.from(event.dataTransfer.types).includes('Files')) return;
              event.preventDefault();
              setProjectBinDropActive(false);
              void collectDroppedFiles(event.dataTransfer).then((droppedFiles) => {
                if (!droppedFiles.length) {
                  setProjectBinDropMessage('No readable files found in the dropped item.');
                  return;
                }
                const transfer = new DataTransfer();
                droppedFiles.forEach((file) => transfer.items.add(file));
                onImportFiles(transfer.files);
                setProjectBinDropMessage(`Added ${droppedFiles.length} file(s) to the Project Bin.`);
              }).catch((error) => {
                setProjectBinDropMessage(error instanceof Error ? error.message : 'Could not read the dropped folder.');
              });
            }}
          >
          {filteredAssets.length === 0 ? (
            <p className="text-xs text-[#6E7685] text-center py-6">No matching assets. Drop files or folders here to import.</p>
          ) : (
            filteredAssets.map((asset) => (
              <React.Fragment key={asset.id}>
                <div
                  role="option"
                  aria-selected={selectedAssetIds.includes(asset.id)}
                  aria-label={asset.name}
                  tabIndex={0}
                  data-kinetix-project-bin-asset={asset.id}
                  draggable={asset.kind !== 'file' || isSupported3DModelExtension(asset.fileExtension)}
                  onClick={(event) => handleProjectAssetSelection(asset.id, event)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      handleProjectAssetSelection(asset.id, event);
                    }
                  }}
                  onDragStart={(e) => {
                    if (asset.kind === 'file' && !isSupported3DModelExtension(asset.fileExtension)) { e.preventDefault(); return; }
                    const dragIds = (selectedAssetIds.includes(asset.id)
                      ? filteredAssets.filter((item) => selectedAssetIds.includes(item.id))
                      : [asset]).filter((item) => item.kind !== 'file' || isSupported3DModelExtension(item.fileExtension)).map((item) => item.id);
                    if (!dragIds.length) { e.preventDefault(); return; }
                    e.dataTransfer.setData('application/x-kinetix-assets', JSON.stringify(dragIds));
                    if (dragIds.length === 1) e.dataTransfer.setData('application/x-kinetix-asset', dragIds[0]);
                    e.dataTransfer.setData('text/plain', 'kinetix-asset:' + dragIds[0]);
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  className={'group flex items-center gap-2.5 p-2 rounded-lg border shadow-[0_2px_10px_rgba(0,0,0,0.12)] transition-colors outline-none focus-visible:ring-1 focus-visible:ring-[#60A5FA] ' +
                    (selectedAssetIds.includes(asset.id)
                      ? 'bg-[#1C3551] border-[#60A5FA] ring-1 ring-[#3B82F6]/30'
                      : 'bg-gradient-to-r from-[#171A20] to-[#14161A] hover:from-[#202631] hover:to-[#1A1E26] border-[#29303A] hover:border-[#3B82F6]/50')}
                >
                  <div className="w-12 h-9 rounded-md bg-[#0B0D11] border border-[#303744] overflow-hidden shrink-0 flex items-center justify-center">
                    {asset.thumbnail ? (
                      <img
                        draggable={false}
                        src={asset.thumbnail}
                        alt={asset.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      renderAssetIcon(asset)
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-medium text-[#E6E8EC] truncate">{asset.name}</div>
                    <div className="text-[10px] text-[#8D95A5] font-mono-tabular">
                      {asset.kind === 'file'
                        ? `${isSupported3DModelExtension(asset.fileExtension) ? '3D Model' : 'File'} · ${(asset.fileExtension || 'data').toUpperCase()} · ${asset.fileSizeBytes ? (asset.fileSizeBytes / (1024 * 1024)).toFixed(1) + ' MB' : 'Imported'}`
                        : `${asset.kind} · ${asset.duration.toFixed(1)}s`}
                      {asset.license && <span className="text-[#A8C7A8]"> · {asset.license}</span>}
                      {asset.proxySrc && <span className="text-[#6FC7A6]"> · Proxy Ready</span>}
                      {proxyProgress[asset.id] !== undefined && (
                        <span className="text-[#93C5FD]"> · Transcoding {Math.round(proxyProgress[asset.id])}%</span>
                      )}
                    </div>
                  </div>

                  {asset.kind === 'video' && proxySupported && asset.sourcePath && (
                    <button
                      type="button"
                      onClick={() => onGenerateProxy(asset)}
                      disabled={proxyProgress[asset.id] !== undefined}
                      title={asset.proxySrc ? 'Rebuild preview proxy' : 'Generate low-resolution preview proxy'}
                      aria-label={asset.proxySrc ? `Rebuild proxy for ${asset.name}` : `Generate proxy for ${asset.name}`}
                      className="p-1.5 rounded-md bg-[#252B35] hover:bg-[#284C65] text-[#9CCBEA] hover:text-white transition-colors shrink-0 disabled:opacity-50 disabled:cursor-wait"
                    >
                      {proxyProgress[asset.id] !== undefined
                        ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        : asset.proxySrc
                          ? <Check className="w-3.5 h-3.5 text-[#6FC7A6]" />
                          : <HardDrive className="w-3.5 h-3.5" />}
                    </button>
                  )}
                </div>
              </React.Fragment>
            )))}
          {projectBinDropActive && (
            <div className="pointer-events-none absolute inset-1 z-30 flex items-center justify-center rounded-xl border-2 border-dashed border-[#6AA8F2] bg-[#10243A]/90 shadow-[0_0_28px_rgba(74,144,226,0.22)]">
              <div className="text-center">
                <FolderOpen className="mx-auto mb-2 h-8 w-8 text-[#9BCBFF]" />
                <div className="text-sm font-semibold text-white">Drop to add to Project</div>
                <div className="mt-1 text-[10px] text-[#B6CDE7]">Files and nested folders are supported</div>
              </div>
            </div>
          )}
          </div>
          </>
        )}

        {activeTab === 'fonts' && (
          <div className="space-y-3">
            <div className="rounded-xl border border-[#303A49] bg-gradient-to-br from-[#202735] via-[#171C25] to-[#14171D] p-3 shadow-[0_8px_24px_rgba(0,0,0,0.18)]">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#A9B8D0]">System Typography</div>
                <span className="rounded-full border border-[#3A4A60] bg-[#202B3B] px-2 py-0.5 text-[10px] font-mono-tabular text-[#BBD4F5]">{systemFonts.length} fonts</span>
              </div>
              {selectedTextProps ? (
                <>
                  <div className="mt-3 rounded-lg border border-[#35445A] bg-[#0E1219] px-3 py-2.5">
                    <div className="text-[10px] text-[#8493A8]">Selected typeface</div>
                    <div className="mt-1 truncate text-xl text-[#F0F4FA]" style={{ fontFamily: selectedTextProps.fontFamily ?? 'Arial, sans-serif' }}>Aa Bb 123</div>
                    <div className="mt-1 truncate text-[10px] text-[#9BAAC0]">{selectedTextProps.fontFamily ?? 'Arial'} · {selectedTextProps.fontSize}px</div>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <label className="text-[10px] text-[#9AA8BB]">Size
                      <input
                        aria-label="Text Font Size"
                        type="number"
                        min={8}
                        max={512}
                        value={selectedTextProps.fontSize}
                        onChange={(event) => onUpdateSelectedTextProps({ fontSize: Math.max(8, Math.min(512, Number(event.target.value) || 8)) })}
                        className="mt-1 w-full rounded-md border border-[#354052] bg-[#0E1219] px-2 py-1.5 text-xs text-white outline-none focus:border-[#5B8ED9]"
                      />
                    </label>
                    <label className="text-[10px] text-[#9AA8BB]">Variable Font Weight · {selectedTextProps.fontWeight}
                      <input
                        aria-label="Variable Font Weight"
                        type="range"
                        min={100}
                        max={900}
                        step={1}
                        value={selectedTextProps.fontWeight}
                        onChange={(event) => onUpdateSelectedTextProps({ fontWeight: Number(event.target.value) })}
                        className="mt-2 w-full accent-[#60A5FA]"
                      />
                    </label>
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-1">
                    {(['left', 'center', 'right'] as const).map((align) => (
                      <button
                        key={align}
                        type="button"
                        onClick={() => onUpdateSelectedTextProps({ align })}
                        aria-pressed={selectedTextProps.align === align}
                        className={`rounded-md border px-2 py-1.5 text-[10px] capitalize transition-colors ${selectedTextProps.align === align ? 'border-[#5B8ED9] bg-[#263A57] text-white' : 'border-[#354052] bg-[#111720] text-[#9BAAC0] hover:text-white'}`}
                      >{align}</button>
                    ))}
                  </div>
                  <div className="mt-2 space-y-2 rounded-lg border border-[#35445A] bg-[#111720] p-2.5">
                    <div className="text-[9px] font-semibold uppercase tracking-[0.12em] text-[#8FA5C2]">Advanced Typography</div>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-[9px] text-[#9AA8BB]">Letter Spacing · {selectedTextProps.letterSpacing}px
                        <input type="range" min={-10} max={60} step={0.5} value={selectedTextProps.letterSpacing}
                          onChange={(event) => onUpdateSelectedTextProps({ letterSpacing: Number(event.target.value) })}
                          className="mt-1 w-full accent-[#60A5FA]" />
                      </label>
                      <label className="text-[9px] text-[#9AA8BB]">Line Height · {Math.round(selectedTextProps.lineHeight ?? selectedTextProps.fontSize * 1.22)}px
                        <input type="range" min={12} max={240} step={1} value={selectedTextProps.lineHeight ?? selectedTextProps.fontSize * 1.22}
                          onChange={(event) => onUpdateSelectedTextProps({ lineHeight: Number(event.target.value) })}
                          className="mt-1 w-full accent-[#60A5FA]" />
                      </label>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button type="button" onClick={() => onUpdateSelectedTextProps({ fontStyle: selectedTextProps.fontStyle === 'italic' ? 'normal' : 'italic' })}
                        aria-pressed={selectedTextProps.fontStyle === 'italic'}
                        className={`rounded border px-2 py-1.5 text-[9px] font-semibold ${selectedTextProps.fontStyle === 'italic' ? 'border-[#60A5FA] bg-[#203653] text-white' : 'border-[#354052] bg-[#0E1219] text-[#9BAAC0]'}`}>
                        Italic {selectedTextProps.fontStyle === 'italic' ? 'On' : 'Off'}
                      </button>
                      <label className="text-[9px] text-[#9AA8BB]">Baseline Shift · {selectedTextProps.baselineShift ?? 0}px
                        <input type="range" min={-120} max={120} step={1} value={selectedTextProps.baselineShift ?? 0}
                          onChange={(event) => onUpdateSelectedTextProps({ baselineShift: Number(event.target.value) })}
                          className="mt-1 w-full accent-[#60A5FA]" />
                      </label>
                    </div>
                    <label className="block text-[9px] text-[#9AA8BB]">Text on Path
                      <select aria-label="Text on Path Style" value={selectedTextProps.textPathMode ?? 'none'}
                        onChange={(event) => onUpdateSelectedTextProps({ textPathMode: event.target.value as NonNullable<TextLayerProps['textPathMode']> })}
                        className="mt-1 w-full rounded border border-[#354052] bg-[#0E1219] px-2 py-1.5 text-[10px] text-white">
                        <option value="none">Straight Baseline</option>
                        <option value="arc-up">Arc Up</option>
                        <option value="arc-down">Arc Down</option>
                        <option value="wave">Wave</option>
                        <option value="custom">Custom SVG Path</option>
                      </select>
                    </label>
                    {selectedTextProps.textPathMode === 'custom' && (
                      <label className="block text-[9px] text-[#9AA8BB]">Custom SVG Path Data
                        <textarea rows={4} spellCheck={false}
                          value={selectedTextProps.textPathData ?? ''}
                          placeholder="M 0 180 C 160 20 840 20 1000 180"
                          onChange={(event) => onUpdateSelectedTextProps({ textPathData: event.target.value.slice(0, 12000) })}
                          className="mt-1 w-full resize-y rounded border border-[#354052] bg-[#0E1219] px-2 py-1.5 font-mono text-[9px] leading-4 text-white"
                          aria-label="Custom SVG path data" />
                        <span className="mt-1 block text-[8px] leading-4 text-[#687B92]">Paste SVG path d data. The text is distributed along the path and rotated to follow its tangent. Invalid paths safely fall back to a straight baseline.</span>
                      </label>
                    )}
                    {(selectedTextProps.textPathMode === 'arc-up' || selectedTextProps.textPathMode === 'arc-down' || selectedTextProps.textPathMode === 'wave') && (
                      <div className="grid grid-cols-2 gap-2">
                        <label className="text-[9px] text-[#9AA8BB]">Path Radius / Wavelength · {selectedTextProps.textPathRadius ?? 360}px
                          <input type="range" min={80} max={1200} step={5} value={selectedTextProps.textPathRadius ?? 360}
                            onChange={(event) => onUpdateSelectedTextProps({ textPathRadius: Number(event.target.value) })}
                            className="mt-1 w-full accent-[#60A5FA]" />
                        </label>
                        {selectedTextProps.textPathMode === 'wave' && (
                          <label className="text-[9px] text-[#9AA8BB]">Wave Amplitude · {selectedTextProps.textPathAmplitude ?? 24}px
                            <input type="range" min={0} max={240} step={1} value={selectedTextProps.textPathAmplitude ?? 24}
                              onChange={(event) => onUpdateSelectedTextProps({ textPathAmplitude: Number(event.target.value) })}
                              className="mt-1 w-full accent-[#60A5FA]" />
                          </label>
                        )}
                      </div>
                    )}
                    <p className="text-[8px] leading-4 text-[#687B92]">Weight range can use a font's variable weight axis when the selected installed font supports it. Text Animator presets remain available in the Motion / Presets libraries.</p>
                  </div>
                </>
              ) : (
                <div className="mt-3 rounded-lg border border-dashed border-[#3B4554] bg-[#111720] px-3 py-4 text-center text-[11px] text-[#9BA8BA]">
                  Select a text layer to apply an installed font
                </div>
              )}
            </div>
            <div className="flex items-center justify-between px-0.5">
              <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#7E8CA1]">Installed on this PC</span>
              <span className="text-[10px] text-[#68778B]">{filteredFonts.length} shown</span>
            </div>
            {filteredFonts.length === 0 ? (
              <p className="py-5 text-center text-xs text-[#7E8796]">No matching fonts.</p>
            ) : (
              <div className="grid grid-cols-1 gap-1.5">
                {filteredFonts.map((font) => {
                  const active = selectedTextProps?.fontFamily === font;
                  return (
                    <button
                      key={font}
                      type="button"
                      disabled={!selectedTextProps}
                      onClick={() => onUpdateSelectedTextProps({ fontFamily: font })}
                      aria-pressed={active}
                      title={font}
                      className={`flex min-w-0 items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${active ? 'border-[#5B8ED9]/80 bg-[#20314A]' : 'border-[#2B3340] bg-[#151A22] hover:border-[#536783] hover:bg-[#1C2430]'}`}
                    >
                      <span className="truncate text-xs text-[#DCE4F0]" style={{ fontFamily: font }}>{font}</span>
                      <span className="shrink-0 text-lg leading-none text-[#A9B8D0]" style={{ fontFamily: font }}>Aa</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {activeTab === 'assets' && (
          <div className="space-y-2">
            <section className="rounded-lg border border-[#344A63] bg-gradient-to-br from-[#192A3D] to-[#111923] p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ImageIcon className="h-4 w-4 text-[#9CCBFF]" />
                  <span className="text-[11px] font-semibold text-[#E2EEFC]">Asset Workspace</span>
                </div>
                <span className="rounded border border-[#395A7B] bg-[#1B3148] px-1.5 py-0.5 text-[9px] text-[#C0DDFB]">{ASSET_LIBRARY_ITEMS.length.toLocaleString()} library items</span>
              </div>
              <p className="mt-1.5 text-[9px] leading-4 text-[#98ABC2]">Graphics, vector icons, transparent PNGs, textures and reusable visual assets live here—separate from the Effects library.</p>
              <p className="mt-2 rounded border border-[#344A63] bg-[#142236] px-2.5 py-2 text-[9px] leading-4 text-[#BBD7F5]">
                Import GLB, GLTF, OBJ or FBX models into the Project Bin, add them to the Timeline, then choose View → Orbit 3D in the Preview Monitor.
              </p>
            </section>
            <GraphicStudioPanel onAddAssetToTimeline={onAddAssetToTimeline} onCreateSvgMesh={onCreateSvgMesh} />
            <section className="space-y-1.5 rounded-lg border border-[#2C394A] bg-[#111923] p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-[#BBD7F5]">Browse Asset Categories</span>
                <span className="text-[9px] text-[#8297B0]">{ASSET_LIBRARY_ITEMS.length.toLocaleString()} items</span>
              </div>
              <p className="text-[9px] leading-4 text-[#8093AA]">Choose a category above to browse matching library items. Drag an asset to the timeline or use its Add action.</p>
            </section>
            <details className="group overflow-hidden rounded border border-[#385078] bg-[#121A27]">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 border-b border-[#2B3D59] bg-[#19283D] px-2.5 py-2 text-[10px] font-semibold text-[#D0E2FA] hover:bg-[#203653]">
                <span>Icon Sets<span className="ml-1.5 text-[9px] font-normal text-[#8CAACF]">1,000 transparent PNGs</span></span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#9BB7DB] transition-transform group-open:rotate-180" />
              </summary>
              <div className="space-y-2 p-2">
                <div className="grid grid-cols-4 gap-1">
                  {GRAPHIC_ICON_CATALOG.slice(0, 4).map((preset) => (
                    <div key={preset.id} className="overflow-hidden rounded border border-[#34445A] bg-[#F2F5FA]">
                      <img src={renderGraphicSvgDataUrl(preset.iconPresetId ?? '', 'icon') ?? ''} alt={preset.name} className="aspect-square w-full object-contain" />
                    </div>
                  ))}
                </div>
                <p className="text-[9px] leading-4 text-[#9CB0CA]">One editable SVG master per icon family. Add it to the Timeline, then change its artwork colour without creating another preset. Export SVG or transparent PNG.</p>
                <button type="button" onClick={() => { setCategoryFilter('Icon Sets'); setPackLimit(60); setFavoritesOnly(false); onChangeTab('assets'); }}
                  className="w-full rounded bg-[#294C78] px-2 py-1.5 text-[9px] font-semibold text-[#DCEBFF] hover:bg-[#365F91]">
                  Browse all {GRAPHIC_ICON_CATALOG.length.toLocaleString()} icons
                </button>
              </div>
            </details>
            <details className="group overflow-hidden rounded border border-[#684A37] bg-[#201811]">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 border-b border-[#493524] bg-[#302216] px-2.5 py-2 text-[10px] font-semibold text-[#F2D8B5] hover:bg-[#3B2A1C]">
                <span>Transparent Graphic Masters<span className="ml-1.5 text-[9px] font-normal text-[#C2A17B]">{TRANSPARENT_PNG_CATALOG.length} designs</span></span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#D0AD82] transition-transform group-open:rotate-180" />
              </summary>
              <div className="space-y-2 p-2">
                <div className="grid grid-cols-4 gap-1">
                  {TRANSPARENT_PNG_CATALOG.slice(0, 4).map((preset) => (
                    <div key={preset.id} className="overflow-hidden rounded border border-[#57422D] bg-[linear-gradient(45deg,#26313A_25%,transparent_25%,transparent_75%,#26313A_75%),linear-gradient(45deg,#26313A_25%,#101820_25%,#101820_75%,#26313A_75%)] bg-[length:14px_14px] bg-[position:0_0,7px_7px]">
                      <img src={renderGraphicSvgDataUrl(preset.pngAssetPresetId ?? '', 'png') ?? ''} alt={preset.name} className="aspect-square w-full object-contain" />
                    </div>
                  ))}
                </div>
                <p className="text-[9px] leading-4 text-[#C3AC92]">One transparent vector master per family: laptops, PCs, servers, phones, buildings, teams, developers and commerce. Recolour the SVG after adding it to the Timeline; export PNG when you need a flattened copy.</p>
                <button type="button" onClick={() => { setCategoryFilter('PNG Assets'); setPackLimit(60); setFavoritesOnly(false); onChangeTab('assets'); }}
                  className="w-full rounded bg-[#67462B] px-2 py-1.5 text-[9px] font-semibold text-[#FFF0D8] hover:bg-[#805A38]">
                  Browse all {TRANSPARENT_PNG_CATALOG.length.toLocaleString()} PNG assets
                </button>
              </div>
            </details>
            <details className="group overflow-hidden rounded border border-[#315047] bg-[#121D1B]">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 border-b border-[#263F37] bg-[#172923] px-2.5 py-2 text-[10px] font-semibold text-[#C6E9DA] hover:bg-[#1F3A30]">
                <span>Professional Textures<span className="ml-1.5 text-[9px] font-normal text-[#7DAF9C]">1,000 materials</span></span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#8FBBAA] transition-transform group-open:rotate-180" />
              </summary>
              <div className="space-y-2 p-2">
                <div className="grid grid-cols-4 gap-1">
                  {PROCEDURAL_TEXTURE_CATALOG.slice(0, 4).map((preset) => (
                    <div key={preset.id} className="overflow-hidden rounded border border-[#30483F] bg-[#0C1512]">
                      <img src={renderProceduralTextureDataUrl(preset.texturePresetId ?? '', 96) ?? ''} alt={preset.name} className="aspect-square w-full object-cover" />
                    </div>
                  ))}
                </div>
                <p className="text-[9px] leading-4 text-[#91A99E]">1,000 distinct procedural material variants across stone, marble, granite, wood, metal, leather, fabric, paper, ceramic, brick, glass, ice, water, sand, plaster and distressed surfaces. Preview a texture, then add its generated image layer to the timeline.</p>
                <button type="button" onClick={() => { setCategoryFilter('Textures'); setPackLimit(60); setFavoritesOnly(false); onChangeTab('assets'); }}
                  className="w-full rounded bg-[#245444] px-2 py-1.5 text-[9px] font-semibold text-[#D7F4E8] hover:bg-[#2F6D56]">
                  Browse all {PROCEDURAL_TEXTURE_CATALOG.length.toLocaleString()} textures
                </button>
              </div>
            </details>
          </div>
        )}

        {activeTab === 'effects' && (
          <div className="space-y-1.5">
            <section className="space-y-2 rounded-lg border border-[#5B4A32] bg-[#201B15] p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold text-[#F2D6A6]">Native OpenFX</span>
              </div>
              <button type="button" disabled={nativeOpenFxScanning}
                onClick={() => void scanNativeOpenFxPlugins()}
                className="w-full rounded border border-[#655033] bg-[#312719] px-2.5 py-2 text-[10px] font-semibold text-[#F4D9A9] hover:bg-[#40321F] disabled:opacity-50">
                {nativeOpenFxScanning ? 'Scanning OFX bundles…' : nativeOpenFxFolder ? 'Rescan OpenFX Plug-in Folder' : 'Scan OpenFX Plug-in Folder'}
              </button>
              {nativeOpenFxMessage && <p role="status" className="text-[9px] leading-4 text-[#D7C29F]">{nativeOpenFxMessage}</p>}
              {nativeOpenFxError && <p role="alert" className="text-[9px] leading-4 text-[#FCA5A5]">{nativeOpenFxError}</p>}
              {nativeOpenFxPlugins.map((plugin) => (
                <div key={plugin.identifier + plugin.library} className="space-y-1.5 rounded border border-[#4D402F] bg-[#171511] p-2">
                  <div className="break-all text-[9px] font-semibold text-[#F1E5D2]">{plugin.identifier}</div>
                  <div className="font-mono text-[8px] text-[#B5A48B]">{plugin.api} · API {plugin.apiVersion} · v{plugin.versionMajor}.{plugin.versionMinor}</div>
                  <button type="button"
                    disabled={!selectedClip || ['audio', 'camera', 'light', 'null'].includes(selectedClip.kind)}
                    onClick={() => void enableNativeOpenFxPlugin(plugin)}
                    className="w-full rounded bg-[#72502A] px-2 py-1.5 text-[9px] font-semibold text-white hover:bg-[#8B642F] disabled:cursor-not-allowed disabled:opacity-40">
                    Enable &amp; Add to Selected Clip
                  </button>
                </div>
              ))}
            </section>
            {filteredEffectGroups.map((group) => (
              <details key={group.category} open={q.length > 0}
                className="group overflow-hidden rounded border border-[#2B3441] bg-[#141A22]">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 border-b border-[#252B35] bg-[#192231] px-2.5 py-2 text-[10px] font-semibold text-[#C7D7EA] hover:bg-[#202D3E]">
                  <span>{group.category}<span className="ml-1.5 text-[9px] font-normal text-[#72839A]">{group.items.length}</span></span>
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#8FA7C5] transition-transform group-open:rotate-180" />
                </summary>
                <div className="space-y-1.5 p-1.5">
                  {group.items.map((fx) => {
                    const disabled =
                      !selectedClip ||
                      selectedClip.kind === 'audio' ||
                      selectedClip.kind === 'camera' ||
                      selectedClip.kind === 'light';
                    const previewItem: MotionPresetItem = {
                      id: `core_${fx.type}`, name: fx.name, vendor: 'FX', category: 'Effects',
                      description: fx.description, accentColor: '#8B5CF6', effectType: fx.type,
                    };
                    const expanded = expandedEffectId === fx.type;
                    return (
                      <div
                        key={fx.type}
                        draggable
                        onDragStart={(event) => {
                          event.dataTransfer.setData('application/x-kinetix-effect', fx.type);
                          event.dataTransfer.effectAllowed = 'copy';
                        }}
                        onMouseEnter={() => onPreviewCatalogPreset(previewItem)}
                        onMouseLeave={() => { if (expandedEffectId !== fx.type) onPreviewCatalogPreset(null); }}
                        className={`rounded bg-[#14161A] border transition-colors ${expanded ? 'border-[#8B5CF6]/65 bg-[#171923]' : 'border-[#262B34] hover:border-[#8B5CF6]/50'} ${disabled ? 'opacity-80' : ''}`}
                      >
                        <div className="flex items-stretch gap-1.5 p-2">
                          <button
                            type="button"
                            aria-expanded={expanded}
                            onClick={() => {
                              const next = expanded ? null : fx.type;
                              setExpandedEffectId(next);
                              onPreviewCatalogPreset(next ? previewItem : null);
                            }}
                            className="min-w-0 flex-1 flex items-start gap-2 text-left"
                          >
                            <ChevronDown className={`mt-0.5 h-3.5 w-3.5 shrink-0 text-[#A78BFA] transition-transform ${expanded ? 'rotate-180' : ''}`} />
                            <span className="min-w-0">
                              <span className="block text-[10px] font-medium text-[#E6E8EC]">{fx.name}</span>
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={() => { setExpandedEffectId(null); onPreviewCatalogPreset(null); onApplyEffectToSelected(fx.type); }}
                            aria-label={`Apply ${fx.name}`}
                            title={disabled ? 'Select a compatible visual clip first' : `Apply ${fx.name}`}
                            className="shrink-0 self-start rounded bg-[#28213B] p-1.5 text-[#D8C8FF] hover:bg-[#48346C] disabled:cursor-not-allowed disabled:opacity-35"
                          >
                            <Check className="h-3 w-3" />
                          </button>
                        </div>
                        {expanded && (
                          <div className="flex items-center gap-2 border-t border-[#30283F] p-2">
                            <div
                              draggable
                              onDragStart={(event) => startCoreEffectDrag(event, fx.type)}
                              className="flex min-h-10 flex-1 cursor-grab items-center gap-2 rounded border border-dashed border-[#67518A] bg-[#201A2E] px-2 text-[10px] text-[#E6D8FF] active:cursor-grabbing"
                              title={fx.name}
                            >
                              <Sparkles className="h-4 w-4 shrink-0 text-[#C4B5FD]" />
                              <span className="truncate">{fx.name}</span>
                            </div>
                            <button
                              type="button"
                              disabled={disabled}
                              onClick={() => { setExpandedEffectId(null); onPreviewCatalogPreset(null); onApplyEffectToSelected(fx.type); }}
                              aria-label={`Apply ${fx.name}`}
                              className="rounded bg-[#3A2A5A] p-2 text-white hover:bg-[#513879] disabled:opacity-40"
                            >
                              <Check className="h-3 w-3" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </details>
            ))}
            {filteredAnimationPresets.length > 0 && (
              <details className="group overflow-hidden rounded border border-[#2B3441] bg-[#141A22]">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 border-b border-[#252B35] bg-[#192231] px-2.5 py-2 text-[10px] font-semibold text-[#C7D7EA] hover:bg-[#202D3E]">
                  <span>Animation<span className="ml-1.5 text-[9px] font-normal text-[#72839A]">{filteredAnimationPresets.length}</span></span>
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#8FA7C5] transition-transform group-open:rotate-180" />
                </summary>
                <div className="space-y-1.5 p-2">
                  {filteredAnimationPresets.slice(0, 8).map((preset) => (
                    <div key={preset.id} className="flex items-center gap-2 rounded border border-[#2C3543] bg-[#111720] px-2 py-1.5">
                      <span className="min-w-0 flex-1 truncate text-[10px] text-[#D5DFEC]">{preset.name}</span>
                      <button type="button" disabled={!selectedClip || selectedClip.kind === 'audio' || selectedClip.kind === 'camera' || selectedClip.kind === 'light'}
                        onClick={() => onApplyCatalogPreset(preset)}
                        aria-label={`Apply ${preset.name}`}
                        className="rounded bg-[#243B5A] p-1.5 text-[#C7E0FF] hover:bg-[#31527A] disabled:opacity-40"><Check className="h-3 w-3" /></button>
                    </div>
                  ))}
                  <button type="button" onClick={() => onChangeTab('packs')}
                    className="w-full rounded border border-[#34465D] bg-[#18263A] px-2 py-1.5 text-[9px] font-semibold text-[#B9D4F3] hover:bg-[#223651]">
                    Browse all {filteredAnimationPresets.length} animation presets in Packs
                  </button>
                </div>
              </details>
            )}
            <details className="group overflow-hidden rounded border border-[#2B3A4A] bg-[#141A22]">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 border-b border-[#253241] bg-[#192635] px-2.5 py-2 text-[10px] font-semibold text-[#CDE2F4] hover:bg-[#213449]">
                <span>Audio</span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#8FA7C5] transition-transform group-open:rotate-180" />
              </summary>
              <div className="p-2">
                <button type="button" onClick={() => onChangeTab('audio')} aria-label="Open Audio"
                  className="w-full rounded bg-[#243B55] p-1.5 text-[#D5E8FA] hover:bg-[#315272]">
                  <Sliders className="mx-auto h-3.5 w-3.5" />
                </button>
              </div>
            </details>
            {filteredEffectPresets.length > 0 && (
              <section className="space-y-1.5 border-t border-[#2A323E] pt-3">
                {filteredEffectPresetGroups.map((group) => (
                  <details key={group.category} open={q.length > 0} className="group overflow-hidden rounded border border-[#302A42] bg-[#17151F]">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 border-b border-[#302A42] px-2.5 py-2 text-[10px] font-semibold text-[#D7C8F7]">
                      <span>{group.category}<span className="ml-1.5 text-[9px] font-normal text-[#8E879F]">{group.items.length}</span></span>
                      <ChevronDown className="h-3.5 w-3.5 text-[#9F8BCB] transition-transform group-open:rotate-180" />
                    </summary>
                    <div className="space-y-1 p-1.5">
                      {group.items.map((preset) => {
                        const disabled = !selectedClip || selectedClip.kind === 'audio' || selectedClip.kind === 'camera' || selectedClip.kind === 'light';
                        return (
                          <div key={preset.id} draggable
                            onDragStart={(event) => startCatalogPresetDrag(event, preset)}
                            onMouseEnter={() => onPreviewCatalogPreset(preset)}
                            onMouseLeave={() => onPreviewCatalogPreset(null)}
                            className="flex items-center gap-2 rounded border border-[#302A42] bg-[#111018] p-2 hover:border-[#8B5CF6]/60">
                            <div
                              draggable
                              onDragStart={(event) => startCatalogPresetDrag(event, preset)}
                              className="flex min-h-9 min-w-0 flex-1 cursor-grab items-center gap-2 rounded bg-[#211A2D] px-2 text-[10px] text-[#E6E0F7] active:cursor-grabbing"
                              title={preset.name}
                            >
                              <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#C4B5FD]" />
                              <span className="truncate">{preset.name}</span>
                            </div>
                            <button type="button" disabled={disabled}
                              onClick={() => { onPreviewCatalogPreset(null); onApplyCatalogPreset(preset); }}
                              aria-label={`Apply ${preset.name}`}
                              title={disabled ? 'Select a compatible visual clip first' : preset.name}
                              className="shrink-0 rounded bg-[#3A2A5A] p-1.5 text-white hover:bg-[#513879] disabled:cursor-not-allowed disabled:opacity-35">
                              <Check className="h-3 w-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </details>
                ))}
              </section>
            )}
            <section className="space-y-2 border-t border-[#2A323E] pt-3">
              <div className="flex items-center justify-between gap-2 px-0.5">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-[#B9D4F3]">3D Scene Effects &amp; Tools</span>
                <span className="text-[9px] text-[#8792A4]">{filteredThreeDEffectGroups.reduce((total, group) => total + group.items.length, 0)} tools</span>
              </div>
                            {filteredThreeDEffectGroups.length === 0 ? (
                <div className="rounded border border-dashed border-[#343A46] p-3 text-center text-[10px] text-[#818B9B]">No matching 3D tools.</div>
              ) : filteredThreeDEffectGroups.map((group) => (
                <details key={group.category} className="group overflow-hidden rounded border border-[#2B3441] bg-[#141A22]">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-2 border-b border-[#252B35] bg-[#192231] px-2.5 py-2 text-[10px] font-semibold text-[#C7D7EA] hover:bg-[#202D3E]">
                    <span>{group.category}<span className="ml-1.5 text-[9px] font-normal text-[#72839A]">{group.items.length}</span></span>
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#8FA7C5] transition-transform group-open:rotate-180" />
                  </summary>
                  <div className="divide-y divide-[#252B35]">
                    {group.items.map((item) => (
                      <details key={item.name} className="px-2.5 py-2">
                        <summary className="flex cursor-pointer list-none items-center gap-2">
                          <span className={item.status === 'Available' ? 'shrink-0 rounded bg-[#15372B] px-1.5 py-0.5 text-[8px] font-semibold uppercase text-[#9AE6C1]' : item.status === 'Limited' ? 'shrink-0 rounded bg-[#3A3020] px-1.5 py-0.5 text-[8px] font-semibold uppercase text-[#F0D19A]' : 'shrink-0 rounded bg-[#252A33] px-1.5 py-0.5 text-[8px] font-semibold uppercase text-[#9AA4B2]'}>
                            {item.status}
                          </span>
                          <span className="min-w-0 flex-1 text-[10px] font-medium text-[#E0E6EF]">{item.name}</span>
                          <ChevronDown className="h-3 w-3 shrink-0 text-[#718096]" />
                        </summary>
                      </details>
                    ))}
                  </div>
                </details>
              ))}
            </section>
          </div>
        )}

        {(['packs', 'assets', 'sfx', 'transitions'] as LeftDockTab[]).includes(activeTab) && (
          <div className="space-y-1.5">
            {filteredPacks.length === 0 && (
              <div className="rounded-lg border border-dashed border-[#34445A] bg-[#111720] px-3 py-8 text-center">
                <ImageIcon className="mx-auto mb-2 h-5 w-5 text-[#627C99]" />
                <p className="text-[10px] text-[#A7B8CC]">{activeTab === 'assets' ? 'No assets match this category or search.' : activeTab === 'packs' ? 'No presets match this category or search.' : 'No items found.'}</p>
              </div>
            )}
            {visiblePackGroups.map((group, groupIndex) => (
              <details key={group.category || 'library'} open={q.length > 0 || groupIndex === 0}
                className={group.category ? "group overflow-hidden rounded border border-[#2B3441] bg-[#141A22]" : "space-y-1.5"}>
                {group.category && (
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-2 border-b border-[#252B35] bg-[#192231] px-2.5 py-2 text-[10px] font-semibold text-[#C7D7EA]">
                    <span>{group.category}<span className="ml-1.5 text-[9px] font-normal text-[#72839A]">{group.items.length}</span></span>
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#8FA7C5] transition-transform group-open:rotate-180" />
                  </summary>
                )}
                <div className="space-y-1.5 p-1.5">
                {group.items.map((preset) => {
              const isFavorite = favoriteIds.includes(preset.id);
              const isAsset = isCatalogAsset(preset);
              const needsSelectedClip =
                activeTab !== 'sfx' && !isAsset &&
                preset.category !== '3D Rig' &&
                !['Graphics'].includes(preset.category) &&
                !selectedClip;
              return (
                <div
                  key={preset.id}
                  draggable={activeTab !== 'sfx'}
                  onDragStart={(event) => {
                    if (activeTab === 'sfx') return;
                    startCatalogPresetDrag(event, preset);
                  }}
                  onMouseEnter={() => {
                    if (activeTab !== 'sfx' && !isAsset) onPreviewCatalogPreset(getCatalogDragItem(preset));
                  }}
                  onMouseLeave={() => { if (expandedPresetId !== preset.id) onPreviewCatalogPreset(null); }}
                  title={activeTab === 'sfx' || activeTab === 'transitions' ? undefined : isAsset ? 'Drag to the timeline or add as a new editable layer' : 'Drag onto a timeline clip to apply'}
                  className={`rounded border transition-colors p-2 ${expandedPresetId === preset.id ? 'border-[#3B82F6]/70 bg-[#17202D]' : 'border-[#262B34] bg-[#14161A] hover:border-[#3B82F6]/60'}`}
                >
                  <div className="flex items-start gap-2">
                    <div className="w-1 self-stretch min-h-8 rounded-full shrink-0" style={{ backgroundColor: preset.accentColor }} />
                    <button
                      type="button"
                      aria-expanded={expandedPresetId === preset.id}
                      onClick={() => {
                        const next = expandedPresetId === preset.id ? null : preset.id;
                        setExpandedPresetId(next);
                        onPreviewCatalogPreset(next && activeTab !== 'sfx' && !isAsset ? getCatalogDragItem(preset) : null);
                      }}
                      className="flex min-w-0 flex-1 items-start gap-2 text-left"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate text-[10px] font-medium text-[#E6E8EC]">{preset.name}</span>
                          {(preset.sfxPreset || preset.audioAssetUrl) && <Volume2 className="h-3 w-3 shrink-0 text-[#14B8A6]" aria-label="Includes SFX" />}
                        </span>
                      </span>
                      <ChevronDown className={`mt-0.5 h-3.5 w-3.5 shrink-0 text-[#91A4BA] transition-transform ${expandedPresetId === preset.id ? 'rotate-180' : ''}`} />
                    </button>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <button
                        type="button"
                        onClick={() => toggleFavorite(preset.id)}
                        aria-label={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                        aria-pressed={isFavorite}
                        title={isFavorite ? 'Remove favorite' : 'Save favorite'}
                        className={`rounded p-1 hover:bg-[#292D36] ${isFavorite ? 'text-[#FBBF24]' : 'text-[#687182] hover:text-white'}`}
                      ><Star className={`h-3.5 w-3.5 ${isFavorite ? 'fill-current' : ''}`} /></button>
                      {activeTab === 'assets' && <span className="rounded bg-[#17332F] px-1.5 py-0.5 text-[9px] font-medium text-[#5EEAD4]">ASSET</span>}
                    </div>
                  </div>
                  {expandedPresetId === preset.id && (
                    <div className="ml-3 mt-2 space-y-2 border-t border-[#2B3543] pt-2">
                      <div className="rounded-md border border-[#34445A] bg-[#0F1620] p-2">
                        
                        <div
                          draggable={activeTab !== 'sfx'}
                          onDragStart={(event) => { if (activeTab !== 'sfx') startCatalogPresetDrag(event, preset); }}
                          className="relative flex h-16 cursor-grab items-center justify-center overflow-hidden rounded border border-[#34445A] bg-[radial-gradient(ellipse_at_50%_50%,rgba(59,130,246,0.32),transparent_58%),linear-gradient(120deg,#1C314B,#10151E_50%,#33213B)] active:cursor-grabbing">
                          {preset.texturePresetId ? (
                            <img src={renderProceduralTextureDataUrl(preset.texturePresetId, 128) ?? ''} alt={preset.name + ' texture preview'} className="absolute inset-0 h-full w-full object-cover" />
                          ) : preset.iconPresetId ? (
                            <img src={renderGraphicSvgDataUrl(preset.iconPresetId, 'icon') ?? ''} alt={preset.name + ' transparent icon preview'} className="absolute inset-0 h-full w-full object-contain p-1" />
                          ) : preset.pngAssetPresetId ? (
                            <img src={renderGraphicSvgDataUrl(preset.pngAssetPresetId, 'png') ?? ''} alt={preset.name + ' transparent PNG preview'} className="absolute inset-0 h-full w-full object-contain p-1" />
                          ) : (
                            <>
                              <div className="absolute inset-y-0 left-1/2 w-px bg-white/30" />
                              <div className="absolute left-[18%] top-[28%] h-8 w-8 rounded border border-white/60 bg-[#60A5FA]/35 shadow-[0_0_16px_rgba(96,165,250,0.75)]" />
                              <div className="absolute right-[18%] top-[28%] h-8 w-8 rotate-12 rounded-full border border-white/60 bg-[#C084FC]/35 shadow-[0_0_16px_rgba(192,132,252,0.7)]" />
                              <span className="relative z-10 rounded bg-black/45 px-2 py-1 text-[9px] font-semibold tracking-wide text-white">{preset.name.toUpperCase()}</span>
                            </>
                          )}
                        </div>
                        {activeTab === 'transitions' && (
                          <label className="mt-2 flex items-center justify-between gap-2 text-[10px] text-[#C7D7EA]">
                            <span>Duration</span>
                            <span className="flex items-center gap-1">
                              <input
                                type="number"
                                min="0.05"
                                max="3.5"
                                step="0.05"
                                value={transitionDurationOverrides[preset.id] ?? preset.motionVariant?.duration ?? 0.75}
                                onChange={(event) => {
                                  const value = event.target.value;
                                  setTransitionDurationOverrides((previous) => ({
                                    ...previous,
                                    [preset.id]: value,
                                  }));
                                  const duration = Number(value);
                                  if (value.trim() && Number.isFinite(duration)) {
                                    onPreviewCatalogPreset({
                                      ...preset,
                                      motionVariant: { ...(preset.motionVariant ?? {}), duration: Math.max(0.05, Math.min(3.5, duration)) },
                                    });
                                  }
                                }}
                                aria-label={`${preset.name} duration in seconds`}
                                className="w-16 rounded border border-[#3A4C62] bg-[#182333] px-1.5 py-1 text-right text-[10px] text-white"
                              />
                              <span>s</span>
                            </span>
                          </label>
                        )}
                        {(preset.iconPresetId || preset.pngAssetPresetId) && (
                          <div className="mt-2 space-y-1.5 rounded border border-[#2D4056] bg-[#111A26] p-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[9px] font-semibold text-[#BBD7F7]">Transparent asset export</span>
                              <select
                                aria-label="Graphic PNG export resolution"
                                value={graphicExportSize}
                                onChange={(event) => setGraphicExportSize(Number(event.target.value) === 4096 ? 4096 : 2048)}
                                className="rounded border border-[#3A4C62] bg-[#182333] px-1.5 py-1 text-[9px] text-[#E3EFFC]"
                              >
                                <option value={2048}>2048 × 2048</option>
                                <option value={4096}>4096 × 4096</option>
                              </select>
                            </div>
                            <div className="grid grid-cols-2 gap-1.5">
                              <button
                                type="button"
                                onClick={() => downloadGraphicAsset(preset.iconPresetId ?? preset.pngAssetPresetId!, preset.iconPresetId ? 'icon' : 'png', 'svg', graphicExportSize)}
                                className="rounded bg-[#263B55] px-2 py-1.5 text-[9px] font-semibold text-[#D7E9FF] hover:bg-[#315274]"
                              >Download SVG Vector</button>
                              <button
                                type="button"
                                onClick={() => downloadGraphicAsset(preset.iconPresetId ?? preset.pngAssetPresetId!, preset.iconPresetId ? 'icon' : 'png', 'png', graphicExportSize)}
                                className="rounded bg-[#1D4B43] px-2 py-1.5 text-[9px] font-semibold text-[#D5F8ED] hover:bg-[#276658]"
                              >Download PNG {graphicExportSize.toLocaleString()}</button>
                            </div>
                            <p className="text-[8px] leading-3 text-[#8295AA]">Add to Timeline uses the selected PNG size. SVG remains resolution-independent.</p>
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {activeTab === 'sfx' ? (
                          <>
                            <button type="button" onClick={() => previewSfxPreset(preset)} className="rounded bg-[#1E3332] px-2 py-1 text-[10px] text-[#5EEAD4] hover:bg-[#24504D]">Play SFX</button>
                            <button type="button" onClick={() => addSfxPreset(preset)} className="ml-auto rounded bg-[#26364D] px-2.5 py-1 text-[10px] font-semibold text-[#BFDBFE] hover:bg-[#31517A]">Add to Timeline</button>
                          </>
                        ) : (
                          <>
                            {preset.sfxPreset && <button type="button" onClick={() => onPreviewSfx(preset.sfxPreset!)} className="rounded bg-[#1E3332] px-2 py-1 text-[10px] text-[#5EEAD4] hover:bg-[#24504D]">Play SFX</button>}
                            <button
                              type="button"
                              disabled={needsSelectedClip}
                              onClick={() => { setExpandedPresetId(null); onPreviewCatalogPreset(null); onApplyCatalogPreset(getCatalogDragItem(preset), undefined, graphicExportSize); }}
                              className="ml-auto rounded bg-[#26364D] px-2.5 py-1 text-[10px] font-semibold text-[#BFDBFE] hover:bg-[#31517A] disabled:cursor-not-allowed disabled:opacity-35"
                            >{isAsset ? 'Add to Timeline' : 'Apply Preset'}</button>
                          </>
                        )}
                      </div>
                    </div>
                  )}
                  {!expandedPresetId || expandedPresetId !== preset.id ? (
                    <div className="mt-2 flex items-center gap-1.5 pl-3">
                      {activeTab === 'sfx' ? (
                        <>
                          <button type="button" onClick={() => onPreviewSfx(preset.sfxPreset!)} className="rounded bg-[#1E3332] px-2 py-1 text-[10px] text-[#5EEAD4] hover:bg-[#24504D]">Play</button>
                          <button type="button" onClick={() => onAddSfxToTimeline(preset.sfxPreset!)} className="ml-auto rounded bg-[#26364D] px-2.5 py-1 text-[10px] font-semibold text-[#BFDBFE] hover:bg-[#31517A]">Add to Timeline</button>
                        </>
                      ) : (
                        <>
                          {preset.sfxPreset && <button type="button" onClick={() => onPreviewSfx(preset.sfxPreset!)} className="rounded bg-[#1E3332] px-2 py-1 text-[10px] text-[#5EEAD4] hover:bg-[#24504D]">Play SFX</button>}
                          <button
                            type="button"
                            disabled={needsSelectedClip}
                            onClick={() => { setExpandedPresetId(null); onPreviewCatalogPreset(null); onApplyCatalogPreset(getCatalogDragItem(preset), undefined, graphicExportSize); }}
                            className="ml-auto rounded bg-[#26364D] px-2.5 py-1 text-[10px] font-semibold text-[#BFDBFE] hover:bg-[#31517A] disabled:cursor-not-allowed disabled:opacity-35"
                          >{isAsset ? 'Add to Timeline' : 'Apply'}</button>
                        </>
                      )}
                    </div>
                  ) : null}
                </div>
              );
                })}
                </div>
              </details>
            ))}

            {filteredPacks.length > packLimit && (
              <button
                type="button"
                onClick={() => setPackLimit((n) => n + 80)}
                className="w-full py-1.5 rounded bg-[#232730] hover:bg-[#2C313D] text-[10px] font-medium text-[#93C5FD]"
              >
                Load More Presets ({filteredPacks.length - packLimit} remaining)
              </button>
            )}
          </div>
        )}

        {activeTab === 'color' && (
          <DaVinciColorPanel
            selectedClip={selectedClip}
            playheadTime={playheadTime}
            scopeRefreshKey={`${tracks.map((t) => `${t.id}:${t.visible}:${t.solo}`).join(',')}|${allClips
              .map(
                (c) =>
                  `${c.id}:${c.start}:${c.duration}:${c.transform.x}:${c.transform.y}:${c.transform.opacity}:${c.trackMatte ?? ''}:${c.effects
                    .map((f) => `${f.id}:${f.enabled}:${Object.values(f.params).join(',')}`)
                    .join(';')}`
              )
              .join('|')}`}
            onUpdateColorGrade={onUpdateColorGrade}
            onUpdateColorGraph={onUpdateColorGraph}
          />
        )}

        {activeTab === 'audio' && (
          <FairlightMixerPanel
            tracks={tracks}
            clips={allClips}
            playheadTime={playheadTime}
            onUpdateTrackAudio={onUpdateTrackAudio}
            onToggleTrackFlag={onToggleTrackFlag}
          />
        )}

        {activeTab === 'fusion' && (
          <FusionNodesPanel
            selectedClip={selectedClip}
            onUpdateGraph={onUpdateFusionGraph}
            onAdd3DLayer={onAdd3DLayer}
            onAddEffect={(clipId, fxType) => {
              onApplyEffectToSelected(fxType);
            }}
            onToggleEffect={onToggleEffect}
            onRemoveEffect={onRemoveEffect}
            onToggleMask={onToggleMask}
            onToggleColorGrade={onToggleColorGrade}
            onToggle3D={onToggle3D}
          />
        )}

        {activeTab === 'tracker' && (
          <MotionTrackerPanel
            selectedClip={selectedClip}
            allClips={allClips}
            assets={assets}
            fps={fps}
            compositionWidth={compositionWidth}
            compositionHeight={compositionHeight}
            onUpdateTrackData={onUpdateTrackData}
            onApplyTrackToLayer={onApplyTrackToLayer}
            onApplyCameraTrack={onApplyCameraTrack}
          />
        )}

        {activeTab === 'captions' && (
          <CaptionsPanel
            assets={assets}
            allClips={allClips}
            selectedClip={selectedClip}
            playheadTime={playheadTime}
            onCreateCaptionClip={onCreateCaptionClip}
            onUpdateCaptions={onUpdateCaptions}
            onApplySpeechCuts={onApplySpeechCuts}
          />
        )}

        {activeTab === 'ai' && (
          <div className="space-y-3 p-1">
            <div className="rounded border border-[#2B303A] bg-[#14161A] p-2 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[#D6D9E0]">Optional Gemini API Key</span>
                <span className={`text-[9px] font-semibold ${aiKeySaved ? 'text-[#5EEAD4]' : 'text-[#FBBF24]'}`}>
                  {aiKeySaved ? 'KEY SAVED' : 'NOT CONFIGURED'}
                </span>
              </div>
              {aiKeySaved && !aiKeyEditing ? (
                <div className="flex items-center justify-between rounded bg-[#101B19] border border-[#24564A] px-2.5 py-2">
                  <span className="text-[10px] text-[#9DE5D1]">API key stored · hidden</span>
                  <button type="button" onClick={() => setAiKeyEditing(true)}
                    className="text-[10px] font-semibold text-[#93C5FD] hover:text-white">Change</button>
                </div>
              ) : (
                <>
                  <input
                    id="kinetix-gemini-api-key"
                    type="password"
                    autoComplete="new-password"
                    spellCheck={false}
                    value={aiApiKey}
                    onChange={(event) => setAiApiKey(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        void saveAiApiKey();
                      }
                    }}
                    placeholder="Paste your Google AI Studio API key"
                    aria-label="Gemini API Key"
                    className="w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1.5 text-[11px] text-white placeholder:text-[#6E7685] focus:outline-none focus:border-[#3B82F6]"
                  />
                  <div className="flex items-center gap-1.5">
                    <button type="button" onClick={() => void saveAiApiKey()} disabled={!aiApiKey.trim()}
                      className="flex-1 rounded bg-[#263B58] hover:bg-[#31527A] disabled:opacity-40 px-2 py-1.5 text-[10px] font-semibold text-[#DBEAFE]">
                      Save Key
                    </button>
                    {aiKeySaved && (
                      <button type="button" onClick={() => { setAiApiKey(''); setAiKeyEditing(false); }}
                        className="rounded border border-[#343B49] hover:bg-[#303744] px-2 py-1.5 text-[10px] text-[#C8CDD6]">
                        Cancel
                      </button>
                    )}
                  </div>
                </>
              )}
              {aiKeySaved && (
                <button type="button" onClick={() => void removeAiApiKey()}
                  className="w-full rounded border border-[#4A3035] px-2 py-1 text-[10px] text-[#FCA5A5] hover:bg-[#3A2024]">
                  Remove saved key
                </button>
              )}
              <p className="text-[9px] leading-snug text-[#7F8795]">
                Optional only for separate cloud-based image generation and legacy cloud transcription. Local AI Director editing does not use this key.
                {window.kinetixDesktop ? ' If saved, the key is encrypted on this device.' : ' If saved, the key stays in this browser session.'}
              </p>
            </div>

            {/* Local AI Director Editing */}
            <div className="rounded border border-[#24564A] bg-[#101B19] p-2">
              <div className="text-[10px] font-semibold text-[#9DE5D1]">On-device AI · No API key required</div>
              <p className="mt-1 text-[9px] leading-relaxed text-[#A7B9B2]">
                Uses a small local Qwen model to understand Bangla, Romanized Bangla and English editing instructions.
                The model downloads once on first use (about 1 GB), stays cached on this device, and then runs locally.
                Your prompt and timeline data are not sent to a cloud AI service.
              </p>
            </div>
            {/* Optional Gemini key is retained for separate cloud-only tools such as graphic generation. */}
            <form onSubmit={handleAiSubmit} className="space-y-2">
              <div className="text-xs font-semibold text-[#E6E8EC] flex items-center gap-1.5">
                <Wand2 className="w-3.5 h-3.5 text-[#3B82F6]" />
                <span>Local AI Director &amp; Motion Generator</span>
              </div>
              <textarea
                rows={3}
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                placeholder="বাংলা বা English-এ বলুন: selected clip 3 sec-এ split করো, silence বাদ দাও, color grade করো..."
                aria-label="AI Editing Prompt"
                className="w-full bg-[#111215] border border-[#2B303A] rounded p-2 text-xs text-white placeholder:text-[#6E7685] focus:outline-none focus:border-[#3B82F6] resize-none"
              />
              <button
                type="submit"
                disabled={aiLoading || !aiPrompt.trim()}
                className="w-full flex items-center justify-center gap-1.5 py-1.5 px-3 rounded bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-50 text-xs font-semibold text-white transition-colors"
              >
                {aiLoading ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Working locally...</span>
                  </>
                ) : (
                  <>
                    <Wand2 className="w-3.5 h-3.5" />
                    <span>Run Local AI Edit</span>
                  </>
                )}
              </button>
            </form>

            {aiStatus && (
              <div className="p-2 rounded bg-[#14B8A6]/10 border border-[#14B8A6]/40 text-[11px] text-[#99F6E4]">
                {aiStatus}
              </div>
            )}
            {aiError && (
              <div className="p-2 rounded bg-[#EF4444]/10 border border-[#EF4444]/40 text-[11px] text-[#FCA5A5] flex items-start gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{aiError}</span>
              </div>
            )}

            <div className="space-y-1">
              <div className="text-[11px] text-[#8D95A5] font-medium">
                Quick AI Recipes
              </div>
              {[
                'Add a 3D cyber title "FUTURE CUT" with glow and camera push-in',
                'Apply whip pan blur transition and warm rim spot light',
                'Grade selected clip high-contrast cinema with vignette',
              ].map((recipe) => (
                <button
                  key={recipe}
                  type="button"
                  onClick={() => setAiPrompt(recipe)}
                  className="w-full text-left px-2 py-1.5 rounded bg-[#14161A] hover:bg-[#20242C] border border-[#242831] text-[11px] text-[#C8CDD6] leading-snug"
                >
                  {recipe}
                </button>
              ))}
            </div>

            {/* Quick Motion Creator Curve */}
            <div className="pt-2 border-t border-[#262B34] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#E6E8EC]">
                  Quick Bezier Curve
                </span>
                <span className="font-mono-tabular text-[10px] text-[#60A5FA]">
                  ({x1.toFixed(2)}, {y1.toFixed(2)}, {x2.toFixed(2)}, {y2.toFixed(2)})
                </span>
              </div>

              <div className="bg-[#111215] border border-[#2B303A] rounded p-2 flex flex-col items-center gap-2">
                <div className="w-full flex gap-1">
                  {[
                    { label: 'Expo', val: [0.16, 1, 0.3, 1] as [number, number, number, number] },
                    { label: 'Snap', val: [0.2, 0, 0, 1] as [number, number, number, number] },
                    { label: 'Back', val: [0.34, 1.4, 0.64, 1] as [number, number, number, number] },
                  ].map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => setCurve(p.val)}
                      className="flex-1 py-1 rounded bg-[#232730] hover:bg-[#2C313D] text-[10px] text-[#C8CDD6]"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  disabled={!selectedClip}
                  onClick={() => onApplyMotionCreatorCurve(curve)}
                  className="w-full py-1.5 rounded bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-45 text-[11px] font-semibold text-white transition-colors"
                >
                  Apply Curve to Selected Keyframes
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
