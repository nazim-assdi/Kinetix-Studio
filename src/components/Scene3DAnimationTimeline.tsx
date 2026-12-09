import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Activity, Diamond, GitBranch, KeyRound, Pause, Play, SkipBack, SkipForward, Trash2 } from 'lucide-react';
import { Shared3DTransformGraphEditor, type AxisGraphChannel } from './Shared3DTransformGraphEditor';
import {
  applySharedSceneKeyframes,
  getSharedSceneChannelKeys,
  removeSharedSceneChannelKeyframe,
  updateSharedSceneChannelKeyframe,
  upsertSharedSceneKeyframe,
  upsertSharedSceneChannelKeyframe,
  setSharedSceneChannelTangentMode,
  type SharedScenePropertyKey,
  type SharedSceneTangentMode,
  type SharedSceneTransformChannel,
  type SharedSceneChannelValueMap,
} from '../engine/shared3dScene';

export interface SceneAnimationEntry {
  id: string;
  name: string;
  kind: string;
  visible: boolean;
  depth: number;
}

type TransformProperty = SharedSceneTransformChannel;
type SceneTransformKey = SharedScenePropertyKey<number | number[]>;
const TRANSFORM_CHANNELS: Array<{ value: TransformProperty; label: string }> = [
  { value: 'positionX', label: 'Position X' },
  { value: 'positionY', label: 'Position Y' },
  { value: 'positionZ', label: 'Position Z' },
  { value: 'rotationX', label: 'Rotation X' },
  { value: 'rotationY', label: 'Rotation Y' },
  { value: 'rotationZ', label: 'Rotation Z' },
  { value: 'scale', label: 'Scale' },
];

interface Scene3DAnimationTimelineProps {
  entries: SceneAnimationEntry[];
  selectedId: string | null;
  getObject: (id: string) => THREE.Object3D | null;
  onSelectObject: (id: string) => void;
  currentTime: number;
  onSeek: (time: number) => void;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onRefresh: () => void;
  onAutoKeyChange: (enabled: boolean) => void;
  onDurationChange?: (duration: number) => void;
  onOpenCurveEditor: (property: TransformProperty, time: number) => void;
}

const FRAME_RATE = 30;
const MIN_ZOOM = 18;
const MAX_ZOOM = 480;
const LANE_HEIGHT = 20;
const GROUP_HEIGHT = 24;
const RULER_HEIGHT = 34;

function formatSceneTime(time: number): string {
  const safe = Math.max(0, time);
  const totalFrames = Math.round(safe * FRAME_RATE);
  const seconds = Math.floor(totalFrames / FRAME_RATE);
  const frames = totalFrames % FRAME_RATE;
  return seconds.toString().padStart(2, '0') + ':' + frames.toString().padStart(2, '0');
}

