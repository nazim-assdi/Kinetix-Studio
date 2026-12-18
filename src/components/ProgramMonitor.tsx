import React, { useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  ChevronLeft,
  ChevronRight,
  Repeat,
  Grid,
  Scan,
  Box,
  Columns2,
  Rows2,
  LayoutGrid,
  Square,
  Check,
  X,
  Diamond,
  ZoomIn,
  ZoomOut,
  Sun,
} from 'lucide-react';
import {
  CompositionSettings,
  LayerMask,
  PathPoint,
  PaintStroke,
  RotoAiMode,
  RotoBrushSeed,
  TimelineClip,
  TimelineTrack,
  TextLayerProps,
  MotionPresetItem,
  ToolMode,
  ViewLayoutMode,
  ViewportCameraAngle,
  ViewportOrbitState,
} from '../types/editor';
import { formatTimecode } from '../engine/timecode';
import { buildCanvasFontShorthand, ensureCanvasTextFontLoaded } from '../engine/textFonts';
import { evaluateClipMask, evaluateClipTransform, getClipLocalTime, getClipSourceElapsedTime, getClipSpeedAtLocalTime } from '../engine/keyframes';
import { applyMotionPresetToClip } from '../data/motionPresets';
import { applyCatalogMotionVariant, buildCatalogColorGrade } from '../engine/catalogVariants';
import { createCatalogPreviewClips } from '../engine/catalogPreview';
import { DAVINCI_LUTS } from '../data/megaCatalog';
import { createEffectInstance } from '../engine/timelineOps';
import { createTimelineTransition, resolveTransitionPairForClip } from '../engine/transitions';
import {
  computeAnchorScreenCenter,
  projectLayerPointThroughCamera,
  projectLayerThroughCamera,
  resolveCameraViewState,
  resolveWorldTransform,
  quaternionFromEuler,
  rotateVector3,
} from '../engine/math3d';
import {
  MediaCache,
  getFittedMediaSize,
  renderCompositionFrame,
} from '../renderer/canvasRenderer';
import type { HdrPrimaries, HdrTimelineCompositor } from '../renderer/hdrTimelineCompositor';
import { KINETIX_DEFAULT_ORBIT_VIEW } from '../engine/scene3dViewportProfile';
import {
  createHdrTimelineCompositor,
  linearFloat32ToSrgb8Display,
  srgb8ToLinearFloat32,
} from '../renderer/hdrTimelineCompositor';
import { Timeline3DViewport } from './Timeline3DViewport';
import { getPreviewHitTestOrder } from '../engine/previewInteraction';


function pointInProjectedQuad(
  x: number,
  y: number,
  vertices: { x: number; y: number }[]
): boolean {
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const a = vertices[i];
    const b = vertices[j];
    const crosses = (a.y > y) !== (b.y > y) &&
      x < ((b.x - a.x) * (y - a.y)) / ((b.y - a.y) || 0.000001) + a.x;
    if (crosses) inside = !inside;
  }
  return inside;
}

function getTextLayerFrameSize(textProps: NonNullable<TimelineClip['textProps']>): { width: number; height: number } {
  const measurementCanvas = document.createElement('canvas');
  const context = measurementCanvas.getContext('2d');
  const lines = textProps.text.split(/\r?\n/);
  const leading = Math.max(1, Math.min(1200, textProps.lineHeight ?? textProps.fontSize * 1.22));
  const padding = Math.max(0, Math.min(500, textProps.backgroundPadding ?? 16));
  const pathRadius = Math.max(80, Math.min(1200, textProps.textPathRadius ?? 360));
  const pathAmplitude = Math.max(0, Math.min(240, textProps.textPathAmplitude ?? 24));
  const font = buildCanvasFontShorthand(textProps.fontFamily ?? 'Plus Jakarta Sans', textProps.fontWeight, textProps.fontSize, textProps.fontStyle ?? 'normal');
  if (!context) {
    const width = Math.max(120, ...lines.map((line) => line.length * textProps.fontSize * 0.65)) + padding * 2;
    return { width, height: Math.max(48, lines.length * leading + padding * 2) };
  }
  context.font = font;
  if ('letterSpacing' in context) {
    (context as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = textProps.letterSpacing + 'px';
  }
  const widestLine = Math.max(0, ...lines.map((line) => context.measureText(line).width));
  const width = Math.max(120, widestLine + padding * 2);
  const pathSagitta = textProps.textPathMode === 'arc-up' || textProps.textPathMode === 'arc-down'
    ? pathRadius * (1 - Math.cos(Math.min(1.45, widestLine / (2 * pathRadius))))
    : textProps.textPathMode === 'wave' ? pathAmplitude * 2 : 0;
  return { width, height: Math.max(48, lines.length * leading + padding * 2 + pathSagitta) };
}

function getCompositionCanvasPoint(event: React.PointerEvent<HTMLCanvasElement>, canvas: HTMLCanvasElement, width: number, height: number, overflow = 0) {
  const rect = canvas.getBoundingClientRect();
  const stageWidth = width + overflow * 2;
  const stageHeight = height + overflow * 2;
  const fitScale = Math.max(0.0001, Math.min(rect.width / stageWidth, rect.height / stageHeight));
  const offsetX = (rect.width - stageWidth * fitScale) / 2;
  const offsetY = (rect.height - stageHeight * fitScale) / 2;
  return {
    x: (event.clientX - rect.left - offsetX) / fitScale - overflow,
    y: (event.clientY - rect.top - offsetY) / fitScale - overflow,
    scaleX: 1 / fitScale,
    scaleY: 1 / fitScale,
  };
}



type OrbitRotationAxis = 'x' | 'y' | 'z';

function projectOrbitGizmoPoint(
  point: { x: number; y: number; z: number },
  orbit: ViewportOrbitState,
  width: number,
  height: number,
) {
  const yaw = (orbit.yaw * Math.PI) / 180;
  const pitch = (Math.max(-82, Math.min(82, orbit.pitch)) * Math.PI) / 180;
  const dx = point.x - orbit.panX;
  const dy = point.y - orbit.panY;
  const yawX = dx * Math.cos(yaw) - point.z * Math.sin(yaw);
  const yawZ = dx * Math.sin(yaw) + point.z * Math.cos(yaw);
  const pitchY = dy * Math.cos(pitch) - yawZ * Math.sin(pitch);
  const pitchZ = dy * Math.sin(pitch) + yawZ * Math.cos(pitch);
  const cameraDistance = 2400;
  const perspective = cameraDistance / Math.max(420, cameraDistance + pitchZ);
  const orbitScale = 0.42 * Math.max(0.2, Math.min(15, orbit.zoom)) * perspective;
  return { x: width / 2 + yawX * orbitScale, y: height / 2 + pitchY * orbitScale };
}

function getOrbitRotationRings(
  world: ReturnType<typeof resolveWorldTransform>,
  orbit: ViewportOrbitState,
  width: number,
  height: number,
) {
  const orientation = world.orientation ?? quaternionFromEuler(world.rotationX, world.rotationY, world.rotation);
  const anchorOffset = rotateVector3({ x: 0, y: 0, z: -(world.anchorZ ?? 0) }, orientation);
  const origin = {
    x: world.x + anchorOffset.x,
    y: world.y + anchorOffset.y,
    z: world.z + anchorOffset.z,
  };
  const axisX = rotateVector3({ x: 1, y: 0, z: 0 }, orientation);
  const axisY = rotateVector3({ x: 0, y: 1, z: 0 }, orientation);
  const axisZ = rotateVector3({ x: 0, y: 0, z: 1 }, orientation);
  const ringDefs = [
    { axis: 'x' as const, u: axisY, v: axisZ },
    { axis: 'y' as const, u: axisZ, v: axisX },
    { axis: 'z' as const, u: axisX, v: axisY },
  ];
  const center = projectOrbitGizmoPoint(origin, orbit, width, height);
  return ringDefs.map((ring) => ({
    axis: ring.axis,
    center,
    points: Array.from({ length: 73 }, (_, step) => {
      const theta = (step / 72) * Math.PI * 2;
      return projectOrbitGizmoPoint({
        x: origin.x + (ring.u.x * Math.cos(theta) + ring.v.x * Math.sin(theta)) * 104,
        y: origin.y + (ring.u.y * Math.cos(theta) + ring.v.y * Math.sin(theta)) * 104,
        z: origin.z + (ring.u.z * Math.cos(theta) + ring.v.z * Math.sin(theta)) * 104,
      }, orbit, width, height);
    }),
  }));
}

function distanceToPreviewSegment(
  point: { x: number; y: number },
  start: { x: number; y: number },
  end: { x: number; y: number },
) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq <= 0.0001 ? 0 : Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSq));
  return Math.hypot(point.x - (start.x + dx * t), point.y - (start.y + dy * t));
}

interface ProgramMonitorProps {
  composition: CompositionSettings;
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  sharedSceneDocument?: string;
  sharedSceneSelectedObjectId?: string | null;
  onSharedSceneSelect?: (id: string | null) => void;
  onSharedSceneDocumentChange?: (document: string) => void;
  pendingSvgAsset?: { name: string; markup: string; depth: number; bevel: number; requestId: number } | null;
  onSvgAssetConsumed?: (requestId: number) => void;
  threeDPreviewRequest?: number;
  onOrbitViewChange?: (orbit: ViewportOrbitState) => void;
  onOrbitPreviewActiveChange?: (active: boolean) => void;
  playheadTime: number;
  isPlaying: boolean;
  loopEnabled: boolean;
  selectedClipId: string | null;
  selectionIds?: string[];
  tool: ToolMode;
  mediaCache: MediaCache;
  previewPreset: MotionPresetItem | null;
  viewLayout: ViewLayoutMode;
  onChangeViewLayout: (layout: ViewLayoutMode) => void;
  onTogglePlay: () => void;
  onSeek: (t: number) => void;
  onStepFrame: (dir: -1 | 1) => void;
  onToggleLoop: () => void;
  onSelectClip: (clipId: string | null) => void;
  onMoveClipCanvas: (clipId: string, x: number, y: number, z?: number) => void;
  onSetClip3D: (clipId: string, enabled: boolean) => void;
  onSetAnchorCanvas: (clipId: string, anchorX: number, anchorY: number) => void;
  onTransformClipCanvas: (clipId: string, patch: { scale?: number; scaleX?: number; scaleY?: number; scaleZ?: number; rotation?: number; rotationX?: number; rotationY?: number }) => void;
  onResizeShapeCanvas: (clipId: string, width: number, height: number) => void;
  onUpdateMaskCanvas: (clipId: string, mask: LayerMask) => void;
  onRotoBrushSelect?: (clipId: string, seeds: RotoBrushSeed[], action: 'new' | 'add' | 'subtract', playheadTime: number, aiMode: RotoAiMode) => void;
  rotoAiStatus?: string;
  onInstallTemporalRoto?: () => Promise<void>;
  onUpdatePaintStroke?: (clipId: string, stroke: PaintStroke, final: boolean) => void;
  onCreatePathClip: (points: PathPoint[], closed: boolean) => void;
  onBeginMotionPathEdit?: (clipId: string) => void;
  onUpdateMotionPath?: (clipId: string, points: PathPoint[]) => void;
  onUpdateComposition?: (patch: Partial<CompositionSettings>) => void;
  onUpdateTextProps?: (clipId: string, patch: Partial<TextLayerProps>) => void;
  onAlignLayers?: (clipIds: string[], alignment: 'left' | 'center-x' | 'right' | 'top' | 'center-y' | 'bottom') => void;
  onRecordSelectedPose?: (clipId: string) => void;
}

interface ViewportSlotProps {
  angle: ViewportCameraAngle;
  tool: ToolMode;
  composition: CompositionSettings;
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  sharedSceneDocument?: string;
  sharedSceneSelectedObjectId?: string | null;
  onSharedSceneSelect?: (id: string | null) => void;
  onSharedSceneDocumentChange?: (document: string) => void;
  pendingSvgAsset?: { name: string; markup: string; depth: number; bevel: number; requestId: number } | null;
  onSvgAssetConsumed?: (requestId: number) => void;
  playheadTime: number;
  selectedClipId: string | null;
  showSafeMargins: boolean;
  showTransparencyGrid: boolean;
  showWireframes: boolean;
  penDraftPoints: PathPoint[];
  isPlaying: boolean;
  mediaCache: MediaCache;
  renderTick: number;
  onMediaLoaded: () => void;
  zoomLevel: number;
  renderScale: number;
  viewportOrbit: ViewportOrbitState;
  previewOverflow: number;
  hdrCompositor: HdrTimelineCompositor | null;
  hdrPreviewEnabled: boolean;
  hdrExposureStops: number;
  hdrPrimaries: HdrPrimaries;
  onPointerDown?: (e: React.PointerEvent<HTMLCanvasElement>, canvas: HTMLCanvasElement, angle: ViewportCameraAngle) => void;
  onPointerMove?: (e: React.PointerEvent<HTMLCanvasElement>, canvas: HTMLCanvasElement, angle: ViewportCameraAngle) => void;
  onPointerUp?: (e: React.PointerEvent<HTMLCanvasElement>, canvas: HTMLCanvasElement, angle: ViewportCameraAngle) => void;
  onDoubleClick?: (e: React.MouseEvent<HTMLCanvasElement>, canvas: HTMLCanvasElement, angle: ViewportCameraAngle) => void;
}

