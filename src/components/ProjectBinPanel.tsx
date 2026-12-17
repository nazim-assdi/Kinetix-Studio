import React, { useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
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
  Download,
  FileUp,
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
import { LEATHER_TEXTURE_COUNT, LEATHER_TEXTURE_PRESET_IDS, PROCEDURAL_TEXTURE_CATALOG } from '../data/textureLibrary';
import { GRAPHIC_ICON_CATALOG, GRADIENT_ARTWORK_CATALOG, renderGraphicPngDataUrl, renderGraphicSvgDataUrl } from '../data/graphicAssetLibrary';
import { createKinetixPresetPack, parseKinetixPresetPack, readInstalledKinetixPresetPacks, type InstalledKinetixPresetPack } from '../engine/presetPacks';

export type { LeftDockTab } from '../types/editor';

const LIBRARY_CATALOG_ITEMS = MEGA_CATALOG.filter((item) => item.category !== 'Effects' && item.category !== 'Transition');
const isCatalogAsset = (item: (typeof LIBRARY_CATALOG_ITEMS)[number]) =>
  Boolean(item.assetTemplate || item.assetTemplates?.length || item.texturePresetId || item.iconPresetId || item.pngAssetPresetId);
const ASSET_LIBRARY_ITEMS = LIBRARY_CATALOG_ITEMS.filter(isCatalogAsset);
const ASSET_SUBCATEGORY_OPTIONS = Array.from(new Set(ASSET_LIBRARY_ITEMS.map((item) => item.assetSubcategory).filter((value): value is string => Boolean(value)))).sort((a, b) => a.localeCompare(b));
const PRESET_LIBRARY_ITEMS = LIBRARY_CATALOG_ITEMS.filter((item) => !isCatalogAsset(item));
type LibraryAssetCollection = { id: string; name: string; assetIds: string[] };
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
  onApplyPaperEdit: (clipId: string, cues: Array<{ id: string; start: number; end: number; text: string }>) => void;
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
  onApplyPaperEdit,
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
  const [customPresetPacks, setCustomPresetPacks] = useState<InstalledKinetixPresetPack[]>(() => {
    try { return readInstalledKinetixPresetPacks(window.localStorage.getItem('kinetix_custom_preset_packs_v1')); }
    catch { return []; }
  });
  const [presetPackMessage, setPresetPackMessage] = useState('');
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
  const [motionVariantOverrides, setMotionVariantOverrides] = useState<Record<string, Partial<NonNullable<MotionPresetItem['motionVariant']>>>>({});
  const [graphicExportSize, setGraphicExportSize] = useState<2048 | 4096>(2048);
  const libraryExportBatchLimit = graphicExportSize === 4096 ? 8 : 20;
  const [selectedLibraryAssetIds, setSelectedLibraryAssetIds] = useState<string[]>([]);
  const [assetCollections, setAssetCollections] = useState<LibraryAssetCollection[]>(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem('kinetix_asset_collections_v1') || '[]');
      return Array.isArray(saved)
        ? saved.filter((item): item is LibraryAssetCollection =>
            Boolean(item && typeof item.id === 'string' && typeof item.name === 'string' &&
              Array.isArray(item.assetIds) && item.assetIds.every((id: unknown) => typeof id === 'string')))
        : [];
    } catch {
      return [];
    }
  });
  const [collectionNameDraft, setCollectionNameDraft] = useState('');
  const [collectionFilter, setCollectionFilter] = useState('all');
  const [assetSubcategoryFilter, setAssetSubcategoryFilter] = useState('All');
  const [assetFamilyFilter, setAssetFamilyFilter] = useState<'All' | 'Leather'>('All');
  const [libraryExporting, setLibraryExporting] = useState(false);
  const [libraryExportStatus, setLibraryExportStatus] = useState('');
  const [recordedSfxPresets, setRecordedSfxPresets] = useState<MotionPresetItem[]>([]);
  const [sfxSourceFilter, setSfxSourceFilter] = useState<'All' | 'Recorded' | 'Procedural'>('All');
  const [recentLibraryIds, setRecentLibraryIds] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem('kinetix_library_recent_v1') || '[]');
      return Array.isArray(saved) ? saved.filter((item): item is string => typeof item === 'string') : [];
    } catch {
      return [];
    }
  });
  const [favoriteIds, setFavoriteIds] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem('kinetix_library_favorites_v1') || '[]');
      return Array.isArray(saved) ? saved.filter((item): item is string => typeof item === 'string') : [];
    } catch {
      return [];
    }
  });
  const [sortMode, setSortMode] = useState<'catalog' | 'name' | 'favorites' | 'recent'>('catalog');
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
  const presetPackInputRef = useRef<HTMLInputElement>(null);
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
    try {
      window.localStorage.setItem('kinetix_asset_collections_v1', JSON.stringify(assetCollections));
    } catch {
      // Collections remain available for this session if browser storage is unavailable.
    }
  }, [assetCollections]);

  useEffect(() => {
    try { window.localStorage.setItem('kinetix_custom_preset_packs_v1', JSON.stringify(customPresetPacks)); }
    catch { setPresetPackMessage('Preset storage is full. Export a pack and remove unused packs to free space.'); }
  }, [customPresetPacks]);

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
          id: 'recorded-sfx-' + asset.id,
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
  const enabledCustomPresetItems = customPresetPacks.filter((pack) => pack.enabled).flatMap((pack) => pack.presets);
  const selectedTextProps = selectedClip?.kind === 'text' ? selectedClip.textProps ?? null : null;
  const filteredEffects = (() => {
    const items = EFFECT_LIBRARY.filter((effect) =>
      (!favoritesOnly || favoriteIds.includes('core_' + effect.type)) &&
      (effect.name.toLowerCase().includes(q) || effect.category.toLowerCase().includes(q))
    );
    if (sortMode === 'name') return items.sort((a, b) => a.name.localeCompare(b.name));
    if (sortMode === 'favorites') return items.sort((a, b) =>
      Number(favoriteIds.includes('core_' + b.type)) - Number(favoriteIds.includes('core_' + a.type)) || a.name.localeCompare(b.name)
    );
    if (sortMode === 'recent') {
      const recency = new Map<string, number>(recentLibraryIds.map((id, index) => [id, index] as const));
      return items.sort((a, b) =>
        (recency.get('core_' + a.type) ?? Number.MAX_SAFE_INTEGER) - (recency.get('core_' + b.type) ?? Number.MAX_SAFE_INTEGER) ||
        a.name.localeCompare(b.name)
      );
    }
    return items;
  })();
  const filteredEffectGroups = EFFECT_CATEGORY_ORDER
    .map((category) => ({ category, items: filteredEffects.filter((effect) => effect.category === category) }))
    .filter((group) => group.items.length > 0);
  const filteredEffectPresets = (() => {
    const source = [...SHADER_EFFECT_PRESET_ITEMS, ...enabledCustomPresetItems.filter((item) => item.category === 'Effects' && Boolean(item.effectType))];
    const items = source.filter((item) =>
      (!favoritesOnly || favoriteIds.includes(item.id)) &&
      (!q || [item.name, item.description, item.effectType ?? ''].join(' ').toLowerCase().includes(q))
    );
    if (sortMode === 'name') return items.sort((a, b) => a.name.localeCompare(b.name));
    if (sortMode === 'favorites') return items.sort((a, b) =>
      Number(favoriteIds.includes(b.id)) - Number(favoriteIds.includes(a.id)) || a.name.localeCompare(b.name)
    );
    if (sortMode === 'recent') {
      const recency = new Map<string, number>(recentLibraryIds.map((id, index) => [id, index] as const));
      return items.sort((a, b) =>
        (recency.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (recency.get(b.id) ?? Number.MAX_SAFE_INTEGER) ||
        a.name.localeCompare(b.name)
      );
    }
    return items;
  })();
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

  const recordLibraryUse = (id: string) => {
    setRecentLibraryIds((current) => {
      const next = [id, ...current.filter((item) => item !== id)].slice(0, 120);
      try { window.localStorage.setItem('kinetix_library_recent_v1', JSON.stringify(next)); } catch { /* session ordering still works */ }
      return next;
    });
  };

  const toggleLibraryAssetSelection = (assetId: string) => {
    setSelectedLibraryAssetIds((current) =>
      current.includes(assetId) ? current.filter((id) => id !== assetId) : [...current, assetId]
    );
  };

  const createAssetCollection = () => {
    const name = collectionNameDraft.trim().slice(0, 48);
    if (!name) return;
    const id = window.crypto?.randomUUID?.() ?? ('asset-collection-' + Date.now().toString(36));
    setAssetCollections((current) => [...current, { id, name, assetIds: [...selectedLibraryAssetIds] }]);
    setCollectionFilter(id);
    setCollectionNameDraft('');
  };

  const addSelectedAssetsToCollection = () => {
    if (collectionFilter === 'all' || selectedLibraryAssetIds.length === 0) return;
    setAssetCollections((current) => current.map((collection) =>
      collection.id === collectionFilter
        ? { ...collection, assetIds: Array.from(new Set([...collection.assetIds, ...selectedLibraryAssetIds])) }
        : collection
    ));
  };

  const deleteActiveAssetCollection = () => {
    if (collectionFilter === 'all') return;
    setAssetCollections((current) => current.filter((collection) => collection.id !== collectionFilter));
    setCollectionFilter('all');
  };

  const exportSelectedLibraryAssets = async () => {
    const selected = ASSET_LIBRARY_ITEMS.filter((item) => selectedLibraryAssetIds.includes(item.id));
    const exportable = selected.filter((item) => Boolean(item.iconPresetId || item.pngAssetPresetId || item.texturePresetId));
    if (exportable.length === 0) {
      setLibraryExportStatus('Select graphic, gradient-artwork or texture assets to export.');
      return;
    }
    if (exportable.length > libraryExportBatchLimit) {
      setLibraryExportStatus('At this resolution, export up to ' + libraryExportBatchLimit + ' assets per ZIP.');
      return;
    }

    setLibraryExporting(true);
    setLibraryExportStatus('Preparing ' + exportable.length + ' assets…');
    try {
      const zip = new JSZip();
      const manifest: Array<{ id: string; name: string; category: string; files: string[] }> = [];
      let completed = 0;
      for (const item of exportable) {
        const safeName = item.name.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || item.id;
        const folder = item.category.replace(/[^a-zA-Z0-9_-]+/g, '-').toLowerCase();
        const files: string[] = [];
        if (item.iconPresetId || item.pngAssetPresetId) {
          const presetId = item.iconPresetId ?? item.pngAssetPresetId!;
          const kind = item.iconPresetId ? 'icon' : 'png';
          const svgUrl = renderGraphicSvgDataUrl(presetId, kind);
          const pngUrl = renderGraphicPngDataUrl(presetId, graphicExportSize, kind);
          if (svgUrl) {
            const svg = await (await fetch(svgUrl)).text();
            const path = folder + '/' + safeName + '.svg';
            zip.file(path, svg);
            files.push(path);
          }
          if (pngUrl) {
            const png = await (await fetch(pngUrl)).blob();
            const path = folder + '/' + safeName + '.png';
            zip.file(path, png);
            files.push(path);
          }
        } else if (item.texturePresetId) {
          const textureUrl = renderProceduralTextureDataUrl(item.texturePresetId, graphicExportSize);
          if (textureUrl) {
            const texture = await (await fetch(textureUrl)).blob();
            const extension = texture.type === 'image/jpeg' ? 'jpg' : 'png';
            const path = folder + '/' + safeName + '.' + extension;
            zip.file(path, texture);
            files.push(path);
          }
        }
        manifest.push({ id: item.id, name: item.name, category: item.category, files });
        completed += 1;
        setLibraryExportStatus('Rendering ' + completed + '/' + exportable.length + '…');
      }
      zip.file('manifest.json', JSON.stringify({
        title: 'Kinetix selected Library assets',
        resolution: graphicExportSize,
        count: manifest.length,
        assets: manifest,
      }, null, 2));
      const archive = await zip.generateAsync({ type: 'blob' }, (metadata) => {
        setLibraryExportStatus('Packing ZIP ' + Math.round(metadata.percent) + '%…');
      });
      const url = URL.createObjectURL(archive);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'Kinetix-Selected-Assets.zip';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      setLibraryExportStatus('Exported ' + manifest.length + ' assets to ZIP.');
    } catch (error) {
      setLibraryExportStatus(error instanceof Error ? error.message : 'Could not export selected assets.');
    } finally {
      setLibraryExporting(false);
    }
  };

  const previewSfxPreset = (preset: MotionPresetItem) => {
    recordLibraryUse(preset.id);
    if (preset.audioAssetUrl) onPreviewRecordedSfx?.(preset.audioAssetUrl);
    else if (preset.sfxPreset) onPreviewSfx(preset.sfxPreset);
  };
  const addSfxPreset = (preset: MotionPresetItem) => {
    recordLibraryUse(preset.id);
    if (preset.audioAssetUrl) onAddRecordedSfxToTimeline?.(preset);
    else if (preset.sfxPreset) onAddSfxToTimeline(preset.sfxPreset);
  };

  const downloadPresetPack = async (packDocument: ReturnType<typeof createKinetixPresetPack>) => {
    const archive = new JSZip();
    archive.file('manifest.json', JSON.stringify(packDocument, null, 2));
    archive.file('README.txt', 'Kinetix Studio preset pack\\n\\nImport from the Presets tab. Only native JSON preset data is loaded; no scripts or executable plug-ins are included.');
    const blob = await archive.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = packDocument.pack.id + '.kxtpack';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
  };

  const handleImportPresetPacks = async (files?: FileList | File[]) => {
    const selectedFiles = Array.from(files ?? []);
    if (selectedFiles.length === 0) return;
    if (selectedFiles.length > 20) {
      setPresetPackMessage('Select no more than 20 preset packs at a time.');
      if (presetPackInputRef.current) presetPackInputRef.current.value = '';
      return;
    }
    setPresetPackMessage('');
    try {
      if (selectedFiles.reduce((sum, file) => sum + file.size, 0) > 24 * 1024 * 1024) {
        throw new Error('Select no more than 24 MB of preset packs at a time.');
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
            const size = (manifestFile as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0;
            if (size > 8 * 1024 * 1024) throw new Error('Manifest is too large.');
            manifestText = await manifestFile.async('string');
          } else {
            manifestText = await file.text();
          }
          const parsed = parseKinetixPresetPack(manifestText);
          imported.push({ ...parsed.pack, presets: parsed.presets, enabled: true });
        } catch (error) {
          failures.push(file.name + ': ' + (error instanceof Error ? error.message : 'invalid pack'));
        }
      }
      if (imported.length) {
        setCustomPresetPacks((current) => [
          ...imported.reverse(),
          ...current.filter((existing) => !imported.some((pack) => pack.id === existing.id)),
        ].slice(0, 100));
        setFavoritesOnly(false);
        setCategoryFilter('All');
        setPackLimit(60);
      }
      const totalPresets = imported.reduce((sum, pack) => sum + pack.presets.length, 0);
      setPresetPackMessage(
        imported.length
          ? 'Installed ' + imported.length + ' pack(s) · ' + totalPresets + ' presets.' + (failures.length ? ' ' + failures.length + ' file(s) skipped.' : '')
          : 'No packs installed. ' + failures.join(' · ')
      );
    } catch (error) {
      setPresetPackMessage(error instanceof Error ? error.message : 'Could not read the selected preset pack files.');
    } finally {
      if (presetPackInputRef.current) presetPackInputRef.current.value = '';
    }
  };

  const exportVisiblePresetPack = async () => {
    const name = window.prompt('Name this Kinetix preset pack', 'My Motion Pack');
    if (!name?.trim()) return;
    try {
      const packDocument = createKinetixPresetPack(name.trim(), filteredPacks.slice(0, 500));
      await downloadPresetPack(packDocument);
      setPresetPackMessage('Exported ' + packDocument.pack.name + ' · ' + packDocument.presets.length + ' presets.');
    } catch (error) {
      setPresetPackMessage(error instanceof Error ? error.message : 'Could not export visible presets.');
    }
  };

  const exportInstalledPresetPack = async (pack: InstalledKinetixPresetPack) => {
    try {
      const packDocument = createKinetixPresetPack(pack.name, pack.presets, pack.description, pack.author);
      await downloadPresetPack(packDocument);
      setPresetPackMessage('Exported ' + pack.name + '.');
    } catch (error) {
      setPresetPackMessage(error instanceof Error ? error.message : 'Could not export this preset pack.');
    }
  };

  const filteredPacks = useMemo(() => {
    const customItems = enabledCustomPresetItems;
    const customAssets = customItems.filter(isCatalogAsset);
    const customTransitions = customItems.filter((item) => item.category === 'Transition');
    const customEffects = customItems.filter((item) => item.category === 'Effects' && Boolean(item.effectType));
    const customSounds = customItems.filter((item) => Boolean(item.sfxPreset));
    const customPresets = customItems.filter((item) => item.category !== 'Effects' && item.category !== 'Transition' && !isCatalogAsset(item));
    const source = activeTab === 'sfx'
      ? [...SFX_LIBRARY, ...recordedSfxPresets, ...customSounds]
      : activeTab === 'transitions'
        ? [...TRANSITION_LIBRARY_ITEMS, ...customTransitions]
        : activeTab === 'assets'
          ? [...ASSET_LIBRARY_ITEMS, ...customAssets]
          : activeTab === 'effects'
            ? customEffects
            : activeTab === 'packs'
              ? [...PRESET_LIBRARY_ITEMS, ...customPresets]
              : PRESET_LIBRARY_ITEMS;
    const filtered = source.filter(
      (p) =>
        (activeTab !== 'sfx' || Boolean(p.sfxPreset || p.audioAssetUrl)) &&
        (activeTab !== 'sfx' || sfxSourceFilter === 'All' ||
          (sfxSourceFilter === 'Recorded' ? Boolean(p.audioAssetUrl) : Boolean(p.sfxPreset))) &&
        (vendorFilter === 'All' || p.vendor === vendorFilter) &&
        (activeTab !== 'packs' && activeTab !== 'assets' || categoryFilter === 'All' || p.category === categoryFilter) &&
        (activeTab !== 'assets' || assetSubcategoryFilter === 'All' || p.assetSubcategory === assetSubcategoryFilter) &&
        (activeTab !== 'assets' || categoryFilter !== 'Textures' || assetFamilyFilter !== 'Leather' || Boolean(p.texturePresetId && LEATHER_TEXTURE_PRESET_IDS.has(p.texturePresetId))) &&
        (activeTab !== 'assets' || collectionFilter === 'all' ||
          Boolean(assetCollections.find((collection) => collection.id === collectionFilter)?.assetIds.includes(p.id))) &&
        (!favoritesOnly || favoriteIds.includes(p.id)) &&
        (!q ||
          p.name.toLowerCase().includes(q) ||
          p.vendor.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q) ||
          (p.assetSubcategory ?? '').toLowerCase().includes(q))
    );
    if (sortMode === 'name') return filtered.sort((a, b) => a.name.localeCompare(b.name));
    if (sortMode === 'favorites') return filtered.sort((a, b) =>
      Number(favoriteIds.includes(b.id)) - Number(favoriteIds.includes(a.id)) || a.name.localeCompare(b.name)
    );
    if (sortMode === 'recent') {
      const recency = new Map<string, number>(recentLibraryIds.map((id, index) => [id, index] as const));
      return filtered.sort((a, b) =>
        (recency.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (recency.get(b.id) ?? Number.MAX_SAFE_INTEGER) ||
        a.name.localeCompare(b.name)
      );
    }
    return filtered;
  }, [vendorFilter, categoryFilter, q, activeTab, favoritesOnly, favoriteIds, sortMode, recordedSfxPresets, sfxSourceFilter, recentLibraryIds, collectionFilter, assetCollections, assetSubcategoryFilter, assetFamilyFilter, enabledCustomPresetItems]);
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
    if (activeTab !== 'packs' && activeTab !== 'transitions' && activeTab !== 'assets') {
      return [{ category: '', items: visible }];
    }
    const grouped = new Map<string, MotionPresetItem[]>();
    visible.forEach((item) => {
      const category = activeTab === 'transitions'
        ? getTransitionLibraryCategory(item)
        : activeTab === 'assets' && item.category === 'PNG Assets'
          ? 'Zigzag Gradient Textures'
          : item.category;
      const group = grouped.get(category) ?? [];
      group.push(item);
      grouped.set(category, group);
    });
    return Array.from(grouped, ([category, items]) => ({ category, items }));
  })();
  const getCatalogDragItem = (item: MotionPresetItem): MotionPresetItem => {
    const overrides = motionVariantOverrides[item.id] ?? {};
    const rawDuration = transitionDurationOverrides[item.id];
    const entered = rawDuration?.trim() ? Number(rawDuration) : Number.NaN;
    if (item.category !== 'Transition' && Object.keys(overrides).length === 0) return item;
    const duration = Number.isFinite(entered) ? Math.max(0.05, Math.min(3.5, entered)) : undefined;
    return {
      ...item,
      motionVariant: {
        ...(item.motionVariant ?? {}),
        ...overrides,
        ...(item.category === 'Transition' ? { duration: duration ?? item.motionVariant?.duration ?? 0.75 } : {}),
      },
    };
  };

  const updatePresetMotionVariant = (item: MotionPresetItem, patch: Partial<NonNullable<MotionPresetItem['motionVariant']>>) => {
    const nextVariant = { ...(getCatalogDragItem(item).motionVariant ?? {}), ...patch };
    setMotionVariantOverrides((current) => ({ ...current, [item.id]: { ...(current[item.id] ?? {}), ...patch } }));
    onPreviewCatalogPreset({ ...item, motionVariant: nextVariant });
  };
  const startCatalogPresetDrag = (event: React.DragEvent<HTMLElement>, item: MotionPresetItem) => {
    const payload = getCatalogDragItem(item);
    recordLibraryUse(item.id);
    event.dataTransfer.setData('application/x-kinetix-preset', JSON.stringify(payload));
    if (payload.category === 'Transition') event.dataTransfer.setData('application/x-kinetix-transition', 'true');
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
      data-library-tab={activeTab}
      style={{ width: panelWidth }}
      className="kinetix-library-shell shrink-0 h-full w-full bg-gradient-to-b from-[#171E28] via-[#141B25] to-[#111720] border-x border-[#303A49] shadow-[0_8px_28px_rgba(0,0,0,0.22)] flex flex-col min-h-0"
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
        className="kinetix-library-tabbar grid grid-cols-6 border-b border-[#29384A] px-1.5 pt-1.5 pb-1 gap-1 bg-[#101720] cursor-grab"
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
            className={`kinetix-library-tab flex flex-col items-center justify-center gap-0.5 px-0.5 py-1.5 text-[9px] font-medium rounded-lg border transition-colors whitespace-nowrap ${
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
        <div className="kinetix-library-search p-2.5 border-b border-[#273447] flex flex-col gap-2">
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
              className="w-full bg-[#0B121B] border border-[#34465D] rounded-lg pl-8 pr-2.5 py-2 text-[10px] text-[#E6E8EC] placeholder:text-[#78899F] focus:outline-none focus:border-[#79AFFF] focus:ring-2 focus:ring-[#3B82F6]/15"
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

          {(['packs', 'assets', 'transitions', 'sfx', 'effects'] as LeftDockTab[]).includes(activeTab) && (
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
              {activeTab === 'packs' && (
                <details className="group overflow-hidden rounded-xl border border-[#315078] bg-gradient-to-b from-[#17263A] to-[#111A27]">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-2 border-b border-[#2C4260] bg-[#1B2E46] px-2.5 py-2 text-[10px] font-semibold text-[#D4E6FC]">
                    <span className="flex items-center gap-1.5"><Package className="h-3.5 w-3.5 text-[#93C5FD]" /> Preset Pack Manager <span className="text-[9px] font-normal text-[#93AFCB]">{customPresetPacks.length} installed</span></span>
                    <ChevronDown className="h-3.5 w-3.5 text-[#8FA7C5] transition-transform group-open:rotate-180" />
                  </summary>
                  <div className="space-y-2 p-2">
                    <input ref={presetPackInputRef} type="file" accept=".kxtpack,.zip,.json,application/json,application/zip" className="hidden" multiple onChange={(event) => void handleImportPresetPacks(event.target.files ?? undefined)} />
                    <div className="grid grid-cols-2 gap-1.5">
                      <button type="button" onClick={() => presetPackInputRef.current?.click()} className="flex items-center justify-center gap-1.5 rounded-lg border border-[#385B82] bg-[#213B59] px-2 py-2 text-[9px] font-semibold text-[#D9EAFE] hover:bg-[#2A4B70]"><FileUp className="h-3.5 w-3.5" /> Import .kxtpack</button>
                      <button type="button" disabled={filteredPacks.length === 0} onClick={() => void exportVisiblePresetPack()} className="flex items-center justify-center gap-1.5 rounded-lg border border-[#31584E] bg-[#1B3B34] px-2 py-2 text-[9px] font-semibold text-[#C9F3E4] hover:bg-[#245245] disabled:opacity-40"><Download className="h-3.5 w-3.5" /> Export Results</button>
                    </div>
                    <div className="flex items-center justify-between text-[9px] text-[#91A7C1]"><span>Kinetix library</span><span>{PRESET_LIBRARY_ITEMS.length.toLocaleString()} built-in presets</span></div>
                    {customPresetPacks.length === 0 ? (
                      <p className="rounded-lg border border-dashed border-[#344B65] bg-[#111B29] px-2.5 py-3 text-center text-[9px] leading-4 text-[#90A2B8]">Import a Kinetix .kxtpack to install your own motion, transition, effect and graphic collections.</p>
                    ) : (
                      <div className="space-y-1.5">
                        {customPresetPacks.map((pack) => (
                          <div key={pack.id} className="flex items-center gap-2 rounded-lg border border-[#2D4058] bg-[#111B29] p-2">
                            <input type="checkbox" checked={pack.enabled} aria-label={'Enable ' + pack.name} onChange={(event) => setCustomPresetPacks((current) => current.map((item) => item.id === pack.id ? { ...item, enabled: event.target.checked } : item))} className="h-3.5 w-3.5 shrink-0 accent-[#60A5FA]" />
                            <span className="min-w-0 flex-1"><span className="block truncate text-[9px] font-semibold text-[#DFEAF8]">{pack.name}</span><span className="block text-[8px] text-[#8399B5]">{pack.presets.length} presets · {pack.author}</span></span>
                            <button type="button" title="Export pack" aria-label={'Export ' + pack.name} onClick={() => void exportInstalledPresetPack(pack)} className="rounded p-1.5 text-[#9FC6EE] hover:bg-[#203750] hover:text-white"><Download className="h-3 w-3" /></button>
                            <button type="button" title="Uninstall pack" aria-label={'Uninstall ' + pack.name} onClick={() => setCustomPresetPacks((current) => current.filter((item) => item.id !== pack.id))} className="rounded p-1.5 text-[#B88E96] hover:bg-[#3A232B] hover:text-[#FCA5A5]"><Trash2 className="h-3 w-3" /></button>
                          </div>
                        ))}
                      </div>
                    )}
                    {presetPackMessage && <p role="status" className="rounded bg-[#101B29] px-2 py-1.5 text-[9px] leading-4 text-[#A9C8E8]">{presetPackMessage}</p>}
                    <p className="text-[8px] leading-3.5 text-[#71869F]">Kinetix-native JSON only · no external scripts or executable plug-ins are run.</p>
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
                  onChange={(e) => setSortMode(e.target.value as 'catalog' | 'name' | 'favorites' | 'recent')}
                  className="flex-1 min-w-0 bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-[10px] text-[#C8CDD6]"
                >
                  <option value="catalog">Catalog Order</option>
                  <option value="name">Name A–Z</option>
                  <option value="favorites">Favorites First</option>
                  <option value="recent">Recently Used</option>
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

              {activeTab === 'sfx' && (
                <div className="flex items-center gap-1 rounded border border-[#262B34] bg-[#111215] p-1">
                  {(['All', 'Recorded', 'Procedural'] as const).map((source) => (
                    <button key={source} type="button" onClick={() => { setSfxSourceFilter(source); setPackLimit(60); }}
                      aria-pressed={sfxSourceFilter === source}
                      className={`flex-1 rounded px-2 py-1 text-[9px] font-semibold ${sfxSourceFilter === source ? 'bg-[#1D3C3A] text-[#9CE6D8]' : 'text-[#8797A9] hover:text-white'}`}>
                      {source}
                    </button>
                  ))}
                </div>
              )}
              {(activeTab === 'packs' || activeTab === 'assets') && <select
                aria-label={activeTab === 'assets' ? 'Filter Asset Category' : 'Filter Preset Category'}
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value as 'All' | PresetCategory);
                  setAssetSubcategoryFilter('All');
                  setAssetFamilyFilter('All');
                }}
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
                <option value="Icon Sets">Vector Icons · 1,000 unique designs</option>
                <option value="PNG Assets">Zigzag Gradient Artwork · 1,000 unique designs</option>
                <option value="Shapes">Vector Shapes</option>
                <option value="Backgrounds">Backgrounds &amp; Solids</option>
                <option value="Particles">Particles &amp; Atmosphere</option>
                <option value="Visualizers">Audio Visualizers</option>
                <option value="Animation">Motion Animations</option>
                <option value="Color LUT">Color Looks &amp; LUTs</option>
                <option value="Graphics">Graphics &amp; Motion Packs</option>
                <option value="3D Rig">3D Camera &amp; Light Rigs</option>
              </select>}
              {activeTab === 'assets' && (
                <select
                  aria-label="Filter Asset Subject"
                  value={assetSubcategoryFilter}
                  onChange={(event) => { setAssetSubcategoryFilter(event.target.value); setAssetFamilyFilter('All'); setPackLimit(60); }}
                  className="w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-[10px] text-[#C8CDD6] focus:outline-none"
                >
                  <option value="All">All subject topics ({ASSET_SUBCATEGORY_OPTIONS.length})</option>
                  {ASSET_SUBCATEGORY_OPTIONS.map((topic) => <option key={topic} value={topic}>{topic}</option>)}
                </select>
              )}
              {activeTab === 'assets' && categoryFilter === 'Textures' && (
                <select aria-label="Filter Texture Family" value={assetFamilyFilter}
                  onChange={(event) => { setAssetFamilyFilter(event.target.value as 'All' | 'Leather'); setPackLimit(60); }}
                  className="w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-[10px] text-[#C8CDD6] focus:outline-none">
                  <option value="All">All Materials ({PROCEDURAL_TEXTURE_CATALOG.length.toLocaleString()})</option>
                  <option value="Leather">Leather Textures ({LEATHER_TEXTURE_COUNT.toLocaleString()})</option>
                </select>
              )}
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
                <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#A9B8D0]">Font Browser</div>
                <span className="rounded-full border border-[#3A4A60] bg-[#202B3B] px-2 py-0.5 text-[10px] font-mono-tabular text-[#BBD4F5]">{systemFonts.length} fonts</span>
              </div>
              {selectedTextProps ? (
                <div className="mt-3 rounded-lg border border-[#35445A] bg-[#0E1219] px-3 py-3">
                  <div className="text-[10px] text-[#8493A8]">Selected typeface</div>
                  <div className="mt-2 truncate text-xl text-[#F0F4FA]" style={{ fontFamily: selectedTextProps.fontFamily ?? 'Arial, sans-serif' }}>Aa Bb 123</div>
                  <div className="mt-1 truncate text-[10px] text-[#9BAAC0]">{selectedTextProps.fontFamily ?? 'Arial'}</div>
                </div>
              ) : (
                <div className="mt-3 rounded-lg border border-dashed border-[#3B4554] bg-[#111720] px-3 py-4 text-center text-[11px] text-[#9BA8BA]">
                  Select a text layer to browse and apply installed fonts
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
              <p className="mt-1.5 text-[9px] leading-4 text-[#98ABC2]">Graphics, vector icons, opaque zigzag-gradient artwork, textures and reusable visual assets live here—separate from the Effects library.</p>
              <p className="mt-2 rounded border border-[#344A63] bg-[#142236] px-2.5 py-2 text-[9px] leading-4 text-[#BBD7F5]">
                Import GLB, GLTF, OBJ or FBX models into the Project Bin, add them to the Timeline, then choose View → Orbit 3D in the Preview Monitor.
              </p>
              <div className="mt-3 space-y-2 rounded-lg border border-[#334B68] bg-[#111C2A] p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-semibold text-[#C5DDF8]">Custom Collections</span>
                  <span className="text-[9px] text-[#829AB7]">{assetCollections.length} saved</span>
                </div>
                <div className="flex gap-1.5">
                  <select
                    aria-label="Filter by custom asset collection"
                    value={collectionFilter}
                    onChange={(event) => setCollectionFilter(event.target.value)}
                    className="min-w-0 flex-1 rounded border border-[#344A63] bg-[#17263A] px-2 py-1.5 text-[9px] text-[#DCEBFA]"
                  >
                    <option value="all">All Library Assets</option>
                    {assetCollections.map((collection) => (
                      <option key={collection.id} value={collection.id}>{collection.name} ({collection.assetIds.length})</option>
                    ))}
                  </select>
                  {collectionFilter !== 'all' && (
                    <button type="button" onClick={deleteActiveAssetCollection} title="Delete collection"
                      className="rounded border border-[#68404A] bg-[#321E29] px-2 text-[#F0A7B5] hover:bg-[#482634]">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <div className="flex gap-1.5">
                  <input
                    value={collectionNameDraft}
                    onChange={(event) => setCollectionNameDraft(event.target.value)}
                    onKeyDown={(event) => { if (event.key === 'Enter') createAssetCollection(); }}
                    maxLength={48}
                    placeholder="New collection name…"
                    aria-label="New asset collection name"
                    className="min-w-0 flex-1 rounded border border-[#344A63] bg-[#17263A] px-2 py-1.5 text-[9px] text-white placeholder:text-[#71849A]"
                  />
                  <button type="button" onClick={createAssetCollection} disabled={!collectionNameDraft.trim()}
                    className="rounded bg-[#28517B] px-2.5 py-1.5 text-[9px] font-semibold text-[#E3F0FF] hover:bg-[#35689A] disabled:opacity-40">
                    <Plus className="mr-1 inline h-3 w-3" />Create
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[9px] text-[#8DA3BC]">{selectedLibraryAssetIds.length} selected</span>
                  <button type="button" onClick={addSelectedAssetsToCollection}
                    disabled={collectionFilter === 'all' || selectedLibraryAssetIds.length === 0}
                    className="rounded bg-[#214A42] px-2.5 py-1.5 text-[9px] font-semibold text-[#BCEBDD] hover:bg-[#2A6657] disabled:cursor-not-allowed disabled:opacity-40">
                    Save selected to collection
                  </button>
                </div>
              </div>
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
                <span>Icon Sets<span className="ml-1.5 text-[9px] font-normal text-[#8CAACF]">1,000 vector icons</span></span>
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
                <p className="text-[9px] leading-4 text-[#9CB0CA]">1,000 individually designed subject icons across technology, nature, transport, science, business, tools, lifestyle and more. Each icon has its own vector geometry; export SVG or transparent PNG.</p>
                <button type="button" onClick={() => { setCategoryFilter('Icon Sets'); setAssetSubcategoryFilter('All'); setPackLimit(60); setFavoritesOnly(false); onChangeTab('assets'); }}
                  className="w-full rounded bg-[#294C78] px-2 py-1.5 text-[9px] font-semibold text-[#DCEBFF] hover:bg-[#365F91]">
                  Browse all {GRAPHIC_ICON_CATALOG.length.toLocaleString()} unique icons
                </button>
              </div>
            </details>
            <details className="group overflow-hidden rounded border border-[#684A37] bg-[#201811]">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 border-b border-[#493524] bg-[#302216] px-2.5 py-2 text-[10px] font-semibold text-[#F2D8B5] hover:bg-[#3B2A1C]">
                <span>Zigzag Gradient Texture Artwork<span className="ml-1.5 text-[9px] font-normal text-[#C2A17B]">{GRADIENT_ARTWORK_CATALOG.length} designs</span></span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#D0AD82] transition-transform group-open:rotate-180" />
              </summary>
              <div className="space-y-2 p-2">
                <div className="grid grid-cols-4 gap-1">
                  {GRADIENT_ARTWORK_CATALOG.slice(0, 4).map((preset) => (
                    <div key={preset.id} className="overflow-hidden rounded border border-[#57422D] bg-[linear-gradient(45deg,#26313A_25%,transparent_25%,transparent_75%,#26313A_75%),linear-gradient(45deg,#26313A_25%,#101820_25%,#101820_75%,#26313A_75%)] bg-[length:14px_14px] bg-[position:0_0,7px_7px]">
                      <img src={renderGraphicSvgDataUrl(preset.pngAssetPresetId ?? '', 'png') ?? ''} alt={preset.name} className="aspect-square w-full object-contain" />
                    </div>
                  ))}
                </div>
                <p className="text-[9px] leading-4 text-[#C3AC92]">1,000 individually named subject artworks—not repeated family variants. Every design has its own silhouette and layout on an opaque zigzag-gradient background with a surface texture. SVG stays editable; PNG is ready to use.</p>
                <button type="button" onClick={() => { setCategoryFilter('PNG Assets'); setAssetSubcategoryFilter('All'); setPackLimit(60); setFavoritesOnly(false); onChangeTab('assets'); }}
                  className="w-full rounded bg-[#67462B] px-2 py-1.5 text-[9px] font-semibold text-[#FFF0D8] hover:bg-[#805A38]">
                  Browse all {GRADIENT_ARTWORK_CATALOG.length.toLocaleString()} unique gradient artworks
                </button>
              </div>
            </details>
            <details className="group overflow-hidden rounded border border-[#315047] bg-[#121D1B]">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 border-b border-[#263F37] bg-[#172923] px-2.5 py-2 text-[10px] font-semibold text-[#C6E9DA] hover:bg-[#1F3A30]">
                <span>Professional Textures<span className="ml-1.5 text-[9px] font-normal text-[#7DAF9C]">{PROCEDURAL_TEXTURE_CATALOG.length.toLocaleString()} materials · {LEATHER_TEXTURE_COUNT} leather</span></span>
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
                <p className="text-[9px] leading-4 text-[#91A99E]">1,480 individually named procedural materials, including 500 leather surfaces across 25 specialist categories. Grain, pebble, reptile scale, suede nap, emboss, gloss, perforation and quilt relief use dedicated patterns—not colour-only variants.</p>
                <div className="grid grid-cols-2 gap-1.5">
                  <button type="button" onClick={() => { setCategoryFilter('Textures'); setAssetSubcategoryFilter('All'); setAssetFamilyFilter('All'); setQuery(''); setPackLimit(60); setFavoritesOnly(false); setCollectionFilter('all'); onChangeTab('assets'); }} className="w-full rounded bg-[#245444] px-2 py-1.5 text-[9px] font-semibold text-[#D7F4E8] hover:bg-[#2F6D56]">Browse all {PROCEDURAL_TEXTURE_CATALOG.length.toLocaleString()}</button>
                  <button type="button" onClick={() => { setCategoryFilter('Textures'); setAssetSubcategoryFilter('All'); setAssetFamilyFilter('Leather'); setQuery(''); setPackLimit(60); setFavoritesOnly(false); setCollectionFilter('all'); onChangeTab('assets'); }} className="w-full rounded bg-[#304B42] px-2 py-1.5 text-[9px] font-semibold text-[#D7F4E8] hover:bg-[#3E6758]">Browse {LEATHER_TEXTURE_COUNT} leather</button>
                </div>
              </div>
            </details>
          </div>
        )}

        {activeTab === 'effects' && (
          <div className="space-y-1.5">
            <section className="kinetix-library-feature-card space-y-2 rounded-xl border border-[#4B5B75] bg-gradient-to-br from-[#1D293A] via-[#182332] to-[#141D29] p-2.5">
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
                className="kinetix-library-category group overflow-hidden rounded-xl border border-[#304158] bg-gradient-to-b from-[#172231] to-[#121A24]">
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
                          recordLibraryUse('core_' + fx.type);
                          event.dataTransfer.setData('application/x-kinetix-effect', fx.type);
                          event.dataTransfer.effectAllowed = 'copy';
                        }}
                        onMouseEnter={() => onPreviewCatalogPreset(previewItem)}
                        onMouseLeave={() => { if (expandedEffectId !== fx.type) onPreviewCatalogPreset(null); }}
                        className={`kinetix-effect-library-card rounded-xl border transition-colors ${expanded ? 'border-[#8D7BD4]/70 bg-[#1B1B2B] shadow-[0_8px_20px_rgba(47,35,91,0.18)]' : 'border-[#2C3B50] bg-[#121B27] hover:border-[#7189B3] hover:bg-[#172334]'} ${disabled ? 'opacity-70' : ''}`}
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
                              <span className="block text-[10px] font-semibold text-[#E8EDF6]">{fx.name}</span>
                              <span className="mt-0.5 block line-clamp-2 text-[9px] leading-4 text-[#899BB2]">{fx.description}</span>
                            </span>
                          </button>
                          <button type="button" onClick={() => toggleFavorite('core_' + fx.type)}
                            aria-label={favoriteIds.includes('core_' + fx.type) ? 'Remove ' + fx.name + ' from favorites' : 'Save ' + fx.name + ' to favorites'}
                            aria-pressed={favoriteIds.includes('core_' + fx.type)}
                            title={favoriteIds.includes('core_' + fx.type) ? 'Remove favorite' : 'Add to favorites'}
                            className={`shrink-0 self-start rounded p-1.5 ${favoriteIds.includes('core_' + fx.type) ? 'text-[#FBBF24]' : 'text-[#65758A] hover:text-white'}`}>
                            <Star className={`h-3 w-3 ${favoriteIds.includes('core_' + fx.type) ? 'fill-current' : ''}`} />
                          </button>
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={() => { recordLibraryUse('core_' + fx.type); setExpandedEffectId(null); onPreviewCatalogPreset(null); onApplyEffectToSelected(fx.type); }}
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
                              className="flex min-h-10 flex-1 items-center gap-2 rounded-lg border border-[#4A4569] bg-gradient-to-r from-[#211D34] to-[#182334] px-2.5 text-[10px] text-[#E6E0F7]"
                              title={fx.name}
                            >
                              <Sparkles className="h-4 w-4 shrink-0 text-[#C4B5FD]" />
                              <span className="min-w-0">
                                <span className="block truncate font-semibold">{fx.name}</span>
                                <span className="block truncate text-[8px] text-[#9CABC4]">{fx.category} · Live preview available</span>
                              </span>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </details>
            ))}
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
                            <button type="button" onClick={() => toggleFavorite(preset.id)}
                              aria-label={favoriteIds.includes(preset.id) ? 'Remove ' + preset.name + ' from favorites' : 'Save ' + preset.name + ' to favorites'}
                              aria-pressed={favoriteIds.includes(preset.id)}
                              className={`shrink-0 rounded p-1.5 ${favoriteIds.includes(preset.id) ? 'text-[#FBBF24]' : 'text-[#65758A] hover:text-white'}`}>
                              <Star className={`h-3 w-3 ${favoriteIds.includes(preset.id) ? 'fill-current' : ''}`} />
                            </button>
                            <button type="button" disabled={disabled}
                              onClick={() => { recordLibraryUse(preset.id); onPreviewCatalogPreset(null); onApplyCatalogPreset(preset); }}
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
            {activeTab === 'assets' && (
              <div className="space-y-1.5 rounded-lg border border-[#33475F] bg-[#111B29] p-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-semibold text-[#C6DDF5]">
                    {selectedLibraryAssetIds.length} selected <span className="font-normal text-[#8197AF]">· batch limit {libraryExportBatchLimit}</span>
                  </span>
                  <div className="flex gap-1">
                    <button type="button"
                      onClick={() => setSelectedLibraryAssetIds((current) => Array.from(new Set([...current, ...filteredPacks.slice(0, Math.min(packLimit, libraryExportBatchLimit)).map((item) => item.id)])))}
                      className="rounded border border-[#344B67] bg-[#17273A] px-2 py-1 text-[9px] text-[#C8DDF5] hover:bg-[#203A58]">
                      Select visible
                    </button>
                    <button type="button" onClick={() => setSelectedLibraryAssetIds([])}
                      className="rounded border border-[#3B414B] bg-[#1A202A] px-2 py-1 text-[9px] text-[#AAB6C5] hover:text-white">
                      Clear
                    </button>
                  </div>
                </div>
                <button type="button" onClick={() => void exportSelectedLibraryAssets()}
                  disabled={libraryExporting || selectedLibraryAssetIds.length === 0 || selectedLibraryAssetIds.length > libraryExportBatchLimit}
                  className="flex w-full items-center justify-center gap-1.5 rounded bg-[#235448] px-2.5 py-2 text-[10px] font-semibold text-[#D2F7E9] hover:bg-[#2E6E5D] disabled:cursor-not-allowed disabled:opacity-40">
                  {libraryExporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Package className="h-3.5 w-3.5" />}
                  {libraryExporting ? 'Exporting…' : 'Export selected assets · ZIP'}
                </button>
                {libraryExportStatus && <p role="status" className="text-[9px] leading-4 text-[#91B9AD]">{libraryExportStatus}</p>}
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
              const editableMotionVariant = { ...(preset.motionVariant ?? {}), ...(motionVariantOverrides[preset.id] ?? {}) };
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
                  className={`kinetix-library-card rounded-xl border transition-colors p-2.5 ${expandedPresetId === preset.id ? 'border-[#72A5E7]/70 bg-[#172437] shadow-[0_8px_22px_rgba(29,78,137,0.16)]' : 'border-[#2E3D50] bg-[#121B26] hover:border-[#627EA4] hover:bg-[#172333]'}`}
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
                      {activeTab === 'assets' && (
                        <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-md border border-[#35485F] bg-[#0C1420]">
                          {preset.texturePresetId ? (
                            <img src={renderProceduralTextureDataUrl(preset.texturePresetId, 96) ?? ''} alt="" className="h-full w-full object-cover" loading="lazy" />
                          ) : preset.iconPresetId ? (
                            <img src={renderGraphicSvgDataUrl(preset.iconPresetId, 'icon') ?? ''} alt="" className="h-full w-full object-contain p-1" loading="lazy" />
                          ) : preset.pngAssetPresetId ? (
                            <img src={renderGraphicSvgDataUrl(preset.pngAssetPresetId, 'png') ?? ''} alt="" className="h-full w-full object-cover" loading="lazy" />
                          ) : <ImageIcon className="h-4 w-4 text-[#71849A]" />}
                        </span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate text-[10px] font-semibold text-[#E6EDF7]">{preset.name}</span>
                          {(preset.sfxPreset || preset.audioAssetUrl) && <Volume2 className="h-3 w-3 shrink-0 text-[#14B8A6]" aria-label="Includes SFX" />}
                        </span>
                        {preset.assetSubcategory && <span className="mt-0.5 inline-flex rounded bg-[#1D3046] px-1.5 py-0.5 text-[8px] font-semibold text-[#9CCBEE]">{preset.assetSubcategory}</span>}
                        <span className="mt-0.5 block line-clamp-2 text-[9px] leading-4 text-[#8798AD]">{preset.description}</span>
                      </span>
                      <ChevronDown className={`mt-0.5 h-3.5 w-3.5 shrink-0 text-[#91A4BA] transition-transform ${expandedPresetId === preset.id ? 'rotate-180' : ''}`} />
                    </button>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      {activeTab === 'assets' && (
                        <input
                          type="checkbox"
                          checked={selectedLibraryAssetIds.includes(preset.id)}
                          onChange={() => toggleLibraryAssetSelection(preset.id)}
                          onClick={(event) => event.stopPropagation()}
                          aria-label={'Select ' + preset.name + ' for batch export'}
                          title="Select for batch export or collection"
                          className="h-3.5 w-3.5 accent-[#60A5FA]"
                        />
                      )}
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
                            <img src={renderGraphicSvgDataUrl(preset.iconPresetId, 'icon') ?? ''} alt={preset.name + ' vector icon preview'} className="absolute inset-0 h-full w-full object-contain p-1" />
                          ) : preset.pngAssetPresetId ? (
                            <img src={renderGraphicSvgDataUrl(preset.pngAssetPresetId, 'png') ?? ''} alt={preset.name + ' zigzag-gradient artwork preview'} className="absolute inset-0 h-full w-full object-contain p-1" />
                          ) : (
                            <>
                              <div className="absolute inset-y-0 left-1/2 w-px bg-white/30" />
                              <div className="absolute left-[18%] top-[28%] h-8 w-8 rounded border border-white/60 bg-[#60A5FA]/35 shadow-[0_0_16px_rgba(96,165,250,0.75)]" />
                              <div className="absolute right-[18%] top-[28%] h-8 w-8 rotate-12 rounded-full border border-white/60 bg-[#C084FC]/35 shadow-[0_0_16px_rgba(192,132,252,0.7)]" />
                              <span className="relative z-10 rounded bg-black/45 px-2 py-1 text-[9px] font-semibold tracking-wide text-white">{preset.name.toUpperCase()}</span>
                            </>
                          )}
                        </div>
                        {activeTab === 'packs' && preset.category === 'Animation' && preset.motionVariant && (
                          <div className="mt-2 grid grid-cols-2 gap-1.5 rounded border border-[#30445D] bg-[#111A26] p-2">
                            <label className="space-y-1 text-[9px] text-[#AFC3DD]">
                              <span className="block">Duration · seconds</span>
                              <input type="number" min="0.05" max="600" step="0.05" value={editableMotionVariant.duration ?? 0.8}
                                onChange={(event) => { const value = Number(event.target.value); if (Number.isFinite(value)) updatePresetMotionVariant(preset, { duration: Math.max(0.05, Math.min(600, value)) }); }}
                                className="w-full rounded border border-[#3A4C62] bg-[#182333] px-2 py-1 text-right text-[10px] text-white" />
                            </label>
                            <label className="space-y-1 text-[9px] text-[#AFC3DD]">
                              <span className="block">Strength · ×</span>
                              <input type="number" min="0.1" max="3" step="0.05" value={editableMotionVariant.intensity ?? 1}
                                onChange={(event) => { const value = Number(event.target.value); if (Number.isFinite(value)) updatePresetMotionVariant(preset, { intensity: Math.max(0.1, Math.min(3, value)) }); }}
                                className="w-full rounded border border-[#3A4C62] bg-[#182333] px-2 py-1 text-right text-[10px] text-white" />
                            </label>
                            <label className="space-y-1 text-[9px] text-[#AFC3DD]">
                              <span className="block">Direction</span>
                              <select value={editableMotionVariant.direction ?? 'left'} onChange={(event) => updatePresetMotionVariant(preset, { direction: event.target.value as NonNullable<MotionPresetItem['motionVariant']>['direction'] })}
                                className="w-full rounded border border-[#3A4C62] bg-[#182333] px-1.5 py-1 text-[9px] text-white">
                                <option value="left">From left</option><option value="right">From right</option><option value="up">From top</option><option value="down">From bottom</option>
                                <option value="top-left">Top left</option><option value="top-right">Top right</option><option value="bottom-left">Bottom left</option><option value="bottom-right">Bottom right</option><option value="center">Center</option>
                              </select>
                            </label>
                            <label className="space-y-1 text-[9px] text-[#AFC3DD]">
                              <span className="block">Easing</span>
                              <select value={editableMotionVariant.easing ?? 'ease-out'} onChange={(event) => updatePresetMotionVariant(preset, { easing: event.target.value as NonNullable<MotionPresetItem['motionVariant']>['easing'] })}
                                className="w-full rounded border border-[#3A4C62] bg-[#182333] px-1.5 py-1 text-[9px] text-white">
                                <option value="linear">Linear</option><option value="ease-in">Ease In</option><option value="ease-out">Ease Out</option><option value="ease-in-out">Ease In Out</option><option value="elastic">Elastic</option><option value="overshoot">Overshoot</option><option value="bezier">Bezier</option>
                              </select>
                            </label>
                          </div>
                        )}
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
                              <span className="text-[9px] font-semibold text-[#BBD7F7]">Graphic asset export</span>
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
                              onClick={() => { recordLibraryUse(preset.id); setExpandedPresetId(null); onPreviewCatalogPreset(null); onApplyCatalogPreset(getCatalogDragItem(preset), undefined, graphicExportSize); }}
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
                          <button type="button" onClick={() => previewSfxPreset(preset)} className="rounded bg-[#1E3332] px-2 py-1 text-[10px] text-[#5EEAD4] hover:bg-[#24504D]">Play</button>
                          <button type="button" onClick={() => addSfxPreset(preset)} className="ml-auto rounded bg-[#26364D] px-2.5 py-1 text-[10px] font-semibold text-[#BFDBFE] hover:bg-[#31517A]">Add to Timeline</button>
                        </>
                      ) : (
                        <>
                          {preset.sfxPreset && <button type="button" onClick={() => onPreviewSfx(preset.sfxPreset!)} className="rounded bg-[#1E3332] px-2 py-1 text-[10px] text-[#5EEAD4] hover:bg-[#24504D]">Play SFX</button>}
                          <button
                            type="button"
                            disabled={needsSelectedClip}
                            onClick={() => { recordLibraryUse(preset.id); setExpandedPresetId(null); onPreviewCatalogPreset(null); onApplyCatalogPreset(getCatalogDragItem(preset), undefined, graphicExportSize); }}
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
            onApplyPaperEdit={onApplyPaperEdit}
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
