import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Eye,
  EyeOff,
  Lock,
  Unlock,
  Plus,
  Diamond,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Scissors,
  Volume2,
  VolumeX,
  PenTool,
  Bookmark,
  Trash2,
  ArrowLeftRight,
  ArrowLeft,
  ArrowRight,
  MoveHorizontal,
  Timer,
  Activity,
  Waves,
} from 'lucide-react';
import {
  AnimatableProperty,
  Keyframe,
  TextAnimatorNumericProperty,
  TextAnimatorProperty,
  TextAnimatorColorKeyframe,
  TextContentKeyframe,
  CompositionSettings,
  EasingType,
  EffectType,
  MotionPresetItem,
  MediaKind,
  ShapeLayerProps,
  TimelineClip,
  TimelineMarker,
  TimelineTrack,
  TimelineTransition,
  ToolMode,
  WorkAreaRange,
  ClipSpeedChangeOptions,
  SpeedRampPoint,
} from '../types/editor';
import { clamp, findSnapTime, formatRulerTime, formatTimecode } from '../engine/timecode';
import {
  getClipSpeedAtLocalTime,
  getClipSourceElapsedTime,
  playbackRateToSpeedDurationPercent,
  speedDurationPercentToPlaybackRate,
} from '../engine/keyframes';
import {
  DEFAULT_TIMELINE_TRANSITION,
  findAdjacentOutgoingClip,
  findNearestTransitionPair,
  resolveTransitionPairForClip,
} from '../engine/transitions';
import { VoiceoverRecorder } from './VoiceoverRecorder';
import { Shared3DKeyframeTracks } from './Shared3DKeyframeTracks';
import { matchesShortcut } from '../data/keyboardShortcuts';
import {
  getVisibleTimelineItems,
  resolveTimelineFitScale,
  resolveTimelineVisibleRange,
  resolveTimelineClipWidth,
  sampleTimelineWaveform,
  timelineZoomFromSliderValue,
  timelineZoomSliderValue,
  TIMELINE_BASE_PX_PER_SECOND,
  TIMELINE_MAX_PX_PER_SECOND,
  TIMELINE_MIN_PX_PER_SECOND,
} from '../engine/timelineViewport';


const KEYFRAME_LANE_HEIGHT = 18;
const KEYFRAME_HEADER_HEIGHT = 22;
const KEYFRAME_PROPERTY_ORDER: AnimatableProperty[] = [
  'x', 'y', 'z', 'scale', 'scaleX', 'scaleY', 'scaleZ', 'rotation', 'rotationX', 'rotationY',
  'orientationX', 'orientationY', 'orientationZ', 'opacity',
  'anchorX', 'anchorY', 'anchorZ', 'shapeWidth', 'shapeHeight', 'volume',
  'maskX', 'maskY', 'maskWidth', 'maskHeight', 'maskFeather', 'maskOpacity',
];
const KEYFRAME_PROPERTY_LABELS: Record<AnimatableProperty, string> = {
  x: 'Position X', y: 'Position Y', z: 'Position Z', scale: 'Scale',
  scaleX: 'Scale X', scaleY: 'Scale Y', scaleZ: 'Scale Z',
  rotation: 'Rotation Z', rotationX: 'Rotation X', rotationY: 'Rotation Y',
  orientationX: 'Orientation X', orientationY: 'Orientation Y', orientationZ: 'Orientation Z',
  opacity: 'Opacity', anchorX: 'Anchor X', anchorY: 'Anchor Y', anchorZ: 'Anchor Z',
  shapeWidth: 'Shape Width', shapeHeight: 'Shape Height',
  volume: 'Volume', maskX: 'Mask X', maskY: 'Mask Y',
  maskWidth: 'Mask Width', maskHeight: 'Mask Height',
  maskFeather: 'Mask Feather', maskOpacity: 'Mask Opacity',
};

function getTrackKeyframeProperties(
  trackClips: TimelineClip[],
  selectedClipId: string | null,
  expanded: boolean,
  animatedOnly = false
): AnimatableProperty[] {
  if (!expanded) return [];
  const selected = trackClips.find((clip) => clip.id === selectedClipId);
  const properties = new Set<AnimatableProperty>();
  if (animatedOnly) {
    for (const [rawProperty, keyframes] of Object.entries(selected?.keyframes ?? {})) {
      if (keyframes?.length && KEYFRAME_PROPERTY_ORDER.includes(rawProperty as AnimatableProperty)) {
        properties.add(rawProperty as AnimatableProperty);
      }
    }
    return KEYFRAME_PROPERTY_ORDER.filter((property) => properties.has(property));
  }
  for (const clip of trackClips) {
    for (const [rawProperty, keyframes] of Object.entries(clip.keyframes ?? {})) {
      if (keyframes?.length && KEYFRAME_PROPERTY_ORDER.includes(rawProperty as AnimatableProperty)) {
        properties.add(rawProperty as AnimatableProperty);
      }
    }
  }
  if (selected?.kind === 'audio') {
    properties.add('volume');
  } else if (selected) {
    (['x', 'y', 'z', 'scale', 'rotation', 'rotationX', 'rotationY', 'opacity'] as AnimatableProperty[])
      .forEach((property) => properties.add(property));
    if (selected.is3D || selected.kind === 'camera' || selected.kind === 'light') {
      (['scaleX', 'scaleY', 'scaleZ', 'orientationX', 'orientationY', 'orientationZ', 'anchorZ'] as AnimatableProperty[])
        .forEach((property) => properties.add(property));
    }
    if (selected.shapeProps) {
      properties.add('shapeWidth');
      properties.add('shapeHeight');
    }
    if (selected.mask) {
      (['maskX', 'maskY', 'maskWidth', 'maskHeight', 'maskFeather', 'maskOpacity'] as AnimatableProperty[])
        .forEach((property) => properties.add(property));
    }
  }
  return KEYFRAME_PROPERTY_ORDER.filter((property) => properties.has(property));
}

function getClipKeyframeValue(clip: TimelineClip, property: AnimatableProperty): number {
  if (property === 'volume') return clip.volume;
  if (property === 'shapeWidth') return clip.shapeProps?.width ?? 100;
  if (property === 'shapeHeight') return clip.shapeProps?.height ?? 100;
  if (property === 'maskX' || property === 'maskY' || property === 'maskWidth' ||
      property === 'maskHeight' || property === 'maskFeather' || property === 'maskOpacity') {
    const maskKey = (property.slice(4, 5).toLowerCase() + property.slice(5)) as
      'x' | 'y' | 'width' | 'height' | 'feather' | 'opacity';
    const fallback = property === 'maskWidth' || property === 'maskHeight' ? 70 : property === 'maskOpacity' ? 100 : 0;
    return clip.mask?.[maskKey] ?? fallback;
  }
  if (property === 'scaleX' || property === 'scaleY' || property === 'scaleZ') {
    return clip.transform[property] ?? clip.transform.scale;
  }
  const value = clip.transform[property as keyof TimelineClip['transform']];
  return typeof value === 'number' ? value : 0;
}

interface TextAnimationSubtrack {
  id: string;
  label: string;
  kind: 'label' | 'animator' | 'trim' | 'content';
  keyframes: Array<Keyframe | TextAnimatorColorKeyframe | TextContentKeyframe>;
  animatorId?: string;
  property?: TextAnimatorProperty;
  trimField?: 'start' | 'end' | 'offset';
}

function getTextAnimationSubtracks(clip: TimelineClip | null): TextAnimationSubtrack[] {
  if (!clip?.textProps) return [];
  const rows: TextAnimationSubtrack[] = [
    { id: 'text-content', label: 'Text Content', kind: 'content', keyframes: clip.textProps.contentKeyframes ?? [] },
  ];
  (clip.textProps.animatorLayers ?? []).forEach((layer, index) => {
    rows.push({
      id: 'animator-' + layer.id,
      label: 'Animator ' + (index + 1) + ' · ' + layer.name,
      kind: 'label',
      keyframes: [],
      animatorId: layer.id,
    });
    Object.entries(layer.properties).forEach(([rawProperty, value]) => {
      const property = rawProperty as TextAnimatorProperty;
      if (typeof value === 'number') {
        rows.push({
          id: 'animator-' + layer.id + '-' + property,
          label: '↳ ' + property,
          kind: 'animator',
          keyframes: layer.keyframes?.[property as TextAnimatorNumericProperty] ?? [],
          animatorId: layer.id,
          property,
        });
      } else if (typeof value === 'string' && (property === 'fillColor' || property === 'strokeColor')) {
        rows.push({
          id: 'animator-' + layer.id + '-' + property,
          label: '↳ ' + property,
          kind: 'animator',
          keyframes: layer.colorKeyframes?.[property] ?? [],
          animatorId: layer.id,
          property,
        });
      }
    });
  });
  const trim = clip.textProps.trimPath;
  if (trim?.enabled || Object.values(trim?.keyframes ?? {}).some((frames) => Boolean(frames?.length))) {
    rows.push({ id: 'trim-path', label: 'Trim Path', kind: 'label', keyframes: [] });
    (['start', 'end', 'offset'] as const).forEach((field) => {
      rows.push({
        id: 'trim-' + field,
        label: '↳ ' + field[0].toUpperCase() + field.slice(1),
        kind: 'trim',
        keyframes: trim?.keyframes?.[field] ?? [],
        trimField: field,
      });
    });
  }
  rows.push({
    id: 'path-curve',
    label: 'Path / Curve Motion',
    kind: 'label',
    keyframes: [],
  });
  return rows;
}

const TimelineClipMediaPreview = React.memo<{
  src: string;
  kind: 'video' | 'image';
  sourceTime: number;
}>(({ src, kind, sourceTime }) => {
  const [failed, setFailed] = useState(false);
  const [frameReady, setFrameReady] = useState(false);

  useEffect(() => {
    setFailed(false);
    setFrameReady(false);
  }, [src, kind, sourceTime]);

  if (failed || !src) return null;
  if (kind === 'image') {
    return <img src={src} alt="" loading="lazy" decoding="async" draggable={false}
      onError={() => setFailed(true)} className="h-full w-full object-cover opacity-85" />;
  }
  return (
    <video src={src} muted playsInline preload="metadata" tabIndex={-1} aria-hidden="true"
      onLoadedMetadata={(event) => {
        const video = event.currentTarget;
        if (!Number.isFinite(video.duration)) return;
        const targetTime = clamp(sourceTime, 0, Math.max(0, video.duration - 0.04));
        if (targetTime > 0.015 && Math.abs(video.currentTime - targetTime) > 0.015) {
          try { video.currentTime = targetTime; } catch { setFailed(true); }
        } else setFrameReady(true);
      }}
      onLoadedData={() => { if (sourceTime <= 0.015) setFrameReady(true); }}
      onSeeked={() => setFrameReady(true)}
      onError={() => setFailed(true)}
      className={'h-full w-full object-cover transition-opacity duration-150 ' + (frameReady ? 'opacity-85' : 'opacity-0')}
    />
  );
});

interface TimelinePanelProps {
  composition: CompositionSettings;
  sharedSceneDocument?: string;
  sharedSceneSelectedObjectId?: string | null;
  onSharedSceneSelect?: (id: string) => void;
  onSharedSceneDocumentChange?: (document: string) => void;
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  playheadTime: number;
  isPlaying?: boolean;
  selectedClipId: string | null;
  selectionIds?: string[];
  tool: ToolMode;
  onChangeTool: (tool: ToolMode) => void;
  snapEnabled: boolean;
  markers?: TimelineMarker[];
  workArea?: WorkAreaRange;
  onAddMarker?: (time: number) => void;
  onRemoveMarker?: (markerId: string) => void;
  onSetWorkArea?: (edge: 'in' | 'out', time: number) => void;
  onToggleWorkArea?: () => void;
  onSeek: (time: number) => void;
  onSelectClip: (clipId: string | null) => void;
  onRenameClip?: (clipId: string, name: string) => void;
  onRenameTrack?: (trackId: string, name: string) => void;
  onSelectionChange?: (clipIds: string[]) => void;
  onMoveClip: (clipId: string, newStart: number, newTrackId?: string) => void;
  onTrimClip: (clipId: string, edge: 'left' | 'right', newEdgeTime: number) => void;
  onRippleTrim?: (clipId: string, edge: 'left' | 'right', newEdgeTime: number) => void;
  onRollingTrim?: (clipId: string, edge: 'left' | 'right', newEdgeTime: number) => void;
  onSlipClip?: (clipId: string, deltaTimeline: number) => void;
  onSlideClip?: (clipId: string, deltaTimeline: number) => void;
  onSplitClip: (clipIds: string[], splitTime: number) => void;
  onRippleDeleteClip?: (clipId: string) => void;
  onDeleteGap?: (trackId: string, start: number, duration: number) => void;
  onToggleTrackFlag: (
    trackId: string,
    flag: 'visible' | 'muted' | 'solo' | 'locked' | 'targeted' | 'syncLocked'
  ) => void;
  onAddTrack: (kind: 'video' | 'audio') => void;
  onDropAssetOnTrack: (assetId: string, trackId: string, time: number) => void;
  onDropAssetsOnTrack?: (assetIds: string[], trackId: string, time: number) => void;
  onUpdateKeyframeEasing: (
    clipId: string,
    prop: AnimatableProperty,
    kfId: string,
    easing: EasingType
  ) => void;
  onMoveKeyframe?: (
    clipId: string,
    prop: AnimatableProperty,
    kfId: string,
    time: number,
    value: number
  ) => void;
  onSetKeyframeAtTime?: (clipId: string, prop: AnimatableProperty, localTime: number, value: number) => void;
  onUpdateTrackAudio?: (trackId: string, patch: Partial<Pick<TimelineTrack, 'volumeDb'>>) => void;
  onDeleteKeyframe: (clipId: string, prop: AnimatableProperty, kfId: string) => void;
  onDeleteKeyframes?: (items: { clipId: string; prop: AnimatableProperty; kfId: string }[]) => void;
  onUpdateTextProps?: (clipId: string, patch: Partial<NonNullable<TimelineClip['textProps']>>) => void;
  onPasteKeyframes?: (clipId: string, keyframes: { prop: AnimatableProperty; time: number; value: number; easing: EasingType }[], localStart: number) => void;
  onAddVoiceover?: (file: File) => void;
  onDropEffect?: (clipId: string, effectType: EffectType) => void;
  onDropEffectToSelection?: (clipIds: string[], effectType: EffectType) => void;
  onDropPreset?: (clipId: string, item: MotionPresetItem) => void;
  onDropPresetToSelection?: (clipIds: string[], item: MotionPresetItem) => void;
  onDropTransitionAtEditPoint?: (incomingClipId: string, item: MotionPresetItem) => void;
  onSetTransitionAtEditPoint?: (incomingClipId: string, transition: TimelineTransition | null) => void;
  onMoveClips?: (clipIds: string[], deltaTime: number, primaryClipId: string, targetTrackId?: string) => void;
  onDeleteClips?: (clipIds: string[]) => void;
  onCopyClips?: (clipIds: string[]) => void;
  onPasteClips?: () => void;
  canPasteClips?: boolean;
  onSetClipSpeed?: (clipIds: string[], speed: number, options?: ClipSpeedChangeOptions) => void;
  onUpdateSpeedRamp?: (clipId: string, points: SpeedRampPoint[]) => void;
  onToggleLayerSwitch?: (clipId: string, flag: 'enabled' | 'locked' | 'solo' | 'is3D' | 'motionBlur') => void;
  onAddLayer?: (kind: MediaKind, shapeType?: ShapeLayerProps['shapeType'], solidColor?: string) => void;
  onNestSelection?: (clipIds: string[]) => void;
  onOpenPrecomp?: (clipId: string) => void;
  panelHeight?: number;
  onOpenGraphEditor?: (clipId: string, property?: AnimatableProperty, keyframeId?: string) => void;
  revealAnimatedPropertiesShortcut?: string;
}

