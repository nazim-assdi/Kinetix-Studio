import React, { useMemo, useRef, useState } from 'react';
import { Activity, Trash2, X } from 'lucide-react';
import type {
  SharedScenePropertyKey,
  SharedSceneTangentMode,
  SharedSceneTransformChannel,
} from '../engine/shared3dScene';

export type AxisGraphChannel = Exclude<SharedSceneTransformChannel, 'scale'>;
type AxisGraphKey = SharedScenePropertyKey<number>;
type KeyMove = { fromTime: number; toTime: number; value: number };
type BezierPoints = [number, number, number, number];
type CurveUpdate = { segmentStartTime: number; bezier: BezierPoints };

const DEFAULT_BEZIER: BezierPoints = [0.42, 0, 0.58, 1];
const TANGENT_MODES: Array<{ value: SharedSceneTangentMode; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'continuous', label: 'Continuous' },
  { value: 'broken', label: 'Broken' },
];
const CHANNELS: Array<{ value: AxisGraphChannel; label: string }> = [
  { value: 'positionX', label: 'Position X' },
  { value: 'positionY', label: 'Position Y' },
  { value: 'positionZ', label: 'Position Z' },
  { value: 'rotationX', label: 'Rotation X' },
  { value: 'rotationY', label: 'Rotation Y' },
  { value: 'rotationZ', label: 'Rotation Z' },
];

interface Props {
  isOpen: boolean;
  objectName: string;
  channel: AxisGraphChannel;
  keys: AxisGraphKey[];
  onChannelChange: (channel: AxisGraphChannel) => void;
  onMoveKeys: (moves: KeyMove[]) => boolean;
  onDeleteKeys: (times: number[]) => void;
  onUpdateCurves: (updates: CurveUpdate[], modeChange?: { keyTime: number; mode: SharedSceneTangentMode }) => boolean;
  onSetTangentMode: (keyTime: number, mode: SharedSceneTangentMode) => boolean;
  onSeek: (time: number) => void;
  onClose: () => void;
}

const SVG_WIDTH = 860;
const SVG_HEIGHT = 370;
const PLOT_LEFT = 58;
const PLOT_RIGHT = 828;
const PLOT_TOP = 34;
const PLOT_BOTTOM = 322;
const PLOT_WIDTH = PLOT_RIGHT - PLOT_LEFT;
const PLOT_HEIGHT = PLOT_BOTTOM - PLOT_TOP;

function draftKey(time: number): string {
  return time.toFixed(6);
}

function normalizedBezier(key: AxisGraphKey): BezierPoints {
  if (key.easing === 'linear') return [0, 0, 1, 1];
  if (key.easing === 'ease-in') return [0.42, 0, 1, 1];
  if (key.easing === 'ease-out') return [0, 0, 0.58, 1];
  if (key.easing === 'ease-in-out') return [0.42, 0, 0.58, 1];
  const value = key.bezier;
  return value && value.every(Number.isFinite)
    ? [value[0], value[1], value[2], value[3]]
    : [...DEFAULT_BEZIER];
}

function clampTangent(value: number): number {
  return Math.max(-2, Math.min(2, value));
}

