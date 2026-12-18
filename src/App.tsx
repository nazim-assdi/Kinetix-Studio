import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AnimatableProperty,
  BlendMode,
  ColorWheelGrade,
  CameraTrackSolution,
  ColorNodeGraph,
  CompositionSettings,
  CompositionStackEntry,
  ContentAwareFillSettings,
  NestedCompositionData,
  EasingType,
  EffectType,
  EffectItem,
  LayerMask,
  RotoBrushData,
  RotoBrushFrame,
  RotoBrushSeed,
  RotoAiMode,
  MediaKind,
  MotionPresetItem,
  MotionTrackData,
  PathPoint,
  PaintStroke,
  ProjectAsset,
  SavedProjectPayload,
  TimelineClip,
  ClipSpeedChangeOptions,
  TimelineTransition,
  TimelineMarker,
  TimelineTrack,
  SpeedRampPoint,
  SynthPreset,
  ToolMode,
  ViewLayoutMode,
  TrackMatteMode,
  WorkAreaRange,
  WorkspacePreset,
  TextLayerProps,
  ViewportOrbitState,
} from './types/editor';
import {
  INITIAL_ASSETS,
  INITIAL_CLIPS,
  INITIAL_COMPOSITION,
  INITIAL_TRACKS,
  generateWaveformPeaks,
} from './data/demoProject';
import { applyMotionPresetToClip } from './data/motionPresets';
import { applyCatalogMotionVariant, buildCatalogColorGrade } from './engine/catalogVariants';
import { DAVINCI_LUTS, DEFAULT_COLOR_GRADE } from './data/megaCatalog';
import { renderProceduralTextureDataUrl } from './data/textureLibrary';
import { renderGraphicSvgDataUrl } from './data/graphicAssetLibrary';
import {
  evaluateAnimatableValue,
  evaluateClipTransform,
  getClipSourceElapsedTime,
  moveKeyframe,
  removeKeyframeAtTime,
  togglePropertyKeyframing,
  updateKeyframeEasing,
  upsertKeyframe,
  updateMaskAtTime,
} from './engine/keyframes';
import {
  createEffectInstance,
  EFFECT_LIBRARY,
  createCompanionAudioClip,
  dedupeEffectStack,
  duplicateClip,
  pasteTimelineClipsAtTime,
  findAvailableTrackForInsertion,
  freezeFrameClip,
  rippleDeleteClip,
  rippleDeleteGap,
  splitClipAtTime,
  splitClipsAtTime,
  trimClipEdge,
} from './engine/timelineOps';
import {
  parseIllustratorLayersFromText,
  parsePsdLayersFromBuffer,
  parseSvgLayersFromText,
} from './engine/layerImporter';
import { applyTrackPointsToTargetClip } from './engine/motionTracker';
import { reparentClipPreservingWorldTransform } from './engine/math3d';
import { isSupported3DModelExtension, KINETIX_DEFAULT_ORBIT_VIEW } from './engine/scene3dViewportProfile';
import type { LayerSwitch } from './engine/layerSwitches';
import { clamp, snapToFrame } from './engine/timecode';
import { computePreviewLayerAlignment, type PreviewLayerAlignment } from './engine/previewAlignment';
import { findTimelineEditPoint, getClipIdsAtEditPoint, nudgeTimelineClips } from './engine/adobeTimelineWorkflow';
import { parseSrtSubtitles } from './engine/srt';
import { toggleEffectParamKeyframe, toggleEffectParamKeyframing, updateEffectParamValue } from './engine/effectKeyframes';
import { captureClipFrameForRotoBrush, createMediaCache } from './renderer/canvasRenderer';
import { combineRotoAiMattes, decodeRotoAlpha, encodeRotoAlpha, segmentRotoSubject } from './engine/rotoBrush';
import { generateLocalEditPlan } from './engine/localAiDirector';
import { createSpeechCutPieces, createTranscriptPaperEdit, type SpeechInterval } from './engine/speechAnalysis';
import { propagateRotoMatteFrame } from './engine/rotoTracking';
import { getRotoAiBackend, isRotoAiModelReady, resizeRotoAlphaMask, segmentRotoAiMatteFromRgba } from './engine/aiRotoSegmentation';
import { loadNamedProject, loadProjectFromIndexedDb, requestPersistentProjectStorage, saveNamedProject, saveProjectToIndexedDb, saveProjectRecoveryPoint } from './engine/projectStorage';
import { AUTO_PROXY_MAX_HEIGHT, getVideoPosterSize, shouldAutoGenerateProxy } from './engine/automation';
import { orderFusionEffectIds } from './engine/fusionGraph';
import { evaluateColorNodeGraph } from './engine/colorGraph';
import { createTimelineTransition, findAdjacentOutgoingClip, resolveTransitionPairForClip } from './engine/transitions';
import { ProjectManagerModal } from './components/ProjectManagerModal';
import { audioEngine } from './audio/audioEngine';
import { TopToolbar } from './components/TopToolbar';
import { AudioStudio, type AudioStudioInputSource, type AudioStudioStem } from './components/AudioStudio';
import { LeftDockTab, ProjectBinPanel } from './components/ProjectBinPanel';
import { ProgramMonitor } from './components/ProgramMonitor';
import { EffectControlsPanel } from './components/EffectControlsPanel';
import { TimelinePanel } from './components/TimelinePanel';
import { ExportModal } from './components/ExportModal';
import { ShortcutsModal } from './components/ShortcutsModal';
import { ExtensionsManager, type ExtensionApiAction } from './components/ExtensionsManager';
import { NMotionPanel } from './components/NMotionPanel';
import { WorkspaceManagerModal, type SavedWorkspaceProfile } from './components/WorkspaceManagerModal';
import { BezierGraphEditorModal } from './components/BezierGraphEditorModal';
import { matchesShortcut, readShortcutBindings, writeShortcutBindings, DEFAULT_SHORTCUT_BINDINGS, type ShortcutAction, type ShortcutBindings } from './data/keyboardShortcuts';
import { SequenceSetupModal } from './components/SequenceSetupModal';
import { DockablePanelFrame, type DockDropZone, type PanelRect, type StudioPanelId } from './components/DockablePanelFrame';
import type { UserMotionTemplate } from './components/StudioToolsPanel';


const PANEL_LAYOUT_KEY = 'kinetix_workspace_panel_layout_v3';
const CUSTOM_WORKSPACES_KEY = 'kinetix_custom_workspaces_v1';
type StudioPanelLayout = Record<StudioPanelId, PanelRect>;
type DockPanelKey = 'inspector' | 'project' | 'preview' | 'timeline';
interface DockTabGroup {
  id: string;
  panelIds: DockPanelKey[];
  activePanelId: DockPanelKey;
}
const DOCK_GROUPS_KEY = 'kinetix_dock_tab_groups_v1';
const DOCK_PANEL_KEYS: DockPanelKey[] = ['inspector', 'project', 'preview', 'timeline'];

function syncDockGroupRects(layout: StudioPanelLayout, groups: DockTabGroup[]): StudioPanelLayout {
  const next = { ...layout };
  groups.forEach((group) => {
    if (group.panelIds.length < 2) return;
    const anchorId: StudioPanelId = group.panelIds[0] === 'inspector' ? 'controls' : group.panelIds[0];
    const rect = next[anchorId];
    group.panelIds.forEach((id) => {
      if (id === 'inspector') {
        next.controls = rect;
        next.text = rect;
        next.shape = rect;
      } else {
        next[id] = rect;
      }
    });
  });
  return next;
}

function readDockTabGroups(): DockTabGroup[] {
  const defaults = DOCK_PANEL_KEYS.map((id) => ({
    id: `dock-${id}`,
    panelIds: [id],
    activePanelId: id,
  }));
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(DOCK_GROUPS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<DockTabGroup>[];
    if (!Array.isArray(parsed)) return defaults;
    const seen = new Set<DockPanelKey>();
    const groups: DockTabGroup[] = [];
    parsed.forEach((entry, index) => {
      if (!entry || !Array.isArray(entry.panelIds)) return;
      const panelIds = entry.panelIds.filter((id): id is DockPanelKey => {
        if (!DOCK_PANEL_KEYS.includes(id as DockPanelKey) || seen.has(id as DockPanelKey)) return false;
        seen.add(id as DockPanelKey);
        return true;
      });
      if (!panelIds.length) return;
      const activePanelId = panelIds.includes(entry.activePanelId as DockPanelKey)
        ? entry.activePanelId as DockPanelKey
        : panelIds[0];
      groups.push({
        id: typeof entry.id === 'string' && entry.id ? entry.id : `dock-restored-${index}`,
        panelIds,
        activePanelId,
      });
    });
    DOCK_PANEL_KEYS.forEach((id) => {
      if (!seen.has(id)) groups.push({ id: `dock-${id}`, panelIds: [id], activePanelId: id });
    });
    return groups;
  } catch {
    return defaults;
  }
}

type PanelLayoutMode = 'narrow' | 'compact' | 'wide';

function getPanelLayoutMode(width: number, height: number): PanelLayoutMode {
  if (width < 1120) return 'narrow';
  if (width < 1500 || height < 800) return 'compact';
  return 'wide';
}

function createDefaultPanelLayout(availableWidth?: number, availableHeight?: number): StudioPanelLayout {
  const viewportWidth = Math.max(400, Math.floor(availableWidth ??
    (typeof window === 'undefined' ? 1600 : window.innerWidth)));
  // The work area is the <main> stage, below the toolbar and above the footer.
  const stageHeight = Math.max(300, Math.floor(availableHeight ??
    (typeof window === 'undefined' ? 904 : window.innerHeight - 76)));
  const mode = getPanelLayoutMode(viewportWidth, stageHeight);

  if (mode !== 'wide') {
    // Compact NLE layout: the monitor gets the largest uninterrupted area and
    // the timeline spans the full width instead of sharing the monitor column.
    const timelineHeight = Math.round(Math.max(150, Math.min(245, stageHeight * 0.30)));
    const topHeight = Math.max(170, stageHeight - timelineHeight - 24);
    const timelineY = Math.min(stageHeight - 130, topHeight + 16);

    if (mode === 'narrow') {
      // On narrow monitors, stack Project and Inspector in a slim left column.
      // Preview stays wide on the right; Timeline uses the whole lower row.
      const sideWidth = Math.round(Math.max(145, Math.min(205, viewportWidth * 0.19)));
      const previewX = sideWidth + 16;
      const previewWidth = Math.max(180, viewportWidth - previewX - 8);
      const projectHeight = Math.round(Math.max(150, Math.min(topHeight * 0.46, topHeight - 158)));
      const controlsY = 8 + projectHeight + 8;
      const controlsHeight = Math.max(140, topHeight - projectHeight - 8);
      return {
        controls: { x: 8, y: controlsY, w: sideWidth, h: controlsHeight },
        text: { x: 8, y: controlsY, w: sideWidth, h: controlsHeight },
        shape: { x: 8, y: controlsY, w: sideWidth, h: controlsHeight },
        project: { x: 8, y: 8, w: sideWidth, h: projectHeight },
        preview: { x: previewX, y: 8, w: previewWidth, h: topHeight },
        timeline: { x: 8, y: timelineY, w: viewportWidth - 16, h: Math.max(120, stageHeight - timelineY - 8) },
      };
    }

    // Medium/small desktop monitors use compact left and right docks with a
    // wide center monitor. The timeline is a full-width lower workspace row.
    const projectWidth = Math.round(Math.max(180, Math.min(230, viewportWidth * 0.16)));
    const controlsWidth = Math.round(Math.max(190, Math.min(240, viewportWidth * 0.17)));
    const previewX = projectWidth + 16;
    const previewWidth = Math.max(220, viewportWidth - previewX - controlsWidth - 24);
    return {
      controls: { x: viewportWidth - controlsWidth - 8, y: 8, w: controlsWidth, h: topHeight },
      text: { x: viewportWidth - controlsWidth - 8, y: 8, w: controlsWidth, h: topHeight },
      shape: { x: viewportWidth - controlsWidth - 8, y: 8, w: controlsWidth, h: topHeight },
      project: { x: 8, y: 8, w: projectWidth, h: topHeight },
      preview: { x: previewX, y: 8, w: previewWidth, h: topHeight },
      timeline: { x: 8, y: timelineY, w: viewportWidth - 16, h: Math.max(120, stageHeight - timelineY - 8) },
    };
  }

  // Large monitors retain the spacious three-column editing workspace.
  const controlsHeight = Math.max(130, stageHeight - 16);
  const sideWidth = Math.round(Math.max(180, Math.min(320, viewportWidth * 0.20)));
  const controlsWidth = sideWidth;
  const rightX = sideWidth + 16;
  const rightWidth = Math.max(220, viewportWidth - rightX - controlsWidth - 28);
  return {
    controls: { x: viewportWidth - controlsWidth - 8, y: 8, w: controlsWidth, h: controlsHeight },
    text: { x: viewportWidth - controlsWidth - 8, y: 8, w: controlsWidth, h: controlsHeight },
    shape: { x: viewportWidth - controlsWidth - 8, y: 8, w: controlsWidth, h: controlsHeight },
    project: { x: 8, y: 8, w: sideWidth, h: Math.max(150, stageHeight - 16) },
    preview: { x: rightX, y: 8, w: rightWidth, h: Math.max(170, Math.round(stageHeight * 0.58)) },
    timeline: {
      x: rightX,
      y: Math.round(stageHeight * 0.60),
      w: rightWidth,
      h: Math.max(130, Math.round(stageHeight * 0.37)),
    },
  };
}

function fitPanelLayoutToBounds(layout: StudioPanelLayout, width: number, height: number): StudioPanelLayout {
  const safeWidth = Math.max(160, Math.floor(width));
  const safeHeight = Math.max(140, Math.floor(height));
  const minWidth = Math.min(safeWidth < 900 ? 140 : 160, safeWidth - 16);
  const minHeight = Math.min(140, safeHeight - 16);
  const fitted = {} as StudioPanelLayout;
  (Object.keys(layout) as StudioPanelId[]).forEach((id) => {
    const rect = layout[id];
    const w = Math.max(minWidth, Math.min(safeWidth - 16, rect.w));
    const h = Math.max(minHeight, Math.min(safeHeight - 16, rect.h));
    fitted[id] = {
      x: Math.max(8, Math.min(safeWidth - w - 8, rect.x)),
      y: Math.max(8, Math.min(safeHeight - h - 8, rect.y)),
      w,
      h,
    };
  });
  return fitted;
}

function readPanelLayout(): StudioPanelLayout {
  const defaults = createDefaultPanelLayout();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(PANEL_LAYOUT_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as {
      mode?: PanelLayoutMode;
      layout?: Partial<StudioPanelLayout>;
    };
    const currentMode = getPanelLayoutMode(window.innerWidth, Math.max(300, window.innerHeight - 76));
    if (parsed.mode && parsed.mode !== currentMode) return defaults;
    const storedLayout = parsed.layout;
    if (!storedLayout) return defaults;
    const result = { ...defaults };
    (Object.keys(defaults) as StudioPanelId[]).forEach((id) => {
      const rect = storedLayout[id];
      if (
        rect &&
        [rect.x, rect.y, rect.w, rect.h].every((value) => Number.isFinite(value)) &&
        rect.w >= 140 &&
        rect.h >= 120
      ) {
        result[id] = {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          w: Math.round(rect.w),
          h: Math.round(rect.h),
        };
      }
    });
    return result;
  } catch {
    return defaults;
  }
}

const AUTOSAVE_KEY = 'kinetix_studio_autosave_v1';

function readAutosaveProject(): SavedProjectPayload | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedProjectPayload;
    if (
      parsed &&
      parsed.composition &&
      Array.isArray(parsed.tracks) &&
      Array.isArray(parsed.clips) &&
      parsed.tracks.length > 0
    ) {
      return parsed;
    }
  } catch {
    // ignore corrupt cache
  }
  return null;
}

async function makePortableMediaUrl(
  url: string | undefined,
  cache: Map<string, string>
): Promise<string | undefined> {
  const isBlob = Boolean(url?.startsWith('blob:'));
  const isManagedRender = Boolean(url?.startsWith('http://127.0.0.1:49327/api/rendered/'));
  if (!url || (!isBlob && !isManagedRender)) return url;
  const cached = cache.get(url);
  if (cached) return cached;

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error('A media file could not be read while saving the project.');
  }
  const blob = await response.blob();
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Could not package an imported media file.'));
    };
    reader.onerror = () => reject(reader.error ?? new Error('Could not read imported media.'));
    reader.readAsDataURL(blob);
  });
  cache.set(url, dataUrl);
  return dataUrl;
}

function stripClipSource(clip: TimelineClip): TimelineClip {
  const { src: _src, proxyId: _proxyId, proxySrc: _proxySrc, ...rest } = clip;
  return {
    ...rest,
    precompData: clip.precompData ? { ...clip.precompData, clips: clip.precompData.clips.map(stripClipSource) } : undefined,
  };
}

function restoreClipSource(clip: TimelineClip, assetById: Map<string, ProjectAsset>): TimelineClip {
  return {
    ...clip,
    effects: dedupeEffectStack(clip.effects ?? []),
    src: assetById.get(clip.assetId)?.src ?? clip.src,
    proxyId: assetById.get(clip.assetId)?.proxyId ?? clip.proxyId,
    proxySrc: assetById.get(clip.assetId)?.proxySrc ?? clip.proxySrc,
    precompData: clip.precompData ? { ...clip.precompData, clips: clip.precompData.clips.map((child) => restoreClipSource(child, assetById)) } : undefined,
  };
}

async function createPortableProjectPayload(
  project: Omit<SavedProjectPayload, 'version' | 'savedAt' | 'assets'> & { assets: ProjectAsset[] },
  mediaCache: Map<string, string> = new Map(),
  includeDesktopMediaMetadata = false
): Promise<SavedProjectPayload> {
  const savedAssets = await Promise.all(project.assets.map(async (asset) => {
    const src = await makePortableMediaUrl(asset.src, mediaCache);
    const thumbnail = asset.thumbnail === asset.src ? undefined : await makePortableMediaUrl(asset.thumbnail, mediaCache);
    const defaultPrecomp = asset.defaultPrecomp ? { ...asset.defaultPrecomp, clips: asset.defaultPrecomp.clips.map(stripClipSource) } : undefined;
    return {
      ...asset,
      src,
      thumbnail,
      defaultPrecomp,
      // Local autosaves can resume proxy generation/reuse; exported project files
      // must not contain the creator's machine-specific absolute paths or localhost URLs.
      sourcePath: includeDesktopMediaMetadata ? asset.sourcePath : undefined,
      proxyId: includeDesktopMediaMetadata ? asset.proxyId : undefined,
      proxySrc: includeDesktopMediaMetadata ? asset.proxySrc : undefined,
    };
  }));
  const savedStack = project.compositionStack?.map((entry) => ({ ...entry, clips: entry.clips.map(stripClipSource) }));
  return {
    version: 2, savedAt: new Date().toISOString(), composition: project.composition, tracks: project.tracks,
    clips: project.clips.map(stripClipSource), assets: savedAssets, markers: project.markers, workArea: project.workArea,
    compositionStack: savedStack,
    sharedSceneDocument: project.sharedSceneDocument,
  };
}

function restoreProjectMedia(payload: SavedProjectPayload): SavedProjectPayload {
  const baseAssets = (payload.assets ?? []).map((asset) => ({ ...asset, thumbnail: asset.thumbnail ?? asset.src }));
  const assetById = new Map(baseAssets.map((asset) => [asset.id, asset]));
  const assets = baseAssets.map((asset) => ({
    ...asset,
    defaultPrecomp: asset.defaultPrecomp ? { ...asset.defaultPrecomp, clips: asset.defaultPrecomp.clips.map((clip) => restoreClipSource(clip, assetById)) } : undefined,
  }));
  return {
    ...payload, assets, clips: payload.clips.map((clip) => restoreClipSource(clip, assetById)),
    compositionStack: payload.compositionStack?.map((entry) => ({ ...entry, clips: entry.clips.map((clip) => restoreClipSource(clip, assetById)) })),
  };
}

function createCompactAutosave(payload: SavedProjectPayload): SavedProjectPayload {
  return {
    ...payload,
    assets: payload.assets?.map(({ src: _src, thumbnail: _thumbnail, ...asset }) => ({
      ...asset,
      defaultPrecomp: asset.defaultPrecomp ? { ...asset.defaultPrecomp, clips: asset.defaultPrecomp.clips.map(stripClipSource) } : undefined,
    })),
    clips: payload.clips.map(stripClipSource),
    compositionStack: payload.compositionStack?.map((entry) => ({ ...entry, clips: entry.clips.map(stripClipSource) })),
  };
}

interface TimelineSnapshot {
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  sharedSceneDocument?: string;
}

interface AiAction {
  actionType: string;
  targetClipId?: string;
  targetLayerName?: string;
  newName?: string;
  startTime?: number;
  time?: number;
  property?: AnimatableProperty;
  value?: number;
  layerKind?: MediaKind;
  name?: string;
  textContent?: string;
  color?: string;
  duration?: number;
  effectType?: EffectType;
  presetId?: string;
  is3D?: boolean;
  x?: number;
  y?: number;
  z?: number;
  scale?: number;
  rotationX?: number;
  rotationY?: number;
  rotation?: number;
  lightType?: 'point' | 'spot' | 'ambient' | 'parallel';
  intensity?: number;
  fov?: number;
  exposure?: number;
  contrast?: number;
  saturation?: number;
  temp?: number;
  tint?: number;
  maskShape?: 'rect' | 'rounded-rect' | 'ellipse';
  maskX?: number;
  maskY?: number;
  maskWidth?: number;
  maskHeight?: number;
  maskFeather?: number;
  maskInverted?: boolean;
  transitionDirection?: 'left' | 'right' | 'up' | 'down';
  trimStart?: number;
  trimEnd?: number;
  endTime?: number;
  speed?: number;
  volume?: number;
}