const ViewportCanvasSlot: React.FC<ViewportSlotProps> = ({
  angle,
  composition,
  tracks,
  clips,
  sharedSceneDocument = '',
  sharedSceneSelectedObjectId = null,
  onSharedSceneSelect,
  onSharedSceneDocumentChange,
  pendingSvgAsset,
  onSvgAssetConsumed,
  playheadTime,
  selectedClipId,
  showSafeMargins,
  showTransparencyGrid,
  showWireframes,
  penDraftPoints,
  tool,
  isPlaying,
  mediaCache,
  renderTick,
  onMediaLoaded,
  zoomLevel,
  renderScale,
  viewportOrbit,
  previewOverflow,
  hdrCompositor,
  hdrPreviewEnabled,
  hdrExposureStops,
  hdrPrimaries,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onDoubleClick,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hdrRenderTicket = useRef(0);
  const scaledPreviewOverflow = previewOverflow * Math.min(100, zoomLevel) / 100;
  const playbackRenderScale = isPlaying ? Math.min(renderScale, 0.72) : renderScale;

  useEffect(() => {
    if (angle === 'orbit') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ticket = ++hdrRenderTicket.current;
    renderCompositionFrame({
      canvas,
      composition,
      tracks,
      clips,
      playheadTime,
      selectedClipId,
      showSafeMargins: angle === 'active' ? showSafeMargins : false,
      showTransparencyGrid: angle === 'active' ? showTransparencyGrid : false,
      showWireframes,
      cameraAngle: angle,
      penDraftPoints: angle === 'active' ? penDraftPoints : [],
      isPlaying,
      mediaCache,
      onMediaLoaded,
      drawGizmo: angle === 'active',
      activeTool: tool,
      renderScale: playbackRenderScale,
      viewportOrbit,
      motionBlurEnabled: angle === 'active',
      motionBlurAngle: 180,
      motionBlurSamples: 4,
      previewOverflow: angle === 'active' ? previewOverflow : 0,
    });

    // The existing editor renderer produces an 8-bit sRGB preview. This opt-in
    // finishing pass promotes the composed frame to scene-linear Float32 and
    // runs the HDR math on WebGPU when available, with the CPU fallback.
    if (angle === 'active' && hdrPreviewEnabled && hdrCompositor && !isPlaying) {
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (context) {
        try {
          const frame = context.getImageData(0, 0, canvas.width, canvas.height);
          const baseLinear = srgb8ToLinearFloat32(frame.data);
          const transparent = new Float32Array(baseLinear.length);
          void hdrCompositor.composite(baseLinear, transparent, canvas.width, canvas.height, {
            exposureStops: hdrExposureStops,
            primaries: hdrPrimaries,
          }).then((graded) => {
            if (hdrRenderTicket.current !== ticket || !canvas.isConnected) return;
            const current = canvas.getContext('2d', { willReadFrequently: true });
            if (!current || canvas.width !== frame.width || canvas.height !== frame.height) return;
            const displayPixels = new Uint8ClampedArray(frame.data.length);
            displayPixels.set(linearFloat32ToSrgb8Display(graded));
            current.putImageData(new ImageData(displayPixels, frame.width, frame.height), 0, 0);
          }).catch((error) => {
            console.warn('HDR Float32 viewport finishing failed:', error);
          });
        } catch (error) {
          console.warn('HDR Float32 viewport frame could not be staged:', error);
        }
      }
    }
  }, [
    angle,
    composition,
    tracks,
    clips,
    playheadTime,
    selectedClipId,
    showSafeMargins,
    showTransparencyGrid,
    showWireframes,
    penDraftPoints,
    tool,
    isPlaying,
    mediaCache,
    renderTick,
    onMediaLoaded,
    renderScale,
    viewportOrbit,
    previewOverflow,
    hdrCompositor,
    hdrPreviewEnabled,
    hdrExposureStops,
    hdrPrimaries,
  ]);

  if (angle === 'orbit') {
    return (
      <Timeline3DViewport
        composition={composition}
        tracks={tracks}
        clips={clips}
        sharedSceneDocument={sharedSceneDocument}
        sharedSceneSelectedObjectId={sharedSceneSelectedObjectId}
        onSharedSceneSelect={onSharedSceneSelect}
        onSharedSceneDocumentChange={onSharedSceneDocumentChange}
        pendingSvgAsset={pendingSvgAsset}
        onSvgAssetConsumed={onSvgAssetConsumed}
        playheadTime={playheadTime}
        isPlaying={isPlaying}
        selectedClipId={selectedClipId}
        mediaCache={mediaCache}
        renderTick={renderTick}
        zoomLevel={zoomLevel}
        orbit={viewportOrbit}
        onMediaLoaded={onMediaLoaded}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
      />
    );
  }

  return (
    <canvas
      ref={canvasRef}
      data-testid={angle === 'active' ? 'composition-canvas' : `viewport-${angle}`}
      onPointerDown={(e) => canvasRef.current && onPointerDown?.(e, canvasRef.current, angle)}
      onDoubleClick={(e) => canvasRef.current && onDoubleClick?.(e, canvasRef.current, angle)}
      onPointerMove={(e) => canvasRef.current && onPointerMove?.(e, canvasRef.current, angle)}
      onPointerUp={(e) => canvasRef.current && onPointerUp?.(e, canvasRef.current, angle)}
      onPointerCancel={(e) => canvasRef.current && onPointerUp?.(e, canvasRef.current, angle)}
      style={{
        width: `calc(${Math.min(100, zoomLevel)}% + ${scaledPreviewOverflow * 2}px)`,
        height: `calc(${Math.min(100, zoomLevel)}% + ${scaledPreviewOverflow * 2}px)`,
        flex: 'none',
        objectFit: 'contain',
        touchAction: 'none',
        userSelect: 'none',
      }}
      className={`object-contain block max-w-none max-h-none ${tool === 'hand' ? 'cursor-grab' : tool === 'pen' || tool === 'pin' || tool === 'mask' || tool === 'roto' || tool === 'brush' || tool === 'clone' || tool === 'eraser' ? 'cursor-crosshair' : 'cursor-default'}`}
    />
  );
};

export const ProgramMonitor: React.FC<ProgramMonitorProps> = ({
  composition,
  tracks,
  clips,
  sharedSceneDocument = '',
  sharedSceneSelectedObjectId = null,
  onSharedSceneSelect,
  onSharedSceneDocumentChange,
  pendingSvgAsset,
  onSvgAssetConsumed,
  threeDPreviewRequest = 0,
  playheadTime,
  isPlaying,
  loopEnabled,
  selectedClipId,
  selectionIds = [],
  tool,
  mediaCache,
  previewPreset,
  viewLayout,
  onChangeViewLayout,
  onTogglePlay,
  onSeek,
  onStepFrame,
  onToggleLoop,
  onSelectClip,
  onMoveClipCanvas,
  onSetClip3D,
  onSetAnchorCanvas,
  onTransformClipCanvas,
  onResizeShapeCanvas,
  onUpdateMaskCanvas,
  onRotoBrushSelect,
  rotoAiStatus,
  onInstallTemporalRoto,
  onUpdatePaintStroke,
  onCreatePathClip,
  onBeginMotionPathEdit,
  onUpdateMotionPath,
  onUpdateComposition,
  onUpdateTextProps,
  onAlignLayers,
  onRecordSelectedPose,
  onOrbitViewChange,
  onOrbitPreviewActiveChange,
}) => {
  // The sequence duration may be shorter than the longest placed timeline clip.
  // Playback, transport controls and the ruler must share the same true timeline end.
  const timelineEndTime = clips.reduce(
    (end, clip) => Math.max(end, clip.start + clip.duration),
    Math.max(0, composition.duration)
  );
  const monitorRef = useRef<HTMLElement | null>(null);
  const previewTextEditHitRef = useRef<{
    clipId: string; pointerCenterX: number; pointerCenterY: number; baseWidth: number; baseHeight: number;
    scaleX: number; scaleY: number; rotationRad: number;
  } | null>(null);
  const inlineTextEditFinishGuardRef = useRef(false);
  const [inlineTextEditor, setInlineTextEditor] = useState<{
    clipId: string; value: string; left: number; top: number; width: number; height: number;
    fontSize: number; fontFamily: string; color: string; fontWeight: number; rotation: number;
  } | null>(null);
  const alignmentTargetIds = (selectionIds.length ? selectionIds : selectedClipId ? [selectedClipId] : [])
    .filter((id, index, ids) => ids.indexOf(id) === index)
    .filter((id) => {
      const clip = clips.find((item) => item.id === id);
      return Boolean(clip && !['audio', 'camera', 'light', 'adjustment', 'null', 'file'].includes(clip.kind));
    });
  const finishInlineTextEdit = (save: boolean) => {
    if (!inlineTextEditor || inlineTextEditFinishGuardRef.current) return;
    inlineTextEditFinishGuardRef.current = true;
    if (save) onUpdateTextProps?.(inlineTextEditor.clipId, { text: inlineTextEditor.value });
    setInlineTextEditor(null);
  };

  const [viewportZooms, setViewportZooms] = useState<Record<ViewportCameraAngle, number>>({
    active: 100, top: 100, front: 100, right: 100, orbit: 100,
  });
  const [viewportPans, setViewportPans] = useState<Record<ViewportCameraAngle, { x: number; y: number }>>({
    active: { x: 0, y: 0 }, top: { x: 0, y: 0 }, front: { x: 0, y: 0 }, right: { x: 0, y: 0 }, orbit: { x: 0, y: 0 },
  });
  const [paintColor, setPaintColor] = useState('#FF557A');
  const [paintSize, setPaintSize] = useState(0.014);
  const [rotoBrushSize, setRotoBrushSize] = useState(36);
  const [rotoAiMode, setRotoAiMode] = useState<RotoAiMode>('person');
  const [paintOpacity, setPaintOpacity] = useState(100);
  const [paintDuration, setPaintDuration] = useState<'frame' | 'clip'>('frame');
  const paintGestureRef = useRef<{ clipId: string; stroke: PaintStroke; centerX: number; centerY: number; rotationRad: number; scaleX: number; scaleY: number; baseWidth: number; baseHeight: number } | null>(null);
  const rotoGestureRef = useRef<{
    clipId: string;
    action: 'new' | 'add' | 'subtract';
    seeds: RotoBrushSeed[];
    centerX: number;
    centerY: number;
    rotationRad: number;
    scaleX: number;
    scaleY: number;
    baseWidth: number;
    baseHeight: number;
    radius: number;
  } | null>(null);
  const cloneSourceRef = useRef<{ x: number; y: number } | null>(null);
  const [panDraggingAngle, setPanDraggingAngle] = useState<ViewportCameraAngle | null>(null);
  useEffect(() => {
    cloneSourceRef.current = null;
    paintGestureRef.current = null;
    rotoGestureRef.current = null;
  }, [selectedClipId, tool]);
  const panGestureRef = useRef<{ pointerId: number; angle: ViewportCameraAngle; startX: number; startY: number; originX: number; originY: number } | null>(null);
  const [activeZoomAngle, setActiveZoomAngle] = useState<ViewportCameraAngle>('active');
  const zoomLevel = viewportZooms[activeZoomAngle];
  const zoomMode = (zoomLevel === 100 ? 'fit' : String(zoomLevel)) as 'fit' | '50' | '75' | '100' | '125' | '150' | '200' | '250';
  const setZoomMode = (mode: 'fit' | '50' | '75' | '100' | '125' | '150' | '200' | '250') => {
    setViewportZooms((current) => ({ ...current, [activeZoomAngle]: mode === 'fit' ? 100 : Number(mode) }));
    if (mode === 'fit') setViewportPans((current) => ({ ...current, [activeZoomAngle]: { x: 0, y: 0 } }));
  };
  const [previewQuality, setPreviewQuality] = useState<'auto' | 'low-latency' | 'draft' | 'balanced' | 'high' | 'ultra'>('auto');
  const [hdrPreviewEnabled, setHdrPreviewEnabled] = useState(false);
  const [hdrExposureStops, setHdrExposureStops] = useState(0);
  const [hdrPrimaries, setHdrPrimaries] = useState<HdrPrimaries>('rec709');
  const [hdrCompositor, setHdrCompositor] = useState<HdrTimelineCompositor | null>(null);
  const [hdrBackend, setHdrBackend] = useState<'loading' | 'webgpu' | 'cpu'>('loading');
  useEffect(() => {
    let cancelled = false;
    let created: HdrTimelineCompositor | null = null;
    void createHdrTimelineCompositor(true).then((compositor) => {
      created = compositor;
      if (cancelled) {
        compositor.destroy();
        return;
      }
      setHdrCompositor(compositor);
      setHdrBackend(compositor.backend);
    }).catch((error) => {
      console.warn('HDR Float32 compositor could not initialize:', error);
      if (!cancelled) setHdrBackend('cpu');
    });
    return () => {
      cancelled = true;
      created?.destroy();
      setHdrCompositor(null);
    };
  }, []);
  const [orbitView, setOrbitView] = useState<ViewportOrbitState>(KINETIX_DEFAULT_ORBIT_VIEW);
  const previewOverflow = Math.round(Math.min(800, Math.max(240, Math.max(composition.width, composition.height) * 0.35)));
  const heavyPreviewSequence = composition.width * composition.height >= 8_294_400 || clips.length >= 48;
  const basePreviewRenderScale = previewQuality === 'low-latency' ? 0.35
    : previewQuality === 'draft' ? 0.5
    : previewQuality === 'balanced' ? 0.75
    : previewQuality === 'high' ? 1
    : previewQuality === 'ultra' ? 1.25
    : (viewLayout === '4-views' || viewLayout === '3-views') ? 0.35
    : isPlaying ? (heavyPreviewSequence ? 0.35 : 0.5)
    : heavyPreviewSequence ? 0.65 : 1;
  // Keep the optional float32 preview bounded on 8 GB machines and integrated GPUs.
  const previewRenderScale = hdrPreviewEnabled ? Math.min(0.35, basePreviewRenderScale) : basePreviewRenderScale;
  const handlePreviewWheel = (event: React.WheelEvent<HTMLDivElement>, angle: ViewportCameraAngle) => {
    // The preview never scrolls; the wheel is reserved for viewport zoom.
    event.preventDefault();
    if (angle === 'orbit') {
      const factor = event.deltaY < 0 ? 1.12 : 0.89;
      setOrbitView((current) => ({ ...current, zoom: Math.max(0.2, Math.min(15, current.zoom * factor)) }));
      return;
    }
    setViewportZooms((current) => ({
      ...current,
      [angle]: Math.min(250, Math.max(50, current[angle] + (event.deltaY < 0 ? 25 : -25))),
    }));
    setActiveZoomAngle(angle);
  };

  const handleViewportPanStart = (event: React.PointerEvent<HTMLDivElement>, angle: ViewportCameraAngle) => {
    if (!(tool === 'hand') || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const origin = viewportPans[angle];
    panGestureRef.current = {
      pointerId: event.pointerId,
      angle,
      startX: event.clientX,
      startY: event.clientY,
      originX: origin.x,
      originY: origin.y,
    };
    setPanDraggingAngle(angle);
    setActiveZoomAngle(angle);
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const handleViewportPanMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const gesture = panGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    event.preventDefault();
    setViewportPans((current) => ({
      ...current,
      [gesture.angle]: {
        x: gesture.originX + event.clientX - gesture.startX,
        y: gesture.originY + event.clientY - gesture.startY,
      },
    }));
  };
  const handleViewportPanEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    if (panGestureRef.current?.pointerId !== event.pointerId) return;
    panGestureRef.current = null;
    setPanDraggingAngle(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const [singleAngle, setSingleAngle] = useState<ViewportCameraAngle>('active');
  useEffect(() => {
    onOrbitViewChange?.(orbitView);
  }, [orbitView, onOrbitViewChange]);
  useEffect(() => {
    onOrbitPreviewActiveChange?.(viewLayout === '1-view' && singleAngle === 'orbit');
  }, [viewLayout, singleAngle, onOrbitPreviewActiveChange]);
  useEffect(() => {
    if (threeDPreviewRequest <= 0) return;
    setSingleAngle('orbit');
    setActiveZoomAngle('orbit');
  }, [threeDPreviewRequest]);
  const [showSafeMargins, setShowSafeMargins] = useState(false);
  const [showTransparencyGrid, setShowTransparencyGrid] = useState(false);
  const [showWireframes, setShowWireframes] = useState(false);
  const [penDraftPoints, setPenDraftPoints] = useState<PathPoint[]>([]);
  const [renderTick, setRenderTick] = useState(0);
  const [editingTimecode, setEditingTimecode] = useState(false);
  const [timecodeDraft, setTimecodeDraft] = useState(() => formatTimecode(playheadTime, composition.fps));
  const handleMediaLoaded = React.useCallback(() => setRenderTick((value) => value + 1), []);
  const nativeDecoderKeysRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const desktop = window.kinetixDesktop;
    if (!desktop?.onNativeVideoFrame) return;
    const unsubscribe = desktop.onNativeVideoFrame((frame) => {
      try {
        const expectedBytes = frame.width * frame.height * 4;
        if (frame.width < 2 || frame.height < 2) return;
        let pixels: Uint8ClampedArray;
        if (frame.sharedBuffer && frame.sharedBuffer.byteLength === expectedBytes) {
          pixels = new Uint8ClampedArray(frame.sharedBuffer);
        } else if (frame.rgba && frame.rgba.byteLength === expectedBytes) {
          pixels = new Uint8ClampedArray(frame.rgba.buffer, frame.rgba.byteOffset, frame.rgba.byteLength);
        } else {
          return;
        }
        const previous = mediaCache.nativeVideoFrames.get(frame.key) ?? [];
        let canvas = previous[0]?.canvas;
        if (!canvas || canvas.width !== frame.width || canvas.height !== frame.height) {
          canvas = document.createElement('canvas');
          canvas.width = frame.width;
          canvas.height = frame.height;
        }
        const context = canvas.getContext('2d');
        if (!context) return;
        let imageData: ImageData;
        try {
          imageData = new ImageData(pixels as unknown as ImageDataArray, frame.width, frame.height);
        } catch {
          // Older Chromium builds may reject SharedArrayBuffer-backed ImageData.
          const copiedPixels = new Uint8ClampedArray(expectedBytes);
          copiedPixels.set(pixels);
          imageData = new ImageData(copiedPixels, frame.width, frame.height);
        }
        context.putImageData(imageData, 0, 0);
        if (!mediaCache.nativeVideoFrames.has(frame.key) && mediaCache.nativeVideoFrames.size >= 3) {
          const oldestKey = mediaCache.nativeVideoFrames.keys().next().value;
          if (oldestKey) mediaCache.nativeVideoFrames.delete(oldestKey);
        }
        mediaCache.nativeVideoFrames.set(frame.key, [{
          pts: frame.pts, sequence: frame.sequence, canvas,
        }]);
        handleMediaLoaded();
      } finally {
        desktop.ackNativeVideoFrame(frame.key, frame.sessionId, frame.sequence);
      }
    });
    return unsubscribe;
  }, [mediaCache, handleMediaLoaded]);

  useEffect(() => {
    const desktop = window.kinetixDesktop;
    if (!desktop?.syncNativeVideoDecoder) return;
    const videoTracks = tracks.filter((track) => track.kind === 'video');
    const hasSoloVideo = videoTracks.some((track) => track.solo);
    const visibleTrackIds = new Set(videoTracks
      .filter((track) => track.visible !== false && (!hasSoloVideo || track.solo))
      .map((track) => track.id));
    const requests = clips.flatMap((clip) => {
      if (clip.kind !== 'video' || clip.enabled === false || !clip.src || !visibleTrackIds.has(clip.trackId) ||
          playheadTime < clip.start || playheadTime > clip.start + clip.duration) return [];
      const sourcePath = mediaCache.nativeSourcePaths.get(clip.assetId) ?? mediaCache.nativeSourcePaths.get(clip.src);
      if (!sourcePath) return [];
      const clipTime = Math.max(0, Math.min(clip.duration, playheadTime - clip.start));
      return [{
        key: clip.id,
        sourcePath,
        sourceTime: Math.max(0, clip.sourceIn + getClipLocalTime(clip, playheadTime)),
        fps: composition.fps,
        playbackRate: getClipSpeedAtLocalTime(clip, clipTime),
        direction: clip.reversed ? -1 as const : 1 as const,
        playing: isPlaying,
        maxWidth: Math.max(160, Math.min(1280, Math.floor(composition.width * Math.max(0.25, Math.min(1, previewRenderScale, isPlaying ? 0.72 : 1)) / 2) * 2)),
        maxHeight: Math.max(90, Math.min(720, Math.floor(composition.height * Math.max(0.25, Math.min(1, previewRenderScale, isPlaying ? 0.72 : 1)) / 2) * 2)),
      }];
    });
    const nextKeys = new Set(requests.map((request) => request.key));
    nativeDecoderKeysRef.current.forEach((key) => {
      if (nextKeys.has(key)) return;
      desktop.stopNativeVideoDecoder(key);
      mediaCache.nativeVideoFrames.delete(key);
    });
    nativeDecoderKeysRef.current = nextKeys;
    requests.forEach((request) => desktop.syncNativeVideoDecoder(request));
  }, [clips, tracks, playheadTime, isPlaying, composition.fps, composition.width, composition.height, previewRenderScale, mediaCache, mediaCache.nativeSourcePathsVersion]);

  useEffect(() => () => {
    nativeDecoderKeysRef.current.forEach((key) => window.kinetixDesktop?.stopNativeVideoDecoder(key));
    nativeDecoderKeysRef.current.clear();
    mediaCache.nativeVideoFrames.clear();
  }, [mediaCache]);

  const textFontLoadSignature = clips
    .filter((clip) => clip.kind === 'text' && clip.textProps)
    .map((clip) => {
      const props = clip.textProps!;
      const asset = props.fontAssetData;
      return [
        props.fontFamily ?? 'Plus Jakarta Sans',
        props.fontAssetName ?? '',
        asset ? asset.length + ':' + asset.slice(0, 24) + ':' + asset.slice(-24) : 'system',
        props.fontWeight,
        props.fontStyle ?? 'normal',
      ].join(':');
    })
    .join('|');
  useEffect(() => {
    let cancelled = false;
    const textLayers = clips.filter((clip) => clip.kind === 'text' && clip.textProps);
    void Promise.all(textLayers.map((clip) => ensureCanvasTextFontLoaded({
      family: clip.textProps?.fontFamily ?? 'Plus Jakarta Sans',
      assetData: clip.textProps?.fontAssetData,
      sampleText: clip.textProps?.text,
      fontSize: clip.textProps?.fontSize,
      fontWeight: clip.textProps?.fontWeight,
      fontStyle: clip.textProps?.fontStyle,
    }))).then(() => {
      if (!cancelled) handleMediaLoaded();
    });
    return () => { cancelled = true; };
  }, [textFontLoadSignature, handleMediaLoaded]);

  useEffect(() => {
    if (!editingTimecode) setTimecodeDraft(formatTimecode(playheadTime, composition.fps));
  }, [editingTimecode, playheadTime, composition.fps]);

  const commitTimecode = () => {
    const parts = timecodeDraft.trim().split(/[:;]/).map((part) => Number(part));
    let seconds = Number.NaN;
    if (parts.length === 4 && parts.every(Number.isFinite)) {
      seconds = parts[0] * 3600 + parts[1] * 60 + parts[2] + parts[3] / composition.fps;
    } else if (parts.length === 3 && parts.every(Number.isFinite)) {
      seconds = parts[0] * 3600 + parts[1] * 60 + parts[2];
    } else if (parts.length === 1) {
      seconds = Number(timecodeDraft);
    }
    if (Number.isFinite(seconds)) onSeek(Math.max(0, Math.min(timelineEndTime, seconds)));
    setEditingTimecode(false);
  };

  const previewClips = React.useMemo(() => {
    if (!previewPreset) return clips;
    const selectedIndex = selectedClipId ? clips.findIndex((clip) => clip.id === selectedClipId) : -1;
    const original = selectedIndex >= 0 ? clips[selectedIndex] : null;

    if (previewPreset.category === 'Transition') {
      if (!original) return clips;
      const pair = resolveTransitionPairForClip(clips, original, composition.fps);
      if (!pair) return clips;
      const transitionIn = createTimelineTransition(previewPreset, composition.fps);
      return clips.map((clip) => clip.id === pair.incoming.id ? { ...clip, transitionIn } : clip);
    }

    const previewTrackId = original && tracks.find((track) => track.id === original.trackId)?.kind === 'video'
      ? original.trackId
      : tracks.find((track) => track.kind === 'video' && !track.locked)?.id
        ?? tracks.find((track) => track.kind === 'video')?.id;
    if (previewTrackId) {
      const generated = createCatalogPreviewClips(previewPreset, {
        trackId: previewTrackId,
        start: original?.start ?? playheadTime,
        includeGenericDemo: !original,
      });
      if (generated.length) {
        const motionId = previewPreset.basePresetId
          ?? (previewPreset.category === 'Animation' ? previewPreset.id : undefined)
          ?? ({
            cyber_neon_title: 'cyber_neon_title',
            lower_third_pack: 'smooth_slide_in',
            hud_callout_pack: 'elastic_pop_in',
          } as Record<string, string>)[previewPreset.id];
        const motionGenerated = motionId
          ? generated.map((clip) => applyCatalogMotionVariant(
              applyMotionPresetToClip(clip, motionId),
              previewPreset.motionVariant,
            ))
          : generated;
        return [...clips, ...motionGenerated];
      }
    }

    if (!original) return clips;
    let preview = original;
    if (previewPreset.effectType) {
      const effect = createEffectInstance(previewPreset.effectType);
      effect.name = previewPreset.name;
      effect.params = { ...effect.params, ...(previewPreset.effectParams ?? {}) };
      const existingIndex = original.effects.findIndex((item) => item.type === effect.type);
      const effects = existingIndex >= 0
        ? original.effects.map((item, index) => index === existingIndex ? { ...effect, id: item.id } : item)
        : [...original.effects, effect];
      preview = { ...original, effects };
    } else if (previewPreset.lutName) {
      const lut = DAVINCI_LUTS.find((entry) => entry.name === previewPreset.lutName);
      if (lut) preview = { ...original, colorGrade: buildCatalogColorGrade(previewPreset, lut.grade) };
    } else if (
      previewPreset.basePresetId ||
      previewPreset.category === 'Animation' ||
      previewPreset.id === 'cyber_neon_title'
    ) {
      const baseId = previewPreset.basePresetId || previewPreset.id;
      preview = applyCatalogMotionVariant(
        applyMotionPresetToClip(original, baseId),
        previewPreset.motionVariant,
      );
    }
    return clips.map((clip, index) => index === selectedIndex ? preview : clip);
  }, [clips, selectedClipId, previewPreset, composition.fps, tracks, playheadTime]);

  const viewportClips = React.useMemo(
    () => previewClips.map((clip) =>
      clip.kind === 'video' && clip.proxySrc ? { ...clip, src: clip.proxySrc } : clip
    ),
    [previewClips],
  );

  const previewPlayheadTime = React.useMemo(() => {
    if (!previewPreset || isPlaying) return playheadTime;
    const anchor = selectedClipId ? clips.find((clip) => clip.id === selectedClipId) : undefined;
    if (previewPreset.category === 'Transition') {
      if (!anchor) return playheadTime;
      const pair = resolveTransitionPairForClip(clips, anchor, composition.fps);
      return pair?.incoming.start ?? playheadTime;
    }
    const hasStandalonePreview = Boolean(
      previewPreset.assetTemplate || previewPreset.assetTemplates?.length ||
      ['camera_3d_push', 'three_point_light', 'lower_third_pack', 'hud_callout_pack', 'cyber_neon_title'].includes(previewPreset.id)
    );
    return hasStandalonePreview ? (anchor?.start ?? playheadTime) : playheadTime;
  }, [clips, selectedClipId, previewPreset, composition.fps, isPlaying, playheadTime]);

  type CanvasDrag =
    | { mode: 'orbit'; startClientX: number; startClientY: number; origYaw: number; origPitch: number; origPanX: number; origPanY: number; panMode: boolean }
    | { mode: 'move-camera' | 'move-ortho-object'; clipId: string; startClientX: number; startClientY: number; origX: number; origY: number; origZ: number; angle: Exclude<ViewportCameraAngle, 'active'>; promoteTo3D?: boolean }
    | { mode: 'rotate-ortho-object'; clipId: string; startClientX: number; startClientY: number; origRotation: number; origRotationX: number; origRotationY: number; angle: Exclude<ViewportCameraAngle, 'active'>; promoteTo3D?: boolean }
    | { mode: 'move'; clipId: string; startClientX: number; startClientY: number; origX: number; origY: number }
    | { mode: 'resize-shape'; clipId: string; startClientX: number; startClientY: number; origWidth: number; origHeight: number; signX: number; signY: number; rotationRad: number; scaleX: number; scaleY: number }
    | { mode: 'resize-text'; clipId: string; startClientX: number; startClientY: number; origWidth: number; origHeight: number; origScale: number; signX: number; signY: number; rotationRad: number; scaleX: number; scaleY: number }
    | { mode: 'resize-scale'; clipId: string; startClientX: number; startClientY: number; origWidth: number; origHeight: number; origScale: number; origScaleX: number; origScaleY: number; is3D: boolean; signX: number; signY: number; rotationRad: number; scaleX: number; scaleY: number }
    | { mode: 'rotate'; clipId: string; centerX: number; centerY: number; startAngle: number; origRotation: number }
    | { mode: 'rotate-axis'; clipId: string; axis: OrbitRotationAxis; centerX: number; centerY: number; startAngle: number; origRotation: number; origRotationX: number; origRotationY: number; promoteTo3D?: boolean }
    | { mode: 'move-anchor'; clipId: string; startClientX: number; startClientY: number; origAnchorX: number; origAnchorY: number; rotationRad: number; scaleX: number; scaleY: number }
    | { mode: 'move-mask' | 'resize-mask' | 'draw-mask'; clipId: string; startClientX: number; startClientY: number; startLocalX: number; startLocalY: number; origMask: LayerMask; signX?: number; signY?: number; rotationRad: number; scaleX: number; scaleY: number }
    | { mode: 'motion-handle'; clipId: string; pointIndex: number; handle: 'in' | 'out'; mirror: boolean };
  const dragRef = useRef<CanvasDrag | null>(null);
  const penHandleRef = useRef<{ index: number; startX: number; startY: number } | null>(null);
  const lastOpenFxPointerRef = useRef<{ x: number; y: number; timeStamp: number } | null>(null);

  const sendOpenFxPointerEvent = (
    event: React.PointerEvent<HTMLCanvasElement>,
    canvas: HTMLCanvasElement,
    angle: ViewportCameraAngle,
    phase: 'down' | 'move' | 'up'
  ) => {
    const bridge = window.kinetixDesktop;
    if (angle !== 'active' || !bridge?.interactOpenFx) return;
    if (phase === 'move' && event.buttons === 0) return;

    const geometry = getCompositionCanvasPoint(event, canvas, composition.width, composition.height, previewOverflow);
    const stageWidth = composition.width + previewOverflow * 2;
    const stageHeight = composition.height + previewOverflow * 2;
    const scaleX = canvas.width / Math.max(1, stageWidth);
    const scaleY = canvas.height / Math.max(1, stageHeight);
    const x = Math.max(0, Math.min(canvas.width, (geometry.x + previewOverflow) * scaleX));
    const y = Math.max(0, Math.min(canvas.height, canvas.height - (geometry.y + previewOverflow) * scaleY));

    if (phase === 'move') {
      const previous = lastOpenFxPointerRef.current;
      if (previous && Math.hypot(previous.x - x, previous.y - y) < 2 && event.timeStamp - previous.timeStamp < 20) return;
    }
    lastOpenFxPointerRef.current = { x, y, timeStamp: event.timeStamp };

    const activeClips = viewportClips.filter((clip) =>
      clip.enabled !== false &&
      previewPlayheadTime >= clip.start &&
      previewPlayheadTime <= clip.start + clip.duration &&
      (!selectedClipId || clip.id === selectedClipId) &&
      (clip.effects ?? []).some((effect) => effect.enabled && effect.nativeOpenFx?.identifier)
    );
    for (const clip of activeClips) {
      for (const effect of clip.effects ?? []) {
        if (!effect.enabled || !effect.nativeOpenFx?.identifier) continue;
        void bridge.interactOpenFx({
          identifier: effect.nativeOpenFx.identifier,
          instanceId: effect.id,
          width: canvas.width,
          height: canvas.height,
          fps: composition.fps,
          duration: Math.max(0.1, timelineEndTime),
          time: Math.min(Math.max(0, previewPlayheadTime), Math.max(0.1, timelineEndTime)),
          context: effect.nativeOpenFx.context ?? 'OfxImageEffectContextFilter',
          event: phase,
          x,
          y,
          pressure: phase === 'up' ? 0 : Math.max(0, Math.min(1, event.pressure || (phase === 'down' ? 1 : 0))),
        }).catch((error) => {
          console.warn('OpenFX overlay pointer event failed:', error);
        });
      }
    }
  };

  const handleCanvasDoubleClick = (
    event: React.MouseEvent<HTMLCanvasElement>,
    canvas: HTMLCanvasElement,
    angle: ViewportCameraAngle = 'active'
  ) => {
    if (angle !== 'active' || tool !== 'select') return;
    const target = previewTextEditHitRef.current;
    previewTextEditHitRef.current = null;
    if (!target) return;
    const hitClip = clips.find((clip) => clip.id === target.clipId);
    const hitTrack = hitClip ? tracks.find((track) => track.id === hitClip.trackId) : null;
    if (!hitClip?.textProps || hitClip.locked || hitTrack?.locked || !onUpdateTextProps) return;

    const canvasRect = canvas.getBoundingClientRect();
    const monitorRect = monitorRef.current?.getBoundingClientRect();
    if (!monitorRect) return;
    const overflow = previewOverflow;
    const stageWidth = composition.width + overflow * 2;
    const stageHeight = composition.height + overflow * 2;
    const fitScale = Math.max(0.0001, Math.min(canvasRect.width / stageWidth, canvasRect.height / stageHeight));
    const offsetX = (canvasRect.width - stageWidth * fitScale) / 2;
    const offsetY = (canvasRect.height - stageHeight * fitScale) / 2;
    const displayedWidth = Math.max(150, target.baseWidth * Math.abs(target.scaleX) * fitScale);
    const displayedHeight = Math.max(42, target.baseHeight * Math.abs(target.scaleY) * fitScale);

    inlineTextEditFinishGuardRef.current = false;
    setInlineTextEditor({
      clipId: hitClip.id,
      value: hitClip.textProps.text,
      left: canvasRect.left - monitorRect.left + offsetX + (target.pointerCenterX + overflow) * fitScale - displayedWidth / 2,
      top: canvasRect.top - monitorRect.top + offsetY + (target.pointerCenterY + overflow) * fitScale - displayedHeight / 2,
      width: displayedWidth,
      height: displayedHeight,
      fontSize: Math.max(10, hitClip.textProps.fontSize * Math.abs(target.scaleY) * fitScale),
      fontFamily: hitClip.textProps.fontFamily ?? 'Plus Jakarta Sans',
      color: hitClip.textProps.color ?? '#FFFFFF',
      fontWeight: hitClip.textProps.fontWeight ?? 700,
      rotation: target.rotationRad,
    });
    onSelectClip(hitClip.id);
    event.preventDefault();
    event.stopPropagation();
  };

  const handleCanvasPointerDown = (
    e: React.PointerEvent<HTMLCanvasElement>,
    canvas: HTMLCanvasElement,
    angle: ViewportCameraAngle = 'active'
  ) => {
    if (tool !== 'zoom') sendOpenFxPointerEvent(e, canvas, angle, 'down');
    const geometry = getCompositionCanvasPoint(e, canvas, composition.width, composition.height, angle === 'active' ? previewOverflow : 0);
    if (angle === 'active' && tool === 'zoom') {
      setActiveZoomAngle('active');
      setViewportZooms((current) => ({ ...current, active: Math.max(50, Math.min(250, current.active * (e.altKey ? 0.8 : 1.25))) }));
      return;
    }
    if (angle === 'orbit' && tool === 'select') {
      const selectedForGizmo = clips.find((clip) =>
        clip.id === selectedClipId &&
        playheadTime >= clip.start &&
        playheadTime <= clip.start + clip.duration
      );
      const selectedTrackForGizmo = selectedForGizmo
        ? tracks.find((track) => track.id === selectedForGizmo.trackId)
        : null;
      if (selectedForGizmo && selectedForGizmo.kind !== 'audio' && !selectedTrackForGizmo?.locked) {
        const world = resolveWorldTransform(selectedForGizmo, clips, playheadTime);
        const rings = getOrbitRotationRings(world, orbitView, composition.width, composition.height);
        let closestAxis: OrbitRotationAxis | null = null;
        let closestDistance = Number.POSITIVE_INFINITY;
        for (const ring of rings) {
          for (let index = 1; index < ring.points.length; index++) {
            const distance = distanceToPreviewSegment(
              geometry,
              ring.points[index - 1],
              ring.points[index],
            );
            if (distance < closestDistance) {
              closestDistance = distance;
              closestAxis = ring.axis;
            }
          }
        }
        if (closestAxis && closestDistance <= 13) {
          const transform = evaluateClipTransform(selectedForGizmo, playheadTime);
          const center = rings[0].center;
          dragRef.current = {
            mode: 'rotate-axis',
            clipId: selectedForGizmo.id,
            axis: closestAxis,
            centerX: center.x,
            centerY: center.y,
            startAngle: Math.atan2(geometry.y - center.y, geometry.x - center.x),
            origRotation: transform.rotation,
            origRotationX: transform.rotationX,
            origRotationY: transform.rotationY,
            promoteTo3D: !selectedForGizmo.is3D && selectedForGizmo.kind !== 'camera' && selectedForGizmo.kind !== 'light',
          };
          canvas.setPointerCapture(e.pointerId);
          e.stopPropagation();
          return;
        }
      }
    }
    if (angle === 'orbit') {
      const selected = e.altKey ? clips.find((clip) =>
        clip.id === selectedClipId &&
        playheadTime >= clip.start &&
        playheadTime <= clip.start + clip.duration
      ) : null;
      const selectedTrack = selected ? tracks.find((track) => track.id === selected.trackId) : null;
      if (selected && selected.kind !== 'audio' && !selectedTrack?.locked) {
        const promoteTo3D = !selected.is3D && selected.kind !== 'camera' && selected.kind !== 'light';
        const transform = evaluateClipTransform(selected, playheadTime);
        dragRef.current = e.shiftKey ? {
          mode: 'rotate-ortho-object',
          clipId: selected.id,
          startClientX: e.clientX,
          startClientY: e.clientY,
          origRotation: transform.rotation,
          origRotationX: transform.rotationX,
          origRotationY: transform.rotationY,
          angle: 'orbit',
          promoteTo3D,
        } : {
          mode: 'move-ortho-object',
          clipId: selected.id,
          startClientX: e.clientX,
          startClientY: e.clientY,
          origX: transform.x,
          origY: transform.y,
          origZ: transform.z,
          angle: 'orbit',
          promoteTo3D,
        };
      } else {
        dragRef.current = {
          mode: 'orbit', startClientX: e.clientX, startClientY: e.clientY,
          origYaw: orbitView.yaw, origPitch: orbitView.pitch,
          origPanX: orbitView.panX, origPanY: orbitView.panY, panMode: e.shiftKey,
        };
      }
      canvas.setPointerCapture(e.pointerId);
      e.stopPropagation();
      return;
    }
    if (angle !== 'active') {
      const selected = clips.find((clip) =>
        clip.id === selectedClipId &&
        playheadTime >= clip.start &&
        playheadTime <= clip.start + clip.duration
      );
      const selectedTrack = selected ? tracks.find((track) => track.id === selected.trackId) : null;
      if (!selected || selected.kind === 'audio' || selectedTrack?.locked) return;
      const promoteTo3D = !selected.is3D && selected.kind !== 'camera' && selected.kind !== 'light';
      const transform = evaluateClipTransform(selected, playheadTime);
      dragRef.current = e.altKey ? {
        mode: 'rotate-ortho-object',
        clipId: selected.id,
        startClientX: e.clientX,
        startClientY: e.clientY,
        origRotation: transform.rotation,
        origRotationX: transform.rotationX,
        origRotationY: transform.rotationY,
        angle,
        promoteTo3D,
      } : {
        mode: selected.kind === 'camera' ? 'move-camera' : 'move-ortho-object',
        clipId: selected.id,
        startClientX: e.clientX,
        startClientY: e.clientY,
        origX: transform.x,
        origY: transform.y,
        origZ: transform.z,
        angle,
        promoteTo3D,
      };
      canvas.setPointerCapture(e.pointerId);
      e.stopPropagation();
      return;
    }
    const scaleX = geometry.scaleX;
    const scaleY = geometry.scaleY;
    const compX = geometry.x;
    const compY = geometry.y;
    if (tool === 'pen') {
      const relX = Math.round(compX - composition.width / 2);
      const relY = Math.round(compY - composition.height / 2);
      if (penDraftPoints.length >= 2) {
        const first = penDraftPoints[0];
        if (Math.hypot(relX - first.x, relY - first.y) < 18) {
          onCreatePathClip(penDraftPoints, true);
          setPenDraftPoints([]);
          return;
        }
      }
      const index = penDraftPoints.length;
      setPenDraftPoints((pts) => [...pts, { x: relX, y: relY }]);
      penHandleRef.current = { index, startX: compX, startY: compY };
      canvas.setPointerCapture(e.pointerId);
      return;
    }

    // Select and drag Bézier tangent handles on the selected layer's attached Motion Path.
    if (tool === 'select' && selectedClipId) {
      const motionClip = clips.find((clip) => clip.id === selectedClipId && clip.motionPath?.points.length);
      const motionPoints = motionClip?.motionPath?.points ?? [];
      const pointerX = geometry.x - composition.width / 2;
      const pointerY = geometry.y - composition.height / 2;
      const hitRadius = 13 * Math.max(geometry.scaleX, geometry.scaleY);
      let nearest: { pointIndex: number; handle: 'in' | 'out'; distance: number } | null = null;
      for (let pointIndex = 0; pointIndex < motionPoints.length; pointIndex++) {
        const point = motionPoints[pointIndex];
        for (const handle of ['in', 'out'] as const) {
          const hx = handle === 'in' ? point.handleInX : point.handleOutX;
          const hy = handle === 'in' ? point.handleInY : point.handleOutY;
          if (hx === undefined || hy === undefined) continue;
          const distance = Math.hypot(pointerX - hx, pointerY - hy);
          if (distance <= hitRadius && (!nearest || distance < nearest.distance)) {
            nearest = { pointIndex, handle, distance };
          }
        }
      }
      if (motionClip && nearest !== null) {
        const hitHandle = nearest;
        onBeginMotionPathEdit?.(motionClip.id);
        dragRef.current = { mode: 'motion-handle', clipId: motionClip.id, pointIndex: hitHandle.pointIndex, handle: hitHandle.handle, mirror: !e.altKey };
        canvas.setPointerCapture(e.pointerId);
        e.stopPropagation();
        return;
      }
    }

    const videoTracks = tracks.filter((t) => t.kind === 'video');
    const hasSoloVideo = videoTracks.some((t) => t.solo);
    const visibleTracks = videoTracks.filter((t) => t.visible && (!hasSoloVideo || t.solo));
    const visibleTrackIds = new Set(visibleTracks.map((t) => t.id));
    const activeCamera = clips.find((c) =>
      c.kind === 'camera' && visibleTrackIds.has(c.trackId) &&
      playheadTime >= c.start && playheadTime <= c.start + c.duration
    ) ?? null;
    const activeCameraView = resolveCameraViewState(
      activeCamera,
      clips,
      playheadTime,
      composition.width,
      composition.height
    );

    type PreviewHitInfo = {
      clip: TimelineClip;
      localX: number;
      localY: number;
      halfW: number;
      halfH: number;
      scaleX: number;
      scaleY: number;
      rotationRad: number;
      centerX: number;
      centerY: number;
      pointerCenterX: number;
      pointerCenterY: number;
      baseWidth: number;
      baseHeight: number;
      projectedResizeHandle?: { x: number; y: number };
      projectedRotationHandle?: boolean;
      projectedRotationCenter?: { x: number; y: number };
    };
    let hitInfo: PreviewHitInfo | null = null;
    let fallbackHitInfo: PreviewHitInfo | null = null;

    for (const track of getPreviewHitTestOrder(visibleTracks)) {
      const candidatesInRenderOrder = clips.filter((c) =>
        c.trackId === track.id && c.enabled !== false && !['adjustment', 'camera', 'light', 'audio', 'null', 'file'].includes(c.kind) &&
        playheadTime >= c.start && playheadTime <= c.start + c.duration
      ).sort((a, b) => {
        if (!a.is3D && !b.is3D) return 0;
        const worldA = resolveWorldTransform(a, clips, playheadTime);
        const worldB = resolveWorldTransform(b, clips, playheadTime);
        return worldB.z - worldA.z;
      });
      for (const c of getPreviewHitTestOrder(candidatesInRenderOrder)) {
        const world = resolveWorldTransform(c, clips, playheadTime);
        let cx = composition.width / 2 + world.x;
        let cy = composition.height / 2 + world.y;
        let effScaleX = world.scale / 100;
        let effScaleY = world.scale / 100;
        let skewX = 0;
        let rotationRad = (world.rotation * Math.PI) / 180;
        if (c.is3D) {
          const projection = projectLayerThroughCamera(world, activeCamera, clips, playheadTime, composition.width, composition.height);
          if (!projection.visible) continue;
          cx = projection.screenX;
          cy = projection.screenY;
          effScaleX = projection.perspectiveScale * projection.scaleX;
          effScaleY = projection.perspectiveScale * projection.scaleY;
          skewX = projection.skewX;
          rotationRad = projection.rotationRad;
        }
        const { screenCx, screenCy } = computeAnchorScreenCenter(
          cx, cy, world.anchorX ?? 0, world.anchorY ?? 0,
          effScaleX, effScaleY, rotationRad, skewX
        );
        let baseW = composition.width;
        let baseH = composition.height;
        if (c.kind === 'solid' && c.solidProps) {
          baseW = c.solidProps.width;
          baseH = c.solidProps.height;
        } else if ((c.kind === 'image' || c.kind === 'video') && c.src) {
          const mediaSrc = c.kind === 'video' ? (c.proxySrc ?? c.src) : c.src;
          let sourceWidth = 0;
          let sourceHeight = 0;
          if (c.kind === 'image') {
            const image = mediaCache.images.get(mediaSrc);
            sourceWidth = image?.naturalWidth ?? 0;
            sourceHeight = image?.naturalHeight ?? 0;
          } else {
            const video = mediaCache.videos.get(mediaSrc);
            sourceWidth = video?.videoWidth ?? 0;
            sourceHeight = video?.videoHeight ?? 0;
          }
          if (sourceWidth > 0 && sourceHeight > 0) {
            const fitMode = composition.fitMode ?? 'contain';
            const fitted = getFittedMediaSize(sourceWidth, sourceHeight, composition.width, composition.height, fitMode);
            baseW = fitMode === 'contain' ? fitted.width : composition.width;
            baseH = fitMode === 'contain' ? fitted.height : composition.height;
          }
        } else if (c.kind === 'shape' && c.shapeProps) {
          const shapeTransform = evaluateClipTransform(c, playheadTime);
          baseW = Math.max(1, shapeTransform.shapeWidth ?? c.shapeProps.width);
          baseH = Math.max(1, shapeTransform.shapeHeight ?? c.shapeProps.height);
        } else if (c.kind === 'text' && c.textProps) {
          const textFrame = getTextLayerFrameSize(c.textProps);
          baseW = textFrame.width;
          baseH = textFrame.height;
        } else if (c.kind === 'path') {
          baseW = 360;
          baseH = 260;
        } else if (c.kind === 'visualizer') {
          baseW = 580;
          baseH = 200;
        } else if (c.kind === 'caption') {
          baseW = 680;
          baseH = 120;
        } else if (c.kind === 'null') {
          baseW = 90;
          baseH = 90;
        }

        const halfW = Math.abs(baseW * effScaleX) / 2;
        const halfH = Math.abs(baseH * effScaleY) / 2;
        const dx = compX - screenCx;
        const dy = compY - screenCy;
        const localX = dx * Math.cos(-rotationRad) - dy * Math.sin(-rotationRad);
        const localY = dx * Math.sin(-rotationRad) + dy * Math.cos(-rotationRad);
        const screenHitRadius = Math.max(geometry.scaleX, geometry.scaleY);
        const minLayerScale = Math.max(0.01, Math.min(Math.abs(effScaleX), Math.abs(effScaleY)));
        const hitPadding = 16 * screenHitRadius;
        const rotatePadding = 14 * screenHitRadius;
        const rotationHandleHit =
          c.id === selectedClipId &&
          !['audio', 'camera', 'light', 'adjustment', 'null', 'file'].includes(c.kind) &&
          Math.abs(localX) <= rotatePadding &&
          Math.abs(localY + halfH + 34 * geometry.scaleY) <= rotatePadding;
        const pivotHandleHit =
          c.id === selectedClipId &&
          tool === 'pin' &&
          Math.hypot(compX - cx, compY - cy) <= 16 * screenHitRadius;
        const resizeSigns = [
          { x: -1, y: -1 }, { x: 0, y: -1 }, { x: 1, y: -1 },
          { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 },
          { x: -1, y: 1 }, { x: -1, y: 0 },
        ];
        const resizeHandleHit = c.id === selectedClipId && tool === 'select' && !c.is3D &&
          !['audio', 'camera', 'light', 'adjustment', 'null', 'file'].includes(c.kind) &&
          resizeSigns.some((sign) => Math.hypot(localX - sign.x * halfW, localY - sign.y * halfH) <= 12 * screenHitRadius);
        // Mask controls live in the layer's full-composition local plane. Convert
        // their 0..100% center to the centered coordinates used by the hit-test.
        let maskControlHit = false;
        const evaluatedMask = evaluateClipMask(c, playheadTime);
        if (c.id === selectedClipId && evaluatedMask?.enabled && (tool === 'select' || tool === 'pin' || tool === 'mask')) {
          const mask = evaluatedMask;
          const maskLocalX = localX / (effScaleX || 1);
          const maskLocalY = localY / (effScaleY || 1);
          const mx = (mask.x / 100) * composition.width;
          const my = (mask.y / 100) * composition.height;
          const mw = (mask.width / 100) * composition.width;
          const mh = (mask.height / 100) * composition.height;
          const handleRadius = 18 * screenHitRadius / minLayerScale;
          const maskHandles = [
            { x: -1, y: -1 }, { x: 0, y: -1 }, { x: 1, y: -1 },
            { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 },
            { x: -1, y: 1 }, { x: -1, y: 0 },
          ];
          maskControlHit = maskHandles.some((handle) =>
            Math.hypot(maskLocalX - (mx + handle.x * mw / 2), maskLocalY - (my + handle.y * mh / 2)) <= handleRadius
          ) || (Math.abs(maskLocalX - mx) <= mw / 2 && Math.abs(maskLocalY - my) <= mh / 2);
        }
        let isInside =
          (Math.abs(localX) <= halfW + hitPadding && Math.abs(localY) <= halfH + hitPadding) ||
          rotationHandleHit ||
          pivotHandleHit ||
          resizeHandleHit ||
          maskControlHit;
        let projectedResizeHandle: { x: number; y: number } | undefined;
        let projectedRotationHandle = false;
        let projectedRotationCenter: { x: number; y: number } | undefined;

        if (c.is3D) {
          const anchorX = world.anchorX ?? 0;
          const anchorY = world.anchorY ?? 0;
          const frontDepth = c.kind === 'shape'
            ? -(c.shapeProps?.depth ?? 0)
            : c.kind === 'text' ? -(c.textProps?.extrusionDepth ?? 0) : 0;
          const localCorners = [
            { x: -baseW / 2 - anchorX, y: -baseH / 2 - anchorY },
            { x: baseW / 2 - anchorX, y: -baseH / 2 - anchorY },
            { x: baseW / 2 - anchorX, y: baseH / 2 - anchorY },
            { x: -baseW / 2 - anchorX, y: baseH / 2 - anchorY },
          ];
          const projectedCorners = localCorners.map((point) =>
            projectLayerPointThroughCamera(
              world,
              activeCamera,
              clips,
              playheadTime,
              composition.width,
              composition.height,
              point.x,
              point.y,
              frontDepth,
              activeCameraView
            )
          );
          const cornersVisible = projectedCorners.every((point) => point.visible);
          if (cornersVisible && c.id === selectedClipId && tool === 'select' && !['audio', 'camera', 'light', 'adjustment', 'null'].includes(c.kind)) {
            const midpoint = (a: number, b: number) => (a + b) * 0.5;
            const quadCenter = {
              x: projectedCorners.reduce((sum, point) => sum + point.x, 0) / 4,
              y: projectedCorners.reduce((sum, point) => sum + point.y, 0) / 4,
            };
            const topCenter = {
              x: midpoint(projectedCorners[0].x, projectedCorners[1].x),
              y: midpoint(projectedCorners[0].y, projectedCorners[1].y),
            };
            projectedRotationCenter = quadCenter;
            const outwardX = topCenter.x - quadCenter.x;
            const outwardY = topCenter.y - quadCenter.y;
            const outwardLength = Math.max(0.001, Math.hypot(outwardX, outwardY));
            const rotateHandle = {
              x: topCenter.x + outwardX / outwardLength * 34 * geometry.scaleX,
              y: topCenter.y + outwardY / outwardLength * 34 * geometry.scaleX,
            };
            projectedRotationHandle = Math.hypot(compX - rotateHandle.x, compY - rotateHandle.y) <= 17 * screenHitRadius;
            const resizeHandles = [
              { x: -1, y: -1, px: projectedCorners[0].x, py: projectedCorners[0].y },
              { x: 0, y: -1, px: midpoint(projectedCorners[0].x, projectedCorners[1].x), py: midpoint(projectedCorners[0].y, projectedCorners[1].y) },
              { x: 1, y: -1, px: projectedCorners[1].x, py: projectedCorners[1].y },
              { x: 1, y: 0, px: midpoint(projectedCorners[1].x, projectedCorners[2].x), py: midpoint(projectedCorners[1].y, projectedCorners[2].y) },
              { x: 1, y: 1, px: projectedCorners[2].x, py: projectedCorners[2].y },
              { x: 0, y: 1, px: midpoint(projectedCorners[2].x, projectedCorners[3].x), py: midpoint(projectedCorners[2].y, projectedCorners[3].y) },
              { x: -1, y: 1, px: projectedCorners[3].x, py: projectedCorners[3].y },
              { x: -1, y: 0, px: midpoint(projectedCorners[3].x, projectedCorners[0].x), py: midpoint(projectedCorners[3].y, projectedCorners[0].y) },
            ];
            const closest = resizeHandles
              .map((handle) => ({ ...handle, distance: Math.hypot(compX - handle.px, compY - handle.py) }))
              .sort((a, b) => a.distance - b.distance)[0];
            if (closest && closest.distance <= 17 * screenHitRadius) {
              projectedResizeHandle = { x: closest.x, y: closest.y };
            }
          }
          isInside = Boolean(projectedResizeHandle) || projectedRotationHandle || maskControlHit || (
            cornersVisible && pointInProjectedQuad(compX, compY, projectedCorners)
          );
        }

        if (isInside) {
          const candidateHitInfo = {
            clip: c, localX, localY, halfW, halfH,
            scaleX: effScaleX, scaleY: effScaleY, rotationRad,
            centerX: cx, centerY: cy,
            pointerCenterX: screenCx, pointerCenterY: screenCy,
            baseWidth: baseW, baseHeight: baseH,
            ...(projectedResizeHandle ? { projectedResizeHandle } : {}),
            ...(projectedRotationHandle ? { projectedRotationHandle: true } : {}),
            ...(projectedRotationCenter ? { projectedRotationCenter } : {}),
          };
          const selectedHandleHit = c.id === selectedClipId && (
            rotationHandleHit || pivotHandleHit || resizeHandleHit || maskControlHit ||
            Boolean(projectedResizeHandle) || projectedRotationHandle
          );
          if (selectedHandleHit) {
            hitInfo = candidateHitInfo;
            break;
          }
          if (!fallbackHitInfo) fallbackHitInfo = candidateHitInfo;
        }
      }
      if (hitInfo) break;
    }
    if (!hitInfo) hitInfo = fallbackHitInfo;

    if (!hitInfo) {
      previewTextEditHitRef.current = null;
      if (tool !== 'mask') onSelectClip(null);
      return;
    }

    const { clip: hitClip, localX, localY, halfW, halfH, scaleX: layerScaleX, scaleY: layerScaleY, rotationRad, centerX, centerY, pointerCenterX, pointerCenterY, baseWidth, baseHeight } = hitInfo;
    previewTextEditHitRef.current = hitClip.kind === 'text' ? {
      clipId: hitClip.id, pointerCenterX, pointerCenterY, baseWidth, baseHeight,
      scaleX: layerScaleX, scaleY: layerScaleY, rotationRad,
    } : null;
    onSelectClip(hitClip.id);
    const hitTrack = tracks.find((track) => track.id === hitClip.trackId);
    if (hitClip.locked || hitTrack?.locked) return;
    const transform = evaluateClipTransform(hitClip, playheadTime);

    if (tool === 'brush' || tool === 'eraser' || tool === 'clone') {
      if (hitClip.kind !== 'image' && hitClip.kind !== 'video') return;
      const point = {
        x: Math.max(0, Math.min(1, (localX + baseWidth / 2) / Math.max(1, baseWidth))),
        y: Math.max(0, Math.min(1, (localY + baseHeight / 2) / Math.max(1, baseHeight))),
      };
      if (tool === 'clone' && e.altKey) {
        cloneSourceRef.current = point;
        return;
      }
      if (tool === 'clone' && !cloneSourceRef.current) return;
      const localTimelineTime = Math.max(0, Math.min(hitClip.duration, playheadTime - hitClip.start));
      const elapsed = getClipSourceElapsedTime(hitClip, localTimelineTime);
      const totalElapsed = getClipSourceElapsedTime(hitClip, hitClip.duration);
      const sourceTime = hitClip.sourceIn + (hitClip.reversed ? Math.max(0, totalElapsed - elapsed) : elapsed);
      const strokeStartTime = paintDuration === 'clip' && hitClip.reversed ? hitClip.sourceIn : sourceTime;
      const strokeDuration = paintDuration === 'clip'
        ? hitClip.reversed ? Math.max(0, sourceTime - hitClip.sourceIn) : Math.max(0, hitClip.sourceIn + totalElapsed - sourceTime)
        : 0;
      const stroke: PaintStroke = {
        id: typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `paint_${Date.now()}_${Math.random().toString(36).slice(2)}`,
        mode: tool === 'eraser' ? 'erase' : tool === 'clone' ? 'clone' : 'paint',
        points: [point],
        color: paintColor,
        size: paintSize,
        opacity: paintOpacity,
        time: strokeStartTime,
        duration: strokeDuration,
        ...(tool === 'clone' && cloneSourceRef.current ? { cloneSource: { ...cloneSourceRef.current } } : {}),
      };
      paintGestureRef.current = { clipId: hitClip.id, stroke, centerX: pointerCenterX, centerY: pointerCenterY, rotationRad, scaleX: layerScaleX, scaleY: layerScaleY, baseWidth, baseHeight };
      onUpdatePaintStroke?.(hitClip.id, stroke, false);
      canvas.setPointerCapture(e.pointerId);
      e.stopPropagation();
      return;
    }

    if (tool === 'roto') {
      if ((hitClip.kind === 'image' || hitClip.kind === 'video') && onRotoBrushSelect) {
        const layerX = localX / (layerScaleX || 1);
        const layerY = localY / (layerScaleY || 1);
        const seed: RotoBrushSeed = {
          x: Math.max(0, Math.min(1, (layerX + baseWidth / 2) / Math.max(1, baseWidth))),
          y: Math.max(0, Math.min(1, (layerY + baseHeight / 2) / Math.max(1, baseHeight))),
          radius: rotoBrushSize / Math.max(1, Math.min(baseWidth, baseHeight)),
        };
        rotoGestureRef.current = {
          clipId: hitClip.id,
          action: e.altKey ? 'subtract' : e.shiftKey ? 'add' : 'new',
          seeds: [seed],
          centerX: pointerCenterX,
          centerY: pointerCenterY,
          rotationRad,
          scaleX: layerScaleX,
          scaleY: layerScaleY,
          baseWidth,
          baseHeight,
          radius: seed.radius ?? 0.02,
        };
        canvas.setPointerCapture(e.pointerId);
        e.stopPropagation();
      }
      return;
    }

    // Select, Mask and Pin tools can all grab an enabled mask directly in the preview.
    // Mask handles take priority over the pivot so a mask never becomes unreachable.
    const evaluatedMask = evaluateClipMask(hitClip, playheadTime);
    const canEditExistingMask = Boolean(
      evaluatedMask?.enabled && (tool === 'select' || tool === 'pin' || tool === 'mask')
    );
    if (tool === 'mask' || canEditExistingMask) {
      const originalMask: LayerMask = evaluatedMask ?? {
        enabled: true, shape: 'rect', x: 0, y: 0, width: 65, height: 65,
        feather: 0, inverted: false, opacity: 100,
      };
      const mask = { ...originalMask, enabled: true };
      const layerLocalX = localX / (layerScaleX || 1);
      const layerLocalY = localY / (layerScaleY || 1);
      const mx = (mask.x / 100) * composition.width;
      const my = (mask.y / 100) * composition.height;
      const mw = (mask.width / 100) * composition.width;
      const mh = (mask.height / 100) * composition.height;
      const signs = [
        { x: -1, y: -1 }, { x: 0, y: -1 }, { x: 1, y: -1 },
        { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 },
        { x: -1, y: 1 }, { x: -1, y: 0 },
      ];
      const radius = 18 * Math.max(geometry.scaleX, geometry.scaleY) / Math.max(0.01, Math.min(Math.abs(layerScaleX), Math.abs(layerScaleY)));
      const handle = signs.find((sign) =>
        Math.hypot(layerLocalX - (mx + sign.x * mw / 2), layerLocalY - (my + sign.y * mh / 2)) <= radius
      );
      const dxMask = Math.abs(layerLocalX - mx);
      const dyMask = Math.abs(layerLocalY - my);
      const inside = mask.shape === 'ellipse'
        ? ((dxMask / Math.max(1, mw / 2)) ** 2 + (dyMask / Math.max(1, mh / 2)) ** 2) <= 1
        : dxMask <= mw / 2 && dyMask <= mh / 2;
      const shouldDrawNewMask = tool === 'mask' && !handle && !inside;
      const shouldEditMask = Boolean(handle || inside || shouldDrawNewMask);

      if (shouldEditMask) {
        const mode: 'resize-mask' | 'move-mask' | 'draw-mask' =
          handle ? 'resize-mask' : inside ? 'move-mask' : 'draw-mask';
        const selectedMask: LayerMask = mode === 'draw-mask'
          ? {
              ...mask,
              x: (layerLocalX / composition.width) * 100,
              y: (layerLocalY / composition.height) * 100,
              width: 1,
              height: 1,
            }
          : mask;
        if (mode === 'draw-mask' || !hitClip.mask?.enabled) {
          onUpdateMaskCanvas(hitClip.id, selectedMask);
        }
        dragRef.current = {
          mode,
          clipId: hitClip.id,
          startClientX: e.clientX,
          startClientY: e.clientY,
          startLocalX: layerLocalX,
          startLocalY: layerLocalY,
          origMask: selectedMask,
          ...(handle ? { signX: handle.x, signY: handle.y } : {}),
          rotationRad,
          scaleX: layerScaleX,
          scaleY: layerScaleY,
        };
        canvas.setPointerCapture(e.pointerId);
        return;
      }
    }

    if (tool === 'pin') {
      // If the pointer is not on an enabled mask, retain normal pan-behind pivot editing.
      const draggingExistingPivot = Math.hypot(compX - centerX, compY - centerY) <= 16;
      const nextAnchorX = draggingExistingPivot
        ? (transform.anchorX ?? 0)
        : localX / (layerScaleX || 1);
      const nextAnchorY = draggingExistingPivot
        ? (transform.anchorY ?? 0)
        : localY / (layerScaleY || 1);
      if (!draggingExistingPivot) onSetAnchorCanvas(hitClip.id, nextAnchorX, nextAnchorY);
      dragRef.current = {
        mode: 'move-anchor',
        clipId: hitClip.id,
        startClientX: e.clientX,
        startClientY: e.clientY,
        origAnchorX: nextAnchorX,
        origAnchorY: nextAnchorY,
        rotationRad,
        scaleX: layerScaleX,
        scaleY: layerScaleY,
      };
      canvas.setPointerCapture(e.pointerId);
      return;
    }

    if (tool === 'select' && hitClip.id === selectedClipId && hitClip.is3D && hitInfo.projectedRotationHandle && (hitClip.kind === 'shape' || hitClip.kind === 'text')) {
      const rotateCenter = hitInfo.projectedRotationCenter ?? { x: centerX, y: centerY };
      dragRef.current = {
        mode: 'rotate', clipId: hitClip.id, centerX: rotateCenter.x, centerY: rotateCenter.y,
        startAngle: Math.atan2(compY - rotateCenter.y, compX - rotateCenter.x),
        origRotation: transform.rotation,
      };
      canvas.setPointerCapture(e.pointerId);
      return;
    }

    if (tool === 'select' && hitClip.id === selectedClipId && hitClip.is3D && hitInfo.projectedResizeHandle &&
      !['audio', 'camera', 'light', 'adjustment', 'null'].includes(hitClip.kind)) {
      const handle = hitInfo.projectedResizeHandle;
      if (hitClip.kind === 'shape' && hitClip.shapeProps) {
        const shapeTransform = evaluateClipTransform(hitClip, playheadTime);
        dragRef.current = {
          mode: 'resize-shape', clipId: hitClip.id, startClientX: e.clientX, startClientY: e.clientY,
          origWidth: shapeTransform.shapeWidth ?? hitClip.shapeProps.width,
          origHeight: shapeTransform.shapeHeight ?? hitClip.shapeProps.height,
          signX: handle.x, signY: handle.y, rotationRad, scaleX: layerScaleX, scaleY: layerScaleY,
        };
      } else if (hitClip.kind === 'text') {
        dragRef.current = {
          mode: 'resize-text', clipId: hitClip.id, startClientX: e.clientX, startClientY: e.clientY,
          origWidth: baseWidth, origHeight: baseHeight, origScale: transform.scale,
          signX: handle.x, signY: handle.y, rotationRad, scaleX: layerScaleX, scaleY: layerScaleY,
        };
      } else {
        dragRef.current = {
          mode: 'resize-scale', clipId: hitClip.id, startClientX: e.clientX, startClientY: e.clientY,
          origWidth: baseWidth, origHeight: baseHeight, origScale: transform.scale,
          origScaleX: transform.scaleX ?? transform.scale, origScaleY: transform.scaleY ?? transform.scale,
          is3D: true, signX: handle.x, signY: handle.y, rotationRad, scaleX: layerScaleX, scaleY: layerScaleY,
        };
      }
      canvas.setPointerCapture(e.pointerId);
      return;
    }

    if (tool === 'select' && hitClip.id === selectedClipId && !hitClip.is3D &&
      !['audio', 'camera', 'light', 'adjustment', 'null'].includes(hitClip.kind)) {
      const radius = 12 * Math.max(geometry.scaleX, geometry.scaleY);
      const rotateDistance = 34 * geometry.scaleY;
      if (Math.abs(localX) <= radius * 1.5 && Math.abs(localY + halfH + rotateDistance) <= radius * 1.5) {
        dragRef.current = {
          mode: 'rotate',
          clipId: hitClip.id,
          centerX,
          centerY,
          startAngle: Math.atan2(compY - centerY, compX - centerX),
          origRotation: transform.rotation,
        };
        canvas.setPointerCapture(e.pointerId);
        return;
      }

      const handles = [
        { x: -1, y: -1 }, { x: 0, y: -1 }, { x: 1, y: -1 },
        { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 },
        { x: -1, y: 1 }, { x: -1, y: 0 },
      ];
      const handle = handles.find((sign) => {
        const hx = sign.x * halfW;
        const hy = sign.y * halfH;
        return Math.hypot(localX - hx, localY - hy) <= radius;
      });
      if (handle) {
        if (hitClip.kind === 'shape' && hitClip.shapeProps) {
          const shapeTransform = evaluateClipTransform(hitClip, playheadTime);
          dragRef.current = {
            mode: 'resize-shape',
            clipId: hitClip.id,
            startClientX: e.clientX,
            startClientY: e.clientY,
            origWidth: shapeTransform.shapeWidth ?? hitClip.shapeProps.width,
            origHeight: shapeTransform.shapeHeight ?? hitClip.shapeProps.height,
            signX: handle.x,
            signY: handle.y,
            rotationRad,
            scaleX: layerScaleX,
            scaleY: layerScaleY,
          };
        } else if (hitClip.kind === 'text') {
          dragRef.current = {
            mode: 'resize-text',
            clipId: hitClip.id,
            startClientX: e.clientX,
            startClientY: e.clientY,
            origWidth: baseWidth,
            origHeight: baseHeight,
            origScale: transform.scale,
            signX: handle.x,
            signY: handle.y,
            rotationRad,
            scaleX: layerScaleX,
            scaleY: layerScaleY,
          };
        } else {
          dragRef.current = {
            mode: 'resize-scale',
            clipId: hitClip.id,
            startClientX: e.clientX,
            startClientY: e.clientY,
            origWidth: baseWidth,
            origHeight: baseHeight,
            origScale: transform.scale,
            origScaleX: transform.scaleX ?? transform.scale,
            origScaleY: transform.scaleY ?? transform.scale,
            is3D: false,
            signX: handle.x,
            signY: handle.y,
            rotationRad,
            scaleX: layerScaleX,
            scaleY: layerScaleY,
          };
        }
        canvas.setPointerCapture(e.pointerId);
        return;
      }
    }

    dragRef.current = {
      mode: 'move', clipId: hitClip.id, startClientX: e.clientX, startClientY: e.clientY,
      origX: transform.x, origY: transform.y,
    };
    canvas.setPointerCapture(e.pointerId);
  };

  const handleCanvasPointerMove = (
    e: React.PointerEvent<HTMLCanvasElement>,
    canvas: HTMLCanvasElement,
    angle: ViewportCameraAngle = 'active'
  ) => {
    sendOpenFxPointerEvent(e, canvas, angle, 'move');
    const geometry = getCompositionCanvasPoint(e, canvas, composition.width, composition.height, angle === 'active' ? previewOverflow : 0);
    const scaleX = geometry.scaleX;
    const scaleY = geometry.scaleY;
    if (rotoGestureRef.current) {
      const gesture = rotoGestureRef.current;
      const dx = geometry.x - gesture.centerX;
      const dy = geometry.y - gesture.centerY;
      const localX = (dx * Math.cos(-gesture.rotationRad) - dy * Math.sin(-gesture.rotationRad)) / (gesture.scaleX || 1);
      const localY = (dx * Math.sin(-gesture.rotationRad) + dy * Math.cos(-gesture.rotationRad)) / (gesture.scaleY || 1);
      const point: RotoBrushSeed = {
        x: Math.max(0, Math.min(1, (localX + gesture.baseWidth / 2) / Math.max(1, gesture.baseWidth))),
        y: Math.max(0, Math.min(1, (localY + gesture.baseHeight / 2) / Math.max(1, gesture.baseHeight))),
        radius: gesture.radius,
      };
      const previous = gesture.seeds[gesture.seeds.length - 1];
      if (previous) {
        const distance = Math.hypot(
          (point.x - previous.x) * gesture.baseWidth,
          (point.y - previous.y) * gesture.baseHeight
        );
        const spacing = Math.max(2, gesture.radius * Math.min(gesture.baseWidth, gesture.baseHeight) * 0.42);
        const steps = Math.max(1, Math.ceil(distance / spacing));
        if (distance >= spacing) {
          for (let step = 1; step <= steps; step++) {
            const t = step / steps;
            gesture.seeds.push({
              x: previous.x + (point.x - previous.x) * t,
              y: previous.y + (point.y - previous.y) * t,
              radius: gesture.radius,
            });
          }
        }
      } else {
        gesture.seeds.push(point);
      }
      rotoGestureRef.current = gesture;
      return;
    }
    if (paintGestureRef.current) {
      const gesture = paintGestureRef.current;
      const dx = geometry.x - gesture.centerX;
      const dy = geometry.y - gesture.centerY;
      const localX = (dx * Math.cos(-gesture.rotationRad) - dy * Math.sin(-gesture.rotationRad)) / (gesture.scaleX || 1);
      const localY = (dx * Math.sin(-gesture.rotationRad) + dy * Math.cos(-gesture.rotationRad)) / (gesture.scaleY || 1);
      const point = {
        x: Math.max(0, Math.min(1, (localX + gesture.baseWidth / 2) / Math.max(1, gesture.baseWidth))),
        y: Math.max(0, Math.min(1, (localY + gesture.baseHeight / 2) / Math.max(1, gesture.baseHeight))),
      };
      const points = gesture.stroke.points;
      const previous = points[points.length - 1];
      if (!previous || Math.hypot((point.x - previous.x) * composition.width, (point.y - previous.y) * composition.height) >= 1.5) {
        gesture.stroke = { ...gesture.stroke, points: [...points, point] };
        paintGestureRef.current = gesture;
        onUpdatePaintStroke?.(gesture.clipId, gesture.stroke, false);
      }
      return;
    }
    if (tool === 'pen' && penHandleRef.current) {
      const compX = geometry.x;
      const compY = geometry.y;
      const point = penDraftPoints[penHandleRef.current.index];
      if (point) {
        const dx = compX - penHandleRef.current.startX;
        const dy = compY - penHandleRef.current.startY;
        const handleX = dx;
        const handleY = dy;
        setPenDraftPoints((pts) => pts.map((p, index) => index === penHandleRef.current?.index
          ? { ...p, handleOutX: p.x + handleX, handleOutY: p.y + handleY, handleInX: p.x - handleX, handleInY: p.y - handleY }
          : p));
      }
      return;
    }
    const drag = dragRef.current;
    if (!drag) return;
    if (drag.mode === 'motion-handle') {
      const target = clips.find((clip) => clip.id === drag.clipId);
      const currentPath = target?.motionPath;
      const point = currentPath?.points[drag.pointIndex];
      if (!currentPath || !point || !onUpdateMotionPath) return;
      const handleX = geometry.x - composition.width / 2;
      const handleY = geometry.y - composition.height / 2;
      const nextPoint: PathPoint = { ...point };
      if (drag.handle === 'in') {
        nextPoint.handleInX = handleX;
        nextPoint.handleInY = handleY;
        if (drag.mirror) {
          nextPoint.handleOutX = point.x * 2 - handleX;
          nextPoint.handleOutY = point.y * 2 - handleY;
        }
      } else {
        nextPoint.handleOutX = handleX;
        nextPoint.handleOutY = handleY;
        if (drag.mirror) {
          nextPoint.handleInX = point.x * 2 - handleX;
          nextPoint.handleInY = point.y * 2 - handleY;
        }
      }
      const nextPoints = currentPath.points.map((entry, index) => index === drag.pointIndex ? nextPoint : entry);
      onUpdateMotionPath(drag.clipId, nextPoints);
      return;
    }
    if ('promoteTo3D' in drag && drag.promoteTo3D) {
      onSetClip3D(drag.clipId, true);
      drag.promoteTo3D = false;
    }
    if (drag.mode === 'orbit') {
      const dx = e.clientX - drag.startClientX;
      const dy = e.clientY - drag.startClientY;
      setOrbitView((current) => ({
        ...current,
        yaw: drag.panMode ? drag.origYaw : drag.origYaw + dx * 0.42,
        pitch: drag.panMode ? drag.origPitch : Math.max(-82, Math.min(82, drag.origPitch + dy * 0.38)),
        panX: drag.panMode ? drag.origPanX - dx * 2.2 : drag.origPanX,
        panY: drag.panMode ? drag.origPanY - dy * 2.2 : drag.origPanY,
      }));
      return;
    }
    if (drag.mode === 'move-camera' || drag.mode === 'move-ortho-object') {
      // Ortho preview uses 0.42 screen pixels per 3D scene unit.
      const worldPerPixel = 1 / 0.42;
      const dx = (e.clientX - drag.startClientX) * scaleX * worldPerPixel;
      const dy = (e.clientY - drag.startClientY) * scaleY * worldPerPixel;
      let x = drag.origX, y = drag.origY, z = drag.origZ;
      if (drag.angle === 'top') { x += dx; z += dy; }
      else if (drag.angle === 'front') { x += dx; y += dy; }
      else if (drag.angle === 'right') { z += dx; y += dy; }
      else { x += dx; if (e.shiftKey) z += dy; else y += dy; }
      onMoveClipCanvas(drag.clipId, Math.round(x), Math.round(y), Math.round(z));
      return;
    }
    if (drag.mode === 'rotate-ortho-object') {
      const dx = (e.clientX - drag.startClientX) * scaleX;
      const dy = (e.clientY - drag.startClientY) * scaleY;
      const amountX = dx * 0.35;
      const amountY = dy * 0.35;
      if (drag.angle === 'orbit') {
        onTransformClipCanvas(drag.clipId, {
          rotationY: drag.origRotationY + amountX,
          rotationX: drag.origRotationX + amountY,
        });
      } else if (drag.angle === 'top') {
        onTransformClipCanvas(drag.clipId, {
          rotationY: drag.origRotationY + amountX,
          rotation: drag.origRotation + amountY,
        });
      } else if (drag.angle === 'front') {
        onTransformClipCanvas(drag.clipId, {
          rotation: drag.origRotation + amountX,
          rotationX: drag.origRotationX + amountY,
        });
      } else {
        onTransformClipCanvas(drag.clipId, {
          rotationY: drag.origRotationY + amountX,
          rotationX: drag.origRotationX + amountY,
        });
      }
      return;
    }
    if (drag.mode === 'rotate-axis') {
      const angle = Math.atan2(geometry.y - drag.centerY, geometry.x - drag.centerX);
      let delta = angle - drag.startAngle;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      const degrees = (delta * 180) / Math.PI;
      if (drag.axis === 'x') {
        let rotationX = drag.origRotationX + degrees;
        if (e.shiftKey) rotationX = Math.round(rotationX / 15) * 15;
        onTransformClipCanvas(drag.clipId, { rotationX });
      } else if (drag.axis === 'y') {
        let rotationY = drag.origRotationY + degrees;
        if (e.shiftKey) rotationY = Math.round(rotationY / 15) * 15;
        onTransformClipCanvas(drag.clipId, { rotationY });
      } else {
        let rotation = drag.origRotation + degrees;
        if (e.shiftKey) rotation = Math.round(rotation / 15) * 15;
        onTransformClipCanvas(drag.clipId, { rotation });
      }
      return;
    }
    if (drag.mode === 'rotate') {
      const compX = geometry.x;
      const compY = geometry.y;
      const angle = Math.atan2(compY - drag.centerY, compX - drag.centerX);
      let rotation = drag.origRotation + ((angle - drag.startAngle) * 180) / Math.PI;
      if (e.shiftKey) rotation = Math.round(rotation / 15) * 15;
      onTransformClipCanvas(drag.clipId, { rotation });
      return;
    }
    const dx = (e.clientX - drag.startClientX) * scaleX;
    const dy = (e.clientY - drag.startClientY) * scaleY;
    if (drag.mode === 'move') {
      onMoveClipCanvas(drag.clipId, Math.round(drag.origX + dx), Math.round(drag.origY + dy));
      return;
    }
    // Only layer-shape and mask drags carry these local-plane transform values.
    if (!('rotationRad' in drag) || !('scaleX' in drag) || !('scaleY' in drag)) return;
    const localDx = dx * Math.cos(drag.rotationRad) + dy * Math.sin(drag.rotationRad);
    const localDy = -dx * Math.sin(drag.rotationRad) + dy * Math.cos(drag.rotationRad);
    const unscaledDx = localDx / (Math.abs(drag.scaleX) || 1);
    const unscaledDy = localDy / (Math.abs(drag.scaleY) || 1);
    if (drag.mode === 'move-anchor') {
      onSetAnchorCanvas(drag.clipId, drag.origAnchorX + unscaledDx, drag.origAnchorY + unscaledDy);
      return;
    }
    if (drag.mode === 'resize-shape') {
      const width = Math.max(1, drag.origWidth + unscaledDx * 2 * drag.signX);
      const height = Math.max(1, drag.origHeight + unscaledDy * 2 * drag.signY);
      onResizeShapeCanvas(drag.clipId, width, height);
      return;
    }
    if (drag.mode === 'resize-text') {
      const ratioX = drag.signX === 0 ? 1 : Math.max(0.02, (drag.origWidth + unscaledDx * 2 * drag.signX) / drag.origWidth);
      const ratioY = drag.signY === 0 ? 1 : Math.max(0.02, (drag.origHeight + unscaledDy * 2 * drag.signY) / drag.origHeight);
      const ratio = drag.signX === 0 ? ratioY : drag.signY === 0 ? ratioX : Math.max(ratioX, ratioY);
      onTransformClipCanvas(drag.clipId, { scale: Math.max(0.1, drag.origScale * ratio) });
      return;
    }
    if (drag.mode === 'resize-scale') {
      const ratioX = drag.signX === 0 ? 1 : Math.max(0.02, (drag.origWidth + unscaledDx * 2 * drag.signX) / drag.origWidth);
      const ratioY = drag.signY === 0 ? 1 : Math.max(0.02, (drag.origHeight + unscaledDy * 2 * drag.signY) / drag.origHeight);
      if (drag.is3D) {
        onTransformClipCanvas(drag.clipId, {
          scaleX: Math.max(0.1, drag.origScaleX * ratioX),
          scaleY: Math.max(0.1, drag.origScaleY * ratioY),
        });
      } else {
        const ratio = drag.signX === 0 ? ratioY : drag.signY === 0 ? ratioX : Math.max(ratioX, ratioY);
        onTransformClipCanvas(drag.clipId, { scale: Math.max(0.1, drag.origScale * ratio) });
      }
      return;
    }
    if (!('origMask' in drag)) return;
    const original = drag.origMask;
    let nextMask: LayerMask;
    if (drag.mode === 'move-mask') {
      nextMask = {
        ...original,
        x: original.x + (unscaledDx / composition.width) * 100,
        y: original.y + (unscaledDy / composition.height) * 100,
      };
    } else if (drag.mode === 'resize-mask') {
      nextMask = {
        ...original,
        width: Math.max(1, original.width + (unscaledDx / composition.width) * 200 * (drag.signX ?? 1)),
        height: Math.max(1, original.height + (unscaledDy / composition.height) * 200 * (drag.signY ?? 1)),
      };
    } else {
      const endX = drag.startLocalX + unscaledDx;
      const endY = drag.startLocalY + unscaledDy;
      nextMask = {
        ...original,
        x: ((drag.startLocalX + endX) / 2 / composition.width) * 100,
        y: ((drag.startLocalY + endY) / 2 / composition.height) * 100,
        width: Math.max(1, (Math.abs(endX - drag.startLocalX) / composition.width) * 100),
        height: Math.max(1, (Math.abs(endY - drag.startLocalY) / composition.height) * 100),
      };
    }
    onUpdateMaskCanvas(drag.clipId, nextMask);
  };

  const handleCanvasPointerUp = (
    e: React.PointerEvent<HTMLCanvasElement>,
    canvas: HTMLCanvasElement,
    angle: ViewportCameraAngle = 'active'
  ) => {
    sendOpenFxPointerEvent(e, canvas, angle, 'up');
    if (rotoGestureRef.current) {
      const gesture = rotoGestureRef.current;
      rotoGestureRef.current = null;
      if (gesture.seeds.length > 0) onRotoBrushSelect?.(gesture.clipId, gesture.seeds, gesture.action, playheadTime, rotoAiMode);
      try { if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
      return;
    }
    if (paintGestureRef.current) {
      const gesture = paintGestureRef.current;
      onUpdatePaintStroke?.(gesture.clipId, gesture.stroke, true);
      paintGestureRef.current = null;
      try { if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
      return;
    }
    if (dragRef.current || penHandleRef.current) {
      try { canvas.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
      dragRef.current = null;
      penHandleRef.current = null;
    }
  };

  const viewAngles: ViewportCameraAngle[] =
    viewLayout === '1-view'
      ? [singleAngle]
      : viewLayout === '2-views-h' || viewLayout === '2-views-v'
      ? ['active', 'top']
      : viewLayout === '3-views'
      ? ['active', 'top', 'front']
      : ['active', 'top', 'front', 'right'];

  return (
    <section
      ref={monitorRef}
      aria-label="Composition Program Monitor"
      className="relative h-full w-full flex-1 min-w-0 bg-[#111215] flex flex-col min-h-0"
    >
      {/* Monitor Header Strip with View Modes (1 / 2H / 2V / 4 Quad) */}
      <div className="h-9 shrink-0 px-3 bg-[#16181D] border-b border-[#2B303A] flex items-center justify-between gap-2 relative z-30">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-semibold text-[#E6E8EC] truncate">
            {composition.name}
          </span>
          {tool === 'roto' && (
            <div className="flex items-center gap-2 rounded border border-[#31534A] bg-[#101B19] px-2 py-0.5 text-[9px] text-[#9FE6D3] whitespace-nowrap">
              <span className="font-semibold">Drag paint · Shift add · Alt remove</span>
              <select aria-label="Roto Brush AI model" title="Choose the pretrained matting model"
                value={rotoAiMode} onChange={(event) => setRotoAiMode(event.target.value as RotoAiMode)}
                className="rounded border border-[#31534A] bg-[#111B19] px-1.5 py-0.5 text-[9px] text-[#B9F2E2]">
                <option value="person">Person + Hair · MODNet</option>
                <option value="general">General Object · ISNet</option>
                <option value="temporal">Temporal Video · SAM 2.1 Tiny</option>
              </select>
              {rotoAiMode === 'temporal' && (
                <button type="button" onClick={() => { void onInstallTemporalRoto?.().catch(() => undefined); }}
                  className="rounded border border-[#3C7767] bg-[#17342D] px-2 py-0.5 text-[9px] text-[#C0F4E6] hover:bg-[#21483C]">
                  Install SAM 2
                </button>
              )}
              <span className="max-w-[170px] truncate text-[#7DD3C7]" title={rotoAiStatus ?? ''}>{rotoAiStatus ?? 'AI ready on first stroke'}</span>
              <label className="flex items-center gap-1.5 text-[#A8C7BA]">
                <span>Size {rotoBrushSize}px</span>
                <input aria-label="Roto Brush Size" type="range" min="8" max="96" step="1"
                  value={rotoBrushSize} onChange={(event) => setRotoBrushSize(Number(event.target.value))}
                  className="w-16 accent-[#5EEAD4]" />
              </label>
            </div>
          )}
          <span className="text-[10px] font-mono-tabular text-[#7E8594] whitespace-nowrap">{composition.width}×{composition.height} · {composition.fps}fps</span>
          {onUpdateComposition && (
            <select
              aria-label="Sequence Media Fit Mode"
              title="Choose how footage fits or crops in this sequence"
              value={composition.fitMode ?? 'contain'}
              onChange={(e) => onUpdateComposition({ fitMode: e.target.value as 'contain' | 'cover' | 'stretch' })}
              className="bg-[#111215] border border-[#2B303A] rounded px-1.5 py-0.5 text-[10px] text-[#C8CDD6] focus:outline-none"
            >
              <option value="cover">Crop to Fill</option>
              <option value="contain">Fit / Letterbox</option>
              <option value="stretch">Stretch</option>
            </select>
          )}
          {onUpdateComposition && composition.fitMode === 'cover' && (
            <details className="relative">
              <summary className="list-none cursor-pointer rounded border border-[#2B303A] bg-[#111215] px-2 py-0.5 text-[10px] text-[#C8CDD6] hover:border-[#3B82F6]">Crop Position</summary>
              <div className="absolute left-0 top-full mt-1 w-56 rounded border border-[#303744] bg-[#181A1F] p-2.5 shadow-2xl z-[90] space-y-2">
                <label className="block text-[10px] text-[#9BA1AD]">
                  Horizontal · {Math.round(composition.fitPositionX ?? 50)}%
                  <input
                    type="range"
                    aria-label="Crop Horizontal Position"
                    min={0}
                    max={100}
                    value={composition.fitPositionX ?? 50}
                    onChange={(e) => onUpdateComposition({ fitPositionX: Number(e.target.value) })}
                    className="mt-1 w-full studio-slider"
                  />
                </label>
                <label className="block text-[10px] text-[#9BA1AD]">
                  Vertical · {Math.round(composition.fitPositionY ?? 50)}%
                  <input
                    type="range"
                    aria-label="Crop Vertical Position"
                    min={0}
                    max={100}
                    value={composition.fitPositionY ?? 50}
                    onChange={(e) => onUpdateComposition({ fitPositionY: Number(e.target.value) })}
                    className="mt-1 w-full studio-slider"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => onUpdateComposition({ fitPositionX: 50, fitPositionY: 50 })}
                  className="text-[9px] text-[#93C5FD] hover:text-white"
                >Center Crop</button>
              </div>
            </details>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <select
            aria-label="Viewport Layout Mode"
            title="Preview layout"
            value={viewLayout}
            onChange={(event) => onChangeViewLayout(event.target.value as typeof viewLayout)}
            className="bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-[10px] text-[#C8CDD6] focus:outline-none"
          >
            <option value="1-view">1 View</option>
            <option value="2-views-h">2 Views · Horizontal</option>
            <option value="2-views-v">2 Views · Vertical</option>
            <option value="3-views">3 Views</option>
            <option value="4-views">Quad View</option>
          </select>

          {viewLayout === '1-view' && (
            <select
              aria-label="3D Camera View Angle"
              value={singleAngle}
              onChange={(e) =>
                setSingleAngle(e.target.value as ViewportCameraAngle)
              }
              className="bg-[#111215] border border-[#2B303A] rounded px-2 py-0.5 text-[11px] text-[#C8CDD6] focus:outline-none"
            >
              <option value="active">Active Camera</option>
              <option value="top">Top (Ortho)</option>
              <option value="front">Front (Ortho)</option>
              <option value="right">Right (Ortho)</option>
              <option value="orbit">Orbit 3D · Drag to rotate</option>
            </select>
          )}
          {viewLayout === '1-view' && singleAngle === 'orbit' && (
            <div className="flex items-center gap-1 rounded-md border border-[#4A3A65] bg-[#191521] px-1.5 py-1">
              <button type="button" onClick={() => setOrbitView((current) => ({ ...current, zoom: Math.max(0.2, current.zoom / 1.2) }))} title="3D Zoom Out" aria-label="3D Zoom Out" className="rounded p-1 text-[#C4B5FD] hover:bg-[#332747]"><ZoomOut className="h-3 w-3" /></button>
              <input aria-label="3D Orbit Zoom" title={`3D Orbit Zoom · ${orbitView.zoom.toFixed(1)}×`} type="range" min={0.2} max={15} step={0.1} value={orbitView.zoom} onChange={(event) => setOrbitView((current) => ({ ...current, zoom: Number(event.target.value) }))} className="w-20 studio-slider" />
              <span className="w-8 text-center font-mono-tabular text-[9px] text-[#D8C8F9]">{orbitView.zoom.toFixed(1)}×</span>
              <button type="button" onClick={() => setOrbitView((current) => ({ ...current, zoom: Math.min(15, current.zoom * 1.2) }))} title="3D Zoom In" aria-label="3D Zoom In" className="rounded p-1 text-[#C4B5FD] hover:bg-[#332747]"><ZoomIn className="h-3 w-3" /></button>
              <button type="button" onClick={() => setOrbitView(KINETIX_DEFAULT_ORBIT_VIEW)} title="Reset Orbit Camera" className="rounded border border-[#493A61] px-1.5 py-1 text-[9px] text-[#D8C8F9] hover:bg-[#332747]">Reset</button>
            </div>
          )}

          <select
            aria-label="Monitor Zoom"
            value={zoomMode}
            onChange={(e) => setZoomMode(e.target.value as typeof zoomMode)}
            className="bg-[#111215] border border-[#2B303A] rounded px-1.5 py-0.5 text-[11px] text-[#C8CDD6] focus:outline-none"
          >
            <option value="fit">Fit</option><option value="50">50%</option><option value="75">75%</option>
            <option value="100">100%</option><option value="125">125%</option><option value="150">150%</option>
            <option value="200">200%</option><option value="250">250%</option>
          </select>
          {['brush', 'clone', 'eraser'].includes(tool) && (
            <div className="flex items-center gap-2 rounded-md border border-[#3D394A] bg-[#17151E] px-2 py-1">
              <span className="text-[9px] font-semibold text-[#C7B8E8]">{tool === 'brush' ? 'Brush' : tool === 'clone' ? 'Clone' : 'Eraser'}</span>
              {tool !== 'eraser' && (
                <input aria-label="Paint color" title="Paint color" type="color" value={paintColor} onChange={(event) => setPaintColor(event.target.value)} className="h-5 w-6 cursor-pointer rounded border-0 bg-transparent p-0" />
              )}
              <label className="flex items-center gap-1 text-[9px] text-[#A6A4B4]">Size
                <input aria-label="Paint brush size" type="range" min="0.002" max="0.08" step="0.001" value={paintSize} onChange={(event) => setPaintSize(Number(event.target.value))} className="w-16 accent-[#A78BFA]" />
              </label>
              <label className="flex items-center gap-1 text-[9px] text-[#A6A4B4]">Opacity
                <input aria-label="Paint opacity" type="range" min="5" max="100" step="1" value={paintOpacity} onChange={(event) => setPaintOpacity(Number(event.target.value))} className="w-14 accent-[#A78BFA]" />
              </label>
              <select aria-label="Paint duration" value={paintDuration} onChange={(event) => setPaintDuration(event.target.value as 'frame' | 'clip')} className="rounded border border-[#363244] bg-[#111015] px-1.5 py-1 text-[9px] text-[#D9D2E8]">
                <option value="frame">This frame</option><option value="clip">Remainder of clip</option>
              </select>
              {tool === 'clone' && <span className="hidden 2xl:inline text-[8px] text-[#A6A4B4]">{cloneSourceRef.current ? 'Alt-click to resample' : 'Alt-click source'}</span>}
            </div>
          )}
          {onAlignLayers && alignmentTargetIds.length > 0 && (
            <details className="relative">
              <summary title="Align selected visual layers in Preview" className="list-none cursor-pointer rounded-md border border-[#35506D] bg-[#142235] px-2 py-1 text-[10px] font-semibold text-[#BBD9FA] hover:bg-[#1D3450]">Align ▾</summary>
              <div className="absolute right-0 top-full z-[100] mt-1 w-52 rounded-lg border border-[#34465B] bg-[#101923] p-2 shadow-2xl">
                <div className="mb-2 flex items-center justify-between gap-2 text-[9px] text-[#8FA9C6]">
                  <span>Align visual layers</span>
                  <span>{alignmentTargetIds.length === 1 ? 'to canvas' : 'to selection'}</span>
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {([
                    ['left', 'Left'], ['center-x', 'H Center'], ['right', 'Right'],
                    ['top', 'Top'], ['center-y', 'V Center'], ['bottom', 'Bottom'],
                  ] as const).map(([alignment, label]) => (
                    <button key={alignment} type="button" onClick={() => onAlignLayers(alignmentTargetIds, alignment)}
                      title={label === 'H Center' ? 'Align horizontal centers' : label === 'V Center' ? 'Align vertical centers' : 'Align ' + label.toLowerCase()}
                      className="rounded border border-[#2D4056] bg-[#192638] px-1.5 py-1.5 text-[9px] font-semibold text-[#D7E6F8] hover:border-[#60A5FA] hover:bg-[#243D59]">{label}</button>
                  ))}
                </div>
              </div>
            </details>
          )}
          <button type="button" onClick={() => selectedClipId && onRecordSelectedPose?.(selectedClipId)} disabled={!selectedClipId || !onRecordSelectedPose} title="Record transform keyframes at the current playhead" className="flex items-center gap-1 rounded-md border border-[#654B22] bg-[#2B2114] px-2 py-1 text-[10px] font-semibold text-[#FDE68A] hover:bg-[#423019] disabled:opacity-40"><Diamond className="h-3 w-3" /><span className="hidden 2xl:inline">Record Pose</span></button>
          <div className="flex items-center gap-1 rounded-md border border-[#3D4A61] bg-[#111A27] px-1.5 py-1">
            <button type="button" aria-label="Toggle HDR Float32 Preview" aria-pressed={hdrPreviewEnabled}
              title="Run scene-linear Float32 finishing on the composed preview. Original timeline decode/render is still 8-bit sRGB."
              onClick={() => setHdrPreviewEnabled((enabled) => !enabled)}
              className={`flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${hdrPreviewEnabled ? 'bg-[#1E3A5F] text-[#93C5FD]' : 'text-[#9BA1AD] hover:text-white'}`}>
              <Sun className="h-3 w-3" /> HDR Float
            </button>
            {hdrPreviewEnabled && (
              <>
                <input aria-label="HDR preview exposure stops" type="range" min={-3} max={3} step={0.1}
                  value={hdrExposureStops} onChange={(event) => setHdrExposureStops(Number(event.target.value))}
                  className="w-14 studio-slider" />
                <span className="w-8 text-right font-mono-tabular text-[9px] text-[#AFC4DD]">{hdrExposureStops.toFixed(1)}</span>
                <select aria-label="HDR preview working primaries" value={hdrPrimaries}
                  onChange={(event) => setHdrPrimaries(event.target.value as HdrPrimaries)}
                  className="rounded border border-[#303744] bg-[#0C1015] px-1 py-0.5 text-[9px] text-[#C8CDD6]">
                  <option value="rec709">709</option>
                  <option value="rec2020">2020</option>
                </select>
                <span title={hdrBackend === 'loading' ? 'Preparing compositor' : `HDR preview backend: ${hdrBackend}`}
                  className="font-mono text-[8px] uppercase text-[#7E91AA]">{hdrBackend === 'loading' ? '…' : hdrBackend}</span>
              </>
            )}
          </div>
          <select
            aria-label="Preview Render Quality"
            title="Adaptive preview resolution balances playback speed and image detail"
            value={previewQuality}
            onChange={(e) => setPreviewQuality(e.target.value as typeof previewQuality)}
            className="bg-[#111215] border border-[#2B303A] rounded px-1.5 py-0.5 text-[10px] text-[#C8CDD6] focus:outline-none"
          >
            <option value="auto">Auto Quality</option>
            <option value="low-latency">Low Latency · ⅓</option>
            <option value="draft">Draft · ½</option>
            <option value="balanced">Balanced · ¾</option>
            <option value="high">High · 1×</option>
            <option value="ultra">Ultra · up to 1.25×</option>
          </select>

          <button
            type="button"
            onClick={() => setShowWireframes((v) => !v)}
            title="Toggle 3D Wireframes & Guides"
            aria-label="Toggle 3D Wireframes"
            aria-pressed={showWireframes}
            className={`p-1 rounded transition-colors ${
              showWireframes
                ? 'bg-[#2B303A] text-[#A78BFA]'
                : 'text-[#9BA1AD] hover:text-white hover:bg-[#232730]'
            }`}
          >
            <Box className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setShowSafeMargins((v) => !v)}
            title="Toggle Title & Action Safe Guides"
            aria-label="Toggle Safe Margins"
            aria-pressed={showSafeMargins}
            className={`p-1 rounded transition-colors ${
              showSafeMargins
                ? 'bg-[#2B303A] text-[#3B82F6]'
                : 'text-[#9BA1AD] hover:text-white hover:bg-[#232730]'
            }`}
          >
            <Scan className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setShowTransparencyGrid((v) => !v)}
            title="Toggle Transparency Grid"
            aria-label="Toggle Transparency Grid"
            aria-pressed={showTransparencyGrid}
            className={`p-1 rounded transition-colors ${
              showTransparencyGrid
                ? 'bg-[#2B303A] text-[#3B82F6]'
                : 'text-[#9BA1AD] hover:text-white hover:bg-[#232730]'
            }`}
          >
            <Grid className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {inlineTextEditor && (
        <textarea
          autoFocus
          aria-label="Edit text directly in Preview"
          data-testid="preview-inline-text-editor"
          value={inlineTextEditor.value}
          onChange={(event) => setInlineTextEditor((current) => current ? { ...current, value: event.target.value } : current)}
          onBlur={() => finishInlineTextEdit(true)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') { event.preventDefault(); finishInlineTextEdit(false); }
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); event.currentTarget.blur(); }
          }}
          onPointerDown={(event) => event.stopPropagation()}
          spellCheck={false}
          style={{
            position: 'absolute',
            zIndex: 95,
            left: inlineTextEditor.left,
            top: inlineTextEditor.top,
            width: inlineTextEditor.width,
            height: inlineTextEditor.height,
            minWidth: 150,
            minHeight: 42,
            resize: 'both',
            transform: `rotate(${inlineTextEditor.rotation}rad)`,
            transformOrigin: 'center center',
            fontFamily: inlineTextEditor.fontFamily,
            fontSize: inlineTextEditor.fontSize,
            fontWeight: inlineTextEditor.fontWeight,
            lineHeight: 1.2,
            color: inlineTextEditor.color,
            textAlign: 'center',
            background: 'rgba(8, 14, 24, 0.88)',
            border: '1px solid #60A5FA',
            borderRadius: 4,
            padding: 6,
            outline: '2px solid rgba(59,130,246,0.22)',
          }}
          placeholder="Type your text…"
        />
      )}

      {/* Pen Tool Draft Action Bar */}
      {tool === 'pen' && (
        <div className="px-3 py-1.5 bg-[#1C2029] border-b border-[#3B82F6]/40 flex items-center justify-between text-xs">
          <span className="text-[#93C5FD]">
            Pen Tool Active: Click on canvas to place points ({penDraftPoints.length} placed)
          </span>
          <div className="flex items-center gap-1.5">
            {penDraftPoints.length >= 2 && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onCreatePathClip(penDraftPoints, false);
                    setPenDraftPoints([]);
                  }}
                  className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#3B82F6] text-white text-[11px] font-medium"
                >
                  <Check className="w-3 h-3" />
                  <span>Finish Open Path</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onCreatePathClip(penDraftPoints, true);
                    setPenDraftPoints([]);
                  }}
                  className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#8B5CF6] text-white text-[11px] font-medium"
                >
                  <Check className="w-3 h-3" />
                  <span>Close Shape</span>
                </button>
              </>
            )}
            {penDraftPoints.length > 0 && (
              <button
                type="button"
                onClick={() => setPenDraftPoints([])}
                className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#282D37] text-[#E6E8EC] text-[11px]"
              >
                <X className="w-3 h-3" />
                <span>Clear</span>
              </button>
            )}
          </div>
        </div>
      )}

      {tool === 'pin' && (
        <div className="px-3 py-1.5 bg-[#211D14] border-b border-[#F59E0B]/40 flex items-center justify-between text-xs">
          <span className="text-[#FDE68A]">Pin Tool Active · Click or drag inside a layer to move its pivot without shifting the artwork</span>
          <button
            type="button"
            disabled={!selectedClipId}
            onClick={() => selectedClipId && onSetAnchorCanvas(selectedClipId, 0, 0)}
            className="px-2 py-0.5 rounded bg-[#3A2B12] text-[#FDE68A] hover:bg-[#523B15] disabled:opacity-40 disabled:cursor-not-allowed text-[11px]"
          >Center Anchor</button>
        </div>
      )}

      {/* Viewport Grid (1 / 2H / 2V / 4 Quad) */}
      <div className="flex-1 min-h-0 p-3 overflow-hidden bg-[#0D0E11] flex items-center justify-center">
        <div
          data-testid="viewport-grid"
          data-layout={viewLayout}
          className={`w-full h-full grid gap-2 ${
            viewLayout === '1-view'
              ? 'grid-cols-1 grid-rows-1 place-items-center'
              : viewLayout === '2-views-h'
              ? 'grid-cols-2 grid-rows-1'
              : viewLayout === '2-views-v'
              ? 'grid-cols-1 grid-rows-2'
              : 'grid-cols-2 grid-rows-2'
          }`}
        >
          {viewAngles.map((angle) => (
            <div
              key={angle}
              data-view-angle={angle}
              onMouseEnter={() => setActiveZoomAngle(angle)}
              className={`relative border border-[#2B303A] overflow-hidden ${angle === 'active' && viewLayout === '3-views' ? 'row-span-2' : ''} ${
                angle === 'active' && showTransparencyGrid
                  ? 'checkerboard-bg'
                  : 'bg-black'
              } ${
                viewLayout === '1-view' && zoomMode === 'fit'
                  ? 'max-w-full max-h-full'
                  : 'w-full h-full'
              }`}
              style={
                viewLayout === '1-view' && zoomMode === 'fit'
                  ? {
                      aspectRatio: `${composition.width} / ${composition.height}`,
                      width: composition.width >= composition.height ? '100%' : 'auto',
                      height: composition.height > composition.width ? '100%' : 'auto',
                    }
                  : undefined
              }
            >
              {(viewLayout !== '1-view' || angle !== 'active') && (
                <div className="pointer-events-none absolute top-1.5 left-2 z-10 px-1.5 py-0.5 rounded bg-[#111215]/85 border border-[#2B303A] text-[10px] font-mono-tabular font-semibold tracking-wider text-[#E6E8EC] uppercase">
                  {angle === 'active' ? 'Active Camera' : `${angle} · Ortho`}
                </div>
              )}
              {selectedClipId && angle !== 'active' && angle !== 'orbit' && (
                <div className="pointer-events-none absolute bottom-2 right-2 z-20 rounded bg-[#111215]/85 border border-[#303744] px-2 py-1 text-[9px] text-[#9BA1AD]">
                  Move · Alt rotate
                </div>
              )}
              <div
                className={`absolute inset-0 overflow-hidden touch-none ${(tool === 'hand') ? (panDraggingAngle === angle ? 'cursor-grabbing' : 'cursor-grab') : ''}`}
                data-testid={`viewport-scroll-${angle}`}
                onWheel={(event) => handlePreviewWheel(event, angle)}
                onMouseEnter={() => setActiveZoomAngle(angle)}
                onPointerDown={(event) => handleViewportPanStart(event, angle)}
                onPointerMove={handleViewportPanMove}
                onPointerUp={handleViewportPanEnd}
                onPointerCancel={handleViewportPanEnd}
              >
                <div
                  className="min-w-full min-h-full flex items-center justify-center"
                  style={{
                    width: `${Math.max(100, viewportZooms[angle])}%`,
                    height: `${Math.max(100, viewportZooms[angle])}%`,
                    transform: `translate3d(${viewportPans[angle].x}px, ${viewportPans[angle].y}px, 0)`,
                    willChange: 'transform',
                  }}
                >
              <ViewportCanvasSlot
                angle={angle}
                tool={tool}
                composition={composition}
                tracks={tracks}
                clips={viewportClips}
                sharedSceneDocument={sharedSceneDocument}
                sharedSceneSelectedObjectId={sharedSceneSelectedObjectId}
                onSharedSceneSelect={onSharedSceneSelect}
                onSharedSceneDocumentChange={onSharedSceneDocumentChange}
                pendingSvgAsset={pendingSvgAsset}
                onSvgAssetConsumed={onSvgAssetConsumed}
                playheadTime={previewPlayheadTime}
                selectedClipId={selectedClipId}
                showSafeMargins={showSafeMargins}
                showTransparencyGrid={showTransparencyGrid}
                showWireframes={showWireframes}
                penDraftPoints={penDraftPoints}
                isPlaying={isPlaying}
                mediaCache={mediaCache}
                renderTick={renderTick}
                onMediaLoaded={handleMediaLoaded}
                zoomLevel={viewportZooms[angle]}
                renderScale={previewRenderScale}
                viewportOrbit={orbitView}
                previewOverflow={angle === 'active' ? previewOverflow : 0}
                hdrCompositor={hdrCompositor}
                hdrPreviewEnabled={hdrPreviewEnabled}
                hdrExposureStops={hdrExposureStops}
                hdrPrimaries={hdrPrimaries}
                onPointerDown={(tool === 'hand') ? undefined : handleCanvasPointerDown}
                onDoubleClick={(tool === 'hand') ? undefined : handleCanvasDoubleClick}
                onPointerMove={(tool === 'hand') ? undefined : handleCanvasPointerMove}
                onPointerUp={(tool === 'hand') ? undefined : handleCanvasPointerUp}
              />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Transport Controls Bar */}
      <div className="h-10 shrink-0 px-4 bg-[#16181D] border-t border-[#2B303A] flex items-center justify-between gap-4">
        <div data-testid="program-timecode" className="min-w-[116px]">
          {editingTimecode ? (
            <input
              autoFocus
              aria-label="Enter playhead timecode"
              value={timecodeDraft}
              onChange={(event) => setTimecodeDraft(event.target.value)}
              onBlur={commitTimecode}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  event.currentTarget.blur();
                }
              }}
              className="w-[116px] rounded border border-[#3B82F6] bg-[#0C1119] px-1.5 py-1 font-mono-tabular text-xs font-semibold text-[#93C5FD] outline-none"
            />
          ) : (
            <button
              type="button"
              title="Click to type a timecode and jump to that frame"
              aria-label="Edit current playhead timecode"
              onClick={() => {
                setTimecodeDraft(formatTimecode(playheadTime, composition.fps));
                setEditingTimecode(true);
              }}
              className="rounded px-1 py-1 font-mono-tabular text-xs font-semibold text-[#60A5FA] hover:bg-[#232730] hover:text-white"
            >
              {formatTimecode(playheadTime, composition.fps)}
            </button>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onSeek(0)}
            title="Jump to Start (Home)"
            aria-label="Jump to Start"
            className="p-1.5 rounded text-[#9BA1AD] hover:text-white hover:bg-[#232730] transition-colors"
          >
            <SkipBack className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => onStepFrame(-1)}
            title="Step Back 1 Frame (Left Arrow)"
            aria-label="Step Back 1 Frame"
            className="p-1.5 rounded text-[#9BA1AD] hover:text-white hover:bg-[#232730] transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onTogglePlay}
            title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className="w-8 h-7 rounded bg-[#3B82F6] hover:bg-[#2563EB] text-white flex items-center justify-center transition-colors mx-1"
          >
            {isPlaying ? (
              <Pause className="w-3.5 h-3.5 fill-current" />
            ) : (
              <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onStepFrame(1)}
            title="Step Forward 1 Frame (Right Arrow)"
            aria-label="Step Forward 1 Frame"
            className="p-1.5 rounded text-[#9BA1AD] hover:text-white hover:bg-[#232730] transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => onSeek(timelineEndTime)}
            title="Jump to Timeline End (End)"
            aria-label="Jump to Timeline End"
            className="p-1.5 rounded text-[#9BA1AD] hover:text-white hover:bg-[#232730] transition-colors"
          >
            <SkipForward className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-2 min-w-[92px] justify-end">
          <button
            type="button"
            onClick={onToggleLoop}
            title="Loop Playback"
            aria-label="Loop Playback"
            aria-pressed={loopEnabled}
            className={`p-1.5 rounded transition-colors ${
              loopEnabled
                ? 'bg-[#252932] text-[#3B82F6]'
                : 'text-[#9BA1AD] hover:text-white hover:bg-[#232730]'
            }`}
          >
            <Repeat className="w-3.5 h-3.5" />
          </button>
          <span className="font-mono-tabular text-[11px] text-[#7E8594]">
            {formatTimecode(timelineEndTime, composition.fps)}
          </span>
        </div>
      </div>
    </section>
  );
};