export const Scene3DAnimationTimeline: React.FC<Scene3DAnimationTimelineProps> = ({
  entries,
  selectedId,
  getObject,
  onSelectObject,
  currentTime,
  onSeek,
  isPlaying,
  onTogglePlay,
  onRefresh,
  onAutoKeyChange,
  onDurationChange,
  onOpenCurveEditor,
}) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const labelsBodyRef = useRef<HTMLDivElement>(null);
  const zoomRailRef = useRef<HTMLDivElement>(null);
  const zoomAnchorRef = useRef<{ time: number; viewportX: number } | null>(null);
  const zoomDragRef = useRef<{ mode: 'pan' | 'left' | 'right'; pointerId: number; startX: number; startScroll: number; startThumbLeft: number; startThumbWidth: number; totalWidth: number; viewportWidth: number; railWidth: number; zoom: number } | null>(null);
  const [timelineZoom, setTimelineZoom] = useState(72);
  const [timelineScrollLeft, setTimelineScrollLeft] = useState(0);
  const [selectedKeyTime, setSelectedKeyTime] = useState<number | null>(null);
  const [selectedKeyProperty, setSelectedKeyProperty] = useState<TransformProperty>('positionX');
  const [autoKey, setAutoKey] = useState(false);
  const [graphEditorOpen, setGraphEditorOpen] = useState(false);
  const [graphChannel, setGraphChannel] = useState<AxisGraphChannel>('positionX');

  const rows = useMemo(() => entries.map((entry) => {
    const object = getObject(entry.id);
    const tracks = {
      positionX: object ? getSharedSceneChannelKeys(object, 'positionX') : [],
      positionY: object ? getSharedSceneChannelKeys(object, 'positionY') : [],
      positionZ: object ? getSharedSceneChannelKeys(object, 'positionZ') : [],
      rotationX: object ? getSharedSceneChannelKeys(object, 'rotationX') : [],
      rotationY: object ? getSharedSceneChannelKeys(object, 'rotationY') : [],
      rotationZ: object ? getSharedSceneChannelKeys(object, 'rotationZ') : [],
      scale: object ? getSharedSceneChannelKeys(object, 'scale') : [],
    };
    return { entry, object, tracks };
  }), [entries, getObject]);

  const duration = useMemo(() => {
    const latest = rows.reduce((max, row) => Math.max(
      max,
      ...TRANSFORM_CHANNELS.flatMap((channel) => row.tracks[channel.value].map((key) => key.time)),
      0
    ), 0);
    return Math.max(10, Math.ceil((latest + 2) * FRAME_RATE) / FRAME_RATE);
  }, [rows]);

  const selectedRow = rows.find((row) => row.entry.id === selectedId) ?? null;
  const graphKeys = (selectedRow?.tracks[graphChannel] ?? []) as SharedScenePropertyKey<number>[];
  const selectedKeys = selectedRow
    ? TRANSFORM_CHANNELS.flatMap((channel) => selectedRow.tracks[channel.value].map((key) => ({
        time: key.time,
        property: channel.value,
      }))).sort((a, b) => a.time - b.time)
    : [];
  const selectedKey = selectedKeyTime === null || !selectedRow
    ? null
    : selectedRow.tracks[selectedKeyProperty].find((key) =>
        Math.abs(key.time - selectedKeyTime) < 1 / FRAME_RATE / 2
      ) ?? null;
  const totalWidth = Math.max(viewportRef.current?.clientWidth ?? 760, duration * timelineZoom);
  const viewportWidth = Math.max(1, viewportRef.current?.clientWidth ?? 760);
  const thumbWidthPct = Math.min(100, viewportWidth / totalWidth * 100);
  const maxScroll = Math.max(0, totalWidth - viewportWidth);
  const thumbLeftPct = maxScroll > 0
    ? timelineScrollLeft / maxScroll * (100 - thumbWidthPct)
    : 0;

  useEffect(() => {
    onDurationChange?.(duration);
  }, [duration, onDurationChange]);

  useEffect(() => {
    if (selectedKeyTime !== null && !selectedKey) setSelectedKeyTime(null);
  }, [selectedKey, selectedKeyTime]);

  useEffect(() => {
    const anchor = zoomAnchorRef.current;
    const viewport = viewportRef.current;
    if (!anchor || !viewport) return;
    viewport.scrollLeft = Math.max(0, anchor.time * timelineZoom - anchor.viewportX);
    setTimelineScrollLeft(viewport.scrollLeft);
    zoomAnchorRef.current = null;
  }, [timelineZoom]);

  const setObjectKey = useCallback((object: THREE.Object3D, time: number) => {
    upsertSharedSceneKeyframe(object, time);
    setSelectedKeyProperty('positionX');
    setSelectedKeyTime(time);
    onRefresh();
  }, [onRefresh]);

  const addSelectedKey = useCallback(() => {
    const object = selectedId ? getObject(selectedId) : null;
    if (!object) return;
    const snapped = Math.max(0, Math.round(currentTime * FRAME_RATE) / FRAME_RATE);
    setObjectKey(object, snapped);
  }, [currentTime, getObject, selectedId, setObjectKey]);

  const deleteSelectedKey = useCallback(() => {
    const object = selectedId ? getObject(selectedId) : null;
    if (!object || selectedKeyTime === null) return;
    if (!removeSharedSceneChannelKeyframe(object, selectedKeyTime, selectedKeyProperty)) return;
    setSelectedKeyTime(null);
    onRefresh();
  }, [getObject, onRefresh, selectedId, selectedKeyProperty, selectedKeyTime]);


  const moveGraphKeys = (moves: Array<{ fromTime: number; toTime: number; value: number }>) => {
    const object = selectedId ? getObject(selectedId) : null;
    if (!object || moves.length === 0) return false;
    const keys = getSharedSceneChannelKeys(object, graphChannel);
    const sourceKeys = moves.map((move) =>
      keys.find((key) => Math.abs(key.time - move.fromTime) <= 0.015)
    );
    if (sourceKeys.some((key) => !key)) return false;
    const movingTimes = moves.map((move) => move.fromTime);
    const targetTimes = moves.map((move) => move.toTime);
    if (targetTimes.some((time, index) => targetTimes.some((other, otherIndex) =>
      index !== otherIndex && Math.abs(time - other) <= 0.015
    ))) return false;
    if (targetTimes.some((time) => keys.some((key) =>
      Math.abs(key.time - time) <= 0.015 && !movingTimes.some((moving) => Math.abs(moving - key.time) <= 0.015)
    ))) return false;

    moves.forEach((move) => removeSharedSceneChannelKeyframe(object, move.fromTime, graphChannel));
    moves.forEach((move, index) => {
      const source = sourceKeys[index];
      if (!source) return;
      upsertSharedSceneChannelKeyframe(object, move.toTime, graphChannel, move.value);
      updateSharedSceneChannelKeyframe(object, move.toTime, graphChannel, {
        easing: source.easing,
        bezier: source.bezier,
        tangentMode: source.tangentMode,
      });
    });
    onRefresh();
    return true;
  };

  const updateGraphCurves = (
    updates: Array<{ segmentStartTime: number; bezier: [number, number, number, number] }>,
    modeChange?: { keyTime: number; mode: SharedSceneTangentMode },
  ) => {
    const object = selectedId ? getObject(selectedId) : null;
    if (!object || updates.length === 0) return false;
    let changed = false;
    updates.forEach((update) => {
      changed = updateSharedSceneChannelKeyframe(object, update.segmentStartTime, graphChannel, {
        easing: 'bezier',
        bezier: update.bezier,
      }) || changed;
    });
    if (modeChange) {
      changed = updateSharedSceneChannelKeyframe(object, modeChange.keyTime, graphChannel, {
        tangentMode: modeChange.mode,
      }) || changed;
    }
    if (changed) onRefresh();
    return changed;
  };

  const setGraphTangentMode = (keyTime: number, mode: SharedSceneTangentMode) => {
    const object = selectedId ? getObject(selectedId) : null;
    if (!object) return false;
    const changed = setSharedSceneChannelTangentMode(object, keyTime, graphChannel, mode);
    if (changed) onRefresh();
    return changed;
  };

  const deleteGraphKeys = (times: number[]) => {
    const object = selectedId ? getObject(selectedId) : null;
    if (!object || times.length === 0) return;
    times.forEach((time) => removeSharedSceneChannelKeyframe(object, time, graphChannel));
    setSelectedKeyTime(null);
    onRefresh();
  };

  const setSelectedEasing = (easing: NonNullable<SceneTransformKey['easing']>) => {
    const object = selectedId ? getObject(selectedId) : null;
    if (!object || selectedKeyTime === null || !selectedKey) return;
    updateSharedSceneChannelKeyframe(object, selectedKeyTime, selectedKeyProperty, { easing });
    onRefresh();
  };

  const moveToAdjacentKey = (direction: -1 | 1) => {
    const target = direction < 0
      ? [...selectedKeys].reverse().find((key) => key.time < currentTime - 0.5 / FRAME_RATE)
      : selectedKeys.find((key) => key.time > currentTime + 0.5 / FRAME_RATE);
    if (target) {
      setSelectedKeyProperty(target.property);
      setSelectedKeyTime(target.time);
      onSeek(target.time);
      if (selectedId) onSelectObject(selectedId);
    }
  };

  const seekFromPointer = (clientX: number, element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    const time = Math.max(0, Math.min(duration, (clientX - rect.left) / timelineZoom));
    onSeek(Math.round(time * FRAME_RATE) / FRAME_RATE);
  };

  const handleRulerPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const ruler = event.currentTarget;
    seekFromPointer(event.clientX, ruler);
    const move = (moveEvent: PointerEvent) => seekFromPointer(moveEvent.clientX, ruler);
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const handleLaneDoubleClick = (
    event: React.MouseEvent<HTMLDivElement>,
    object: THREE.Object3D,
    id: string,
    property: TransformProperty
  ) => {
    if ((event.target as HTMLElement).closest('button')) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    const time = Math.round(Math.max(0, Math.min(duration, (event.clientX - rect.left) / timelineZoom)) * FRAME_RATE) / FRAME_RATE;
    const sample = object.clone(true);
    applySharedSceneKeyframes(sample, time);
    const value: SharedSceneChannelValueMap[typeof property] = (
      property === 'positionX' ? sample.position.x
        : property === 'positionY' ? sample.position.y
          : property === 'positionZ' ? sample.position.z
            : property === 'rotationX' ? THREE.MathUtils.radToDeg(sample.rotation.x)
              : property === 'rotationY' ? THREE.MathUtils.radToDeg(sample.rotation.y)
                : property === 'rotationZ' ? THREE.MathUtils.radToDeg(sample.rotation.z)
                  : sample.scale.toArray()
    ) as SharedSceneChannelValueMap[typeof property];
    upsertSharedSceneChannelKeyframe(object, time, property, value);
    setSelectedKeyProperty(property);
    setSelectedKeyTime(time);
    onSelectObject(id);
    onRefresh();
    onSeek(time);
  };

  const handleKeyPointerDown = (
    event: React.PointerEvent<HTMLButtonElement>,
    object: THREE.Object3D,
    id: string,
    property: TransformProperty,
    key: SceneTransformKey
  ) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    onSelectObject(id);
    setSelectedKeyProperty(property);
    setSelectedKeyTime(key.time);
    rootRef.current?.focus();
    const startX = event.clientX;
    const initialTime = key.time;
    let lastTime = key.time;
    const move = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== event.pointerId) return;
      const nextTime = Math.max(0, Math.min(duration,
        Math.round((initialTime + (moveEvent.clientX - startX) / timelineZoom) * FRAME_RATE) / FRAME_RATE
      ));
      if (Math.abs(nextTime - lastTime) < 1 / FRAME_RATE / 2) return;
      const keys = getSharedSceneChannelKeys(object, property);
      const source = keys.find((candidate) => Math.abs(candidate.time - lastTime) <= 0.015);
      if (!source || keys.some((candidate) =>
        Math.abs(candidate.time - nextTime) <= 0.015 && Math.abs(candidate.time - lastTime) > 0.015
      )) return;
      removeSharedSceneChannelKeyframe(object, lastTime, property);
      upsertSharedSceneChannelKeyframe(
        object, nextTime, property,
        source.value as SharedSceneChannelValueMap[typeof property]
      );
      updateSharedSceneChannelKeyframe(object, nextTime, property, {
        easing: source.easing,
        bezier: source.bezier,
      });
      lastTime = nextTime;
      setSelectedKeyTime(nextTime);
      onRefresh();
    };
    const up = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== event.pointerId) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (lastTime !== initialTime) onSeek(lastTime);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const startZoomDrag = (event: React.PointerEvent<HTMLDivElement>, mode: 'pan' | 'left' | 'right') => {
    if (event.button !== 0) return;
    const rail = zoomRailRef.current;
    const viewport = viewportRef.current;
    if (!rail || !viewport) return;
    event.preventDefault();
    event.stopPropagation();
    const railRect = rail.getBoundingClientRect();
    const viewWidth = Math.max(1, viewport.clientWidth);
    const fullWidth = Math.max(viewWidth, duration * timelineZoom);
    const thumbWidth = Math.min(railRect.width, Math.max(18, viewWidth / fullWidth * railRect.width));
    const thumbLeft = maxScroll > 0 ? viewport.scrollLeft / maxScroll * (railRect.width - thumbWidth) : 0;
    zoomDragRef.current = {
      mode, pointerId: event.pointerId, startX: event.clientX,
      startScroll: viewport.scrollLeft, startThumbLeft: thumbLeft,
      startThumbWidth: thumbWidth, totalWidth: fullWidth,
      viewportWidth: viewWidth, railWidth: railRect.width, zoom: timelineZoom,
    };
    const start = zoomDragRef.current;
    const anchorTime = (viewport.scrollLeft + viewWidth / 2) / timelineZoom;
    const move = (moveEvent: PointerEvent) => {
      const drag = zoomDragRef.current;
      if (!drag || moveEvent.pointerId !== drag.pointerId) return;
      const dx = moveEvent.clientX - drag.startX;
      if (drag.mode === 'pan') {
        const nextScroll = Math.max(0, Math.min(drag.totalWidth - drag.viewportWidth, drag.startScroll + dx * drag.totalWidth / drag.railWidth));
        viewport.scrollLeft = nextScroll;
        setTimelineScrollLeft(nextScroll);
        return;
      }
      const direction = drag.mode === 'right' ? 1 : -1;
      const nextThumb = Math.max(
        drag.railWidth * drag.viewportWidth / (duration * MAX_ZOOM),
        Math.min(drag.railWidth, drag.startThumbWidth + direction * dx)
      );
      const visibleFraction = Math.max(0.0001, nextThumb / drag.railWidth);
      const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, drag.viewportWidth / (duration * visibleFraction)));
      zoomAnchorRef.current = { time: anchorTime, viewportX: drag.viewportWidth / 2 };
      setTimelineZoom(nextZoom);
    };
    const up = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== start.pointerId) return;
      zoomDragRef.current = null;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const handleZoomRailPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    const rail = zoomRailRef.current;
    const viewport = viewportRef.current;
    if (!rail || !viewport) return;
    const rect = rail.getBoundingClientRect();
    const total = Math.max(viewport.clientWidth, duration * timelineZoom);
    const clicked = event.clientX - rect.left;
    const targetScroll = Math.max(0, Math.min(total - viewport.clientWidth, clicked / rect.width * total - viewport.clientWidth / 2));
    viewport.scrollLeft = targetScroll;
    setTimelineScrollLeft(targetScroll);
  };

  const handleWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    if (event.shiftKey) {
      event.preventDefault();
      const viewport = viewportRef.current;
      if (viewport) viewport.scrollLeft += Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      return;
    }
    if (event.altKey || event.ctrlKey) {
      event.preventDefault();
      const viewport = viewportRef.current;
      if (!viewport) return;
      const rect = viewport.getBoundingClientRect();
      const anchorX = event.clientX - rect.left;
      const anchorTime = (viewport.scrollLeft + anchorX) / timelineZoom;
      zoomAnchorRef.current = { time: anchorTime, viewportX: anchorX };
      setTimelineZoom((value) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, value * (event.deltaY < 0 ? 1.15 : 1 / 1.15))));
    }
  };

  const handleScroll = (event: React.UIEvent<HTMLDivElement>) => {
    setTimelineScrollLeft(event.currentTarget.scrollLeft);
    const labels = labelsBodyRef.current;
    if (labels && Math.abs(labels.scrollTop - event.currentTarget.scrollTop) > 1) {
      labels.scrollTop = event.currentTarget.scrollTop;
    }
  };

  const handleLabelsScroll = (event: React.UIEvent<HTMLDivElement>) => {
    const viewport = viewportRef.current;
    if (viewport && Math.abs(viewport.scrollTop - event.currentTarget.scrollTop) > 1) {
      viewport.scrollTop = event.currentTarget.scrollTop;
    }
  };

  const handleTimelineKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.isContentEditable)) return;
    if (event.key === 'Delete' || event.key === 'Backspace') {
      if (selectedKeyTime !== null) {
        event.preventDefault();
        deleteSelectedKey();
      }
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      onSeek(Math.max(0, currentTime - 1 / FRAME_RATE));
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      onSeek(Math.min(duration, currentTime + 1 / FRAME_RATE));
    } else if (event.key === ' ') {
      event.preventDefault();
      onTogglePlay();
    } else if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      const viewport = viewportRef.current;
      if (viewport) zoomAnchorRef.current = { time: (viewport.scrollLeft + viewport.clientWidth / 2) / timelineZoom, viewportX: viewport.clientWidth / 2 };
      setTimelineZoom((value) => Math.min(MAX_ZOOM, value * 1.2));
    } else if (event.key === '-') {
      event.preventDefault();
      const viewport = viewportRef.current;
      if (viewport) zoomAnchorRef.current = { time: (viewport.scrollLeft + viewport.clientWidth / 2) / timelineZoom, viewportX: viewport.clientWidth / 2 };
      setTimelineZoom((value) => Math.max(MIN_ZOOM, value / 1.2));
    } else if (event.key === '\\') {
      event.preventDefault();
      setTimelineZoom(Math.max(MIN_ZOOM, viewportRef.current?.clientWidth ?? 72) / duration);
    }
  };

  const tickCount = Math.ceil(duration);
  return (
    <div ref={rootRef} tabIndex={0} onKeyDown={handleTimelineKeyDown} className="flex h-[278px] min-h-[220px] shrink-0 flex-col border-t border-[#263242] bg-[#0E151E] outline-none">
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-[#253244] px-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#9EADC0]">3D Animation Timeline</span>
          <span className="rounded bg-[#1D2B3C] px-1.5 py-0.5 text-[9px] text-[#9BC7FF]">{selectedKeys.length} keys</span>
          <span className="hidden font-mono text-[9px] text-[#71849A] sm:inline">{formatSceneTime(currentTime)}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button type="button" onClick={() => onSeek(0)} title="Go to start" className="rounded border border-[#34445A] px-2 py-1 text-[9px] text-[#B9C9DC] hover:bg-[#233247]">Start</button>
          <button type="button" onClick={() => moveToAdjacentKey(-1)} title="Previous keyframe" disabled={!selectedKeys.some((key) => key.time < currentTime - 0.5 / FRAME_RATE)} className="rounded border border-[#34445A] px-1.5 py-1 text-[#B9C9DC] hover:bg-[#233247] disabled:opacity-35"><SkipBack className="h-3 w-3" /></button>
          <button type="button" onClick={() => onSeek(Math.max(0, currentTime - 1 / FRAME_RATE))} title="Previous frame" className="rounded border border-[#34445A] px-1.5 py-1 text-[#B9C9DC] hover:bg-[#233247]">−1f</button>
          <button type="button" onClick={onTogglePlay} className="flex items-center gap-1 rounded border border-[#4776A9] bg-[#1A3554] px-2 py-1 text-[9px] font-semibold text-[#DCEBFF] hover:bg-[#24476D]">{isPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}{isPlaying ? 'Pause' : 'Play'}</button>
          <button type="button" onClick={() => onSeek(Math.min(duration, currentTime + 1 / FRAME_RATE))} title="Next frame" className="rounded border border-[#34445A] px-1.5 py-1 text-[9px] text-[#B9C9DC] hover:bg-[#233247]">+1f</button>
          <button type="button" onClick={() => moveToAdjacentKey(1)} title="Next keyframe" disabled={!selectedKeys.some((key) => key.time > currentTime + 0.5 / FRAME_RATE)} className="rounded border border-[#34445A] px-1.5 py-1 text-[#B9C9DC] hover:bg-[#233247] disabled:opacity-35"><SkipForward className="h-3 w-3" /></button>
          <button type="button" onClick={addSelectedKey} disabled={!selectedId} title="Record current position, rotation, scale and camera FOV" className="flex items-center gap-1 rounded border border-[#4B536D] px-2 py-1 text-[9px] text-[#D6D9F3] hover:bg-[#282D45] disabled:opacity-40"><KeyRound className="h-3 w-3" />Key</button>
          <button type="button" aria-pressed={autoKey} onClick={() => { const next = !autoKey; setAutoKey(next); onAutoKeyChange(next); }} disabled={!selectedId} title="Automatically record a keyframe when a transform gizmo drag ends" className={autoKey ? 'rounded border border-[#4D8A6C] bg-[#15382F] px-2 py-1 text-[9px] font-semibold text-[#9AE6B4]' : 'rounded border border-[#34445A] px-2 py-1 text-[9px] text-[#9CAFC6] hover:bg-[#233247] disabled:opacity-40'}>Auto Key</button>
          <button type="button" onClick={deleteSelectedKey} disabled={!selectedKey} title="Delete selected keyframe" className="rounded border border-[#633640] px-1.5 py-1 text-[#FCA5A5] hover:bg-[#321F29] disabled:opacity-35"><Trash2 className="h-3 w-3" /></button>
          <select aria-label="Keyframe interpolation" value={selectedKey?.easing ?? 'bezier'} disabled={!selectedKey} onChange={(event) => setSelectedEasing(event.target.value as NonNullable<SceneTransformKey['easing']>)} className="max-w-[100px] rounded border border-[#34445A] bg-[#111821] px-1 py-1 text-[9px] text-[#C9D8EA] disabled:opacity-40">
            <option value="linear">Linear</option><option value="ease-in">Ease In</option><option value="ease-out">Ease Out</option><option value="ease-in-out">Ease In/Out</option><option value="bezier">Bezier</option>
          </select>
          <button type="button"
            onClick={() => {
              if (selectedKeyProperty !== 'scale') setGraphChannel(selectedKeyProperty);
              setGraphEditorOpen(true);
            }}
            disabled={!selectedId} title="Open value-versus-time animation curves for each transform axis"
            className="flex items-center gap-1 rounded border border-[#4776A9] bg-[#172A40] px-2 py-1 text-[#B7D8FA] hover:bg-[#233F5D] disabled:opacity-35">
            <Activity className="h-3 w-3" /><span className="text-[9px]">Graph</span>
          </button>
          <button type="button" onClick={() => selectedKeyTime !== null && onOpenCurveEditor(selectedKeyProperty, selectedKeyTime)}
            disabled={!selectedId || !selectedKey} title="Edit selected transform sub-track Bezier easing"
            className="rounded border border-[#34445A] px-1.5 py-1 text-[#B7C8E3] hover:bg-[#233247] disabled:opacity-35"><GitBranch className="h-3 w-3" /></button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="flex w-[172px] shrink-0 flex-col border-r border-[#263242] bg-[#101823]">
          <div className="flex h-[34px] shrink-0 items-center border-b border-[#2D3B4F] px-3 text-[9px] font-semibold uppercase tracking-[0.12em] text-[#7F94AE]">Scene / Channel</div>
          <div ref={labelsBodyRef} onScroll={handleLabelsScroll} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
            {rows.map(({ entry, tracks }) => (
              <div key={entry.id} className="border-b border-[#263242]">
                <button type="button" onClick={() => onSelectObject(entry.id)} className={'flex h-[24px] w-full items-center gap-2 px-2 text-left text-[10px] ' + (selectedId === entry.id ? 'bg-[#203750] text-[#E6F1FF]' : 'text-[#A8B6C8] hover:bg-[#1A2634]')}>
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#6E9CCB]" />
                  <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                  <span className="text-[8px] text-[#627891]">{TRANSFORM_CHANNELS.reduce((sum, channel) => sum + tracks[channel.value].length, 0) || ''}</span>
                </button>
                {TRANSFORM_CHANNELS.map((channel) => (
                  <div key={channel.value} className="flex h-[20px] items-center border-t border-[#202D3D] pl-6 text-[9px] text-[#8094AD]">{channel.label}</div>
                ))}
              </div>
            ))}
            {rows.length === 0 && <div className="px-3 py-4 text-[10px] leading-5 text-[#718197]">Add an object, light or camera to create animation tracks.</div>}
          </div>
        </div>

        <div ref={viewportRef} onScroll={handleScroll} onWheel={handleWheel} tabIndex={-1} className="min-w-0 flex-1 overflow-x-hidden overflow-y-auto bg-[#0B1119] outline-none">
          <div className="relative" style={{ width: totalWidth, minHeight: '100%' }}>
            <div onPointerDown={handleRulerPointerDown} className="sticky top-0 z-20 h-[34px] cursor-ew-resize border-b border-[#34445A] bg-[#131D29]">
              {Array.from({ length: tickCount + 1 }, (_, index) => (
                <div key={'tick-' + index} className="pointer-events-none absolute top-0 bottom-0 border-l border-[#46566B]" style={{ left: index * timelineZoom }}>
                  <span className="block pl-1 pt-1 font-mono text-[9px] text-[#9CB0C9]">{index}s</span>
                  {Array.from({ length: 3 }, (_, sub) => (
                    <span key={sub} className="absolute top-0 h-2 border-l border-[#2B394C]" style={{ left: timelineZoom / 4 * (sub + 1) }} />
                  ))}
                </div>
              ))}
              <div className="pointer-events-none absolute bottom-0 top-0 z-10 w-px bg-[#60A5FA]" style={{ left: currentTime * timelineZoom }}>
                <span className="absolute -left-[4px] top-0 h-2.5 w-2.5 rounded-b-sm bg-[#60A5FA]" />
              </div>
            </div>

            {rows.map(({ entry, object, tracks }) => (
              <div key={entry.id} className="border-b border-[#263242]">
                <div onClick={() => onSelectObject(entry.id)} className={'flex h-[24px] items-center border-b border-[#2A3B4F] px-2 text-[9px] font-semibold ' + (selectedId === entry.id ? 'bg-[#1A3046] text-[#BBD8F7]' : 'bg-[#111B27] text-[#8199B5]')}>
                  <span>{entry.name}</span>
                  <span className="ml-2 font-normal text-[#617A94]">Transform</span>
                </div>
                {TRANSFORM_CHANNELS.map((channel) => (
                  <div key={channel.value}
                    onDoubleClick={(event) => { if (object) handleLaneDoubleClick(event, object, entry.id, channel.value); }}
                    title={'Double-click empty ' + channel.label + ' lane to add an independent keyframe'}
                    className="relative h-[20px] border-t border-[#1F2B39] bg-[#101924] hover:bg-[#162435]">
                    {tracks[channel.value].map((key) => (
                      <button key={key.time} type="button"
                        onPointerDown={(event) => object && handleKeyPointerDown(event, object, entry.id, channel.value, key)}
                        onClick={(event) => {
                          event.stopPropagation();
                          onSelectObject(entry.id);
                          setSelectedKeyProperty(channel.value);
                          setSelectedKeyTime(key.time);
                          onSeek(key.time);
                          rootRef.current?.focus();
                        }}
                        onDoubleClick={(event) => event.stopPropagation()}
                        title={channel.label + ' · ' + key.time.toFixed(3) + 's · ' + (key.easing ?? 'linear')}
                        aria-label={entry.name + ' ' + channel.label + ' keyframe at ' + key.time.toFixed(3) + ' seconds'}
                        style={{ left: key.time * timelineZoom - 6, top: 4 }}
                        className={'absolute z-10 flex h-3 w-3 rotate-45 items-center justify-center border ' + (
                          selectedId === entry.id && selectedKeyProperty === channel.value
                            && selectedKeyTime !== null && Math.abs(selectedKeyTime - key.time) < 0.015
                            ? 'border-white bg-[#A78BFA] shadow-[0_0_0_3px_rgba(167,139,250,.2)]'
                            : 'border-[#E5B84B] bg-[#6B4C17] hover:bg-[#D69E27]'
                        )}>
                        <Diamond className="h-2 w-2 -rotate-45 fill-current text-[#FFF1C2]" />
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            ))}

            <div className="pointer-events-none absolute bottom-0 top-0 z-20 w-px bg-[#3B82F6]" style={{ left: currentTime * timelineZoom }}>
              <span className="absolute -left-[5px] top-0 h-3 w-3 rounded-b-sm bg-[#3B82F6]" />
            </div>
          </div>
        </div>
      </div>

      <div className="flex h-[15px] shrink-0 items-center gap-2 border-t border-[#29394C] bg-[#111A25] px-2">
        <span className="w-6 shrink-0 text-[8px] text-[#6F849C]">Zoom</span>
        <div ref={zoomRailRef} onPointerDown={handleZoomRailPointerDown} className="relative h-[9px] flex-1 cursor-pointer rounded-full bg-[#25364A] shadow-inner">
          <div onPointerDown={(event) => startZoomDrag(event, 'pan')} style={{ left: thumbLeftPct + '%', width: thumbWidthPct + '%' }} className="absolute top-0 h-full min-w-[18px] cursor-grab rounded-full border border-[#709AC7] bg-[#426B98] active:cursor-grabbing">
            <button type="button" aria-label="Zoom timeline from left edge" onPointerDown={(event) => startZoomDrag(event as unknown as React.PointerEvent<HTMLDivElement>, 'left')} className="absolute -left-0.5 -top-0.5 h-[13px] w-2 cursor-ew-resize rounded-sm border border-[#A7C8EA] bg-[#8DB8E5]" />
            <button type="button" aria-label="Zoom timeline from right edge" onPointerDown={(event) => startZoomDrag(event as unknown as React.PointerEvent<HTMLDivElement>, 'right')} className="absolute -right-0.5 -top-0.5 h-[13px] w-2 cursor-ew-resize rounded-sm border border-[#A7C8EA] bg-[#8DB8E5]" />
          </div>
        </div>
        <span className="w-12 shrink-0 text-right font-mono text-[8px] text-[#8EA5C0]">{Math.round(timelineZoom)} px/s</span>
      </div>
      <Shared3DTransformGraphEditor
        isOpen={graphEditorOpen}
        objectName={selectedRow?.entry.name ?? '3D Object'}
        channel={graphChannel}
        keys={graphKeys}
        onChannelChange={setGraphChannel}
        onMoveKeys={moveGraphKeys}
        onDeleteKeys={deleteGraphKeys}
        onUpdateCurves={updateGraphCurves}
        onSetTangentMode={setGraphTangentMode}
        onSeek={onSeek}
        onClose={() => setGraphEditorOpen(false)}
      />
    </div>
  );
};