export default function App() {
  const initialSave = useMemo(() => readAutosaveProject(), []);
  const [composition, setComposition] = useState<CompositionSettings>(
    initialSave?.composition ?? INITIAL_COMPOSITION
  );
  const [compositionStack, setCompositionStack] = useState<CompositionStackEntry[]>(initialSave?.compositionStack ?? []);
  const [assets, setAssets] = useState<ProjectAsset[]>(initialSave?.assets ?? INITIAL_ASSETS);
  const [proxyProgress, setProxyProgress] = useState<Record<string, number>>({});
  const [tracks, setTracks] = useState<TimelineTrack[]>(
    initialSave?.tracks ?? INITIAL_TRACKS
  );
  const [clips, setClips] = useState<TimelineClip[]>(
    (initialSave?.clips ?? INITIAL_CLIPS).map((clip) => ({
      ...clip,
      effects: dedupeEffectStack(clip.effects ?? []),
    }))
  );
  const [sharedSceneDocument, setSharedSceneDocument] = useState<string>(initialSave?.sharedSceneDocument ?? '');
  const [sharedSceneSelectedObjectId, setSharedSceneSelectedObjectId] = useState<string | null>(null);
  const [exportOrbitView, setExportOrbitView] = useState<ViewportOrbitState>(KINETIX_DEFAULT_ORBIT_VIEW);
  const [isOrbitPreviewActive, setIsOrbitPreviewActive] = useState(false);
  const timelineEndTime = useMemo(
    () => clips.reduce((end, clip) => Math.max(end, clip.start + clip.duration), composition.duration),
    [clips, composition.duration]
  );
  const [markers, setMarkers] = useState<TimelineMarker[]>(
    initialSave?.markers ?? []
  );
  const [workArea, setWorkArea] = useState<WorkAreaRange>(
    initialSave?.workArea ?? {
      enabled: false,
      inTime: 0,
      outTime: (initialSave?.composition ?? INITIAL_COMPOSITION).duration,
    }
  );

  // Keep sequence/render duration in sync with the furthest placed timeline clip.
  // Some insertion paths (voiceover, generated layers and returned media) do not
  // go through the standard import handler that extends composition.duration.
  useEffect(() => {
    if (!Number.isFinite(timelineEndTime) || timelineEndTime <= composition.duration + 0.001) return;
    const nextDuration = timelineEndTime;
    setComposition((current) => current.duration >= nextDuration
      ? current
      : { ...current, duration: nextDuration });
    setWorkArea((current) => {
      if (current.enabled || current.outTime < composition.duration - 0.01) return current;
      return { ...current, outTime: Math.max(current.outTime, nextDuration) };
    });
  }, [timelineEndTime, composition.duration]);

  const [past, setPast] = useState<TimelineSnapshot[]>([]);
  const [future, setFuture] = useState<TimelineSnapshot[]>([]);

  const [workspace, setWorkspace] = useState<WorkspacePreset>('compositing');
  const [leftTab, setLeftTab] = useState<LeftDockTab>('bin');
  const [viewLayout, setViewLayout] = useState<ViewLayoutMode>('1-view');
  const [previewPreset, setPreviewPreset] = useState<MotionPresetItem | null>(null);
  const [autoSaveEnabled, setAutoSaveEnabled] = useState(() => {
    try { return window.localStorage.getItem('kinetix_autosave_enabled_v1') !== 'false'; }
    catch { return true; }
  });
  const [autoProxyEnabled, setAutoProxyEnabled] = useState(() => {
    try { return window.localStorage.getItem('kinetix_auto_proxy_enabled_v1') !== 'false'; }
    catch { return true; }
  });
  const [projectStorageReady, setProjectStorageReady] = useState(false);
  const [sequenceSetupOpen, setSequenceSetupOpen] = useState(false);
  const [sequenceSetupMode, setSequenceSetupMode] = useState<'create' | 'edit' | 'launch'>('create');
  const [hasRestorableProject, setHasRestorableProject] = useState(Boolean(initialSave));
  const [tool, setTool] = useState<ToolMode>('select');
  const [rotoAiStatus, setRotoAiStatus] = useState('AI Person Matte · model loads on first stroke');
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [loopEnabled, setLoopEnabled] = useState(true);

  const [playheadTime, setPlayheadTime] = useState(1.2);
  const [isPlaying, setIsPlaying] = useState(false);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [selectedClipIds, setSelectedClipIds] = useState<string[]>([]);
  const [timelineClipClipboard, setTimelineClipClipboard] = useState<TimelineClip[]>([]);
  const [selectedProjectAssetIds, setSelectedProjectAssetIds] = useState<string[]>([]);

  const [exportOpen, setExportOpen] = useState(false);
  const [audioStudioOpen, setAudioStudioOpen] = useState(false);

  useEffect(() => {
    window.kinetixDesktop?.setAudioStudioActive(audioStudioOpen);
  }, [audioStudioOpen]);

  useEffect(() => {
    const unsubscribe = window.kinetixDesktop?.onAudioStudioCloseRequested(() => {
      setAudioStudioOpen(false);
    });
    return () => unsubscribe?.();
  }, []);

  const audioStudioSources = useMemo<AudioStudioInputSource[]>(() => {
    const selectedAudio = clips.filter(
      (clip) => clip.kind === 'audio' && selectedClipIds.includes(clip.id)
    );
    const sourceClips = (selectedAudio.length
      ? selectedAudio
      : clips.filter((clip) => clip.kind === 'audio')
    ).slice(0, 16);

    return sourceClips.flatMap((clip) => {
      const asset = assets.find((item) => item.id === clip.assetId);
      const url = asset?.src || clip.src;
      if (!url) return [];
      const track = tracks.find((item) => item.id === clip.trackId);
      return [{
        id: clip.id,
        url,
        name: clip.name || asset?.name || 'Kinetix Audio',
        trackId: clip.trackId,
        trackName: track?.name || 'Kinetix Audio',
        startTimeSec: clip.start,
        sourceOffsetSec: clip.sourceIn,
        durationSec: clip.duration,
        gainDb: 20 * Math.log10(Math.max(0.0001, (clip.volume ?? 100) / 100)),
        trackVolumeDb: track?.volumeDb ?? 0,
        pan: track?.pan ?? 0,
        playbackRate: clip.speed ?? 1,
      }];
    });
  }, [assets, clips, selectedClipIds, tracks]);
  const [pendingSvgMesh, setPendingSvgMesh] = useState<{ name: string; markup: string; depth: number; bevel: number; requestId: number } | null>(null);
  const [threeDPreviewRequest, setThreeDPreviewRequest] = useState(0);
  const handleSvgAssetConsumed = useCallback((requestId: number) => {
    setPendingSvgMesh((current) => current?.requestId === requestId ? null : current);
  }, []);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [extensionsOpen, setExtensionsOpen] = useState(false);
  const [nMotionOpen, setNMotionOpen] = useState(false);
  const [extensionsStartInstall, setExtensionsStartInstall] = useState(false);
  const [shortcutBindings, setShortcutBindings] = useState<ShortcutBindings>(() => readShortcutBindings());
  const [graphEditorOpen, setGraphEditorOpen] = useState(false);
  const [graphEditorTarget, setGraphEditorTarget] = useState<{ property?: AnimatableProperty; keyframeId?: string } | null>(null);
  const [saveBadgeText, setSaveBadgeText] = useState<string | null>(null);
  const handleChangeShortcutBinding = useCallback((action: ShortcutAction, binding: string) => {
    setShortcutBindings((current) => {
      const next = { ...current, [action]: binding };
      writeShortcutBindings(next);
      return next;
    });
  }, []);

  const handleResetShortcutBindings = useCallback(() => {
    const defaults = { ...DEFAULT_SHORTCUT_BINDINGS };
    setShortcutBindings(defaults);
    writeShortcutBindings(defaults);
  }, []);


  const [projectManagerOpen, setProjectManagerOpen] = useState(false);
  const [currentProjectId, setCurrentProjectId] = useState<string | null>(() => {
    try { return window.localStorage.getItem('kinetix_current_project_id_v1'); } catch { return null; }
  });
  const [currentProjectName, setCurrentProjectName] = useState(initialSave?.composition.name ?? INITIAL_COMPOSITION.name);
  const [currentProjectFolder, setCurrentProjectFolder] = useState('My Projects');

  // Floating workspace panels use the actual available stage size, not the outer monitor dimensions.
  const studioStageRef = useRef<HTMLElement | null>(null);
  const [panelLayout, setPanelLayout] = useState<StudioPanelLayout>(() => readPanelLayout());
  const [dockGroups, setDockGroups] = useState<DockTabGroup[]>(() => readDockTabGroups());
  const dockGroupsRef = useRef(dockGroups);
  useEffect(() => {
    dockGroupsRef.current = dockGroups;
    try { window.localStorage.setItem(DOCK_GROUPS_KEY, JSON.stringify(dockGroups)); }
    catch { /* keep dock tabs usable for the current session */ }
  }, [dockGroups]);
  const focusDockPanel = useCallback((dockPanelId: DockPanelKey) => {
    setDockGroups((previous) => previous.map((group) =>
      group.panelIds.includes(dockPanelId) ? { ...group, activePanelId: dockPanelId } : group
    ));
  }, []);
  const panelLayoutModeRef = useRef<PanelLayoutMode>(getPanelLayoutMode(
    typeof window === 'undefined' ? 1600 : window.innerWidth,
    typeof window === 'undefined' ? 904 : Math.max(300, window.innerHeight - 76),
  ));
  const panelLayoutViewportRef = useRef<{ width: number; height: number } | null>(null);
  const [panelZOrder, setPanelZOrder] = useState<StudioPanelId[]>(['controls', 'text', 'shape', 'project', 'preview', 'timeline']);
  const focusPanel = useCallback((panelId: StudioPanelId) => {
    setPanelZOrder((previous) => [...previous.filter((id) => id !== panelId), panelId]);
  }, []);
  const focusControlsPanel = useCallback(() => focusPanel('controls'), [focusPanel]);
  const handleSelectClip = useCallback((clipId: string | null) => {
    setSelectedClipId(clipId);
    if (!clipId) return;
    focusDockPanel('inspector');
    const clip = clips.find((item) => item.id === clipId);
    focusPanel(clip?.kind === 'text' ? 'text' : clip?.kind === 'shape' ? 'shape' : 'controls');
  }, [clips, focusPanel, focusDockPanel]);
  const resetPanel = useCallback((panelId: StudioPanelId) => {
    const stage = studioStageRef.current;
    const defaults = createDefaultPanelLayout(stage?.clientWidth, stage?.clientHeight);
    setPanelLayout((previous) => fitPanelLayoutToBounds({
      ...previous,
      [panelId]: defaults[panelId],
    }, stage?.clientWidth ?? window.innerWidth, stage?.clientHeight ?? Math.max(300, window.innerHeight - 76)));
  }, []);

  const fitWorkspaceToScreen = useCallback(() => {
    const stage = studioStageRef.current;
    setPanelLayout(syncDockGroupRects(
      createDefaultPanelLayout(stage?.clientWidth, stage?.clientHeight),
      dockGroups,
    ));
  }, [dockGroups]);

  useEffect(() => {
    const stage = studioStageRef.current;
    if (!stage) return;
    const fitToStage = () => {
      const width = stage.clientWidth;
      const height = stage.clientHeight;
      if (width < 160 || height < 140) return;
      const nextMode = getPanelLayoutMode(width, height);
      const previousSize = panelLayoutViewportRef.current;
      const viewportChanged = Boolean(previousSize &&
        (Math.abs(width - previousSize.width) > 80 || Math.abs(height - previousSize.height) > 80));
      const modeChanged = nextMode !== panelLayoutModeRef.current;

      if (modeChanged || viewportChanged) {
        panelLayoutModeRef.current = nextMode;
        setPanelLayout(syncDockGroupRects(createDefaultPanelLayout(width, height), dockGroupsRef.current));
      } else {
        setPanelLayout((previous) => {
          const next = fitPanelLayoutToBounds(previous, width, height);
          const unchanged = (Object.keys(next) as StudioPanelId[]).every((id) => {
            const before = previous[id];
            const after = next[id];
            return before.x === after.x && before.y === after.y && before.w === after.w && before.h === after.h;
          });
          return unchanged ? previous : next;
        });
      }
      panelLayoutViewportRef.current = { width, height };
    };
    fitToStage();
    const observer = new ResizeObserver(fitToStage);
    observer.observe(stage);
    window.addEventListener('resize', fitToStage);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', fitToStage);
    };
  }, []);

  useEffect(() => {
    try {
      const stage = studioStageRef.current;
      const mode = getPanelLayoutMode(
        stage?.clientWidth ?? window.innerWidth,
        stage?.clientHeight ?? Math.max(300, window.innerHeight - 76),
      );
      window.localStorage.setItem(PANEL_LAYOUT_KEY, JSON.stringify({ mode, layout: panelLayout }));
    } catch {
      // The workspace remains adjustable for the current session when storage is unavailable.
    }
  }, [panelLayout]);

  const [workspaceManagerOpen, setWorkspaceManagerOpen] = useState(false);
  const [savedWorkspaceProfiles, setSavedWorkspaceProfiles] = useState<SavedWorkspaceProfile[]>(() => {
    try {
      const parsed = JSON.parse(window.localStorage.getItem(CUSTOM_WORKSPACES_KEY) || '[]');
      return Array.isArray(parsed) ? parsed.filter((profile): profile is SavedWorkspaceProfile =>
        Boolean(profile && typeof profile.id === 'string' && typeof profile.name === 'string' &&
          typeof profile.workspace === 'string' && typeof profile.leftTab === 'string' &&
          typeof profile.viewLayout === 'string' && profile.panelLayout && typeof profile.panelLayout === 'object')
      ) : [];
    } catch { return []; }
  });

  useEffect(() => {
    try { window.localStorage.setItem(CUSTOM_WORKSPACES_KEY, JSON.stringify(savedWorkspaceProfiles)); }
    catch { /* keep custom workspaces available for this session when storage is full */ }
  }, [savedWorkspaceProfiles]);

  const handleSaveWorkspaceProfile = useCallback((name: string) => {
    const safeName = name.trim().slice(0, 48);
    if (!safeName) return;
    const profile: SavedWorkspaceProfile = {
      id: 'workspace_' + Date.now().toString(36),
      name: safeName,
      workspace,
      leftTab,
      viewLayout,
      panelLayout: structuredClone(panelLayout),
    };
    setSavedWorkspaceProfiles((previous) => [profile, ...previous.filter((item) => item.name.toLowerCase() !== safeName.toLowerCase())].slice(0, 24));
  }, [workspace, leftTab, viewLayout, panelLayout]);

  const handleApplyWorkspaceProfile = useCallback((profile: SavedWorkspaceProfile) => {
    const stage = studioStageRef.current;
    const defaults = createDefaultPanelLayout(stage?.clientWidth, stage?.clientHeight);
    const next = { ...defaults };
    (Object.keys(defaults) as StudioPanelId[]).forEach((id) => {
      const rect = profile.panelLayout?.[id];
      if (rect && [rect.x, rect.y, rect.w, rect.h].every(Number.isFinite) && rect.w >= 140 && rect.h >= 120) {
        next[id] = { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.w), h: Math.round(rect.h) };
      }
    });
    setWorkspace(profile.workspace);
    setLeftTab(profile.leftTab);
    setViewLayout(profile.viewLayout);
    setPanelLayout(fitPanelLayoutToBounds(
      syncDockGroupRects(next, dockGroups),
      stage?.clientWidth ?? window.innerWidth,
      stage?.clientHeight ?? Math.max(300, window.innerHeight - 76),
    ));
    setWorkspaceManagerOpen(false);
    setSaveBadgeText('Workspace loaded · ' + profile.name);
    window.setTimeout(() => setSaveBadgeText(null), 2200);
  }, [dockGroups]);

  const handleImportWorkspaceProfiles = useCallback((profiles: SavedWorkspaceProfile[]) => {
    setSavedWorkspaceProfiles((previous) => {
      const byId = new Map(previous.map((profile) => [profile.id, profile]));
      profiles.forEach((profile) => {
        const safeId = profile.id.slice(0, 100) || 'workspace_' + Date.now().toString(36);
        byId.set(safeId, { ...profile, id: safeId, name: profile.name.trim().slice(0, 48) });
      });
      return [...byId.values()].slice(-24);
    });
  }, []);



  const mediaCache = useMemo(() => createMediaCache(), []);
  const nativeSourcePathsAssetsRef = useRef<typeof assets | null>(null);
  if (nativeSourcePathsAssetsRef.current !== assets) {
    const sourcePaths = mediaCache.nativeSourcePaths;
    sourcePaths.clear();
    assets.forEach((asset) => {
      if (asset.kind !== 'video' || !asset.sourcePath) return;
      sourcePaths.set(asset.id, asset.sourcePath);
      if (asset.src) sourcePaths.set(asset.src, asset.sourcePath);
      if (asset.proxySrc) sourcePaths.set(asset.proxySrc, asset.sourcePath);
    });
    mediaCache.nativeSourcePathsVersion += 1;
    nativeSourcePathsAssetsRef.current = assets;
  }
  const portableMediaCacheRef = useRef(new Map<string, string>());
  const autosaveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const autosaveRevisionRef = useRef(0);
  const assetsRef = useRef(assets);
  assetsRef.current = assets;
  const proxyJobsRef = useRef(new Set<string>());
  const autoProxyQueueRef = useRef<string[]>([]);
  const autoProxyQueuedRef = useRef(new Set<string>());
  const autoProxyAttemptedRef = useRef(new Set<string>());
  const autoProxyRunningRef = useRef(false);
  const autoProxyEnabledRef = useRef(autoProxyEnabled);
  autoProxyEnabledRef.current = autoProxyEnabled;

  useEffect(() => {
    const unsubscribe = window.kinetixDesktop?.onProxyProgress((update) => {
      setProxyProgress((previous) => ({
        ...previous,
        [update.assetId]: Math.max(0, Math.min(100, update.progress)),
      }));
    });
    return () => unsubscribe?.();
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadProjectFromIndexedDb()
      .then((stored) => {
        if (
          cancelled ||
          !stored ||
          !stored.composition ||
          !Array.isArray(stored.tracks) ||
          !Array.isArray(stored.clips)
        ) {
          return;
        }
        const storedTime = Date.parse(stored.savedAt || '');
        const localTime = Date.parse(initialSave?.savedAt || '');
        if (initialSave && Number.isFinite(localTime) && storedTime < localTime) return;

        setHasRestorableProject(true);
        const restored = restoreProjectMedia(stored);
        setComposition(restored.composition);
        setCompositionStack(restored.compositionStack ?? []);
        setSharedSceneDocument(restored.sharedSceneDocument ?? '');
        setSharedSceneSelectedObjectId(null);
        setAssets(restored.assets ?? INITIAL_ASSETS);
        setTracks(restored.tracks);
        setClips(restored.clips);
        if (Array.isArray(restored.markers)) setMarkers(restored.markers);
        if (restored.workArea) setWorkArea(restored.workArea);
        setSelectedClipId(restored.clips[0]?.id ?? null);
      })
      .catch((error) => {
        console.warn('Kinetix Studio autosave could not be restored:', error);
      })
      .finally(() => {
        if (!cancelled) {
          setProjectStorageReady(true);
          setSequenceSetupMode('launch');
          setSequenceSetupOpen(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const playheadRef = useRef(playheadTime);
  const recordedSfxPreviewRef = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    if (!isPlaying) playheadRef.current = playheadTime;
  }, [playheadTime, isPlaying]);
  const clipsRef = useRef(clips);
  clipsRef.current = clips;
  // Coalesce rapid slider/scrubby edits into one undo checkpoint per parameter.
  const effectParamHistoryTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => () => {
    effectParamHistoryTimersRef.current.forEach((timer) => clearTimeout(timer));
    effectParamHistoryTimersRef.current.clear();
  }, []);
  const rotoStrokeQueueRef = useRef<Promise<void>>(Promise.resolve());
  const tracksRef = useRef(tracks);
  tracksRef.current = tracks;

  useEffect(() => {
    if (!projectStorageReady) return;
    try {
      window.localStorage.setItem('kinetix_autosave_enabled_v1', String(autoSaveEnabled));
      window.localStorage.setItem('kinetix_auto_proxy_enabled_v1', String(autoProxyEnabled));
    } catch {
      // The setting is session-local when browser storage is disabled.
    }
  }, [autoSaveEnabled, autoProxyEnabled, projectStorageReady]);

  useEffect(() => {
    if (!projectStorageReady) return;
    void requestPersistentProjectStorage();
  }, [projectStorageReady]);

  // Debounced project autosave. Imported media is embedded once and cached so
  // repeated edits do not repeatedly decode large blob URLs.
  useEffect(() => {
    if (!projectStorageReady || !autoSaveEnabled || sequenceSetupOpen) return;
    // Invalidate any older snapshot immediately. Writes are serialized so a
    // slower previous media-packaging job cannot finish after and overwrite a
    // newer edit.
    const revision = ++autosaveRevisionRef.current;
    const timer = window.setTimeout(() => {
      const saveTask = autosaveQueueRef.current.catch(() => undefined).then(async () => {
        if (revision !== autosaveRevisionRef.current) return;
        try {
          const payload = await createPortableProjectPayload({
            composition, tracks, clips, assets, markers, workArea, compositionStack, sharedSceneDocument,
          }, portableMediaCacheRef.current, true);
          if (revision !== autosaveRevisionRef.current) return;
          let localBackupSaved = false;
          try {
            window.localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(createCompactAutosave(payload)));
            localBackupSaved = true;
          } catch {
            // Continue to IndexedDB when the browser's localStorage quota is full.
          }
          let indexedDbSaved = false;
          try {
            await saveProjectToIndexedDb(payload);
            indexedDbSaved = true;
            if (currentProjectId) {
              try {
                await saveProjectRecoveryPoint(payload, {
                  projectId: currentProjectId,
                  projectName: currentProjectName || composition.name,
                  reason: 'scheduled-autosave',
                }, { minIntervalMs: 15 * 60 * 1000 });
              } catch (recoveryError) {
                console.warn('Scheduled project recovery checkpoint could not be saved:', recoveryError);
              }
            }
          } catch (storageError) {
            console.warn('IndexedDB autosave unavailable; keeping the compact local backup:', storageError);
          }
          if (indexedDbSaved && currentProjectId) {
            try {
              await saveNamedProject(payload, { id: currentProjectId, name: currentProjectName || composition.name, folder: currentProjectFolder });
            } catch (libraryError) {
              console.warn('Named project library update failed; the autosave snapshot is still saved:', libraryError);
            }
          }
          if (revision === autosaveRevisionRef.current) {
            setSaveBadgeText(indexedDbSaved ? 'Auto Saved' : localBackupSaved ? 'Backup Saved' : 'Auto Save Failed');
          }
        } catch (error) {
          if (revision === autosaveRevisionRef.current) {
            console.warn('Automatic project save failed:', error);
            setSaveBadgeText('Auto Save Failed');
          }
        }
      });
      autosaveQueueRef.current = saveTask;
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [
    projectStorageReady, autoSaveEnabled, sequenceSetupOpen, composition, tracks, clips, assets, markers, workArea, compositionStack,
    currentProjectId, currentProjectName, currentProjectFolder, sharedSceneDocument,
  ]);

  // Flush a fresh project snapshot when Kinetix is backgrounded or the window closes.
  // The normal debounced autosave remains the main save path.
  useEffect(() => {
    if (!projectStorageReady || !autoSaveEnabled || sequenceSetupOpen) return;
    const flush = () => {
      const revision = ++autosaveRevisionRef.current;
      const task = autosaveQueueRef.current.catch(() => undefined).then(async () => {
        if (revision !== autosaveRevisionRef.current) return;
        try {
          const payload = await createPortableProjectPayload({
            composition, tracks, clips, assets, markers, workArea, compositionStack, sharedSceneDocument,
          }, portableMediaCacheRef.current, true);
          if (revision !== autosaveRevisionRef.current) return;
          try {
            window.localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(createCompactAutosave(payload)));
          } catch {
            // IndexedDB is the durable fallback when localStorage is full.
          }
          await saveProjectToIndexedDb(payload);
          if (currentProjectId) {
            try {
              await saveProjectRecoveryPoint(payload, {
                projectId: currentProjectId,
                projectName: currentProjectName || composition.name,
                reason: 'scheduled-autosave',
              }, { minIntervalMs: 15 * 60 * 1000 });
            } catch (recoveryError) {
              console.warn('Background recovery checkpoint could not be saved:', recoveryError);
            }
            await saveNamedProject(payload, {
              id: currentProjectId,
              name: currentProjectName || composition.name,
              folder: currentProjectFolder,
            }).catch((error) => console.warn('Background named-project save failed:', error));
          }
        } catch (error) {
          console.warn('Background project autosave could not finish:', error);
        }
      });
      autosaveQueueRef.current = task;
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', flush);
    };
  }, [
    projectStorageReady, autoSaveEnabled, sequenceSetupOpen, composition, tracks, clips, assets, markers,
    workArea, compositionStack, sharedSceneDocument, currentProjectId, currentProjectName, currentProjectFolder,
  ]);

  const commitHistory = useCallback(
    (nextTracks: TimelineTrack[], nextClips: TimelineClip[]) => {
      const previousTracks = tracksRef.current;
      const previousClips = clipsRef.current;
      setPast((prev) => [...prev.slice(-29), { tracks: previousTracks, clips: previousClips }]);
      setFuture([]);
      tracksRef.current = nextTracks;
      clipsRef.current = nextClips;
      setTracks(nextTracks);
      setClips(nextClips);
    },
    []
  );

  const handleSharedSceneDocumentChange = useCallback((document: string) => {
    if (document === sharedSceneDocument) return;
    setPast((previous) => [...previous.slice(-29), { tracks, clips, sharedSceneDocument }]);
    setFuture([]);
    setSharedSceneDocument(document);
  }, [tracks, clips, sharedSceneDocument]);

  const handleUndo = useCallback(() => {
    setPast((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setFuture((f) => [{ tracks, clips, sharedSceneDocument }, ...f]);
      tracksRef.current = last.tracks;
      clipsRef.current = last.clips;
      setTracks(last.tracks);
      setClips(last.clips);
      if (last.sharedSceneDocument !== undefined) setSharedSceneDocument(last.sharedSceneDocument);
      return prev.slice(0, -1);
    });
  }, [tracks, clips, sharedSceneDocument]);

  const handleRedo = useCallback(() => {
    setFuture((prev) => {
      if (prev.length === 0) return prev;
      const next = prev[0];
      setPast((p) => [...p, { tracks, clips, sharedSceneDocument }]);
      tracksRef.current = next.tracks;
      clipsRef.current = next.clips;
      setTracks(next.tracks);
      setClips(next.clips);
      if (next.sharedSceneDocument !== undefined) setSharedSceneDocument(next.sharedSceneDocument);
      return prev.slice(1);
    });
  }, [tracks, clips, sharedSceneDocument]);

  const handleChangeWorkspace = (w: WorkspacePreset) => {
    setWorkspace(w);
    if (w === 'media') setLeftTab('bin');
    else if (w === 'cut') setLeftTab('transitions');
    else if (w === 'color') setLeftTab('color');
    else if (w === 'fusion') setLeftTab('fusion');
    else if (w === 'fairlight') setLeftTab('audio');
    else if (w === 'editing') setLeftTab('bin');
    else if (w === 'motion3d') setLeftTab('packs');
    else if (w === 'compositing') setLeftTab('bin');
  };

  useEffect(() => {
    if (!isPlaying) {
      audioEngine.stopPlayback();
      return;
    }

    audioEngine.startPlayback(
      () => playheadRef.current,
      () => clipsRef.current,
      () => tracksRef.current
    );

    let lastTs = performance.now();
    let lastUiTs = lastTs;
    let rafId = 0;
    const frameDuration = 1 / Math.max(1, composition.fps);
    const uiFrameInterval = 1000 / Math.max(1, Math.min(30, composition.fps));
    const loopStart = workArea.enabled ? clamp(workArea.inTime, 0, timelineEndTime) : 0;
    const requestedLoopEnd = workArea.enabled ? Math.min(timelineEndTime, workArea.outTime) : timelineEndTime;
    const loopEnd = Math.max(loopStart + frameDuration, requestedLoopEnd);
    const initialTime = loopEnabled && playheadRef.current >= loopEnd - 0.0001
      ? loopStart
      : clamp(playheadRef.current, 0, timelineEndTime);
    playheadRef.current = initialTime;
    setPlayheadTime(initialTime);

    const tick = (now: number) => {
      const dt = clamp((now - lastTs) / 1000, 0, 0.1);
      lastTs = now;
      let nextTime = clamp(playheadRef.current, 0, timelineEndTime) + dt;
      if (nextTime >= loopEnd) {
        if (loopEnabled) {
          const span = Math.max(frameDuration, loopEnd - loopStart);
          nextTime = loopStart + ((nextTime - loopStart) % span);
        } else {
          nextTime = loopEnd;
          playheadRef.current = nextTime;
          setPlayheadTime(nextTime);
          setIsPlaying(false);
          return;
        }
      }
      playheadRef.current = nextTime;
      if (now - lastUiTs >= uiFrameInterval) {
        setPlayheadTime(nextTime);
        lastUiTs = now;
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      audioEngine.stopPlayback();
    };
  }, [isPlaying, timelineEndTime, loopEnabled, workArea, composition.fps]);

  const handleSeek = useCallback((t: number) => {
    const nextTime = clamp(t, 0, timelineEndTime);
    playheadRef.current = nextTime;
    setPlayheadTime(nextTime);
  }, [timelineEndTime]);

  const handleStepFrame = useCallback((dir: -1 | 1) => {
    setIsPlaying(false);
    const step = 1 / composition.fps;
    const nextTime = clamp(snapToFrame(playheadRef.current + dir * step, composition.fps), 0, timelineEndTime);
    playheadRef.current = nextTime;
    setPlayheadTime(nextTime);
  }, [composition.fps, timelineEndTime]);

  const buildClipFromAsset = useCallback(
    (asset: ProjectAsset, targetTrackId?: string, startTime?: number): TimelineClip | null => {
      const start = Number(
        (startTime !== undefined ? startTime : playheadRef.current).toFixed(3)
      );
      const isAudio = asset.kind === 'audio';
      const is3DModelAsset = asset.kind === 'file' && isSupported3DModelExtension(asset.fileExtension);
      let track = targetTrackId
        ? tracks.find((t) => t.id === targetTrackId)
        : undefined;

      if (!track) {
        if (isAudio) {
          track = tracks.find((t) => t.kind === 'audio' && !t.locked && (t.targeted ?? true))
            || tracks.find((t) => t.id === 'track_a2')
            || tracks.find((t) => t.kind === 'audio');
        } else if (
          asset.kind === 'camera' ||
          asset.kind === 'light' ||
          asset.kind === 'text' ||
          asset.kind === 'shape' ||
          asset.kind === 'path' ||
          asset.kind === 'null' ||
          asset.kind === 'particles' ||
          asset.kind === 'visualizer' ||
          asset.kind === 'caption' ||
          asset.kind === 'adjustment'
        ) {
          track = tracks.find((t) => t.kind === 'video' && !t.locked && (t.targeted ?? true))
            || tracks.find((t) => t.id === 'track_v2')
            || tracks.find((t) => t.kind === 'video');
        } else {
          track = tracks.find((t) => t.kind === 'video' && !t.locked && (t.targeted ?? true))
            || tracks.find((t) => t.id === 'track_v1')
            || [...tracks].reverse().find((t) => t.kind === 'video');
        }
      }
      if (!track) return null;

      const colorMap: Record<MediaKind, string> = {
        video: '#3B82F6',
        image: '#0EA5E9',
        audio: '#14B8A6',
        text: '#8B5CF6',
        shape: '#6366F1',
        path: '#38BDF8',
        solid: '#0284C7',
        null: '#D97706',
        adjustment: '#EC4899',
        camera: '#F59E0B',
        light: '#FBBF24',
        particles: '#F59E0B',
        visualizer: '#14B8A6',
        caption: '#60A5FA',
        precomp: '#A78BFA',
        file: '#FBBF24',
      };

      return {
        id: `clip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        assetId: asset.id,
        trackId: track.id,
        name: asset.defaultText?.text || asset.name,
        kind: asset.kind,
        start,
        duration: is3DModelAsset ? 5 : asset.duration,
        sourceIn: 0,
        src: asset.src,
        proxyId: asset.proxyId,
        proxySrc: asset.proxySrc,
        graphicAssetPresetId: asset.graphicAssetPresetId,
        graphicAssetKind: asset.graphicAssetKind,
        graphicAssetColor: asset.graphicAssetColor,
        is3D: asset.kind === 'camera' || asset.kind === 'light' || is3DModelAsset,
        blendMode: 'normal',
        transform: {
          x: 0,
          y: 0,
          z: 0,
          scale: 100,
          rotation: 0,
          rotationX: 0,
          rotationY: 0,
          opacity: 100,
        },
        keyframes: {},
        effects: [],
        volume: 100,
        fadeIn: 0,
        fadeOut: 0,
        textProps: asset.defaultText ? { ...asset.defaultText } : undefined,
        shapeProps: asset.defaultShape ? { ...asset.defaultShape } : undefined,
        pathProps: asset.defaultPath ? { ...asset.defaultPath } : undefined,
        solidProps: asset.defaultSolid ? { ...asset.defaultSolid } : undefined,
        cameraProps: asset.defaultCamera ? { ...asset.defaultCamera } : undefined,
        lightProps: asset.defaultLight ? { ...asset.defaultLight } : undefined,
        particleProps: asset.defaultParticles ? { ...asset.defaultParticles } : undefined,
        visualizerProps: asset.defaultVisualizer ? { ...asset.defaultVisualizer } : undefined,
        captionProps: asset.defaultCaption
          ? {
              ...asset.defaultCaption,
              cues: asset.defaultCaption.cues.map((c) => ({ ...c })),
            }
          : undefined,
        precompData: asset.defaultPrecomp ? structuredClone(asset.defaultPrecomp) as NestedCompositionData : undefined,
        waveform: asset.waveform,
        synthPreset: asset.synthPreset,
        colorLabel: colorMap[asset.kind],
      };
    },
    [tracks]
  );

  const insertAssetToTimeline = useCallback(
    (asset: ProjectAsset, targetTrackId?: string, startTime?: number, sourceIn = 0, sourceDuration?: number, forceNewLayer = false) => {
      if (asset.kind === 'file' && !isSupported3DModelExtension(asset.fileExtension)) return;
      const targetTrack = targetTrackId ? tracks.find((track) => track.id === targetTrackId) : undefined;

      // Dropping a video asset onto an audio lane extracts only its audio edit.
      if (asset.kind === 'video' && targetTrack?.kind === 'audio') {
        const audioAsset: ProjectAsset = { ...asset, kind: 'audio' };
        const audioClip = buildClipFromAsset(audioAsset, targetTrack.id, startTime);
        if (!audioClip) return;
        const seed = asset.name.split('').reduce((sum, character) => sum + character.charCodeAt(0), 0);
        const audioOnlyClip = {
          ...audioClip,
          sourceIn: Math.max(0, sourceIn),
          duration: Math.max(0.05, Math.min(sourceDuration ?? audioClip.duration, asset.duration - Math.max(0, sourceIn))),
          name: `${asset.name} · Audio`,
          waveform: asset.waveform ?? generateWaveformPeaks(seed, 120),
        };
        let nextTracks = tracks;
        let audioTrackId = findAvailableTrackForInsertion(
          nextTracks, clips, 'audio', audioOnlyClip.start, audioOnlyClip.duration, targetTrack.id
        );
        if (!audioTrackId) {
          const count = nextTracks.filter((track) => track.kind === 'audio').length + 1;
          const createdTrack: TimelineTrack = {
            id: `track_a${count}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            name: `A${count} · Audio`,
            kind: 'audio',
            muted: false,
            solo: false,
            locked: false,
            visible: true,
            targeted: true,
            syncLocked: true,
            height: 54,
          };
          nextTracks = [...nextTracks, createdTrack];
          audioTrackId = createdTrack.id;
        }
        const placedAudioClip = { ...audioOnlyClip, trackId: audioTrackId };
        const audioEnd = placedAudioClip.start + placedAudioClip.duration;
        if (audioEnd > composition.duration) {
          const nextDuration = Math.ceil(audioEnd);
          setComposition((current) => ({ ...current, duration: Math.max(current.duration, nextDuration) }));
          if (!workArea.enabled && workArea.outTime >= composition.duration - 0.01) {
            setWorkArea((current) => !current.enabled && current.outTime >= composition.duration - 0.01
              ? { ...current, outTime: Math.max(current.outTime, nextDuration) }
              : current);
          }
        }
        commitHistory(nextTracks, [...clips, placedAudioClip]);
        setSelectedClipId(placedAudioClip.id);
        setSelectedClipIds([placedAudioClip.id]);
        setTool('select');
        return;
      }

      const builtClip = buildClipFromAsset(asset, targetTrackId, startTime);
      if (!builtClip) return;
      const sourceAssetDuration = asset.kind === 'file' && isSupported3DModelExtension(asset.fileExtension)
        ? builtClip.duration
        : asset.duration;
      let newClip = {
        ...builtClip,
        sourceIn: Math.max(0, sourceIn),
        duration: Math.max(0.05, Math.min(
          sourceDuration ?? builtClip.duration,
          sourceAssetDuration - Math.max(0, sourceIn),
        )),
      };

      let nextTracks = tracks;
      const companionAudio: TimelineClip[] = [];
      const destinationKind = asset.kind === 'audio' ? 'audio' : 'video';
      if (forceNewLayer) {
        const count = nextTracks.filter((track) => track.kind === destinationKind).length + 1;
        const isAudio = destinationKind === 'audio';
        const layerLabel = asset.kind === 'text' ? 'Title' : asset.kind === 'shape' ? 'Shape' : asset.name;
        const createdTrack: TimelineTrack = {
          id: `track_layer_${isAudio ? 'a' : 'v'}${count}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: `${isAudio ? 'A' : 'V'}${count} · ${layerLabel}`,
          kind: destinationKind,
          muted: false,
          solo: false,
          locked: false,
          visible: true,
          targeted: true,
          syncLocked: true,
          height: isAudio ? 54 : 50,
        };
        if (isAudio) {
          nextTracks = [...nextTracks, createdTrack];
        } else {
          const firstVideoIndex = nextTracks.findIndex((item) => item.kind === 'video');
          nextTracks = firstVideoIndex < 0
            ? [createdTrack, ...nextTracks]
            : [...nextTracks.slice(0, firstVideoIndex), createdTrack, ...nextTracks.slice(firstVideoIndex)];
        }
        newClip.trackId = createdTrack.id;
      } else {
        const availableTrackId = findAvailableTrackForInsertion(
          nextTracks,
          clips,
          destinationKind,
          newClip.start,
          newClip.duration,
          targetTrackId ?? newClip.trackId
        );

        if (availableTrackId) {
          newClip.trackId = availableTrackId;
        } else {
          const count = nextTracks.filter((track) => track.kind === destinationKind).length + 1;
          const isAudio = destinationKind === 'audio';
          const createdTrack: TimelineTrack = {
            id: `track_${isAudio ? 'a' : 'v'}${count}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            name: isAudio
              ? `A${count} · Audio`
              : `V${count} · ${
                  asset.kind === 'path'
                    ? 'Vector Path'
                    : asset.kind === 'text'
                    ? 'Title'
                    : asset.kind === 'shape'
                    ? 'Shape'
                    : 'Layer'
                }`,
            kind: destinationKind,
            muted: false,
            solo: false,
            locked: false,
            visible: true,
            targeted: true,
            syncLocked: true,
            height: isAudio ? 54 : 50,
          };
          if (isAudio) {
            nextTracks = [...nextTracks, createdTrack];
          } else {
            const firstVideoIndex = nextTracks.findIndex((item) => item.kind === 'video');
            nextTracks = firstVideoIndex < 0
              ? [createdTrack, ...nextTracks]
              : [...nextTracks.slice(0, firstVideoIndex), createdTrack, ...nextTracks.slice(firstVideoIndex)];
          }
          newClip.trackId = createdTrack.id;
        }
      }

      if (asset.kind === 'video') {
        // The video picture and its source audio are separate editable timeline clips.
        // Mute the embedded video audio so the extracted audio clip is not doubled.
        newClip = { ...newClip, volume: 0 };
        let audioTrack = nextTracks.find((track) => track.kind === 'audio' && !track.locked);
        if (!audioTrack) {
          const count = nextTracks.filter((track) => track.kind === 'audio').length + 1;
          audioTrack = {
            id: `track_a${count}_${Date.now()}`,
            name: `A${count} · ${asset.name}`,
            kind: 'audio',
            muted: false,
            solo: false,
            locked: false,
            visible: true,
            height: 54,
          };
          nextTracks = [...nextTracks, audioTrack];
        }
        const seed = asset.name.split('').reduce((sum, character) => sum + character.charCodeAt(0), 0);
        companionAudio.push(createCompanionAudioClip(
          newClip,
          audioTrack.id,
          asset.waveform ?? generateWaveformPeaks(seed, 120)
        ));
      }

      const clipEnd = newClip.start + newClip.duration;
      if (clipEnd > composition.duration) {
        const nextDuration = Math.ceil(clipEnd);
        setComposition((c) => ({ ...c, duration: Math.max(c.duration, nextDuration) }));
        if (!workArea.enabled && workArea.outTime >= composition.duration - 0.01) {
          setWorkArea((current) => !current.enabled && current.outTime >= composition.duration - 0.01
            ? { ...current, outTime: Math.max(current.outTime, nextDuration) }
            : current);
        }
      }

      commitHistory(nextTracks, [...clips, newClip, ...companionAudio]);
      setSelectedClipId(newClip.id);
      setSelectedClipIds([newClip.id]);
      setTool('select');
    },
    [buildClipFromAsset, composition.duration, tracks, clips, workArea, commitHistory]
  );

  // A group drop makes each selected source its own editable layer.
  // The first source uses the track under the pointer when it is compatible;
  // every remaining source receives a separate track at the same start time.
  const handleDropAssetsOnTrack = useCallback(
    (assetIds: string[], targetTrackId: string, startTime: number) => {
      const selectedAssets = assetIds
        .map((assetId) => assets.find((asset) => asset.id === assetId))
        .filter((asset): asset is ProjectAsset => Boolean(asset) &&
          (asset!.kind !== 'file' || isSupported3DModelExtension(asset!.fileExtension)));
      if (selectedAssets.length === 0) return;
      if (selectedAssets.length === 1) {
        insertAssetToTimeline(selectedAssets[0], targetTrackId, startTime);
        return;
      }

      // Multiple dropped items are arranged consecutively on one visual lane.
      // Audio-only sources use one audio lane; video source audio stays aligned
      // with its picture on a companion lane.
      let nextTracks = [...tracks];
      let nextClips = [...clips];
      const insertedClipIds: string[] = [];
      let latestEnd = composition.duration;

      const createTrack = (kind: 'video' | 'audio', name: string) => {
        const count = nextTracks.filter((track) => track.kind === kind).length + 1;
        const id = `track_batch_${kind === 'audio' ? 'a' : 'v'}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const track: TimelineTrack = {
          id,
          name: `${kind === 'audio' ? 'A' : 'V'}${count} · ${name}`,
          kind,
          muted: false,
          solo: false,
          locked: false,
          visible: true,
          targeted: true,
          syncLocked: true,
          height: kind === 'audio' ? 54 : 50,
        };
        if (kind === 'audio') {
          nextTracks.push(track);
        } else {
          const firstVideoIndex = nextTracks.findIndex((item) => item.kind === 'video');
          if (firstVideoIndex < 0) nextTracks.push(track);
          else nextTracks.splice(firstVideoIndex, 0, track);
        }
        return id;
      };

      const resolveTrack = (kind: 'video' | 'audio', preferDroppedTrack: boolean, name: string) => {
        const droppedTrack = preferDroppedTrack
          ? nextTracks.find((track) => track.id === targetTrackId && track.kind === kind && !track.locked)
          : undefined;
        const track = droppedTrack
          ?? nextTracks.find((item) => item.kind === kind && !item.locked && (item.targeted ?? true))
          ?? nextTracks.find((item) => item.kind === kind && !item.locked);
        return track?.id ?? createTrack(kind, name);
      };

      const findNextFreeStart = (trackId: string, requestedStart: number, duration: number) => {
        let candidate = Math.max(0, requestedStart);
        const epsilon = 0.0001;
        const occupied = nextClips
          .filter((clip) => clip.trackId === trackId && clip.duration > 0)
          .sort((left, right) => left.start - right.start);
        for (const clip of occupied) {
          const occupiedEnd = clip.start + clip.duration;
          if (occupiedEnd <= candidate + epsilon) continue;
          if (clip.start >= candidate + duration - epsilon) break;
          candidate = Math.max(candidate, occupiedEnd);
        }
        return Number(candidate.toFixed(4));
      };

      const visualAssets = selectedAssets.filter((asset) => asset.kind !== 'audio');
      const audioAssets = selectedAssets.filter((asset) => asset.kind === 'audio');
      const visualBuilderTrack = tracks.find((track) => track.kind === 'video');
      const audioBuilderTrack = tracks.find((track) => track.kind === 'audio');
      const visualTrackId = visualAssets.length
        ? resolveTrack('video', visualAssets[0].kind !== 'audio', visualAssets[0].name)
        : null;
      const userAudioTrackId = audioAssets.length
        ? resolveTrack('audio', !visualAssets.length, audioAssets[0].name)
        : null;
      const hasVideoSources = visualAssets.some((asset) => asset.kind === 'video');
      const companionAudioTrackId = hasVideoSources
        ? createTrack('audio', 'Video Source Audio')
        : null;

      const insertSequential = (
        asset: ProjectAsset,
        destinationTrackId: string,
        builderTrack: TimelineTrack | undefined,
        requestedStart: number
      ) => {
        if (!builderTrack) return null;
        const builtClip = buildClipFromAsset(asset, builderTrack.id, requestedStart);
        if (!builtClip) return null;
        const sourceDuration = asset.kind === 'file' && isSupported3DModelExtension(asset.fileExtension)
          ? builtClip.duration
          : asset.duration;
        const duration = Math.max(0.05, Math.min(builtClip.duration, sourceDuration));
        const clipStart = findNextFreeStart(destinationTrackId, requestedStart, duration);
        const clip: TimelineClip = {
          ...builtClip,
          trackId: destinationTrackId,
          start: clipStart,
          sourceIn: 0,
          duration,
          ...(asset.kind === 'video' ? { volume: 0 } : {}),
        };
        nextClips.push(clip);
        insertedClipIds.push(clip.id);
        latestEnd = Math.max(latestEnd, clip.start + clip.duration);
        return clip;
      };

      let visualCursor = Math.max(0, startTime);
      for (const asset of visualAssets) {
        const clip = visualTrackId
          ? insertSequential(asset, visualTrackId, visualBuilderTrack, visualCursor)
          : null;
        if (!clip) continue;
        visualCursor = clip.start + clip.duration;

        if (asset.kind === 'video' && companionAudioTrackId) {
          const seed = asset.name.split('').reduce((sum, character) => sum + character.charCodeAt(0), 0);
          const companion = createCompanionAudioClip(
            clip,
            companionAudioTrackId,
            asset.waveform ?? generateWaveformPeaks(seed, 120)
          );
          nextClips.push(companion);
          latestEnd = Math.max(latestEnd, companion.start + companion.duration);
        }
      }

      let audioCursor = Math.max(0, startTime);
      for (const asset of audioAssets) {
        const clip = userAudioTrackId
          ? insertSequential(asset, userAudioTrackId, audioBuilderTrack, audioCursor)
          : null;
        if (!clip) continue;
        audioCursor = clip.start + clip.duration;
      }

      if (insertedClipIds.length === 0) return;
      if (latestEnd > composition.duration) {
        const nextDuration = Math.ceil(latestEnd);
        setComposition((current) => ({ ...current, duration: Math.max(current.duration, nextDuration) }));
        if (!workArea.enabled && workArea.outTime >= composition.duration - 0.01) {
          setWorkArea((current) => !current.enabled && current.outTime >= composition.duration - 0.01
            ? { ...current, outTime: Math.max(current.outTime, nextDuration) }
            : current);
        }
      }

      commitHistory(nextTracks, nextClips);
      setSelectedClipId(insertedClipIds[insertedClipIds.length - 1]);
      setSelectedClipIds(insertedClipIds);
      setTool('select');
    },
    [assets, tracks, clips, composition.duration, workArea, buildClipFromAsset, insertAssetToTimeline, commitHistory]
  );

  const handleAddVoiceoverFile = useCallback(
    (file: File) => {
      const url = URL.createObjectURL(file);
      let sourcePath: string | undefined;
      try { sourcePath = window.kinetixDesktop?.getFilePath(file) || undefined; } catch { sourcePath = undefined; }
      const audio = new Audio();
      audio.preload = 'metadata';
      audio.src = url;
      audio.onloadedmetadata = () => {
        const duration = Number.isFinite(audio.duration) && audio.duration > 0
          ? Number(audio.duration.toFixed(2))
          : 8;
        const asset: ProjectAsset = {
          id: `asset_voiceover_${Date.now()}`,
          name: file.name,
          kind: 'audio',
          src: url,
          sourcePath,
          duration,
          waveform: generateWaveformPeaks(Math.random() * 8, 120),
        };
        const audioTrack = tracks.find((track) => track.kind === 'audio' && !track.locked);
        const clip = buildClipFromAsset(asset, audioTrack?.id, playheadRef.current);
        if (!clip) {
          setSaveBadgeText('Add an audio track first');
          window.setTimeout(() => setSaveBadgeText(null), 2200);
          return;
        }
        clip.isVoiceover = true;
        clip.duckingEnabled = true;
        clip.duckingAmount = 12;
        clip.noiseReduction = 0;
        setAssets((previous) => [asset, ...previous]);
        commitHistory(tracks, [...clips, clip]);
        setSelectedClipId(clip.id);
        setSaveBadgeText('Voiceover added');
        window.setTimeout(() => setSaveBadgeText(null), 1800);
      };
      audio.onerror = () => {
        URL.revokeObjectURL(url);
        setSaveBadgeText('Voiceover audio could not be loaded');
        window.setTimeout(() => setSaveBadgeText(null), 2200);
      };
    },
    [buildClipFromAsset, tracks, clips, commitHistory]
  );

  const handleQuickAddLayer = useCallback(
    (kind: MediaKind, selectedShapeType: NonNullable<ProjectAsset['defaultShape']>['shapeType'] = 'polygon', solidColor?: string) => {
      const defaults: Record<MediaKind, ProjectAsset> = {
        text: {
          id: `asset_txt_${Date.now()}`,
          name: 'Kinetic Title',
          kind: 'text',
          duration: 4,
          defaultText: {
            text: 'NEW TITLE',
            fontSize: 58,
            color: '#FFFFFF',
            fontWeight: 700,
            letterSpacing: 8,
            align: 'center',
          },
        },
        shape: {
          id: `asset_shp_${Date.now()}`,
          name: `Vector ${selectedShapeType}`,
          kind: 'shape',
          duration: 4,
          defaultShape: {
            shapeType: selectedShapeType,
            width: 240,
            height: 240,
            fillColor: 'rgba(59, 130, 246, 0.22)',
            strokeColor: '#3B82F6',
            strokeWidth: 3,
            cornerRadius: 12,
            sides: 6,
          },
        },
        solid: {
          id: `asset_sld_${Date.now()}`,
          name: solidColor ? 'Fill Color' : 'Solid Matte',
          kind: 'solid',
          duration: 5,
          defaultSolid: {
            color: solidColor ?? '#141B2D',
            width: composition.width,
            height: composition.height,
          },
        },
        null: {
          id: `asset_nul_${Date.now()}`,
          name: 'Null 3D Controller',
          kind: 'null',
          duration: 6,
        },
        adjustment: {
          id: `asset_adj_${Date.now()}`,
          name: 'Adjustment Layer',
          kind: 'adjustment',
          duration: 5,
        },
        camera: {
          id: `asset_cam_${Date.now()}`,
          name: '3D Cinema Camera',
          kind: 'camera',
          duration: 6,
          defaultCamera: {
            fov: 54,
            focalLength: 35,
            lookAtX: 0,
            lookAtY: 0,
            lookAtZ: 0,
            depthOfField: false,
            aperture: 2.8,
          },
        },
        light: {
          id: `asset_lgt_${Date.now()}`,
          name: '3D Spot Light',
          kind: 'light',
          duration: 6,
          defaultLight: {
            lightType: 'spot',
            color: '#93C5FD',
            intensity: 120,
            coneAngle: 70,
            falloff: 45,
            castShadows: true,
          },
        },
        path: {
          id: `asset_pth_${Date.now()}`,
          name: 'Vector Path',
          kind: 'path',
          duration: 4,
        },
        particles: {
          id: `asset_ptc_${Date.now()}`,
          name: 'CC Particle World',
          kind: 'particles',
          duration: 6,
          defaultParticles: {
            style: 'sparks',
            count: 90,
            speed: 1.4,
            size: 4,
            color: '#F59E0B',
          },
        },
        visualizer: {
          id: `asset_vis_${Date.now()}`,
          name: 'Audio Visualizer',
          kind: 'visualizer',
          duration: 6,
          defaultVisualizer: {
            style: 'bars',
            color: '#3B82F6',
            accentColor: '#14B8A6',
            sensitivity: 1.0,
          },
        },
        caption: {
          id: `asset_cap_${Date.now()}`,
          name: 'Captions & SRT Track',
          kind: 'caption',
          duration: 8,
          defaultCaption: {
            cues: [
              { id: `cue_${Date.now()}_1`, start: 0.4, end: 3.0, text: 'Kinetix Studio Subtitle Cue 1' },
              { id: `cue_${Date.now()}_2`, start: 3.2, end: 6.0, text: 'Burn-in Broadcast Captions & SRT' },
            ],
            fontSize: 28,
            color: '#FFFFFF',
            highlightColor: '#3B82F6',
            bgColor: 'rgba(11, 13, 18, 0.84)',
            position: 'bottom',
          },
        },
        image: { id: 'img', name: 'Image', kind: 'image', duration: 5 },
        video: { id: 'vid', name: 'Video', kind: 'video', duration: 5 },
        audio: { id: 'aud', name: 'Audio', kind: 'audio', duration: 5 },
        precomp: { id: `asset_precomp_${Date.now()}`, name: 'Nested Composition', kind: 'precomp', duration: 4 },
        file: { id: 'generic-file', name: 'File', kind: 'file', duration: 0 },
      };

      insertAssetToTimeline(defaults[kind], undefined, undefined, 0, undefined, kind === 'text' || kind === 'shape');
    },
    [insertAssetToTimeline, composition.width, composition.height]
  );

  const handleNestClips = useCallback((clipIds: string[]) => {
    const selected = clips.filter((clip) => clipIds.includes(clip.id) && clip.kind !== 'camera' && clip.kind !== 'light');
    if (selected.length === 0) return;
    const start = Math.min(...selected.map((clip) => clip.start));
    const end = Math.max(...selected.map((clip) => clip.start + clip.duration));
    const asset: ProjectAsset = { id: `asset_nest_${Date.now()}`, name: `Nest · ${selected.length} Layers`, kind: 'null', duration: Math.max(0.1, end - start) };
    const firstVideoTrack = tracks.find((track) => track.id === selected[0].trackId && track.kind === 'video')?.id;
    const parent = buildClipFromAsset(asset, firstVideoTrack, start);
    if (!parent) return;
    const withParent = [...clips, parent];
    const ids = new Set(selected.map((clip) => clip.id));
    try {
      const next = withParent.map((clip) => ids.has(clip.id)
        ? reparentClipPreservingWorldTransform(clip, parent.id, withParent, clamp(playheadRef.current, clip.start, clip.start + clip.duration))
        : clip);
      commitHistory(tracks, next);
      setSelectedClipId(parent.id);
      setSelectedClipIds([parent.id]);
      setSaveBadgeText(`Nested ${selected.length} layers under a Null parent`);
      window.setTimeout(() => setSaveBadgeText(null), 2200);
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'Could not nest the selected layers.');
    }
  }, [clips, tracks, buildClipFromAsset, commitHistory]);
  const handleOpenPrecomp = useCallback((clipId: string) => {
    const parent = clips.find((clip) => clip.id === clipId);
    if (!parent?.precompData) return;
    setCompositionStack((stack) => [...stack, {
      composition, tracks, clips, markers, workArea, parentClipId: parent.id,
    }]);
    setComposition(parent.precompData.composition);
    setTracks(parent.precompData.tracks);
    setClips(parent.precompData.clips);
    setMarkers([]);
    setWorkArea({ enabled: false, inTime: 0, outTime: parent.precompData.composition.duration });
    setSelectedClipId(parent.precompData.clips[0]?.id ?? null);
    setSelectedClipIds([]);
    setPlayheadTime(0);
    setIsPlaying(false);
    setPast([]);
    setFuture([]);
    setSaveBadgeText(`Opened pre-comp · ${parent.name}`);
    window.setTimeout(() => setSaveBadgeText(null), 1800);
  }, [clips, composition, tracks, markers, workArea]);

  const handleExitPrecomp = useCallback(() => {
    const stack = compositionStack;
    const current = stack[stack.length - 1];
    if (!current) return;
    const parentPrecomp = current.clips.find((clip) => clip.id === current.parentClipId && clip.precompData);
    const updatedNestedData = parentPrecomp?.precompData
      ? { ...parentPrecomp.precompData, composition, tracks, clips }
      : undefined;
    const originalChildAudioIds = new Set(parentPrecomp?.precompData?.clips.filter((clip) => clip.kind === 'audio').map((clip) => clip.id) ?? []);
    const childAudioInParentTime = parentPrecomp
      ? clips.filter((clip) => clip.kind === 'audio').map((clip) => ({
          ...clip,
          start: Number((parentPrecomp.start + clip.start).toFixed(4)),
        }))
      : [];
    const restoredParentComposition = parentPrecomp && composition.duration + parentPrecomp.start > current.composition.duration
      ? { ...current.composition, duration: Math.ceil(composition.duration + parentPrecomp.start) }
      : current.composition;
    const restoredParentTracks = [
      ...current.tracks,
      ...tracks.filter((track) => track.kind === 'audio' && !current.tracks.some((parentTrack) => parentTrack.id === track.id)),
    ];
    const restoredClips = parentPrecomp && updatedNestedData
      ? [
          ...current.clips.filter((clip) => clip.id !== current.parentClipId && !originalChildAudioIds.has(clip.id)),
          { ...parentPrecomp, duration: Math.max(parentPrecomp.duration, composition.duration), precompData: updatedNestedData },
          ...childAudioInParentTime,
        ]
      : current.clips;
    if (parentPrecomp && updatedNestedData) {
      setAssets((previous) => previous.map((asset) => asset.id === parentPrecomp.assetId
        ? { ...asset, defaultPrecomp: updatedNestedData, duration: composition.duration, name: composition.name }
        : asset));
    }
    setComposition(restoredParentComposition);
    setTracks(restoredParentTracks);
    setClips(restoredClips);
    setMarkers(current.markers ?? []);
    setWorkArea(current.workArea ? { ...current.workArea, outTime: Math.max(current.workArea.outTime, restoredParentComposition.duration) } : { enabled: false, inTime: 0, outTime: restoredParentComposition.duration });
    setCompositionStack(stack.slice(0, -1));
    setSelectedClipId(current.parentClipId);
    setSelectedClipIds([current.parentClipId]);
    setPlayheadTime((time) => Math.min(time, current.composition.duration));
    setPast([]);
    setFuture([]);
    setSaveBadgeText('Pre-comp changes saved to parent sequence');
    window.setTimeout(() => setSaveBadgeText(null), 1900);
  }, [compositionStack, composition, tracks, clips]);

  const handleCreatePathClip = useCallback(
    (points: PathPoint[], closed: boolean) => {
      if (points.length < 2) return;
      const asset: ProjectAsset = {
        id: `asset_path_${Date.now()}`,
        name: closed ? 'Pen Closed Shape' : 'Pen Bezier Path',
        kind: 'path',
        duration: 4.5,
        defaultPath: {
          points,
          closed,
          strokeColor: '#3B82F6',
          strokeWidth: 4,
          fillColor: closed ? 'rgba(59, 130, 246, 0.25)' : 'transparent',
          trimStart: 0,
          trimEnd: 100,
          dashed: false,
        },
      };
      insertAssetToTimeline(asset);
    },
    [insertAssetToTimeline]
  );

  const handleImportSrt = (file: File) => {
    void file.text().then((source) => {
      try {
        const cues = parseSrtSubtitles(source);
        if (cues.length === 0) {
          throw new Error('No valid subtitle cues were found in this SRT file.');
        }

        const duration = Math.max(0.1, ...cues.map((cue) => cue.end));
        const baseName = file.name.replace(/\.srt$/i, '').trim() || 'Imported Subtitles';
        const asset: ProjectAsset = {
          id: `asset_srt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: `${baseName} · Subtitles`,
          kind: 'caption',
          duration: Number(duration.toFixed(3)),
          defaultCaption: {
            cues,
            fontSize: 28,
            color: '#FFFFFF',
            highlightColor: '#3B82F6',
            bgColor: 'rgba(11, 13, 18, 0.84)',
            position: 'bottom',
          },
        };

        const importStart = playheadRef.current;
        setAssets((prev) => [asset, ...prev]);
        insertAssetToTimeline(asset, undefined, importStart);
        setLeftTab('captions');
        setSaveBadgeText(`Imported ${cues.length} subtitle cues`);
        window.setTimeout(() => setSaveBadgeText(null), 2500);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Subtitle import failed.';
        window.alert(message);
      }
    }).catch((error) => {
      const message = error instanceof Error ? error.message : 'Could not read the subtitle file.';
      window.alert(message);
    });
  };

  const handleGenerateProxy = useCallback(async (
    asset: ProjectAsset,
    options: { silent?: boolean } = {},
  ) => {
    const desktop = window.kinetixDesktop;
    if (!desktop?.generateProxy || !asset.sourcePath) {
      const error = new Error('Proxy generation requires the Kinetix desktop app and an imported source file.');
      if (!options.silent) window.alert(error.message);
      else console.warn(error.message, asset.name);
      return;
    }
    if (proxyJobsRef.current.has(asset.id)) return;
    proxyJobsRef.current.add(asset.id);
    setProxyProgress((previous) => ({ ...previous, [asset.id]: 0 }));
    try {
      const proxy = await desktop.generateProxy({
        assetId: asset.id,
        sourcePath: asset.sourcePath,
        duration: asset.duration,
        fps: composition.fps,
        width: asset.width,
        height: asset.height,
        maxHeight: AUTO_PROXY_MAX_HEIGHT,
      });
      setAssets((previous) => previous.map((item) => item.id === asset.id
        ? { ...item, proxyId: proxy.id, proxySrc: proxy.src }
        : item));
      setClips((previous) => previous.map((clip) => clip.assetId === asset.id
        ? { ...clip, proxyId: proxy.id, proxySrc: proxy.src }
        : clip));
      setSaveBadgeText(`${options.silent ? 'Auto proxy ready' : 'Preview proxy ready'} · ${asset.name}`);
      window.setTimeout(() => setSaveBadgeText(null), 2400);
    } catch (error) {
      if (options.silent) {
        console.warn('Automatic preview proxy failed:', asset.name, error);
        setSaveBadgeText(`Auto proxy failed · ${asset.name}`);
      } else {
        window.alert(error instanceof Error ? error.message : 'Could not create preview proxy media.');
      }
    } finally {
      proxyJobsRef.current.delete(asset.id);
      setProxyProgress((previous) => {
        const next = { ...previous };
        delete next[asset.id];
        return next;
      });
    }
  }, [composition.fps]);

  // Sequential queue keeps proxy transcoding within modest CPU/RAM budgets.
  useEffect(() => {
    if (!projectStorageReady || sequenceSetupOpen || !autoProxyEnabled || !window.kinetixDesktop?.generateProxy) return;
    assets.filter(shouldAutoGenerateProxy).forEach((asset) => {
      if (autoProxyAttemptedRef.current.has(asset.id) || autoProxyQueuedRef.current.has(asset.id)) return;
      autoProxyQueueRef.current.push(asset.id);
      autoProxyQueuedRef.current.add(asset.id);
    });
    if (autoProxyRunningRef.current || autoProxyQueueRef.current.length === 0) return;

    const drainQueue = async () => {
      if (autoProxyRunningRef.current) return;
      autoProxyRunningRef.current = true;
      try {
        while (autoProxyQueueRef.current.length > 0 && autoProxyEnabledRef.current) {
          const assetId = autoProxyQueueRef.current.shift();
          if (!assetId) continue;
          autoProxyQueuedRef.current.delete(assetId);
          const asset = assetsRef.current.find((item) => item.id === assetId);
          if (!asset || !shouldAutoGenerateProxy(asset) || asset.proxySrc) continue;
          autoProxyAttemptedRef.current.add(assetId);
          await handleGenerateProxy(asset, { silent: true });
        }
      } finally {
        autoProxyRunningRef.current = false;
      }
    };
    void drainQueue();
  }, [assets, autoProxyEnabled, projectStorageReady, sequenceSetupOpen, handleGenerateProxy]);

  const handleImportFiles = (fileList: FileList) => {
    Array.from(fileList).forEach((file) => {
      const lower = file.name.toLowerCase();
      const onlineMetadata = (file as File & { kinetixOnlineMetadata?: {
        sourceUrl?: string; license?: string; attribution?: string; provider?: string;
      } }).kinetixOnlineMetadata;
      const importedFileMetadata = {
        fileSizeBytes: file.size,
        ...(onlineMetadata?.sourceUrl ? { sourceUrl: onlineMetadata.sourceUrl } : {}),
        ...(onlineMetadata?.license ? { license: onlineMetadata.license } : {}),
        ...(onlineMetadata?.attribution ? { attribution: onlineMetadata.attribution } : {}),
        ...(onlineMetadata?.provider ? { provider: onlineMetadata.provider } : {}),
      };

      if (lower.endsWith('.srt')) {
        handleImportSrt(file);
        return;
      }

      // Layer-by-Layer Vector / PSD / AI Importers
      if (lower.endsWith('.svg')) {
        file.text().then((txt) => {
          const parsed = parseSvgLayersFromText(txt, file.name);
          if (parsed.length > 0) {
            setAssets((prev) => [...parsed, ...prev]);
            parsed.forEach((a, idx) =>
              insertAssetToTimeline(a, undefined, playheadRef.current + idx * 0.05)
            );
          }
        });
        return;
      }

      if (lower.endsWith('.psd')) {
        file.arrayBuffer().then((buf) => {
          const parsed = parsePsdLayersFromBuffer(buf, file.name);
          if (parsed.length > 0) {
            setAssets((prev) => [...parsed, ...prev]);
            parsed.forEach((a) => insertAssetToTimeline(a));
          }
        });
        return;
      }

      if (lower.endsWith('.ai')) {
        file.text().then((txt) => {
          const parsed = parseIllustratorLayersFromText(txt, file.name);
          if (parsed.length > 0) {
            setAssets((prev) => [...parsed, ...prev]);
            parsed.forEach((a) => insertAssetToTimeline(a));
          }
        });
        return;
      }

      const url = URL.createObjectURL(file);
      const mime = file.type;
      let desktopSourcePath: string | undefined;
      if (mime.startsWith('video/') || mime.startsWith('audio/')) {
        try {
          desktopSourcePath = window.kinetixDesktop?.getFilePath(file) || undefined;
        } catch {
          desktopSourcePath = undefined;
        }
      }
      if (mime.startsWith('image/')) {
        setAssets((prev) => [
          {
            id: `asset_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
            name: file.name,
            kind: 'image',
            src: url,
            thumbnail: url,
            duration: 5,
            ...importedFileMetadata,
          },
          ...prev,
        ]);
      } else if (mime.startsWith('video/')) {
        const vid = document.createElement('video');
        vid.preload = 'metadata';
        vid.muted = true;
        vid.playsInline = true;
        vid.src = url;
        vid.onloadedmetadata = () => {
          const dur =
            Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : 6;
          const assetId = `asset_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
          const importedAsset: ProjectAsset = {
            id: assetId,
            name: file.name,
            kind: 'video',
            src: url,
            sourcePath: desktopSourcePath,
            duration: Number(dur.toFixed(2)),
            width: vid.videoWidth,
            height: vid.videoHeight,
            ...importedFileMetadata,
          };
          setAssets((prev) => [importedAsset, ...prev]);

          // Capture a small local poster image for the Project Bin automatically.
          const capturePoster = () => {
            try {
              const size = getVideoPosterSize(vid.videoWidth, vid.videoHeight);
              const poster = document.createElement('canvas');
              poster.width = size.width;
              poster.height = size.height;
              const context = poster.getContext('2d');
              if (!context || !vid.videoWidth || !vid.videoHeight) return;
              context.drawImage(vid, 0, 0, size.width, size.height);
              const thumbnail = poster.toDataURL('image/jpeg', 0.78);
              setAssets((previous) => previous.map((item) => item.id === assetId
                ? { ...item, thumbnail }
                : item));
            } catch (error) {
              console.debug('Video poster capture skipped:', error);
            } finally {
              vid.pause();
              vid.removeAttribute('src');
              vid.load();
            }
          };
          const posterTime = Math.max(0, Math.min(dur * 0.12, 1));
          vid.addEventListener('seeked', capturePoster, { once: true });
          try {
            if (posterTime <= 0.001) {
              vid.addEventListener('loadeddata', capturePoster, { once: true });
            } else {
              vid.currentTime = posterTime;
            }
          } catch {
            vid.removeEventListener('seeked', capturePoster);
          }
        };
      } else if (mime.startsWith('audio/')) {
        const aud = new Audio(url);
        aud.onloadedmetadata = () => {
          const dur =
            Number.isFinite(aud.duration) && aud.duration > 0 ? aud.duration : 8;
          setAssets((prev) => [
            {
              id: `asset_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
              name: file.name,
              kind: 'audio',
              src: url,
              sourcePath: desktopSourcePath,
              duration: Number(dur.toFixed(2)),
              waveform: generateWaveformPeaks(Math.random() * 10, 100),
              ...importedFileMetadata,
            },
            ...prev,
          ]);
        };
      } else {
        const extension = file.name.includes('.') ? file.name.split('.').pop()!.toLowerCase() : '';
          setAssets((prev) => [{
            id: `asset_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
            name: file.name,
            kind: 'file',
            src: url,
            duration: 0,
            fileExtension: extension || undefined,
            ...importedFileMetadata,
          }, ...prev]);
      }
    });
  };

  const handleRemoveAsset = useCallback((assetId: string) => {
    const asset = assets.find((item) => item.id === assetId);
    if (!asset) return;
    const usedOnTimeline = clips.some((clip) => clip.assetId === assetId);
    setAssets((previous) => previous.filter((item) => item.id !== assetId));
    if (!usedOnTimeline && asset.src?.startsWith('blob:')) {
      URL.revokeObjectURL(asset.src);
    }
    setSaveBadgeText(usedOnTimeline ? 'Removed from Project Bin · timeline media retained' : 'Media removed from project');
    window.setTimeout(() => setSaveBadgeText(null), 2200);
  }, [assets, clips]);

  const updateClipsFromLatest = useCallback((
    updater: (currentClips: TimelineClip[]) => TimelineClip[],
    recordHistory = false
  ) => {
    const currentTracks = tracksRef.current;
    const currentClips = clipsRef.current;
    const nextClips = updater(currentClips);
    if (nextClips === currentClips) return false;
    if (recordHistory) {
      setPast((previous) => [...previous.slice(-29), { tracks: currentTracks, clips: currentClips }]);
      setFuture([]);
    }
    // Update the ref synchronously because pointer and scrub events can repeat
    // before React commits the following render.
    clipsRef.current = nextClips;
    setClips(nextClips);
    return true;
  }, []);

  const updateClipById = useCallback(
    (
      clipId: string,
      updater: (c: TimelineClip) => TimelineClip,
      recordHistory = false
    ) => {
      updateClipsFromLatest((currentClips) => {
        const currentTracks = tracksRef.current;
        const current = currentClips.find((clip) => clip.id === clipId);
        if (!current || current.locked || currentTracks.find((track) => track.id === current.trackId)?.locked) {
          return currentClips;
        }
        const updated = updater(current);
        if (updated === current) return currentClips;
        return currentClips.map((clip) => clip.id === clipId ? updated : clip);
      }, recordHistory);
    },
    [updateClipsFromLatest]
  );

  const handleToggleLayerSwitch = useCallback((clipId: string, flag: LayerSwitch) => {
    updateClipsFromLatest((currentClips) => {
      const current = currentClips.find((clip) => clip.id === clipId);
      if (!current) return currentClips;
      const currentTrack = tracksRef.current.find((track) => track.id === current.trackId);
      // The lock switch itself must remain available to unlock a locked layer.
      if (flag !== 'locked' && (current.locked || currentTrack?.locked)) return currentClips;
      if (flag === 'is3D' && (
        current.kind === 'audio' || current.kind === 'camera' || current.kind === 'light'
      )) return currentClips;
      return currentClips.map((clip) => {
        if (clip.id !== clipId) return clip;
        switch (flag) {
          case 'enabled': return { ...clip, enabled: clip.enabled === false };
          case 'locked': return { ...clip, locked: !clip.locked };
          case 'solo': return { ...clip, solo: !clip.solo };
          case 'is3D': return { ...clip, is3D: !clip.is3D };
          case 'motionBlur': return { ...clip, motionBlur: !clip.motionBlur };
        }
      });
    }, true);
  }, [updateClipsFromLatest]);

  const handleMoveClip = useCallback(
    (clipId: string, newStart: number, newTrackId?: string) => {
      updateClipsFromLatest((currentClips) => {
        const currentTracks = tracksRef.current;
        let changed = false;
        const next = currentClips.map((clip) => {
          if (clip.id !== clipId) return clip;
          const sourceTrack = currentTracks.find((track) => track.id === clip.trackId);
          if (clip.locked || sourceTrack?.locked) return clip;
          const destination = currentTracks.find((track) => track.id === (newTrackId ?? clip.trackId));
          if (destination?.locked || (destination && sourceTrack && destination.kind !== sourceTrack.kind)) return clip;
          const trackId = newTrackId ?? clip.trackId;
          if (clip.start === newStart && clip.trackId === trackId) return clip;
          changed = true;
          return { ...clip, start: Math.max(0, newStart), trackId };
        });
        return changed ? next : currentClips;
      });
    },
    [updateClipsFromLatest]
  );

  const handleMoveClips = useCallback(
    (clipIds: string[], deltaTime: number, primaryClipId: string, targetTrackId?: string) => {
      const ids = new Set(clipIds);
      updateClipsFromLatest((currentClips) => {
        const currentTracks = tracksRef.current;
        let changed = false;
        const next = currentClips.map((clip) => {
          if (!ids.has(clip.id) || clip.locked) return clip;
          const sourceTrack = currentTracks.find((track) => track.id === clip.trackId);
          if (sourceTrack?.locked) return clip;
          const destinationTrack = clip.id === primaryClipId && targetTrackId
            ? currentTracks.find((track) => track.id === targetTrackId)
            : sourceTrack;
          if (destinationTrack?.locked || (destinationTrack && sourceTrack && destinationTrack.kind !== sourceTrack.kind)) return clip;
          const start = Math.max(0, Number((clip.start + deltaTime).toFixed(4)));
          const trackId = clip.id === primaryClipId ? (targetTrackId ?? clip.trackId) : clip.trackId;
          if (start === clip.start && trackId === clip.trackId) return clip;
          changed = true;
          return { ...clip, start, trackId };
        });
        return changed ? next : currentClips;
      });
    },
    [updateClipsFromLatest]
  );

  const handleDeleteClips = useCallback(
    (clipIds: string[]) => {
      const currentClips = clipsRef.current;
      const currentTracks = tracksRef.current;
      const ids = new Set(clipIds);
      const deletableIds = new Set(currentClips
          .filter((clip) => ids.has(clip.id) && !clip.locked && !currentTracks.find((track) => track.id === clip.trackId)?.locked)
        .map((clip) => clip.id));
      const next = currentClips.filter((clip) => !deletableIds.has(clip.id));
      if (next.length === currentClips.length) return;
      commitHistory(currentTracks, next);
      const remainingSelection = selectedClipIds.filter((id) => !deletableIds.has(id));
      setSelectedClipIds(remainingSelection);
      if (selectedClipId && deletableIds.has(selectedClipId)) {
        setSelectedClipId(remainingSelection[remainingSelection.length - 1] ?? next[0]?.id ?? null);
      }
    },
    [selectedClipId, selectedClipIds, commitHistory]
  );

  const handleSetClipsSpeed = useCallback(
    (clipIds: string[], speed: number, options: ClipSpeedChangeOptions = {}) => {
      const currentClips = clipsRef.current;
      const currentTracks = tracksRef.current;
      const currentAssets = assetsRef.current;
      const ids = new Set(clipIds);
      clipIds.forEach((id) => {
        const selected = currentClips.find((clip) => clip.id === id);
        if (selected?.kind === 'video') ids.add(`${id}_audio`);
        if (selected?.kind === 'audio' && id.endsWith('_audio')) ids.add(id.slice(0, -6));
      });
      const boundedSpeed = Math.max(0.01, Math.min(100, speed));
      const editableTargets = currentClips.filter((clip) =>
        ids.has(clip.id) &&
        !clip.locked &&
        !currentTracks.find((track) => track.id === clip.trackId)?.locked
      );
      if (editableTargets.length === 0) return;

      const changed = new Map<string, TimelineClip>();
      const rippleEvents: Array<{ oldEnd: number; delta: number }> = [];
      editableTargets.forEach((clip) => {
        const asset = currentAssets.find((item) => item.id === clip.assetId);
        const isMedia = clip.kind === 'video' || clip.kind === 'audio';
        const elapsedSource = isMedia
          ? getClipSourceElapsedTime(clip, clip.duration)
          : clip.duration * (clip.speed ?? 1);
        const availableSource = isMedia
          ? Math.max(0.01, (asset?.duration ?? (clip.sourceIn + elapsedSource)) - clip.sourceIn)
          : Math.max(0.01, elapsedSource);
        const sourceSpan = Math.max(0.01, Math.min(elapsedSource, availableSource));
        const requestedDuration = Number(options.newDuration);
        const nextDuration = Number.isFinite(requestedDuration) && requestedDuration > 0
          ? Math.max(0.05, requestedDuration)
          : options.preserveDuration
            ? clip.duration
            : sourceSpan / boundedSpeed;
        const nextStart = Number.isFinite(options.newStartTime) ? Math.max(0, Number(options.newStartTime)) : clip.start;
        const timeScale = nextDuration / Math.max(0.001, clip.duration);
        const keyframes = timeScale === 1
          ? clip.keyframes
          : Object.fromEntries(Object.entries(clip.keyframes).map(([property, frames]) => [
              property, frames?.map((frame) => ({ ...frame, time: frame.time * timeScale })) ?? frames,
            ])) as typeof clip.keyframes;
        const effects = timeScale === 1 ? clip.effects : clip.effects.map((effect) => ({
          ...effect,
          keyframes: effect.keyframes
            ? Object.fromEntries(Object.entries(effect.keyframes).map(([property, frames]) => [
                property, frames.map((frame) => ({ ...frame, time: frame.time * timeScale })),
              ]))
            : undefined,
        }));
        changed.set(clip.id, {
          ...clip,
          start: nextStart,
          speed: boundedSpeed,
          duration: nextDuration,
          speedRamp: undefined,
          reversed: options.reversed ?? clip.reversed,
          maintainAudioPitch: clip.kind === 'audio'
            ? options.maintainAudioPitch ?? clip.maintainAudioPitch
            : clip.maintainAudioPitch,
          keyframes,
          effects,
        });
        const delta = nextDuration - clip.duration;
        if (Math.abs(delta) > 0.0001 && options.ripple) rippleEvents.push({ oldEnd: clip.start + clip.duration, delta });
      });

      const uniqueRippleEvents = rippleEvents.filter((event, index, all) =>
        !all.slice(0, index).some((prior) =>
          Math.abs(prior.oldEnd - event.oldEnd) < 0.001 &&
          Math.abs(prior.delta - event.delta) < 0.001
        )
      );
      const next = currentClips.map((clip) => {
        const shift = uniqueRippleEvents.reduce((total, event) =>
          clip.start >= event.oldEnd - 0.0001 ? total + event.delta : total, 0);
        const updated = changed.get(clip.id);
        if (updated) {
          return Math.abs(shift) > 0.0001
            ? { ...updated, start: Math.max(0, updated.start + shift) }
            : updated;
        }
        if (clip.locked || currentTracks.find((track) => track.id === clip.trackId)?.locked) return clip;
        return Math.abs(shift) > 0.0001 ? { ...clip, start: Math.max(0, clip.start + shift) } : clip;
      });
      const newEnd = next.reduce((end, clip) => Math.max(end, clip.start + clip.duration), composition.duration);
      if (newEnd > composition.duration) setComposition((current) => ({ ...current, duration: Math.ceil(newEnd) }));
      commitHistory(currentTracks, next);
      setSaveBadgeText(`Speed set to ${Math.round(boundedSpeed * 100)}%${options.ripple ? ' · Ripple' : ''}`);
      window.setTimeout(() => setSaveBadgeText(null), 1600);
    },
    [composition.duration, commitHistory]
  );

  const handleTrimClip = useCallback(
    (clipId: string, edge: 'left' | 'right', newEdgeTime: number) => {
      updateClipsFromLatest((currentClips) => {
        const currentTracks = tracksRef.current;
        let changed = false;
        const next = currentClips.map((clip) => {
          if (clip.id !== clipId || clip.locked || currentTracks.find((track) => track.id === clip.trackId)?.locked) return clip;
          const trimmed = trimClipEdge(clip, edge, newEdgeTime);
          if (trimmed === clip) return clip;
          changed = true;
          return trimmed;
        });
        return changed ? next : currentClips;
      });
    },
    [updateClipsFromLatest]
  );

  const handleRippleTrim = useCallback((
    clipId: string,
    edge: 'left' | 'right',
    newEdgeTime: number
  ) => {
    const currentClips = clipsRef.current;
    const currentTracks = tracksRef.current;
    const clip = currentClips.find((item) => item.id === clipId);
    if (!clip || clip.locked) return;
    const trimmedResult = trimClipEdge(clip, edge, newEdgeTime);
    if (trimmedResult === clip || Math.abs(trimmedResult.duration - clip.duration) < 0.0001) return;
    const delta = trimmedResult.duration - clip.duration;
    // Ripple trim keeps the clip's timeline anchor fixed while shifting the
    // following edits by the amount of material removed/added at either edge.
    const trimmed = edge === 'left' ? { ...trimmedResult, start: clip.start } : trimmedResult;
    const oldEnd = clip.start + clip.duration;
    const locked = currentTracks.find((track) => track.id === clip.trackId)?.locked;
    if (locked) return;
    const rippleTrackIds = new Set([
      clip.trackId,
      ...currentTracks.filter((track) => track.id !== clip.trackId && (track.syncLocked ?? true) && !track.locked).map((track) => track.id),
    ]);
    const next = currentClips.map((item) => {
      if (item.id === clip.id) return trimmed;
      if (rippleTrackIds.has(item.trackId) && !item.locked && !currentTracks.find((track) => track.id === item.trackId)?.locked &&
          item.start >= oldEnd - 0.001) {
        return { ...item, start: Math.max(0, item.start + delta) };
      }
      return item;
    });
    commitHistory(currentTracks, next);
  }, [commitHistory]);

  const handleRollingTrim = useCallback((
    clipId: string,
    edge: 'left' | 'right',
    newEdgeTime: number
  ) => {
    const currentClips = clipsRef.current;
    const currentTracks = tracksRef.current;
    const clip = currentClips.find((item) => item.id === clipId);
    if (!clip || clip.locked || currentTracks.find((track) => track.id === clip.trackId)?.locked) return;
    const epsilon = 1 / Math.max(1, composition.fps);
    const peers = currentClips.filter((item) => item.trackId === clip.trackId && item.id !== clip.id && !item.locked &&
      !currentTracks.find((track) => track.id === item.trackId)?.locked);
    const neighbour = edge === 'right'
      ? peers.filter((item) => Math.abs(item.start - (clip.start + clip.duration)) <= epsilon)
        .sort((a, b) => a.start - b.start)[0]
      : peers.filter((item) => Math.abs(item.start + item.duration - clip.start) <= epsilon)
        .sort((a, b) => b.start - a.start)[0];
    if (!neighbour) {
      handleTrimClip(clip.id, edge, newEdgeTime);
      return;
    }
    const currentBoundary = edge === 'right' ? clip.start + clip.duration : clip.start;
    const otherBoundary = edge === 'right' ? neighbour.start + neighbour.duration : neighbour.start;
    const lower = edge === 'right' ? clip.start + 0.05 : neighbour.start + 0.05;
    const upper = edge === 'right' ? neighbour.start + neighbour.duration - 0.05 : clip.start + clip.duration - 0.05;
    const boundary = clamp(newEdgeTime, lower, upper);
    if (Math.abs(boundary - currentBoundary) < 0.0001) return;
    const first = edge === 'right'
      ? trimClipEdge(clip, 'right', boundary)
      : trimClipEdge(neighbour, 'right', boundary);
    const second = edge === 'right'
      ? trimClipEdge(neighbour, 'left', boundary)
      : trimClipEdge(clip, 'left', boundary);
    const next = currentClips.map((item) => item.id === first.id ? first : item.id === second.id ? second : item);
    commitHistory(currentTracks, next);
    void otherBoundary;
  }, [composition.fps, handleTrimClip, commitHistory]);

  const handleSlipClip = useCallback((clipId: string, deltaTimeline: number) => {
    updateClipById(clipId, (clip) => {
      if (clip.kind !== 'video' && clip.kind !== 'image' && clip.kind !== 'audio') return clip;
      const asset = assets.find((item) => item.id === clip.assetId);
      const sourceSpan = Math.max(0.01, getClipSourceElapsedTime(clip, clip.duration));
      const maxSourceIn = Math.max(0, (asset?.duration ?? (clip.sourceIn + sourceSpan)) - sourceSpan);
      const nextSourceIn = clamp(clip.sourceIn + deltaTimeline * (clip.speed ?? 1), 0, maxSourceIn);
      return { ...clip, sourceIn: nextSourceIn };
    }, false);
  }, [assets, updateClipById]);

  const handleSlideClip = useCallback((clipId: string, deltaTimeline: number) => {
    const currentClips = clipsRef.current;
    const currentTracks = tracksRef.current;
    const currentAssets = assetsRef.current;
    const clip = currentClips.find((item) => item.id === clipId);
    if (!clip || clip.locked || currentTracks.find((track) => track.id === clip.trackId)?.locked || Math.abs(deltaTimeline) < 0.0001) return;
    const lane = currentClips.filter((item) => item.trackId === clip.trackId && item.id !== clip.id)
      .sort((a, b) => a.start - b.start);
    const previous = lane.filter((item) => Math.abs(item.start + item.duration - clip.start) <= 0.05)
      .sort((a, b) => b.start - a.start)[0];
    const nextClip = lane.filter((item) => Math.abs(item.start - (clip.start + clip.duration)) <= 0.05)
      .sort((a, b) => a.start - b.start)[0];
    if (!previous || !nextClip) {
      handleMoveClip(clip.id, Math.max(0, clip.start + deltaTimeline));
      return;
    }
    if (previous.locked || nextClip.locked || currentTracks.find((track) => track.id === previous.trackId)?.locked ||
        currentTracks.find((track) => track.id === nextClip.trackId)?.locked) return;
    const minDelta = -(previous.duration - 0.05);
    const maxDelta = nextClip.duration - 0.05;
    const delta = clamp(deltaTimeline, minDelta, maxDelta);
    if (Math.abs(delta) < 0.0001) return;
    const previousNext = { ...previous, duration: Math.max(0.05, previous.duration + delta) };
    const nextSourceSpan = Math.max(0.01, getClipSourceElapsedTime(nextClip, Math.max(0.05, nextClip.duration - delta)));
    const nextAsset = currentAssets.find((item) => item.id === nextClip.assetId);
    const sourceIn = clamp(nextClip.sourceIn + delta * (nextClip.speed ?? 1), 0,
      Math.max(0, (nextAsset?.duration ?? (nextClip.sourceIn + nextSourceSpan)) - nextSourceSpan));
    const nextNext = { ...nextClip, sourceIn, duration: Math.max(0.05, nextClip.duration - delta) };
    const moved = { ...clip, start: Math.max(0, clip.start + delta) };
    commitHistory(currentTracks, currentClips.map((item) =>
      item.id === previous.id ? previousNext :
      item.id === nextClip.id ? nextNext :
      item.id === clip.id ? moved : item
    ));
  }, [handleMoveClip, commitHistory]);

  const handleSplitClip = useCallback(
    (clipIds: string[], splitTime: number) => {
      const currentClips = clipsRef.current;
      const currentTracks = tracksRef.current;
      const editableIds = clipIds.filter((id) => {
        const clip = currentClips.find((item) => item.id === id);
        return clip && !clip.locked && !currentTracks.find((track) => track.id === clip.trackId)?.locked;
      });
      const result = splitClipsAtTime(currentClips, editableIds, splitTime);
      if (result.splitCount === 0) return;
      commitHistory(currentTracks, result.clips);
      setSelectedClipIds(result.rightClipIds);
      setSelectedClipId(result.rightClipIds[0] ?? null);
    },
    [commitHistory]
  );

  const handleRenameClip = useCallback(
    (clipId: string, name: string) => {
      const nextName = name.trim().slice(0, 120);
      if (!nextName) return;
      updateClipById(clipId, (clip) => clip.name === nextName ? clip : { ...clip, name: nextName }, true);
    },
    [updateClipById]
  );

  const handleRenameTrack = useCallback((trackId: string, name: string) => {
    const nextName = name.trim().slice(0, 80);
    if (!nextName) return;
    setTracks((previous) => previous.map((track) =>
      track.id === trackId && track.name !== nextName ? { ...track, name: nextName } : track
    ));
  }, []);

  const handleDeleteClip = useCallback(
    (clipId: string) => {
      const currentClips = clipsRef.current;
      const currentTracks = tracksRef.current;
      const target = currentClips.find((clip) => clip.id === clipId);
      if (!target || target.locked || currentTracks.find((track) => track.id === target.trackId)?.locked) return;
      const nextClips = currentClips.filter((c) => c.id !== clipId);
      commitHistory(currentTracks, nextClips);
      if (selectedClipId === clipId) setSelectedClipId(null);
      setSelectedClipIds((previous) => previous.filter((id) => id !== clipId));
    },
    [selectedClipId, commitHistory]
  );

  const handleRippleDeleteClip = useCallback(
    (clipId: string) => {
      const currentClips = clipsRef.current;
      const currentTracks = tracksRef.current;
      const target = currentClips.find((clip) => clip.id === clipId);
      if (!target || target.locked || currentTracks.find((track) => track.id === target.trackId)?.locked) return;
      const syncLockedTrackIds = currentTracks
        .filter((track) => track.id !== target.trackId && (track.syncLocked ?? true) && !track.locked)
        .map((track) => track.id);
      const editableClips = currentClips.filter((clip) => !clip.locked);
      const shiftedEditable = rippleDeleteClip(editableClips, clipId, syncLockedTrackIds);
      const shiftedById = new Map(shiftedEditable.map((clip) => [clip.id, clip]));
      const nextClips = currentClips.filter((clip) => clip.locked || clip.id !== clipId).map((clip) =>
        clip.locked ? clip : shiftedById.get(clip.id) ?? clip
      );
      commitHistory(currentTracks, nextClips);
      if (selectedClipId === clipId) setSelectedClipId(null);
    },
    [selectedClipId, commitHistory]
  );
  const handleRippleDeleteGap = useCallback((trackId: string, start: number, duration: number) => {
    const currentClips = clipsRef.current;
    const currentTracks = tracksRef.current;
    if (currentTracks.find((track) => track.id === trackId)?.locked) return;
    const syncLockedTrackIds = currentTracks
      .filter((track) => track.id !== trackId && (track.syncLocked ?? true) && !track.locked)
      .map((track) => track.id);
    const editableClips = currentClips.filter((clip) => !clip.locked);
    const shiftedEditable = rippleDeleteGap(editableClips, trackId, start, duration, syncLockedTrackIds);
    if (shiftedEditable === editableClips) return;
    const shiftedById = new Map(shiftedEditable.map((clip) => [clip.id, clip]));
    const nextClips = currentClips.map((clip) => clip.locked ? clip : shiftedById.get(clip.id) ?? clip);
    commitHistory(currentTracks, nextClips);
  }, [commitHistory]);

  const handleDuplicateClip = useCallback(
    (clipId: string) => {
      const currentClips = clipsRef.current;
      const currentTracks = tracksRef.current;
      const target = currentClips.find((c) => c.id === clipId);
      if (!target || target.locked || currentTracks.find((track) => track.id === target.trackId)?.locked) return;
      const copy = duplicateClip(target);
      commitHistory(currentTracks, [...currentClips, copy]);
      setSelectedClipId(copy.id);
    },
    [commitHistory]
  );

  const handleCopyTimelineClips = useCallback((clipIds: string[]) => {
    const currentClips = clipsRef.current;
    const ids = new Set(clipIds);
    const snapshots = currentClips.filter((clip) => ids.has(clip.id)).map((clip) =>
      typeof structuredClone === 'function'
        ? structuredClone(clip)
        : JSON.parse(JSON.stringify(clip)) as TimelineClip
    );
    if (snapshots.length > 0) setTimelineClipClipboard(snapshots);
  }, []);

  const handlePasteTimelineClips = useCallback(() => {
    const currentClips = clipsRef.current;
    const currentTracks = tracksRef.current;
    const pasted = pasteTimelineClipsAtTime(timelineClipClipboard, currentTracks, playheadRef.current);
    if (pasted.length === 0) return;
    commitHistory(currentTracks, [...currentClips, ...pasted]);
    const ids = pasted.map((clip) => clip.id);
    setSelectedClipIds(ids);
    setSelectedClipId(ids[0] ?? null);
  }, [timelineClipClipboard, commitHistory]);

  const handleFreezeFrameClip = useCallback(
    (clipId: string) => {
      const currentClips = clipsRef.current;
      const currentTracks = tracksRef.current;
      const target = currentClips.find((c) => c.id === clipId);
      if (!target || target.locked || currentTracks.find((track) => track.id === target.trackId)?.locked) return;
      const evalT = evaluateClipTransform(target, playheadRef.current);
      const frozen = freezeFrameClip(target, playheadRef.current, evalT);
      commitHistory(currentTracks, [...currentClips, frozen]);
      setSelectedClipId(frozen.id);
    },
    [commitHistory]
  );

  const handleUpdateProperty = useCallback(
    (clipId: string, prop: AnimatableProperty, value: number) => {
      updateClipById(clipId, (clip) => {
        const localTime = clamp(playheadRef.current - clip.start, 0, clip.duration);
        if ((clip.keyframes[prop]?.length ?? 0) > 0) {
          return upsertKeyframe(clip, prop, localTime, value);
        }
        if (prop === 'shapeWidth' || prop === 'shapeHeight') {
          if (!clip.shapeProps) return clip;
          return { ...clip, shapeProps: { ...clip.shapeProps, [prop === 'shapeWidth' ? 'width' : 'height']: value } };
        }
        if (prop === 'volume') return { ...clip, volume: value };
        if (prop === 'maskX' || prop === 'maskY' || prop === 'maskWidth' ||
            prop === 'maskHeight' || prop === 'maskFeather' || prop === 'maskOpacity') {
          if (!clip.mask) return clip;
          const maskProperty = prop === 'maskX' ? 'x'
            : prop === 'maskY' ? 'y'
            : prop === 'maskWidth' ? 'width'
            : prop === 'maskHeight' ? 'height'
            : prop === 'maskFeather' ? 'feather' : 'opacity';
          return { ...clip, mask: { ...clip.mask, [maskProperty]: value } };
        }
        return { ...clip, transform: { ...clip.transform, [prop]: value } };
      });
    },
    [updateClipById]
  );

  const handleSetAnchorCanvas = useCallback(
    (clipId: string, anchorX: number, anchorY: number) => {
      updateClipById(clipId, (clip) => {
        const localTime = clamp(playheadRef.current - clip.start, 0, clip.duration);
        // Transform evaluation accepts absolute sequence time, not clip-local time.
        const current = evaluateClipTransform(clip, playheadRef.current);
        const deltaAnchorX = anchorX - (current.anchorX ?? 0);
        const deltaAnchorY = anchorY - (current.anchorY ?? 0);
        const radians = (current.rotation * Math.PI) / 180;
        const scale = current.scale / 100;
        // Pan-behind behaviour: move the transform origin by the same amount
        // as the pivot so the visible artwork remains exactly where it was.
        const shiftX = (Math.cos(radians) * deltaAnchorX - Math.sin(radians) * deltaAnchorY) * scale;
        const shiftY = (Math.sin(radians) * deltaAnchorX + Math.cos(radians) * deltaAnchorY) * scale;
        let next = clip;
        if ((clip.keyframes.anchorX?.length ?? 0) > 0) next = upsertKeyframe(next, 'anchorX', localTime, anchorX);
        else next = { ...next, transform: { ...next.transform, anchorX } };
        if ((clip.keyframes.anchorY?.length ?? 0) > 0) next = upsertKeyframe(next, 'anchorY', localTime, anchorY);
        else next = { ...next, transform: { ...next.transform, anchorY } };
        const nextX = current.x + shiftX;
        const nextY = current.y + shiftY;
        if ((clip.keyframes.x?.length ?? 0) > 0) next = upsertKeyframe(next, 'x', localTime, nextX);
        else next = { ...next, transform: { ...next.transform, x: nextX } };
        if ((clip.keyframes.y?.length ?? 0) > 0) next = upsertKeyframe(next, 'y', localTime, nextY);
        else next = { ...next, transform: { ...next.transform, y: nextY } };
        return next;
      });
    },
    [updateClipById]
  );

  const handleUpdateClipTransform = useCallback(
    (clipId: string, patch: {
      scale?: number;
      scaleX?: number;
      scaleY?: number;
      scaleZ?: number;
      rotation?: number;
      rotationX?: number;
      rotationY?: number;
    }) => {
      updateClipById(clipId, (clip) => {
        const localTime = clamp(playheadRef.current - clip.start, 0, clip.duration);
        let next = clip;
        if (patch.scale !== undefined) {
          const value = clamp(patch.scale, 0.1, 10000);
          if ((clip.keyframes.scale?.length ?? 0) > 0) next = upsertKeyframe(next, 'scale', localTime, value);
          else next = { ...next, transform: { ...next.transform, scale: value } };
        }
        if (patch.rotation !== undefined) {
          if ((clip.keyframes.rotation?.length ?? 0) > 0) next = upsertKeyframe(next, 'rotation', localTime, patch.rotation);
          else next = { ...next, transform: { ...next.transform, rotation: patch.rotation } };
        }
        for (const axis of ['rotationX', 'rotationY', 'scaleX', 'scaleY', 'scaleZ'] as const) {
          const rawValue = patch[axis];
          if (rawValue === undefined) continue;
          const value = axis.startsWith('scale') ? clamp(rawValue, 0.1, 10000) : rawValue;
          if ((clip.keyframes[axis]?.length ?? 0) > 0) next = upsertKeyframe(next, axis, localTime, value);
          else next = { ...next, transform: { ...next.transform, [axis]: value } };
        }
        return next;
      });
    },
    [updateClipById]
  );

  const handleUpdateTextProps = useCallback((clipId: string, patch: Partial<TextLayerProps>) => {
    updateClipById(clipId, (clip) => {
      if (!clip.textProps) return clip;
      let nextProps: TextLayerProps = { ...clip.textProps, ...patch };
      if (patch.text !== undefined && clip.textProps.contentKeyframes?.length) {
        const localTime = clamp(playheadRef.current - clip.start, 0, clip.duration);
        const keyframes = [...clip.textProps.contentKeyframes];
        const existing = keyframes.findIndex((item) => Math.abs(item.time - localTime) < 0.001);
        const textKeyframe = {
          id: existing >= 0 ? keyframes[existing].id : `text_edit_${Date.now()}`,
          time: localTime,
          value: patch.text,
          easing: 'linear' as const,
        };
        if (existing >= 0) keyframes[existing] = textKeyframe;
        else keyframes.push(textKeyframe);
        nextProps = { ...nextProps, text: clip.textProps.text, contentKeyframes: keyframes.sort((a, b) => a.time - b.time) };
      }
      return {
        ...clip,
        name: patch.text !== undefined ? patch.text || 'Text' : clip.name,
        textProps: nextProps,
      };
    }, true);
  }, [updateClipById]);

  const handleResizeShapeCanvas = useCallback(
    (clipId: string, width: number, height: number) => {
      updateClipById(clipId, (clip) => {
        if (!clip.shapeProps) return clip;
        const localTime = clamp(playheadRef.current - clip.start, 0, clip.duration);
        let next = clip;
        if ((clip.keyframes.shapeWidth?.length ?? 0) > 0) next = upsertKeyframe(next, 'shapeWidth', localTime, width);
        else next = { ...next, shapeProps: { ...next.shapeProps!, width } };
        if ((clip.keyframes.shapeHeight?.length ?? 0) > 0) next = upsertKeyframe(next, 'shapeHeight', localTime, height);
        else next = { ...next, shapeProps: { ...next.shapeProps!, height } };
        return next;
      });
    },
    [updateClipById]
  );

  const handleUpdateMaskCanvas = useCallback(
    (clipId: string, mask: LayerMask) =>
      updateClipById(clipId, (clip) => updateMaskAtTime(clip, mask, playheadRef.current)),
    [updateClipById]
  );

  const handleUpdatePaintStroke = useCallback((
    clipId: string,
    stroke: PaintStroke,
    final: boolean
  ) => {
    updateClipById(clipId, (clip) => ({
      ...clip,
      paintStrokes: [
        ...(clip.paintStrokes ?? []).filter((existing) => existing.id !== stroke.id),
        stroke,
      ],
    }), final);
  }, [updateClipById]);

  const handleRotoBrushSelect = useCallback((
    clipId: string,
    strokeSeeds: RotoBrushSeed[],
    action: 'new' | 'add' | 'subtract',
    globalTime: number,
    aiMode: RotoAiMode
  ) => {
    const processStroke = async () => {
      const clip = clipsRef.current.find((item) => item.id === clipId);
      if (!clip || !clip.src || (clip.kind !== 'image' && clip.kind !== 'video')) return;
      const frameCanvas = captureClipFrameForRotoBrush(mediaCache, clip, composition, globalTime);
      if (!frameCanvas) return;
      const context = frameCanvas.getContext('2d', { willReadFrequently: true });
      if (!context) return;

      try {
        const image = context.getImageData(0, 0, frameCanvas.width, frameCanvas.height);
        const rgba = new Uint8ClampedArray(image.data);
        const timelineLocal = clamp(globalTime - clip.start, 0, clip.duration);
        const sourceElapsed = getClipSourceElapsedTime(clip, timelineLocal);
        const sourceTime = clip.sourceIn + (clip.reversed ? Math.max(0, clip.duration - sourceElapsed) : sourceElapsed);
        const existing = clipsRef.current.find((item) => item.id === clipId)?.rotoBrush;
        const stroke = strokeSeeds.slice(0, 4096).map((seed) => ({
          x: clamp(seed.x, 0, 1),
          y: clamp(seed.y, 0, 1),
          ...(seed.radius !== undefined ? { radius: clamp(seed.radius, 0.001, 0.25) } : {}),
        }));
        if (stroke.length === 0) return;
        const tolerance = Math.max(0.001, 0.5 / Math.max(1, composition.fps));
        const currentFrame = existing?.frames
          .filter((frame) => Math.abs(frame.time - sourceTime) <= tolerance)
          .sort((a, b) => Math.abs(a.time - sourceTime) - Math.abs(b.time - sourceTime))[0];
        const inheritedFrame = currentFrame ?? (action === 'new'
          ? undefined
          : [...(existing?.frames ?? [])].filter((frame) => frame.time <= sourceTime)
            .sort((a, b) => b.time - a.time)[0]);
        const foregroundSeeds = action === 'new'
          ? stroke
          : inheritedFrame
            ? [...inheritedFrame.foregroundSeeds, ...(action === 'add' ? stroke : [])].slice(-8192)
            : action === 'add' ? stroke : [];
        const backgroundSeeds = action === 'new'
          ? []
          : inheritedFrame
            ? [...inheritedFrame.backgroundSeeds, ...(action === 'subtract' ? stroke : [])].slice(-8192)
            : action === 'subtract' ? stroke : [];
        if (foregroundSeeds.length === 0) {
          throw new Error('Paint the subject with a foreground stroke before removing background areas.');
        }

        const modelName = aiMode === 'person' ? 'MODNet portrait' : 'ISNet general object';
        if (aiMode === 'temporal') {
          setRotoAiStatus('SAM 2.1 Tiny · seed matte ready; run Propagate');
        } else {
          setRotoAiStatus('Loading ' + modelName + ' · first use downloads model…');
        }
        const guidedAlpha = segmentRotoSubject(rgba, frameCanvas.width, frameCanvas.height, {
          foregroundSeeds,
          backgroundSeeds,
          maxDimension: 256,
          maxPixels: 32000,
          iterations: 2,
        });
        let alpha = guidedAlpha;
        if (aiMode !== 'temporal') {
          try {
            const ai = await segmentRotoAiMatteFromRgba(rgba, frameCanvas.width, frameCanvas.height, aiMode);
            const aiForegroundRatio = ai.alpha.reduce((sum, value) => sum + (value > 127 ? 1 : 0), 0) / ai.alpha.length;
            if (aiForegroundRatio > 0.001 && aiForegroundRatio < 0.985) {
              alpha = combineRotoAiMattes(ai.alpha, guidedAlpha, frameCanvas.width, frameCanvas.height, foregroundSeeds, backgroundSeeds);
              setRotoAiStatus((aiMode === 'person' ? 'MODNet Person + Hair' : 'ISNet General Object') + ' · ' + ai.backend.toUpperCase());
            } else {
              setRotoAiStatus('No clear foreground · brush-guided mode');
            }
          } catch (error) {
            console.warn(modelName + ' model unavailable; keeping brush-guided matte.', error);
            setRotoAiStatus(modelName + ' unavailable · guided fallback');
          }
        }

        const nextFrame: RotoBrushFrame = {
          time: sourceTime,
          width: frameCanvas.width,
          height: frameCanvas.height,
          alpha: encodeRotoAlpha(alpha),
          foregroundSeeds,
          backgroundSeeds,
          propagated: false,
          confidence: 1,
        };
        const latestRoto = clipsRef.current.find((item) => item.id === clipId)?.rotoBrush ?? existing;
        const frames = (latestRoto?.frames ?? []).filter((frame) => Math.abs(frame.time - sourceTime) > tolerance);
        frames.push(nextFrame);
        frames.sort((a, b) => a.time - b.time);
        const nextRotoBrush: RotoBrushData = {
          enabled: true,
          frames,
          feather: latestRoto?.feather ?? 1.2,
          choke: latestRoto?.choke ?? 0,
          edgeContrast: latestRoto?.edgeContrast ?? 1.25,
          aiMode,
        };
        updateClipById(clipId, (current) => ({ ...current, rotoBrush: nextRotoBrush }), true);
      } catch (error) {
        console.warn('Roto Brush could not read or process this frame:', error);
        setRotoAiStatus('Matte failed · check source frame');
      }
    };

    const queued = rotoStrokeQueueRef.current.then(processStroke, processStroke);
    rotoStrokeQueueRef.current = queued.then(() => undefined, () => undefined);
  }, [composition, mediaCache, updateClipById]);


  const handleInstallTemporalRoto = useCallback(async () => {
    const desktop = window.kinetixDesktop;
    if (!desktop?.installTemporalRoto) {
      throw new Error('Install the Kinetix Windows desktop application to set up the optional SAM 2.1 Tiny engine.');
    }
    setRotoAiStatus('Installing SAM 2.1 Tiny · Python runtime and model download…');
    try {
      await desktop.installTemporalRoto();
      setRotoAiStatus('SAM 2.1 Tiny installed · select Temporal Video and paint a seed');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Temporal Roto installation failed.';
      setRotoAiStatus(message.slice(0, 160));
      throw error;
    }
  }, []);

  const handlePropagateRotoBrush = useCallback(async (
    clipId: string,
    onProgress: (value: number) => void
  ): Promise<number> => {
    const clip = clips.find((item) => item.id === clipId);
    if (!clip || clip.kind !== 'video' || !clip.src || !clip.rotoBrush?.enabled || clip.rotoBrush.frames.length === 0) {
      throw new Error('Select a video layer with at least one Roto Brush seed frame.');
    }

    const fps = clamp(composition.fps || 30, 1, 60);
    const totalFrames = Math.max(2, Math.floor(clip.duration * fps) + 1);

    let cachedVideo = mediaCache.videos.get(clip.src);
    if (!cachedVideo) {
      cachedVideo = document.createElement('video');
      cachedVideo.crossOrigin = 'anonymous';
      cachedVideo.preload = 'auto';
      cachedVideo.muted = true;
      cachedVideo.playsInline = true;
      cachedVideo.src = clip.src;
      mediaCache.videos.set(clip.src, cachedVideo);
    }
    const video = cachedVideo;
    if (video.readyState < 1 || !video.videoWidth) {
      await new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(() => { cleanup(); reject(new Error('Timed out while loading the source video.')); }, 15000);
        const ready = () => { cleanup(); resolve(); };
        const failed = () => { cleanup(); reject(new Error('The source video could not be decoded.')); };
        const cleanup = () => {
          window.clearTimeout(timer);
          video.removeEventListener('loadedmetadata', ready);
          video.removeEventListener('error', failed);
        };
        video.addEventListener('loadedmetadata', ready, { once: true });
        video.addEventListener('error', failed, { once: true });
        video.load();
      });
    }
    if (!video.videoWidth || !video.videoHeight || !Number.isFinite(video.duration)) {
      throw new Error('The source video has no readable frame dimensions or duration.');
    }

    const originalTime = video.currentTime;
    const seekTo = async (time: number) => {
      const target = clamp(time, 0, Math.max(0, video.duration - 0.001));
      if (Math.abs(video.currentTime - target) < 0.006 && video.readyState >= 2) return;
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const finish = (error?: Error) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          video.removeEventListener('seeked', onSeeked);
          video.removeEventListener('loadeddata', onReady);
          video.removeEventListener('error', onError);
          if (error) reject(error); else resolve();
        };
        const onSeeked = () => { if (video.readyState >= 2) finish(); };
        const onReady = () => finish();
        const onError = () => finish(new Error('A source frame could not be decoded during tracking.'));
        const timer = window.setTimeout(() => finish(new Error('Timed out while seeking a source frame.')), 7000);
        video.addEventListener('seeked', onSeeked, { once: true });
        video.addEventListener('loadeddata', onReady, { once: true });
        video.addEventListener('error', onError, { once: true });
        video.pause();
        video.currentTime = target;
      });
    };

    const sourceTimeAt = (frameIndex: number) => {
      const timelineLocal = Math.min(clip.duration, frameIndex / fps);
      const elapsed = getClipSourceElapsedTime(clip, timelineLocal);
      return clip.sourceIn + (clip.reversed ? Math.max(0, clip.duration - elapsed) : elapsed);
    };
    const captureFrame = async (frameIndex: number) => {
      const timelineLocal = Math.min(clip.duration, frameIndex / fps);
      const sourceTime = sourceTimeAt(frameIndex);
      await seekTo(sourceTime);
      const canvas = captureClipFrameForRotoBrush(mediaCache, clip, composition, clip.start + timelineLocal);
      if (!canvas) throw new Error('Could not capture a decoded frame for the Roto Brush tracker.');
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('Could not read the captured source frame.');
      const image = context.getImageData(0, 0, canvas.width, canvas.height);
      return { sourceTime, width: canvas.width, height: canvas.height, rgba: new Uint8ClampedArray(image.data) };
    };

    const originalFrames = [...clip.rotoBrush.frames];
    const desiredFrameIndex = Math.round(clamp(playheadRef.current - clip.start, 0, clip.duration) * fps);
    const desiredSourceTime = sourceTimeAt(desiredFrameIndex);
    const seedFrame = [...originalFrames].sort((a, b) =>
      Math.abs(a.time - desiredSourceTime) - Math.abs(b.time - desiredSourceTime)
    )[0];
    if (!seedFrame) throw new Error('No source matte key is available to start tracking.');

    const frameTimes = Array.from({ length: totalFrames }, (_, index) => sourceTimeAt(index));
    let startIndex = 0;
    for (let index = 1; index < frameTimes.length; index++) {
      if (Math.abs(frameTimes[index] - seedFrame.time) < Math.abs(frameTimes[startIndex] - seedFrame.time)) startIndex = index;
    }

    const retainedManualFrames = originalFrames.filter((frame) => !frame.propagated);
    const generatedFrames: RotoBrushFrame[] = seedFrame.propagated ? [{ ...seedFrame }] : [];
    let processed = 0;
    let lastAiReanchorIndex = startIndex;
    let aiReanchorCount = 0;
    const aiMode = clip.rotoBrush.aiMode ?? 'person';
    const temporalMode = aiMode === 'temporal';
    const temporalDesktop = window.kinetixDesktop;
    if (temporalMode && (!temporalDesktop?.beginTemporalRoto || !temporalDesktop.stepTemporalRoto || !temporalDesktop.endTemporalRoto)) {
      throw new Error('Temporal Roto requires the Kinetix Windows desktop application. Open the desktop build to use SAM 2.1 Tiny.');
    }
    const workTotal = Math.max(1, totalFrames - 1);
    const makeTemporalFrame = (frame: { width: number; height: number; rgba: Uint8ClampedArray }) => {
      const scale = Math.min(1, 640 / Math.max(frame.width, frame.height));
      if (scale >= 1) return { width: frame.width, height: frame.height, rgba: new Uint8Array(frame.rgba) };
      const source = document.createElement('canvas');
      source.width = frame.width;
      source.height = frame.height;
      const sourceContext = source.getContext('2d', { willReadFrequently: true });
      if (!sourceContext) throw new Error('Could not prepare a frame for Temporal Roto.');
      sourceContext.putImageData(new ImageData(new Uint8ClampedArray(frame.rgba), frame.width, frame.height), 0, 0);
      const width = Math.max(8, Math.round(frame.width * scale));
      const height = Math.max(8, Math.round(frame.height * scale));
      const resized = document.createElement('canvas');
      resized.width = width;
      resized.height = height;
      const resizedContext = resized.getContext('2d', { willReadFrequently: true });
      if (!resizedContext) throw new Error('Could not resize a frame for Temporal Roto.');
      resizedContext.imageSmoothingEnabled = true;
      resizedContext.imageSmoothingQuality = 'high';
      resizedContext.drawImage(source, 0, 0, width, height);
      return { width, height, rgba: new Uint8Array(resizedContext.getImageData(0, 0, width, height).data) };
    };

    try {
      const startFrame = await captureFrame(startIndex);
      for (const direction of [1, -1] as const) {
        let temporalSessionActive = false;
        let previousPixels = startFrame.rgba;
        let previousAlpha = decodeRotoAlpha(seedFrame.alpha);
        let previousMaskWidth = seedFrame.width;
        let previousMaskHeight = seedFrame.height;
        let previousFrameIndex = startIndex;

        if (temporalMode && temporalDesktop) {
          const modelFrame = makeTemporalFrame(startFrame);
          const seedAlpha = resizeRotoAlphaMask(previousAlpha, seedFrame.width, seedFrame.height, modelFrame.width, modelFrame.height);
          const started = await temporalDesktop.beginTemporalRoto({ ...modelFrame, alpha: seedAlpha });
          temporalSessionActive = true;
          setRotoAiStatus('SAM 2.1 Tiny · temporal memory active · ' + started.device.toUpperCase());
        }

        try {
          for (let frameIndex = startIndex + direction; frameIndex >= 0 && frameIndex < totalFrames; frameIndex += direction) {
            const current = await captureFrame(frameIndex);
            const localSourceDelta = Math.abs(current.sourceTime - sourceTimeAt(previousFrameIndex));
            const tolerance = Math.max(0.001, localSourceDelta * 0.58);
            const manualAnchor = retainedManualFrames
              .filter((frame) => Math.abs(frame.time - current.sourceTime) <= tolerance)
              .sort((a, b) => Math.abs(a.time - current.sourceTime) - Math.abs(b.time - current.sourceTime))[0];

            let temporalAlpha: Uint8Array | null = null;
            if (temporalMode && temporalDesktop) {
              const modelFrame = makeTemporalFrame(current);
              const correctionAlpha = manualAnchor
                ? resizeRotoAlphaMask(decodeRotoAlpha(manualAnchor.alpha), manualAnchor.width, manualAnchor.height, modelFrame.width, modelFrame.height)
                : undefined;
              const temporalResult = await temporalDesktop.stepTemporalRoto({
                ...modelFrame,
                ...(correctionAlpha ? { alpha: correctionAlpha } : {}),
              });
              temporalAlpha = resizeRotoAlphaMask(
                temporalResult.alpha, temporalResult.width, temporalResult.height, current.width, current.height
              );
              setRotoAiStatus('SAM 2.1 Tiny · frame ' + (processed + 1) + ' · temporal memory');
            }

            if (manualAnchor) {
              previousAlpha = decodeRotoAlpha(manualAnchor.alpha);
              previousMaskWidth = manualAnchor.width;
              previousMaskHeight = manualAnchor.height;
            } else {
              const propagated = propagateRotoMatteFrame(
                previousPixels,
                current.rgba,
                current.width,
                current.height,
                previousAlpha,
                previousMaskWidth,
                previousMaskHeight,
                192
              );
              let trackedAlpha = temporalAlpha
                ? resizeRotoAlphaMask(temporalAlpha, current.width, current.height, propagated.width, propagated.height)
                : propagated.alpha;
              const aiReanchorInterval = Math.max(5, Math.round(fps * 0.5));
              if (
                !temporalMode &&
                isRotoAiModelReady(aiMode) &&
                propagated.confidence < 0.34 &&
                Math.abs(frameIndex - lastAiReanchorIndex) >= aiReanchorInterval
              ) {
                try {
                  const ai = await segmentRotoAiMatteFromRgba(current.rgba, current.width, current.height, aiMode);
                  const aiFlowAlpha = resizeRotoAlphaMask(ai.alpha, current.width, current.height, propagated.width, propagated.height);
                  trackedAlpha = combineRotoAiMattes(
                    aiFlowAlpha, propagated.alpha, propagated.width, propagated.height,
                    propagated.foregroundSeeds, propagated.backgroundSeeds
                  );
                  lastAiReanchorIndex = frameIndex;
                  aiReanchorCount++;
                  setRotoAiStatus((aiMode === 'person' ? 'MODNet' : 'ISNet') + ' re-anchoring · ' + ai.backend.toUpperCase());
                } catch (error) {
                  console.warn('AI matte re-anchoring skipped; retaining optical-flow result.', error);
                  lastAiReanchorIndex = frameIndex;
                }
              }
              generatedFrames.push({
                time: current.sourceTime,
                width: propagated.width,
                height: propagated.height,
                alpha: encodeRotoAlpha(trackedAlpha),
                foregroundSeeds: propagated.foregroundSeeds,
                backgroundSeeds: propagated.backgroundSeeds,
                propagated: true,
                ...(temporalMode ? {} : { confidence: Number(propagated.confidence.toFixed(3)) }),
              });
              previousAlpha = trackedAlpha;
              previousMaskWidth = propagated.width;
              previousMaskHeight = propagated.height;
            }

            previousPixels = current.rgba;
            previousFrameIndex = frameIndex;
            processed++;
            onProgress(processed / workTotal);
            await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
          }
        } finally {
          if (temporalSessionActive && temporalDesktop) await temporalDesktop.endTemporalRoto().catch(() => undefined);
        }
      }
    } finally {
      await seekTo(originalTime).catch(() => undefined);
    }

    const merged = [...retainedManualFrames, ...generatedFrames]
      .sort((a, b) => a.time - b.time)
      .filter((frame, index, all) => index === 0 || Math.abs(frame.time - all[index - 1].time) > 0.0005);
    const nextRotoBrush: RotoBrushData = {
      ...clip.rotoBrush,
      enabled: true,
      frames: merged,
    };
    updateClipById(clipId, (current) => ({ ...current, rotoBrush: nextRotoBrush }), true);
    if (temporalMode) setRotoAiStatus('SAM 2.1 Tiny · temporally tracked ' + generatedFrames.filter((frame) => frame.propagated).length + ' frame(s)');
    else if (aiReanchorCount > 0) setRotoAiStatus('AI re-anchored ' + aiReanchorCount + ' uncertain frame(s)');
    else if (isRotoAiModelReady(aiMode)) {
      setRotoAiStatus((aiMode === 'person' ? 'MODNet' : 'ISNet') + ' AI · ' + getRotoAiBackend(aiMode).toUpperCase());
    }
    return generatedFrames.filter((frame) => frame.propagated).length;
  }, [clips, composition, mediaCache, updateClipById]);

  const handleClearRotoBrush = useCallback((clipId: string) => {
    updateClipById(clipId, (clip) => ({ ...clip, rotoBrush: undefined }), true);
  }, [updateClipById]);

  const handleUpdateRotoBrush = useCallback((
    clipId: string,
    patch: Partial<Pick<RotoBrushData, 'feather' | 'choke' | 'edgeContrast'>>
  ) => {
    updateClipById(clipId, (clip) => clip.rotoBrush
      ? { ...clip, rotoBrush: { ...clip.rotoBrush, ...patch } }
      : clip);
  }, [updateClipById]);

  const handleMoveClipCanvas = useCallback(
    (clipId: string, x: number, y: number, z?: number) => {
      updateClipById(clipId, (clip) => {
        const localTime = clamp(playheadRef.current - clip.start, 0, clip.duration);
        let updated = clip;
        if ((updated.keyframes.x?.length ?? 0) > 0) updated = upsertKeyframe(updated, 'x', localTime, x);
        else updated = { ...updated, transform: { ...updated.transform, x } };
        if ((updated.keyframes.y?.length ?? 0) > 0) updated = upsertKeyframe(updated, 'y', localTime, y);
        else updated = { ...updated, transform: { ...updated.transform, y } };
        if (z !== undefined) {
          if ((updated.keyframes.z?.length ?? 0) > 0) updated = upsertKeyframe(updated, 'z', localTime, z);
          else updated = { ...updated, transform: { ...updated.transform, z } };
        }
        return updated;
      });
    },
    [updateClipById]
  );

  const handleAlignPreviewLayers = useCallback((clipIds: string[], alignment: PreviewLayerAlignment) => {
    const currentClips = clipsRef.current;
    const currentTracks = tracksRef.current;
    const currentAssets = assetsRef.current;
    const selectedIds = new Set(clipIds);
    const time = playheadRef.current;
    const eligible = currentClips.filter((clip) => {
      const track = currentTracks.find((item) => item.id === clip.trackId);
      return selectedIds.has(clip.id) && !clip.locked && !track?.locked &&
        !['audio', 'camera', 'light', 'adjustment', 'null', 'file'].includes(clip.kind);
    });
    if (!eligible.length) return;

    const bounds = eligible.map((clip) => {
      const clipTime = clamp(time, clip.start, clip.start + clip.duration);
      const transform = evaluateClipTransform(clip, clipTime);
      let width = composition.width;
      let height = composition.height;
      if (clip.kind === 'shape' && clip.shapeProps) {
        width = transform.shapeWidth ?? clip.shapeProps.width;
        height = transform.shapeHeight ?? clip.shapeProps.height;
      } else if (clip.kind === 'text' && clip.textProps) {
        const lines = clip.textProps.text.split(/\r?\n/);
        const fontSize = clip.textProps.fontSize || 28;
        const padding = clip.textProps.backgroundPadding ?? 16;
        width = Math.max(120, ...lines.map((line) => line.length * fontSize * 0.65)) + padding * 2;
        height = Math.max(48, lines.length * (clip.textProps.lineHeight ?? fontSize * 1.22) + padding * 2);
      } else if (clip.kind === 'solid' && clip.solidProps) {
        width = clip.solidProps.width ?? composition.width;
        height = clip.solidProps.height ?? composition.height;
      } else if (clip.kind === 'image' || clip.kind === 'video') {
        const asset = currentAssets.find((item) => item.id === clip.assetId);
        const sourceWidth = asset?.width ?? composition.width;
        const sourceHeight = asset?.height ?? composition.height;
        if ((composition.fitMode ?? 'contain') === 'contain' && sourceWidth > 0 && sourceHeight > 0) {
          const fit = Math.min(composition.width / sourceWidth, composition.height / sourceHeight);
          width = sourceWidth * fit;
          height = sourceHeight * fit;
        }
      } else if (clip.kind === 'path') {
        width = 360; height = 260;
      } else if (clip.kind === 'visualizer') {
        width = 580; height = 200;
      } else if (clip.kind === 'caption') {
        width = 680; height = 120;
      }

      const scaleX = (transform.scaleX ?? transform.scale) / 100;
      const scaleY = (transform.scaleY ?? transform.scale) / 100;
      const rotation = (transform.rotation * Math.PI) / 180;
      const cosine = Math.abs(Math.cos(rotation));
      const sine = Math.abs(Math.sin(rotation));
      const displayWidth = Math.abs(width * scaleX) * cosine + Math.abs(height * scaleY) * sine;
      const displayHeight = Math.abs(width * scaleX) * sine + Math.abs(height * scaleY) * cosine;
      return { id: clip.id, x: transform.x, y: transform.y, width: displayWidth, height: displayHeight };
    });
    const positions = computePreviewLayerAlignment(bounds, alignment, composition.width, composition.height);
    if (!positions.length) return;
    const byId = new Map(positions.map((item) => [item.id, item]));
    const nextClips = currentClips.map((clip) => {
      const position = byId.get(clip.id);
      if (!position || clip.locked || currentTracks.find((track) => track.id === clip.trackId)?.locked) return clip;
      const localTime = clamp(time, clip.start, clip.start + clip.duration) - clip.start;
      let next = clip;
      if ((clip.keyframes.x?.length ?? 0) > 0) next = upsertKeyframe(next, 'x', localTime, position.x);
      else next = { ...next, transform: { ...next.transform, x: position.x } };
      if ((clip.keyframes.y?.length ?? 0) > 0) next = upsertKeyframe(next, 'y', localTime, position.y);
      else next = { ...next, transform: { ...next.transform, y: position.y } };
      return next;
    });
    if (nextClips.some((clip, index) => clip !== currentClips[index])) commitHistory(currentTracks, nextClips);
  }, [composition.width, composition.height, composition.fitMode, commitHistory]);

  const handleDeleteKeyframe = useCallback(
    (clipId: string, prop: AnimatableProperty, keyframeId: string) => {
      updateClipById(clipId, (clip) => removeKeyframeAtTime(clip, prop, keyframeId), true);
    },
    [updateClipById]
  );

  const handleDeleteKeyframes = useCallback((
    items: { clipId: string; prop: AnimatableProperty; kfId: string }[]
  ) => {
    if (!items.length) return;
    const byClip = new Map<string, Map<AnimatableProperty, Set<string>>>();
    for (const item of items) {
      const clipMap = byClip.get(item.clipId) ?? new Map<AnimatableProperty, Set<string>>();
      const ids = clipMap.get(item.prop) ?? new Set<string>();
      ids.add(item.kfId);
      clipMap.set(item.prop, ids);
      byClip.set(item.clipId, clipMap);
    }
    const currentClips = clipsRef.current;
    const currentTracks = tracksRef.current;
    let changed = false;
    const nextClips = currentClips.map((clip) => {
      const targets = byClip.get(clip.id);
      if (!targets || clip.locked || currentTracks.find((track) => track.id === clip.trackId)?.locked) return clip;
      let next = clip;
      for (const [property, keyframeIds] of targets) {
        for (const keyframeId of keyframeIds) {
          const before = next;
          next = removeKeyframeAtTime(next, property, keyframeId);
          if (next !== before) changed = true;
        }
      }
      return next;
    });
    if (changed) commitHistory(currentTracks, nextClips);
  }, [commitHistory]);

  const handleMoveKeyframe = useCallback(
    (
      clipId: string,
      prop: AnimatableProperty,
      keyframeId: string,
      time: number,
      value: number
    ) => {
      // Pointer drags can emit dozens of updates per second. A functional update
      // prevents stale render closures from restoring an older clip snapshot.
      updateClipById(clipId, (clip) => moveKeyframe(clip, prop, keyframeId, time, value));
    },
    [updateClipById]
  );

  const handleSetTimelineKeyframeAtTime = (
    clipId: string,
    prop: AnimatableProperty,
    localTime: number,
    value: number
  ) => {
    updateClipById(clipId, (clip) => {
      let next = clip;
      if (prop === 'volume' && (clip.keyframes.volume?.length ?? 0) === 0) {
        // Seed neutral start/end handles so a first pen point creates an editable
        // automation curve instead of changing the whole clip to one constant value.
        next = upsertKeyframe(next, 'volume', 0, clip.volume);
        next = upsertKeyframe(next, 'volume', clip.duration, clip.volume);
      }
      const safeValue = prop === 'volume' ? clamp(value, 0, 200) : value;
      return upsertKeyframe(next, prop, clamp(localTime, 0, clip.duration), safeValue);
    }, true);
  };

  const handlePasteTimelineKeyframes = useCallback((
    clipId: string,
    keyframes: { prop: AnimatableProperty; time: number; value: number; easing: EasingType }[],
    localStart: number
  ) => {
    if (keyframes.length === 0) return;
    updateClipById(clipId, (clip) => {
      let next = clip;
      const sourceStart = Math.min(...keyframes.map((item) => item.time));
      for (const item of keyframes) {
        const targetTime = clamp(localStart + item.time - sourceStart, 0, clip.duration);
        next = upsertKeyframe(next, item.prop, targetTime, item.value);
        const pasted = next.keyframes[item.prop]?.find((entry) => Math.abs(entry.time - targetTime) < 0.0005);
        if (pasted) next = updateKeyframeEasing(next, item.prop, pasted.id, item.easing);
      }
      return next;
    }, true);
  }, [updateClipById]);

  const handleToggleStopwatch = (clipId: string, prop: AnimatableProperty) => {
    updateClipById(
      clipId,
      (clip) => {
        const localTime = clamp(playheadRef.current - clip.start, 0, clip.duration);
        return togglePropertyKeyframing(clip, prop, localTime);
      },
      true
    );
  };

  const handleToggleKeyframeAtPlayhead = (
    clipId: string,
    prop: AnimatableProperty
  ) => {
    updateClipById(
      clipId,
      (clip) => {
        const localTime = clamp(playheadRef.current - clip.start, 0, clip.duration);
        const existing = clip.keyframes[prop] ?? [];
        const near = existing.find((k) => Math.abs(k.time - localTime) <= 0.0005);
        if (near) {
          return removeKeyframeAtTime(clip, prop, near.id);
        }
        const currentVal = evaluateAnimatableValue(clip, prop, playheadRef.current);
        return upsertKeyframe(clip, prop, localTime, Number(currentVal.toFixed(1)));
      },
      true
    );
  };

  const handleUpdateEffectParam = useCallback((clipId: string, effectId: string, paramKey: string, value: number) => {
    if (!Number.isFinite(value)) return;
    const target = clipsRef.current.find((clip) => clip.id === clipId);
    if (!target || target.locked || tracksRef.current.find((track) => track.id === target.trackId)?.locked) return;
    const editTime = clamp(playheadRef.current - target.start, 0, target.duration);
    const targetEffect = target.effects.find((effect) => effect.id === effectId);
    if (!targetEffect || updateEffectParamValue(targetEffect, paramKey, editTime, value) === targetEffect) return;
    const historyKey = [clipId, effectId, paramKey].join(':');
    const pendingTimer = effectParamHistoryTimersRef.current.get(historyKey);
    const recordHistory = !pendingTimer;
    if (pendingTimer) clearTimeout(pendingTimer);
    let timer: ReturnType<typeof setTimeout>;
    timer = setTimeout(() => {
      if (effectParamHistoryTimersRef.current.get(historyKey) === timer) {
        effectParamHistoryTimersRef.current.delete(historyKey);
      }
    }, 700);
    effectParamHistoryTimersRef.current.set(historyKey, timer);

    updateClipById(clipId, (clip) => {
      const localTime = clamp(playheadRef.current - clip.start, 0, clip.duration);
      let changed = false;
      const effects = clip.effects.map((effect) => {
        if (effect.id !== effectId) return effect;
        const next = updateEffectParamValue(effect, paramKey, localTime, value);
        changed = next !== effect;
        return next;
      });
      return changed ? { ...clip, effects } : clip;
    }, recordHistory);
  }, [updateClipById]);

  const handleToggleEffectParamKeyframing = (clipId: string, effectId: string, paramKey: string) => {
    updateClipById(clipId, (clip) => {
      const localTime = clamp(playheadRef.current - clip.start, 0, clip.duration);
      return { ...clip, effects: clip.effects.map((effect) => effect.id === effectId ? toggleEffectParamKeyframing(effect, paramKey, localTime) : effect) };
    }, true);
  };

  const handleToggleEffectParamKeyframeAtPlayhead = (clipId: string, effectId: string, paramKey: string) => {
    updateClipById(clipId, (clip) => {
      const localTime = clamp(playheadRef.current - clip.start, 0, clip.duration);
      return { ...clip, effects: clip.effects.map((effect) => effect.id === effectId ? toggleEffectParamKeyframe(effect, paramKey, localTime) : effect) };
    }, true);
  };

  const handleMoveEffect = (clipId: string, effectId: string, direction: 'up' | 'down') => {
    updateClipById(clipId, (clip) => {
      const from = clip.effects.findIndex((effect) => effect.id === effectId);
      const to = from + (direction === 'up' ? -1 : 1);
      if (from < 0 || to < 0 || to >= clip.effects.length) return clip;
      const effects = [...clip.effects];
      [effects[from], effects[to]] = [effects[to], effects[from]];
      return { ...clip, effects };
    }, true);
  };

  const handleResetEffect = (clipId: string, effectId: string) => {
    updateClipById(clipId, (clip) => ({
      ...clip,
      effects: clip.effects.map((effect) => {
        if (effect.id !== effectId) return effect;
        const definition = EFFECT_LIBRARY.find((entry) => entry.type === effect.type);
        return definition
          ? { ...effect, params: { ...definition.defaultParams }, keyframes: undefined, enabled: true }
          : effect;
      }),
    }), true);
  };

  const handleResetEffectParam = (clipId: string, effectId: string, paramKey: string) => {
    updateClipById(clipId, (clip) => ({
      ...clip,
      effects: clip.effects.map((effect) => {
        if (effect.id !== effectId) return effect;
        const definition = EFFECT_LIBRARY.find((entry) => entry.type === effect.type);
        if (!definition || !(paramKey in definition.defaultParams)) return effect;
        const keyframes = { ...(effect.keyframes ?? {}) };
        delete keyframes[paramKey];
        return {
          ...effect,
          params: { ...effect.params, [paramKey]: definition.defaultParams[paramKey] },
          keyframes: Object.keys(keyframes).length ? keyframes : undefined,
        };
      }),
    }), true);
  };

  const handleApplyEffectStack = (
    clipId: string,
    incomingEffects: EffectItem[],
    mode: 'replace' | 'merge'
  ) => {
    updateClipById(clipId, (clip) => {
      if (mode === 'replace') return { ...clip, effects: incomingEffects.map((effect) => ({ ...effect })) };
      const merged = [...clip.effects];
      incomingEffects.forEach((effect) => {
        const existingIndex = merged.findIndex((current) => current.type === effect.type);
        if (existingIndex >= 0) merged[existingIndex] = effect;
        else merged.push(effect);
      });
      return { ...clip, effects: merged };
    }, true);
  };

  const handleResetTransform = (clipId: string) => {
    updateClipById(
      clipId,
      (clip) => ({
        ...clip,
        transform: {
          x: 0,
          y: 0,
          z: 0,
          scale: 100,
          rotation: 0,
          rotationX: 0,
          rotationY: 0,
          opacity: 100,
        },
        keyframes: {},
      }),
      true
    );
  };

  const handleAddEffect = (clipId: string, type: EffectType) => {
    const fx = createEffectInstance(type);
    updateClipById(
      clipId,
      (clip) => {
        const effects = dedupeEffectStack(clip.effects ?? []);
        return effects.some((existing) => existing.type === type)
          ? { ...clip, effects }
          : { ...clip, effects: [...effects, fx] };
      },
      true
    );
  };

  const handleAddEffectToClips = (clipIds: string[], type: EffectType) => {
    const ids = new Set(clipIds);
    const template = createEffectInstance(type);
    const currentClips = clipsRef.current;
    const currentTracks = tracksRef.current;
    const next = currentClips.map((clip) => {
      const targetTrack = currentTracks.find((track) => track.id === clip.trackId);
      if (!ids.has(clip.id) || clip.locked || targetTrack?.locked || ['audio', 'camera', 'light'].includes(clip.kind)) return clip;
      const effects = dedupeEffectStack(clip.effects ?? []);
      if (effects.some((effect) => effect.type === type)) return { ...clip, effects };
      const fx = { ...template, id: `fx_${Date.now()}_${clip.id}`, params: { ...template.params } };
      return { ...clip, effects: [...effects, fx] };
    });
    commitHistory(currentTracks, next);
    setSelectedClipId(clipIds[0] ?? null);
  };

  // Apply Motion Bro / Mr Horse / AEJuice Preset
  const handleApplyMotionPreset = (presetId: string) => {
    if (presetId === 'cyber_neon_title') {
      const asset: ProjectAsset = {
        id: 'asset_cyber_title_' + Date.now(),
        name: 'Cyber Neon Title',
        kind: 'text',
        duration: 4,
        defaultText: {
          text: 'KINETIX',
          fontSize: 92,
          color: '#67E8F9',
          fontWeight: 800,
          letterSpacing: 12,
          align: 'center',
        },
      };
      const clip = buildClipFromAsset(asset);
      if (clip) {
        const animated = applyMotionPresetToClip(clip, presetId);
        setAssets((current) => [asset, ...current]);
        commitHistory(tracks, [...clips, animated]);
        setSelectedClipId(animated.id);
        setSelectedClipIds([animated.id]);
      }
      return;
    }

    if (presetId === 'camera_3d_push') {
      const camAsset: ProjectAsset = {
        id: `asset_cam_${Date.now()}`,
        name: '3D Dolly Push Camera',
        kind: 'camera',
        duration: 5,
        defaultCamera: {
          fov: 50,
          focalLength: 35,
          lookAtX: 0,
          lookAtY: 0,
          lookAtZ: 0,
          depthOfField: false,
          aperture: 2.8,
        },
      };
      const camClip = buildClipFromAsset(camAsset);
      if (camClip) {
        camClip.keyframes = {
          z: [
            { id: `kf_cz1_${Date.now()}`, time: 0, value: -120, easing: 'ease-out' },
            { id: `kf_cz2_${Date.now()}`, time: 4.5, value: 90, easing: 'linear' },
          ],
        };
        commitHistory(tracks, [...clips, camClip]);
        setSelectedClipId(camClip.id);
      }
      return;
    }

    if (presetId === 'three_point_light') {
      const seed = Date.now();
      const rig = [
        { name: 'Key Light · Warm', x: -320, y: -180, z: 240, color: '#FFE0B2', intensity: 150 },
        { name: 'Fill Light · Cool', x: 320, y: -80, z: 140, color: '#9BCBFF', intensity: 78 },
        { name: 'Rim Light · Cyan', x: 0, y: 280, z: -220, color: '#75E7FF', intensity: 132 },
      ];
      const newAssets: ProjectAsset[] = [];
      const newClips: TimelineClip[] = [];
      rig.forEach((light, index) => {
        const asset: ProjectAsset = {
          id: 'asset_light_rig_' + seed + '_' + index,
          name: light.name,
          kind: 'light',
          duration: 6,
          defaultLight: {
            lightType: 'spot',
            color: light.color,
            intensity: light.intensity,
            coneAngle: 70,
            falloff: 45,
            castShadows: true,
          },
        };
        const clip = buildClipFromAsset(asset);
        if (!clip) return;
        clip.transform = { ...clip.transform, x: light.x, y: light.y, z: light.z };
        newAssets.push(asset);
        newClips.push(clip);
      });
      if (newClips.length) {
        setAssets((current) => [...newAssets, ...current]);
        commitHistory(tracks, [...clips, ...newClips]);
        setSelectedClipId(newClips[0].id);
        setSelectedClipIds(newClips.map((clip) => clip.id));
        setSaveBadgeText('Added complete 3-point lighting rig · Key, Fill and Rim');
        window.setTimeout(() => setSaveBadgeText(null), 2200);
      }
      return;
    }

    if (presetId === 'lower_third_pack') {
      const ltAsset: ProjectAsset = {
        id: `asset_lt_${Date.now()}`,
        name: 'Broadcast Lower-Third',
        kind: 'text',
        duration: 4,
        defaultText: {
          text: 'CREATIVE DIRECTOR · REEL',
          fontSize: 28,
          color: '#F8FAFC',
          fontWeight: 600,
          letterSpacing: 6,
          align: 'left',
          backgroundColor: 'rgba(30, 58, 138, 0.85)',
        },
      };
      const ltClip = buildClipFromAsset(ltAsset);
      if (ltClip) {
        ltClip.transform.x = -260;
        ltClip.transform.y = 210;
        const animated = applyMotionPresetToClip(ltClip, 'smooth_slide_in');
        setAssets((current) => [ltAsset, ...current]);
        commitHistory(tracks, [...clips, animated]);
        setSelectedClipId(animated.id);
        setSelectedClipIds([animated.id]);
      }
      return;
    }

    if (presetId === 'hud_callout_pack') {
      const existing = assets.find((a) => a.id === 'asset_shape_ring');
      const hudAsset: ProjectAsset = existing ?? {
        id: 'asset_hud_ring_' + Date.now(),
        name: 'HUD Telemetry Reticle',
        kind: 'shape',
        duration: 6,
        defaultShape: {
          shapeType: 'ellipse',
          width: 300,
          height: 300,
          fillColor: 'rgba(20, 184, 166, 0.06)',
          strokeColor: '#14B8A6',
          strokeWidth: 4,
          cornerRadius: 0,
          sides: 8,
        },
      };
      const hudClip = buildClipFromAsset(hudAsset);
      if (hudClip) {
        hudClip.is3D = true;
        hudClip.effects = [createEffectInstance('glow')];
        const animated = applyMotionPresetToClip(hudClip, 'elastic_pop_in');
        if (!existing) setAssets((current) => [hudAsset, ...current]);
        commitHistory(tracks, [...clips, animated]);
        setSelectedClipId(animated.id);
        setSelectedClipIds([animated.id]);
      }
      return;
    }

    if (!selectedClipId) return;
    updateClipById(
      selectedClipId,
      (clip) => applyMotionPresetToClip(clip, presetId),
      true
    );
  };

  // Apply Custom Motion Creator Bezier Curve to all keyframes on selected clip
  const handleApplyMotionCreatorCurve = (
    bezier: [number, number, number, number]
  ) => {
    if (!selectedClipId) return;
    updateClipById(
      selectedClipId,
      (clip) => {
        const nextKf = { ...clip.keyframes };
        (Object.keys(nextKf) as AnimatableProperty[]).forEach((prop) => {
          const list = nextKf[prop];
          if (list) {
            nextKf[prop] = list.map((k) => ({
              ...k,
              easing: 'bezier',
              bezier,
            }));
          }
        });
        return { ...clip, keyframes: nextKf };
      },
      true
    );
  };

  // Visual Bezier Graph Editor Handlers
  const handleApplyCurveToProperty = (
    clipId: string,
    prop: AnimatableProperty,
    keyframeIndex: number | 'all',
    bezier: [number, number, number, number]
  ) => {
    updateClipById(
      clipId,
      (clip) => {
        let list = [...(clip.keyframes[prop] ?? [])].sort((a, b) => a.time - b.time);
        const currentValue = evaluateAnimatableValue(clip, prop, playheadRef.current);
        if (list.length < 2) {
          const idBase = `kf_graph_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
          if (list.length === 0) {
            const startValue = prop === 'scale' ? 25 : prop === 'opacity' || prop === 'volume' ? 0 : prop === 'shapeWidth' || prop === 'shapeHeight' ? currentValue * 0.25 : prop === 'rotation' || prop === 'rotationX' || prop === 'rotationY' ? currentValue - 45 : currentValue - 160;
            const endTime = Math.max(0.001, Math.min(1, clip.duration));
            list = [
              { id: `${idBase}_a`, time: 0, value: startValue, easing: 'bezier', bezier },
              { id: `${idBase}_b`, time: endTime, value: currentValue, easing: 'linear' },
            ];
          } else {
            const anchor = list[0];
            const otherTime = anchor.time <= clip.duration / 2 ? clip.duration : 0;
            if (Math.abs(otherTime - anchor.time) < 0.001) return clip;
            list.push({ id: `${idBase}_b`, time: otherTime, value: currentValue, easing: 'linear' });
            list.sort((a, b) => a.time - b.time);
          }
        }
        const nextList = list.map((keyframe, index) =>
          keyframeIndex === 'all' || index === keyframeIndex
            ? { ...keyframe, easing: 'bezier' as const, bezier }
            : keyframe
        );
        return { ...clip, keyframes: { ...clip.keyframes, [prop]: nextList } };
      },
      true
    );
  };

  const handleCreateDefaultCurveKeyframes = (
    clipId: string,
    prop: AnimatableProperty,
    bezier: [number, number, number, number]
  ) => handleApplyCurveToProperty(clipId, prop, 'all', bezier);

  const handlePreviewRecordedSfx = (src: string) => {
    const previous = recordedSfxPreviewRef.current;
    if (previous) {
      previous.pause();
      previous.currentTime = 0;
      previous.removeAttribute('src');
      previous.load();
    }
    const audio = new Audio(src);
    audio.preload = 'auto';
    audio.volume = 0.9;
    recordedSfxPreviewRef.current = audio;
    void audio.play().catch(() => setSaveBadgeText('Recorded SFX preview could not be played'));
  };

  const handleAddRecordedSfxToTimeline = (preset: MotionPresetItem) => {
    const src = preset.audioAssetUrl;
    if (!src) return;
    const start = Number(playheadRef.current.toFixed(3));
    const duplicate = clips.find((clip) =>
      clip.kind === 'audio' && clip.src === src && Math.abs(clip.start - start) < 0.25
    );
    if (duplicate) {
      setSelectedClipId(duplicate.id);
      setSaveBadgeText('SFX already on timeline');
      window.setTimeout(() => setSaveBadgeText(null), 1800);
      return;
    }
    const audio = new Audio();
    audio.preload = 'metadata';
    audio.src = src;
    audio.onloadedmetadata = () => {
      const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 2.5;
      const asset: ProjectAsset = {
        id: 'asset_recorded_sfx_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        name: preset.name,
        kind: 'audio',
        src,
        duration,
        waveform: generateWaveformPeaks(Math.random() * 9, 80),
      };
      const audioTrack = tracks.find((track) => track.kind === 'audio' && !track.locked);
      const clip = buildClipFromAsset(asset, audioTrack?.id, start);
      if (!clip) {
        setSaveBadgeText('Add an unlocked audio track first');
        window.setTimeout(() => setSaveBadgeText(null), 2200);
        return;
      }
      setAssets((previous) => [asset, ...previous]);
      commitHistory(tracks, [...clips, clip]);
      setSelectedClipId(clip.id);
      setSaveBadgeText('Recorded SFX added to timeline');
      window.setTimeout(() => setSaveBadgeText(null), 1800);
    };
    audio.onerror = () => {
      setSaveBadgeText('Recorded SFX file could not be loaded');
      window.setTimeout(() => setSaveBadgeText(null), 2200);
    };
  };

  const handleAddSfxToTimeline = (preset: SynthPreset) => {
    const start = Number(playheadRef.current.toFixed(3));
    const duplicate = clips.find((clip) =>
      clip.kind === 'audio' &&
      clip.synthPreset === preset &&
      Math.abs(clip.start - start) < 0.25
    );
    if (duplicate) {
      setSelectedClipId(duplicate.id);
      setSaveBadgeText('SFX already on timeline');
      window.setTimeout(() => setSaveBadgeText(null), 1800);
      return;
    }

    const asset: ProjectAsset = {
      id: `asset_sfx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: preset.replace('sfx-', '').replace(/-/g, ' ').toUpperCase(),
      kind: 'audio',
      duration: 0.75,
      synthPreset: preset,
      waveform: generateWaveformPeaks(Math.random() * 9, 48),
    };
    const audioTrack = tracks.find((track) => track.kind === 'audio');
    const clip = buildClipFromAsset(asset, audioTrack?.id, start);
    if (!clip) return;
    setAssets((previous) => [asset, ...previous]);
    commitHistory(tracks, [...clips, clip]);
    setSelectedClipId(clip.id);
  };


  const handleAttachTransitionsAtEditPoint = (anchorClipIds: string[], item: MotionPresetItem) => {
    if (item.category !== 'Transition') return;
    let nextClips = [...clips];
    const newAssets: ProjectAsset[] = [];
    const newAudioClips: TimelineClip[] = [];
    const handledIncomingIds = new Set<string>();
    let firstIncomingId: string | null = null;
    let appliedCount = 0;

    for (const anchorId of anchorClipIds) {
      const anchor = nextClips.find((clip) => clip.id === anchorId);
      if (!anchor) continue;
      const track = tracks.find((candidate) => candidate.id === anchor.trackId);
      if (!track || track.kind !== 'video' || track.locked) continue;

      const pair = resolveTransitionPairForClip(nextClips, anchor, composition.fps);
      if (!pair || handledIncomingIds.has(pair.incoming.id)) continue;
      if (tracks.find((candidate) => candidate.id === pair.incoming.trackId)?.locked) continue;

      const baseTransition = createTimelineTransition(item, composition.fps);
      const maxDuration = Math.min(3.5, pair.outgoing.duration * 2, pair.incoming.duration * 2);
      const duration = Math.min(baseTransition.duration, maxDuration);
      if (duration < 2 / Math.max(1, composition.fps) - 0.0001) continue;

      const transition = { ...baseTransition, duration };
      nextClips = nextClips.map((clip) =>
        clip.id === pair.incoming.id ? { ...clip, transitionIn: transition } : clip
      );
      handledIncomingIds.add(pair.incoming.id);
      firstIncomingId ??= pair.incoming.id;
      appliedCount++;

      if (item.sfxPreset) {
        const cutTime = pair.incoming.start;
        const alreadyExists = nextClips.some((clip) =>
          clip.kind === 'audio' &&
          clip.synthPreset === item.sfxPreset &&
          Math.abs(clip.start - cutTime) < 0.25
        );
        if (!alreadyExists) {
          const asset: ProjectAsset = {
            id: `asset_transition_sfx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            name: `${item.name} · SFX`,
            kind: 'audio',
            duration: 0.75,
            synthPreset: item.sfxPreset,
            waveform: generateWaveformPeaks(Math.random() * 9, 48),
          };
          const audioTrack = tracks.find((candidate) => candidate.kind === 'audio');
          const sfxClip = buildClipFromAsset(asset, audioTrack?.id, Math.max(0, cutTime - 0.15));
          if (sfxClip) {
            newAssets.push(asset);
            newAudioClips.push(sfxClip);
          }
        }
      }
    }

    if (appliedCount === 0) {
      setSaveBadgeText('Place two clips edge-to-edge on the same unlocked video track');
      window.setTimeout(() => setSaveBadgeText(null), 2400);
      return;
    }

    if (newAssets.length) setAssets((previous) => [...newAssets, ...previous]);
    commitHistory(tracks, [...nextClips, ...newAudioClips]);
    setSelectedClipId(firstIncomingId);
    setSaveBadgeText(appliedCount === 1 ? 'Transition added at edit point' : `${appliedCount} edit-point transitions added`);
    window.setTimeout(() => setSaveBadgeText(null), 1800);
  };

  const handleSetTransitionAtEditPoint = (
    incomingClipId: string,
    transition: TimelineTransition | null
  ) => {
    const incoming = clips.find((clip) => clip.id === incomingClipId);
    if (!incoming) return;
    const track = tracks.find((candidate) => candidate.id === incoming.trackId);
    if (!track || track.kind !== 'video' || track.locked) return;
    if (transition) {
      const outgoing = findAdjacentOutgoingClip(clips, incoming, composition.fps);
      if (!outgoing) return;
      const minimum = 2 / Math.max(1, composition.fps);
      const maximum = Math.max(minimum, Math.min(3.5, outgoing.duration * 2, incoming.duration * 2));
      const duration = Math.max(minimum, Math.min(maximum, transition.duration));
      const nextTransition = { ...transition, duration };
      commitHistory(tracks, clips.map((clip) =>
        clip.id === incomingClipId ? { ...clip, transitionIn: nextTransition } : clip
      ));
    } else {
      commitHistory(tracks, clips.map((clip) =>
        clip.id === incomingClipId ? { ...clip, transitionIn: undefined } : clip
      ));
    }
    setSelectedClipId(incomingClipId);
  };

  const handleUpdateGraphicAssetColor = (clipId: string, color: string) => {
    const target = clips.find((clip) => clip.id === clipId);
    if (!target?.graphicAssetPresetId || !target.graphicAssetKind || !target.assetId || target.locked) return;
    const normalized = /^#[0-9a-f]{6}$/i.test(color) ? color.toUpperCase() : target.graphicAssetColor ?? '#5B8DEF';
    const vector = renderGraphicSvgDataUrl(target.graphicAssetPresetId, target.graphicAssetKind, normalized);
    if (!vector) return;
    const nextClips = clips.map((clip) => clip.assetId === target.assetId
      ? { ...clip, src: vector, graphicAssetColor: normalized }
      : clip);
    commitHistory(tracks, nextClips);
    setAssets((previous) => previous.map((asset) => asset.id === target.assetId
      ? { ...asset, src: vector, thumbnail: vector, graphicAssetColor: normalized }
      : asset));
  };

  // Apply catalog presets, transitions, live shaders and LUTs.
  const handleApplyCatalogPreset = (
    item: MotionPresetItem,
    targetClipId: string | null = selectedClipId,
    graphicSize = 2048
  ) => {
    const targetClip = clips.find((clip) => clip.id === targetClipId) ?? null;

    if (item.iconPresetId || item.pngAssetPresetId) {
      void graphicSize; // Timeline artwork is SVG; the PNG export resolution does not affect it.
      const kind = item.iconPresetId ? 'icon' : 'png';
      const presetId = item.iconPresetId ?? item.pngAssetPresetId!;
      const initialColor = item.accentColor && /^#[0-9a-f]{6}$/i.test(item.accentColor)
        ? item.accentColor.toUpperCase()
        : '#5B8DEF';
      const imageData = renderGraphicSvgDataUrl(presetId, kind, initialColor);
      if (!imageData) {
        setSaveBadgeText('Editable vector artwork could not be generated');
        window.setTimeout(() => setSaveBadgeText(null), 1800);
        return;
      }
      const familyName = item.category === 'Icon Sets' ? 'Icon' : 'PNG Asset';
      const asset: ProjectAsset = {
        id: `asset_${presetId}_${Date.now().toString(36)}`,
        name: item.name,
        kind: 'image',
        src: imageData,
        duration: Math.max(3, targetClip?.duration ?? 8),
        width: 2048,
        height: 2048,
        thumbnail: imageData,
        graphicAssetPresetId: presetId,
        graphicAssetKind: kind,
        graphicAssetColor: initialColor,
      };
      setAssets((previous) => [asset, ...previous]);
      insertAssetToTimeline(asset, undefined, targetClip?.start ?? playheadRef.current);
      setSaveBadgeText(familyName + ' added · Editable SVG vector');
      window.setTimeout(() => setSaveBadgeText(null), 1800);
      return;
    }

    if (item.texturePresetId) {
      const textureData = renderProceduralTextureDataUrl(item.texturePresetId, 512);
      if (!textureData) {
        setSaveBadgeText('Texture generation failed');
        window.setTimeout(() => setSaveBadgeText(null), 1800);
        return;
      }
      const asset: ProjectAsset = {
        id: `asset_${item.texturePresetId}_${Date.now().toString(36)}`,
        name: item.name,
        kind: 'image',
        src: textureData,
        duration: Math.max(3, targetClip?.duration ?? 8),
        width: 512,
        height: 512,
        thumbnail: textureData,
      };
      setAssets((previous) => [asset, ...previous]);
      insertAssetToTimeline(asset, undefined, targetClip?.start ?? playheadRef.current);
      setSaveBadgeText('Texture added to timeline');
      window.setTimeout(() => setSaveBadgeText(null), 1600);
      return;
    }

    // Library assets are complete editable layers. Multi-layer kits insert every part
    // as its own timeline clip so text, accents, panels and charts can be edited independently.
    const templates = item.assetTemplates?.length
      ? item.assetTemplates
      : item.assetTemplate ? [item.assetTemplate] : [];
    if (templates.length > 0) {
      const startTime = targetClip?.start ?? playheadRef.current;
      const newAssets: ProjectAsset[] = [];
      const newClips: TimelineClip[] = [];
      templates.forEach((template, index) => {
        const asset: ProjectAsset = {
          id: `asset_library_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 7)}`,
          name: templates.length > 1 ? `${item.name} · Layer ${index + 1}` : item.name,
          kind: template.kind,
          duration: template.duration ?? 6,
          defaultText: template.defaultText,
          defaultShape: template.defaultShape,
          defaultSolid: template.defaultSolid,
          defaultParticles: template.defaultParticles,
          defaultVisualizer: template.defaultVisualizer,
          defaultPath: template.defaultPath,
          defaultCaption: template.defaultCaption,
        };
        const newClip = buildClipFromAsset(asset, undefined, startTime);
        if (!newClip) return;
        const offset = template.offset ?? {};
        newClip.transform = {
          ...newClip.transform,
          x: offset.x ?? 0,
          y: offset.y ?? 0,
          scale: offset.scale ?? 100,
          rotation: offset.rotation ?? 0,
          opacity: offset.opacity ?? 100,
        };
        newAssets.push(asset);
        newClips.push(newClip);
      });
      if (newClips.length === 0) return;
      setAssets((previous) => [...newAssets, ...previous]);
      commitHistory(tracks, [...clips, ...newClips]);
      setSelectedClipId(newClips[newClips.length - 1].id);
      setSaveBadgeText(newClips.length > 1 ? `Added ${newClips.length} editable layers` : 'Added from Library');
      window.setTimeout(() => setSaveBadgeText(null), 1800);
      return;
    }

    // Color LUTs are grades only; they must never trigger FX or transitions.
    if (item.category === 'Color LUT' && item.lutName && targetClipId) {
      const lut = DAVINCI_LUTS.find((candidate) => candidate.name === item.lutName);
      if (lut) {
        const grade = buildCatalogColorGrade(item, lut.grade);
        updateClipById(targetClipId, (clip) => ({ ...clip, colorGrade: grade }), true);
      }
      return;
    }

    // Effect cards apply the effect alone. Transition animation/SFX is handled
    // only by the Transition category below.
    if (item.category === 'Effects' || (item.effectType && item.category !== 'Transition')) {
      if (!targetClipId || !item.effectType) return;
      const fx = createEffectInstance(item.effectType);
      if (item.effectParams) fx.params = { ...fx.params, ...item.effectParams };
      fx.name = item.name;
      updateClipById(
        targetClipId,
        (clip) => clip.effects.some((existing) =>
          existing.type === fx.type && existing.name === item.name
        )
          ? clip
          : { ...clip, effects: [...clip.effects, fx] },
        true
      );
      return;
    }

    if (item.category === 'Transition') {
      if (!targetClip) {
        setSaveBadgeText('Select a cut or drag the transition onto a clip join');
        window.setTimeout(() => setSaveBadgeText(null), 1800);
        return;
      }
      handleAttachTransitionsAtEditPoint([targetClip.id], item);
      return;
    }

    if (item.sfxPreset) {
      handleAddSfxToTimeline(item.sfxPreset);
      return;
    }

    if (item.effectType && targetClipId) {
      handleAddEffect(targetClipId, item.effectType);
      return;
    }

    if (item.category === 'Animation' && targetClipId) {
      const baseId = item.basePresetId || (item.motionVariant ? 'smooth_slide_in' : item.id);
      updateClipById(
        targetClipId,
        (clip) => applyCatalogMotionVariant(applyMotionPresetToClip(clip, baseId), item.motionVariant),
        true
      );
      return;
    }

    handleApplyMotionPreset(item.basePresetId || item.id);
  };

  const handleApplyCatalogPresetToClips = (clipIds: string[], item: MotionPresetItem) => {
    const currentClips = clipsRef.current;
    const currentTracks = tracksRef.current;
    const targetIds = Array.from(new Set(clipIds)).filter((id) => currentClips.some((clip) => clip.id === id));
    if (targetIds.length === 0) {
      const canInsertAtPlayhead = Boolean(
        item.assetTemplate || item.assetTemplates?.length ||
        item.iconPresetId || item.pngAssetPresetId || item.texturePresetId ||
        item.category === '3D Rig' ||
        ['lower_third_pack', 'hud_callout_pack', 'cyber_neon_title'].includes(item.id)
      );
      if (canInsertAtPlayhead) handleApplyCatalogPreset(item, null);
      else {
        setSaveBadgeText('Select a timeline layer before applying this preset');
        window.setTimeout(() => setSaveBadgeText(null), 1800);
      }
      return;
    }

    // Complete multi-layer packs are intentionally inserted once rather than duplicated per selected target.
    if (item.assetTemplate || item.assetTemplates?.length) {
      handleApplyCatalogPreset(item, targetIds[0]);
      return;
    }

    if (item.category === 'Effects' || (item.effectType && item.category !== 'Transition')) {
      if (!item.effectType) return;
      const next = currentClips.map((clip) => {
        if (!targetIds.includes(clip.id) || clip.locked || currentTracks.find((track) => track.id === clip.trackId)?.locked) return clip;
        const effect = createEffectInstance(item.effectType!);
        effect.name = item.name;
        effect.params = { ...effect.params, ...(item.effectParams ?? {}) };
        const existingIndex = clip.effects.findIndex((current) => current.type === item.effectType);
        const effects = existingIndex >= 0
          ? clip.effects.map((current, index) => index === existingIndex ? { ...effect, id: current.id } : current)
          : [...clip.effects, effect];
        return { ...clip, effects };
      });
      commitHistory(currentTracks, next);
      setSelectedClipId(targetIds[0]);
      return;
    }

    if (item.category === 'Color LUT' && item.lutName) {
      const lut = DAVINCI_LUTS.find((candidate) => candidate.name === item.lutName);
      if (!lut) return;
      const grade = buildCatalogColorGrade(item, lut.grade);
      commitHistory(currentTracks, currentClips.map((clip) => targetIds.includes(clip.id) && !clip.locked && !currentTracks.find((track) => track.id === clip.trackId)?.locked ? { ...clip, colorGrade: grade } : clip));
      setSelectedClipId(targetIds[0]);
      return;
    }

    if (item.category === 'Transition') {
      handleAttachTransitionsAtEditPoint(targetIds, item);
      return;
    }

    if (item.category === 'Animation') {
      const baseId = item.basePresetId || (item.motionVariant ? 'smooth_slide_in' : item.id);
      commitHistory(currentTracks, currentClips.map((clip) => targetIds.includes(clip.id) && !clip.locked && !currentTracks.find((track) => track.id === clip.trackId)?.locked
        ? applyCatalogMotionVariant(applyMotionPresetToClip(clip, baseId), item.motionVariant)
        : clip));
      setSelectedClipId(targetIds[0]);
      return;
    }

    // Preserve existing single-target handling for remaining catalog item types.
    handleApplyCatalogPreset(item, targetIds[0]);
  };

  // Project Save & Load: portable project files plus durable IndexedDB autosave.
  const handleSaveProject = async () => {
    try {
      const payload = await createPortableProjectPayload({ composition, tracks, clips, assets, markers, workArea, compositionStack, sharedSceneDocument }, portableMediaCacheRef.current, true);
      const projectId = currentProjectId ?? `project_${typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Date.now().toString(36)}`;
      const projectName = currentProjectName || composition.name;
      await saveProjectRecoveryPoint(payload, { projectId, projectName, reason: 'manual-save' });
      await saveProjectToIndexedDb(payload);
      await saveNamedProject(payload, { id: projectId, name: projectName, folder: currentProjectFolder });
      setCurrentProjectId(projectId);
      setCurrentProjectName(projectName);
      try { window.localStorage.setItem('kinetix_current_project_id_v1', projectId); } catch { /* project index remains saved in IndexedDB */ }
      try {
        window.localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(createCompactAutosave(payload)));
      } catch {
        // IndexedDB stores the full media-backed project.
      }
      setSaveBadgeText('Saved');
    } catch (error) {
      console.error('Project save failed:', error);
      setSaveBadgeText('Save Failed');
    }
    window.setTimeout(() => setSaveBadgeText(null), 2500);
  };

  const handleSaveProjectAs = async (name: string, folder: string) => {
    const payload = await createPortableProjectPayload({ composition, tracks, clips, assets, markers, workArea, compositionStack, sharedSceneDocument }, portableMediaCacheRef.current, true);
    const projectId = `project_${typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Date.now().toString(36)}`;
    await saveNamedProject(payload, { id: projectId, name, folder });
    await saveProjectToIndexedDb(payload);
    setCurrentProjectId(projectId);
    setCurrentProjectName(name);
    setCurrentProjectFolder(folder);
    try { window.localStorage.setItem('kinetix_current_project_id_v1', projectId); } catch { /* optional */ }
    setSaveBadgeText('Project Saved');
  };

  const handleOpenLibraryProject = async (id: string, libraryName: string, libraryFolder: string) => {
    // Preserve an unsaved, untitled session before replacing the global autosave
    // with the project being opened. Named sessions keep their existing library ID.
    if (currentProjectId || clips.length > 0 || assets.length > 0) {
      try {
        const outgoing = await createPortableProjectPayload(
          { composition, tracks, clips, assets, markers, workArea, compositionStack, sharedSceneDocument },
          portableMediaCacheRef.current,
          true
        );
        const outgoingProjectId = currentProjectId ?? `recovered_session_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
        const outgoingProjectName = currentProjectName || composition.name || 'Untitled Project';
        const outgoingProjectFolder = currentProjectId ? currentProjectFolder : 'Recovered Sessions';
        await saveProjectRecoveryPoint(outgoing, {
          projectId: outgoingProjectId,
          projectName: outgoingProjectName,
          reason: 'before-open',
        });
        await saveNamedProject(outgoing, {
          id: outgoingProjectId,
          name: outgoingProjectName,
          folder: outgoingProjectFolder,
        });
      } catch (recoveryError) {
        console.warn('The current project could not be checkpointed before opening another project:', recoveryError);
      }
    }
    const saved = await loadNamedProject(id);
    if (!saved) throw new Error('This saved project is missing from the local project library.');
    const restored = restoreProjectMedia(saved);
    setComposition(restored.composition);
    setSharedSceneDocument(restored.sharedSceneDocument ?? '');
        setSharedSceneSelectedObjectId(null);
    setAssets(restored.assets ?? INITIAL_ASSETS);
    setTracks(restored.tracks);
    setClips(restored.clips);
    setPast([]);
    setFuture([]);
    if (Array.isArray(restored.markers)) setMarkers(restored.markers);
    setWorkArea(restored.workArea ?? { enabled: false, inTime: 0, outTime: restored.composition.duration });
    setSelectedClipId(restored.clips[0]?.id ?? null);
    setPlayheadTime(0);
    setCurrentProjectId(id);
    try { window.localStorage.setItem('kinetix_current_project_id_v1', id); } catch { /* optional */ }
    setCurrentProjectName(libraryName || restored.composition.name);
    setCurrentProjectFolder(libraryFolder || 'My Projects');
    await saveProjectToIndexedDb(restored);
    setSaveBadgeText('Project Opened');
  };


  const handleRecoverProject = async (
    projectId: string,
    projectName: string,
    projectFolder: string,
    payload: SavedProjectPayload
  ) => {
    const currentVersion = await loadNamedProject(projectId);
    if (currentVersion) {
      await saveProjectRecoveryPoint(currentVersion, {
        projectId,
        projectName,
        reason: 'before-restore',
      });
    }
    const restored = restoreProjectMedia(payload);
    setComposition(restored.composition);
    setCompositionStack(restored.compositionStack ?? []);
    setSharedSceneDocument(restored.sharedSceneDocument ?? '');
    setSharedSceneSelectedObjectId(null);
    setAssets(restored.assets ?? INITIAL_ASSETS);
    setTracks(restored.tracks);
    setClips(restored.clips);
    setPast([]);
    setFuture([]);
    setMarkers(restored.markers ?? []);
    setWorkArea(restored.workArea ?? { enabled: false, inTime: 0, outTime: restored.composition.duration });
    setSelectedClipId(restored.clips[0]?.id ?? null);
    setSelectedClipIds([]);
    setPlayheadTime(0);
    setIsPlaying(false);
    setCurrentProjectId(projectId);
    setCurrentProjectName(projectName || restored.composition.name);
    setCurrentProjectFolder(projectFolder || 'My Projects');
    setHasRestorableProject(true);
    try { window.localStorage.setItem('kinetix_current_project_id_v1', projectId); } catch { /* IndexedDB remains authoritative */ }
    await saveNamedProject(restored, { id: projectId, name: projectName, folder: projectFolder });
    await saveProjectToIndexedDb(restored);
    try { window.localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(createCompactAutosave(restored))); } catch { /* IndexedDB stores the complete recovery */ }
    setSaveBadgeText('Recovery Point Restored');
  };

  const handleNewEmptyProject = () => {
    const name = 'Untitled Project';
    setIsPlaying(false);
    setComposition({ ...INITIAL_COMPOSITION, name });
    setCompositionStack([]);
    setSharedSceneDocument('');
    setSharedSceneSelectedObjectId(null);
    setAssets([]);
    setTracks(INITIAL_TRACKS);
    setClips([]);
    setPast([]);
    setFuture([]);
    setMarkers([]);
    setWorkArea({ enabled: false, inTime: 0, outTime: INITIAL_COMPOSITION.duration });
    setSelectedClipId(null);
    setPlayheadTime(0);
    setCurrentProjectId(null);
    setCurrentProjectName(name);
    setCurrentProjectFolder('My Projects');
    try { window.localStorage.removeItem('kinetix_current_project_id_v1'); } catch { /* optional */ }
  };

  const handleSaveProjectFileForRender = async (mode: 'automatic' | 'manual') => {
    const desktop = window.kinetixDesktop;
    if (!desktop?.saveProjectFile) {
      throw new Error('Portable project file saving is available in the Kinetix desktop app.');
    }
    const payload = await createPortableProjectPayload(
      { composition, tracks, clips, assets, markers, workArea, compositionStack, sharedSceneDocument },
      portableMediaCacheRef.current,
      true
    );
    const saved = await desktop.saveProjectFile({
      projectName: composition.name,
      projectJson: JSON.stringify(payload),
    });
    if (mode === 'manual') setSaveBadgeText('Project File Saved');
    return saved;
  };

  const handleExportProjectFile = async () => {
    try {
      const payload = await createPortableProjectPayload({ composition, tracks, clips, assets, markers, workArea, compositionStack, sharedSceneDocument }, portableMediaCacheRef.current);
      const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${composition.name.replace(/[^a-zA-Z0-9_-]/g, '_')}.kinetix.json`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setSaveBadgeText('Project Exported');
    } catch (error) {
      console.error('Project export failed:', error);
      setSaveBadgeText('Export Failed');
    }
    window.setTimeout(() => setSaveBadgeText(null), 2500);
  };

  const handleCreateProjectBackup = async (): Promise<Blob> => {
    const payload = await createPortableProjectPayload(
      { composition, tracks, clips, assets, markers, workArea, compositionStack },
      portableMediaCacheRef.current
    );
    return new Blob([JSON.stringify(payload)], { type: 'application/json' });
  };

  const handleLoadProjectFile = (file: File) => {
    void file.text().then(async (raw) => {
      try {
        const parsed = JSON.parse(raw) as SavedProjectPayload;
        if (!parsed.composition || !Array.isArray(parsed.tracks) || !Array.isArray(parsed.clips)) {
          throw new Error('This is not a valid Kinetix Studio project file.');
        }
        const restored = restoreProjectMedia(parsed);
        setCurrentProjectId(null);
        setCurrentProjectName(restored.composition.name);
        setCurrentProjectFolder('My Projects');
        try { window.localStorage.removeItem('kinetix_current_project_id_v1'); } catch { /* optional */ }
        setComposition(restored.composition);
        setCompositionStack(restored.compositionStack ?? []);
        setSharedSceneDocument(restored.sharedSceneDocument ?? '');
        setSharedSceneSelectedObjectId(null);
        setAssets(restored.assets ?? INITIAL_ASSETS);
        commitHistory(restored.tracks, restored.clips);
        if (Array.isArray(restored.markers)) setMarkers(restored.markers);
        if (restored.workArea) setWorkArea(restored.workArea);
        setSelectedClipId(restored.clips[0]?.id ?? null);
        try {
          await saveProjectToIndexedDb(restored);
          window.localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(createCompactAutosave(restored)));
        } catch (error) {
          console.warn('Loaded project could not be stored for the next session:', error);
        }
        setSaveBadgeText('Loaded');
      } catch (error) {
        console.error('Project load failed:', error);
        setSaveBadgeText('Load Failed');
      }
      setTimeout(() => setSaveBadgeText(null), 2500);
    });
  };

  const handleApplySpeechCuts = useCallback((clipId: string, speechRanges: SpeechInterval[]) => {
    const target = clips.find((clip) => clip.id === clipId);
    if (!target || (target.kind !== 'video' && target.kind !== 'audio')) {
      throw new Error('Select an audio or video timeline clip before applying speech cuts.');
    }
    const targetTrack = tracks.find((track) => track.id === target.trackId);
    if (targetTrack?.locked) throw new Error('Unlock the selected timeline track before applying speech cuts.');
    const result = createSpeechCutPieces(target, speechRanges, composition.fps);
    if (result.clips.length === 0 || result.keptDuration < 1 / Math.max(1, composition.fps)) {
      throw new Error('No usable speech segments were found. Lower the silence threshold or choose another recording.');
    }
    const removed = result.removedDuration;
    const originalEnd = target.start + target.duration;
    const nextClips = clips.flatMap((clip) => {
      if (clip.id === target.id) return result.clips;
      if (clip.trackId === target.trackId && clip.start >= originalEnd - 0.001 && removed > 0.001) {
        return [{ ...clip, start: Math.max(target.start, Number((clip.start - removed).toFixed(3))) }];
      }
      return [clip];
    });
    commitHistory(tracks, nextClips);
    setSelectedClipId(result.clips[0].id);
    setSelectedClipIds(result.clips.map((clip) => clip.id));
    setSaveBadgeText(`Speech edit applied · ${result.clips.length} kept segments · ${removed.toFixed(2)}s removed`);
    window.setTimeout(() => setSaveBadgeText(null), 3200);
  }, [clips, tracks, composition.fps, commitHistory]);

  const handleApplyPaperEdit = useCallback((clipId: string, cues: Array<{ id: string; start: number; end: number; text: string }>) => {
    const target = clips.find((clip) => clip.id === clipId);
    if (!target || (target.kind !== 'video' && target.kind !== 'audio')) throw new Error('Select a valid audio or video source clip.');
    const targetTrack = tracks.find((track) => track.id === target.trackId);
    if (targetTrack?.locked) throw new Error('Unlock the selected timeline track before building a Paper Edit.');
    const result = createTranscriptPaperEdit(target, cues, composition.fps);
    if (result.clips.length === 0 || result.keptDuration < 1 / Math.max(1, composition.fps)) {
      throw new Error('No usable transcript segments overlap this source clip.');
    }
    const selectedCueIds = new Set(cues.map((cue) => cue.id));
    const originalEnd = target.start + target.duration;
    const removed = result.removedDuration;
    const nextClips = clips.flatMap((clip) => {
      if (clip.id === target.id) return result.clips;
      if (clip.trackId === target.trackId && clip.start >= originalEnd - 0.001 && removed > 0.001) {
        return [{ ...clip, start: Math.max(target.start, Number((clip.start - removed).toFixed(3))) }];
      }
      if (clip.kind === 'caption' && clip.captionProps) {
        const ownsSelection = clip.captionProps.cues.some((cue) => selectedCueIds.has(cue.id));
        const keptCues = clip.captionProps.cues.flatMap((cue) => {
          if (selectedCueIds.has(cue.id)) return [];
          if (ownsSelection && cue.end > target.start && cue.start < originalEnd) return [];
          if (cue.start >= originalEnd && removed > 0.001) {
            return [{ ...cue, start: Number((cue.start - removed).toFixed(3)), end: Number((cue.end - removed).toFixed(3)) }];
          }
          return [cue];
        });
        const nextCues = (ownsSelection ? [...keptCues, ...result.mappedCues] : keptCues).sort((a, b) => a.start - b.start);
        return [{ ...clip, captionProps: { ...clip.captionProps, cues: nextCues } }];
      }
      return [clip];
    });
    commitHistory(tracks, nextClips);
    setSelectedClipId(result.clips[0].id);
    setSelectedClipIds(result.clips.map((clip) => clip.id));
    setSaveBadgeText('Paper Edit built · ' + result.clips.length + ' segments · ' + removed.toFixed(2) + 's removed');
    window.setTimeout(() => setSaveBadgeText(null), 3200);
  }, [clips, tracks, composition.fps, commitHistory]);

  // Local API-free AI Director: the model only creates a validated edit plan; Kinetix executes the edits on the real timeline.
  const handleRunAiPrompt = async (prompt: string) => {
    const selected = clips.find((c) => c.id === selectedClipId) ?? null;
    const context = {
      playheadTime,
      selectedClipId: selected?.id ?? null,
      selectedClipName: selected?.name ?? null,
      selectedClipKind: selected?.kind ?? null,
      clipCount: clips.length,
      duration: composition.duration,
      layers: [
        ...(selected ? [selected] : []),
        ...clips.filter((clip) => clip.id !== selected?.id),
      ].slice(0, 80).map((clip) => ({
        id: clip.id,
        name: clip.name,
        kind: clip.kind,
        start: clip.start,
        duration: clip.duration,
        track: tracks.find((track) => track.id === clip.trackId)?.name ?? clip.trackId,
      })),
    };
    const data = await generateLocalEditPlan(prompt, context);
    const actions: AiAction[] = Array.isArray(data.actions) ? data.actions : [];
    if (actions.length === 0) {
      throw new Error(data.summary || 'AI returned no timeline actions. Try describing one specific edit, effect, mask, transition or grade.');
    }
    let nextClips = [...clips];
    let latestSelected = selectedClipId;
    const resolveAiTargetClip = (action: AiAction, allowSelected = true): TimelineClip | null => {
      if (action.targetClipId) {
        return nextClips.find((clip) => clip.id === action.targetClipId) ?? null;
      }
      if (action.targetLayerName?.trim()) {
        const targetName = action.targetLayerName.trim().toLocaleLowerCase();
        const exactMatches = nextClips.filter((clip) => clip.name.trim().toLocaleLowerCase() === targetName);
        if (exactMatches.length === 1) return exactMatches[0];
        if (exactMatches.length > 1) return null;
        const partialMatches = nextClips.filter((clip) => clip.name.toLocaleLowerCase().includes(targetName));
        return partialMatches.length === 1 ? partialMatches[0] : null;
      }
      return allowSelected && latestSelected
        ? nextClips.find((clip) => clip.id === latestSelected) ?? null
        : null;
    };
    const keyframeProperties = new Set<AnimatableProperty>([
      'x', 'y', 'z', 'scale', 'rotation', 'rotationX', 'rotationY', 'opacity',
      'anchorX', 'anchorY', 'shapeWidth', 'shapeHeight',
      'maskX', 'maskY', 'maskWidth', 'maskHeight', 'maskFeather', 'maskOpacity',
    ]);

    for (const act of actions) {
      if (act.actionType === 'rename_layer') {
        const target = resolveAiTargetClip(act);
        const nextName = act.newName?.trim().slice(0, 120);
        if (target && nextName) {
          nextClips = nextClips.map((clip) => clip.id === target.id ? { ...clip, name: nextName } : clip);
        }
      } else if (act.actionType === 'delete_layer') {
        const target = resolveAiTargetClip(act, false);
        if (target) {
          nextClips = nextClips.filter((clip) => clip.id !== target.id);
          if (latestSelected === target.id) latestSelected = nextClips[nextClips.length - 1]?.id ?? null;
        }
      } else if (act.actionType === 'move_layer') {
        const target = resolveAiTargetClip(act);
        if (target && Number.isFinite(act.startTime)) {
          const newStart = Math.max(0, Math.min(24 * 60 * 60, act.startTime!));
          nextClips = nextClips.map((clip) => clip.id === target.id ? { ...clip, start: newStart } : clip);
        }
      } else if (act.actionType === 'split_clip') {
        const target = resolveAiTargetClip(act);
        if (target && Number.isFinite(act.time)) {
          const splitTime = act.time!;
          if (splitTime > target.start + 0.001 && splitTime < target.start + target.duration - 0.001) {
            const result = splitClipsAtTime(nextClips, [target.id], splitTime);
            if (result.splitCount > 0) {
              nextClips = result.clips;
              latestSelected = result.rightClipIds[0] ?? target.id;
            }
          }
        }
      } else if (act.actionType === 'trim_clip') {
        const target = resolveAiTargetClip(act);
        if (target) {
          const originalStart = target.start;
          const originalEnd = target.start + target.duration;
          const minDuration = 1 / Math.max(1, composition.fps);
          const nextStart = Number.isFinite(act.trimStart)
            ? clamp(act.trimStart!, originalStart, originalEnd - minDuration)
            : originalStart;
          const nextEnd = Number.isFinite(act.trimEnd)
            ? clamp(act.trimEnd!, nextStart + minDuration, originalEnd)
            : originalEnd;
          if (nextEnd > nextStart) {
            const sourceOffset = Math.max(0, nextStart - originalStart) * Math.max(0.01, Math.abs(target.speed ?? 1));
            nextClips = nextClips.map((clip) => clip.id === target.id
              ? {
                  ...clip,
                  start: nextStart,
                  duration: nextEnd - nextStart,
                  sourceIn: clip.kind === 'video' || clip.kind === 'audio'
                    ? (clip.sourceIn ?? 0) + sourceOffset
                    : clip.sourceIn,
                }
              : clip);
          }
        }
      } else if (act.actionType === 'remove_range') {
        const target = resolveAiTargetClip(act);
        if (target && Number.isFinite(act.time) && Number.isFinite(act.endTime)) {
          const frame = 1 / Math.max(1, composition.fps);
          const rangeStart = clamp(act.time!, target.start, target.start + target.duration);
          const rangeEnd = clamp(act.endTime!, rangeStart, target.start + target.duration);
          if (rangeStart > target.start + frame * 0.5 && rangeEnd < target.start + target.duration - frame * 0.5 && rangeEnd - rangeStart >= frame) {
            const firstSplit = splitClipsAtTime(nextClips, [target.id], rangeStart);
            const middleId = firstSplit.rightClipIds[0];
            if (firstSplit.splitCount > 0 && middleId) {
              const secondSplit = splitClipsAtTime(firstSplit.clips, [middleId], rangeEnd);
              if (secondSplit.splitCount > 0) {
                nextClips = secondSplit.clips.filter((clip) => clip.id !== middleId);
                latestSelected = secondSplit.rightClipIds[0] ?? target.id;
              }
            }
          }
        }
      } else if (act.actionType === 'set_speed') {
        const target = resolveAiTargetClip(act);
        if (target && Number.isFinite(act.speed)) {
          const nextSpeed = clamp(act.speed!, 0.1, 16);
          nextClips = nextClips.map((clip) => clip.id === target.id ? { ...clip, speed: nextSpeed } : clip);
        }
      } else if (act.actionType === 'set_clip_volume') {
        const target = resolveAiTargetClip(act);
        if (target && Number.isFinite(act.volume)) {
          const nextVolume = clamp(act.volume!, 0, 200);
          nextClips = nextClips.map((clip) => clip.id === target.id ? { ...clip, volume: nextVolume } : clip);
        }
      } else if (act.actionType === 'set_keyframe') {
        const target = resolveAiTargetClip(act);
        const property = act.property;
        if (target && property && keyframeProperties.has(property) && Number.isFinite(act.value)) {
          const globalTime = Number.isFinite(act.time) ? act.time! : playheadTime;
          const localTime = clamp(globalTime - target.start, 0, target.duration);
          nextClips = nextClips.map((clip) => clip.id === target.id
            ? upsertKeyframe(clip, property, localTime, act.value!)
            : clip);
        }
      } else if (act.actionType === 'add_layer' || act.actionType === 'add_camera' || act.actionType === 'add_light') {
        const kind: MediaKind =
          act.actionType === 'add_camera'
            ? 'camera'
            : act.actionType === 'add_light'
            ? 'light'
            : act.layerKind || 'text';
        const tempAsset: ProjectAsset = {
          id: `asset_ai_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          name: act.name || `AI ${kind}`,
          kind,
          duration: act.duration || 4.5,
          defaultText:
            kind === 'text'
              ? {
                  text: act.textContent || act.name || 'AI MOTION TITLE',
                  fontSize: 60,
                  color: act.color || '#F4F6FB',
                  fontWeight: 700,
                  letterSpacing: 10,
                  align: 'center',
                }
              : undefined,
          defaultShape:
            kind === 'shape'
              ? {
                  shapeType: 'ring',
                  width: 260,
                  height: 260,
                  fillColor: 'transparent',
                  strokeColor: act.color || '#3B82F6',
                  strokeWidth: 4,
                  cornerRadius: 8,
                }
              : undefined,
          defaultSolid:
            kind === 'solid'
              ? { color: act.color || '#141B2D', width: 1280, height: 720 }
              : undefined,
          defaultCamera:
            kind === 'camera'
              ? {
                  fov: act.fov ?? 54,
                  focalLength: 35,
                  lookAtX: 0,
                  lookAtY: 0,
                  lookAtZ: 0,
                  depthOfField: false,
                  aperture: 2.8,
                }
              : undefined,
          defaultLight:
            kind === 'light'
              ? {
                  lightType: act.lightType || 'spot',
                  color: act.color || '#93C5FD',
                  intensity: act.intensity ?? 120,
                  coneAngle: 70,
                  falloff: 45,
                  castShadows: true,
                }
              : undefined,
          defaultParticles:
            kind === 'particles'
              ? {
                  style: 'sparks',
                  count: 85,
                  speed: 2.2,
                  size: 6,
                  color: act.color || '#F59E0B',
                }
              : undefined,
          defaultVisualizer:
            kind === 'visualizer'
              ? {
                  style: 'bars',
                  color: act.color || '#3B82F6',
                  accentColor: '#14B8A6',
                  sensitivity: 1.25,
                }
              : undefined,
          defaultCaption:
            kind === 'caption'
              ? {
                  cues: [
                    {
                      id: `cue_${Date.now()}`,
                      start: playheadTime,
                      end: playheadTime + (act.duration || 4),
                      text: act.textContent || act.name || 'CINEMATIC MOTION GRAPHICS',
                    },
                  ],
                  fontSize: 34,
                  color: act.color || '#FFFFFF',
                  highlightColor: '#3B82F6',
                  bgColor: 'rgba(15, 23, 42, 0.85)',
                  position: 'bottom',
                }
              : undefined,
        };
        let newClip = buildClipFromAsset(tempAsset);
        if (newClip) {
          newClip.is3D = act.is3D ?? newClip.is3D;
          newClip.transform = {
            ...newClip.transform,
            x: act.x ?? newClip.transform.x,
            y: act.y ?? newClip.transform.y,
            z: act.z ?? newClip.transform.z,
            scale: act.scale ?? newClip.transform.scale,
            rotation: act.rotation ?? newClip.transform.rotation,
            rotationX: act.rotationX ?? newClip.transform.rotationX,
            rotationY: act.rotationY ?? newClip.transform.rotationY,
          };
          if (act.presetId) {
            newClip = applyMotionPresetToClip(newClip, act.presetId);
          }
          if (act.effectType) {
            try {
              newClip.effects.push(createEffectInstance(act.effectType));
            } catch {
              // ignore unknown
            }
          }
          nextClips.push(newClip);
          latestSelected = newClip.id;
        }
      } else if (act.actionType === 'add_effect' && act.effectType) {
        const target = resolveAiTargetClip(act);
        if (target) nextClips = nextClips.map((c) => {
          if (c.id !== target.id) return c;
          try {
            const fx = createEffectInstance(act.effectType!);
            if (fx.type === 'color') {
              if (act.exposure !== undefined) fx.params.exposure = act.exposure;
              if (act.contrast !== undefined) fx.params.contrast = act.contrast;
              if (act.saturation !== undefined) fx.params.saturation = act.saturation;
            }
            return { ...c, effects: [...c.effects, fx] };
          } catch {
            return c;
          }
        });
      } else if (act.actionType === 'apply_preset' && act.presetId) {
        const target = resolveAiTargetClip(act);
        if (target) nextClips = nextClips.map((c) =>
          c.id === target.id ? applyMotionPresetToClip(c, act.presetId!) : c
        );
      } else if (act.actionType === 'set_transform_3d') {
        const target = resolveAiTargetClip(act);
        if (target) nextClips = nextClips.map((c) =>
          c.id === target.id
            ? {
                ...c,
                is3D: act.is3D ?? true,
                transform: {
                  ...c.transform,
                  x: act.x ?? c.transform.x,
                  y: act.y ?? c.transform.y,
                  z: act.z ?? c.transform.z,
                  scale: act.scale ?? c.transform.scale,
                  rotation: act.rotation ?? c.transform.rotation,
                  rotationX: act.rotationX ?? c.transform.rotationX,
                  rotationY: act.rotationY ?? c.transform.rotationY,
                },
              }
            : c
        );
      }
      else if (act.actionType === 'set_mask') {
        const target = resolveAiTargetClip(act);
        if (target) nextClips = nextClips.map((clip) => {
          if (clip.id !== target.id) return clip;
          const previous = clip.mask;
          return {
            ...clip,
            mask: {
              enabled: true,
              shape: act.maskShape ?? previous?.shape ?? 'rect',
              x: Math.max(-100, Math.min(100, act.maskX ?? previous?.x ?? 0)),
              y: Math.max(-100, Math.min(100, act.maskY ?? previous?.y ?? 0)),
              width: Math.max(1, Math.min(100, act.maskWidth ?? previous?.width ?? 70)),
              height: Math.max(1, Math.min(100, act.maskHeight ?? previous?.height ?? 70)),
              feather: Math.max(0, Math.min(100, act.maskFeather ?? previous?.feather ?? 0)),
              inverted: act.maskInverted ?? previous?.inverted ?? false,
              opacity: previous?.opacity ?? 100,
            },
          };
        });
      } else if (act.actionType === 'add_transition') {
        const anchor = resolveAiTargetClip(act);
        const pair = anchor ? resolveTransitionPairForClip(nextClips, anchor, composition.fps) : null;
        if (pair) {
          const item: MotionPresetItem = {
            id: act.presetId || 'ai-cross-dissolve',
            name: act.name || 'AI Cross Dissolve',
            vendor: 'FX',
            category: 'Transition',
            description: 'AI-generated edit-point transition.',
            accentColor: act.color || '#A78BFA',
            motionVariant: {
              direction: act.transitionDirection || 'left',
              duration: act.duration ?? 0.75,
              intensity: 1,
            },
          };
          const transition = createTimelineTransition(item, composition.fps);
          const duration = Math.min(transition.duration, pair.outgoing.duration, pair.incoming.duration);
          if (duration >= 2 / Math.max(1, composition.fps) - 0.0001) {
            nextClips = nextClips.map((clip) =>
              clip.id === pair.incoming.id ? { ...clip, transitionIn: { ...transition, duration } } : clip
            );
          }
        }
      } else if (act.actionType === 'set_color_grade') {
        const target = resolveAiTargetClip(act);
        if (target) nextClips = nextClips.map((clip) => {
          if (clip.id !== target.id) return clip;
          const grade = clip.colorGrade ?? { ...DEFAULT_COLOR_GRADE, enabled: true };
          return {
            ...clip,
            colorGrade: {
              ...grade,
              enabled: true,
              exposureStops: Math.max(-5, Math.min(5, act.exposure ?? grade.exposureStops ?? 0)),
              contrast: Math.max(50, Math.min(180, act.contrast ?? grade.contrast)),
              saturation: Math.max(0, Math.min(200, act.saturation ?? grade.saturation)),
              temp: Math.max(-100, Math.min(100, act.temp ?? grade.temp)),
              tint: Math.max(-100, Math.min(100, act.tint ?? grade.tint)),
            },
          };
        });
      }
    }

    commitHistory(tracks, nextClips);
    setSelectedClipId(latestSelected);
    setSelectedClipIds(latestSelected ? [latestSelected] : []);
    const latestEnd = nextClips.reduce((end, clip) => Math.max(end, clip.start + clip.duration), 0);
    if (latestEnd > composition.duration) {
      setComposition((previous) => ({ ...previous, duration: Math.ceil(latestEnd) }));
    }
    return { summary: data.summary || 'Applied AI Director edits.' };
  };

  const handleToggleTrackFlag = (
    trackId: string,
    flag: 'visible' | 'muted' | 'solo' | 'locked' | 'targeted' | 'syncLocked'
  ) => {
    const nextTracks = tracks.map((track) => {
      if (track.id !== trackId) return track;
      const currentValue = flag === 'targeted' || flag === 'syncLocked'
        ? (track[flag] ?? true)
        : track[flag];
      return { ...track, [flag]: !currentValue };
    });
    commitHistory(nextTracks, clips);
  };

  const handleAudioStudioMixReturn = useCallback((file: File) => {
    const url = URL.createObjectURL(file);
    const media = new Audio();
    media.preload = 'metadata';
    let inserted = false;
    const insertRenderedMix = (duration: number) => {
      if (inserted) return;
      inserted = true;
      const asset: ProjectAsset = {
        id: `asset_audio_studio_${Date.now()}`,
        name: file.name,
        kind: 'audio',
        src: url,
        duration: Math.max(0.05, Number.isFinite(duration) && duration > 0 ? duration : 1),
        fileSizeBytes: file.size,
        waveform: generateWaveformPeaks(file.size, 120),
      };
      setAssets((previous) => [asset, ...previous]);
      insertAssetToTimeline(asset, undefined, playheadRef.current);
      setSaveBadgeText(`Audio Studio mix added to timeline · ${file.name}`);
      setAudioStudioOpen(false);
      window.setTimeout(() => setSaveBadgeText(null), 2600);
    };
    media.onloadedmetadata = () => insertRenderedMix(media.duration);
    media.onerror = () => insertRenderedMix(1);
    media.src = url;
    media.load();
  }, [insertAssetToTimeline]);

  const handleAudioStudioStemsReturn = useCallback((stems: AudioStudioStem[]) => {
    const templateTrackId = tracks.find((track) => track.kind === 'audio')?.id ?? tracks[0]?.id;
    if (!templateTrackId || stems.length === 0) {
      throw new Error('No Kinetix audio track is available for the returned stems.');
    }

    const stamp = Date.now();
    const nextTracks = [...tracks];
    const nextClips = [...clips];
    const newAssets: ProjectAsset[] = [];
    const newClipIds: string[] = [];
    let latestEnd = composition.duration;

    stems.forEach((stem, index) => {
      const url = URL.createObjectURL(stem.file);
      const duration = Math.max(0.05, Number.isFinite(stem.durationSec) ? stem.durationSec : 0.05);
      const asset: ProjectAsset = {
        id: `asset_audio_studio_stem_${stamp}_${index}`,
        name: stem.file.name,
        kind: 'audio',
        src: url,
        duration,
        fileSizeBytes: stem.file.size,
        waveform: generateWaveformPeaks(stem.file.size + index, 120),
        provider: 'Cadence Audio Studio',
        attribution: `Rendered from Cadence track: ${stem.trackName}`,
      };
      const clipBase = buildClipFromAsset(asset, templateTrackId, 0);
      if (!clipBase) {
        URL.revokeObjectURL(url);
        return;
      }

      const trackId = `track_audio_studio_stem_${stamp}_${index}`;
      const newTrack: TimelineTrack = {
        id: trackId,
        name: `Audio Studio · ${stem.trackName}`.slice(0, 80),
        kind: 'audio',
        muted: false,
        solo: false,
        locked: false,
        visible: true,
        targeted: true,
        syncLocked: true,
        height: 54,
        // Cadence's offline per-track render includes its source fader and pan.
        volumeDb: 0,
        pan: 0,
      };
      const newClip: TimelineClip = {
        ...clipBase,
        id: `clip_audio_studio_stem_${stamp}_${index}`,
        assetId: asset.id,
        trackId,
        name: stem.file.name,
        kind: 'audio',
        start: 0,
        duration,
        sourceIn: 0,
        src: url,
        volume: 100,
        fadeIn: 0,
        fadeOut: 0,
        effects: [],
        waveform: asset.waveform,
      };

      newAssets.push(asset);
      nextTracks.push(newTrack);
      nextClips.push(newClip);
      newClipIds.push(newClip.id);
      latestEnd = Math.max(latestEnd, newClip.start + newClip.duration);
    });

    if (newClipIds.length === 0) {
      throw new Error('Kinetix could not create timeline clips for the returned stems.');
    }

    commitHistory(nextTracks, nextClips);
    setAssets((previous) => [...newAssets, ...previous]);
    setSelectedClipIds(newClipIds);
    setSelectedClipId(newClipIds[0]);
    if (latestEnd > composition.duration) {
      setComposition((previous) => ({ ...previous, duration: Math.ceil(latestEnd) }));
    }
    setAudioStudioOpen(false);
    setSaveBadgeText(`Added ${newClipIds.length} separate Cadence audio stems to Kinetix Timeline`);
    window.setTimeout(() => setSaveBadgeText(null), 3000);
  }, [buildClipFromAsset, clips, commitHistory, composition.duration, tracks]);



  const handleAddTrack = (kind: 'video' | 'audio') => {
    const count = tracks.filter((t) => t.kind === kind).length + 1;
    const newTrack: TimelineTrack = {
      id: `track_${kind[0]}${count}_${Date.now()}`,
      name: `${kind === 'video' ? 'V' : 'A'}${count} · ${
        kind === 'video' ? 'Layer' : 'Audio'
      }`,
      kind,
      muted: false,
      solo: false,
      locked: false,
      visible: true,
      targeted: true,
      syncLocked: true,
      height: 50,
      volumeDb: kind === 'audio' ? 0 : undefined,
      pan: kind === 'audio' ? 0 : undefined,
    };
    const nextTracks =
      kind === 'video' ? [newTrack, ...tracks] : [...tracks, newTrack];
    commitHistory(nextTracks, clips);
  };

  const handleApplyUserMotionTemplate = useCallback((template: UserMotionTemplate, targetClipId: string) => {
    const target = clips.find((clip) => clip.id === targetClipId);
    if (!target || target.kind !== template.sourceKind) return;
    const sourceDuration = Math.max(0.05, template.sourceDuration);
    const timeScale = target.duration / sourceDuration;
    const scaleFrames = <T extends { time: number }>(frames: T[] | undefined): T[] | undefined =>
      frames?.map((frame) => ({ ...frame, time: clamp(frame.time * timeScale, 0, target.duration) }));
    const keyframes = Object.fromEntries(
      Object.entries(template.keyframes ?? {}).map(([property, frames]) => [property, scaleFrames(frames ?? [])])
    ) as TimelineClip['keyframes'];
    const effects: EffectItem[] = template.effects.map((effect, index): EffectItem => ({
      ...structuredClone(effect),
      id: `user_motion_${target.id}_${Date.now()}_${index}`,
      startTime: effect.startTime === undefined ? undefined : clamp(effect.startTime * timeScale, 0, target.duration),
      endTime: effect.endTime === undefined ? undefined : clamp(effect.endTime * timeScale, 0, target.duration),
      keyframes: effect.keyframes
        ? Object.fromEntries(Object.entries(effect.keyframes).map(([parameter, frames]) => [parameter, scaleFrames(frames) ?? []])) as NonNullable<EffectItem['keyframes']>
        : undefined,
    }));
    const speedRamp = template.speedRamp?.map((point) => ({ ...point, time: clamp(point.time * timeScale, 0, target.duration) }));
    updateClipById(targetClipId, (clip) => ({
      ...clip,
      transform: structuredClone(template.transform),
      keyframes,
      effects,
      speedRamp,
      textProps: clip.textProps && template.textMotion
        ? { ...clip.textProps, ...template.textMotion }
        : clip.textProps,
    }), true);
    setSaveBadgeText('Motion template applied · ' + template.name);
    window.setTimeout(() => setSaveBadgeText(null), 2200);
  }, [clips, updateClipById]);

  const handleCreateMultiCamera = useCallback((cameraAssets: ProjectAsset[], offsets: Record<string, number> = {}) => {
    const baseVideoTrack = tracks.find((track) => track.kind === 'video');
    if (!baseVideoTrack || cameraAssets.length < 2) return;
    const stamp = Date.now();
    const newCameraTracks: TimelineTrack[] = [];
    const newCameraClips: TimelineClip[] = [];
    const commonStart = playheadRef.current;
    cameraAssets.slice(0, 8).forEach((asset, index) => {
      const trackId = `track_multicam_${stamp}_${index}`;
      const cameraTrack: TimelineTrack = {
        id: trackId,
        name: `Camera Angle ${index + 1} · ${asset.name}`.slice(0, 80),
        kind: 'video',
        muted: index !== 0,
        solo: false,
        locked: false,
        visible: index === 0,
        height: 56,
      };
      const offset = clamp(Number(offsets[asset.id] ?? 0), -30, 30);
      const alignedStart = commonStart + offset;
      const timelineStart = Math.max(0, alignedStart);
      const sourceIn = Math.max(0, -alignedStart);
      const built = buildClipFromAsset(asset, baseVideoTrack.id, timelineStart);
      if (!built) return;
      const duration = Math.max(0.05, Math.min(built.duration, asset.duration - sourceIn));
      newCameraTracks.push(cameraTrack);
      newCameraClips.push({
        ...built,
        id: `multicam_clip_${stamp}_${index}`,
        trackId,
        name: `Cam ${index + 1} · ${asset.name}`,
        start: timelineStart,
        sourceIn,
        duration,
      });
    });
    if (newCameraClips.length < 2) return;
    commitHistory([...newCameraTracks, ...tracks], [...clips, ...newCameraClips]);
    setSelectedClipId(newCameraClips[0].id);
    setSelectedClipIds([newCameraClips[0].id]);
    const newDuration = Math.max(composition.duration, ...newCameraClips.map((clip) => clip.start + clip.duration));
    if (newDuration > composition.duration) setComposition((current) => ({ ...current, duration: newDuration }));
    setSaveBadgeText(`Multi-camera stack created · ${newCameraClips.length} angles`);
    window.setTimeout(() => setSaveBadgeText(null), 2400);
  }, [tracks, clips, buildClipFromAsset, commitHistory, composition.duration]);

  const handleActivateMultiCameraAngle = useCallback((trackId: string) => {
    const cameraTracks = tracks.filter((track) => track.kind === 'video' && track.name.startsWith('Camera Angle '));
    if (!cameraTracks.some((track) => track.id === trackId)) return;
    const nextTracks = tracks.map((track) =>
      cameraTracks.some((cameraTrack) => cameraTrack.id === track.id)
        ? { ...track, visible: track.id === trackId, muted: track.id !== trackId }
        : track
    );
    commitHistory(nextTracks, clips);
  }, [tracks, clips, commitHistory]);

  const handleUpdateTrackAudio = (
    trackId: string,
    patch: Partial<
      Pick<
        TimelineTrack,
        'volumeDb' | 'pan' | 'eqLow' | 'eqMid' | 'eqHigh' | 'compressor' | 'audioFx'
      >
    >
  ) => {
    setTracks((prev) =>
      prev.map((t) => (t.id === trackId ? { ...t, ...patch } : t))
    );
  };

  const handleAddMarker = useCallback(
    (time: number) => {
      setMarkers((prev) => [
        ...prev,
        {
          id: `mk_${Date.now()}`,
          time: Number(time.toFixed(2)),
          label: `M${prev.length + 1}`,
          color: '#F59E0B',
        },
      ]);
    },
    []
  );

  const handleSetWorkArea = useCallback(
    (edge: 'in' | 'out', time: number) => {
      setWorkArea((prev) => {
        if (edge === 'in') {
          const nextIn = clamp(Number(time.toFixed(2)), 0, Math.max(0, prev.outTime - 0.2));
          return { ...prev, inTime: nextIn, enabled: true };
        }
        const nextOut = clamp(
          Number(time.toFixed(2)),
          Math.min(timelineEndTime, prev.inTime + 0.2),
          timelineEndTime
        );
        return { ...prev, outTime: nextOut, enabled: true };
      });
    },
    [timelineEndTime]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (shortcutsOpen || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) return;

      const matches = (action: ShortcutAction) => matchesShortcut(e, shortcutBindings[action]);
      if (matches('previousEditPoint') || matches('nextEditPoint')) {
        const direction = matches('nextEditPoint') ? 1 : -1;
        const editPoint = findTimelineEditPoint(clips, tracks, playheadRef.current, direction, composition.fps);
        if (editPoint !== null) {
          e.preventDefault();
          setIsPlaying(false);
          handleSeek(editPoint);
        }
      } else if (matches('addEdit') || matches('addEditAllTracks')) {
        e.preventDefault();
        const allTracks = matches('addEditAllTracks');
        const targetClipIds = getClipIdsAtEditPoint(clips, tracks, playheadRef.current, composition.fps, allTracks);
        if (targetClipIds.length > 0) handleSplitClip(targetClipIds, playheadRef.current);
      } else if (matches('splitSelectedLayers')) {
        const targetClipIds = selectedClipIds.length > 0 ? selectedClipIds : selectedClipId ? [selectedClipId] : [];
        if (targetClipIds.length > 0) {
          e.preventDefault();
          handleSplitClip(targetClipIds, playheadRef.current);
        }
      } else if (
        matches('nudgeSelectedLeft') || matches('nudgeSelectedRight') ||
        matches('nudgeSelectedLeft5') || matches('nudgeSelectedRight5')
      ) {
        const targetClipIds = selectedClipIds.length > 0 ? selectedClipIds : selectedClipId ? [selectedClipId] : [];
        if (targetClipIds.length > 0) {
          e.preventDefault();
          const frameDelta = matches('nudgeSelectedLeft5') ? -5
            : matches('nudgeSelectedRight5') ? 5
              : matches('nudgeSelectedLeft') ? -1 : 1;
          const nextClips = nudgeTimelineClips(clips, tracks, targetClipIds, frameDelta, composition.fps);
          if (nextClips !== clips) commitHistory(tracks, nextClips);
        }
      } else if (matches('selectAll')) {
        e.preventDefault();
        if (leftTab === 'bin') {
          setSelectedProjectAssetIds(assets
            .filter((asset) => asset.kind !== 'file' || isSupported3DModelExtension(asset.fileExtension))
            .map((asset) => asset.id));
        } else {
          const allClipIds = clips.map((clip) => clip.id);
          const primaryClip = [...clips].reverse().find((clip) =>
            clip.kind !== 'audio' && clip.kind !== 'camera' && clip.kind !== 'light'
          ) ?? clips[clips.length - 1];
          setSelectedClipIds(allClipIds);
          setSelectedClipId(primaryClip?.id ?? null);
        }
      } else if (matches('newSequence')) {
        e.preventDefault();
        setSequenceSetupMode('create');
        setSequenceSetupOpen(true);
      } else if (matches('exportVideo')) {
        e.preventDefault();
        setExportOpen(true);
      } else if (matches('exportProject')) {
        e.preventDefault();
        void handleExportProjectFile();
      } else if (matches('save')) {
        e.preventDefault();
        void handleSaveProject();
      } else if (matches('openProject')) {
        e.preventDefault();
        setProjectManagerOpen(true);
      } else if (matches('playPause')) {
        e.preventDefault();
        setIsPlaying((playing) => !playing);
      } else if (matches('selectTool')) {
        setTool('select');
      } else if (matches('razorTool')) {
        setTool('razor');
      } else if (matches('penTool')) {
        setTool('pen');
      } else if (matches('textLayer')) {
        handleQuickAddLayer('text');
      } else if (matches('shapeLayer')) {
        handleQuickAddLayer('shape');
      } else if (matches('rateStretchTool')) {
        e.preventDefault();
        setTool('rate-stretch');
      } else if (matches('toggleSnapping')) {
        setSnapEnabled((enabled) => !enabled);
      } else if (matches('pinTool')) {
        setTool('pin');
      } else if (matches('maskTool')) {
        setTool('mask');
      } else if (matches('addMarker')) {
        e.preventDefault();
        handleAddMarker(playheadRef.current);
      } else if (matches('workAreaIn')) {
        handleSetWorkArea('in', playheadRef.current);
      } else if (matches('workAreaOut')) {
        handleSetWorkArea('out', playheadRef.current);
      } else if (matches('previousFrame')) {
        e.preventDefault();
        handleStepFrame(-1);
      } else if (matches('nextFrame')) {
        e.preventDefault();
        handleStepFrame(1);
      } else if (matches('rippleDelete')) {
        e.preventDefault();
        if (selectedClipId) handleRippleDeleteClip(selectedClipId);
      } else if (matches('delete')) {
        if (leftTab === 'bin' && selectedProjectAssetIds.length > 0) {
          e.preventDefault();
          selectedProjectAssetIds.forEach(handleRemoveAsset);
          setSelectedProjectAssetIds([]);
        } else {
          const selectedIds = selectedClipIds.length > 0
            ? selectedClipIds
            : selectedClipId ? [selectedClipId] : [];
          if (selectedIds.length > 1) {
            e.preventDefault();
            handleDeleteClips(selectedIds);
          } else if (selectedIds.length === 1) {
            e.preventDefault();
            handleDeleteClip(selectedIds[0]);
          }
        }
      } else if (matches('duplicate')) {
        e.preventDefault();
        if (selectedClipId) handleDuplicateClip(selectedClipId);
      } else if (matches('undo')) {
        e.preventDefault();
        handleUndo();
      } else if (matches('redo')) {
        e.preventDefault();
        handleRedo();
      } else if (matches('openGraphEditor')) {
        if (selectedClipId) {
          e.preventDefault();
          setGraphEditorTarget(null);
          setGraphEditorOpen(true);
        }
      } else if (matches('open3DStudio')) {
        e.preventDefault();
        setIsPlaying(false);
        setViewLayout('1-view');
        setThreeDPreviewRequest((request) => request + 1);
      } else if (matches('openEffectsLibrary')) {
        e.preventDefault();
        setLeftTab('effects');
      } else if (matches('openTransitionsLibrary')) {
        e.preventDefault();
        setLeftTab('transitions');
      } else if (matches('openPresetsLibrary')) {
        e.preventDefault();
        setLeftTab('packs');
      } else if (matches('openSfxLibrary')) {
        e.preventDefault();
        setLeftTab('sfx');
      } else if (matches('openColorLibrary')) {
        e.preventDefault();
        setLeftTab('color');
      } else if (matches('openAudioLibrary')) {
        e.preventDefault();
        setLeftTab('audio');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    shortcutsOpen,
    shortcutBindings,
    selectedClipId,
    selectedClipIds,
    selectedProjectAssetIds,
    leftTab,
    clips,
    tracks,
    composition.fps,
    assets,
    handleSeek,
    handleSplitClip,
    commitHistory,
    handleRemoveAsset,
    handleDeleteClips,
    handleDeleteClip,
    handleRippleDeleteClip,
    handleDuplicateClip,
    handleUndo,
    handleRedo,
    handleStepFrame,
    handleQuickAddLayer,
    handleAddMarker,
    handleSetWorkArea,
    handleSaveProject,
    handleExportProjectFile,
  ]);

  const handleUpdateColorGraph = useCallback((clipId: string, colorGraph: ColorNodeGraph, recordHistory = true) => {
    updateClipById(clipId, (clip) => {
      const hasEnabledGradeNode = colorGraph.nodes.some((node) =>
        node.kind !== 'input' && node.kind !== 'output' && node.enabled
      );
      const colorGrade = hasEnabledGradeNode
        ? (evaluateColorNodeGraph(colorGraph, { ...DEFAULT_COLOR_GRADE, ...(clip.colorGrade ?? {}), enabled: true }) ?? clip.colorGrade)
        : { ...DEFAULT_COLOR_GRADE, enabled: false };
      return { ...clip, colorGraph, colorGrade };
    }, recordHistory);
  }, [updateClipById]);

  const handleUpdateFusionGraph = useCallback(
    (clipId: string, graph: import('./types/editor').FusionGraph) => {
      const effectOrder = orderFusionEffectIds(graph);
      const rank = new Map(effectOrder.map((id, index) => [id, index]));
      updateClipById(clipId, (clip) => ({
        ...clip,
        fusionGraph: graph,
        effects: [...clip.effects].sort((a, b) =>
          (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER)
        ),
      }), true);
    },
    [updateClipById]
  );

  const handleUpdateSequenceSettings = (settings: CompositionSettings) => {
    setComposition(settings);
    setWorkArea((previous) => ({ ...previous, outTime: settings.duration, inTime: Math.min(previous.inTime, settings.duration) }));
    setPlayheadTime((previous) => Math.min(previous, settings.duration));
    setSequenceSetupOpen(false);
    setSaveBadgeText('Sequence Settings Updated');
    window.setTimeout(() => setSaveBadgeText(null), 1800);
  };

  const handleCreateSequence = (settings: CompositionSettings) => {
    setComposition(settings);
    setCompositionStack([]);
    setSharedSceneDocument('');
    setSharedSceneSelectedObjectId(null);
    setAssets([]);
    setTracks(INITIAL_TRACKS.map((track) => ({ ...track })));
    setClips([]);
    setMarkers([]);
    setWorkArea({ enabled: false, inTime: 0, outTime: settings.duration });
    setPlayheadTime(0);
    setSelectedClipId(null);
    setSelectedClipIds([]);
    setCurrentProjectId(null);
    setCurrentProjectName(settings.name);
    setCurrentProjectFolder('My Projects');
    try { window.localStorage.removeItem('kinetix_current_project_id_v1'); } catch { /* optional */ }
    setProjectManagerOpen(false);
    setSequenceSetupOpen(false);
    setSaveBadgeText('Sequence Created');
    window.setTimeout(() => setSaveBadgeText(null), 1800);
  };

  const handleApplyCameraTrack = useCallback((
    targetCameraId: string | null,
    sourceClipId: string,
    solution: CameraTrackSolution
  ) => {
    const source = clips.find((clip) => clip.id === sourceClipId);
    if (!source) return;
    let camera = targetCameraId ? clips.find((clip) => clip.id === targetCameraId && clip.kind === 'camera') : undefined;
    let nextAssets = assets;
    let nextClips = [...clips];
    if (!camera) {
      const cameraAsset: ProjectAsset = {
        id: `asset_camera_solve_${Date.now()}`,
        name: `Tracked Camera · ${source.name}`,
        kind: 'camera',
        duration: Math.max(0.1, source.duration),
        defaultCamera: {
          fov: 54,
          focalLength: solution.focalLength,
          lookAtX: 0,
          lookAtY: 0,
          lookAtZ: 0,
          depthOfField: false,
          aperture: 2.8,
        },
      };
      camera = buildClipFromAsset(cameraAsset, undefined, source.start) ?? undefined;
      if (!camera) {
        window.alert('Could not create a camera layer for this solve.');
        return;
      }
      nextAssets = [cameraAsset, ...assets];
      nextClips.push(camera);
    }
    const cameraStart = Math.min(camera.start, source.start);
    const cameraDuration = Math.max(camera.duration + camera.start - cameraStart, source.start + source.duration - cameraStart);
    const toFrames = (property: 'x' | 'y' | 'z' | 'rotationX' | 'rotationY' | 'rotation', value: (point: CameraTrackSolution['points'][number]) => number) =>
      solution.points.map((point, index) => ({
        id: `camera-track-${camera!.id}-${property}-${index}-${Date.now()}`,
        time: clamp(source.start + point.time - cameraStart, 0, cameraDuration),
        value: value(point),
        easing: 'linear' as const,
      }));
    const trackedCamera: TimelineClip = {
      ...camera,
      start: cameraStart,
      duration: cameraDuration,
      cameraTrackSolution: solution,
      keyframes: {
        ...camera.keyframes,
        x: toFrames('x', (point) => point.x),
        y: toFrames('y', (point) => point.y),
        z: toFrames('z', (point) => point.z),
        rotationX: toFrames('rotationX', (point) => point.rotationX),
        rotationY: toFrames('rotationY', (point) => point.rotationY),
        rotation: toFrames('rotation', (point) => point.rotation),
      },
    };
    nextClips = nextClips.map((clip) => clip.id === trackedCamera.id ? trackedCamera : clip);
    setAssets(nextAssets);
    commitHistory(tracks, nextClips);
    setSelectedClipId(trackedCamera.id);
    setSelectedClipIds([trackedCamera.id]);
    setSaveBadgeText(`3D camera motion applied · ${solution.points.length} samples`);
    window.setTimeout(() => setSaveBadgeText(null), 2200);
  }, [clips, tracks, assets, buildClipFromAsset, commitHistory]);

  const handleRecordSelectedPose = useCallback((clipId: string) => {
    updateClipById(clipId, (clip) => {
      if (clip.kind === 'audio') return clip;
      const localTime = clamp(playheadRef.current - clip.start, 0, clip.duration);
      const current = evaluateClipTransform(clip, playheadRef.current);
      let next = clip;
      const values: [AnimatableProperty, number][] = [
        ['x', current.x], ['y', current.y], ['z', current.z],
        ['scale', current.scale], ['rotation', current.rotation],
        ['rotationX', current.rotationX], ['rotationY', current.rotationY],
        ['opacity', current.opacity],
      ];
      for (const [property, value] of values) {
        next = upsertKeyframe(next, property, localTime, value);
      }
      if (clip.kind === 'shape') {
        if (current.shapeWidth !== undefined) next = upsertKeyframe(next, 'shapeWidth', localTime, current.shapeWidth);
        if (current.shapeHeight !== undefined) next = upsertKeyframe(next, 'shapeHeight', localTime, current.shapeHeight);
      }
      return next;
    }, true);
    setSaveBadgeText('Pose recorded · 8 transform keyframes');
    window.setTimeout(() => setSaveBadgeText(null), 1800);
  }, [updateClipById]);

  const selectedClip = clips.find((c) => c.id === selectedClipId) ?? null;

  const handleExtensionApiCall = useCallback(async (action: ExtensionApiAction, args: unknown[]): Promise<unknown> => {
    switch (action) {
      case 'project.getInfo':
        return {
          name: composition.name,
          width: composition.width,
          height: composition.height,
          fps: composition.fps,
          duration: composition.duration,
        };
      case 'timeline.getState':
        return {
          playheadTime,
          fps: composition.fps,
          duration: timelineEndTime,
          trackCount: tracks.length,
          clipCount: clips.length,
          selectedClip: selectedClip ? {
            id: selectedClip.id,
            name: selectedClip.name,
            kind: selectedClip.kind,
            start: selectedClip.start,
            duration: selectedClip.duration,
          } : null,
        };
      case 'timeline.seek': {
        const seconds = Number(args[0]);
        if (!Number.isFinite(seconds)) throw new Error('Timeline seek requires a finite time in seconds.');
        handleSeek(seconds);
        return { playheadTime: clamp(seconds, 0, timelineEndTime) };
      }
      case 'layer.add': {
        const kind = String(args[0] ?? 'text');
        const supported: MediaKind[] = ['text', 'shape', 'solid', 'null', 'camera', 'light', 'particles'];
        if (!supported.includes(kind as MediaKind)) throw new Error('This layer type is not available through the extension API.');
        handleQuickAddLayer(kind as MediaKind);
        return { created: true, kind };
      }
      case 'ui.notify': {
        const message = String(args[0] ?? '').trim().slice(0, 180);
        if (!message) throw new Error('Notification message is empty.');
        setSaveBadgeText(message);
        window.setTimeout(() => setSaveBadgeText(null), 2400);
        return { shown: true };
      }
      default:
        throw new Error('Unsupported Kinetix Extension API action.');
    }
  }, [composition, playheadTime, timelineEndTime, tracks.length, clips, selectedClip, handleSeek, handleQuickAddLayer]);

  return (
    <div
      data-testid="studio-root"
      data-playing={isPlaying ? 'true' : 'false'}
      className="kinetix-app-root h-screen w-screen flex flex-col bg-[#111215] text-[#E6E8EC] overflow-hidden"
    >
      <TopToolbar
        workspace={workspace}
        onChangeWorkspace={handleChangeWorkspace}
        tool={tool}
        onChangeTool={setTool}
        canUndo={past.length > 0}
        canRedo={future.length > 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
        snapEnabled={snapEnabled}
        onToggleSnap={() => setSnapEnabled((s) => !s)}
        onQuickAddLayer={handleQuickAddLayer}
        onSaveProject={handleSaveProject}
        onOpenProjectManager={() => setProjectManagerOpen(true)}
        onNewSequence={() => { setSequenceSetupMode('create'); setSequenceSetupOpen(true); }}
        onEditSequence={() => { setSequenceSetupMode('edit'); setSequenceSetupOpen(true); }}
        onLoadProjectFile={handleLoadProjectFile}
        saveBadgeText={saveBadgeText}
        onOpenExport={() => {
          setIsPlaying(false);
          setExportOpen(true);
        }}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onImportMedia={handleImportFiles}
        onImportSrt={handleImportSrt}
        autoSaveEnabled={autoSaveEnabled}
        onToggleAutoSave={() => setAutoSaveEnabled((enabled) => !enabled)}
        onChangeLeftTab={setLeftTab}
        viewLayout={viewLayout}
        onChangeViewLayout={setViewLayout}
        onOpen3DPreview={() => { setIsPlaying(false); setViewLayout('1-view'); setThreeDPreviewRequest((request) => request + 1); }}
        onOpenAudioStudio={() => {
          setIsPlaying(false);
          setAudioStudioOpen(true);
        }}
        onOpenWorkspaceManager={() => setWorkspaceManagerOpen(true)}
        onOpenExtensions={(startInstall) => {
          setExtensionsStartInstall(Boolean(startInstall));
          setExtensionsOpen(true);
        }}
        onOpenNMotion={() => { setPreviewPreset(null); setNMotionOpen(true); }}
        onFitWorkspace={fitWorkspaceToScreen}
        isPrecompEditing={compositionStack.length > 0}
        onExitPrecomp={handleExitPrecomp}
        onExportProjectFile={handleExportProjectFile}
        />

      <main ref={studioStageRef} data-studio-stage="true" className="kinetix-app-stage relative flex-1 min-h-0 min-w-0 overflow-hidden bg-[#101216]">
        {(() => {
          const dockNode = (
            <ProjectBinPanel
              key="dock-panel"
              assets={assets}
              projectName={composition.name}
              tracks={tracks}
              allClips={clips}
              selectedClip={selectedClip}
              selectedAssetIds={selectedProjectAssetIds}
              onAssetSelectionChange={setSelectedProjectAssetIds}
              playheadTime={playheadTime}
              fps={composition.fps}
              compositionWidth={composition.width}
              compositionHeight={composition.height}
              activeTab={leftTab}
              onChangeTab={(tab) => { setLeftTab(tab); if (tab !== 'bin') setSelectedProjectAssetIds([]); }}
              onImportFiles={handleImportFiles}
              proxySupported={Boolean(window.kinetixDesktop?.generateProxy)}
              proxyProgress={proxyProgress}
              onGenerateProxy={handleGenerateProxy}
              autoProxyEnabled={autoProxyEnabled}
              onToggleAutoProxyEnabled={() => setAutoProxyEnabled((enabled) => !enabled)}
              onUpdateSelectedTextProps={(patch: Partial<TextLayerProps>) => {
                if (!selectedClip) return;
                updateClipById(selectedClip.id, (clip) => clip.textProps
                  ? { ...clip, textProps: { ...clip.textProps, ...patch } }
                  : clip, true);
              }}
              onAddAssetToTimeline={(asset) => insertAssetToTimeline(asset)}
              onCreateMultiCamera={handleCreateMultiCamera}
              onActivateMultiCameraAngle={handleActivateMultiCameraAngle}
              onApplyUserMotionTemplate={handleApplyUserMotionTemplate}
              onInsertAssetRange={(asset, sourceIn, duration) => insertAssetToTimeline(asset, undefined, playheadRef.current, sourceIn, duration)}
              onUpdateContentAwareFill={(clipId, settings: ContentAwareFillSettings) => updateClipById(clipId, (clip) => ({ ...clip, contentAwareFill: settings }), true)}
              onCreateProjectBackup={handleCreateProjectBackup}
              onApplyEffectToSelected={(fxType) => {
                const targets = selectedClipIds.length > 1 ? selectedClipIds : selectedClip ? [selectedClip.id] : [];
                if (targets.length) {
                  handleAddEffectToClips(targets, fxType);
                  focusControlsPanel();
                }
              }}
              onApplyNativeOpenFx={(plugin) => {
                if (!selectedClip || ['audio', 'camera', 'light', 'null'].includes(selectedClip.kind)) return;
                const nativeEffect: EffectItem = {
                  id: 'fx_ofx_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7),
                  type: ('plugin:native-openfx/' + plugin.identifier) as EffectItem['type'],
                  name: plugin.label,
                  enabled: true,
                  params: Object.fromEntries(plugin.parameters.map((parameter) => [parameter.id, parameter.defaultValue])),
                  pluginId: 'native-openfx',
                  pluginEffectId: plugin.identifier,
                  nativeOpenFx: {
                    identifier: plugin.identifier,
                    apiVersion: plugin.apiVersion,
                    versionMajor: plugin.versionMajor,
                    versionMinor: plugin.versionMinor,
                    context: plugin.context,
                    contexts: plugin.contexts,
                    clips: plugin.clips,
                    inputConnections: {},
                    parameters: plugin.parameters,
                  },
                };
                updateClipById(selectedClip.id, (clip) => ({
                  ...clip,
                  effects: clip.effects.some((effect) => effect.nativeOpenFx?.identifier === plugin.identifier)
                    ? clip.effects
                    : [...clip.effects, nativeEffect],
                }), true);
                focusControlsPanel();
              }}
              onApplyEffectStack={handleApplyEffectStack}
              selectedClipIds={selectedClipIds}
              onUpdateFusionGraph={handleUpdateFusionGraph}
              onAdd3DLayer={(kind) => handleQuickAddLayer(kind)}
              onCreateSvgMesh={(request) => {
                setPendingSvgMesh(request);
                setIsPlaying(false);
                setViewLayout('1-view');
                setThreeDPreviewRequest((current) => current + 1);
              }}
              onToggleEffect={(clipId, effectId) =>
                updateClipById(
                  clipId,
                  (c) => ({
                    ...c,
                    effects: c.effects.map((fx) =>
                      fx.id === effectId ? { ...fx, enabled: !fx.enabled } : fx
                    ),
                  }),
                  true
                )
              }
              onRemoveEffect={(clipId, effectId) =>
                updateClipById(
                  clipId,
                  (c) => ({
                    ...c,
                    effects: c.effects.filter((fx) => fx.id !== effectId),
                  }),
                  true
                )
              }
              onToggleMask={(clipId) =>
                updateClipById(
                  clipId,
                  (c) => {
                    const current = c.mask ?? {
                      enabled: false,
                      shape: 'ellipse' as const,
                      x: 0,
                      y: 0,
                      width: 60,
                      height: 60,
                      feather: 12,
                      inverted: false,
                      opacity: 100,
                    };
                    return { ...c, mask: { ...current, enabled: !current.enabled } };
                  },
                  true
                )
              }
              onToggleColorGrade={(clipId) =>
                updateClipById(
                  clipId,
                  (c) => {
                    const current: ColorWheelGrade = c.colorGrade ?? {
                      enabled: false,
                      lift: { r: 0, g: 0, b: 0, luma: 0 },
                      gamma: { r: 0, g: 0, b: 0, luma: 0 },
                      gain: { r: 0, g: 0, b: 0, luma: 0 },
                      temp: 0,
                      tint: 0,
                      contrast: 100,
                      saturation: 100,
                      shadows: 0,
                      highlights: 0,
                      lut: 'None',
                    };
                    return {
                      ...c,
                      colorGrade: { ...current, enabled: !current.enabled },
                    };
                  },
                  true
                )
              }
              onToggle3D={(clipId) =>
                updateClipById(clipId, (c) => ({ ...c, is3D: !c.is3D }), true)
              }
              onApplyCatalogPreset={(item) => {
                setPreviewPreset(null);
                const targets = selectedClipIds.length > 1 ? selectedClipIds : selectedClip ? [selectedClip.id] : [];
                handleApplyCatalogPresetToClips(targets, item);
              }}
              onPreviewCatalogPreset={setPreviewPreset}
              onPreviewSfx={(preset) => audioEngine.previewSfx(preset)}
              onPreviewRecordedSfx={handlePreviewRecordedSfx}
              onAddRecordedSfxToTimeline={handleAddRecordedSfxToTimeline}
              onAddSfxToTimeline={handleAddSfxToTimeline}
              onUpdateColorGrade={(clipId, colorGrade: ColorWheelGrade) =>
                updateClipById(clipId, (c) => ({ ...c, colorGrade }))
              }
              onUpdateColorGraph={handleUpdateColorGraph}
              onUpdateTrackData={(clipId, trackData: MotionTrackData) =>
                updateClipById(clipId, (c) => ({ ...c, trackData }))
              }
              onApplyCameraTrack={handleApplyCameraTrack}
              onApplyTrackToLayer={(sourceClipId, targetClipId) => {
                const src = clips.find((c) => c.id === sourceClipId);
                if (!src?.trackData) return;
                updateClipById(
                  targetClipId,
                  (target) =>
                    applyTrackPointsToTargetClip(target, src.trackData!.points),
                  true
                );
              }}
              onUpdateTrackAudio={handleUpdateTrackAudio}
              onToggleTrackFlag={handleToggleTrackFlag}
              onCreateCaptionClip={() => handleQuickAddLayer('caption')}
              onUpdateCaptions={(clipId, patch) =>
                updateClipById(clipId, (c) => ({
                  ...c,
                  captionProps: c.captionProps ? { ...c.captionProps, ...patch } : undefined,
                }))
              }
              onRunAiPrompt={handleRunAiPrompt}
              onApplySpeechCuts={handleApplySpeechCuts}
              onApplyPaperEdit={handleApplyPaperEdit}
              onApplyMotionCreatorCurve={handleApplyMotionCreatorCurve}
              panelWidth={panelLayout.project.w}
              onSwapDockPanels={undefined}
            />
          );

          const inspectorPanelId: StudioPanelId = selectedClip?.kind === 'text' || (!selectedClip && clips.some((clip) => clip.kind === 'text'))
            ? 'text'
            : selectedClip?.kind === 'shape' ? 'shape' : 'controls';
          const inspectorPanelTitle = inspectorPanelId === 'text'
            ? 'Editable Text Graphics'
            : inspectorPanelId === 'shape' ? 'Shape Controls' : 'Effect Controls';

          const inspectorNode = (
            <EffectControlsPanel
              key="inspector-panel"
              selectedClip={selectedClip}
              selectedClipIds={selectedClipIds}
              editableClipIds={(selectedClipIds.length > 1 ? selectedClipIds : selectedClip ? [selectedClip.id] : []).filter((id) => {
                const clip = clips.find((item) => item.id === id);
                const track = tracks.find((item) => item.id === clip?.trackId);
                return Boolean(clip && !clip.locked && !track?.locked);
              })}
              allClips={clips}
              onSelectClip={(clipId) => {
                setSelectedClipIds(clipId ? [clipId] : []);
                handleSelectClip(clipId);
              }}
              playheadTime={playheadTime}
              onSeek={handleSeek}
              onRequestFocus={() => focusPanel(inspectorPanelId)}
              onPreviewTextAnimation={(clipId) => {
                const target = clips.find((clip) => clip.id === clipId && clip.kind === 'text');
                if (!target) return;
                handleSeek(target.start);
                setIsPlaying(true);
              }}
              onApplyMotionPath={(targetClipId, sourcePathClipId) => {
                const source = clips.find((clip) => clip.id === sourcePathClipId);
                if (!source?.pathProps || source.pathProps.points.length < 2) return;
                const sourceTransform = evaluateClipTransform(source, playheadTime);
                const sourceScale = sourceTransform.scale / 100;
                const sourceRotation = sourceTransform.rotation * Math.PI / 180;
                const mapPathCoordinate = (x: number, y: number) => ({
                  x: sourceTransform.x + (x * sourceScale * Math.cos(sourceRotation) - y * sourceScale * Math.sin(sourceRotation)),
                  y: sourceTransform.y + (x * sourceScale * Math.sin(sourceRotation) + y * sourceScale * Math.cos(sourceRotation)),
                });
                updateClipById(targetClipId, (clip) => ({
                  ...clip,
                  motionPath: {
                    points: source.pathProps!.points.map((point) => {
                      const position = mapPathCoordinate(point.x, point.y);
                      const handleIn = point.handleInX !== undefined && point.handleInY !== undefined
                        ? mapPathCoordinate(point.handleInX, point.handleInY) : null;
                      const handleOut = point.handleOutX !== undefined && point.handleOutY !== undefined
                        ? mapPathCoordinate(point.handleOutX, point.handleOutY) : null;
                      return {
                        ...point,
                        ...position,
                        ...(handleIn ? { handleInX: handleIn.x, handleInY: handleIn.y } : {}),
                        ...(handleOut ? { handleOutX: handleOut.x, handleOutY: handleOut.y } : {}),
                      };
                    }),
                    closed: source.pathProps!.closed,
                    autoOrient: false,
                    sourceClipId: source.id,
                  },
                }), true);
              }}
              onClearMotionPath={(targetClipId) =>
                updateClipById(targetClipId, (clip) => ({ ...clip, motionPath: undefined }), true)
              }
              onSetMotionPathAutoOrient={(targetClipId, enabled) =>
                updateClipById(targetClipId, (clip) => clip.motionPath
                  ? { ...clip, motionPath: { ...clip.motionPath, autoOrient: enabled } }
                  : clip, true)
              }
              onUpdateProperty={handleUpdateProperty}
              onUpdateExpression={(clipId, prop, expr) =>
                updateClipById(clipId, (c) => {
                  const next = { ...(c.expressions ?? {}) };
                  if (expr === null) {
                    delete next[prop];
                  } else {
                    next[prop] = expr;
                  }
                  return { ...c, expressions: next };
                }, true)
              }
              onToggleStopwatch={handleToggleStopwatch}
              onToggleKeyframeAtPlayhead={handleToggleKeyframeAtPlayhead}
              onToggle3D={(clipId) =>
                updateClipById(clipId, (c) => ({ ...c, is3D: !c.is3D }), true)
              }
              onToggleLayerSwitch={handleToggleLayerSwitch}
              onSetParent={(clipId, parentId) =>
                updateClipById(
                  clipId,
                  (clip) => reparentClipPreservingWorldTransform(clip, parentId, clips, playheadTime),
                  true
                )
              }
              onResetTransform={handleResetTransform}
              onUpdateBlendMode={(clipId, blendMode: BlendMode) =>
                updateClipById(clipId, (c) => ({ ...c, blendMode }), true)
              }
              onUpdateTrackMatte={(clipId, trackMatte: TrackMatteMode, sourceClipId) =>
                updateClipById(clipId, (c) => ({
                  ...c,
                  trackMatte,
                  trackMatteSourceId: trackMatte === 'none' ? undefined : sourceClipId ?? undefined,
                }), true)
              }
              onUpdateSpeed={(clipId, patch) => {
                if (patch.speed !== undefined) handleSetClipsSpeed([clipId], patch.speed);
                if (patch.reversed !== undefined) updateClipById(clipId, (clip) => ({ ...clip, reversed: patch.reversed }), true);
              }}
              onUpdateSpeedRamp={(clipId, points) =>
                updateClipById(
                  clipId,
                  (clip) => ({
                    ...clip,
                    speedRamp: [...points]
                      .map((point) => ({ ...point, time: clamp(point.time, 0, clip.duration), speed: clamp(point.speed, 0.01, 100) }))
                      .sort((a, b) => a.time - b.time),
                  }),
                  true
                )
              }
              onFreezeFrame={handleFreezeFrameClip}
              onRippleDeleteClip={handleRippleDeleteClip}
              onUpdateTextProps={handleUpdateTextProps}
              onUpdateGraphicAssetColor={handleUpdateGraphicAssetColor}
              onUpdateShapeProps={(clipId, patch) =>
                updateClipById(clipId, (c) => ({
                  ...c,
                  shapeProps: c.shapeProps ? { ...c.shapeProps, ...patch } : undefined,
                }))
              }
              onUpdatePathProps={(clipId, patch) =>
                updateClipById(clipId, (c) => ({
                  ...c,
                  pathProps: c.pathProps ? { ...c.pathProps, ...patch } : undefined,
                }))
              }
              onUpdateSolidProps={(clipId, patch) =>
                updateClipById(clipId, (c) => ({
                  ...c,
                  solidProps: c.solidProps ? { ...c.solidProps, ...patch } : undefined,
                }))
              }
              onUpdateCameraProps={(clipId, patch) =>
                updateClipById(clipId, (c) => ({
                  ...c,
                  cameraProps: c.cameraProps ? { ...c.cameraProps, ...patch } : undefined,
                }))
              }
              onUpdateLightProps={(clipId, patch) =>
                updateClipById(clipId, (c) => ({
                  ...c,
                  lightProps: c.lightProps ? { ...c.lightProps, ...patch } : undefined,
                }))
              }
              onUpdateParticleProps={(clipId, patch) =>
                updateClipById(clipId, (c) => ({
                  ...c,
                  particleProps: c.particleProps ? { ...c.particleProps, ...patch } : undefined,
                }))
              }
              onUpdateVisualizerProps={(clipId, patch) =>
                updateClipById(clipId, (c) => ({
                  ...c,
                  visualizerProps: c.visualizerProps
                    ? { ...c.visualizerProps, ...patch }
                    : undefined,
                }))
              }
              onUpdateAudioProps={(clipId, patch) =>
                updateClipById(clipId, (c) => ({ ...c, ...patch }))
              }
              onToggleEffect={(clipId, effectId) =>
                updateClipById(
                  clipId,
                  (c) => ({
                    ...c,
                    effects: c.effects.map((fx) =>
                      fx.id === effectId ? { ...fx, enabled: !fx.enabled } : fx
                    ),
                  }),
                  true
                )
              }
              onUpdateEffectParam={handleUpdateEffectParam}
              onUpdateNativeOpenFx={(clipId, effectId, patch) => updateClipById(clipId, (clip) => ({
                ...clip,
                effects: clip.effects.map((effect) => effect.id === effectId && effect.nativeOpenFx
                  ? { ...effect, nativeOpenFx: { ...effect.nativeOpenFx, ...patch } }
                  : effect),
              }), true)}
              onUpdateEffectRange={(clipId, effectId, startTime, endTime) => updateClipById(clipId, (clip) => ({
                ...clip,
                effects: clip.effects.map((effect) => effect.id === effectId
                  ? { ...effect, startTime, endTime }
                  : effect),
              }), true)}
              onToggleEffectParamKeyframing={handleToggleEffectParamKeyframing}
              onToggleEffectParamKeyframeAtPlayhead={handleToggleEffectParamKeyframeAtPlayhead}
              onRemoveEffect={(clipId, effectId) =>
                updateClipById(
                  clipId,
                  (c) => ({
                    ...c,
                    effects: c.effects.filter((fx) => fx.id !== effectId),
                  }),
                  true
                )
              }
              onMoveEffect={handleMoveEffect}
              onResetEffect={handleResetEffect}
              onResetEffectParam={handleResetEffectParam}
              onUpdateMask={handleUpdateMaskCanvas}
              onClearRotoBrush={handleClearRotoBrush}
              onUpdateRotoBrush={handleUpdateRotoBrush}
              onPropagateRotoBrush={handlePropagateRotoBrush}
              onOpenGraphEditor={() => { setGraphEditorTarget(null); setGraphEditorOpen(true); }}
              onOpenFontBrowser={() => setLeftTab('fonts')}
              onOpenEffectsLibrary={() => setLeftTab('effects')}
              onDeleteClip={handleDeleteClip}
              panelWidth={panelLayout[selectedClip?.kind === 'text' ? 'text' : selectedClip?.kind === 'shape' ? 'shape' : 'controls'].w}
              isEffectEditable={!selectedClip?.locked && !tracks.find((track) => track.id === selectedClip?.trackId)?.locked}
              onSwapDockPanels={undefined}
            />
          );

          const getActualPanelId = (dockPanelId: DockPanelKey): StudioPanelId =>
            dockPanelId === 'inspector' ? inspectorPanelId : dockPanelId;
          const assignDockRect = (layout: StudioPanelLayout, dockPanelId: DockPanelKey, rect: PanelRect) => {
            if (dockPanelId === 'inspector') {
              layout.controls = rect;
              layout.text = rect;
              layout.shape = rect;
            } else {
              layout[dockPanelId] = rect;
            }
          };
          const getDockGroup = (dockPanelId: DockPanelKey) =>
            dockGroups.find((group) => group.panelIds.includes(dockPanelId)) ??
            { id: `dock-${dockPanelId}`, panelIds: [dockPanelId], activePanelId: dockPanelId };
          const dockTitle = (dockPanelId: DockPanelKey) => ({
            inspector: inspectorPanelTitle,
            project: 'Project · FX · SFX',
            preview: 'Preview Monitor',
            timeline: 'Timeline',
          })[dockPanelId];
          const getDockTabs = (dockPanelId: DockPanelKey) =>
            getDockGroup(dockPanelId).panelIds.map((id) => ({ id, title: dockTitle(id) }));
          const handleDockTabSelect = (dockPanelId: string) => {
            if (!DOCK_PANEL_KEYS.includes(dockPanelId as DockPanelKey)) return;
            const key = dockPanelId as DockPanelKey;
            focusDockPanel(key);
            focusPanel(getActualPanelId(key));
          };
          const handleGroupRectChange = (dockPanelId: DockPanelKey, rect: PanelRect) => {
            const group = getDockGroup(dockPanelId);
            setPanelLayout((previous) => {
              const next = { ...previous };
              group.panelIds.forEach((id) => assignDockRect(next, id, rect));
              return next;
            });
          };
          const handleDockPanelDrop = (sourceId: string, targetId: string, zone: DockDropZone) => {
            const source = sourceId as DockPanelKey;
            const target = targetId as DockPanelKey;
            if (!DOCK_PANEL_KEYS.includes(source) || !DOCK_PANEL_KEYS.includes(target) || source === target) return;
            const sourceGroup = getDockGroup(source);
            const targetGroup = getDockGroup(target);
            const targetRect = panelLayout[getActualPanelId(target)];
            const removeSource = (groups: DockTabGroup[]) => groups
              .map((group) => {
                const panelIds = group.panelIds.filter((id) => id !== source);
                const activePanelId = group.activePanelId === source ? (panelIds[0] ?? group.activePanelId) : group.activePanelId;
                return { ...group, panelIds, activePanelId };
              })
              .filter((group) => group.panelIds.length > 0);

            if (zone === 'center') {
              if (sourceGroup.id === targetGroup.id) {
                setDockGroups((previous) => previous.map((group) => {
                  if (group.id !== sourceGroup.id) return group;
                  const panelIds = group.panelIds.filter((id) => id !== source);
                  const targetIndex = panelIds.indexOf(target);
                  panelIds.splice(targetIndex < 0 ? panelIds.length : targetIndex + 1, 0, source);
                  return { ...group, panelIds, activePanelId: source };
                }));
                return;
              }
              setDockGroups((previous) => {
                const next = removeSource(previous);
                const targetIndex = next.findIndex((group) => group.panelIds.includes(target));
                if (targetIndex < 0) return previous;
                const targetGroupNext = next[targetIndex];
                next[targetIndex] = {
                  ...targetGroupNext,
                  panelIds: [...targetGroupNext.panelIds, source],
                  activePanelId: source,
                };
                return next;
              });
              setPanelLayout((previous) => {
                const next = { ...previous };
                assignDockRect(next, source, targetRect);
                return next;
              });
              return;
            }

            const gap = 6;
            let sourceRect: PanelRect;
            let remainingRect: PanelRect;
            if (zone === 'left' || zone === 'right') {
              const available = Math.max(80, targetRect.w - gap);
              const minSegment = Math.min(120, Math.floor(available / 2));
              const sourceW = Math.max(minSegment, Math.min(available - minSegment, Math.round(available * 0.32)));
              if (zone === 'left') {
                sourceRect = { ...targetRect, w: sourceW };
                remainingRect = { ...targetRect, x: targetRect.x + sourceW + gap, w: available - sourceW };
              } else {
                remainingRect = { ...targetRect, w: available - sourceW };
                sourceRect = { ...targetRect, x: targetRect.x + targetRect.w - sourceW, w: sourceW };
              }
            } else {
              const available = Math.max(80, targetRect.h - gap);
              const minSegment = Math.min(110, Math.floor(available / 2));
              const sourceH = Math.max(minSegment, Math.min(available - minSegment, Math.round(available * 0.32)));
              if (zone === 'top') {
                sourceRect = { ...targetRect, h: sourceH };
                remainingRect = { ...targetRect, y: targetRect.y + sourceH + gap, h: available - sourceH };
              } else {
                remainingRect = { ...targetRect, h: available - sourceH };
                sourceRect = { ...targetRect, y: targetRect.y + targetRect.h - sourceH, h: sourceH };
              }
            }

            const newGroup: DockTabGroup = {
              id: `dock-${source}-${Date.now().toString(36)}`,
              panelIds: [source],
              activePanelId: source,
            };
            setDockGroups((previous) => {
              const next = removeSource(previous);
              const targetIndex = next.findIndex((group) => group.panelIds.includes(target));
              if (targetIndex < 0) return previous;
              next[targetIndex] = { ...next[targetIndex], activePanelId: target };
              next.push(newGroup);
              return next;
            });
            setPanelLayout((previous) => {
              const next = { ...previous };
              targetGroup.panelIds.forEach((id) => {
                if (id !== source) assignDockRect(next, id, remainingRect);
              });
              assignDockRect(next, source, sourceRect);
              return next;
            });
          };
          const handleUndockPanelTab = (dockPanelId: string) => {
            if (!DOCK_PANEL_KEYS.includes(dockPanelId as DockPanelKey)) return;
            const key = dockPanelId as DockPanelKey;
            const group = getDockGroup(key);
            if (group.panelIds.length < 2) return;
            const stage = studioStageRef.current;
            const defaults = createDefaultPanelLayout(stage?.clientWidth, stage?.clientHeight);
            setDockGroups((previous) => {
              const remaining = previous
                .map((item) => {
                  if (item.id !== group.id) return item;
                  const panelIds = item.panelIds.filter((id) => id !== key);
                  const activePanelId = panelIds.includes(item.activePanelId) ? item.activePanelId : panelIds[0] ?? key;
                  return { ...item, panelIds, activePanelId };
                })
                .filter((item) => item.panelIds.length > 0);
              remaining.push({ id: `dock-${key}-${Date.now().toString(36)}`, panelIds: [key], activePanelId: key });
              return remaining;
            });
            const actual = getActualPanelId(key);
            setPanelLayout((previous) => {
              const next = { ...previous };
              assignDockRect(next, key, defaults[actual]);
              return next;
            });
          };
          const handleGroupReset = (dockPanelId: DockPanelKey) => {
            const group = getDockGroup(dockPanelId);
            const actual = getActualPanelId(dockPanelId);
            const stage = studioStageRef.current;
            const defaults = createDefaultPanelLayout(stage?.clientWidth, stage?.clientHeight);
            const rect = defaults[actual];
            setPanelLayout((previous) => {
              const next = { ...previous };
              group.panelIds.forEach((id) => assignDockRect(next, id, rect));
              return next;
            });
          };

          const inspectorGroup = getDockGroup('inspector');
          const projectGroup = getDockGroup('project');
          const previewGroup = getDockGroup('preview');
          const timelineGroup = getDockGroup('timeline');

          return (
            <>
              <DockablePanelFrame
                panelId={inspectorPanelId}
                title={inspectorPanelTitle}
                dockPanelId="inspector"
                tabs={getDockTabs('inspector')}
                activeDockPanelId={inspectorGroup.activePanelId}
                isDockTabActive={inspectorGroup.activePanelId === 'inspector'}
                onSelectDockTab={handleDockTabSelect}
                onDockPanelDrop={handleDockPanelDrop}
                onUndockDockPanel={handleUndockPanelTab}
                rect={panelLayout[inspectorPanelId]}
                zIndex={20 + panelZOrder.indexOf(inspectorPanelId)}
                onRectChange={(rect) => handleGroupRectChange('inspector', rect)}
                onFocus={() => { focusDockPanel('inspector'); focusPanel(inspectorPanelId); }}
                onReset={() => handleGroupReset('inspector')}
              >
                {inspectorNode}
              </DockablePanelFrame>
              <DockablePanelFrame
                panelId="project"
                title="Project · FX · SFX"
                dockPanelId="project"
                tabs={getDockTabs('project')}
                activeDockPanelId={projectGroup.activePanelId}
                isDockTabActive={projectGroup.activePanelId === 'project'}
                onSelectDockTab={handleDockTabSelect}
                onDockPanelDrop={handleDockPanelDrop}
                onUndockDockPanel={handleUndockPanelTab}
                rect={panelLayout.project}
                zIndex={20 + panelZOrder.indexOf('project')}
                onRectChange={(rect) => handleGroupRectChange('project', rect)}
                onFocus={() => { focusDockPanel('project'); focusPanel('project'); }}
                onReset={() => handleGroupReset('project')}
              >
                {dockNode}
              </DockablePanelFrame>
              <DockablePanelFrame
                panelId="preview"
                title="Preview Monitor"
                dockPanelId="preview"
                tabs={getDockTabs('preview')}
                activeDockPanelId={previewGroup.activePanelId}
                isDockTabActive={previewGroup.activePanelId === 'preview'}
                onSelectDockTab={handleDockTabSelect}
                onDockPanelDrop={handleDockPanelDrop}
                onUndockDockPanel={handleUndockPanelTab}
                rect={panelLayout.preview}
                zIndex={20 + panelZOrder.indexOf('preview')}
                onRectChange={(rect) => handleGroupRectChange('preview', rect)}
                onFocus={() => { focusDockPanel('preview'); focusPanel('preview'); }}
                onReset={() => handleGroupReset('preview')}
              >
              <ProgramMonitor
                composition={composition} tracks={tracks} clips={clips} sharedSceneDocument={sharedSceneDocument}
                sharedSceneSelectedObjectId={sharedSceneSelectedObjectId}
                onSharedSceneSelect={setSharedSceneSelectedObjectId}
                onSharedSceneDocumentChange={handleSharedSceneDocumentChange}
                pendingSvgAsset={pendingSvgMesh}
                onSvgAssetConsumed={handleSvgAssetConsumed}
                threeDPreviewRequest={threeDPreviewRequest}
                onOrbitViewChange={setExportOrbitView}
                onOrbitPreviewActiveChange={setIsOrbitPreviewActive}
                playheadTime={playheadTime}
                isPlaying={isPlaying} loopEnabled={loopEnabled} selectedClipId={selectedClipId}
                tool={tool} mediaCache={mediaCache} previewPreset={previewPreset}
                viewLayout={viewLayout} onChangeViewLayout={setViewLayout}
                onTogglePlay={() => setIsPlaying((p) => !p)} onSeek={handleSeek}
                onStepFrame={handleStepFrame} onToggleLoop={() => setLoopEnabled((l) => !l)}
                onSelectClip={handleSelectClip} onMoveClipCanvas={handleMoveClipCanvas}
                onSetClip3D={(clipId, enabled) => updateClipById(clipId, (clip) => ({ ...clip, is3D: enabled }), true)}
                onSetAnchorCanvas={handleSetAnchorCanvas} onTransformClipCanvas={handleUpdateClipTransform}
                onResizeShapeCanvas={handleResizeShapeCanvas} onUpdateMaskCanvas={handleUpdateMaskCanvas}
                onRotoBrushSelect={handleRotoBrushSelect}
                rotoAiStatus={rotoAiStatus}
                onInstallTemporalRoto={handleInstallTemporalRoto}
                onUpdatePaintStroke={handleUpdatePaintStroke}
                onCreatePathClip={handleCreatePathClip}
                onBeginMotionPathEdit={() => {
                  setPast((previous) => [...previous.slice(-29), { tracks, clips }]);
                  setFuture([]);
                }}
                onUpdateMotionPath={(clipId, points) =>
                  updateClipById(clipId, (clip) => clip.motionPath
                    ? { ...clip, motionPath: { ...clip.motionPath, points } }
                    : clip)
                }
                onUpdateComposition={(patch) => setComposition((prev) => ({ ...prev, ...patch }))}
                selectionIds={selectedClipIds.length > 1 && selectedClipId && selectedClipIds.includes(selectedClipId) ? selectedClipIds : selectedClipId ? [selectedClipId] : []}
                onUpdateTextProps={handleUpdateTextProps}
                onAlignLayers={handleAlignPreviewLayers}
                onRecordSelectedPose={handleRecordSelectedPose}
              />
              </DockablePanelFrame>
              <DockablePanelFrame
                panelId="timeline"
                title="Timeline · Audio Gain / Keyframes"
                dockPanelId="timeline"
                tabs={getDockTabs('timeline')}
                activeDockPanelId={timelineGroup.activePanelId}
                isDockTabActive={timelineGroup.activePanelId === 'timeline'}
                onSelectDockTab={handleDockTabSelect}
                onDockPanelDrop={handleDockPanelDrop}
                onUndockDockPanel={handleUndockPanelTab}
                rect={panelLayout.timeline}
                zIndex={20 + panelZOrder.indexOf('timeline')}
                onRectChange={(rect) => handleGroupRectChange('timeline', rect)}
                onFocus={() => { focusDockPanel('timeline'); focusPanel('timeline'); }}
                onReset={() => handleGroupReset('timeline')}
              >
        <TimelinePanel
          composition={composition}
          sharedSceneDocument={sharedSceneDocument}
          sharedSceneSelectedObjectId={sharedSceneSelectedObjectId}
          onSharedSceneSelect={setSharedSceneSelectedObjectId}
          onSharedSceneDocumentChange={handleSharedSceneDocumentChange}
          tracks={tracks}
          clips={clips}
          playheadTime={playheadTime}
          isPlaying={isPlaying}
          selectedClipId={selectedClipId}
          selectionIds={selectedClipIds}
          tool={tool}
          onChangeTool={setTool}
          snapEnabled={snapEnabled}
          markers={markers}
          workArea={workArea}
          onAddMarker={handleAddMarker}
          onRemoveMarker={(id) =>
            setMarkers((prev) => prev.filter((m) => m.id !== id))
          }
          onSetWorkArea={handleSetWorkArea}
          onToggleWorkArea={() =>
            setWorkArea((w) => ({ ...w, enabled: !w.enabled }))
          }
          onSeek={handleSeek}
          onSelectClip={handleSelectClip}
          onRenameClip={handleRenameClip}
          onRenameTrack={handleRenameTrack}
          onSelectionChange={setSelectedClipIds}
          onMoveClip={handleMoveClip}
          onMoveClips={handleMoveClips}
          onDeleteClips={handleDeleteClips}
          onCopyClips={handleCopyTimelineClips}
          onPasteClips={handlePasteTimelineClips}
          canPasteClips={timelineClipClipboard.length > 0}
          onSetClipSpeed={handleSetClipsSpeed}
          onUpdateSpeedRamp={(clipId, points) =>
            updateClipById(clipId, (clip) => ({ ...clip, speedRamp: [...points] }), true)
          }
          onAddLayer={handleQuickAddLayer}
          onNestSelection={handleNestClips}
          onOpenPrecomp={handleOpenPrecomp}
          onTrimClip={handleTrimClip}
          onRippleTrim={handleRippleTrim}
          onRollingTrim={handleRollingTrim}
          onSlipClip={handleSlipClip}
          onSlideClip={handleSlideClip}
          onSplitClip={handleSplitClip}
          onRippleDeleteClip={handleRippleDeleteClip}
          onDeleteGap={handleRippleDeleteGap}
          onToggleTrackFlag={handleToggleTrackFlag}
          onToggleLayerSwitch={handleToggleLayerSwitch}
          onAddTrack={handleAddTrack}
          onDropAssetOnTrack={(assetId, trackId, time) => {
            const asset = assets.find((a) => a.id === assetId);
            if (asset) insertAssetToTimeline(asset, trackId, time);
          }}
          onDropAssetsOnTrack={handleDropAssetsOnTrack}
          onDropEffect={(clipId, effectType) => {
            handleSelectClip(clipId);
            setSelectedClipIds([clipId]);
            handleAddEffect(clipId, effectType);
            focusControlsPanel();
          }}
          onDropEffectToSelection={(clipIds, effectType) => {
            const targetId = clipIds[clipIds.length - 1] ?? null;
            if (targetId) handleSelectClip(targetId);
            setSelectedClipIds(clipIds);
            handleAddEffectToClips(clipIds, effectType);
            focusControlsPanel();
          }}
          onDropPreset={(clipId, item) => handleApplyCatalogPreset(item, clipId)}
          onDropPresetToSelection={handleApplyCatalogPresetToClips}
          onDropTransitionAtEditPoint={(incomingClipId, item) => handleAttachTransitionsAtEditPoint([incomingClipId], item)}
          onSetTransitionAtEditPoint={handleSetTransitionAtEditPoint}
          onMoveKeyframe={handleMoveKeyframe}
          onSetKeyframeAtTime={handleSetTimelineKeyframeAtTime}
          onUpdateTrackAudio={handleUpdateTrackAudio}
          onDeleteKeyframe={handleDeleteKeyframe}
          onDeleteKeyframes={handleDeleteKeyframes}
          onUpdateTextProps={handleUpdateTextProps}
          onOpenGraphEditor={(clipId, property, keyframeId) => {
            if (!clips.some((clip) => clip.id === clipId)) return;
            setSelectedClipId(clipId);
            setSelectedClipIds([clipId]);
            setGraphEditorTarget({ property, keyframeId });
            setGraphEditorOpen(true);
          }}
          onPasteKeyframes={handlePasteTimelineKeyframes}
          onAddVoiceover={handleAddVoiceoverFile}
          onUpdateKeyframeEasing={(clipId, prop, kfId, easing: EasingType) =>
            updateClipById(
              clipId,
              (c) => updateKeyframeEasing(c, prop, kfId, easing),
              true
            )
          }
          panelHeight={Math.max(140, panelLayout.timeline.h - 28)}
          revealAnimatedPropertiesShortcut={shortcutBindings.revealAnimatedProperties}
      />
              </DockablePanelFrame>
            </>
          );
        })()}
</main>
      <footer
        aria-label="Application footer"
        className="kinetix-app-footer relative h-7 shrink-0 flex items-center justify-center border-t border-[#344052] bg-gradient-to-r from-[#11151B] via-[#1A2029] to-[#11151B] text-[10px] tracking-[0.12em] text-[#A6B2C4] shadow-[0_-5px_18px_rgba(0,0,0,0.18)] select-none"
      >
        <span>Developer: <strong className="font-semibold text-[#C7CBD3]">NTech</strong></span>
      </footer>

      <SequenceSetupModal
        isOpen={sequenceSetupOpen}
        initialValue={composition}
        mode={sequenceSetupMode}
        hasRestorableProject={hasRestorableProject}
        onClose={() => setSequenceSetupOpen(false)}
        onOpenProject={() => { setSequenceSetupOpen(false); setProjectManagerOpen(true); }}
        onCreate={sequenceSetupMode === 'edit' ? handleUpdateSequenceSettings : handleCreateSequence}
      />

      <BezierGraphEditorModal
        isOpen={graphEditorOpen}
        clip={selectedClip}
        initialProperty={graphEditorTarget?.property}
        initialKeyframeId={graphEditorTarget?.keyframeId}
        onClose={() => { setGraphEditorOpen(false); setGraphEditorTarget(null); }}
        onApplyCurveToProperty={handleApplyCurveToProperty}
        onCreateDefaultCurveKeyframes={handleCreateDefaultCurveKeyframes}
      />

      <ExportModal
        isOpen={exportOpen}
        onClose={() => setExportOpen(false)}
        composition={composition}
        tracks={tracks}
        clips={clips}
        assets={assets}
        sharedSceneDocument={sharedSceneDocument}
        orbitView={exportOrbitView}
        orbitViewActive={isOrbitPreviewActive}
        mediaCache={mediaCache}
        playheadTime={playheadTime}
        selectedClipId={selectedClipId}
        onSaveProjectFile={handleSaveProjectFileForRender}
        onRenderAdded={(asset) => {
          setAssets((previous) => [asset, ...previous.filter((item) => item.id !== asset.id)]);
          setLeftTab('bin');
          setSaveBadgeText('Rendered video added to Project Bin');
          window.setTimeout(() => setSaveBadgeText(null), 3000);
        }}
      />

      <ProjectManagerModal
        isOpen={projectManagerOpen}
        currentProjectId={currentProjectId}
        currentProjectName={currentProjectName}
        onClose={() => setProjectManagerOpen(false)}
        onNewProject={handleNewEmptyProject}
        onSaveAs={handleSaveProjectAs}
        onOpenProject={handleOpenLibraryProject}
        onRecoverProject={handleRecoverProject}
      />

      <AudioStudio
        isOpen={audioStudioOpen}
        initialAudioSources={audioStudioSources}
        onClose={() => setAudioStudioOpen(false)}
        onSendToKinetix={handleAudioStudioMixReturn}
        onSendStemsToKinetix={handleAudioStudioStemsReturn}
      />

      <WorkspaceManagerModal
        isOpen={workspaceManagerOpen}
        current={{ workspace, leftTab, viewLayout, panelLayout }}
        profiles={savedWorkspaceProfiles}
        onSave={handleSaveWorkspaceProfile}
        onApply={handleApplyWorkspaceProfile}
        onDelete={(id) => setSavedWorkspaceProfiles((previous) => previous.filter((profile) => profile.id !== id))}
        onImport={handleImportWorkspaceProfiles}
        onClose={() => setWorkspaceManagerOpen(false)}
      />

      <ShortcutsModal
        isOpen={shortcutsOpen}
        bindings={shortcutBindings}
        onChangeBinding={handleChangeShortcutBinding}
        onResetBindings={handleResetShortcutBindings}
        onClose={() => setShortcutsOpen(false)}
      />

      {extensionsOpen && (
        <ExtensionsManager
          startWithInstall={extensionsStartInstall}
          onClose={() => setExtensionsOpen(false)}
          onApiCall={handleExtensionApiCall}
        />
      )}
      {nMotionOpen && (
        <NMotionPanel
          selectedClip={selectedClip}
          selectedClipIds={selectedClipIds}
          applicableLayerCount={(selectedClipIds.length ? selectedClipIds : selectedClip ? [selectedClip.id] : []).filter((id) => {
            const clip = clips.find((item) => item.id === id);
            const track = tracks.find((item) => item.id === clip?.trackId);
            return Boolean(clip && clip.kind !== 'audio' && !clip.locked && !track?.locked);
          }).length}
          onApplyPreset={(item) => {
            const targets = selectedClipIds.length > 1 ? selectedClipIds : selectedClip ? [selectedClip.id] : [];
            handleApplyCatalogPresetToClips(targets, item);
          }}
          onPreviewPreset={setPreviewPreset}
          onClose={() => { setNMotionOpen(false); setPreviewPreset(null); }}
        />
      )}
    </div>
  );
}