export const Shared3DTransformGraphEditor: React.FC<Props> = ({
  isOpen, objectName, channel, keys, onChannelChange, onMoveKeys, onDeleteKeys,
  onUpdateCurves, onSetTangentMode, onSeek, onClose,
}) => {
  const [selectedTimes, setSelectedTimes] = useState<number[]>([]);
  const [selectedSegmentTime, setSelectedSegmentTime] = useState<number | null>(null);
  const [dragDelta, setDragDelta] = useState({ time: 0, value: 0 });
  const [draftCurves, setDraftCurves] = useState<Record<string, BezierPoints>>({});
  const draftCurvesRef = useRef<Record<string, BezierPoints>>({});
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    keys: AxisGraphKey[];
  } | null>(null);
  const handleDragRef = useRef<{
    pointerId: number;
    segmentStartTime: number;
    handle: 'p1' | 'p2';
    nodeTime: number;
    nodeMode: SharedSceneTangentMode;
    startValue: number;
    endValue: number;
    duration: number;
    base: BezierPoints;
  } | null>(null);

  const scalarKeys = useMemo(
    () => keys.filter((key) => typeof key.value === 'number').slice().sort((a, b) => a.time - b.time),
    [keys],
  );
  const values = scalarKeys.map((key) => key.value as number);
  let valueMin = values.length ? Math.min(...values) : -1;
  let valueMax = values.length ? Math.max(...values) : 1;
  if (Math.abs(valueMax - valueMin) < 1e-6) {
    const pad = Math.max(1, Math.abs(valueMax) * 0.12);
    valueMin -= pad;
    valueMax += pad;
  } else {
    const pad = (valueMax - valueMin) * 0.12;
    valueMin -= pad;
    valueMax += pad;
  }
  const valueSpan = Math.max(1e-6, valueMax - valueMin);
  const latestTime = scalarKeys.length ? scalarKeys[scalarKeys.length - 1].time : 1;
  const timeMax = Math.max(2, latestTime + Math.max(0.5, latestTime * 0.12));
  const timeToX = (time: number) => PLOT_LEFT + (time / timeMax) * PLOT_WIDTH;
  const valueToY = (value: number) => PLOT_BOTTOM - ((value - valueMin) / valueSpan) * PLOT_HEIGHT;
  const xToTime = (x: number) => ((x - PLOT_LEFT) / PLOT_WIDTH) * timeMax;
  const yToValue = (y: number) => valueMin + ((PLOT_BOTTOM - y) / PLOT_HEIGHT) * valueSpan;
  const selected = (time: number) => selectedTimes.some((entry) => Math.abs(entry - time) <= 0.015);
  const displayedKeys = scalarKeys.map((key) => {
    const moving = dragRef.current?.keys.some((entry) => Math.abs(entry.time - key.time) <= 0.015) ?? false;
    return moving
      ? { ...key, time: Math.max(0, key.time + dragDelta.time), value: (key.value as number) + dragDelta.value }
      : key;
  }).sort((a, b) => a.time - b.time);

  const curveFor = (key: AxisGraphKey): BezierPoints =>
    draftCurves[draftKey(key.time)] ?? normalizedBezier(key);
  const validSegmentTimes = scalarKeys.slice(0, -1).map((key) => key.time);
  const activeSegmentTime = selectedSegmentTime !== null
    && validSegmentTimes.some((time) => Math.abs(time - selectedSegmentTime) <= 0.015)
    ? selectedSegmentTime
    : validSegmentTimes[0] ?? null;
  const activeIndex = activeSegmentTime === null
    ? -1
    : scalarKeys.findIndex((key) => Math.abs(key.time - activeSegmentTime) <= 0.015);
  const activeStart = activeIndex >= 0 ? scalarKeys[activeIndex] : null;
  const activeEnd = activeIndex >= 0 ? scalarKeys[activeIndex + 1] : null;
  const activeBezier = activeStart ? curveFor(activeStart) : [...DEFAULT_BEZIER] as BezierPoints;
  const selectedNodeTime = selectedTimes.length > 0
    ? selectedTimes[0]
    : activeStart?.time ?? null;
  const selectedNode = selectedNodeTime === null
    ? null
    : scalarKeys.find((key) => Math.abs(key.time - selectedNodeTime) <= 0.015) ?? null;
  const selectedTangentMode = selectedNode?.tangentMode ?? 'broken';

  const effectiveDeltaFor = (start: AxisGraphKey, end: AxisGraphKey) => {
    const delta = (end.value as number) - (start.value as number);
    return Math.abs(delta) > 1e-6 ? delta : Math.max(valueSpan * 0.3, 0.001);
  };

  const curveSegments = displayedKeys.slice(0, -1).map((start, index) => {
    const end = displayedKeys[index + 1];
    const bezier = curveFor(start);
    const delta = effectiveDeltaFor(start, end);
    const duration = end.time - start.time;
    const p1 = { x: timeToX(start.time + duration * bezier[0]), y: valueToY((start.value as number) + delta * bezier[1]) };
    const p2 = { x: timeToX(start.time + duration * bezier[2]), y: valueToY((start.value as number) + delta * bezier[3]) };
    return {
      start,
      end,
      p1,
      p2,
      active: Math.abs(start.time - (activeStart?.time ?? -1000)) <= 0.015,
      path: `M ${timeToX(start.time)} ${valueToY(start.value as number)} C ${p1.x} ${p1.y}, ${p2.x} ${p2.y}, ${timeToX(end.time)} ${valueToY(end.value as number)}`,
    };
  });

  const svgPoint = (clientX: number, clientY: number) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: (clientX - rect.left) / rect.width * SVG_WIDTH,
      y: (clientY - rect.top) / rect.height * SVG_HEIGHT,
    };
  };

  const handlePointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const handleDrag = handleDragRef.current;
    if (handleDrag && event.pointerId === handleDrag.pointerId) {
      const point = svgPoint(event.clientX, event.clientY);
      if (!point) return;
      const relativeTime = Math.max(0, Math.min(1,
        (xToTime(point.x) - handleDrag.segmentStartTime) / handleDrag.duration
      ));
      const valueDelta = Math.abs(handleDrag.endValue - handleDrag.startValue) > 1e-6
        ? handleDrag.endValue - handleDrag.startValue
        : Math.max(valueSpan * 0.3, 0.001);
      const relativeValue = (yToValue(point.y) - handleDrag.startValue) / valueDelta;
      const next = [...handleDrag.base] as BezierPoints;
      if (handleDrag.handle === 'p1') {
        next[0] = Math.min(relativeTime, handleDrag.base[2]);
        next[1] = clampTangent(relativeValue);
      } else {
        next[2] = Math.max(relativeTime, handleDrag.base[0]);
        next[3] = clampTangent(relativeValue);
      }

      const nextDrafts: Record<string, BezierPoints> = {
        ...draftCurvesRef.current,
        [draftKey(handleDrag.segmentStartTime)]: next,
      };

      if (handleDrag.nodeMode !== 'broken') {
        const nodeIndex = scalarKeys.findIndex((key) =>
          Math.abs(key.time - handleDrag.nodeTime) <= 0.015
        );
        if (handleDrag.handle === 'p1' && nodeIndex > 0) {
          const previous = scalarKeys[nodeIndex - 1];
          const node = scalarKeys[nodeIndex];
          const previousBezier = [
            ...(draftCurvesRef.current[draftKey(previous.time)] ?? normalizedBezier(previous)),
          ] as BezierPoints;
          const segmentDelta = handleDrag.endValue - handleDrag.startValue;
          const slope = Math.abs(handleDrag.duration * next[0]) > 1e-8
            ? (segmentDelta * next[1]) / (handleDrag.duration * next[0])
            : segmentDelta / handleDrag.duration;
          const previousDuration = node.time - previous.time;
          const previousDelta = (node.value as number) - (previous.value as number);
          if (Math.abs(previousDelta) > 1e-8) {
            previousBezier[3] = clampTangent(
              1 - (slope * previousDuration * (1 - previousBezier[2])) / previousDelta
            );
          } else {
            previousBezier[3] = 1;
          }
          nextDrafts[draftKey(previous.time)] = previousBezier;
        } else if (handleDrag.handle === 'p2' && nodeIndex >= 0 && nodeIndex < scalarKeys.length - 1) {
          const node = scalarKeys[nodeIndex];
          const nextKey = scalarKeys[nodeIndex + 1];
          const nextBezier = [
            ...(draftCurvesRef.current[draftKey(node.time)] ?? normalizedBezier(node)),
          ] as BezierPoints;
          const segmentDelta = handleDrag.endValue - handleDrag.startValue;
          const slope = Math.abs(handleDrag.duration * (1 - next[2])) > 1e-8
            ? (segmentDelta * (1 - next[3])) / (handleDrag.duration * (1 - next[2]))
            : segmentDelta / handleDrag.duration;
          const nextDuration = nextKey.time - node.time;
          const nextDelta = (nextKey.value as number) - (node.value as number);
          if (Math.abs(nextDelta) > 1e-8) {
            nextBezier[1] = clampTangent(
              (slope * nextDuration * nextBezier[0]) / nextDelta
            );
          } else {
            nextBezier[1] = 0;
          }
          nextDrafts[draftKey(node.time)] = nextBezier;
        }
      }

      draftCurvesRef.current = nextDrafts;
      setDraftCurves(nextDrafts);
      return;
    }

    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.pointerId) return;
    const point = svgPoint(event.clientX, event.clientY);
    if (!point) return;
    const rawTime = ((point.x - drag.startX) / PLOT_WIDTH) * timeMax;
    const rawValue = -((point.y - drag.startY) / PLOT_HEIGHT) * valueSpan;
    setDragDelta({
      time: Math.round(rawTime * 30) / 30,
      value: rawValue,
    });
  };

  const finishPointer = (event: React.PointerEvent<SVGSVGElement>, commit: boolean) => {
    const handleDrag = handleDragRef.current;
    if (handleDrag && event.pointerId === handleDrag.pointerId) {
      handleDragRef.current = null;
      const finalDrafts = draftCurvesRef.current;
      if (commit) {
        const updates: CurveUpdate[] = Object.entries(finalDrafts).map(([time, bezier]) => ({
          segmentStartTime: Number(time),
          bezier,
        }));
        const modeChange = handleDrag.nodeMode === 'auto'
          ? { keyTime: handleDrag.nodeTime, mode: 'continuous' as const }
          : undefined;
        onUpdateCurves(updates, modeChange);
      }
      draftCurvesRef.current = {};
      setDraftCurves({});
      try {
        if (svgRef.current?.hasPointerCapture(event.pointerId)) svgRef.current.releasePointerCapture(event.pointerId);
      } catch { /* pointer capture may be released by the browser */ }
      return;
    }

    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.pointerId) return;
    dragRef.current = null;
    setDragDelta({ time: 0, value: 0 });
    if (commit) {
      const timeDelta = dragDelta.time;
      const valueDelta = dragDelta.value;
      if (Math.abs(timeDelta) > 0.0001 || Math.abs(valueDelta) > 0.0001) {
        const moves = drag.keys.map((key) => ({
          fromTime: key.time,
          toTime: Math.max(0, Math.round((key.time + timeDelta) * 30) / 30),
          value: (key.value as number) + valueDelta,
        }));
        const moved = onMoveKeys(moves);
        if (moved) {
          setSelectedTimes(moves.map((move) => move.toTime));
          if (moves.length === 1) setSelectedSegmentTime(moves[0].toTime);
        }
      } else if (drag.keys.length === 1) {
        onSeek(drag.keys[0].time);
      }
    }
    try {
      if (svgRef.current?.hasPointerCapture(event.pointerId)) svgRef.current.releasePointerCapture(event.pointerId);
    } catch { /* pointer capture may be released by the browser */ }
  };

  const beginHandleDrag = (
    event: React.PointerEvent<SVGCircleElement>,
    segment: { start: AxisGraphKey; end: AxisGraphKey },
    handle: 'p1' | 'p2',
  ) => {
    event.preventDefault();
    event.stopPropagation();
    const start = segment.start;
    const end = segment.end;
    const node = handle === 'p1' ? start : end;
    const point = svgPoint(event.clientX, event.clientY);
    if (!point) return;
    handleDragRef.current = {
      pointerId: event.pointerId,
      segmentStartTime: start.time,
      handle,
      nodeTime: node.time,
      nodeMode: node.tangentMode ?? 'broken',
      startValue: start.value as number,
      endValue: end.value as number,
      duration: Math.max(1 / 30, end.time - start.time),
      base: curveFor(start),
    };
    setSelectedSegmentTime(start.time);
    setSelectedTimes([node.time]);
    svgRef.current?.focus();
    try { svgRef.current?.setPointerCapture(event.pointerId); } catch { /* ignore */ }
  };

  const handleModeChange = (mode: SharedSceneTangentMode) => {
    if (!selectedNode) return;
    if (onSetTangentMode(selectedNode.time, mode)) {
      draftCurvesRef.current = {};
      setDraftCurves({});
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if ((event.key === 'Delete' || event.key === 'Backspace') && selectedTimes.length > 0) {
      event.preventDefault();
      event.stopPropagation();
      onDeleteKeys(selectedTimes);
      setSelectedTimes([]);
      setSelectedSegmentTime(null);
    } else if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
    }
  };

  if (!isOpen) return null;

  const unit = channel.startsWith('rotation') ? '°' : 'u';
  const channelLabel = CHANNELS.find((entry) => entry.value === channel)?.label ?? channel;
  const gridValue = (value: number) => value.toFixed(Math.abs(value) >= 100 ? 0 : 2);
  const activeHandlePositions = activeStart && activeEnd
    ? (() => {
        const duration = activeEnd.time - activeStart.time;
        const delta = effectiveDeltaFor(activeStart, activeEnd);
        return {
          p1: {
            x: timeToX(activeStart.time + duration * activeBezier[0]),
            y: valueToY((activeStart.value as number) + delta * activeBezier[1]),
          },
          p2: {
            x: timeToX(activeStart.time + duration * activeBezier[2]),
            y: valueToY((activeStart.value as number) + delta * activeBezier[3]),
          },
        };
      })()
    : null;

  return (
    <div className="fixed inset-0 z-[190] flex items-center justify-center bg-black/70 p-4"
      role="dialog" aria-modal="true" aria-label="3D transform animation Graph Editor"
      onKeyDown={handleKeyDown}>
      <div className="w-[min(1040px,96vw)] overflow-hidden rounded-xl border border-[#34465B] bg-[#0E1722] shadow-2xl">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2B3B4E] px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <Activity className="h-4 w-4 shrink-0 text-[#8FC4FF]" />
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-[#E5EDF8]">3D Transform Graph Editor</div>
              <div className="truncate text-[9px] text-[#8295AC]">{objectName} · {channelLabel} · {scalarKeys.length} keys</div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <select aria-label="Graph axis channel" value={channel}
              onChange={(event) => {
                setSelectedTimes([]);
                setSelectedSegmentTime(null);
                draftCurvesRef.current = {};
                setDraftCurves({});
                onChannelChange(event.target.value as AxisGraphChannel);
              }}
              className="rounded border border-[#3B506A] bg-[#182638] px-2 py-1.5 text-[10px] text-[#D4E5F8] outline-none">
              {CHANNELS.map((entry) => <option key={entry.value} value={entry.value}>{entry.label}</option>)}
            </select>
            <select aria-label="Selected keyframe tangent mode" value={selectedTangentMode}
              disabled={!selectedNode}
              onChange={(event) => handleModeChange(event.target.value as SharedSceneTangentMode)}
              className="rounded border border-[#3B506A] bg-[#182638] px-2 py-1.5 text-[10px] text-[#D4E5F8] outline-none disabled:opacity-40">
              {TANGENT_MODES.map((entry) => <option key={entry.value} value={entry.value}>{entry.label}</option>)}
            </select>
            <button type="button" onClick={() => {
              if (selectedTimes.length) {
                onDeleteKeys(selectedTimes);
                setSelectedTimes([]);
              }
            }}
              disabled={selectedTimes.length === 0}
              className="flex items-center gap-1 rounded border border-[#633640] px-2 py-1.5 text-[10px] text-[#FCA5A5] hover:bg-[#321F29] disabled:opacity-35"
              title="Delete selected keyframes">
              <Trash2 className="h-3 w-3" />Delete {selectedTimes.length || ''}
            </button>
            <button type="button" onClick={onClose} aria-label="Close Graph Editor"
              className="rounded p-1.5 text-[#A5B5C9] hover:bg-[#26364A]"><X className="h-4 w-4" /></button>
          </div>
        </header>

        <div className="p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[9px] text-[#8EA3BB]">
            <span>Time → · Value ↑ · Rotation in degrees · Position in scene units</span>
            <span>Auto smooths from neighbors · Continuous links handle directions · Broken edits each handle independently.</span>
          </div>
          <div className="overflow-hidden rounded-lg border border-[#2A3B50] bg-[#09121C] p-2">
            <svg ref={svgRef} viewBox="0 0 860 370" tabIndex={0} className="h-auto w-full touch-none select-none outline-none"
              role="img" aria-label={channelLabel + ' value over time curve with editable Bezier tangents'}
              onPointerMove={handlePointerMove}
              onPointerUp={(event) => finishPointer(event, true)}
              onPointerCancel={(event) => finishPointer(event, false)}>
              {Array.from({ length: 7 }, (_, index) => {
                const time = timeMax * index / 6;
                return <g key={'x-' + index}>
                  <line x1={timeToX(time)} y1={PLOT_TOP} x2={timeToX(time)} y2={PLOT_BOTTOM} stroke="#26374B" strokeWidth="1" />
                  <text x={timeToX(time)} y="344" textAnchor="middle" fill="#71869F" fontSize="10">{time.toFixed(1)}s</text>
                </g>;
              })}
              {Array.from({ length: 6 }, (_, index) => {
                const value = valueMin + valueSpan * index / 5;
                return <g key={'y-' + index}>
                  <line x1={PLOT_LEFT} y1={valueToY(value)} x2={PLOT_RIGHT} y2={valueToY(value)} stroke="#26374B" strokeWidth="1" />
                  <text x={PLOT_LEFT - 8} y={valueToY(value) + 3} textAnchor="end" fill="#71869F" fontSize="10">{gridValue(value)}</text>
                </g>;
              })}
              {curveSegments.map((segment) => (
                <path key={segment.start.time} d={segment.path} fill="none"
                  stroke={segment.active ? '#A8D8FF' : '#5D89B4'}
                  strokeWidth={segment.active ? 3.5 : 2}
                  strokeLinecap="round" strokeLinejoin="round"
                  className="cursor-pointer"
                  onClick={() => {
                    setSelectedSegmentTime(segment.start.time);
                    setSelectedTimes([segment.start.time]);
                  }}
                  data-testid={'axis-curve-segment-' + segment.start.time}
                />
              ))}
              {displayedKeys.map((key, index) => {
                const active = selected(key.time - dragDelta.time);
                const isLast = index === displayedKeys.length - 1;
                const radius = active ? 7 : 5.5;
                return <g key={key.time}>
                  {active && <circle cx={timeToX(key.time)} cy={valueToY(key.value as number)} r="12" fill="#8FC4FF" opacity="0.14" />}
                  <circle cx={timeToX(key.time)} cy={valueToY(key.value as number)} r={radius}
                    fill={active ? '#C4E1FF' : '#4C88C1'} stroke={active ? '#FFFFFF' : '#A9D2F7'} strokeWidth="1.5"
                    className="cursor-move"
                    data-testid={'axis-graph-key-' + key.time}
                    onPointerDown={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      const point = svgPoint(event.clientX, event.clientY);
                      if (!point) return;
                      const wasSelected = selected(key.time);
                      let nextSelection = selectedTimes.slice();
                      if (event.shiftKey || event.ctrlKey || event.metaKey) {
                        nextSelection = wasSelected
                          ? nextSelection.filter((time) => Math.abs(time - key.time) > 0.015)
                          : [...nextSelection, key.time];
                      } else if (!wasSelected) {
                        nextSelection = [key.time];
                      }
                      if (nextSelection.length === 0) nextSelection = [key.time];
                      setSelectedTimes(nextSelection);
                      if (!isLast) setSelectedSegmentTime(key.time);
                      else if (index > 0) setSelectedSegmentTime(displayedKeys[index - 1].time);
                      const movingKeys = scalarKeys.filter((entry) =>
                        nextSelection.some((time) => Math.abs(time - entry.time) <= 0.015)
                      );
                      dragRef.current = {
                        pointerId: event.pointerId,
                        startX: point.x,
                        startY: point.y,
                        keys: movingKeys,
                      };
                      setDragDelta({ time: 0, value: 0 });
                      onSeek(key.time);
                      svgRef.current?.focus();
                      try { svgRef.current?.setPointerCapture(event.pointerId); } catch { /* ignore */ }
                    }} />
                  <text x={timeToX(key.time)} y={valueToY(key.value as number) - 12} textAnchor="middle"
                    fill={active ? '#E7F3FF' : '#90A6BE'} fontSize="9">
                    {gridValue(key.value as number)}{unit}
                  </text>
                </g>;
              })}
              {activeStart && activeEnd && activeHandlePositions && (
                <g data-testid="axis-bezier-handles">
                  <line x1={timeToX(activeStart.time)} y1={valueToY(activeStart.value as number)}
                    x2={activeHandlePositions.p1.x} y2={activeHandlePositions.p1.y}
                    stroke="#D69E53" strokeWidth="1.5" strokeDasharray="4 3" />
                  <line x1={timeToX(activeEnd.time)} y1={valueToY(activeEnd.value as number)}
                    x2={activeHandlePositions.p2.x} y2={activeHandlePositions.p2.y}
                    stroke="#B38BEA" strokeWidth="1.5" strokeDasharray="4 3" />
                  <circle cx={activeHandlePositions.p1.x} cy={activeHandlePositions.p1.y} r="9"
                    fill="#D69E53" stroke="#FFF0D2" strokeWidth="1.5" className="cursor-grab active:cursor-grabbing"
                    data-testid="axis-bezier-handle-p1"
                    onPointerDown={(event) => beginHandleDrag(event, { start: activeStart, end: activeEnd }, 'p1')} />
                  <circle cx={activeHandlePositions.p2.x} cy={activeHandlePositions.p2.y} r="9"
                    fill="#9A72D0" stroke="#EBDFFF" strokeWidth="1.5" className="cursor-grab active:cursor-grabbing"
                    data-testid="axis-bezier-handle-p2"
                    onPointerDown={(event) => beginHandleDrag(event, { start: activeStart, end: activeEnd }, 'p2')} />
                </g>
              )}
              <line x1={PLOT_LEFT} y1={PLOT_BOTTOM} x2={PLOT_RIGHT} y2={PLOT_BOTTOM} stroke="#62758B" strokeWidth="1.2" />
              <line x1={PLOT_LEFT} y1={PLOT_TOP} x2={PLOT_LEFT} y2={PLOT_BOTTOM} stroke="#62758B" strokeWidth="1.2" />
              {scalarKeys.length === 0 && <text x="443" y="184" textAnchor="middle" fill="#748AA3" fontSize="12">No keys on this axis yet. Add keys in the 3D timeline.</text>}
            </svg>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[9px] text-[#71869F]">
            <span>{selectedTimes.length} selected · {scalarKeys.length} total on {channelLabel}</span>
            {selectedNode
              ? <span>{selectedTangentMode[0].toUpperCase() + selectedTangentMode.slice(1)} tangent at {selectedNode.time.toFixed(2)}s</span>
              : <span>Select a keyframe node to change its tangent mode.</span>}
          </div>
        </div>
      </div>
    </div>
  );
};
