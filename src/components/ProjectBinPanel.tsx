import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FolderOpen,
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
  ScanFace,
  Puzzle,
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
  Star,
  Trash2,
  Check,
  X,
} from 'lucide-react';
import {
  CaptionCue,
  ColorWheelGrade,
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
import { EFFECT_LIBRARY } from '../engine/timelineOps';
import { MEGA_CATALOG } from '../data/megaCatalog';
import { DaVinciColorPanel } from './DaVinciColorPanel';
import { MotionTrackerPanel } from './MotionTrackerPanel';
import { PersonMattePanel } from './PersonMattePanel';
import { OfxPluginsPanel } from './OfxPluginsPanel';
import type { PersonMatteSequenceRef } from '../engine/personMatteStore';
import { FairlightMixerPanel } from './FairlightMixerPanel';
import { FusionNodesPanel } from './FusionNodesPanel';
import { CaptionsPanel, type CaptionAudioSource } from './CaptionsPanel';
import { SFX_LIBRARY } from '../data/sfxLibrary';

export type { LeftDockTab } from '../types/editor';

interface FreeAssetResult {
  id: string;
  name: string;
  kind: 'image' | 'video';
  mimeType: string;
  thumbnail: string;
  mediaUrl: string;
  pageUrl: string;
  license: string;
  licenseUrl: string;
  creator: string;
  attributionRequired: boolean;
  attribution: string;
}

interface ProjectBinPanelProps {
  assets: ProjectAsset[];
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
  onRemoveAsset: (assetId: string) => void;
  onUpdateSelectedTextProps: (patch: Partial<TextLayerProps>) => void;
  onAddAssetToTimeline: (asset: ProjectAsset) => void;
  onAddGeneratedAsset?: (asset: ProjectAsset) => void;
  onApplyEffectToSelected: (effectType: EffectType) => void;
  onToggleEffect: (clipId: string, effectId: string) => void;
  onRemoveEffect: (clipId: string, effectId: string) => void;
  onToggleMask: (clipId: string) => void;
  onToggleColorGrade: (clipId: string) => void;
  onToggle3D: (clipId: string) => void;
  onApplyCatalogPreset: (item: MotionPresetItem) => void;
  onPreviewCatalogPreset: (item: MotionPresetItem | null) => void;
  onPreviewSfx: (preset: NonNullable<MotionPresetItem['sfxPreset']>) => void;
  onAddSfxToTimeline: (preset: NonNullable<MotionPresetItem['sfxPreset']>) => void;
  onUpdateColorGrade: (clipId: string, grade: ColorWheelGrade) => void;
  onUpdateTrackData: (clipId: string, data: MotionTrackData) => void;
  onApplyTrackToLayer: (sourceClipId: string, targetClipId: string) => void;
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
  onRunAiInpaint: (clipId: string, prompt: string) => Promise<{ model: string }>;
  onApplyPersonMatte: (clipId: string, matte: PersonMatteSequenceRef) => void;
  onApplyNativeOfxRender: (clipId: string, rendered: {
    identifier: string;
    label: string;
    width: number;
    height: number;
    rgba: ArrayBuffer;
  }) => void | Promise<void>;
  onAddNativeOfxEffect: (clipId: string, plugin: {
    identifier: string;
    label: string;
    context: string;
    parameters?: Array<{
      id: string;
      label: string;
      type: string;
      defaultValue: number;
      defaultValues?: number[];
      dimension?: number;
      min: number;
      max: number;
      step: number;
    }>;
  }) => void;
  onApplyMotionCreatorCurve: (bezier: [number, number, number, number]) => void;
  onUpdateFusionGraph: (clipId: string, graph: FusionGraph) => void;
  onAdd3DLayer: (kind: 'camera' | 'light') => void;
  panelWidth?: number;
  onSwapDockPanels?: () => void;
}

export const ProjectBinPanel: React.FC<ProjectBinPanelProps> = ({
  assets,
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
  onRemoveAsset,
  onUpdateSelectedTextProps,
  onAddAssetToTimeline,
  onAddGeneratedAsset,
  onApplyEffectToSelected,
  onToggleEffect,
  onRemoveEffect,
  onToggleMask,
  onToggleColorGrade,
  onToggle3D,
  onApplyCatalogPreset,
  onPreviewCatalogPreset,
  onPreviewSfx,
  onAddSfxToTimeline,
  onUpdateColorGrade,
  onUpdateTrackData,
  onApplyTrackToLayer,
  onUpdateTrackAudio,
  onToggleTrackFlag,
  onCreateCaptionClip,
  onUpdateCaptions,
  onRunAiPrompt,
  onRunAiInpaint,
  onApplyPersonMatte,
  onApplyNativeOfxRender,
  onAddNativeOfxEffect,
  onApplyMotionCreatorCurve,
  onUpdateFusionGraph,
  onAdd3DLayer,
  panelWidth = 320,
  onSwapDockPanels,
}) => {
  const [query, setQuery] = useState('');
  const [vendorFilter, setVendorFilter] = useState<'All' | PresetPackVendor>('All');
  const [categoryFilter, setCategoryFilter] = useState<'All' | PresetCategory>('All');
  const [selectedTransitionId, setSelectedTransitionId] = useState('');
  const [freeAssetType, setFreeAssetType] = useState<'image' | 'video'>('image');
  const [freeAssetResults, setFreeAssetResults] = useState<FreeAssetResult[]>([]);
  const [freeAssetLoading, setFreeAssetLoading] = useState(false);
  const [freeAssetError, setFreeAssetError] = useState<string | null>(null);
  const [packLimit, setPackLimit] = useState(60);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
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
  const [inpaintPrompt, setInpaintPrompt] = useState('Remove the masked object and reconstruct the background naturally.');
  const [inpaintLoading, setInpaintLoading] = useState(false);
  const [inpaintError, setInpaintError] = useState<string | null>(null);
  const [inpaintStatus, setInpaintStatus] = useState<string | null>(null);
  const [curve, setCurve] = useState<[number, number, number, number]>([
    0.16, 1, 0.3, 1,
  ]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [systemFonts, setSystemFonts] = useState<string[]>([
    'Arial', 'Calibri', 'Cambria', 'Consolas', 'Georgia', 'Segoe UI', 'Times New Roman', 'Verdana',
  ]);
  const [confirmRemoveAssetId, setConfirmRemoveAssetId] = useState<string | null>(null);
  const [proxyBusyAssetId, setProxyBusyAssetId] = useState<string | null>(null);
  const [proxyError, setProxyError] = useState<string | null>(null);
  const [autoProxyOnImport, setAutoProxyOnImport] = useState(false);
  const autoProxySeenIdsRef = useRef<Set<string>>(new Set(assets.map((asset) => asset.id)));
  const autoProxyToggleRef = useRef(false);
  const autoProxyQueueRef = useRef<Promise<void>>(Promise.resolve());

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

  const q = query.trim().toLowerCase();
  const filteredAssets = assets.filter((a) => a.name.toLowerCase().includes(q));
  const filteredFonts = systemFonts.filter((font) => font.toLowerCase().includes(q));
  const selectedTextProps = selectedClip?.kind === 'text' ? selectedClip.textProps ?? null : null;
  const selectedAssetUrl = selectedClip
    ? selectedClip.src ?? assets.find((asset) => asset.id === selectedClip.assetId)?.src
    : undefined;
  const trackerSourceUrl = selectedClip?.kind === 'video' ? selectedAssetUrl : undefined;
  const ofxSourceUrl = selectedClip?.kind === 'image' ? selectedAssetUrl : undefined;
  const filteredEffects = EFFECT_LIBRARY.filter(
    (e) =>
      e.name.toLowerCase().includes(q) || e.category.toLowerCase().includes(q)
  );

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

  const filteredPacks = useMemo(() => {
    const source = activeTab === 'sfx' ? SFX_LIBRARY : MEGA_CATALOG;
    const filtered = source.filter(
      (p) =>
        (activeTab !== 'sfx' || Boolean(p.sfxPreset)) &&
        (activeTab !== 'transitions' || p.category === 'Transition') &&
        (activeTab !== 'packs' || p.category !== 'Transition') &&
        (vendorFilter === 'All' || p.vendor === vendorFilter) &&
        (activeTab !== 'packs' || categoryFilter === 'All' || p.category === categoryFilter) &&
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
  }, [vendorFilter, categoryFilter, q, activeTab, favoritesOnly, favoriteIds, sortMode]);
  const selectedTransition = filteredPacks.find((preset) => preset.id === selectedTransitionId);
  const captionAudioSources = useMemo<CaptionAudioSource[]>(() => allClips
    .filter((clip) => clip.kind === 'audio' && Boolean(clip.src))
    .map((clip) => ({
      id: clip.id,
      name: clip.name,
      src: clip.src!,
      mimeType: undefined,
      start: clip.start,
      sourceIn: clip.sourceIn,
      duration: clip.duration,
      speed: clip.speed,
    })), [allClips]);

  const readGeminiApiKey = async () => {
    if (window.kinetixDesktop?.getGeminiApiKey) {
      const secureKey = await window.kinetixDesktop.getGeminiApiKey().catch(() => null);
      if (secureKey) return secureKey;
    }
    try { return window.sessionStorage.getItem('kinetix_gemini_api_key') ?? ''; }
    catch { return ''; }
  };

  const readAudioDuration = (blob: Blob): Promise<number> => new Promise((resolve, reject) => {
    const audio = new Audio();
    const url = URL.createObjectURL(blob);
    const timeoutId = window.setTimeout(() => {
      cleanup();
      reject(new Error('Could not read the audio duration. Re-import the file as WAV or MP3 and retry.'));
    }, 15000);
    const cleanup = () => {
      window.clearTimeout(timeoutId);
      audio.removeEventListener('loadedmetadata', onLoaded);
      audio.removeEventListener('error', onError);
      audio.removeAttribute('src');
      URL.revokeObjectURL(url);
    };
    const onLoaded = () => {
      const duration = audio.duration;
      cleanup();
      if (Number.isFinite(duration) && duration > 0) resolve(duration);
      else reject(new Error('The selected audio file has no readable duration.'));
    };
    const onError = () => {
      cleanup();
      reject(new Error('The selected audio file could not be decoded for duration checking.'));
    };
    audio.preload = 'metadata';
    audio.addEventListener('loadedmetadata', onLoaded, { once: true });
    audio.addEventListener('error', onError, { once: true });
    audio.src = url;
  });

  const handleTranscribeAudio = async (source: CaptionAudioSource, language: string) => {
    const mediaResponse = await fetch(source.src);
    if (!mediaResponse.ok) throw new Error('Could not read the selected audio clip. Re-import the file and try again.');
    const blob = await mediaResponse.blob();
    if (!blob.size) throw new Error('The selected audio clip is empty.');
    if (blob.size > 13 * 1024 * 1024) throw new Error('Audio must be 13 MB or smaller for one transcription request.');
    const audioDuration = await readAudioDuration(blob);
    if (audioDuration > 30 * 60) throw new Error('Gemini word-level transcription supports up to 30 minutes per request. Split this recording into shorter audio files and retry.');
    const mimeType = (blob.type || source.mimeType || '').toLowerCase().split(';')[0];
    if (!mimeType.startsWith('audio/')) throw new Error('Choose an audio track. Video clips must first have their audio extracted to an audio track.');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length)));
    }
    const audioBase64 = btoa(binary);
    let accessKey = '';
    try { accessKey = window.sessionStorage.getItem('kinetix_ai_access_key') ?? ''; } catch { /* session only */ }
    const geminiApiKey = await readGeminiApiKey();
    const send = (key: string) => fetch('/api/transcribe', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(key ? { 'X-Kinetix-Access-Key': key } : {}),
        ...(geminiApiKey ? { 'X-Kinetix-Gemini-Key': geminiApiKey } : {}),
      },
      body: JSON.stringify({ audioBase64, mimeType, language }),
    });
    let response = await send(accessKey);
    if (response.status === 401) {
      const entered = window.prompt('This Kinetix server requires an AI access key. Enter the key provided by the server owner:');
      if (!entered?.trim()) throw new Error('The server access key is required.');
      accessKey = entered.trim();
      try { window.sessionStorage.setItem('kinetix_ai_access_key', accessKey); } catch { /* current request still works */ }
      response = await send(accessKey);
    }
    const data = await response.json() as { cues?: CaptionCue[]; model?: string; error?: string; code?: string };
    if (!response.ok) {
      if (data.code === 'AI_NOT_CONFIGURED') throw new Error('Add your Gemini API key in the AI tab before transcribing.');
      throw new Error(data.error || 'Audio transcription failed.');
    }
    if (!Array.isArray(data.cues) || data.cues.length === 0) throw new Error('The transcription service did not return timed captions.');
    return { cues: data.cues, model: data.model || 'Gemini 3.5 Transcribe' };
  };

  const searchFreeAssets = async () => {
    const searchTerm = query.trim();
    if (searchTerm.length < 2 || freeAssetLoading) return;
    setFreeAssetLoading(true);
    setFreeAssetError(null);
    try {
      const url = new URL('/api/free-assets', window.location.origin);
      url.searchParams.set('q', searchTerm);
      url.searchParams.set('type', freeAssetType);
      const response = await fetch(url);
      const data = await response.json() as { results?: FreeAssetResult[]; error?: string };
      if (!response.ok) throw new Error(data.error || 'Free media search failed.');
      setFreeAssetResults(Array.isArray(data.results) ? data.results : []);
    } catch (error) {
      setFreeAssetError(error instanceof Error ? error.message : 'Free media search failed.');
      setFreeAssetResults([]);
    } finally {
      setFreeAssetLoading(false);
    }
  };

  const addFreeAsset = (result: FreeAssetResult) => {
    const asset: ProjectAsset = {
      id: 'commons_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
      name: result.name,
      kind: result.kind,
      src: result.mediaUrl,
      duration: result.kind === 'video' ? 10 : 5,
      thumbnail: result.thumbnail,
      sourceProvider: 'Wikimedia Commons',
      sourceLicense: result.license,
      sourceLicenseUrl: result.licenseUrl,
      sourceCreator: result.creator,
      attribution: result.attribution,
      attributionRequired: result.attributionRequired,
    };
    onAddAssetToTimeline(asset);
  };

  const handleGenerateProxy = async (asset: ProjectAsset) => {
    if (asset.kind !== 'video' || !asset.src) return;
    const desktop = window.kinetixDesktop;
    if (!desktop?.generateMediaProxy) {
      setProxyError('Media proxy generation is available in the installed Kinetix desktop build.');
      return;
    }
    setProxyBusyAssetId(asset.id);
    setProxyError(null);
    try {
      const response = await fetch(asset.src);
      if (!response.ok) throw new Error('Could not read source video (' + response.status + ').');
      const source = await response.blob();
      const result = await desktop.generateMediaProxy({
        bytes: await source.arrayBuffer(),
        fileName: asset.name,
        duration: asset.duration,
        width: 960,
        height: 540,
        crf: 28,
      });
      onAddGeneratedAsset?.({
        id: 'proxy_' + result.id,
        name: asset.name.replace(/\.[^.]+$/, '') + ' · 540p Proxy',
        kind: 'video',
        src: result.src,
        duration: result.duration,
        width: result.width,
        height: result.height,
        thumbnail: asset.thumbnail,
        proxyForAssetId: asset.id,
        sourceProvider: 'Kinetix Proxy',
        sourceLicense: 'Derived editing copy · original asset preserved',
        sourceCreator: 'Kinetix Editor',
        attributionRequired: false,
      });
    } catch (error) {
      setProxyError(error instanceof Error ? error.message : 'Media proxy generation failed.');
    } finally {
      setProxyBusyAssetId(null);
    }
  };

  const enqueueProxyGeneration = (asset: ProjectAsset) => {
    autoProxyQueueRef.current = autoProxyQueueRef.current
      .then(() => handleGenerateProxy(asset))
      .catch((error) => {
        setProxyError(error instanceof Error ? error.message : 'Media proxy queue failed.');
      });
    return autoProxyQueueRef.current;
  };

  useEffect(() => {
    // Toggling the preference only affects future imports; loaded project assets are
    // never unexpectedly reprocessed when a project opens or the setting changes.
    if (autoProxyToggleRef.current !== autoProxyOnImport) {
      autoProxyToggleRef.current = autoProxyOnImport;
      assets.forEach((asset) => autoProxySeenIdsRef.current.add(asset.id));
      return;
    }
    for (const asset of assets) {
      if (autoProxySeenIdsRef.current.has(asset.id)) continue;
      autoProxySeenIdsRef.current.add(asset.id);
      if (!autoProxyOnImport || asset.kind !== 'video' || !asset.src ||
          !asset.src.startsWith('blob:') || asset.proxyForAssetId || asset.proxySrc) continue;
      void enqueueProxyGeneration(asset);
    }
  }, [assets, autoProxyOnImport]);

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

  const handleInpaintSubmit = async () => {
    if (!selectedClip || selectedClip.kind !== 'image' || !selectedClip.mask?.enabled || inpaintLoading) return;
    setInpaintLoading(true);
    setInpaintError(null);
    setInpaintStatus(null);
    try {
      const result = await onRunAiInpaint(selectedClip.id, inpaintPrompt.trim());
      setInpaintStatus('Still image updated · ' + result.model);
    } catch (error) {
      setInpaintError(error instanceof Error ? error.message : 'AI object removal failed.');
    } finally {
      setInpaintLoading(false);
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
    }
  };

  const tabs: { id: LeftDockTab; label: string; icon: React.ReactNode }[] = [
    { id: 'bin', label: 'Project', icon: <FolderOpen className="w-3 h-3" /> },
    { id: 'fonts', label: 'Fonts', icon: <Type className="w-3 h-3" /> },
    { id: 'effects', label: 'Effects', icon: <Sparkles className="w-3 h-3" /> },
    { id: 'packs', label: 'Library', icon: <Package className="w-3 h-3" /> },
    { id: 'sfx', label: 'SFX', icon: <Volume2 className="w-3 h-3" /> },
    { id: 'transitions', label: 'Trans.', icon: <ArrowLeftRight className="w-3 h-3" /> },
    { id: 'free-assets', label: 'Free Media', icon: <ImageIcon className="w-3 h-3" /> },
    { id: 'color', label: 'Color', icon: <Palette className="w-3 h-3" /> },
    { id: 'audio', label: 'Audio', icon: <Sliders className="w-3 h-3" /> },
    { id: 'fusion', label: 'Fusion', icon: <GitMerge className="w-3 h-3" /> },
    { id: 'tracker', label: 'Tracker', icon: <Crosshair className="w-3 h-3" /> },
    { id: 'matte', label: 'AI Matte', icon: <ScanFace className="w-3 h-3" /> },
    { id: 'ofx', label: 'OFX', icon: <Puzzle className="w-3 h-3" /> },
    { id: 'captions', label: 'Captions', icon: <Captions className="w-3 h-3" /> },
    { id: 'ai', label: 'AI', icon: <Wand2 className="w-3 h-3" /> },
  ];

  const [x1, y1, x2, y2] = curve;

  return (
    <aside
      aria-label="Project Bin, Effects, Packs, DaVinci Color, Fairlight Audio, Fusion, Tracker, Captions, and AI Studio"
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
            onClick={() => onChangeTab(tab.id)}
            title={tab.label}
            className={`flex flex-col items-center justify-center gap-0.5 px-0.5 py-1 text-[9px] font-medium rounded border-b-2 transition-colors whitespace-nowrap ${
              activeTab === tab.id
                ? 'border-[#3B82F6] text-white bg-[#181A1F]'
                : 'border-transparent text-[#9BA1AD] hover:text-white'
            }`}
          >
            {tab.icon}
            <span>{tab.label}</span>
          </button>
        ))}
      </div>

      {/* Search Bar for Bin / Effects / Packs */}
      {(['bin', 'fonts', 'effects', 'packs', 'sfx', 'transitions'] as LeftDockTab[]).includes(activeTab) && (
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
                  ? `Search ${EFFECT_LIBRARY.length} core AE effects...`
                  : activeTab === 'sfx' ? 'Search procedural SFX...' : activeTab === 'transitions' ? 'Search transitions...' : `Search ${MEGA_CATALOG.length.toLocaleString()} library assets & presets...`
              }
              aria-label="Search dock items"
              className="w-full bg-[#111215] border border-[#2B303A] rounded pl-8 pr-2.5 py-1.5 text-xs text-[#E6E8EC] placeholder:text-[#6E7685] focus:outline-none focus:border-[#3B82F6]"
            />
          </div>

          {activeTab === 'transitions' && (
            <div className="text-[10px] text-[#93C5FD]">
              {selectedClipIds.length > 1 ? `Apply will target all ${selectedClipIds.length} selected timeline clips.` : 'Select one or more timeline clips, then Apply or drag a transition onto the timeline.'}
            </div>
          )}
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
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full flex items-center justify-center gap-1.5 py-1.5 px-3 rounded bg-[#232730] hover:bg-[#2C313D] border border-[#323845] text-xs font-medium text-[#E6E8EC] transition-colors"
              >
                <Upload className="w-3.5 h-3.5 text-[#3B82F6]" />
                <span>Import Media / PSD / AI / SVG</span>
              </button>
              <label className="flex cursor-pointer items-center gap-2 rounded border border-[#283846] bg-[#111A22] px-2.5 py-2 text-[10px] text-[#AFC3D4]">
                <input
                  type="checkbox"
                  checked={autoProxyOnImport}
                  onChange={(event) => setAutoProxyOnImport(event.target.checked)}
                  className="accent-[#62B79E]"
                />
                <span className="flex-1">Auto Proxy on Import · 540p</span>
                <span className="text-[9px] text-[#718B9D]">{autoProxyOnImport ? 'Enabled for new videos' : 'Manual'}</span>
              </label>
            </>
          )}

          {activeTab === 'packs' && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[10px] text-[#8D95A5]">
                <span>
                  Showing {Math.min(packLimit, filteredPacks.length).toLocaleString()} of{' '}
                  {filteredPacks.length.toLocaleString()} · {MEGA_CATALOG.length.toLocaleString()} total
                </span>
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
                  aria-label="Sort Library Items"
                  value={sortMode}
                  onChange={(e) => setSortMode(e.target.value as 'catalog' | 'name' | 'favorites')}
                  className="flex-1 min-w-0 bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-[10px] text-[#C8CDD6]"
                >
                  <option value="catalog">Catalog Order</option>
                  <option value="name">Name A–Z</option>
                  <option value="favorites">Favorites First</option>
                </select>
              </div>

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

              {activeTab === 'packs' && <select
                aria-label="Filter Pack Category"
                value={categoryFilter}
                onChange={(e) =>
                  setCategoryFilter(e.target.value as 'All' | PresetCategory)
                }
                className="w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-[11px] text-[#C8CDD6] focus:outline-none"
              >
                <option value="All">All Categories ({MEGA_CATALOG.length.toLocaleString()})</option>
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
                <option value="Shapes">Vector Shapes</option>
                <option value="Backgrounds">Backgrounds &amp; Solids</option>
                <option value="Particles">Particles &amp; Atmosphere</option>
                <option value="Visualizers">Audio Visualizers</option>
                <option value="Transition">Transitions</option>
                <option value="Animation">Motion Animations</option>
                <option value="Effects">Live Shader Effects</option>
                <option value="Color LUT">Color Looks &amp; LUTs</option>
                <option value="Graphics">Graphics &amp; Motion Packs</option>
                <option value="3D Rig">3D Camera &amp; Light Rigs</option>
              </select>}
            </div>
          )}
        </div>
      )}

      {/* Content Area */}
      <div className="flex-1 overflow-y-auto p-2 space-y-1.5 min-h-0">
        {activeTab === 'bin' && proxyError && (
          <div role="alert" className="rounded border border-[#7B3F43] bg-[#2B1B20] px-2.5 py-2 text-[10px] text-[#F6C1C7]">
            <div className="flex items-start justify-between gap-2">
              <span>{proxyError}</span>
              <button type="button" onClick={() => setProxyError(null)} aria-label="Dismiss proxy error" className="shrink-0 text-[#F6C1C7]"><X className="h-3 w-3" /></button>
            </div>
          </div>
        )}
        {activeTab === 'bin' &&
          (filteredAssets.length === 0 ? (
            <p className="text-xs text-[#6E7685] text-center py-6">
              No matching assets.
            </p>
          ) : (
            filteredAssets.map((asset) => (
              <React.Fragment key={asset.id}>
                <div
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData('application/x-kinetix-asset', asset.id);
                  }}
                  className="group flex items-center gap-2.5 p-2 rounded-lg bg-gradient-to-r from-[#171A20] to-[#14161A] hover:from-[#202631] hover:to-[#1A1E26] border border-[#29303A] hover:border-[#3B82F6]/50 shadow-[0_2px_10px_rgba(0,0,0,0.12)] transition-colors"
                >
                  <div className="w-12 h-9 rounded-md bg-[#0B0D11] border border-[#303744] overflow-hidden shrink-0 flex items-center justify-center">
                    {asset.thumbnail ? (
                      <img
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
                      {asset.kind} · {asset.duration.toFixed(1)}s
                    </div>
                    {asset.proxySrc && (
                      <div className="mt-0.5 text-[9px] text-[#7DD3B0]">Proxy linked for editing · original used for master export</div>
                    )}
                    {asset.sourceLicense && (
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[9px] leading-relaxed">
                        <span className="text-[#8DDAC6]">{asset.sourceLicense}</span>
                        {asset.attribution && <span className="text-[#9BA1AD]">{asset.attribution}</span>}
                        {asset.sourceLicenseUrl && (
                          <a href={asset.sourceLicenseUrl} target="_blank" rel="noreferrer"
                            onClick={(event) => event.stopPropagation()}
                            className="text-[#93C5FD] underline underline-offset-2">Licence details</a>
                        )}
                      </div>
                    )}
                  </div>

                  {asset.kind === 'video' && !asset.proxyForAssetId && (
                    <button
                      type="button"
                      onClick={() => void enqueueProxyGeneration(asset)}
                      disabled={proxyBusyAssetId !== null}
                      title="Create a 960×540 H.264 editing proxy. The source video remains unchanged."
                      aria-label={proxyBusyAssetId === asset.id ? 'Generating media proxy' : 'Generate media proxy'}
                      className="p-1.5 rounded-md border border-[#355B53] bg-[#172C28] hover:bg-[#1E463E] text-[#8DE0CA] disabled:opacity-50 transition-colors shrink-0"
                    >
                      {proxyBusyAssetId === asset.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Video className="w-3.5 h-3.5" />}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onAddAssetToTimeline(asset)}
                    title={`Insert ${asset.name} at playhead`}
                    aria-label={`Insert ${asset.name} to timeline`}
                    className="p-1.5 rounded-md bg-[#252B35] hover:bg-[#2563EB] text-[#C8CDD6] hover:text-white transition-colors shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRemoveAssetId((current) => current === asset.id ? null : asset.id)}
                    title={`Remove ${asset.name} from this project`}
                    aria-label={`Remove ${asset.name} from project`}
                    aria-expanded={confirmRemoveAssetId === asset.id}
                    className="p-1.5 rounded-md text-[#7E8796] hover:text-[#FCA5A5] hover:bg-[#3B2026] transition-colors shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                {confirmRemoveAssetId === asset.id && (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-[#8B343C]/60 bg-[#28191D] px-2.5 py-2">
                    <span className="text-[10px] text-[#F5C2C7]">Remove from project bin?</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          onRemoveAsset(asset.id);
                          setConfirmRemoveAssetId(null);
                        }}
                        className="flex items-center gap-1 rounded-md bg-[#8F303A] px-2 py-1 text-[10px] font-semibold text-white hover:bg-[#A63B47]"
                      ><Check className="h-3 w-3" /> Remove</button>
                      <button
                        type="button"
                        onClick={() => setConfirmRemoveAssetId(null)}
                        aria-label="Cancel media removal"
                        className="rounded-md border border-[#45404A] p-1 text-[#C9B9BE] hover:bg-[#3A252B]"
                      ><X className="h-3 w-3" /></button>
                    </div>
                  </div>
                )}
              </React.Fragment>
            ))
          ))}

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
                    <label className="text-[10px] text-[#9AA8BB]">Weight
                      <select
                        aria-label="Text Font Weight"
                        value={String(selectedTextProps.fontWeight)}
                        onChange={(event) => onUpdateSelectedTextProps({ fontWeight: Number(event.target.value) })}
                        className="mt-1 w-full rounded-md border border-[#354052] bg-[#0E1219] px-2 py-1.5 text-xs text-white outline-none focus:border-[#5B8ED9]"
                      >
                        <option value="300">Light</option>
                        <option value="400">Regular</option>
                        <option value="500">Medium</option>
                        <option value="600">Semibold</option>
                        <option value="700">Bold</option>
                        <option value="800">Extra Bold</option>
                        <option value="900">Black</option>
                      </select>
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

        {activeTab === 'effects' && (
          <div className="space-y-2">
            <select
              aria-label="Apply effect"
              value=""
              disabled={!selectedClip || selectedClip.kind === 'audio' || selectedClip.kind === 'camera' || selectedClip.kind === 'light'}
              onChange={(event) => {
                const picked = filteredEffects.find((effect) => effect.type === event.target.value);
                if (!picked) return;
                onPreviewCatalogPreset(null);
                onApplyEffectToSelected(picked.type);
              }}
              className="w-full rounded border border-[#323845] bg-[#11151B] px-2 py-2 text-[11px] text-[#E6E8EC] outline-none disabled:opacity-45">
              <option value="">Choose effect ({filteredEffects.length})</option>
              {[...new Set(filteredEffects.map((effect) => effect.category))].map((category) => (
                <optgroup key={category} label={category}>
                  {filteredEffects.filter((effect) => effect.category === category).map((effect) => (
                    <option key={effect.type} value={effect.type}>{effect.name}</option>
                  ))}
                </optgroup>
              ))}
            </select>
            <p className="rounded border border-[#262B34] bg-[#14161A] px-2 py-1.5 text-[10px] text-[#8993A3]">
              {selectedClip ? 'Choose an effect to apply it to the selected visual layer.' : 'Select a visual layer first. Effect categories are grouped in the dropdown.'}
            </p>
          </div>
        )}

        {(['packs', 'sfx'] as LeftDockTab[]).includes(activeTab) && (
          <div className="space-y-1.5">
            {filteredPacks.slice(0, packLimit).map((preset) => {
              const isFavorite = favoriteIds.includes(preset.id);
              const isAsset = Boolean(preset.assetTemplate || preset.assetTemplates?.length);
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
                    event.dataTransfer.setData('application/x-kinetix-preset', JSON.stringify(preset));
                    event.dataTransfer.effectAllowed = 'copy';
                  }}
                  onMouseEnter={() => {
                    if (activeTab !== 'sfx' && !isAsset) onPreviewCatalogPreset(preset);
                  }}
                  onMouseLeave={() => onPreviewCatalogPreset(null)}
                  title={activeTab === 'sfx' ? undefined : isAsset ? 'Drag to the timeline or add as a new editable layer' : activeTab === 'transitions' ? 'Drag onto the edit point between two adjacent clips' : 'Drag onto a timeline clip to apply'}
                  className="rounded bg-[#14161A] border border-[#262B34] hover:border-[#3B82F6]/60 transition-colors p-2"
                >
                  <div className="flex items-start gap-2">
                    <div className="w-1 self-stretch min-h-8 rounded-full shrink-0" style={{ backgroundColor: preset.accentColor }} />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-medium text-[#E6E8EC] truncate">{preset.name}</span>
                        {preset.sfxPreset && <Volume2 className="w-3 h-3 text-[#14B8A6] shrink-0" aria-label="Includes SFX" />}
                      </div>
                      <div className="text-[10px] text-[#8D95A5]">{preset.vendor} · {preset.category}</div>
                      <div className="text-[10px] text-[#6E7685] mt-0.5 leading-snug">{activeTab === 'transitions' ? 'Drag to the join between two clips · Applied at the cut point' : preset.description}</div>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => toggleFavorite(preset.id)}
                        aria-label={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                        aria-pressed={isFavorite}
                        title={isFavorite ? 'Remove favorite' : 'Save favorite'}
                        className={`p-1 rounded hover:bg-[#292D36] ${isFavorite ? 'text-[#FBBF24]' : 'text-[#687182] hover:text-white'}`}
                      ><Star className={`w-3.5 h-3.5 ${isFavorite ? 'fill-current' : ''}`} /></button>
                      <span className={`text-[9px] font-medium px-1.5 py-0.5 rounded ${isAsset ? 'bg-[#17332F] text-[#5EEAD4]' : 'bg-[#232730] text-[#93C5FD]'}`}>{isAsset ? 'ASSET' : 'LIVE'}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 mt-2 pl-3">
                    {activeTab === 'sfx' ? (
                      <>
                        <button type="button" onClick={() => onPreviewSfx(preset.sfxPreset!)} className="px-2 py-1 rounded bg-[#1E3332] hover:bg-[#24504D] text-[10px] text-[#5EEAD4]">Play</button>
                        <button type="button" onClick={() => onAddSfxToTimeline(preset.sfxPreset!)} className="ml-auto px-2.5 py-1 rounded bg-[#26364D] hover:bg-[#31517A] text-[10px] font-semibold text-[#BFDBFE]">Add to Timeline</button>
                      </>
                    ) : (
                      <>
                        {preset.sfxPreset && <button type="button" onClick={() => onPreviewSfx(preset.sfxPreset!)} className="px-2 py-1 rounded bg-[#1E3332] hover:bg-[#24504D] text-[10px] text-[#5EEAD4]">Play SFX</button>}
                        <button
                          type="button"
                          disabled={needsSelectedClip}
                          onClick={() => { onPreviewCatalogPreset(null); onApplyCatalogPreset(preset); }}
                          className="ml-auto px-2.5 py-1 rounded bg-[#26364D] hover:bg-[#31517A] text-[10px] font-semibold text-[#BFDBFE] disabled:opacity-35 disabled:cursor-not-allowed"
                        >{isAsset ? 'Add to Timeline' : 'Apply'}</button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}

            {filteredPacks.length > packLimit && (
              <button
                type="button"
                onClick={() => setPackLimit((n) => n + 80)}
                className="w-full py-1.5 rounded bg-[#232730] hover:bg-[#2C313D] text-xs font-medium text-[#93C5FD]"
              >
                Load More Presets ({filteredPacks.length - packLimit} remaining)
              </button>
            )}
          </div>
        )}

        {activeTab === 'transitions' && (
          <div className="space-y-2">
            <select
              aria-label="Choose transition"
              value={selectedTransition && selectedTransition.id === selectedTransitionId ? selectedTransitionId : ''}
              onChange={(event) => setSelectedTransitionId(event.target.value)}
              className="w-full rounded border border-[#323845] bg-[#11151B] px-2 py-2 text-[11px] text-[#E6E8EC] outline-none">
              <option value="">Choose transition ({filteredPacks.length})</option>
              {[...new Set(filteredPacks.map((preset) => preset.vendor))].map((vendor) => (
                <optgroup key={vendor} label={vendor}>
                  {filteredPacks.filter((preset) => preset.vendor === vendor).map((preset) => (
                    <option key={preset.id} value={preset.id}>{preset.name}</option>
                  ))}
                </optgroup>
              ))}
            </select>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!selectedTransition || (!selectedClip && selectedClipIds.length === 0)}
                onClick={() => {
                  if (!selectedTransition) return;
                  onPreviewCatalogPreset(null);
                  onApplyCatalogPreset(selectedTransition);
                }}
                className="flex-1 rounded bg-[#26364D] px-2.5 py-2 text-[10px] font-semibold text-[#BFDBFE] hover:bg-[#31517A] disabled:cursor-not-allowed disabled:opacity-40">
                Apply Transition
              </button>
              <button
                type="button"
                draggable={Boolean(selectedTransition)}
                disabled={!selectedTransition}
                onDragStart={(event) => {
                  if (!selectedTransition) return;
                  event.dataTransfer.setData('application/x-kinetix-preset', JSON.stringify(selectedTransition));
                  event.dataTransfer.effectAllowed = 'copy';
                }}
                className="rounded border border-[#323845] bg-[#141A23] px-2.5 py-2 text-[10px] font-semibold text-[#AFC4E0] disabled:opacity-40">
                Drag to Cut
              </button>
            </div>
            <p className="rounded border border-[#262B34] bg-[#14161A] px-2 py-1.5 text-[10px] text-[#8993A3]">
              {selectedTransition ? selectedTransition.description : 'Choose a transition, then apply it to selected clips or drag it to an edit point.'}
            </p>
          </div>
        )}

        {activeTab === 'free-assets' && (
          <div className="space-y-2">
            <div className="rounded border border-[#2B303A] bg-[#14161A] p-2.5 space-y-2">
              <div className="grid grid-cols-[1fr_auto] gap-1.5">
                <input
                  type="search"
                  aria-label="Search free licensed media"
                  placeholder="Search free images or video..."
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => { if (event.key === 'Enter') void searchFreeAssets(); }}
                  className="min-w-0 rounded border border-[#303744] bg-[#11151B] px-2 py-1.5 text-[11px] text-[#E6E8EC] outline-none"
                />
                <button
                  type="button"
                  onClick={() => void searchFreeAssets()}
                  disabled={query.trim().length < 2 || freeAssetLoading}
                  className="flex items-center justify-center gap-1 rounded bg-[#26364D] px-2.5 py-1.5 text-[10px] font-semibold text-[#BFDBFE] disabled:opacity-40"
                >
                  {freeAssetLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Search className="h-3 w-3" />}
                  Search
                </button>
              </div>
              <select
                aria-label="Free asset type"
                value={freeAssetType}
                onChange={(event) => setFreeAssetType(event.target.value as 'image' | 'video')}
                className="w-full rounded border border-[#303744] bg-[#11151B] px-2 py-1.5 text-[11px] text-[#E6E8EC]"
              >
                <option value="image">Images</option>
                <option value="video">Video clips</option>
              </select>
              <p className="text-[9px] leading-relaxed text-[#7F8B9C]">
                Wikimedia Commons search. Results are filtered to Public Domain, CC0, Creative Commons BY/BY-SA or GFDL and include creator, licence and source links. Check the source page before commercial use.
              </p>
            </div>
            {freeAssetError && (
              <div className="rounded border border-[#6B3434] bg-[#29191B] p-2 text-[10px] text-[#F3B7B7]">{freeAssetError}</div>
            )}
            {freeAssetResults.map((asset) => (
              <div key={asset.id} className="flex gap-2 rounded border border-[#2B303A] bg-[#14161A] p-2">
                <img src={asset.thumbnail} alt="" loading="lazy" className="h-16 w-20 shrink-0 rounded object-cover bg-[#0B0D11]" />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="line-clamp-2 text-[10px] font-semibold text-[#E6E8EC]">{asset.name}</div>
                  <div className="text-[9px] text-[#9BA1AD]">By {asset.creator}</div>
                  <div className="text-[9px] font-semibold text-[#8DDAC6]">{asset.license}</div>
                  <div className="flex items-center gap-2 text-[9px]">
                    <a href={asset.pageUrl} target="_blank" rel="noreferrer" className="text-[#93C5FD] underline">Source & licence</a>
                    <button type="button" onClick={() => addFreeAsset(asset)} className="ml-auto rounded bg-[#263B58] px-2 py-1 font-semibold text-[#DBEAFE] hover:bg-[#31527A]">Add to Project</button>
                  </div>
                </div>
              </div>
            ))}
            {!freeAssetLoading && freeAssetResults.length === 0 && !freeAssetError && (
              <p className="py-5 text-center text-[10px] text-[#7E899A]">Search to find licence-filtered media from Wikimedia Commons.</p>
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
            sourceUrl={trackerSourceUrl}
            fps={fps}
            compositionWidth={compositionWidth}
            compositionHeight={compositionHeight}
            onUpdateTrackData={onUpdateTrackData}
            onApplyTrackToLayer={onApplyTrackToLayer}
          />
        )}

        {activeTab === 'matte' && (
          <PersonMattePanel
            selectedClip={selectedClip}
            sourceUrl={trackerSourceUrl}
            playheadTime={playheadTime}
            fps={fps}
            onApply={onApplyPersonMatte}
          />
        )}

        {activeTab === 'ofx' && (
          <OfxPluginsPanel
            selectedClip={selectedClip}
            sourceUrl={ofxSourceUrl}
            onApplyToClip={onApplyNativeOfxRender}
            onAddToTimeline={onAddNativeOfxEffect}
          />
        )}

        {activeTab === 'captions' && (
          <CaptionsPanel
            allClips={allClips}
            selectedClip={selectedClip}
            playheadTime={playheadTime}
            audioSources={captionAudioSources}
            onCreateCaptionClip={onCreateCaptionClip}
            onUpdateCaptions={onUpdateCaptions}
            onTranscribeAudio={handleTranscribeAudio}
          />
        )}

        {activeTab === 'ai' && (
          <div className="space-y-3 p-1">
            <div className="rounded border border-[#2B303A] bg-[#14161A] p-2 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[#D6D9E0]">Gemini API Key</span>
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
                {window.kinetixDesktop
                  ? 'Saved encrypted on this device. The key is hidden after saving and never added to project files.'
                  : 'Saved for this browser session only. The key is hidden after saving and never added to project files.'}
              </p>
            </div>

            <div className="rounded border border-[#2B303A] bg-[#14161A] p-2.5 space-y-2">
              <div className="flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-[#F59E0B]" />
                <span className="text-[11px] font-semibold text-[#E6E8EC]">Generative Object Removal · Still Image</span>
              </div>
              <p className="text-[9px] leading-relaxed text-[#8D95A5]">
                Select an image layer and enable its mask. The white mask area is sent to Gemini image editing; this does not propagate across video frames.
              </p>
              <textarea
                rows={2}
                value={inpaintPrompt}
                onChange={(event) => setInpaintPrompt(event.target.value)}
                aria-label="Object removal instruction"
                className="w-full resize-none rounded border border-[#303744] bg-[#11151B] px-2 py-1.5 text-[10px] text-[#E6E8EC]"
              />
              <button
                type="button"
                onClick={() => void handleInpaintSubmit()}
                disabled={!selectedClip || selectedClip.kind !== 'image' || !selectedClip.mask?.enabled || inpaintLoading || !inpaintPrompt.trim()}
                className="flex w-full items-center justify-center gap-1.5 rounded bg-[#6B4A23] px-2.5 py-2 text-[10px] font-semibold text-[#FFE2B8] hover:bg-[#865E2D] disabled:opacity-40"
              >
                {inpaintLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                {inpaintLoading ? 'Removing Object…' : 'Remove Masked Object'}
              </button>
              {inpaintError && <p className="text-[10px] leading-relaxed text-[#F3B7B7]">{inpaintError}</p>}
              {inpaintStatus && <p className="text-[10px] text-[#82D8C5]">{inpaintStatus}</p>}
              {!selectedClip || selectedClip.kind !== 'image' || !selectedClip.mask?.enabled ? (
                <p className="text-[9px] text-[#7F8795]">Requires a selected still-image layer with an enabled mask.</p>
              ) : null}
            </div>

            {/* AI Director Editing */}
            <form onSubmit={handleAiSubmit} className="space-y-2">
              <div className="text-xs font-semibold text-[#E6E8EC] flex items-center gap-1.5">
                <Wand2 className="w-3.5 h-3.5 text-[#3B82F6]" />
                <span>AI Director &amp; Motion Generator</span>
              </div>
              <textarea
                rows={3}
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                placeholder="Describe an edit, 3D camera move, lighting rig, transition, or kinetic title..."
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
                    <span>Generating Edit...</span>
                  </>
                ) : (
                  <>
                    <Wand2 className="w-3.5 h-3.5" />
                    <span>Run AI Edit</span>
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
