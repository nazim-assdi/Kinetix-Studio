import React, { useMemo, useRef, useState } from 'react';
import { Activity, Trash2, X } from 'lucide-react';
import { applyEasing } from '../engine/keyframes';
import type { SharedScenePropertyKey, SharedSceneTransformChannel } from '../engine/shared3dScene';

export type AxisGraphChannel = Exclude<SharedSceneTransformChannel, 'scale'>;
type AxisGraphKey = SharedScenePropertyKey<number>;
type KeyMove = { fromTime: number; toTime: number; value: number };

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

export const Shared3DTransformGraphEditor: React.FC<Props> = ({
  isOpen, objectName, channel, keys, onChannelChange, onMoveKeys, onDeleteKeys, onSeek, onClose,
}) => {
  const [selectedTimes, setSelectedTimes] = useState<number[]>([]);
  const [dragDelta, setDragDelta] = useState({ time: 0, value: 0 });
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    keys: AxisGraphKey[];
  } | null>(null);

  const scalarKeys = useMemo(
    () => keys.filter((key) => typeof key.value === 'number').slice().sort((a, b) => a.time - b.time),
    [keys],
  );
  const values = scalarKeys.map((key) => key.value);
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
  const selected = (time: number) => selectedTimes.some((entry) => Math.abs(entry - time) <= 0.015);
  const displayedKeys = scalarKeys.map((key) => {
    const moving = dragRef.current?.keys.some((entry) => Math.abs(entry.time - key.time) <= 0.015) ?? false;
    return moving
      ? { ...key, time: Math.max(0, key.time + dragDelta.time), value: key.value + dragDelta.value }
      : key;
  }).sort((a, b) => a.time - b.time);

  const curvePath = (() => {
    if (displayedKeys.length < 2) return '';
    const commands: string[] = [];
    displayedKeys.slice(0, -1).forEach((start, index) => {
      const end = displayedKeys[index + 1];
      for (let step = index === 0 ? 0 : 1; step <= 20; step += 1) {
        const t = step / 20;
        const eased = applyEasing(t, start.easing ?? 'bezier', start.bezier);
        const time = start.time + (end.time - start.time) * t;
        const value = start.value + (end.value - start.value) * eased;
        commands.push((commands.length ? 'L ' : 'M ') + timeToX(time).toFixed(2) + ' ' + valueToY(value).toFixed(2));
      }
    });
    return commands.join(' ');
  })();

  const svgPoint = (clientX: number, clientY: number) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: (clientX - rect.left) / rect.width * SVG_WIDTH,
      y: (clientY - rect.top) / rect.height * SVG_HEIGHT,
    };
  };

  const handlePointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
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
          value: key.value + valueDelta,
        }));
        const moved = onMoveKeys(moves);
        if (moved) setSelectedTimes(moves.map((move) => move.toTime));
      } else if (drag.keys.length === 1) {
        onSeek(drag.keys[0].time);
      }
    }
    try {
      if (svgRef.current?.hasPointerCapture(event.pointerId)) svgRef.current.releasePointerCapture(event.pointerId);
    } catch {
      // The browser may already have released pointer capture.
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if ((event.key === 'Delete' || event.key === 'Backspace') && selectedTimes.length > 0) {
      event.preventDefault();
      event.stopPropagation();
      onDeleteKeys(selectedTimes);
      setSelectedTimes([]);
    } else if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
    }
  };

  if (!isOpen) return null;

  const unit = channel.startsWith('rotation') ? '°' : 'u';
  const channelLabel = CHANNELS.find((entry) => entry.value === channel)?.label ?? channel;
  const gridValue = (value: number) => value.toFixed(Math.abs(value) >= 100 ? 0 : 2);

  return (
    <div className="fixed inset-0 z-[190] flex items-center justify-center bg-black/70 p-4"
      role="dialog" aria-modal="true" aria-label="3D transform animation Graph Editor"
      onKeyDown={handleKeyDown}>
      <div className="w-[min(1040px,96vw)] overflow-hidden rounded-xl border border-[#34465B] bg-[#0E1722] shadow-2xl">
        <header className="flex items-center justify-between gap-3 border-b border-[#2B3B4E] px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <Activity className="h-4 w-4 shrink-0 text-[#8FC4FF]" />
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-[#E5EDF8]">3D Transform Graph Editor</div>
              <div className="truncate text-[9px] text-[#8295AC]">{objectName} · {channelLabel} · {scalarKeys.length} keys</div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <select aria-label="Graph axis channel" value={channel}
              onChange={(event) => { setSelectedTimes([]); onChannelChange(event.target.value as AxisGraphChannel); }}
              className="rounded border border-[#3B506A] bg-[#182638] px-2 py-1.5 text-[10px] text-[#D4E5F8] outline-none">
              {CHANNELS.map((entry) => <option key={entry.value} value={entry.value}>{entry.label}</option>)}
            </select>
            <button type="button" onClick={() => { if (selectedTimes.length) { onDeleteKeys(selectedTimes); setSelectedTimes([]); } }}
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
            <span>Shift/Ctrl-click to select multiple · Drag selected keys together · Delete to remove</span>
          </div>
          <div className="overflow-hidden rounded-lg border border-[#2A3B50] bg-[#09121C] p-2">
            <svg ref={svgRef} viewBox="0 0 860 370" tabIndex={0} className="h-auto w-full touch-none select-none outline-none"
              role="img" aria-label={channelLabel + ' value over time curve'}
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
              <path d={curvePath} fill="none" stroke="#8FC4FF" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
              {displayedKeys.map((key) => {
                const active = selected(key.time - dragDelta.time);
                const radius = active ? 7 : 5.5;
                return <g key={key.time}>
                  {active && <circle cx={timeToX(key.time)} cy={valueToY(key.value)} r="12" fill="#8FC4FF" opacity="0.14" />}
                  <circle cx={timeToX(key.time)} cy={valueToY(key.value)} r={radius}
                    fill={active ? '#C4E1FF' : '#4C88C1'} stroke={active ? '#FFFFFF' : '#A9D2F7'} strokeWidth="1.5"
                    className="cursor-move"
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
                  <text x={timeToX(key.time)} y={valueToY(key.value) - 12} textAnchor="middle" fill={active ? '#E7F3FF' : '#90A6BE'} fontSize="9">
                    {gridValue(key.value)}{unit}
                  </text>
                </g>;
              })}
              <line x1={PLOT_LEFT} y1={PLOT_BOTTOM} x2={PLOT_RIGHT} y2={PLOT_BOTTOM} stroke="#62758B" strokeWidth="1.2" />
              <line x1={PLOT_LEFT} y1={PLOT_TOP} x2={PLOT_LEFT} y2={PLOT_BOTTOM} stroke="#62758B" strokeWidth="1.2" />
              {scalarKeys.length === 0 && <text x="443" y="184" textAnchor="middle" fill="#748AA3" fontSize="12">No keys on this axis yet. Add keys in the 3D timeline.</text>}
            </svg>
          </div>
          <div className="mt-2 flex items-center justify-between text-[9px] text-[#71869F]">
            <span>{selectedTimes.length} selected · {scalarKeys.length} total on {channelLabel}</span>
            <span>Group dragging preserves key spacing and per-key easing.</span>
          </div>
        </div>
      </div>
    </div>
  );
};
