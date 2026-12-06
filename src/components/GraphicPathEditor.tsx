import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { PathPoint } from '../types/editor';
import { parseSvgPathData } from '../engine/layerImporter';

interface GraphicPathEditorProps {
  svgMarkup: string;
  onChange: (svgMarkup: string) => void;
}

type DragTarget = { index: number; mode: 'anchor' | 'in' | 'out'; pointerId: number } | null;

function readFirstPath(markup: string) {
  try {
    const documentNode = new DOMParser().parseFromString(markup, 'image/svg+xml');
    const path = documentNode.querySelector('path');
    const d = path?.getAttribute('d') ?? '';
    return {
      points: d ? parseSvgPathData(d) : [],
      closed: /z/i.test(d),
      fill: path?.getAttribute('fill') ?? path?.getAttribute('style')?.match(/(?:^|;)\s*fill\s*:\s*([^;]+)/i)?.[1] ?? '#5B8DEF',
      stroke: path?.getAttribute('stroke') ?? path?.getAttribute('style')?.match(/(?:^|;)\s*stroke\s*:\s*([^;]+)/i)?.[1] ?? 'none',
      strokeWidth: path?.getAttribute('stroke-width') ?? '2',
      fillRule: path?.getAttribute('fill-rule') ?? 'nonzero',
    };
  } catch {
    return { points: [], closed: false, fill: '#5B8DEF', stroke: 'none', strokeWidth: '2', fillRule: 'nonzero' };
  }
}

function buildPath(points: PathPoint[], closed: boolean): string {
  if (!points.length) return '';
  const n = (value: number | undefined, fallback: number) => Number((value ?? fallback).toFixed(2));
  let d = `M ${n(points[0].x, 0)} ${n(points[0].y, 0)}`;
  for (let i = 1; i < points.length; i++) {
    const previous = points[i - 1];
    const current = points[i];
    const hasCurve = previous.handleOutX !== undefined || previous.handleOutY !== undefined ||
      current.handleInX !== undefined || current.handleInY !== undefined;
    if (hasCurve) {
      d += ` C ${n(previous.handleOutX, previous.x)} ${n(previous.handleOutY, previous.y)} ${n(current.handleInX, current.x)} ${n(current.handleInY, current.y)} ${n(current.x, 0)} ${n(current.y, 0)}`;
    } else {
      d += ` L ${n(current.x, 0)} ${n(current.y, 0)}`;
    }
  }
  return d + (closed ? ' Z' : '');
}

function replaceFirstPath(markup: string, d: string): string {
  const documentNode = new DOMParser().parseFromString(markup, 'image/svg+xml');
  const path = documentNode.querySelector('path');
  if (!path) throw new Error('This SVG has no editable path element.');
  path.setAttribute('d', d);
  return new XMLSerializer().serializeToString(documentNode.documentElement);
}