export const TimelinePanel: React.FC<TimelinePanelProps> = ({
  composition,
  sharedSceneDocument = '',
  sharedSceneSelectedObjectId = null,
  onSharedSceneSelect,
  onSharedSceneDocumentChange,
  tracks,
  clips,
  playheadTime,
  isPlaying = false,
  selectedClipId,
  selectionIds,
  tool,
  onChangeTool,
  snapEnabled,
  markers = [],
  workArea,
  onAddMarker,
  onRemoveMarker,
  onSetWorkArea,
  onToggleWorkArea,
  onSeek,
  onSelectClip,
  onRenameClip,
  onRenameTrack,
  onSelectionChange,
  onMoveClip,
  onTrimClip,
  onRippleTrim,
  onRollingTrim,
  onSlipClip,
  onSlideClip,
  onSplitClip,
  onRippleDeleteClip,
  onDeleteGap,
  onToggleTrackFlag,
  onAddTrack,
  onDropAssetOnTrack,
  onDropAssetsOnTrack,
  onUpdateKeyframeEasing,
  onMoveKeyframe,
  onSetKeyframeAtTime,
  onUpdateTrackAudio,
  onDeleteKeyframe,
  onDeleteKeyframes,
  onUpdateTextProps,
  onPasteKeyframes,
  onAddVoiceover,
  onDropEffect,
  onDropEffectToSelection,
  onDropPreset,
  onDropPresetToSelection,
  onDropTransitionAtEditPoint,
  onSetTransitionAtEditPoint,
  onMoveClips,
  onDeleteClips,
  onCopyClips,
  onPasteClips,
  canPasteClips = false,
  onSetClipSpeed,
  onUpdateSpeedRamp,
  onToggleLayerSwitch,
  onAddLayer,
  onNestSelection,
  onOpenPrecomp,
  panelHeight = 300,
  onOpenGraphEditor,
  revealAnimatedPropertiesShortcut = 'U',

}) => {
  const [pxPerSecond, setPxPerSecond] = useState(() => {
    try {
      const raw = window.localStorage.getItem('kinetix_timeline_horizontal_zoom');
      const stored = raw === null ? TIMELINE_BASE_PX_PER_SECOND : Number(raw);
      return Number.isFinite(stored)
        ? clamp(stored, TIMELINE_MIN_PX_PER_SECOND, TIMELINE_MAX_PX_PER_SECOND)
        : TIMELINE_BASE_PX_PER_SECOND;
    } catch { return TIMELINE_BASE_PX_PER_SECOND; }
  });
  const [verticalTimelineZoom, setVerticalTimelineZoom] = useState(() => {
    try {
      const raw = window.localStorage.getItem('kinetix_timeline_vertical_zoom');
      const stored = raw === null ? 100 : Number(raw);
      return Number.isFinite(stored) ? clamp(stored, 10, 400) : 100;
    } catch { return 100; }
  });
  const [timelineToolsOpen, setTimelineToolsOpen] = useState(false);
  const [trackHeaderWidth, setTrackHeaderWidth] = useState(() => {
    try {
      const stored = Number(window.localStorage.getItem('kinetix_timeline_track_header_width'));
      return Number.isFinite(stored) && stored >= 132 && stored <= 420 ? stored : 208;
    } catch { return 208; }
  });
  const trackHeaderResizeRef = useRef<{ pointerId: number; startX: number; width: number } | null>(null);
  const pendingZoomAnchorRef = useRef<{ time: number; viewportX: number } | null>(null);
  const pendingVerticalZoomAnchorRef = useRef<{ logicalY: number; viewportY: number } | null>(null);
  const [editingTrackId, setEditingTrackId] = useState<string | null>(null);
  const [editingTrackName, setEditingTrackName] = useState('');
  const trackRenameCancelledRef = useRef(false);
  const [trackHeightOverrides, setTrackHeightOverrides] = useState<Record<string, number>>({});
  const trackHeightResizeRef = useRef<{ pointerId: number; trackId: string; startY: number; height: number } | null>(null);
  const timelineHorizontalRailRef = useRef<HTMLDivElement>(null);
  const timelineHorizontalDragRef = useRef<{ pointerId: number; startX: number; startScroll: number; railWidth: number; totalWidth: number; viewportWidth: number } | null>(null);
  const timelineScrollFrameRef = useRef<number | null>(null);
  const pendingTimelineScrollLeftRef = useRef(0);
  const [timelineScrollLeft, setTimelineScrollLeft] = useState(0);
  const [timelineViewportWidth, setTimelineViewportWidth] = useState(0);
  const [selectedGap, setSelectedGap] = useState<{ trackId: string; start: number; duration: number } | null>(null);
  const [gainPenMode, setGainPenMode] = useState(false);
  const [expandedKeyframeTrackIds, setExpandedKeyframeTrackIds] = useState<string[]>([]);
  const [revealAnimatedPropertiesOnly, setRevealAnimatedPropertiesOnly] = useState(false);
  const [selectedKf, setSelectedKf] = useState<{
    clipId: string;
    prop: AnimatableProperty;
    kfId: string;
    easing: EasingType;
  } | null>(null);
  const [selectedKfGroup, setSelectedKfGroup] = useState<{ clipId: string; prop: AnimatableProperty; kfId: string; easing: EasingType }[]>([]);
  const [keyframeClipboard, setKeyframeClipboard] = useState<{ prop: AnimatableProperty; time: number; value: number; easing: EasingType }[] | null>(null);
  const [keyframeContextMenu, setKeyframeContextMenu] = useState<{ x: number; y: number; clipId: string; prop: AnimatableProperty; kfId: string } | null>(null);
  const [layerContextMenu, setLayerContextMenu] = useState<{ x: number; y: number; clipId: string } | null>(null);
  const [motionBlurMenu, setMotionBlurMenu] = useState<{ x: number; y: number } | null>(null);
  const [speedDurationDialog, setSpeedDurationDialog] = useState<{
    clipIds: string[];
    speed: string;
    duration: string;
    linked: boolean;
    reversed: boolean;
    ripple: boolean;
    maintainAudioPitch: boolean;
  } | null>(null);
  const [rateStretchPreview, setRateStretchPreview] = useState<{
    clipId: string; start: number; duration: number; speed: number;
  } | null>(null);

  useEffect(() => {
    const onRevealAnimatedProperties = (event: KeyboardEvent) => {
      if (!matchesShortcut(event, revealAnimatedPropertiesShortcut)) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' || target.isContentEditable)) return;
      const selected = clips.find((clip) => clip.id === selectedClipId);
      if (!selected) return;
      const hasLayerKeyframes = Object.values(selected.keyframes ?? {}).some((frames) => Boolean(frames?.length));
      const hasTextKeyframes = selected.kind === 'text' &&
        getTextAnimationSubtracks(selected).some((lane) => lane.keyframes.length > 0);
      if (!hasLayerKeyframes && !hasTextKeyframes) return;
      event.preventDefault();
      setExpandedKeyframeTrackIds((current) => current.includes(selected.trackId) ? current : [...current, selected.trackId]);
      setRevealAnimatedPropertiesOnly(true);
    };
    window.addEventListener('keydown', onRevealAnimatedProperties);
    return () => window.removeEventListener('keydown', onRevealAnimatedProperties);
  }, [clips, selectedClipId, revealAnimatedPropertiesShortcut]);

  useEffect(() => {
    if (!timelineToolsOpen) return;
    const dismissOutside = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target?.closest('[data-kinetix-timeline-tools]')) setTimelineToolsOpen(false);
    };
    const dismissEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setTimelineToolsOpen(false);
    };
    window.addEventListener('pointerdown', dismissOutside);
    window.addEventListener('keydown', dismissEscape);
    return () => {
      window.removeEventListener('pointerdown', dismissOutside);
      window.removeEventListener('keydown', dismissEscape);
    };
  }, [timelineToolsOpen]);

  const [selectedTransitionIncomingId, setSelectedTransitionIncomingId] = useState<string | null>(null);
  const [transitionClipboard, setTransitionClipboard] = useState<TimelineTransition | null>(null);
  const [transitionContextMenu, setTransitionContextMenu] = useState<{ x: number; y: number; incomingClipId: string } | null>(null);
  const [transitionDropPreview, setTransitionDropPreview] = useState<{ trackId: string; incomingClipId: string } | null>(null);
  const [transitionResizePreview, setTransitionResizePreview] = useState<{ incomingClipId: string; duration: number } | null>(null);
  const transitionResizeRef = useRef<{ pointerId: number; incomingClipId: string; edge: 'left' | 'right'; startX: number; startDuration: number; lastDuration: number } | null>(null);
  const [editingClipId, setEditingClipId] = useState<string | null>(null);
  const [editingClipName, setEditingClipName] = useState('');
  const renameCancelledRef = useRef(false);
  const commitClipRename = (clipId: string | null = editingClipId) => {
    if (!renameCancelledRef.current && clipId && editingClipName.trim()) {
      onRenameClip?.(clipId, editingClipName.trim().slice(0, 120));
    }
    renameCancelledRef.current = false;
    setEditingClipId(null);
  };

  const getTransitionDurationLimits = (incoming: TimelineClip) => {
    const outgoing = findAdjacentOutgoingClip(clips, incoming, composition.fps);
    const minimum = 2 / Math.max(1, composition.fps);
    const maximum = outgoing
      ? Math.max(minimum, Math.min(3.5, outgoing.duration * 2, incoming.duration * 2))
      : minimum;
    return { minimum, maximum };
  };

  const startTransitionResize = (
    event: React.PointerEvent<HTMLDivElement>,
    incoming: TimelineClip,
    edge: 'left' | 'right'
  ) => {
    if (event.button !== 0 || !incoming.transitionIn || transitionResizeRef.current) return;
    const track = tracks.find((item) => item.id === incoming.trackId);
    if (track?.locked) return;
    event.preventDefault();
    event.stopPropagation();
    const duration = transitionResizePreview?.incomingClipId === incoming.id
      ? transitionResizePreview.duration
      : incoming.transitionIn.duration;
    transitionResizeRef.current = {
      pointerId: event.pointerId,
      incomingClipId: incoming.id,
      edge,
      startX: event.clientX,
      startDuration: duration,
      lastDuration: duration,
    };
    setSelectedTransitionIncomingId(incoming.id);
    setTransitionResizePreview({ incomingClipId: incoming.id, duration });
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const moveTransitionResize = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = transitionResizeRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    const incoming = clips.find((item) => item.id === drag.incomingClipId);
    if (!incoming) return;
    const limits = getTransitionDurationLimits(incoming);
    const direction = drag.edge === 'right' ? 1 : -1;
    const deltaSeconds = ((event.clientX - drag.startX) / Math.max(1, pxPerSecond)) * direction * 2;
    const duration = clamp(drag.startDuration + deltaSeconds, limits.minimum, limits.maximum);
    drag.lastDuration = duration;
    setTransitionResizePreview({ incomingClipId: drag.incomingClipId, duration });
  };

  const finishTransitionResize = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = transitionResizeRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    const incoming = clips.find((item) => item.id === drag.incomingClipId);
    if (incoming?.transitionIn && Math.abs(incoming.transitionIn.duration - drag.lastDuration) > 0.001) {
      onSetTransitionAtEditPoint?.(incoming.id, { ...incoming.transitionIn, duration: drag.lastDuration });
    }
    transitionResizeRef.current = null;
    setTransitionResizePreview(null);
  };

  const showTransitionContextMenu = (event: React.MouseEvent, incomingClipId: string) => {
    event.preventDefault();
    event.stopPropagation();
    setSelectedTransitionIncomingId(incomingClipId);
    setTransitionContextMenu({
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - 190)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - 150)),
      incomingClipId,
    });
  };

  const lanesScrollRef = useRef<HTMLDivElement>(null);
  const trackHeadersScrollRef = useRef<HTMLDivElement>(null);
  const clipsByTrack = useMemo(() => {
    const grouped = new Map<string, TimelineClip[]>();
    clips.forEach((clip) => {
      const lane = grouped.get(clip.trackId);
      if (lane) lane.push(clip);
      else grouped.set(clip.trackId, [clip]);
    });
    grouped.forEach((lane) => lane.sort((left, right) => left.start - right.start));
    return grouped;
  }, [clips]);
  const editPointTimes = useMemo(
    () => Array.from(new Set(clips.flatMap((clip) => [clip.start, clip.start + clip.duration]))).sort((a, b) => a - b),
    [clips]
  );
  const seekToAdjacentEditPoint = (direction: -1 | 1) => {
    const tolerance = 0.5 / Math.max(1, composition.fps);
    const target = direction > 0
      ? editPointTimes.find((time) => time > playheadTime + tolerance)
      : [...editPointTimes].reverse().find((time) => time < playheadTime - tolerance);
    if (target !== undefined) onSeek(target);
  };
  const syncHeaderScroll = (event: React.UIEvent<HTMLDivElement>) => {
    const lanes = lanesScrollRef.current;
    if (lanes && Math.abs(lanes.scrollTop - event.currentTarget.scrollTop) > 1) {
      lanes.scrollTop = event.currentTarget.scrollTop;
    }
  };
  const syncLaneScroll = (event: React.UIEvent<HTMLDivElement>) => {
    const headers = trackHeadersScrollRef.current;
    if (headers && Math.abs(headers.scrollTop - event.currentTarget.scrollTop) > 1) {
      headers.scrollTop = event.currentTarget.scrollTop;
    }
    pendingTimelineScrollLeftRef.current = event.currentTarget.scrollLeft;
    if (timelineScrollFrameRef.current === null) {
      timelineScrollFrameRef.current = window.requestAnimationFrame(() => {
        timelineScrollFrameRef.current = null;
        setTimelineScrollLeft(pendingTimelineScrollLeftRef.current);
      });
    }
  };

  useEffect(() => {
    const viewport = lanesScrollRef.current;
    if (!viewport) return;
    const content = viewport.firstElementChild as HTMLElement | null;
    const updateSize = () => {
      setTimelineViewportWidth(viewport.clientWidth);
      setTimelineScrollLeft(viewport.scrollLeft);
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(viewport);
    if (content) observer.observe(content);
    window.addEventListener('resize', updateSize);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', updateSize);
    };
  }, []);

  useEffect(() => () => {
    if (timelineScrollFrameRef.current !== null) {
      window.cancelAnimationFrame(timelineScrollFrameRef.current);
    }
  }, []);

  useEffect(() => {
    try { window.localStorage.setItem('kinetix_timeline_track_header_width', String(trackHeaderWidth)); }
    catch { /* Session-only when storage is unavailable. */ }
  }, [trackHeaderWidth]);

  useLayoutEffect(() => {
    const anchor = pendingZoomAnchorRef.current;
    const element = lanesScrollRef.current;
    if (!anchor || !element) return;
    element.scrollLeft = Math.max(0, anchor.time * pxPerSecond - anchor.viewportX);
    pendingZoomAnchorRef.current = null;
  }, [pxPerSecond]);

  useLayoutEffect(() => {
    const anchor = pendingVerticalZoomAnchorRef.current;
    const viewport = lanesScrollRef.current;
    if (!anchor || !viewport) return;
    viewport.scrollTop = Math.max(0, anchor.logicalY * verticalTimelineZoom / 100 - anchor.viewportY);
    pendingVerticalZoomAnchorRef.current = null;
  }, [verticalTimelineZoom]);

  useEffect(() => {
    try { window.localStorage.setItem('kinetix_timeline_horizontal_zoom', String(pxPerSecond)); }
    catch { /* Session-only when storage is unavailable. */ }
  }, [pxPerSecond]);

  useEffect(() => {
    try { window.localStorage.setItem('kinetix_timeline_vertical_zoom', String(verticalTimelineZoom)); }
    catch { /* Session-only when storage is unavailable. */ }
  }, [verticalTimelineZoom]);

  const keyframeLaneHeight = Math.max(10, Math.round(KEYFRAME_LANE_HEIGHT * verticalTimelineZoom / 100));
  const keyframeHeaderHeight = Math.max(10, Math.round(KEYFRAME_HEADER_HEIGHT * verticalTimelineZoom / 100));

  const getTrackBaseHeight = (track: TimelineTrack) =>
    clamp(Math.round((trackHeightOverrides[track.id] ?? track.height) * verticalTimelineZoom / 100), 10, 600);

  const timelineCanvasContentHeight = useMemo(() => {
    const tracksHeight = tracks.reduce((total, track) => {
      const trackClips = clipsByTrack.get(track.id) ?? [];
      const activeTrackClip = trackClips.find((clip) => clip.id === selectedClipId) ?? trackClips[0] ?? null;
      const baseHeight = getTrackBaseHeight(track);
      const expandedClip = expandedKeyframeTrackIds.includes(track.id) ? activeTrackClip : null;
      const laneProperties = getTrackKeyframeProperties(trackClips, expandedClip?.id ?? null, Boolean(expandedClip), revealAnimatedPropertiesOnly);
      const textAnimationLanes = expandedClip?.kind === 'text'
        ? getTextAnimationSubtracks(expandedClip).filter((lane) => !revealAnimatedPropertiesOnly || lane.keyframes.length > 0)
        : [];
      return total + baseHeight + (expandedClip
        ? keyframeHeaderHeight + (laneProperties.length + textAnimationLanes.length) * keyframeLaneHeight
        : 0);
    }, 0);
    return 28 + tracksHeight;
  }, [
    tracks, clipsByTrack, selectedClipId, expandedKeyframeTrackIds, revealAnimatedPropertiesOnly,
    trackHeightOverrides, verticalTimelineZoom, keyframeHeaderHeight, keyframeLaneHeight,
  ]);

  const handleTrackHeightResizeStart = (
    event: React.PointerEvent<HTMLElement>,
    track: TimelineTrack,
    height: number,
    edge: 'top' | 'bottom' = 'bottom'
  ) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    trackHeightResizeRef.current = { pointerId: event.pointerId, trackId: track.id, startY: event.clientY, height };
    const origin = trackHeightResizeRef.current;
    const move = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== origin.pointerId) return;
      const pointerDelta = moveEvent.clientY - origin.startY;
      const edgeDirection = edge === 'top' ? -1 : 1;
      const nextVisibleHeight = clamp(Math.round(origin.height + pointerDelta * edgeDirection), 10, 600);
      const nextBaseHeight = clamp(Math.round(nextVisibleHeight * 100 / verticalTimelineZoom), 1, 6000);
      setTrackHeightOverrides((previous) => previous[track.id] === nextBaseHeight ? previous : { ...previous, [track.id]: nextBaseHeight });
    };
    const finish = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== origin.pointerId) return;
      trackHeightResizeRef.current = null;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  };

  const getTimelineHorizontalMetrics = () => {
    const viewport = lanesScrollRef.current;
    const rail = timelineHorizontalRailRef.current;
    const viewWidth = Math.max(1, timelineViewportWidth || viewport?.clientWidth || 1);
    const fullWidth = Math.max(viewWidth, totalWidth);
    const railWidth = Math.max(1, rail?.clientWidth || viewWidth);
    const thumbWidth = Math.min(railWidth, Math.max(22, viewWidth / fullWidth * railWidth));
    const maxScroll = Math.max(0, fullWidth - viewWidth);
    const left = maxScroll > 0 ? timelineScrollLeft / maxScroll * Math.max(0, railWidth - thumbWidth) : 0;
    return { viewWidth, fullWidth, railWidth, thumbWidth, maxScroll, left };
  };

  const beginTimelineHorizontalScrollDrag = (event: React.PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || timelineHorizontalDragRef.current) return;
    const viewport = lanesScrollRef.current;
    const metrics = getTimelineHorizontalMetrics();
    if (!viewport || !timelineHorizontalRailRef.current || metrics.maxScroll <= 0 || metrics.railWidth <= 0) return;
    event.preventDefault();
    event.stopPropagation();
    const drag = { pointerId: event.pointerId, startX: event.clientX, startScroll: viewport.scrollLeft,
      railWidth: metrics.railWidth, totalWidth: metrics.fullWidth, viewportWidth: metrics.viewWidth };
    timelineHorizontalDragRef.current = drag;
    const move = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== drag.pointerId) return;
      const nextScroll = clamp(drag.startScroll + (moveEvent.clientX - drag.startX) * drag.totalWidth / drag.railWidth,
        0, Math.max(0, drag.totalWidth - drag.viewportWidth));
      viewport.scrollLeft = nextScroll;
    };
    const finish = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== drag.pointerId) return;
      timelineHorizontalDragRef.current = null;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  };

  const handleTimelineHorizontalRailPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    const viewport = lanesScrollRef.current;
    const metrics = getTimelineHorizontalMetrics();
    if (!viewport || metrics.maxScroll <= 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const clickX = event.clientX - rect.left;
    const nextScroll = clamp(clickX / metrics.railWidth * metrics.fullWidth - metrics.viewWidth / 2, 0, metrics.maxScroll);
    viewport.scrollLeft = nextScroll;
    setTimelineScrollLeft(nextScroll);
  };

  const handleTrackHeaderResizeStart = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || trackHeaderResizeRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    trackHeaderResizeRef.current = { pointerId: event.pointerId, startX: event.clientX, width: trackHeaderWidth };
    const move = (pointerEvent: PointerEvent) => {
      const origin = trackHeaderResizeRef.current;
      if (!origin || pointerEvent.pointerId !== origin.pointerId) return;
      setTrackHeaderWidth(Math.round(Math.max(132, Math.min(420, origin.width + pointerEvent.clientX - origin.startX))));
    };
    const finish = (pointerEvent: PointerEvent) => {
      if (trackHeaderResizeRef.current?.pointerId !== pointerEvent.pointerId) return;
      trackHeaderResizeRef.current = null;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  };

  useEffect(() => {
    if (!layerContextMenu) return;
    const close = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest('[data-kinetix-layer-context-menu]')) setLayerContextMenu(null);
    };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setLayerContextMenu(null); };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', onKeyDown);
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', onKeyDown); };
  }, [layerContextMenu]);

  useEffect(() => {
    if (!motionBlurMenu) return;
    const close = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest('[data-kinetix-motion-blur-menu]') && !target?.closest('[data-kinetix-motion-blur-trigger]')) setMotionBlurMenu(null);
    };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setMotionBlurMenu(null); };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [motionBlurMenu]);

  const beginTimelinePan = (event: React.PointerEvent<HTMLElement>): boolean => {
    if (tool !== 'hand' || event.button !== 0) return false;
    const element = lanesScrollRef.current;
    if (!element) return false;
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX, startY = event.clientY;
    const originLeft = element.scrollLeft, originTop = element.scrollTop;
    const onMove = (moveEvent: PointerEvent) => {
      element.scrollLeft = Math.max(0, originLeft - (moveEvent.clientX - startX));
      element.scrollTop = Math.max(0, originTop - (moveEvent.clientY - startY));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return true;
  };


  const commitTrackRename = (trackId: string | null = editingTrackId) => {
    if (!trackRenameCancelledRef.current && trackId && editingTrackName.trim()) {
      onRenameTrack?.(trackId, editingTrackName.trim().slice(0, 80));
    }
    trackRenameCancelledRef.current = false;
    setEditingTrackId(null);
  };
  const keyframeDragDidMoveRef = useRef(false);
  const selectionAnchorRef = useRef<string | null>(selectedClipId);
  const [selectedClipIds, setSelectedClipIds] = useState<string[]>(selectedClipId ? [selectedClipId] : []);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      const selectedTransitionClip = selectedTransitionIncomingId
        ? clips.find((item) => item.id === selectedTransitionIncomingId) ?? null
        : null;
      const hasSelectedTransition = Boolean(selectedTransitionClip?.transitionIn);
      if ((event.key === 'Delete' || event.key === 'Backspace') && hasSelectedTransition && selectedTransitionClip) {
        event.preventDefault();
        onSetTransitionAtEditPoint?.(selectedTransitionClip.id, null);
        setTransitionContextMenu(null);
        setTransitionResizePreview(null);
        return;
      }
      const modifier = event.ctrlKey || event.metaKey;
      if (modifier && event.key.toLowerCase() === 'c' && hasSelectedTransition && selectedTransitionClip?.transitionIn) {
        event.preventDefault();
        setTransitionClipboard({ ...selectedTransitionClip.transitionIn });
        return;
      }
      if (modifier && event.key.toLowerCase() === 'v' && transitionClipboard && selectedTransitionIncomingId) {
        const targetClip = clips.find((item) => item.id === selectedTransitionIncomingId);
        const outgoing = targetClip ? findAdjacentOutgoingClip(clips, targetClip, composition.fps) : null;
        if (targetClip && outgoing && !tracks.find((item) => item.id === targetClip.trackId)?.locked) {
          event.preventDefault();
          const transition = {
            ...transitionClipboard,
            id: `transition_copy_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            duration: Math.min(
              transitionClipboard.duration,
              3.5,
              outgoing.duration * 2,
              targetClip.duration * 2
            ),
          };
          onSetTransitionAtEditPoint?.(targetClip.id, transition);
          setTransitionContextMenu(null);
          return;
        }
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && selectedGap && onDeleteGap) {
        event.preventDefault();
        onDeleteGap(selectedGap.trackId, selectedGap.start, selectedGap.duration);
        setSelectedGap(null);
        return;
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && (selectedKfGroup.length > 0 || selectedKf)) {
        event.preventDefault();
        const targets = selectedKfGroup.length > 0 ? selectedKfGroup : [selectedKf!];
        deleteKeyframeBatch(targets);
        setSelectedKf(null);
        setSelectedKfGroup([]);
        return;
      }
      if (!modifier) return;
      if (event.key.toLowerCase() === 'c') {
        const sourceSelection = selectedKfGroup.length ? selectedKfGroup : selectedKf ? [selectedKf] : [];
        const sourceClipId = sourceSelection[0]?.clipId;
        const sourceClip = sourceClipId ? clips.find((item) => item.id === sourceClipId) : null;
        const keyframes = sourceClip ? sourceSelection
          .filter((item) => item.clipId === sourceClip.id)
          .map((item) => {
            const keyframe = sourceClip.keyframes[item.prop]?.find((kf) => kf.id === item.kfId);
            return keyframe ? { prop: item.prop, time: keyframe.time, value: keyframe.value, easing: keyframe.easing } : null;
          })
          .filter((item): item is { prop: AnimatableProperty; time: number; value: number; easing: EasingType } => Boolean(item)) : [];
        if (keyframes.length > 0) {
          event.preventDefault();
          setKeyframeClipboard(keyframes);
          return;
        }
        const layerIds = selectedClipIds.length > 0 ? selectedClipIds : selectedClipId ? [selectedClipId] : [];
        if (layerIds.length > 0 && onCopyClips) {
          event.preventDefault();
          onCopyClips(layerIds);
        }
      } else if (event.key.toLowerCase() === 'v') {
        if (keyframeClipboard?.length && selectedClipId && onPasteKeyframes) {
          const targetClip = clips.find((item) => item.id === selectedClipId);
          if (targetClip) {
            event.preventDefault();
            onPasteKeyframes(targetClip.id, keyframeClipboard, clamp(playheadTime - targetClip.start, 0, targetClip.duration));
            return;
          }
        }
        if (canPasteClips && onPasteClips) {
          event.preventDefault();
          onPasteClips();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    selectedTransitionIncomingId, transitionClipboard, composition.fps, tracks, clips, onSetTransitionAtEditPoint,
    selectedKf, selectedKfGroup, keyframeClipboard, selectedClipId, selectedClipIds, playheadTime,
    onPasteKeyframes, onCopyClips, onPasteClips, canPasteClips, onDeleteKeyframe, selectedGap, onDeleteGap,
  ]);

  useEffect(() => {
    if (!transitionContextMenu) return;
    const close = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest('[data-kinetix-transition-menu]')) setTransitionContextMenu(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setTransitionContextMenu(null);
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [transitionContextMenu]);

  const updateSelection = (ids: string[]) => {
    setSelectedClipIds(ids);
    onSelectionChange?.(ids);
  };

  useEffect(() => {
    if (!selectionIds) return;
    setSelectedClipIds((previous) => previous.length === selectionIds.length &&
      previous.every((id, index) => id === selectionIds[index]) ? previous : selectionIds);
  }, [selectionIds]);

  useEffect(() => {
    if (selectedClipId && !selectedClipIds.includes(selectedClipId)) {
      updateSelection([selectedClipId]);
      selectionAnchorRef.current = selectedClipId;
    }
  }, [selectedClipId, selectedClipIds]);

  useEffect(() => {
    const valid = selectedClipIds.filter((id) => clips.some((clip) => clip.id === id));
    if (valid.length !== selectedClipIds.length) updateSelection(valid);
  }, [clips]);

  const timelineEndTime = clips.reduce((end, clip) => Math.max(end, clip.start + clip.duration), composition.duration);
  const maxTimelineZoom = TIMELINE_MAX_PX_PER_SECOND;
  const adjustVerticalTimelineZoom = (direction: 'in' | 'out') => {
    const viewport = lanesScrollRef.current;
    if (viewport) {
      const anchorY = viewport.clientHeight / 2;
      pendingVerticalZoomAnchorRef.current = {
        logicalY: (viewport.scrollTop + anchorY) * 100 / verticalTimelineZoom,
        viewportY: anchorY,
      };
    }
    const factor = direction === 'in' ? 1.2 : 1 / 1.2;
    setVerticalTimelineZoom((value) => clamp(Math.round(value * factor), 10, 400));
  };
  const adjustTimelineZoom = (direction: 'in' | 'out') => {
    const viewport = lanesScrollRef.current;
    if (!viewport) return;
    const anchorX = clamp(playheadTime * pxPerSecond - viewport.scrollLeft, 0, viewport.clientWidth);
    pendingZoomAnchorRef.current = { time: playheadTime, viewportX: anchorX };
    const factor = direction === 'in' ? 1.2 : 1 / 1.2;
    setPxPerSecond((value) => clamp(value * factor, TIMELINE_MIN_PX_PER_SECOND, maxTimelineZoom));
  };
  const setTimelineZoomFromSlider = (sliderValue: number) => {
    const viewport = lanesScrollRef.current;
    if (viewport) {
      const anchorX = clamp(playheadTime * pxPerSecond - viewport.scrollLeft, 0, viewport.clientWidth);
      pendingZoomAnchorRef.current = { time: playheadTime, viewportX: anchorX };
    }
    setPxPerSecond(timelineZoomFromSliderValue(sliderValue));
  };
  const fitTimelineToView = () => {
    const viewport = lanesScrollRef.current;
    const availableWidth = viewport?.clientWidth || timelineViewportWidth || 1100;
    pendingZoomAnchorRef.current = { time: 0, viewportX: 0 };
    setPxPerSecond(resolveTimelineFitScale(availableWidth, Math.max(1, timelineEndTime)));
    if (viewport) viewport.scrollLeft = 0;
  };
  const resetTimelineZoom = () => {
    const viewport = lanesScrollRef.current;
    if (viewport) {
      const anchorX = clamp(playheadTime * pxPerSecond - viewport.scrollLeft, 0, viewport.clientWidth);
      pendingZoomAnchorRef.current = { time: playheadTime, viewportX: anchorX };
    }
    setPxPerSecond(TIMELINE_BASE_PX_PER_SECOND);
  };
  const openSpeedDurationDialog = (clipIds: string[]) => {
    const ids = Array.from(new Set(clipIds)).filter((id) => {
      const clip = clips.find((item) => item.id === id);
      const track = clip ? tracks.find((item) => item.id === clip.trackId) : undefined;
      return Boolean(clip && !clip.locked && !track?.locked && (clip.kind === 'video' || clip.kind === 'audio'));
    });
    const primary = clips.find((clip) => clip.id === (selectedClipId && ids.includes(selectedClipId) ? selectedClipId : ids[0]));
    if (!primary || !ids.length || !onSetClipSpeed) return;
    setSpeedDurationDialog({
      clipIds: [primary.id, ...ids.filter((id) => id !== primary.id)],
      speed: String(playbackRateToSpeedDurationPercent(primary.speed ?? 1)),
      duration: primary.duration.toFixed(3),
      linked: true,
      reversed: Boolean(primary.reversed),
      ripple: false,
      maintainAudioPitch: Boolean(primary.maintainAudioPitch),
    });
    setLayerContextMenu(null);
  };

  const updateSpeedDialogSpeed = (value: string) => {
    setSpeedDurationDialog((current) => {
      if (!current) return current;
      const next = { ...current, speed: value };
      const clip = clips.find((item) => item.id === current.clipIds[0]);
      const percent = Number(value);
      if (current.linked && clip && Number.isFinite(percent) && percent > 0) {
        const sourceSpan = Math.max(0.01, getClipSourceElapsedTime(clip, clip.duration));
        next.duration = (sourceSpan / speedDurationPercentToPlaybackRate(percent)).toFixed(3);
      }
      return next;
    });
  };

  const updateSpeedDialogDuration = (value: string) => {
    setSpeedDurationDialog((current) => {
      if (!current) return current;
      const next = { ...current, duration: value };
      const clip = clips.find((item) => item.id === current.clipIds[0]);
      const duration = Number(value);
      if (current.linked && clip && Number.isFinite(duration) && duration > 0) {
        const sourceSpan = Math.max(0.01, getClipSourceElapsedTime(clip, clip.duration));
        next.speed = String(playbackRateToSpeedDurationPercent(sourceSpan / duration));
      }
      return next;
    });
  };

  const applySpeedDurationDialog = () => {
    if (!speedDurationDialog || !onSetClipSpeed) return;
    const percent = Number(speedDurationDialog.speed);
    const duration = Number(speedDurationDialog.duration);
    if (!Number.isFinite(percent) || percent < 1 || percent > 10000) return;
    if (!speedDurationDialog.linked && (!Number.isFinite(duration) || duration <= 0)) return;
    onSetClipSpeed(speedDurationDialog.clipIds, speedDurationPercentToPlaybackRate(percent), {
      preserveDuration: false,
      newDuration: speedDurationDialog.linked ? undefined : duration,
      ripple: speedDurationDialog.ripple,
      reversed: speedDurationDialog.reversed,
      maintainAudioPitch: speedDurationDialog.maintainAudioPitch,
    });
    setSpeedDurationDialog(null);
  };

  const addSpeedRampPointAtPlayhead = (clip: TimelineClip) => {
    if (!onUpdateSpeedRamp) return;
    const currentTime = clamp(playheadTime - clip.start, 0, clip.duration);
    const baseSpeed = clip.speed ?? 1;
    const points = clip.speedRamp?.length
      ? [...clip.speedRamp]
      : [
          { id: `speed-start-${clip.id}`, time: 0, speed: baseSpeed },
          { id: `speed-end-${clip.id}`, time: clip.duration, speed: baseSpeed },
        ];
    if (!points.some((point) => Math.abs(point.time - currentTime) < 0.015)) {
      points.push({
        id: `speed-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        time: currentTime,
        speed: getClipSpeedAtLocalTime(clip, currentTime),
      });
    }
    onUpdateSpeedRamp(clip.id, points.sort((a, b) => a.time - b.time));
    setLayerContextMenu(null);
  };

  useEffect(() => {
    const handleTimelineBulkSelection = (event: KeyboardEvent) => {
      const viewport = lanesScrollRef.current;
      const target = event.target as HTMLElement | null;
      const inTimeline = Boolean(target?.closest('[data-kinetix-timeline-root]'));
      const timelineHovered = Boolean(viewport?.matches(':hover'));
      if (!inTimeline && !timelineHovered) return;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;

      const modifier = event.ctrlKey || event.metaKey;
      if (modifier && event.key.toLowerCase() === 'r' && !event.shiftKey) {
        const targetIds = selectedClipIds.length ? selectedClipIds : selectedClipId ? [selectedClipId] : [];
        const selectedMediaIds = targetIds.filter((id) => clips.some((clip) =>
          clip.id === id && (clip.kind === 'video' || clip.kind === 'audio')
        ));
        if (selectedMediaIds.length) {
          event.preventDefault();
          event.stopPropagation();
          event.stopImmediatePropagation();
          openSpeedDurationDialog(selectedMediaIds);
        }
        return;
      }
      if (modifier && event.key.toLowerCase() === 'a') {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        if (event.shiftKey) {
          selectAllKeyframes();
        } else {
          const unlockedTrackIds = new Set(tracks.filter((track) => !track.locked).map((track) => track.id));
          const ids = clips.filter((clip) => !clip.locked && unlockedTrackIds.has(clip.trackId)).map((clip) => clip.id);
          updateSelection(ids);
          selectionAnchorRef.current = ids[0] ?? null;
          onSelectClip(ids[ids.length - 1] ?? null);
          setSelectedKf(null);
          setSelectedKfGroup([]);
        }
        return;
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && (selectedKfGroup.length > 0 || selectedKf)) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        const targets = selectedKfGroup.length > 0 ? selectedKfGroup : selectedKf ? [selectedKf] : [];
        deleteKeyframeBatch(targets);
        setSelectedKf(null);
        setSelectedKfGroup([]);
        setKeyframeContextMenu(null);
      }
    };
    window.addEventListener('keydown', handleTimelineBulkSelection, true);
    return () => window.removeEventListener('keydown', handleTimelineBulkSelection, true);
  }, [clips, tracks, selectedClipId, selectedClipIds, selectedKf, selectedKfGroup, onSelectClip, onDeleteKeyframes, onDeleteKeyframe]);

  useEffect(() => {
    const handleTimelineNavigation = (event: KeyboardEvent) => {
      const viewport = lanesScrollRef.current;
      const target = event.target as HTMLElement | null;
      if (!viewport?.matches(':hover') || target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (!event.altKey && !event.ctrlKey && !event.metaKey && (event.key.toLowerCase() === 'q' || event.key.toLowerCase() === 'w')) {
        const activeClip = clips.find((clip) => clip.id === selectedClipId);
        const activeTrack = activeClip ? tracks.find((track) => track.id === activeClip.trackId) : undefined;
        const tolerance = 0.5 / Math.max(1, composition.fps);
        if (activeClip && !activeTrack?.locked &&
            playheadTime > activeClip.start + tolerance &&
            playheadTime < activeClip.start + activeClip.duration - tolerance && onRippleTrim) {
          event.preventDefault();
          onRippleTrim(activeClip.id, event.key.toLowerCase() === 'q' ? 'left' : 'right', playheadTime);
        }
      } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault();
        seekToAdjacentEditPoint(event.key === 'ArrowUp' ? 1 : -1);
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        const direction = event.key === 'ArrowRight' ? 1 : -1;
        const frameStep = (event.shiftKey ? 5 : 1) / Math.max(1, composition.fps);
        onSeek(clamp(playheadTime + direction * frameStep, 0, Math.max(composition.duration, ...clips.map((clip) => clip.start + clip.duration))));
      } else if (event.key === 'Home') {
        event.preventDefault();
        onSeek(0);
      } else if (event.key === 'End') {
        event.preventDefault();
        onSeek(timelineEndTime);
      } else if (event.key === 'PageUp' || event.key === 'PageDown') {
        event.preventDefault();
        const direction = event.key === 'PageDown' ? 1 : -1;
        if (event.altKey) viewport.scrollTop = Math.max(0, viewport.scrollTop + direction * viewport.clientHeight * 0.75);
        else viewport.scrollLeft = Math.max(0, viewport.scrollLeft + direction * viewport.clientWidth * 0.85);
      } else if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        const anchorX = Math.max(0, Math.min(viewport.clientWidth, playheadTime * pxPerSecond - viewport.scrollLeft));
        pendingZoomAnchorRef.current = { time: playheadTime, viewportX: anchorX };
        setPxPerSecond((value) => Math.min(maxTimelineZoom, value * 1.2));
      } else if (event.key === '-') {
        event.preventDefault();
        const anchorX = Math.max(0, Math.min(viewport.clientWidth, playheadTime * pxPerSecond - viewport.scrollLeft));
        pendingZoomAnchorRef.current = { time: playheadTime, viewportX: anchorX };
        setPxPerSecond((value) => Math.max(TIMELINE_MIN_PX_PER_SECOND, value / 1.2));
      }
    };
    window.addEventListener('keydown', handleTimelineNavigation);
    return () => window.removeEventListener('keydown', handleTimelineNavigation);
  }, [composition.fps, composition.duration, clips, tracks, playheadTime, selectedClipId, onSeek, onRippleTrim, editPointTimes, pxPerSecond, maxTimelineZoom]);

  const totalWidth = Math.max(timelineViewportWidth || 1100, Math.ceil((timelineEndTime + 4) * pxPerSecond));
  const effectiveTimelineViewportWidth = Math.max(1, timelineViewportWidth || lanesScrollRef.current?.clientWidth || 1100);
  const visibleTimeRange = resolveTimelineVisibleRange(timelineScrollLeft, effectiveTimelineViewportWidth, pxPerSecond, timelineEndTime + 4);
  const timelineHorizontalMetrics = getTimelineHorizontalMetrics();
  const timelineThumbLeft = timelineHorizontalMetrics.left;
  const timelineThumbWidth = timelineHorizontalMetrics.thumbWidth;

  const timeFromClientX = (clientX: number): number => {
    const el = lanesScrollRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left + el.scrollLeft;
    return Math.max(0, Number((x / pxPerSecond).toFixed(3)));
  };

  const handleTrackGapClick = (
    event: React.MouseEvent<HTMLDivElement>,
    track: TimelineTrack,
    trackClips: TimelineClip[],
    baseHeight: number
  ) => {
    if (track.locked) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('[data-testid^="timeline-clip-"]') ||
        target?.closest('[data-keyframe="true"]') ||
        target?.closest('[data-testid^="keyframe-lane-"]')) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (event.clientY - rect.top > baseHeight) return;
    const time = timeFromClientX(event.clientX);
    const tolerance = 0.25 / Math.max(1, composition.fps);
    let cursor = 0;
    for (const clip of trackClips) {
      const nextStart = Math.max(cursor, clip.start);
      if (nextStart - cursor > tolerance && time >= cursor - tolerance && time <= nextStart + tolerance) {
        setSelectedGap({ trackId: track.id, start: cursor, duration: nextStart - cursor });
        setSelectedKf(null);
        setSelectedKfGroup([]);
        setSelectedTransitionIncomingId(null);
        return;
      }
      cursor = Math.max(cursor, clip.start + clip.duration);
    }
    if (timelineEndTime - cursor > tolerance && time >= cursor - tolerance && time <= timelineEndTime + tolerance) {
      setSelectedGap({ trackId: track.id, start: cursor, duration: timelineEndTime - cursor });
      setSelectedKf(null);
      setSelectedKfGroup([]);
      setSelectedTransitionIncomingId(null);
      return;
    }
    setSelectedGap(null);
  };

  const handleWorkAreaHandlePointerDown = (edge: 'in' | 'out', event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || !onSetWorkArea) return;
    event.preventDefault();
    event.stopPropagation();
    const onMove = (moveEvent: PointerEvent) => onSetWorkArea(edge, timeFromClientX(moveEvent.clientX));
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, { once: true });
    window.addEventListener('pointercancel', onUp, { once: true });
  };

  // Ruler Scrubbing — coalesce pointer events to one seek per animation frame.
  const handleRulerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (beginTimelinePan(e)) return;
    e.preventDefault();
    let latestClientX = e.clientX;
    let rafId: number | null = null;
    onSeek(timeFromClientX(latestClientX));
    const onMove = (ev: PointerEvent) => {
      latestClientX = ev.clientX;
      if (rafId === null) {
        rafId = requestAnimationFrame(() => {
          rafId = null;
          onSeek(timeFromClientX(latestClientX));
        });
      }
    };
    const onUp = () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = null;
      onSeek(timeFromClientX(latestClientX));
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  // Clip selection supports Ctrl/Cmd toggle, Shift range and group dragging.
  const handleClipPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    clip: TimelineClip,
    track: TimelineTrack
  ) => {
    e.stopPropagation();
    setSelectedTransitionIncomingId(null);
    setTransitionContextMenu(null);
    setSelectedGap(null);
    if (e.button !== 0) return;
    const clickTime = timeFromClientX(e.clientX);

    const isTrackSelectTool = tool === 'track-select' || tool === 'track-select-backward';
    let trackSelection: string[] | null = null;
    if (isTrackSelectTool) {
      const selectedTracks = e.shiftKey
        ? tracks.filter((item) => item.kind === track.kind && !item.locked && (item.targeted ?? true))
        : [track];
      trackSelection = selectedTracks.flatMap((item) => (clipsByTrack.get(item.id) ?? [])
        .filter((candidate) => tool === 'track-select'
          ? candidate.start >= clip.start - 0.001
          : candidate.start + candidate.duration <= clip.start + 0.001)
        .map((candidate) => candidate.id));
      selectionAnchorRef.current = clip.id;
    }

    if (tool === 'hand') {
      const element = lanesScrollRef.current;
      if (!element) return;
      const startX = e.clientX, startY = e.clientY;
      const originLeft = element.scrollLeft, originTop = element.scrollTop;
      const onMove = (moveEvent: PointerEvent) => {
        element.scrollLeft = Math.max(0, originLeft - (moveEvent.clientX - startX));
        element.scrollTop = Math.max(0, originTop - (moveEvent.clientY - startY));
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
      return;
    }

    if (tool === 'razor') {
      onSelectClip(clip.id);
      setSelectedClipIds([clip.id]);
      if (clip.locked || track.locked) return;
      setExpandedKeyframeTrackIds((current) => current.includes(track.id) ? current : [...current, track.id]);
      onSplitClip([clip.id], clickTime);
      return;
    }

    let nextSelection = trackSelection ?? selectedClipIds;
    const orderedIds = tracks.flatMap((item) =>
      (clipsByTrack.get(item.id) ?? []).map((candidate) => candidate.id)
    );
    if (!isTrackSelectTool && e.shiftKey && selectionAnchorRef.current) {
      const anchorIndex = orderedIds.indexOf(selectionAnchorRef.current);
      const targetIndex = orderedIds.indexOf(clip.id);
      if (anchorIndex >= 0 && targetIndex >= 0) {
        const range = orderedIds.slice(Math.min(anchorIndex, targetIndex), Math.max(anchorIndex, targetIndex) + 1);
        nextSelection = Array.from(new Set([...selectedClipIds, ...range]));
      } else {
        nextSelection = Array.from(new Set([...selectedClipIds, clip.id]));
      }
    } else if (!isTrackSelectTool && (e.ctrlKey || e.metaKey)) {
      nextSelection = selectedClipIds.includes(clip.id)
        ? selectedClipIds.filter((id) => id !== clip.id)
        : [...selectedClipIds, clip.id];
      selectionAnchorRef.current = clip.id;
    } else if (!isTrackSelectTool && !selectedClipIds.includes(clip.id)) {
      nextSelection = [clip.id];
      selectionAnchorRef.current = clip.id;
    }

    updateSelection(nextSelection);
    const primaryId = nextSelection.includes(clip.id) ? clip.id : (nextSelection[nextSelection.length - 1] ?? null);
    onSelectClip(primaryId);

    if (clip.locked) return;
    if (tool === 'slip' || tool === 'slide') {
      if (track.locked) return;
      let lastDelta = 0;
      const startX = e.clientX;
      const onMove = (moveEvent: PointerEvent) => {
        const desiredDelta = (moveEvent.clientX - startX) / Math.max(1, pxPerSecond);
        const incremental = desiredDelta - lastDelta;
        lastDelta = desiredDelta;
        if (tool === 'slip') onSlipClip?.(clip.id, incremental);
        else onSlideClip?.(clip.id, incremental);
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
      return;
    }

    // Modifier-click is selection only. Drag a selected clip normally to move the group.
    if (e.ctrlKey || e.metaKey || e.shiftKey || track.locked) return;

    const movingIds = nextSelection.includes(clip.id) ? nextSelection : [clip.id];
    const startX = e.clientX;
    const origStart = clip.start;
    const snapThreshold = 10 / pxPerSecond;
    let lastGroupDelta = 0;

    const applyMove = (clientX: number, clientY: number) => {
      const dx = clientX - startX;
      const deltaT = dx / pxPerSecond;
      let candidate = Math.max(0, Number((origStart + deltaT).toFixed(3)));
      if (snapEnabled) {
        const movingSet = new Set(movingIds);
        const snapCandidates = clips.filter((item) => !movingSet.has(item.id));
        candidate = findSnapTime(candidate, snapCandidates, clip.id, playheadTime, snapThreshold, clip.duration);
      }

      let targetTrackId = clip.trackId;
      const elem = document.elementFromPoint(clientX, clientY);
      const trackAttr = elem?.closest('[data-track-id]')?.getAttribute('data-track-id');
      if (trackAttr) {
        const hoveredTrack = tracks.find((t) => t.id === trackAttr);
        if (hoveredTrack && !hoveredTrack.locked) {
          const isClipAudio = clip.kind === 'audio';
          if ((isClipAudio && hoveredTrack.kind === 'audio') || (!isClipAudio && hoveredTrack.kind === 'video')) {
            targetTrackId = hoveredTrack.id;
          }
        }
      }

      if (movingIds.length > 1 && onMoveClips) {
        const desiredDelta = candidate - origStart;
        const incrementalDelta = desiredDelta - lastGroupDelta;
        lastGroupDelta = desiredDelta;
        onMoveClips(movingIds, incrementalDelta, clip.id, targetTrackId);
      } else {
        onMoveClip(clip.id, candidate, targetTrackId);
      }
    };
    let pendingMove: { x: number; y: number } | null = null;
    let dragFrame = 0;
    const onMove = (event: PointerEvent) => {
      pendingMove = { x: event.clientX, y: event.clientY };
      if (dragFrame) return;
      dragFrame = requestAnimationFrame(() => {
        dragFrame = 0;
        const point = pendingMove;
        pendingMove = null;
        if (point) applyMove(point.x, point.y);
      });
    };
    const onUp = () => {
      if (dragFrame) cancelAnimationFrame(dragFrame);
      dragFrame = 0;
      if (pendingMove) applyMove(pendingMove.x, pendingMove.y);
      pendingMove = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleTrimPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    clip: TimelineClip,
    edge: 'left' | 'right',
    track: TimelineTrack
  ) => {
    e.stopPropagation();
    if (track.locked || clip.locked || tool === 'razor') return;
    if (tool !== 'rate-stretch') {
      const onMove = (ev: PointerEvent) => {
        let t = timeFromClientX(ev.clientX);
        if (snapEnabled) t = findSnapTime(t, clips, clip.id, playheadTime, 10 / pxPerSecond);
        if (tool === 'ripple') (onRippleTrim ?? onTrimClip)(clip.id, edge, t);
        else if (tool === 'rolling') (onRollingTrim ?? onTrimClip)(clip.id, edge, t);
        else onTrimClip(clip.id, edge, t);
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
      return;
    }

    const originalStart = clip.start;
    const originalEnd = clip.start + clip.duration;
    const sourceSpan = Math.max(0.01, getClipSourceElapsedTime(clip, clip.duration));
    let pending: { start: number; duration: number; speed: number } | null = null;
    let dragFrame = 0;
    let latestX = e.clientX;

    const updatePreview = () => {
      dragFrame = 0;
      let targetTime = timeFromClientX(latestX);
      if (snapEnabled) targetTime = findSnapTime(targetTime, clips, clip.id, playheadTime, 10 / pxPerSecond);
      const nextStart = edge === 'left' ? clamp(targetTime, 0, originalEnd - 0.05) : originalStart;
      const nextEnd = edge === 'right' ? Math.max(originalStart + 0.05, targetTime) : originalEnd;
      const duration = Math.max(0.05, nextEnd - nextStart);
      const speed = clamp(sourceSpan / duration, 0.01, 100);
      pending = { start: nextStart, duration, speed };
      setRateStretchPreview({ clipId: clip.id, start: nextStart, duration, speed });
    };
    const onMove = (event: PointerEvent) => {
      latestX = event.clientX;
      if (dragFrame) return;
      dragFrame = window.requestAnimationFrame(updatePreview);
    };
    const removeListeners = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    };
    const onUp = (event: PointerEvent) => {
      latestX = event.clientX;
      updatePreview();
      if (dragFrame) window.cancelAnimationFrame(dragFrame);
      if (pending && onSetClipSpeed) {
        onSetClipSpeed([clip.id], pending.speed, { newStartTime: pending.start, newDuration: pending.duration });
      }
      pending = null;
      setRateStretchPreview(null);
      removeListeners();
    };
    const onCancel = () => {
      if (dragFrame) window.cancelAnimationFrame(dragFrame);
      pending = null;
      setRateStretchPreview(null);
      removeListeners();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, { once: true });
    window.addEventListener('pointercancel', onCancel, { once: true });
  };

  const handleKeyframePointerDown = (
    event: React.PointerEvent<HTMLButtonElement>,
    clip: TimelineClip,
    prop: AnimatableProperty,
    keyframe: NonNullable<TimelineClip['keyframes'][AnimatableProperty]>[number]
  ) => {
    event.stopPropagation();
    const track = tracks.find((item) => item.id === clip.trackId);
    if (track?.locked) return;

    // Selection happens on pointer-down, not only on click, so it remains reliable
    // when a user immediately starts dragging a diamond.
    keyframeDragDidMoveRef.current = false;
    onSelectClip(clip.id);
    const descriptor = { clipId: clip.id, prop, kfId: keyframe.id, easing: keyframe.easing };
    const isInCurrentGroup = selectedKfGroup.some((item) =>
      item.clipId === clip.id && item.prop === prop && item.kfId === keyframe.id
    );
    const dragSelection = isInCurrentGroup && selectedKfGroup.length > 1
      ? selectedKfGroup
      : [descriptor];
    setSelectedKf(descriptor);
    if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !isInCurrentGroup) {
      setSelectedKfGroup([descriptor]);
    }

    if (!onMoveKeyframe) return;

    const button = event.currentTarget;
    const pointerId = event.pointerId;
    try {
      button.setPointerCapture(pointerId);
    } catch {
      // Window listeners below remain the fallback for older browsers.
    }

    const startX = event.clientX;
    const startY = event.clientY;
    const volumeGraphHeight = Math.max(16, Math.round(track?.height ?? 56) - 30);
    const unitsPerPixel =
      prop === 'volume' ? 200 / volumeGraphHeight :
      prop === 'rotation' || prop === 'rotationX' || prop === 'rotationY' ? 2 :
      prop === 'scale' || prop === 'opacity' ? 1 : 2;
    const dragKeyframes = dragSelection.flatMap((item) => {
      const targetClip = clips.find((candidate) => candidate.id === item.clipId);
      const targetKeyframe = targetClip?.keyframes[item.prop]?.find((entry) => entry.id === item.kfId);
      return targetKeyframe ? [{
        clipId: item.clipId, prop: item.prop, kfId: item.kfId,
        time: targetKeyframe.time, value: targetKeyframe.value,
      }] : [];
    });

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('pointercancel', cleanup);
      try {
        if (button.hasPointerCapture(pointerId)) button.releasePointerCapture(pointerId);
      } catch {
        // Pointer capture may already have been released by the browser.
      }
      // Let the browser dispatch the click before clearing the drag guard.
      window.setTimeout(() => {
        keyframeDragDidMoveRef.current = false;
      }, 0);
    };

    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      const pixelDeltaX = moveEvent.clientX - startX;
      const pixelDeltaY = moveEvent.clientY - startY;
      if (Math.abs(pixelDeltaX) + Math.abs(pixelDeltaY) > 2) {
        keyframeDragDidMoveRef.current = true;
      }
      const deltaX = pixelDeltaX / pxPerSecond;
      const snapDelta = snapEnabled
        ? Math.round((keyframe.time + deltaX) * composition.fps) / composition.fps - keyframe.time
        : deltaX;
      const minimumGroupDelta = Math.max(...dragKeyframes.map((item) => -item.time));
      const maximumGroupDelta = Math.min(...dragKeyframes.map((item) => {
        const targetClip = clips.find((candidate) => candidate.id === item.clipId);
        return targetClip ? targetClip.duration - item.time : 0;
      }));
      const groupDelta = clamp(snapDelta, minimumGroupDelta, maximumGroupDelta);
      for (const item of dragKeyframes) {
        const targetClip = clips.find((candidate) => candidate.id === item.clipId);
        if (!targetClip) continue;
        const nextTime = item.time + groupDelta;
        let nextValue = item.value;
        if (item.clipId === clip.id && item.prop === prop && item.kfId === keyframe.id) {
          nextValue -= pixelDeltaY * unitsPerPixel;
        }
        if (item.prop === 'opacity' || item.prop === 'maskOpacity') nextValue = Math.max(0, Math.min(100, nextValue));
        else if (item.prop === 'volume') nextValue = Math.max(0, Math.min(200, nextValue));
        else if (item.prop === 'shapeWidth' || item.prop === 'shapeHeight' || item.prop === 'maskWidth' || item.prop === 'maskHeight') nextValue = Math.max(1, nextValue);
        onMoveKeyframe(item.clipId, item.prop, item.kfId, Number(nextTime.toFixed(4)), Number(nextValue.toFixed(2)));
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', cleanup, { once: true });
    window.addEventListener('pointercancel', cleanup, { once: true });
  };

  const selectedClip = clips.find((c) => c.id === selectedClipId) ?? null;
  const deleteKeyframeBatch = (items: { clipId: string; prop: AnimatableProperty; kfId: string }[]) => {
    if (!items.length) return;
    if (onDeleteKeyframes) onDeleteKeyframes(items);
    else items.forEach((item) => onDeleteKeyframe(item.clipId, item.prop, item.kfId));
  };
  const selectAllKeyframes = (targetClipId?: string) => {
    const unlockedTrackIds = new Set(tracks.filter((track) => !track.locked).map((track) => track.id));
    const sourceClips = targetClipId ? clips.filter((clip) => clip.id === targetClipId) : clips;
    const all = sourceClips.flatMap((clip) => {
      if (!unlockedTrackIds.has(clip.trackId) || clip.locked) return [];
      return KEYFRAME_PROPERTY_ORDER.flatMap((prop) => (clip.keyframes[prop] ?? []).map((keyframe) => ({
        clipId: clip.id, prop, kfId: keyframe.id, easing: keyframe.easing,
      })));
    });
    setSelectedKfGroup(all);
    setSelectedKf(all[0] ?? null);
    if (all[0]) {
      onSelectClip(all[0].clipId);
      const expandedTrackIds = Array.from(new Set(all.map((item) => clips.find((clip) => clip.id === item.clipId)?.trackId).filter((id): id is string => Boolean(id))));
      setExpandedKeyframeTrackIds(expandedTrackIds);
      setRevealAnimatedPropertiesOnly(false);
      setSelectedGap(null);
    }
  };

  const deleteSelectedKeyframesForClip = (targetClipId: string) => {
    const selected = selectedKfGroup.filter((item) => item.clipId === targetClipId);
    const targets = selected.length
      ? selected
      : selectedKf?.clipId === targetClipId ? [selectedKf] : [];
    deleteKeyframeBatch(targets);
    setSelectedKf(null);
    setSelectedKfGroup((previous) => previous.filter((item) => item.clipId !== targetClipId));
  };

  const selectedTransitionPair = selectedClip
    ? resolveTransitionPairForClip(clips, selectedClip, composition.fps)
    : null;
  const canAddDefaultTransition = Boolean(
    selectedTransitionPair &&
    !tracks.find((item) => item.id === selectedClip?.trackId)?.locked
  );

  // Render ruler ticks only around the visible time range; long sequences must not
  // create thousands of off-screen DOM nodes just to draw the ruler.
  const maxRulerSec = Math.ceil(totalWidth / pxPerSecond);
  const firstVisibleSecond = Math.max(0, Math.floor(visibleTimeRange.start));
  const lastVisibleSecond = Math.min(maxRulerSec, Math.ceil(visibleTimeRange.end));
  const ticks = Array.from({ length: Math.max(0, lastVisibleSecond - firstVisibleSecond + 1) }, (_, index) => firstVisibleSecond + index);
  const framePixelWidth = pxPerSecond / Math.max(1, composition.fps);
  const firstVisibleFrame = Math.max(0, Math.floor(visibleTimeRange.start * composition.fps));
  const lastVisibleFrame = Math.min(Math.ceil(maxRulerSec * composition.fps), Math.ceil(visibleTimeRange.end * composition.fps));
  const visibleFrameCount = Math.max(0, lastVisibleFrame - firstVisibleFrame);
  const frameTickStep = framePixelWidth >= 7
    ? Math.max(1, Math.ceil(visibleFrameCount / 900))
    : framePixelWidth >= 3.5 ? Math.max(2, Math.ceil(visibleFrameCount / 900)) : 0;
  const frameTicks = frameTickStep > 0
    ? Array.from({ length: Math.ceil(visibleFrameCount / frameTickStep) }, (_, index) => firstVisibleFrame + index * frameTickStep)
      .filter((frame) => frame > 0 && frame % composition.fps !== 0)
    : [];

  return (
    <section
      data-kinetix-timeline-root="true"
      aria-label="Multi-Track Timeline"
      style={{ height: panelHeight }}
      className="h-full w-full shrink-0 bg-[#14161A] border-t border-[#2B303A] flex flex-col select-none"
    >
      {/* Timeline Top Control Strip */}
      <div className="h-9 shrink-0 px-3 bg-[#181A1F] border-b border-[#2B303A] flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-0.5" aria-label="Timeline edit-point navigation">
            <button type="button" aria-label="Previous Edit Point" title="Previous edit point (Arrow Down)"
              onClick={() => seekToAdjacentEditPoint(-1)}
              className="rounded p-1 text-[#91A4BC] hover:bg-[#252B35] hover:text-white">
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <span className="font-mono-tabular text-xs font-semibold text-[#E6E8EC]">
              {formatTimecode(playheadTime, composition.fps)}
            </span>
            <button type="button" aria-label="Next Edit Point" title="Next edit point (Arrow Up)"
              onClick={() => seekToAdjacentEditPoint(1)}
              className="rounded p-1 text-[#91A4BC] hover:bg-[#252B35] hover:text-white">
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="h-3.5 w-px bg-[#2B303A]" />
          <button
            type="button"
            onClick={() => onAddTrack('video')}
            className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#232730] hover:bg-[#2C313D] text-[11px] font-medium text-[#C8CDD6] hover:text-white transition-colors"
          >
            <Plus className="w-3 h-3" />
            <span>Video Track</span>
          </button>
          <button
            type="button"
            onClick={() => onAddTrack('audio')}
            className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#232730] hover:bg-[#2C313D] text-[11px] font-medium text-[#C8CDD6] hover:text-white transition-colors"
          >
            <Plus className="w-3 h-3" />
            <span>Audio Track</span>
          </button>
          {onAddVoiceover && <VoiceoverRecorder onRecorded={onAddVoiceover} />}

          <div className="relative" data-kinetix-timeline-tools>
            <button
              type="button"
              onClick={() => setTimelineToolsOpen((open) => !open)}
              aria-label="Timeline tools"
              aria-expanded={timelineToolsOpen}
              title="Timeline editing tools"
              className="flex items-center gap-1 rounded border border-[#2B303A] bg-[#111215] px-2 py-1 text-[10px] font-semibold text-[#C8CDD6] hover:bg-[#202833] hover:text-white"
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
              <span>Timeline</span>
              <ChevronDown className="h-3 w-3" />
            </button>
            {timelineToolsOpen && (
              <div role="menu" aria-label="Timeline tools" className="absolute left-0 top-full z-[200] mt-1 w-60 rounded-lg border border-[#303744] bg-[#181A1F] p-1.5 shadow-2xl">
                <div className="px-2 py-1 text-[9px] font-bold uppercase tracking-wide text-[#7F8FA5]">Timeline</div>
                {([
                  ['track-select', 'Track Select Forward', 'A', <ArrowRight className="h-3.5 w-3.5" />],
                  ['track-select-backward', 'Track Select Backward', 'Shift+A', <ArrowLeft className="h-3.5 w-3.5" />],
                  ['ripple', 'Ripple Edit', 'Shift+B', <ArrowLeftRight className="h-3.5 w-3.5" />],
                  ['rolling', 'Rolling Edit', 'N', <MoveHorizontal className="h-3.5 w-3.5" />],
                  ['rate-stretch', 'Rate Stretch', 'R', <Timer className="h-3.5 w-3.5" />],
                  ['slip', 'Slip Tool', 'Y', <ArrowLeftRight className="h-3.5 w-3.5" />],
                  ['slide', 'Slide Tool', 'U', <MoveHorizontal className="h-3.5 w-3.5" />],
                ] as [ToolMode, string, string, React.ReactNode][]).map(([id, label, shortcut, icon]) => (
                  <button
                    key={id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={tool === id}
                    onClick={() => {
                      onChangeTool(id);
                      setTimelineToolsOpen(false);
                    }}
                    className={`flex w-full items-center gap-2 rounded px-2.5 py-2 text-left text-[10px] ${tool === id ? 'bg-[#28466A] text-white' : 'text-[#C8CDD6] hover:bg-[#252B35]'}`}
                  >
                    {icon}
                    <span className="flex-1">{label}</span>
                    <kbd className="rounded bg-black/25 px-1.5 py-0.5 text-[9px] text-[#96A3B5]">{shortcut}</kbd>
                  </button>
                ))}
              </div>
            )}
          </div>

          <span className="px-2 text-[10px] text-[#77849A]" title="Click a layer's ▸ arrow to expand only that layer's keyframes">Layer ▸ Keyframes</span>
          <button
            type="button"
            onClick={() => setGainPenMode((enabled) => !enabled)}
            aria-pressed={gainPenMode}
            title="Gain Pen: click anywhere on an audio clip to add an automation point; drag points to shape the volume curve"
            className={`flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${
              gainPenMode
                ? 'bg-[#0F766E] text-white border border-[#5EEAD4]/60'
                : 'bg-[#232730] text-[#9BA1AD] hover:text-white'
            }`}
          >
            <PenTool className="w-3 h-3" />
            <span>Gain Pen</span>
          </button>

          {selectedClip && (
            <>
              {selectedClipIds.length > 1 && (
                <>
                  <span className="text-[10px] text-[#93C5FD] font-mono-tabular">{selectedClipIds.length} selected</span>
                  <select
                    aria-label="Set Speed for Selected Clips"
                    title="Set speed for all selected clips"
                    value=""
                    onChange={(e) => {
                      const durationPercent = Number(e.target.value);
                      if (durationPercent > 0 && onSetClipSpeed) {
                        onSetClipSpeed(selectedClipIds, speedDurationPercentToPlaybackRate(durationPercent));
                      }
                    }}
                    className="bg-[#111215] border border-[#2B303A] rounded px-1.5 py-1 text-[10px] text-[#C8CDD6]"
                  >
                    <option value="">Set Speed</option>
                    <option value="25">25% · ¼× Slow</option>
                    <option value="50">50% · ½× Slow</option>
                    <option value="75">75% · ¾× Slow</option>
                    <option value="100">100% · Normal</option>
                    <option value="125">125% · 1.25× Fast</option>
                    <option value="150">150% · 1.5× Fast</option>
                    <option value="200">200% · 2× Fast</option>
                    <option value="400">400% · 4× Fast</option>
                    <option value="800">800% · 8× Fast</option>
                  </select>
                  {onDeleteClips && (
                    <button type="button" onClick={() => {
                      onDeleteClips(selectedClipIds);
                      updateSelection([]);
                    }} title="Delete all selected clips" className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#3A2024] hover:bg-[#EF4444] text-[10px] font-medium text-[#FCA5A5] hover:text-white">
                      <Trash2 className="w-3 h-3" /><span>Delete Selected</span>
                    </button>
                  )}
                </>
              )}
              <button
                type="button"
                onClick={() => onSplitClip(selectedClipIds.length > 0 ? selectedClipIds : [selectedClip.id], playheadTime)}
                title={selectedClipIds.length > 1 ? `Split ${selectedClipIds.length} selected clips at playhead` : "Split selected clip at playhead"}
                className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#232730] hover:bg-[#3B82F6] text-[11px] font-medium text-[#E6E8EC] transition-colors"
              >
                <Scissors className="w-3 h-3" />
                <span>{selectedClipIds.length > 1 ? `Split ${selectedClipIds.length}` : 'Split'}</span>
              </button>
              <button
                type="button"
                disabled={!canAddDefaultTransition || !onDropTransitionAtEditPoint}
                onClick={() => {
                  if (selectedClip && canAddDefaultTransition) {
                    onDropTransitionAtEditPoint?.(selectedClip.id, DEFAULT_TIMELINE_TRANSITION);
                  }
                }}
                title={canAddDefaultTransition
                  ? 'Add a Cross Dissolve to the nearest cut on this track'
                  : 'Place this clip edge-to-edge with another visual clip to enable transitions'}
                className={`flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium transition-colors ${
                  canAddDefaultTransition
                    ? 'bg-[#33234F] border-[#8B5CF6]/50 text-[#DDD6FE] hover:bg-[#6D36B5] hover:text-white'
                    : 'bg-[#232730] border-transparent text-[#737B89] cursor-not-allowed'
                }`}
              >
                <ArrowLeftRight className="w-3 h-3" />
                <span>Add Transition</span>
              </button>
              {onRippleDeleteClip && (
                <button
                  type="button"
                  onClick={() => onRippleDeleteClip(selectedClip.id)}
                  title="Ripple Delete selected clip (Shift+Del)"
                  className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#232730] hover:bg-[#EF4444]/80 text-[11px] font-medium text-[#FCA5A5] hover:text-white transition-colors"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Ripple</span>
                </button>
              )}
            </>
          )}

          {onAddMarker && (
            <button
              type="button"
              onClick={() => onAddMarker(playheadTime)}
              title="Add Timeline Marker at Playhead (M)"
              className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#232730] hover:bg-[#F59E0B]/20 text-[11px] font-medium text-[#FCD34D] transition-colors"
            >
              <Bookmark className="w-3 h-3" />
              <span>Marker</span>
            </button>
          )}

          {workArea && onSetWorkArea && onToggleWorkArea && (
            <div className="flex items-center gap-0.5 bg-[#111215] border border-[#2B303A] rounded px-1 py-0.5">
              <button
                type="button"
                onClick={() => onSetWorkArea('in', playheadTime)}
                title="Set Work Area In Point (I)"
                className="px-1.5 py-0.5 rounded text-[10px] font-mono-tabular text-[#93C5FD] hover:bg-[#232730]"
              >
                In
              </button>
              <button
                type="button"
                onClick={() => onSetWorkArea('out', playheadTime)}
                title="Set Work Area Out Point (O)"
                className="px-1.5 py-0.5 rounded text-[10px] font-mono-tabular text-[#93C5FD] hover:bg-[#232730]"
              >
                Out
              </button>
              <button
                type="button"
                onClick={onToggleWorkArea}
                aria-pressed={workArea.enabled}
                title="Toggle Work Area Loop / Export Range"
                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold transition-colors ${
                  workArea.enabled
                    ? 'bg-[#3B82F6] text-white'
                    : 'text-[#8D95A5] hover:text-white'
                }`}
              >
                WA
              </button>
              <span className="px-1.5 text-[9px] font-mono-tabular text-[#9BA1AD]" title="Selected preview work-area duration">
                {formatRulerTime(workArea.inTime)} – {formatRulerTime(workArea.outTime)} · {(workArea.outTime - workArea.inTime).toFixed(2)}s
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
        {/* Horizontal time zoom */}
        <div className="flex items-center gap-1 rounded border border-[#39465A] bg-[#182231] px-1 py-0.5" data-testid="timeline-horizontal-zoom">
          <span className="px-1 text-[8px] font-bold text-[#8297B4]">H</span>
          <button type="button" onClick={() => adjustTimelineZoom('out')} aria-label="Zoom horizontal timeline out" title="Horizontal time zoom out (−)"
            className="h-6 w-6 rounded text-[15px] font-semibold leading-none text-[#BBD5F5] hover:bg-[#263B56]">−</button>
          <input type="range" min={0} max={1000} step={1} value={timelineZoomSliderValue(pxPerSecond)}
            onChange={(event) => setTimelineZoomFromSlider(Number(event.target.value))}
            aria-label="Timeline horizontal zoom level"
            title={`Timeline scale · ${pxPerSecond.toFixed(0)} pixels per second`}
            style={{ width: 76, flex: '0 0 76px' }}
            className="timeline-zoom-scrollbar shrink-0" />
          <button type="button" onClick={() => adjustTimelineZoom('in')} aria-label="Zoom horizontal timeline in" title="Horizontal time zoom in (+)"
            className="h-6 w-6 rounded text-[15px] font-semibold leading-none text-[#BBD5F5] hover:bg-[#263B56]">+</button>
          <span className="min-w-[34px] text-center font-mono-tabular text-[8px] text-[#9DB6D7]">{(pxPerSecond / TIMELINE_BASE_PX_PER_SECOND).toFixed(1)}×</span>
          <button type="button" onClick={fitTimelineToView} aria-label="Fit entire sequence in timeline" title="Fit the full sequence in the visible timeline"
            className="rounded px-1.5 py-1 text-[8px] font-bold text-[#BBD5F5] hover:bg-[#263B56]">Fit</button>
          <button type="button" onClick={resetTimelineZoom} aria-label="Reset timeline zoom to 100 percent" title="Reset horizontal zoom to 1.0×"
            className="rounded px-1.5 py-1 text-[8px] font-bold text-[#91A4BC] hover:bg-[#263B56]">1:1</button>
        </div>
        {/* Full timeline vertical zoom */}
        <div className="flex items-center gap-1 rounded border border-[#39465A] bg-[#182231] p-0.5" data-testid="timeline-vertical-zoom">
          <span className="px-1 text-[8px] font-bold text-[#8297B4]">V</span>
          <button type="button" onClick={() => adjustVerticalTimelineZoom('out')} aria-label="Zoom vertical timeline out" title={`Vertical zoom out · ${verticalTimelineZoom}%`}
            className="h-6 w-7 rounded text-[15px] font-semibold leading-none text-[#BBD5F5] hover:bg-[#263B56]">−</button>
          <button type="button" onClick={() => adjustVerticalTimelineZoom('in')} aria-label="Zoom vertical timeline in" title={`Vertical zoom in · ${verticalTimelineZoom}%`}
            className="h-6 w-7 rounded text-[15px] font-semibold leading-none text-[#BBD5F5] hover:bg-[#263B56]">+</button>
        </div>
          <button type="button" onClick={() => {
            const target = selectedKf ?? selectedKfGroup[0];
            const clipId = target?.clipId ?? selectedClipId;
            if (clipId) onOpenGraphEditor?.(clipId, target?.prop, target?.kfId);
          }} disabled={!selectedClipId} title="Open graph editor for the selected keyframe" aria-label="Open Graph Editor"
            className="rounded border border-[#39465A] bg-[#182231] p-1.5 text-[#BBD5F5] hover:bg-[#263B56] disabled:opacity-35">
            <Activity className="h-3.5 w-3.5" />
          </button>
          <button type="button" onClick={() => {
            const unlockedTrackIds = new Set(tracks.filter((track) => !track.locked).map((track) => track.id));
            const ids = clips.filter((clip) => !clip.locked && unlockedTrackIds.has(clip.trackId)).map((clip) => clip.id);
            updateSelection(ids);
            selectionAnchorRef.current = ids[0] ?? null;
            onSelectClip(ids[ids.length - 1] ?? null);
            setSelectedKf(null);
            setSelectedKfGroup([]);
          }} disabled={!clips.some((clip) => !clip.locked && !tracks.find((track) => track.id === clip.trackId)?.locked)}
            title="Select all clips on unlocked timeline tracks" aria-label="Select all timeline clips"
            className="rounded border border-[#39465A] bg-[#182231] px-2 py-1 text-[9px] font-semibold text-[#BBD5F5] hover:bg-[#263B56] disabled:opacity-35">All Clips</button>
          <button type="button" onClick={() => selectAllKeyframes()} disabled={!clips.some((clip) => Object.values(clip.keyframes ?? {}).some((frames) => Boolean(frames?.length)) || (clip.kind === 'text' && getTextAnimationSubtracks(clip).some((lane) => lane.keyframes.length > 0)))}
            title="Select every transform and layer keyframe across unlocked tracks" aria-label="Select all timeline keyframes"
            className="rounded border border-[#39465A] bg-[#182231] px-2 py-1 text-[9px] font-semibold text-[#BBD5F5] hover:bg-[#263B56] disabled:opacity-35">All KF</button>
          {selectedKfGroup.length > 0 && <span className="text-[9px] font-mono-tabular text-[#BDADE8]">{selectedKfGroup.length} selected</span>}
          {selectedKf && (
            <div className="flex items-center gap-1 rounded-lg border border-[#4A3C69] bg-gradient-to-r from-[#211B31] to-[#171923] px-2 py-1 shadow-[0_0_16px_rgba(139,92,246,0.08)]">
              <span className="text-[9px] font-bold tracking-[0.12em] text-[#C4B5FD] whitespace-nowrap">KEYFRAME</span>
              <span className="max-w-[70px] truncate rounded bg-[#2A243B] px-1.5 py-1 text-[9px] text-[#D8CCFF]" title={selectedKf.prop}>{selectedKf.prop}</span>
              {([
                ['linear', 'Linear'],
                ['ease-in', 'In'],
                ['ease-out', 'Out'],
                ['ease-in-out', 'Ease'],
                ['bezier', 'Bezier'],
                ['elastic', 'Elastic'],
                ['overshoot', 'Back'],
              ] as [EasingType, string][]).map(([easing, label]) => (
                <button
                  key={easing}
                  type="button"
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.setData('application/x-kinetix-easing', easing);
                    event.dataTransfer.effectAllowed = 'copy';
                  }}
                  onClick={() => {
                    onUpdateKeyframeEasing(selectedKf.clipId, selectedKf.prop, selectedKf.kfId, easing);
                    setSelectedKf({ ...selectedKf, easing });
                  }}
                  title={`Drag ${label} onto a keyframe diamond or click to apply`}
                  className={`px-1.5 py-1 rounded text-[9px] font-semibold cursor-grab active:cursor-grabbing transition-colors ${selectedKf.easing === easing ? 'bg-[#8B5CF6] text-white' : 'bg-[#232730] text-[#C8CDD6] hover:bg-[#343B49]'}`}
                >
                  {label}
                </button>
              ))}
              <button type="button" onClick={() => {
                const keysToDelete = selectedKfGroup.length > 0 ? selectedKfGroup : [selectedKf];
                deleteKeyframeBatch(keysToDelete);
                setSelectedKf(null);
                setSelectedKfGroup([]);
              }} title={selectedKfGroup.length > 1 ? "Delete selected keyframes" : "Delete selected keyframe"} aria-label="Delete selected keyframe"
                className="ml-1 p-1 rounded text-[#F87171] hover:bg-[#3A2024] hover:text-white"><Trash2 className="w-3 h-3" /></button>
            </div>
          )}


        </div>
      </div>

      <Shared3DKeyframeTracks
        document={sharedSceneDocument}
        selectedObjectId={sharedSceneSelectedObjectId}
        playheadTime={playheadTime}
        onSelectObject={(id) => onSharedSceneSelect?.(id)}
        onSeek={onSeek}
        onDocumentChange={(document) => onSharedSceneDocumentChange?.(document)}
        pixelsPerSecond={pxPerSecond}
        scrollLeft={timelineScrollLeft}
        labelWidth={trackHeaderWidth}
        frameRate={composition.fps}
      />

      {/* Track Headers + Scrollable Lanes */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Track Header Column */}
        <div style={{ width: trackHeaderWidth }} className="shrink-0 bg-[#181A1F] border-r border-[#2B303A] flex flex-col">
          {/* Ruler spacer */}
          <div title="Double-click a track name to rename it" className="h-7 shrink-0 border-b border-[#2B303A] px-3 flex items-center justify-between gap-2 text-[11px] font-medium text-[#7E8594]">
            <span>Tracks</span>
            <button type="button" data-kinetix-motion-blur-trigger="true"
              aria-label="Open per-layer Motion Blur controls" aria-expanded={Boolean(motionBlurMenu)}
              title="Motion Blur · Toggle each layer individually"
              onClick={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                setMotionBlurMenu((current) => current ? null : {
                  x: Math.max(8, Math.min(rect.right + 6, window.innerWidth - 252)),
                  y: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - Math.min(360, clips.length * 38 + 72) - 8)),
                });
              }}
              className={`rounded p-1 transition-colors ${clips.some((clip) => clip.motionBlur) ? 'text-[#67E8F9] bg-[#164454]' : 'text-[#718096] hover:bg-[#243344] hover:text-[#C7E8F4]'}`}>
              <Waves className="h-3.5 w-3.5" />
            </button>
          </div>

          <div ref={trackHeadersScrollRef} onScroll={syncHeaderScroll} className="timeline-native-scroll-hidden flex-1 overflow-y-auto divide-y divide-[#22262F]">
            {tracks.map((track) => {
              const trackClips = clipsByTrack.get(track.id) ?? [];
              const activeTrackClip = trackClips.find((clip) => clip.id === selectedClipId) ?? trackClips[0] ?? null;
              const baseHeight = getTrackBaseHeight(track);
              const expandedClip = expandedKeyframeTrackIds.includes(track.id) ? activeTrackClip : null;
              const laneProperties = getTrackKeyframeProperties(trackClips, expandedClip?.id ?? null, Boolean(expandedClip), revealAnimatedPropertiesOnly);
              const textAnimationLanes = expandedClip?.kind === 'text'
                  ? getTextAnimationSubtracks(expandedClip).filter((lane) => !revealAnimatedPropertiesOnly || lane.keyframes.length > 0)
                  : [];
              const expandedHeight = baseHeight + (expandedClip ? keyframeHeaderHeight + (laneProperties.length + textAnimationLanes.length) * keyframeLaneHeight : 0);
              return (
              <div
                key={track.id}
                data-track-id={track.id}
                style={{ height: expandedHeight }}
                className="relative overflow-hidden bg-[#181A1F]"
              >
                <div
                  style={{ height: baseHeight }}
                  className="overflow-hidden px-2.5 flex items-center justify-between gap-2"
                >
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <span style={{ height: Math.max(3, Math.min(28, baseHeight - 4)) }} className={`w-1.5 rounded-sm shrink-0 ${track.kind === 'video' ? 'bg-[#3B82F6]' : 'bg-[#14B8A6]'}`} />
                  <div className={`min-w-0 flex-1 ${baseHeight < 24 ? 'hidden' : ''}`}>
                    {editingTrackId === track.id ? (
                      <input
                        autoFocus
                        type="text"
                        value={editingTrackName}
                        maxLength={80}
                        aria-label={`Rename ${track.name} track`}
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={(event) => event.stopPropagation()}
                        onChange={(event) => setEditingTrackName(event.target.value)}
                        onBlur={() => commitTrackRename(track.id)}
                        onKeyDown={(event) => {
                          event.stopPropagation();
                          if (event.key === 'Enter') {
                            event.preventDefault();
                            commitTrackRename(track.id);
                          } else if (event.key === 'Escape') {
                            event.preventDefault();
                            trackRenameCancelledRef.current = true;
                            setEditingTrackId(null);
                          }
                        }}
                        className="w-full min-w-0 rounded border border-[#3B82F6] bg-[#0C1119] px-1.5 py-0.5 text-[11px] font-medium text-white outline-none"
                      />
                    ) : (
                      <span
                        className="block text-[11px] font-medium text-[#E6E8EC] truncate cursor-text"
                        title="Double-click to rename this track/layer"
                        onDoubleClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          trackRenameCancelledRef.current = false;
                          setEditingTrackId(track.id);
                          setEditingTrackName(track.name);
                        }}
                      >{track.name}</span>
                    )}
                    {track.kind === 'audio' && (
                      <div className="flex items-center gap-1 mt-1" title={`Track gain ${(track.volumeDb ?? 0).toFixed(1)} dB`}>
                        <span className="w-7 text-[8px] font-mono-tabular text-[#71DCCB]">{(track.volumeDb ?? 0).toFixed(0)}dB</span>
                        <input type="range" aria-label={`${track.name} track gain`} min={-36} max={12} step={0.5}
                          value={track.volumeDb ?? 0}
                          onPointerDown={(event) => event.stopPropagation()}
                          onChange={(event) => onUpdateTrackAudio?.(track.id, { volumeDb: Number(event.target.value) })}
                          className="w-12 studio-slider" />
                      </div>
                    )}
                  </div>
                </div>

                <div className={`flex items-center gap-0.5 shrink-0 ${baseHeight < 24 ? 'hidden' : ''}`}>
                  <button
                    type="button"
                    onClick={() => {
                      const isExpanded = expandedKeyframeTrackIds.includes(track.id);
                      setRevealAnimatedPropertiesOnly(false);
                      setExpandedKeyframeTrackIds((current) => isExpanded
                        ? current.filter((id) => id !== track.id)
                        : [...current, track.id]);
                      if (!isExpanded) {
                        const targetClip = trackClips.find((clip) => clip.id === selectedClipId) ?? trackClips[0];
                        if (targetClip) {
                          onSelectClip(targetClip.id);
                          updateSelection([targetClip.id]);
                        }
                      }
                    }}
                    aria-label={expandedClip ? 'Collapse ' + track.name + ' keyframe lanes' : 'Expand ' + track.name + ' keyframe lanes'}
                    aria-expanded={Boolean(expandedClip)}
                    title={expandedClip ? 'Hide keyframe lanes' : 'Show keyframe lanes'}
                    className={expandedClip ? 'rounded p-1 bg-[#24364D] text-[#93C5FD]' : 'rounded p-1 text-[#72839A] hover:text-white hover:bg-[#252D39]'}
                  >
                    {expandedClip ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                  </button>
                  {track.kind === 'video' ? (
                    <button
                      type="button"
                      onClick={() => onToggleTrackFlag(track.id, 'visible')}
                      aria-label={`Toggle visibility for ${track.name}`}
                      className={`p-1 rounded transition-colors ${
                        track.visible
                          ? 'text-[#C8CDD6] hover:text-white'
                          : 'text-[#555C6B]'
                      }`}
                    >
                      {track.visible ? (
                        <Eye className="w-3.5 h-3.5" />
                      ) : (
                        <EyeOff className="w-3.5 h-3.5" />
                      )}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onToggleTrackFlag(track.id, 'muted')}
                      aria-label={`Toggle mute for ${track.name}`}
                      className={`p-1 rounded transition-colors ${
                        track.muted
                          ? 'text-[#EF4444]'
                          : 'text-[#14B8A6] hover:text-white'
                      }`}
                    >
                      {track.muted ? (
                        <VolumeX className="w-3.5 h-3.5" />
                      ) : (
                        <Volume2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onToggleTrackFlag(track.id, 'targeted')}
                    aria-label={`Toggle edit target for ${track.name}`}
                    aria-pressed={track.targeted ?? true}
                    title="Track Targeting · Insert / Track Select target"
                    className={`rounded px-1 py-0.5 text-[9px] font-bold transition-colors ${(track.targeted ?? true) ? 'bg-[#23456A] text-[#BBD8FF]' : 'text-[#667085] hover:text-white'}`}
                  >T</button>
                  <button
                    type="button"
                    onClick={() => onToggleTrackFlag(track.id, 'syncLocked')}
                    aria-label={`Toggle Sync Lock for ${track.name}`}
                    aria-pressed={track.syncLocked ?? true}
                    title="Sync Lock · Ripple edits on linked tracks"
                    className={`rounded px-1 py-0.5 text-[8px] font-bold transition-colors ${(track.syncLocked ?? true) ? 'bg-[#17453F] text-[#8DE5D2]' : 'text-[#667085] hover:text-white'}`}
                  >SYNC</button>
                  <button
                    type="button"
                    onClick={() => onToggleTrackFlag(track.id, 'solo')}
                    aria-label={`Solo ${track.name}`}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold transition-colors ${
                      track.solo
                        ? 'bg-[#F59E0B] text-black'
                        : 'text-[#7E8594] hover:text-white'
                    }`}
                  >
                    S
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleTrackFlag(track.id, 'locked')}
                    aria-label={`Lock ${track.name}`}
                    className={`p-1 rounded transition-colors ${
                      track.locked
                        ? 'text-[#F59E0B]'
                        : 'text-[#6E7685] hover:text-white'
                    }`}
                  >
                    {track.locked ? (
                      <Lock className="w-3 h-3" />
                    ) : (
                      <Unlock className="w-3 h-3" />
                    )}
                  </button>
                </div>
                </div>
                <div
                  role="separator"
                  aria-label={"Resize " + track.name + " track height"}
                  aria-orientation="horizontal"
                  onPointerDown={(event) => handleTrackHeightResizeStart(event, track, baseHeight)}
                  onDoubleClick={() => setTrackHeightOverrides((previous) => { const next = { ...previous }; delete next[track.id]; return next; })}
                  title="Drag to change track height · Double-click to reset"
                  style={{ top: baseHeight - 2 }}
                  className="absolute left-0 right-0 z-20 h-1 cursor-row-resize bg-transparent transition-colors hover:bg-[#60A5FA]/70"
                />
                {expandedClip && <div style={{ height: keyframeHeaderHeight }} className="flex items-center gap-1.5 border-t border-[#354154] bg-[#111925] px-3 text-[9px] font-semibold text-[#9BB9E1]">
                  <ChevronDown className="h-3 w-3" />
                  <span className="truncate">{expandedClip.name} · Keyframes</span>
                </div>}
                {laneProperties.map((property) => (
                  <div key={property} style={{ height: keyframeLaneHeight }}
                    className="flex items-center border-t border-[#252A34] bg-[#151922] px-3 pl-7 text-[9px] font-medium text-[#8993A3] tracking-wide"
                    title={KEYFRAME_PROPERTY_LABELS[property]}>
                    <span className="truncate">{KEYFRAME_PROPERTY_LABELS[property]}</span>
                  </div>
                ))}
              </div>
              );
            })}
          </div>
        </div>

        <div
          role="separator"
          aria-label="Resize track lock panel"
          aria-orientation="vertical"
          onPointerDown={handleTrackHeaderResizeStart}
          title="Drag left to shrink the track panel or right to widen it"
          className="group relative z-30 w-1.5 shrink-0 cursor-col-resize touch-none bg-[#242A34] hover:bg-[#3B82F6]/50"
        >
          <span className="absolute left-0 top-1/2 h-12 w-full -translate-y-1/2 rounded-full bg-[#66758B] group-hover:bg-[#93C5FD]" />
        </div>

        {/* Right Scrollable Ruler + Track Lanes */}
        <div className="relative flex-1 min-w-0 min-h-0 flex flex-col">
          <div className="flex-1 min-h-0 flex">
            <div className="relative flex-1 min-w-0 min-h-0">
        <div
          ref={lanesScrollRef}
          onPointerDown={(event) => { beginTimelinePan(event); }}
          onScroll={syncLaneScroll}
          className="timeline-native-scroll-y absolute inset-0 overflow-scroll bg-[#111215]"
          onClick={() => setSelectedKf(null)}
        >
          <div
            data-timeline-zoom-px-per-second={pxPerSecond}
            style={{ width: totalWidth, height: timelineCanvasContentHeight, minHeight: '100%' }}
            className="relative"
          >
            {/* Time Ruler */}
            <div
              data-testid="timeline-ruler"
              onPointerDown={handleRulerPointerDown}
              className="h-7 sticky top-0 z-20 bg-[#16181D] border-b border-[#2B303A] relative cursor-ew-resize"
            >
              {frameTicks.map((frame) => {
                const left = frame / composition.fps * pxPerSecond;
                return (
                  <div key={`frame-${frame}`} style={{ left }} className="absolute top-0 bottom-0 border-l border-[#27303D] pointer-events-none">
                    {framePixelWidth >= 28 && (
                      <span className="block pt-3 pl-0.5 font-mono-tabular text-[8px] text-[#66758A]">{String(frame % composition.fps).padStart(2, '0')}</span>
                    )}
                  </div>
                );
              })}
              {ticks.map((sec) => {
                const left = sec * pxPerSecond;
                return (
                  <div key={sec} style={{ left }} className="absolute top-0 bottom-0 border-l border-[#465366] pointer-events-none">
                    <span className="font-mono-tabular text-[10px] text-[#A7B1C1] pl-1 leading-none block pt-1">
                      {formatRulerTime(sec)}
                    </span>
                  </div>
                );
              })}

              {/* Work Area range — drag either end to trim the preview loop. */}
              {workArea && workArea.outTime > workArea.inTime && (
                <>
                  <div
                    style={{ left: workArea.inTime * pxPerSecond, width: (workArea.outTime - workArea.inTime) * pxPerSecond }}
                    className={workArea.enabled ? 'absolute bottom-0 h-1.5 pointer-events-none border-x bg-[#3B82F6]/60 border-[#93C5FD]' : 'absolute bottom-0 h-1.5 pointer-events-none border-x bg-[#3B82F6]/20 border-[#4B5563]'}
                  />
                  <button type="button" aria-label="Resize Work Area In Point" title="Drag to change Work Area start"
                    onPointerDown={(event) => handleWorkAreaHandlePointerDown('in', event)}
                    style={{ left: workArea.inTime * pxPerSecond - 5 }}
                    className="absolute top-0 z-30 h-4 w-2.5 -translate-x-1/2 cursor-ew-resize rounded-sm border border-[#DBEAFE] bg-[#60A5FA] shadow-[0_0_0_2px_rgba(59,130,246,.22)]" />
                  <button type="button" aria-label="Resize Work Area Out Point" title="Drag to change Work Area end"
                    onPointerDown={(event) => handleWorkAreaHandlePointerDown('out', event)}
                    style={{ left: workArea.outTime * pxPerSecond - 5 }}
                    className="absolute top-0 z-30 h-4 w-2.5 -translate-x-1/2 cursor-ew-resize rounded-sm border border-[#DBEAFE] bg-[#60A5FA] shadow-[0_0_0_2px_rgba(59,130,246,.22)]" />
                </>
              )}

              {/* Timeline Markers */}
              {markers.filter((marker) => marker.time >= visibleTimeRange.start && marker.time <= visibleTimeRange.end).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  title={`${m.label} (${m.time.toFixed(2)}s) — Click to seek, Double-click to remove`}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onSeek(m.time);
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    onRemoveMarker?.(m.id);
                  }}
                  style={{
                    left: m.time * pxPerSecond - 5,
                    backgroundColor: m.color,
                  }}
                  className="absolute top-0.5 w-2.5 h-3 rounded-b-sm shadow cursor-pointer z-20"
                />
              ))}
            </div>

            {/* Track Lanes */}
            <div
              className="divide-y divide-[#20242C]"
              style={{
                backgroundImage: framePixelWidth >= 5
                  ? 'repeating-linear-gradient(to right, rgba(97, 116, 143, 0.18) 0 1px, transparent 1px ' + framePixelWidth + 'px)'
                  : undefined,
                backgroundSize: `${framePixelWidth}px 100%`,
              }}
            >
              {tracks.map((track) => {
                const trackClips = clipsByTrack.get(track.id) ?? [];
                const visibleTrackClips = getVisibleTimelineItems(trackClips, visibleTimeRange.start, visibleTimeRange.end);
                const activeTrackClip = trackClips.find((clip) => clip.id === selectedClipId) ?? trackClips[0] ?? null;
                const baseHeight = getTrackBaseHeight(track);
                const expandedClip = expandedKeyframeTrackIds.includes(track.id) ? activeTrackClip : null;
                const laneProperties = getTrackKeyframeProperties(trackClips, expandedClip?.id ?? null, Boolean(expandedClip), revealAnimatedPropertiesOnly);
                const textAnimationLanes = expandedClip?.kind === 'text' ? getTextAnimationSubtracks(expandedClip) : [];
                const expandedHeight = baseHeight + (expandedClip ? keyframeHeaderHeight + (laneProperties.length + textAnimationLanes.length) * keyframeLaneHeight : 0);
                return (
                  <div
                    key={track.id}
                    data-track-id={track.id}
                    style={{ height: expandedHeight }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      const hasTransitionPreset = Array.from(e.dataTransfer.types).includes('application/x-kinetix-transition');
                      if (!hasTransitionPreset || track.locked) {
                        setTransitionDropPreview(null);
                        return;
                      }
                      e.dataTransfer.dropEffect = 'copy';
                      const dropTime = timeFromClientX(e.clientX);
                      const pair = findNearestTransitionPair(
                        clips,
                        track.id,
                        dropTime,
                        composition.fps,
                        Math.max(0.4, 34 / pxPerSecond)
                      );
                      setTransitionDropPreview(pair ? { trackId: track.id, incomingClipId: pair.incoming.id } : null);
                    }}
                    onDragLeave={(e) => {
                      const nextTarget = e.relatedTarget as Node | null;
                      if (!nextTarget || !e.currentTarget.contains(nextTarget)) setTransitionDropPreview(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      setTransitionDropPreview(null);
                      const dropTime = timeFromClientX(e.clientX);
                      const presetRaw = e.dataTransfer.getData('application/x-kinetix-preset');
                      if (presetRaw) {
                        try {
                          const item = JSON.parse(presetRaw) as MotionPresetItem;
                          if (item.category === 'Transition') {
                            const pair = track.locked
                              ? null
                              : findNearestTransitionPair(
                                  clips,
                                  track.id,
                                  dropTime,
                                  composition.fps,
                                  Math.max(0.4, 34 / pxPerSecond)
                                );
                            if (pair) {
                              setSelectedTransitionIncomingId(pair.incoming.id);
                              onDropTransitionAtEditPoint?.(pair.incoming.id, item);
                            }
                            return;
                          }
                        } catch {
                          // Ignore malformed preset payloads and continue with asset handling.
                        }
                      }
                      const plainPayload = e.dataTransfer.getData('text/plain');
                      const plainAssetId = plainPayload.startsWith('kinetix-asset:')
                        ? plainPayload.slice('kinetix-asset:'.length)
                        : '';
                      let assetIds: string[] = [];
                      const multiAssetPayload = e.dataTransfer.getData('application/x-kinetix-assets');
                      if (multiAssetPayload) {
                        try {
                          const parsed = JSON.parse(multiAssetPayload) as unknown;
                          if (Array.isArray(parsed)) {
                            assetIds = Array.from(new Set(parsed.filter((id): id is string => typeof id === 'string' && id.length > 0)));
                          }
                        } catch {
                          assetIds = [];
                        }
                      }
                      const assetId = e.dataTransfer.getData('application/x-kinetix-asset') || plainAssetId;
                      if (!track.locked && assetIds.length > 1 && onDropAssetsOnTrack) {
                        onDropAssetsOnTrack(assetIds, track.id, dropTime);
                      } else if (!track.locked && assetIds.length === 1) {
                        onDropAssetOnTrack(assetIds[0], track.id, dropTime);
                      } else if (!track.locked && assetId) {
                        onDropAssetOnTrack(assetId, track.id, dropTime);
                      }
                    }}
                    className={`relative overflow-hidden ${
                      track.locked ? 'opacity-60' : ''
                    } ${tool === 'razor' ? 'cursor-crosshair' : ''}`}
                    onClick={(event) => handleTrackGapClick(event, track, trackClips, baseHeight)}
                  >
                    <button type="button" role="separator"
                      aria-label={`Zoom ${track.name} layer height from top edge`}
                      title="Drag the layer's top edge up or down to change its height"
                      onPointerDown={(event) => handleTrackHeightResizeStart(event, track, baseHeight, 'top')}
                      style={{ top: 0 }}
                      className="absolute left-0 right-0 z-[50] h-0.5 cursor-ns-resize border-0 bg-transparent hover:bg-[#60A5FA]/80 focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#93C5FD]" />
                    <button type="button" role="separator"
                      aria-label={`Zoom ${track.name} layer height from bottom edge`}
                      title="Drag the layer's bottom edge up or down to change its height"
                      onPointerDown={(event) => handleTrackHeightResizeStart(event, track, baseHeight, 'bottom')}
                      style={{ top: Math.max(0, baseHeight - 2) }}
                      className="absolute left-0 right-0 z-[50] h-0.5 cursor-ns-resize border-0 bg-transparent hover:bg-[#60A5FA]/80 focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#93C5FD]" />
                    {selectedGap?.trackId === track.id && (
                      <div
                        data-testid="selected-timeline-gap"
                        aria-label="Selected empty timeline gap. Press Delete to ripple close."
                        style={{ position: 'absolute', left: selectedGap.start * pxPerSecond, width: Math.max(3, selectedGap.duration * pxPerSecond), top: 3, height: Math.max(20, baseHeight - 6) }}
                        className="pointer-events-none z-[4] rounded border-2 border-dashed border-[#FBBF24] bg-[#F59E0B]/15 shadow-[inset_0_0_0_1px_rgba(251,191,36,0.14)]"
                      >
                        <span className="absolute left-1 top-1 rounded bg-[#2C2111]/90 px-1 py-0.5 text-[8px] font-bold text-[#FDE68A]">GAP · DEL</span>
                      </div>
                    )}
                    {visibleTrackClips.map((clip) => {
                      const activeRatePreview = rateStretchPreview?.clipId === clip.id ? rateStretchPreview : null;
                      const left = (activeRatePreview?.start ?? clip.start) * pxPerSecond;
                      const width = resolveTimelineClipWidth(activeRatePreview?.duration ?? clip.duration, pxPerSecond);
                      const isSelected = selectedClipIds.includes(clip.id);
                      const audioVolumeKeyframes = [...(clip.keyframes.volume ?? [])].sort((a, b) => a.time - b.time);
                      const volumeEnvelope = audioVolumeKeyframes.length > 0
                        ? [
                            ...(audioVolumeKeyframes[0].time > 0 ? [{ time: 0, value: audioVolumeKeyframes[0].value }] : []),
                            ...audioVolumeKeyframes,
                            ...(audioVolumeKeyframes[audioVolumeKeyframes.length - 1].time < clip.duration ? [{ time: clip.duration, value: audioVolumeKeyframes[audioVolumeKeyframes.length - 1].value }] : []),
                          ]
                        : [{ time: 0, value: clip.volume }, { time: clip.duration, value: clip.volume }];

                      return (
                        <div
                          key={clip.id}
                          data-testid={`timeline-clip-${clip.id}`}
                          data-timeline-clip-scale={pxPerSecond}
                          onPointerDown={(e) => handleClipPointerDown(e, clip, track)}
                          onContextMenu={(event) => {
                            if (track.locked) return;
                            event.preventDefault();
                            event.stopPropagation();
                            if (!selectedClipIds.includes(clip.id)) updateSelection([clip.id]);
                            onSelectClip(clip.id);
                            setLayerContextMenu({ x: Math.max(8, Math.min(event.clientX, window.innerWidth - 245)), y: Math.max(8, Math.min(event.clientY, window.innerHeight - 430)), clipId: clip.id });
                          }}
                          onDragOver={(e) => {
                            if (Array.from(e.dataTransfer.types).some((type) =>
                              type === 'application/x-kinetix-asset' ||
                              type === 'application/x-kinetix-effect' ||
                              type === 'application/x-kinetix-preset' ||
                              type === 'text/plain'
                            )) e.preventDefault();
                          }}
                          onDrop={(e) => {
                            const plainPayload = e.dataTransfer.getData('text/plain');
                            const plainAssetId = plainPayload.startsWith('kinetix-asset:')
                              ? plainPayload.slice('kinetix-asset:'.length)
                              : '';
                            const assetId = e.dataTransfer.getData('application/x-kinetix-asset') || plainAssetId;
                            if (assetId) {
                              e.preventDefault();
                              e.stopPropagation();
                              if (!track.locked) onDropAssetOnTrack(assetId, track.id, timeFromClientX(e.clientX));
                              return;
                            }
                            const effectType = e.dataTransfer.getData('application/x-kinetix-effect');
                            const presetRaw = e.dataTransfer.getData('application/x-kinetix-preset');
                            if (!effectType && !presetRaw) return;
                            e.preventDefault();
                            e.stopPropagation();
                            const targetIds = selectedClipIds.includes(clip.id) ? selectedClipIds : [clip.id];
                            onSelectClip(clip.id);
                            updateSelection(targetIds);
                            if (effectType) {
              if (targetIds.length > 1 && onDropEffectToSelection) onDropEffectToSelection(targetIds, effectType as EffectType);
              else targetIds.forEach((id) => onDropEffect?.(id, effectType as EffectType));
            }
                            if (presetRaw) {
                              try {
                                const item = JSON.parse(presetRaw) as MotionPresetItem;
                                if (item.category === 'Transition' && onDropTransitionAtEditPoint) {
                                  onDropTransitionAtEditPoint(clip.id, item);
                                } else if (onDropPresetToSelection && targetIds.length > 1) {
                                  onDropPresetToSelection(targetIds, item);
                                } else {
                                  targetIds.forEach((id) => onDropPreset?.(id, item));
                                }
                              } catch { /* ignore invalid drag payload */ }
                            }
                          }}
                          style={{
                            left,
                            width,
                            top: baseHeight < 30 ? 1 : 5,
                            height: baseHeight < 30 ? Math.max(2, baseHeight - 2) : Math.max(20, baseHeight - 10),
                            backgroundColor: `${clip.colorLabel}26`,
                            borderColor: isSelected ? '#FFFFFF' : clip.colorLabel,
                          }}
                          className={`absolute rounded border overflow-hidden group transition-shadow ${
                            isSelected ? 'ring-1 ring-white/80 z-10' : ''
                          } ${tool === 'razor' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'}`}
                        >
                          {/* Top Color Accent Bar */}
                          <div
                            style={{ backgroundColor: clip.colorLabel }}
                            className="relative z-10 h-1.5 w-full"
                          />

                          {baseHeight >= 48 && width >= 36 && (clip.kind === 'video' || clip.kind === 'image') && clip.src && (
                            <div className="pointer-events-none absolute inset-x-1 top-[18px] bottom-1 z-0 overflow-hidden rounded-sm bg-[#0B1320]">
                              <TimelineClipMediaPreview src={clip.proxySrc || clip.src} kind={clip.kind} sourceTime={clip.sourceIn} />
                            </div>
                          )}

                          {/* Layer name: double-click to rename without changing clip timing. */}
                          <div className="relative z-10 px-1.5 py-0.5 flex items-center justify-between gap-1">
                            {editingClipId === clip.id ? (
                              <input
                                autoFocus
                                value={editingClipName}
                                maxLength={120}
                                aria-label="Rename layer"
                                onPointerDown={(event) => event.stopPropagation()}
                                onClick={(event) => event.stopPropagation()}
                                onChange={(event) => setEditingClipName(event.target.value)}
                                onBlur={() => commitClipRename(clip.id)}
                                onKeyDown={(event) => {
                                  event.stopPropagation();
                                  if (event.key === 'Enter') {
                                    event.preventDefault();
                                    event.currentTarget.blur();
                                  } else if (event.key === 'Escape') {
                                    event.preventDefault();
                                    renameCancelledRef.current = true;
                                    setEditingClipId(null);
                                  }
                                }}
                                className="min-w-0 w-full bg-[#0B1020] border border-[#7C8CA5] rounded px-1 text-[11px] text-white outline-none"
                              />
                            ) : (
                              <span
                                title="Double-click to rename layer"
                                onPointerDown={(event) => event.stopPropagation()}
                                onClick={(event) => event.stopPropagation()}
                                onDoubleClick={(event) => {
                                  event.preventDefault();
                                  event.stopPropagation();
                                  renameCancelledRef.current = false;
                                  setEditingClipId(clip.id);
                                  setEditingClipName(clip.name);
                                }}
                                className="min-w-0 text-[11px] font-medium text-[#F1F3F7] truncate cursor-text"
                              >
                                {clip.name}
                              </span>
                            )}
                            <div className="flex items-center gap-1 shrink-0">
                              <div className="flex items-center gap-1 pointer-events-none">
                                {(clip.speed && clip.speed !== 1) || clip.reversed ? (
                                  <span className="text-[9px] font-mono-tabular px-1 rounded bg-[#14B8A6]/30 text-[#5EEAD4]">
                                    {clip.reversed ? 'REV ' : ''}
                                    {Math.round((clip.speed ?? 1) * 100)}%
                                  </span>
                                ) : null}
                                {clip.effects.length > 0 && (
                                  <span className="text-[9px] font-mono-tabular px-1 rounded bg-[#8B5CF6]/40 text-[#DDD6FE]">
                                    FX·{clip.effects.length}
                                  </span>
                                )}
                              </div>
                              <div className={`flex items-center gap-0.5 transition-opacity ${isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'}`}>
                                <button type="button" aria-label={clip.solo ? 'Unsolo layer' : 'Solo layer'}
                                  aria-pressed={Boolean(clip.solo)} title={clip.solo ? 'Unsolo Layer' : 'Solo Layer'}
                                  onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); onToggleLayerSwitch?.(clip.id, 'solo'); }}
                                  className={clip.solo ? 'rounded px-1 py-0.5 text-[8px] font-bold bg-[#F59E0B] text-black' : 'rounded px-1 py-0.5 text-[8px] font-bold text-[#7E8594] hover:bg-[#334155] hover:text-white'}>S</button>
                                {clip.kind !== 'audio' && clip.kind !== 'camera' && clip.kind !== 'light' && (
                                  <button type="button" aria-label={clip.is3D ? 'Convert to 2D layer' : 'Convert to 3D layer'}
                                    aria-pressed={Boolean(clip.is3D)} title={clip.is3D ? '3D Layer · On' : 'Enable 3D Layer'}
                                    onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); onToggleLayerSwitch?.(clip.id, 'is3D'); }}
                                    className={clip.is3D ? 'rounded px-1 py-0.5 text-[8px] font-bold bg-[#7C3AED] text-white' : 'rounded px-1 py-0.5 text-[8px] font-bold text-[#7E8594] hover:bg-[#334155] hover:text-white'}>3D</button>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Time Remapping speed envelope: Ctrl/Cmd-click to add a speed key. */}
                          {clip.kind === 'video' && onUpdateSpeedRamp ? (
                            <div
                              data-testid={`speed-remapping-lane-${clip.id}`}
                              aria-label="Time Remapping Speed"
                              className="absolute inset-x-1 bottom-1 z-[8] h-3 cursor-crosshair rounded-sm bg-black/20"
                              onPointerDown={(event) => {
                                if (!event.ctrlKey && !event.metaKey) return;
                                if (!onUpdateSpeedRamp || track.locked || clip.locked) return;
                                event.preventDefault();
                                event.stopPropagation();
                                const rect = event.currentTarget.getBoundingClientRect();
                                const localTime = clamp(((event.clientX - rect.left) / Math.max(1, rect.width)) * clip.duration, 0, clip.duration);
                                const currentPoints = clip.speedRamp ?? [];
                                if (currentPoints.some((point) => Math.abs(point.time - localTime) < 0.015)) return;
                                const baseSpeed = clip.speed ?? 1;
                                const newPoint = {
                                  id: `speed-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                                  time: localTime,
                                  speed: getClipSpeedAtLocalTime(clip, localTime),
                                };
                                const seededPoints = currentPoints.length
                                  ? [...currentPoints, newPoint]
                                  : [
                                      { id: `speed-start-${clip.id}`, time: 0, speed: baseSpeed },
                                      { id: `speed-end-${clip.id}`, time: clip.duration, speed: baseSpeed },
                                      newPoint,
                                    ];
                                onUpdateSpeedRamp(clip.id, seededPoints.sort((a, b) => a.time - b.time));
                                onSelectClip(clip.id);
                                updateSelection([clip.id]);
                              }}
                              onContextMenu={(event) => {
                                event.preventDefault();
                                event.stopPropagation();
                                onSelectClip(clip.id);
                                setLayerContextMenu({
                                  x: Math.max(8, Math.min(event.clientX, window.innerWidth - 245)),
                                  y: Math.max(8, Math.min(event.clientY, window.innerHeight - 430)),
                                  clipId: clip.id,
                                });
                              }}
                            >
                              <svg viewBox="0 0 1000 30" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible pointer-events-none" aria-hidden="true">
                                <polyline
                                  points={Array.from({ length: 65 }, (_, index) => {
                                    const time = (index / 64) * clip.duration;
                                    const speed = getClipSpeedAtLocalTime(clip, time);
                                    const y = 27 - clamp(speed / 8, 0, 1) * 22;
                                    return `${index / 64 * 1000},${y}`;
                                  }).join(' ')}
                                  fill="none" stroke="#FBBF24" strokeWidth="2" vectorEffect="non-scaling-stroke"
                                />
                                {(clip.speedRamp ?? []).map((point) => {
                                  const y = 27 - clamp(point.speed / 8, 0, 1) * 22;
                                  return <circle key={point.id} cx={point.time / Math.max(0.001, clip.duration) * 1000} cy={y} r="4" fill="#FDE68A" stroke="#78350F" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />;
                                })}
                              </svg>
                            </div>
                          ) : null}

                          {/* Audio waveform and draggable gain envelope */}
                          {clip.kind === 'audio' && (
                            <>
                              {clip.waveform && (
                                <div className="absolute inset-x-1 bottom-1 top-6 flex items-end gap-[2px] opacity-45 pointer-events-none">
                                  {sampleTimelineWaveform(clip.waveform, Math.min(900, Math.max(12, Math.floor(width / 5)))).map((peak, i) => (
                                    <div key={i} style={{ height: `${Math.round(peak * 100)}%` }} className="flex-1 bg-[#2DD4BF] rounded-t-[1px] min-w-[2px]" />
                                  ))}
                                </div>
                              )}
                              <div className="absolute left-1 right-1 top-6 bottom-1 z-[5]"
                                onPointerDown={(event) => {
                                  if (!gainPenMode || !onSetKeyframeAtTime || track.locked) return;
                                  event.preventDefault();
                                  event.stopPropagation();
                                  const rect = event.currentTarget.getBoundingClientRect();
                                  const progress = clamp((event.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
                                  const level = clamp(1 - (event.clientY - rect.top) / Math.max(1, rect.height), 0, 1);
                                  onSetKeyframeAtTime(clip.id, 'volume', Number((progress * clip.duration).toFixed(4)), Number((level * 200).toFixed(1)));
                                  onSelectClip(clip.id);
                                  updateSelection([clip.id]);
                                  setSelectedKf(null);
                                }}
                                onDoubleClick={(event) => {
                                  if (gainPenMode || !onSetKeyframeAtTime) return;
                                  event.preventDefault(); event.stopPropagation();
                                  const rect = event.currentTarget.getBoundingClientRect();
                                  const progress = clamp((event.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
                                  const level = clamp(1 - (event.clientY - rect.top) / Math.max(1, rect.height), 0, 1);
                                  onSetKeyframeAtTime(clip.id, 'volume', Number((progress * clip.duration).toFixed(4)), Number((level * 200).toFixed(1)));
                                  onSelectClip(clip.id);
                                }}
                                title={gainPenMode ? "Gain Pen active · Click to add a point, drag a point to edit, right-click a point to delete." : "Double-click the gain line to add a keyframe; drag points to adjust volume."}>
                                <svg viewBox="0 0 1000 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible pointer-events-none" aria-hidden="true">
                                  <polyline points={volumeEnvelope.map((point) => `${(point.time / Math.max(0.001, clip.duration)) * 1000},${100 - clamp(point.value / 200, 0, 1) * 100}`).join(' ')} fill="none" stroke="#5EEAD4" strokeWidth="2.2" vectorEffect="non-scaling-stroke" />
                                </svg>
                                {audioVolumeKeyframes.map((keyframe) => (
                                  <button key={keyframe.id} type="button"
                                    aria-label={`Volume keyframe at ${keyframe.time.toFixed(2)} seconds, ${Math.round(keyframe.value)} percent`}
                                    title={`Volume ${Math.round(keyframe.value)}% · ${keyframe.time.toFixed(2)}s · drag to edit`}
                                    onPointerDown={(event) => handleKeyframePointerDown(event, clip, 'volume', keyframe)}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      if (keyframeDragDidMoveRef.current) { keyframeDragDidMoveRef.current = false; return; }
                                      onSeek(clip.start + keyframe.time); onSelectClip(clip.id);
                                      setSelectedKf({ clipId: clip.id, prop: 'volume', kfId: keyframe.id, easing: keyframe.easing });
                                    }}
                                    style={{ left: `${(keyframe.time / Math.max(0.001, clip.duration)) * 100}%`, top: `${100 - clamp(keyframe.value / 200, 0, 1) * 100}%`, transform: 'translate(-50%, -50%)', touchAction: 'none' }}
                                    data-gain-point="true"
                                    onContextMenu={(event) => {
                                      event.preventDefault();
                                      event.stopPropagation();
                                      onSelectClip(clip.id);
                                      const descriptor = { clipId: clip.id, prop: 'volume' as const, kfId: keyframe.id, easing: keyframe.easing };
                                      setSelectedKf(descriptor);
                                      setSelectedKfGroup([descriptor]);
                                      setKeyframeContextMenu({
                                        x: Math.max(8, Math.min(event.clientX, window.innerWidth - 176)),
                                        y: Math.max(8, Math.min(event.clientY, window.innerHeight - 164)),
                                        clipId: clip.id,
                                        prop: 'volume',
                                        kfId: keyframe.id,
                                      });
                                    }}
                                    className={`absolute w-2.5 h-2.5 rounded-full border-2 bg-[#0F766E] shadow-[0_0_0_2px_rgba(20,184,166,0.24)] cursor-ns-resize z-10 ${
                                      (selectedKfGroup.some((item) => item.clipId === clip.id && item.prop === 'volume' && item.kfId === keyframe.id) ||
                                        (selectedKfGroup.length === 0 && selectedKf?.clipId === clip.id && selectedKf.prop === 'volume' && selectedKf.kfId === keyframe.id))
                                        ? 'border-white ring-2 ring-[#5EEAD4]'
                                        : 'border-[#D1FAE5]'
                                    }`} />
                                ))}
                              </div>
                            </>
                          )}

                          {/* Property keyframes live in their own rows beneath the layer strip. */}
                          {/* Left & Right Trim Handles */}
                          <div
                            onPointerDown={(e) =>
                              handleTrimPointerDown(e, clip, 'left', track)
                            }
                            title="Trim Clip In"
                            className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize bg-white/0 hover:bg-white/40 transition-colors"
                          />
                          <div
                            onPointerDown={(e) =>
                              handleTrimPointerDown(e, clip, 'right', track)
                            }
                            title="Trim Clip Out"
                            className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize bg-white/0 hover:bg-white/40 transition-colors"
                          />
                        </div>
                      );
                    })}
                    {/* Premiere-style transition objects sit centred on the cut and span their real duration. */}
                    {visibleTrackClips.map((incoming) => {
                      const outgoing = findAdjacentOutgoingClip(clips, incoming, composition.fps);
                      if (!outgoing) return null;
                      const existing = incoming.transitionIn;
                      const selected = selectedTransitionIncomingId === incoming.id;
                      const resizingDuration = transitionResizePreview?.incomingClipId === incoming.id
                        ? transitionResizePreview.duration
                        : existing?.duration ?? (DEFAULT_TIMELINE_TRANSITION.motionVariant?.duration ?? 0.75);
                      const blockWidth = Math.max(24, resizingDuration * pxPerSecond);
                      const blockLeft = incoming.start * pxPerSecond - blockWidth / 2;
                      const transitionDropEvents = {
                        onDragOver: (event: React.DragEvent<HTMLDivElement>) => {
                          if (Array.from(event.dataTransfer.types).includes('application/x-kinetix-transition')) {
                            event.preventDefault();
                            event.dataTransfer.dropEffect = 'copy';
                            setTransitionDropPreview({ trackId: track.id, incomingClipId: incoming.id });
                          }
                        },
                        onDrop: (event: React.DragEvent<HTMLDivElement>) => {
                          const raw = event.dataTransfer.getData('application/x-kinetix-preset');
                          if (!raw) return;
                          event.preventDefault();
                          event.stopPropagation();
                          setTransitionDropPreview(null);
                          try {
                            const item = JSON.parse(raw) as MotionPresetItem;
                            if (item.category === 'Transition' && !track.locked) {
                              setSelectedTransitionIncomingId(incoming.id);
                              onDropTransitionAtEditPoint?.(incoming.id, item);
                            }
                          } catch { /* ignore invalid drag payload */ }
                        },
                      };
                      if (!existing) {
                        return (
                          <div
                            key={`transition-cut-${incoming.id}`}
                            data-testid={`transition-drop-${incoming.id}`}
                            aria-label="Transition drop point at edit cut"
                            title="Drop a transition at this cut · right-click to paste"
                            onClick={(event) => {
                              event.stopPropagation();
                              setSelectedTransitionIncomingId(incoming.id);
                            }}
                            onContextMenu={(event) => showTransitionContextMenu(event, incoming.id)}
                            {...transitionDropEvents}
                            style={{
                              position: 'absolute',
                              left: incoming.start * pxPerSecond - 9,
                              top: baseHeight / 2,
                              transform: 'translateY(-50%)',
                              touchAction: 'none',
                            }}
                            className={`z-30 w-[18px] h-7 rounded border border-dashed flex items-center justify-center cursor-copy transition-colors ${selected ? 'bg-[#1E3A5F] border-[#93C5FD] text-white' : 'bg-[#141B29]/95 border-[#71809A] text-[#9FB0C7] hover:border-[#A78BFA] hover:text-[#DDD6FE]'} ${track.locked ? 'opacity-40 pointer-events-none' : ''}`}
                            role="button"
                            tabIndex={0}
                          >
                            <span className="text-[10px] font-bold">+</span>
                          </div>
                        );
                      }
                      return (
                        <div
                          key={`transition-block-${incoming.id}`}
                          data-testid={`transition-drop-${incoming.id}`}
                          data-transition-name={existing.name}
                          data-transition-duration={resizingDuration.toFixed(3)}
                          aria-label={`${existing.name}, ${resizingDuration.toFixed(2)} seconds`}
                          title={`${existing.name} · ${resizingDuration.toFixed(2)}s · drag either edge to resize`}
                          onPointerDown={(event) => {
                            event.stopPropagation();
                            if (event.button === 0) setSelectedTransitionIncomingId(incoming.id);
                          }}
                          onClick={(event) => {
                            event.stopPropagation();
                            setSelectedTransitionIncomingId(incoming.id);
                          }}
                          onContextMenu={(event) => showTransitionContextMenu(event, incoming.id)}
                          {...transitionDropEvents}
                          style={{
                            position: 'absolute',
                            left: blockLeft,
                            width: blockWidth,
                            top: baseHeight / 2,
                            height: 30,
                            transform: 'translateY(-50%)',
                            touchAction: 'none',
                          }}
                          className={`z-30 rounded-md border shadow-[0_3px_12px_rgba(0,0,0,0.35)] flex items-center justify-center gap-1 overflow-visible cursor-pointer select-none transition-colors ${selected ? 'bg-[#5B3AAE] border-[#E9D5FF] ring-2 ring-[#A78BFA]/70 text-white' : 'bg-[#35265E] border-[#A78BFA] text-[#F0E7FF] hover:bg-[#49337D] hover:border-[#D8B4FE]'} ${track.locked ? 'opacity-40 pointer-events-none' : ''}`}
                          role="button"
                          tabIndex={0}
                          aria-pressed={selected}
                        >
                          <div
                            data-transition-resize="left"
                            onPointerDown={(event) => startTransitionResize(event, incoming, 'left')}
                            onPointerMove={moveTransitionResize}
                            onPointerUp={finishTransitionResize}
                            onPointerCancel={finishTransitionResize}
                            title="Drag to change transition duration"
                            className="absolute -left-1 top-0 bottom-0 z-40 w-2.5 cursor-ew-resize rounded-l bg-[#D8B4FE] hover:bg-white"
                          />
                          <ArrowLeftRight className="shrink-0 w-3.5 h-3.5" />
                          <span className="min-w-0 truncate text-[9px] font-semibold">{existing.name}</span>
                          <span className="shrink-0 text-[8px] font-mono text-[#E9D5FF]">{resizingDuration.toFixed(2)}s</span>
                          <div
                            data-transition-resize="right"
                            onPointerDown={(event) => startTransitionResize(event, incoming, 'right')}
                            onPointerMove={moveTransitionResize}
                            onPointerUp={finishTransitionResize}
                            onPointerCancel={finishTransitionResize}
                            title="Drag to change transition duration"
                            className="absolute -right-1 top-0 bottom-0 z-40 w-2.5 cursor-ew-resize rounded-r bg-[#D8B4FE] hover:bg-white"
                          />
                        </div>
                      );
                    })}
                    {transitionDropPreview?.trackId === track.id && (() => {
                      const incoming = trackClips.find((clip) => clip.id === transitionDropPreview.incomingClipId);
                      const outgoing = incoming ? findAdjacentOutgoingClip(clips, incoming, composition.fps) : null;
                      if (!incoming || !outgoing) return null;
                      const duration = Math.min(
                        DEFAULT_TIMELINE_TRANSITION.motionVariant?.duration ?? 0.75,
                        outgoing.duration * 2,
                        incoming.duration * 2
                      );
                      const ghostWidth = Math.max(24, duration * pxPerSecond);
                      return (
                        <div
                          data-testid="transition-drag-ghost"
                          aria-hidden="true"
                          style={{
                            position: 'absolute',
                            left: incoming.start * pxPerSecond - ghostWidth / 2,
                            width: ghostWidth,
                            top: baseHeight / 2,
                            height: 30,
                            transform: 'translateY(-50%)',
                            pointerEvents: 'none',
                          }}
                          className="z-40 rounded-md border-2 border-dashed border-[#C4B5FD] bg-[#A78BFA]/35 shadow-[0_0_18px_rgba(167,139,250,0.35)] flex items-center justify-center gap-1 text-[#F5F3FF] opacity-80"
                        >
                          <ArrowLeftRight className="w-3.5 h-3.5" />
                          <span className="text-[9px] font-bold">Transition preview · {duration.toFixed(2)}s</span>
                        </div>
                      );
                    })()}
                    {expandedClip && <div style={{ position: 'absolute', left: 0, right: 0, top: baseHeight, height: keyframeHeaderHeight }}
                      className="flex items-center gap-2 border-t border-[#354154] bg-[#111925]/95 px-2 text-[9px] font-semibold text-[#9BB9E1]">
                      <ChevronDown className="h-3 w-3 shrink-0" />
                      <span className="truncate">{expandedClip.name} · Keyframe Sub-Pane</span>
                      <div className="ml-auto flex shrink-0 items-center gap-1 pointer-events-auto">
                        <span className="font-normal text-[#72849C]">{laneProperties.length + textAnimationLanes.length} subtracks</span>
                        <button type="button" disabled={track.locked || !KEYFRAME_PROPERTY_ORDER.some((property) => (expandedClip.keyframes[property] ?? []).length > 0)}
                          onClick={(event) => { event.stopPropagation(); selectAllKeyframes(expandedClip.id); }}
                          title="Select every keyframe on this layer" aria-label="Select all keyframes on this layer"
                          className="rounded border border-[#34445B] bg-[#1A2637] px-1.5 py-0.5 text-[8px] font-semibold text-[#BFD8FF] hover:bg-[#263B57] disabled:cursor-not-allowed disabled:opacity-40">
                          Select All
                        </button>
                        <button type="button" disabled={track.locked || !(selectedKfGroup.some((item) => item.clipId === expandedClip.id) || selectedKf?.clipId === expandedClip.id)}
                          onClick={(event) => { event.stopPropagation(); deleteSelectedKeyframesForClip(expandedClip.id); }}
                          title="Delete selected keyframes on this layer" aria-label="Delete selected keyframes on this layer"
                          className="inline-flex items-center gap-1 rounded border border-[#633640] bg-[#321F29] px-1.5 py-0.5 text-[8px] font-semibold text-[#FCA5A5] hover:bg-[#512833] disabled:cursor-not-allowed disabled:opacity-40">
                          <Trash2 className="h-2.5 w-2.5" /> Delete
                        </button>
                      </div>
                    </div>}
                    {expandedClip && laneProperties.map((property, laneIndex) => (
                      <div key={property}
                        data-testid={`keyframe-lane-${expandedClip.id}-${property}`}
                        data-keyframe-property={property}
                        style={{ position: 'absolute', left: 0, right: 0,
                          top: baseHeight + keyframeHeaderHeight + laneIndex * keyframeLaneHeight,
                          height: keyframeLaneHeight }}
                        onDoubleClick={(event) => {
                          if (!onSetKeyframeAtTime || track.locked) return;
                          event.preventDefault(); event.stopPropagation();
                          const timelineTime = timeFromClientX(event.clientX);
                          if (timelineTime < expandedClip.start - 0.0001 ||
                              timelineTime > expandedClip.start + expandedClip.duration + 0.0001) return;
                          if ((property === 'shapeWidth' || property === 'shapeHeight') && !expandedClip.shapeProps) return;
                          if (property.startsWith('mask') && !expandedClip.mask) return;
                          const localTime = clamp(timelineTime - expandedClip.start, 0, expandedClip.duration);
                          onSetKeyframeAtTime(expandedClip.id, property, localTime, getClipKeyframeValue(expandedClip, property));
                          onSelectClip(expandedClip.id); onSeek(timelineTime);
                          setSelectedKf(null); setSelectedKfGroup([]);
                        }}
                        className="absolute border-t border-[#252A34]/90 bg-[#151922]/75 hover:bg-[#1C2230]/90"
                        title={`Double-click the ${KEYFRAME_PROPERTY_LABELS[property]} row to add a keyframe to ${expandedClip.name}`}>
                        {(expandedClip.keyframes[property] ?? []).filter((kf) => {
                          const time = expandedClip.start + kf.time;
                          return time >= visibleTimeRange.start && time <= visibleTimeRange.end;
                        }).map((kf) => {
                          const isKfSelected = selectedKfGroup.some((item) =>
                            item.clipId === expandedClip.id && item.prop === property && item.kfId === kf.id
                          ) || (selectedKfGroup.length === 0 && selectedKf?.clipId === expandedClip.id &&
                            selectedKf.prop === property && selectedKf.kfId === kf.id);
                          return <button key={kf.id} type="button"
                            title={`${expandedClip.name} · ${KEYFRAME_PROPERTY_LABELS[property]} · ${kf.time.toFixed(3)}s · ${kf.easing}`}
                            aria-label={`${expandedClip.name} ${KEYFRAME_PROPERTY_LABELS[property]} keyframe at ${kf.time.toFixed(3)} seconds`}
                            onPointerDown={(event) => handleKeyframePointerDown(event, expandedClip, property, kf)}
                            onDoubleClick={(event) => event.stopPropagation()}
                            onClick={(event) => {
                              event.stopPropagation();
                              if (keyframeDragDidMoveRef.current) { keyframeDragDidMoveRef.current = false; return; }
                              onSeek(expandedClip.start + kf.time); onSelectClip(expandedClip.id);
                              const descriptor = { clipId: expandedClip.id, prop: property, kfId: kf.id, easing: kf.easing };
                              setSelectedKf(descriptor);
                              setSelectedKfGroup((previous) => {
                                const exists = previous.some((item) => item.clipId === expandedClip.id && item.prop === property && item.kfId === kf.id);
                                if (!event.ctrlKey && !event.metaKey && !event.shiftKey) return exists && previous.length > 1 ? previous : [descriptor];
                                return exists
                                  ? previous.filter((item) => !(item.clipId === expandedClip.id && item.prop === property && item.kfId === kf.id))
                                  : [...previous, descriptor];
                              });
                            }}
                            onContextMenu={(event) => {
                              event.preventDefault(); event.stopPropagation(); onSelectClip(expandedClip.id);
                              const descriptor = { clipId: expandedClip.id, prop: property, kfId: kf.id, easing: kf.easing };
                              setSelectedKf(descriptor);
                              if (!selectedKfGroup.some((item) => item.clipId === expandedClip.id && item.prop === property && item.kfId === kf.id)) setSelectedKfGroup([descriptor]);
                              setKeyframeContextMenu({ x: Math.max(8, Math.min(event.clientX, window.innerWidth - 190)),
                                y: Math.max(8, Math.min(event.clientY, window.innerHeight - 170)),
                                clipId: expandedClip.id, prop: property, kfId: kf.id });
                            }}
                            onKeyDown={(event) => {
                              if ((event.key === 'Delete' || event.key === 'Backspace') && isKfSelected) {
                                event.preventDefault(); event.stopPropagation();
                                const targets = selectedKfGroup.length ? selectedKfGroup : [{ clipId: expandedClip.id, prop: property, kfId: kf.id, easing: kf.easing }];
                                deleteKeyframeBatch(targets);
                                setSelectedKf(null);
                                setSelectedKfGroup([]);
                              }
                            }}
                            data-testid={`keyframe-${kf.id}`} data-keyframe="true"
                            aria-pressed={isKfSelected} aria-keyshortcuts="Delete Backspace"
                            style={{ position: 'absolute', left: (expandedClip.start + kf.time) * pxPerSecond - 8,
                              top: 1, width: 16, height: 16, touchAction: 'none' }}
                            className={`flex items-center justify-center rounded-full border cursor-ew-resize transition-all hover:scale-125 ${
                              isKfSelected ? 'border-white bg-[#7C3AED] text-white shadow-[0_0_0_3px_rgba(139,92,246,0.22),0_0_14px_rgba(167,139,250,0.55)] scale-110'
                                : 'border-[#8C5A18] bg-[#2B2012] text-[#FBBF24] hover:border-[#FDE68A] hover:bg-[#493316]'
                            }`}>
                            <Diamond className="h-2.5 w-2.5 fill-current" />
                          </button>;
                        })}
                      </div>
                    ))}
                    {expandedClip && textAnimationLanes.map((lane, laneIndex) => {
                      const rowTop = baseHeight + keyframeHeaderHeight + (laneProperties.length + laneIndex) * keyframeLaneHeight;
                      const updateLaneFrames = (nextFrames: Array<Keyframe | TextAnimatorColorKeyframe | TextContentKeyframe>) => {
                        if (!onUpdateTextProps || track.locked) return;
                        if (lane.kind === 'content' && expandedClip.textProps) {
                          onUpdateTextProps(expandedClip.id, { contentKeyframes: (nextFrames as TextContentKeyframe[]).sort((a, b) => a.time - b.time) });
                        } else if (lane.kind === 'animator' && lane.animatorId && lane.property) {
                          const layers = (expandedClip.textProps?.animatorLayers ?? []).map((item) => {
                            if (item.id !== lane.animatorId) return item;
                            if (lane.property === 'fillColor' || lane.property === 'strokeColor') {
                              const colorKeyframes = { ...(item.colorKeyframes ?? {}) };
                              if (nextFrames.length) colorKeyframes[lane.property] = (nextFrames as TextAnimatorColorKeyframe[]).sort((a, b) => a.time - b.time);
                              else delete colorKeyframes[lane.property];
                              return { ...item, colorKeyframes };
                            }
                            const keyframes = { ...(item.keyframes ?? {}) };
                            if (nextFrames.length) keyframes[lane.property as TextAnimatorNumericProperty] = (nextFrames as Keyframe[]).sort((a, b) => a.time - b.time);
                            else delete keyframes[lane.property as TextAnimatorNumericProperty];
                            return { ...item, keyframes };
                          });
                          onUpdateTextProps(expandedClip.id, { animatorLayers: layers });
                        } else if (lane.kind === 'trim' && lane.trimField && expandedClip.textProps?.trimPath) {
                          const keyframes = { ...(expandedClip.textProps.trimPath.keyframes ?? {}) };
                          if (nextFrames.length) keyframes[lane.trimField] = (nextFrames as Keyframe[]).sort((a, b) => a.time - b.time);
                          else delete keyframes[lane.trimField];
                          onUpdateTextProps(expandedClip.id, {
                            trimPath: { ...expandedClip.textProps.trimPath, keyframes },
                          });
                        }
                      };
                      const addLaneKeyframe = (event: React.MouseEvent<HTMLDivElement>) => {
                        if (!onUpdateTextProps || track.locked || lane.kind === 'label') return;
                        const timelineTime = timeFromClientX(event.clientX);
                        if (timelineTime < expandedClip.start - 0.0001 ||
                            timelineTime > expandedClip.start + expandedClip.duration + 0.0001) return;
                        const localTime = clamp(timelineTime - expandedClip.start, 0, expandedClip.duration);
                        const existing = lane.keyframes.some((frame) => Math.abs(frame.time - localTime) <= 0.025);
                        if (existing) return;
                        let value: number | string | undefined;
                        if (lane.kind === 'content') {
                          value = expandedClip.textProps?.text;
                        } else if (lane.kind === 'animator' && lane.animatorId && lane.property) {
                          const layer = expandedClip.textProps?.animatorLayers?.find((item) => item.id === lane.animatorId);
                          const candidate = layer?.properties[lane.property];
                          if (typeof candidate === 'number' || typeof candidate === 'string') value = candidate;
                        } else if (lane.kind === 'trim' && lane.trimField) {
                          value = expandedClip.textProps?.trimPath?.[lane.trimField];
                        }
                        if (value === undefined) return;
                        const keyframeId = 'text_lane_kf_' + lane.id + '_' + Date.now();
                        const keyframe = lane.kind === 'content' ? {
                          id: keyframeId, time: localTime, value: String(value), easing: 'linear',
                        } as TextContentKeyframe : typeof value === 'string' ? {
                          id: keyframeId, time: localTime, value, easing: 'linear',
                        } as TextAnimatorColorKeyframe : {
                          id: keyframeId, time: localTime, value, easing: 'linear',
                        } as Keyframe;
                        updateLaneFrames([...lane.keyframes, keyframe]);
                        onSelectClip(expandedClip.id);
                        onSeek(timelineTime);
                      };
                      return (
                        <div key={lane.id}
                          data-testid={'text-animation-lane-' + expandedClip.id + '-' + lane.id}
                          data-text-animation-lane={lane.id}
                          style={{ position: 'absolute', left: 0, right: 0, top: rowTop, height: keyframeLaneHeight }}
                          onDoubleClick={addLaneKeyframe}
                          className={'absolute border-t border-[#293342]/90 ' + (lane.kind === 'label' ? 'bg-[#101923]/90' : 'bg-[#131D29]/85 hover:bg-[#1A2939]/95')}
                          title={lane.kind === 'label' ? lane.label : 'Double-click the row to add a keyframe · Double-click a diamond to remove it'}>
                          <span className={'pointer-events-none absolute left-2 top-0.5 max-w-[220px] truncate text-[8px] ' + (lane.kind === 'label' ? 'font-semibold text-[#8EA4BE]' : 'text-[#738AA5]')}>{lane.label}</span>
                          {lane.keyframes.filter((keyframe) => {
                            const time = expandedClip.start + keyframe.time;
                            return time >= visibleTimeRange.start && time <= visibleTimeRange.end;
                          }).map((keyframe) => (
                            <button key={keyframe.id} type="button"
                              data-testid={'text-animation-keyframe-' + keyframe.id}
                              title={lane.label + ' · ' + keyframe.time.toFixed(3) + 's · double-click to remove'}
                              aria-label={lane.label + ' keyframe at ' + keyframe.time.toFixed(3) + ' seconds'}
                              onClick={(event) => { event.stopPropagation(); onSeek(expandedClip.start + keyframe.time); onSelectClip(expandedClip.id); }}
                              onDoubleClick={(event) => {
                                event.preventDefault(); event.stopPropagation();
                                updateLaneFrames(lane.keyframes.filter((frame) => frame.id !== keyframe.id));
                              }}
                              style={{ position: 'absolute', left: (expandedClip.start + keyframe.time) * pxPerSecond - 6, top: 4, width: 12, height: 12 }}
                              className="z-20 flex items-center justify-center rotate-45 rounded-[2px] border border-[#9D8AE1] bg-[#57428B] shadow-[0_0_5px_rgba(139,92,246,.35)] hover:bg-[#8B5CF6]">
                              <span className="sr-only">Text animator keyframe</span>
                            </button>
                          ))}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>

            {/* Playhead Needle across Ruler & All Tracks */}
            <div
              data-testid="timeline-playhead"
              style={{ left: playheadTime * pxPerSecond }}
              className="absolute top-0 bottom-0 w-[1.5px] bg-[#3B82F6] pointer-events-none z-30"
            >
              <div className="w-2.5 h-3 bg-[#3B82F6] -translate-x-[4.5px] rounded-b-sm" />
            </div>
          </div>
        </div>
          </div>
          </div>
        <div
            ref={timelineHorizontalRailRef}
            role="scrollbar"
            aria-label="Timeline horizontal scroll"
            aria-orientation="horizontal"
            aria-valuemin={0}
            aria-valuemax={Math.round(timelineHorizontalMetrics.maxScroll)}
            aria-valuenow={Math.round(timelineScrollLeft)}
            onPointerDown={handleTimelineHorizontalRailPointerDown}
            className="relative mx-2 mb-1 mt-1 h-3 shrink-0 cursor-pointer rounded-full border border-[#252D39] bg-[#151922] shadow-inner"
          >
            <div
              onPointerDown={beginTimelineHorizontalScrollDrag}
              title="Drag to scroll the visible timeline range"
              style={{ left: timelineThumbLeft, width: timelineThumbWidth, minWidth: 18 }}
              className="absolute top-0 h-full cursor-grab rounded-full border border-2 border-[#151922] bg-[#536174] hover:bg-[#7890AD] active:cursor-grabbing"
            >
            </div>
          </div>
        </div>
      </div>
      {transitionContextMenu && (() => {
        const targetClip = clips.find((clip) => clip.id === transitionContextMenu.incomingClipId);
        const existing = targetClip?.transitionIn ?? null;
        const outgoing = targetClip ? findAdjacentOutgoingClip(clips, targetClip, composition.fps) : null;
        const targetLocked = Boolean(targetClip && tracks.find((item) => item.id === targetClip.trackId)?.locked);
        const menuAction = (label: string, callback: () => void, disabled = false) => (
          <button
            key={label}
            type="button"
            role="menuitem"
            disabled={disabled}
            onClick={callback}
            className="w-full rounded px-2.5 py-1.5 text-left text-[11px] text-[#E4E8F0] hover:bg-[#30334B] disabled:cursor-not-allowed disabled:opacity-35"
          >
            {label}
          </button>
        );
        const pasteTransition = () => {
          if (!targetClip || !outgoing || !transitionClipboard || targetLocked) return;
          const transition = {
            ...transitionClipboard,
            id: `transition_copy_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            duration: Math.min(transitionClipboard.duration, 3.5, outgoing.duration * 2, targetClip.duration * 2),
          };
          onSetTransitionAtEditPoint?.(targetClip.id, transition);
          setSelectedTransitionIncomingId(targetClip.id);
          setTransitionContextMenu(null);
        };
        return (
          <div
            data-kinetix-transition-menu
            role="menu"
            aria-label="Transition actions"
            onPointerDown={(event) => event.stopPropagation()}
            className="fixed z-[10002] w-48 overflow-hidden rounded-lg border border-[#5B4A84] bg-[#181526] p-1.5 shadow-[0_18px_48px_rgba(0,0,0,0.65)]"
            style={{ left: transitionContextMenu.x, top: transitionContextMenu.y }}
          >
            <div className="truncate px-2.5 py-1.5 text-[9px] font-bold uppercase tracking-[0.12em] text-[#C4B5FD]">
              {existing?.name ?? 'Edit Point'}
            </div>
            {menuAction('Copy Transition  ·  Ctrl+C', () => {
              if (existing) setTransitionClipboard({ ...existing });
              setTransitionContextMenu(null);
            }, !existing)}
            {menuAction('Paste Transition  ·  Ctrl+V', pasteTransition, !transitionClipboard || !outgoing || targetLocked)}
            {menuAction('Delete Transition  ·  Del', () => {
              if (targetClip && existing) onSetTransitionAtEditPoint?.(targetClip.id, null);
              setTransitionContextMenu(null);
            }, !existing || targetLocked)}
            <div className="my-1 border-t border-[#38334B]" />
            {menuAction('Close', () => setTransitionContextMenu(null))}
          </div>
        );
      })()}
      {motionBlurMenu && (() => {
        const motionBlurLayers = tracks.flatMap((track) =>
          (clipsByTrack.get(track.id) ?? [])
            .filter((clip) => !['audio', 'camera', 'light', 'null', 'adjustment'].includes(clip.kind))
            .map((clip) => ({ clip, trackName: track.name }))
        );
        return (
          <div data-kinetix-motion-blur-menu role="menu" aria-label="Motion Blur layer controls"
            className="fixed z-[10002] w-60 overflow-hidden rounded-lg border border-[#2D6978] bg-[#101B25] shadow-[0_18px_48px_rgba(0,0,0,0.65)]"
            style={{ left: motionBlurMenu.x, top: motionBlurMenu.y }}>
            <div className="flex items-center justify-between border-b border-[#274653] px-3 py-2">
              <span className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#8DE8F5]">Motion Blur</span>
              <button type="button" onClick={() => setMotionBlurMenu(null)} aria-label="Close Motion Blur menu" className="rounded px-1.5 py-0.5 text-xs text-[#83AEB8] hover:bg-[#1C3944] hover:text-white">×</button>
            </div>
            <div className="max-h-80 overflow-y-auto p-1.5">
              {motionBlurLayers.length === 0 ? <div className="px-2 py-3 text-[10px] text-[#8397A8]">No visual layers</div> : motionBlurLayers.map(({ clip, trackName }) => (
                <label key={clip.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-[10px] text-[#D9E5EC] hover:bg-[#1C303B]">
                  <input type="checkbox" checked={Boolean(clip.motionBlur)} onChange={() => onToggleLayerSwitch?.(clip.id, 'motionBlur')} className="accent-cyan-400" />
                  <span className="min-w-0 flex-1 truncate" title={clip.name}>{clip.name}<span className="ml-1 text-[8px] text-[#8296A8]">· {trackName}</span></span>
                  {clip.motionBlur && <span className="text-[8px] font-semibold text-[#67E8F9]">ON</span>}
                </label>
              ))}
            </div>
          </div>
        );
      })()}
      {speedDurationDialog && (() => {
        const clip = clips.find((item) => item.id === speedDurationDialog.clipIds[0]) ?? null;
        const linkedAudio = speedDurationDialog.clipIds.some((id) => {
          const selected = clips.find((item) => item.id === id);
          return selected?.kind === 'audio' || (selected?.kind === 'video' && clips.some((item) => item.id === `${id}_audio`));
        });
        return (
          <div
            className="fixed inset-0 z-[10020] flex items-center justify-center bg-black/60 p-4"
            role="presentation"
            onPointerDown={(event) => { if (event.target === event.currentTarget) setSpeedDurationDialog(null); }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="kinetix-speed-duration-title"
              className="w-full max-w-[390px] rounded-xl border border-[#3A4B62] bg-[#171E29] p-4 text-[#E6EDF7] shadow-[0_22px_70px_rgba(0,0,0,0.65)]"
              onPointerDown={(event) => event.stopPropagation()}
            >
              <div className="mb-3 flex items-center justify-between gap-3">
                <div>
                  <h2 id="kinetix-speed-duration-title" className="text-[13px] font-semibold">Speed / Duration</h2>
                  <p className="mt-0.5 truncate text-[9px] text-[#8395AC]">{clip?.name ?? 'Selected clips'} · {speedDurationDialog.clipIds.length} selected</p>
                </div>
                <button type="button" onClick={() => setSpeedDurationDialog(null)} aria-label="Close Speed/Duration" className="rounded p-1.5 text-[#91A4BC] hover:bg-[#283547] hover:text-white">×</button>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1 text-[10px] text-[#A9BAD0]">
                  <span>Speed (%)</span>
                  <input
                    autoFocus
                    type="number"
                    min="1"
                    max="10000"
                    step="1"
                    value={speedDurationDialog.speed}
                    onChange={(event) => updateSpeedDialogSpeed(event.target.value)}
                    onKeyDown={(event) => { if (event.key === 'Enter') applySpeedDurationDialog(); }}
                    className="w-full rounded border border-[#3A4B62] bg-[#0D131C] px-2.5 py-2 text-right font-mono text-[12px] text-[#93C5FD] outline-none focus:border-[#60A5FA]"
                  />
                </label>
                <label className="space-y-1 text-[10px] text-[#A9BAD0]">
                  <span>Duration (s)</span>
                  <input
                    type="number"
                    min="0.05"
                    step="0.001"
                    value={speedDurationDialog.duration}
                    onChange={(event) => updateSpeedDialogDuration(event.target.value)}
                    onKeyDown={(event) => { if (event.key === 'Enter') applySpeedDurationDialog(); }}
                    className="w-full rounded border border-[#3A4B62] bg-[#0D131C] px-2.5 py-2 text-right font-mono text-[12px] text-[#93C5FD] outline-none focus:border-[#60A5FA] disabled:opacity-45"
                  />
                </label>
              </div>
              <button
                type="button"
                aria-pressed={speedDurationDialog.linked}
                onClick={() => setSpeedDurationDialog((current) => current ? { ...current, linked: !current.linked } : current)}
                className={`mt-3 flex w-full items-center justify-between rounded border px-2.5 py-2 text-[10px] ${speedDurationDialog.linked ? 'border-[#3B82F6]/50 bg-[#1A2C42] text-[#BFDBFE]' : 'border-[#3A4657] bg-[#1C2532] text-[#A8B6C8]'}`}
              >
                <span>Link Speed and Duration</span>
                <span className="font-semibold">{speedDurationDialog.linked ? 'LINKED' : 'UNLINKED'}</span>
              </button>
              <div className="mt-3 space-y-2 rounded border border-[#2C394B] bg-[#111923] p-2.5">
                <label className="flex items-center gap-2 text-[10px] text-[#CFDAE8]">
                  <input type="checkbox" checked={speedDurationDialog.reversed} onChange={(event) => setSpeedDurationDialog((current) => current ? { ...current, reversed: event.target.checked } : current)} className="accent-[#60A5FA]" />
                  Reverse Speed
                </label>
                <label className="flex items-center gap-2 text-[10px] text-[#CFDAE8]">
                  <input type="checkbox" checked={speedDurationDialog.ripple} onChange={(event) => setSpeedDurationDialog((current) => current ? { ...current, ripple: event.target.checked } : current)} className="accent-[#60A5FA]" />
                  Ripple Edit · Shift Trailing Clips
                </label>
                {linkedAudio && (
                  <label className="flex items-center gap-2 text-[10px] text-[#CFDAE8]">
                    <input type="checkbox" checked={speedDurationDialog.maintainAudioPitch} onChange={(event) => setSpeedDurationDialog((current) => current ? { ...current, maintainAudioPitch: event.target.checked } : current)} className="accent-[#60A5FA]" />
                    Maintain Audio Pitch
                  </label>
                )}
              </div>
              <div className="mt-4 flex items-center justify-end gap-2">
                <button type="button" onClick={() => setSpeedDurationDialog(null)} className="rounded border border-[#3A4657] px-3 py-1.5 text-[10px] text-[#B8C5D6] hover:bg-[#273345]">Cancel</button>
                <button type="button" onClick={applySpeedDurationDialog} disabled={!Number.isFinite(Number(speedDurationDialog.speed)) || Number(speedDurationDialog.speed) < 1 || Number(speedDurationDialog.speed) > 10000 || (!speedDurationDialog.linked && (!Number.isFinite(Number(speedDurationDialog.duration)) || Number(speedDurationDialog.duration) <= 0))} className="rounded bg-[#2563A6] px-3.5 py-1.5 text-[10px] font-semibold text-white hover:bg-[#347CC7] disabled:cursor-not-allowed disabled:opacity-40">Apply</button>
              </div>
            </div>
          </div>
        );
      })()}
      {layerContextMenu && (() => {
        const targetClip = clips.find((clip) => clip.id === layerContextMenu.clipId);
        const targetIds = selectedClipIds.includes(layerContextMenu.clipId) && selectedClipIds.length > 0 ? selectedClipIds : [layerContextMenu.clipId];
        const applySpeed = (durationPercent: number) => {
          if (!Number.isFinite(durationPercent) || durationPercent <= 0) return;
          onSetClipSpeed?.(targetIds, speedDurationPercentToPlaybackRate(durationPercent));
          setLayerContextMenu(null);
        };
        const menuAction = (label: string, callback: () => void, disabled = false) => <button key={label} type="button" role="menuitem" disabled={disabled} onClick={callback} className="w-full rounded px-2.5 py-1.5 text-left text-[11px] text-[#D9E2EE] hover:bg-[#27354A] disabled:cursor-not-allowed disabled:opacity-35">{label}</button>;
        return <div data-kinetix-layer-context-menu role="menu" aria-label="Timeline layer actions" onPointerDown={(event) => event.stopPropagation()} className="fixed z-[10001] w-56 overflow-hidden rounded-lg border border-[#3A4B62] bg-[#151B25] p-1.5 shadow-[0_18px_48px_rgba(0,0,0,0.6)]" style={{ left: layerContextMenu.x, top: layerContextMenu.y }}>
          <div className="truncate px-2.5 py-1.5 text-[9px] font-bold uppercase tracking-[0.12em] text-[#8DBBFA]">{targetClip?.name ?? 'Timeline Layer'}</div>
          {menuAction('Copy Layers  ·  Ctrl+C', () => { onCopyClips?.(targetIds); setLayerContextMenu(null); }, !onCopyClips || !targetClip)}
           {menuAction('Paste Layers  ·  Ctrl+V', () => { onPasteClips?.(); setLayerContextMenu(null); }, !canPasteClips || !onPasteClips)}
           <div className="my-1 border-t border-[#2C394B]" />
           {menuAction(targetClip?.enabled === false ? 'Show Layer' : 'Hide Layer', () => { targetIds.forEach((id) => onToggleLayerSwitch?.(id, 'enabled')); setLayerContextMenu(null); }, !targetClip)}
          {menuAction(targetClip?.locked ? 'Unlock Layer' : 'Lock Layer', () => { targetIds.forEach((id) => onToggleLayerSwitch?.(id, 'locked')); setLayerContextMenu(null); }, !targetClip)}
          <div className="my-1 border-t border-[#2C394B]" />
          {menuAction(`Nest / Parent Group (${targetIds.length})`, () => { onNestSelection?.(targetIds); setLayerContextMenu(null); }, !onNestSelection)}
          {targetClip?.kind === 'precomp' && targetClip.precompData && menuAction('Open Pre-comp Editor', () => { onOpenPrecomp?.(targetClip.id); setLayerContextMenu(null); }, !onOpenPrecomp)}
          <div className="my-1 border-t border-[#2C394B]" />
          {menuAction('Speed/Duration…', () => openSpeedDurationDialog(targetIds), !onSetClipSpeed || !targetClip || (targetClip.kind !== 'video' && targetClip.kind !== 'audio'))}
          {menuAction('Time Remapping > Speed', () => targetClip && addSpeedRampPointAtPlayhead(targetClip), !targetClip || (targetClip.kind !== 'video' && targetClip.kind !== 'audio') || !onUpdateSpeedRamp)}
          <div className="px-2.5 py-1 text-[9px] font-bold uppercase tracking-wider text-[#7F91A8]">Set Speed (%)</div>
          <div className="grid grid-cols-3 gap-1 p-1">{[25, 50, 75, 100, 125, 150, 200, 400, 800].map((percent) => <button key={percent} type="button" onClick={() => applySpeed(percent)} className={`rounded border border-[#34465D] px-1 py-1 text-[9px] font-mono text-[#C9DDF7] hover:bg-[#263B55] ${Math.round(100 * (targetClip?.speed ?? 1)) === percent ? 'bg-[#25446A]' : 'bg-[#1B2431]'}`}>{percent}</button>)}</div>
          {menuAction('Custom Speed…', () => { const raw = window.prompt('Enter Speed (%) · 100 normal, 50 half speed, 200 double speed', String(Math.round(100 * (targetClip?.speed ?? 1)))); if (raw !== null) applySpeed(Number(raw)); else setLayerContextMenu(null); }, !onSetClipSpeed)}
          <div className="my-1 border-t border-[#2C394B]" /><div className="px-2.5 py-1 text-[9px] font-bold uppercase tracking-wider text-[#7F91A8]">Create Layer</div>
          {([['Text Layer', 'text'], ['Shape Layer', 'shape'], ['Null Object', 'null'], ['Adjustment Layer', 'adjustment'], ['3D Camera', 'camera'], ['3D Light', 'light'], ['Solid Matte', 'solid'], ['Fill Color Layer', 'solid', '#FFFFFF']] as [string, MediaKind, string?][]).map(([label, kind, solidColor]) => menuAction(label, () => { onAddLayer?.(kind, kind === 'shape' ? 'rect' : undefined, solidColor); setLayerContextMenu(null); }, !onAddLayer))}
          <div className="my-1 border-t border-[#2C394B]" />{menuAction('Close', () => setLayerContextMenu(null))}
        </div>;
      })()}
      {keyframeContextMenu && (
        <div
          role="menu"
          aria-label="Keyframe actions"
          onPointerDown={(event) => event.stopPropagation()}
          className="fixed z-[10000] w-56 overflow-hidden rounded-lg border border-[#45405D] bg-[#191722] p-1.5 shadow-[0_18px_48px_rgba(0,0,0,0.55)]"
          style={{ left: keyframeContextMenu.x, top: keyframeContextMenu.y }}
        >
          <div className="truncate px-2 py-1 text-[9px] font-bold uppercase tracking-[0.12em] text-[#BDADE8]">{keyframeContextMenu.prop} keyframe</div>
          <div className="px-2 pb-1 pt-1 text-[9px] font-semibold uppercase tracking-wide text-[#9386B6]">Interpolation / Easing</div>
          {([
            ['linear', 'Linear'],
            ['ease-in', 'Ease In'],
            ['ease-out', 'Ease Out'],
            ['ease-in-out', 'Easy Ease'],
            ['elastic', 'Elastic'],
            ['overshoot', 'Overshoot / Back'],
          ] as [EasingType, string][]).map(([easing, label]) => (
            <button key={easing} type="button" role="menuitem" onClick={() => {
              const targets = selectedKfGroup.length ? selectedKfGroup : [keyframeContextMenu];
              targets.forEach((item) => onUpdateKeyframeEasing(item.clipId, item.prop, item.kfId, easing));
              setSelectedKf((current) => current ? { ...current, easing } : current);
              setSelectedKfGroup((current) => current.map((item) => ({ ...item, easing })));
              setKeyframeContextMenu(null);
            }} className="flex w-full items-center rounded px-2 py-1.5 text-left text-[10px] text-[#E4E2EC] hover:bg-[#302A40]">
              <span>{label}</span>
              <span className="ml-auto text-[8px] text-[#766D8F]">{selectedKf?.easing === easing ? 'ACTIVE' : ''}</span>
            </button>
          ))}
          <button type="button" role="menuitem" onClick={() => {
            const item = selectedKf ?? keyframeContextMenu;
            onOpenGraphEditor?.(item.clipId, item.prop, item.kfId);
            setKeyframeContextMenu(null);
          }} className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[10px] text-[#C4B5FD] hover:bg-[#302A40]">
            <Activity className="h-3 w-3" /> Edit Graph Curve…
          </button>
          <div className="my-1 border-t border-[#343044]" />
          <button type="button" role="menuitem" onClick={() => {
            const sourceSelection = selectedKfGroup.length ? selectedKfGroup : [selectedKf ?? keyframeContextMenu];
            const keyframes = sourceSelection.flatMap((item) => {
              const sourceClip = clips.find((candidate) => candidate.id === item.clipId);
              const keyframe = sourceClip?.keyframes[item.prop]?.find((entry) => entry.id === item.kfId);
              return keyframe ? [{ prop: item.prop, time: keyframe.time, value: keyframe.value, easing: keyframe.easing }] : [];
            });
            if (keyframes.length) setKeyframeClipboard(keyframes);
            setKeyframeContextMenu(null);
          }} className="flex w-full items-center rounded px-2 py-1.5 text-left text-[11px] text-[#E4E2EC] hover:bg-[#302A40]">Copy {selectedKfGroup.length > 1 ? `${selectedKfGroup.length} keyframes` : 'keyframe'} <span className="ml-auto text-[9px] text-[#8C859F]">Ctrl+C</span></button>
          <button type="button" role="menuitem" disabled={!keyframeClipboard?.length || !selectedClipId || !onPasteKeyframes} onClick={() => {
            const clip = clips.find((item) => item.id === selectedClipId);
            if (clip && keyframeClipboard?.length) onPasteKeyframes?.(clip.id, keyframeClipboard, clamp(playheadTime - clip.start, 0, clip.duration));
            setKeyframeContextMenu(null);
          }} className="flex w-full items-center rounded px-2 py-1.5 text-left text-[11px] text-[#E4E2EC] hover:bg-[#302A40] disabled:opacity-40">Paste at playhead ({keyframeClipboard?.length ?? 0}) <span className="ml-auto text-[9px] text-[#8C859F]">Ctrl+V</span></button>
          <div className="my-1 border-t border-[#343044]" />
          <button type="button" role="menuitem" onClick={() => {
            const targets = selectedKfGroup.length ? selectedKfGroup : [keyframeContextMenu];
            deleteKeyframeBatch(targets);
            setSelectedKf(null);
            setSelectedKfGroup([]);
            setKeyframeContextMenu(null);
          }} className="flex w-full items-center rounded px-2 py-1.5 text-left text-[11px] text-[#FCA5A5] hover:bg-[#3B2026]">Delete {selectedKfGroup.length > 1 ? `${selectedKfGroup.length} selected keyframes` : 'keyframe'}</button>
          <button type="button" role="menuitem" onClick={() => setKeyframeContextMenu(null)} className="w-full rounded px-2 py-1 text-left text-[10px] text-[#8C859F] hover:bg-[#302A40]">Cancel</button>
        </div>
      )}
    </section>
  );
};