export const GraphicPathEditor: React.FC<GraphicPathEditorProps> = ({ svgMarkup, onChange }) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<DragTarget>(null);
  const pointsRef = useRef<PathPoint[]>([]);
  const sourceRef = useRef(svgMarkup);
  const [points, setPoints] = useState<PathPoint[]>([]);
  const [closed, setClosed] = useState(false);
  const [selected, setSelected] = useState(0);
  const [addMode, setAddMode] = useState(false);
  const [symmetric, setSymmetric] = useState(true);
  const [error, setError] = useState('');

  const sourcePath = useMemo(() => readFirstPath(svgMarkup), [svgMarkup]);

  useEffect(() => {
    if (dragRef.current) return;
    sourceRef.current = svgMarkup;
    pointsRef.current = sourcePath.points;
    setPoints(sourcePath.points);
    setClosed(sourcePath.closed);
    setSelected((current) => Math.max(0, Math.min(current, sourcePath.points.length - 1)));
    setError('');
  }, [svgMarkup, sourcePath.points, sourcePath.closed]);

  const bounds = useMemo(() => {
    if (!points.length) return { minX: -32, minY: -32, width: 576, height: 576 };
    const valuesX = points.flatMap((point) => [point.x, point.handleInX ?? point.x, point.handleOutX ?? point.x]);
    const valuesY = points.flatMap((point) => [point.y, point.handleInY ?? point.y, point.handleOutY ?? point.y]);
    const minX = Math.min(...valuesX), maxX = Math.max(...valuesX);
    const minY = Math.min(...valuesY), maxY = Math.max(...valuesY);
    const padding = Math.max(24, Math.max(maxX - minX, maxY - minY) * 0.12);
    return { minX: minX - padding, minY: minY - padding, width: Math.max(64, maxX - minX + padding * 2), height: Math.max(64, maxY - minY + padding * 2) };
  }, [points]);

  const pathData = useMemo(() => buildPath(points, closed), [points, closed]);
  const updatePoint = (index: number, mode: 'anchor' | 'in' | 'out', x: number, y: number) => {
    setPoints((current) => {
      const next = current.map((point) => ({ ...point }));
      const point = next[index];
      if (!point) return current;
      if (mode === 'anchor') {
        const dx = x - point.x, dy = y - point.y;
        point.x = x; point.y = y;
        if (point.handleInX !== undefined) point.handleInX += dx;
        if (point.handleInY !== undefined) point.handleInY += dy;
        if (point.handleOutX !== undefined) point.handleOutX += dx;
        if (point.handleOutY !== undefined) point.handleOutY += dy;
      } else if (mode === 'in') {
        point.handleInX = x; point.handleInY = y;
        if (symmetric) { point.handleOutX = point.x * 2 - x; point.handleOutY = point.y * 2 - y; }
      } else {
        point.handleOutX = x; point.handleOutY = y;
        if (symmetric) { point.handleInX = point.x * 2 - x; point.handleInY = point.y * 2 - y; }
      }
      pointsRef.current = next;
      return next;
    });
  };

  const toSvgPoint = (event: React.PointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    const matrix = svg?.getScreenCTM();
    if (!svg || !matrix) return { x: 0, y: 0 };
    const point = svg.createSVGPoint();
    point.x = event.clientX; point.y = event.clientY;
    const local = point.matrixTransform(matrix.inverse());
    return { x: local.x, y: local.y };
  };

  const commit = (nextPoints = pointsRef.current, nextClosed = closed) => {
    try {
      const nextMarkup = replaceFirstPath(sourceRef.current, buildPath(nextPoints, nextClosed));
      sourceRef.current = nextMarkup;
      onChange(nextMarkup);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update this SVG path.');
    }
  };

  const beginDrag = (event: React.PointerEvent<SVGSVGElement>, index: number, mode: 'anchor' | 'in' | 'out') => {
    event.preventDefault(); event.stopPropagation();
    setSelected(index);
    dragRef.current = { index, mode, pointerId: event.pointerId };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const point = toSvgPoint(event);
    updatePoint(drag.index, drag.mode, point.x, point.y);
  };

  const handlePointerUp = (event: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    commit();
  };

  const handleCanvasPointerDown = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!addMode || event.target !== event.currentTarget) return;
    const point = toSvgPoint(event);
    const next = [...pointsRef.current, { x: Math.round(point.x), y: Math.round(point.y) }];
    pointsRef.current = next;
    setPoints(next);
    setSelected(next.length - 1);
    setAddMode(false);
    commit(next);
  };

  const selectedPoint = points[selected];
  const addHandles = () => {
    if (!selectedPoint) return;
    const next = points.map((point) => ({ ...point }));
    const length = Math.max(12, Math.min(48, Math.max(bounds.width, bounds.height) * 0.08));
    next[selected] = { ...next[selected], handleInX: next[selected].x - length, handleInY: next[selected].y, handleOutX: next[selected].x + length, handleOutY: next[selected].y };
    pointsRef.current = next; setPoints(next); commit(next);
  };
  const deletePoint = () => {
    if (points.length <= 2 || selectedPoint === undefined) return;
    const next = points.filter((_point, index) => index !== selected);
    pointsRef.current = next; setPoints(next); setSelected(Math.max(0, selected - 1)); commit(next);
  };

  if (!sourcePath.points.length) {
    return <div className="rounded border border-[#354457] bg-[#121C27] p-2 text-[8px] text-[#94A8BE]">No editable SVG path was found. Choose an asset containing a path element to use the node editor.</div>;
  }

  return (
    <div className="space-y-2 rounded border border-[#354457] bg-[#121C27] p-2">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="text-[9px] font-semibold text-[#C8D9EB]">Bézier Path · {points.length} nodes</span>
        <div className="flex flex-wrap gap-1">
          <button type="button" onClick={() => setAddMode((value) => !value)} className={'rounded px-2 py-1 text-[8px] ' + (addMode ? 'bg-[#4A6B91] text-white' : 'bg-[#273A50] text-[#C8D9EB]')}>{addMode ? 'Click canvas to add…' : '＋ Add node'}</button>
          <button type="button" onClick={addHandles} disabled={!selectedPoint} className="rounded bg-[#273A50] px-2 py-1 text-[8px] text-[#C8D9EB] disabled:opacity-40">Curve handles</button>
          <button type="button" onClick={deletePoint} disabled={points.length <= 2 || !selectedPoint} className="rounded bg-[#4A3035] px-2 py-1 text-[8px] text-[#F2D4D9] disabled:opacity-40">Delete node</button>
        </div>
      </div>
      <div className="overflow-hidden rounded-md border border-[#35475A] bg-[#09111A]">
        <svg
          ref={svgRef}
          viewBox={`${bounds.minX} ${bounds.minY} ${bounds.width} ${bounds.height}`}
          role="img"
          aria-label="Draggable SVG Bézier path editor"
          className={'block h-[220px] w-full touch-none ' + (addMode ? 'cursor-crosshair' : 'cursor-default')}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
          <path d={pathData} fill={sourcePath.fill === 'none' ? 'none' : sourcePath.fill} stroke={sourcePath.stroke === 'none' ? '#77B5F2' : sourcePath.stroke} strokeWidth={sourcePath.strokeWidth} fillRule={sourcePath.fillRule as 'nonzero' | 'evenodd'} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
          {points.map((point, index) => <g key={index}>
            {point.handleInX !== undefined && point.handleInY !== undefined && <>
              <line x1={point.x} y1={point.y} x2={point.handleInX} y2={point.handleInY} stroke="#D9A86E" strokeWidth={1.4 / Math.max(bounds.width, bounds.height) * 512} />
              <circle cx={point.handleInX} cy={point.handleInY} r={Math.max(2, bounds.width / 150)} fill="#D9A86E" stroke="#14202B" strokeWidth={1} onPointerDown={(event) => beginDrag(event, index, 'in')} />
            </>}
            {point.handleOutX !== undefined && point.handleOutY !== undefined && <>
              <line x1={point.x} y1={point.y} x2={point.handleOutX} y2={point.handleOutY} stroke="#D9A86E" strokeWidth={1.4 / Math.max(bounds.width, bounds.height) * 512} />
              <circle cx={point.handleOutX} cy={point.handleOutY} r={Math.max(2, bounds.width / 150)} fill="#D9A86E" stroke="#14202B" strokeWidth={1} onPointerDown={(event) => beginDrag(event, index, 'out')} />
            </>}
            <circle cx={point.x} cy={point.y} r={Math.max(3, bounds.width / 110)} fill={selected === index ? '#F6CF78' : '#75B5F3'} stroke="#10202E" strokeWidth={1.4} onPointerDown={(event) => beginDrag(event, index, 'anchor')} />
          </g>)}
        </svg>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-1.5 text-[8px] text-[#91A6BC]"><input type="checkbox" checked={symmetric} onChange={(event) => setSymmetric(event.target.checked)} className="accent-[#70A9E6]" /> Linked handles</label>
        <label className="flex items-center gap-1.5 text-[8px] text-[#91A6BC]"><input type="checkbox" checked={closed} onChange={(event) => { setClosed(event.target.checked); commit(pointsRef.current, event.target.checked); }} className="accent-[#70A9E6]" /> Close path</label>
        <span className="text-[8px] text-[#71879E]">Drag anchors or gold handles · select node to edit</span>
      </div>
      {error && <p role="status" className="text-[8px] text-[#F2A9A9]">{error}</p>}
    </div>
  );
};
