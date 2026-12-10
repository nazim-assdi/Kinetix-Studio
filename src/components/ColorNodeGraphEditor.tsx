import React, { useMemo, useRef, useState } from 'react';
import { GitBranch, Plus, Trash2, X } from 'lucide-react';
import type { ColorNodeGraph, ColorNodeKind } from '../types/editor';
import { COLOR_NODE_KINDS, connectColorNodes, disconnectColorNodeConnection, removeColorNode, updateColorNode } from '../engine/colorGraph';

interface Props { graph: ColorNodeGraph; selectedNodeId: string; onSelectNode: (id: string) => void; onChange: (graph: ColorNodeGraph) => void; }
const NODE_WIDTH = 150;
const NODE_HEIGHT = 66;
const labels: Record<ColorNodeKind, string> = { input: 'MEDIA IN', primary: 'PRIMARY', curves: 'CURVES', secondary: 'HSL KEY', look: 'LOOK / LUT', output: 'MEDIA OUT' };

export const ColorNodeGraphEditor: React.FC<Props> = ({ graph, selectedNodeId, onSelectNode, onChange }) => {
  const [pendingSource, setPendingSource] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragPreview, setDragPreview] = useState<{ id: string; x: number; y: number } | null>(null);
  const drag = useRef<{ id: string; pointerId: number; startX: number; startY: number; x: number; y: number } | null>(null);
  const displayNodes = dragPreview
    ? graph.nodes.map((node) => node.id === dragPreview.id ? { ...node, x: dragPreview.x, y: dragPreview.y } : node)
    : graph.nodes;
  const width = Math.max(920, ...displayNodes.map((node) => node.x + NODE_WIDTH + 40));
  const height = Math.max(210, ...displayNodes.map((node) => node.y + NODE_HEIGHT + 40));
  const positions = useMemo(() => new Map(displayNodes.map((node) => [node.id, node])), [displayNodes]);

  const addNode = (kind: Exclude<ColorNodeKind, 'input' | 'output'>) => {
    const existing = graph.nodes.find((node) => node.kind === kind);
    if (existing) {
      onSelectNode(existing.id);
      setError('Only one node of each grading type is supported in this graph. The existing node is selected.');
      return;
    }
    const id = 'color-node-' + kind + '-' + Date.now();
    const node = { id, kind, label: COLOR_NODE_KINDS.find((item) => item.kind === kind)?.label ?? 'Color Node', x: Math.max(24, ...graph.nodes.map((item) => item.x + NODE_WIDTH + 24)), y: 24 + (graph.nodes.filter((item) => item.kind === kind).length % 3) * 86, enabled: true, grade: {} };
    onChange({ ...graph, nodes: [...graph.nodes, node] });
    onSelectNode(id);
  };
  const connect = (id: string, port: 'input' | 'output') => {
    if (port === 'output') { setPendingSource(id); setError(null); return; }
    if (!pendingSource) return;
    try { onChange(connectColorNodes(graph, pendingSource, id)); setPendingSource(null); setError(null); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not connect nodes.'); }
  };
  const startDrag = (event: React.PointerEvent<HTMLDivElement>, id: string) => {
    if ((event.target as HTMLElement).closest('button')) return;
    const node = graph.nodes.find((item) => item.id === id);
    if (!node || node.kind === 'input' || node.kind === 'output') return;
    event.preventDefault(); onSelectNode(id);
    drag.current = { id, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, x: node.x, y: node.y };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const origin = drag.current; if (!origin || origin.pointerId !== event.pointerId) return;
    const x = Math.max(0, origin.x + event.clientX - origin.startX);
    const y = Math.max(0, origin.y + event.clientY - origin.startY);
    setDragPreview({ id: origin.id, x, y });
  };
  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const origin = drag.current;
    if (!origin || origin.pointerId !== event.pointerId) return;
    drag.current = null;
    setDragPreview(null);
    const x = Math.max(0, origin.x + event.clientX - origin.startX);
    const y = Math.max(0, origin.y + event.clientY - origin.startY);
    onChange(updateColorNode(graph, origin.id, { x, y }));
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const cancelDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    setDragPreview(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  return <div className="space-y-2 rounded-lg border border-[#303744] bg-[#0B0E13] p-2" data-testid="color-node-graph">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-1.5 text-[10px] font-semibold text-[#E5EAF2]"><GitBranch className="h-3.5 w-3.5 text-[#A78BFA]" /> COLOR PROCESSING GRAPH</div>
      <div className="flex flex-wrap gap-1">{COLOR_NODE_KINDS.map((item) => <button key={item.kind} type="button" onClick={() => addNode(item.kind)} className="flex items-center gap-1 rounded border border-[#3B3151] bg-[#201A2C] px-1.5 py-1 text-[9px] text-[#D7C9F6]"><Plus className="h-2.5 w-2.5" />{item.label}</button>)}</div>
    </div>
    {pendingSource && <div className="flex items-center justify-between rounded border border-[#35527B] bg-[#142338] p-1.5 text-[9px] text-[#C7DFFF]"><span>Choose an input port to connect from {graph.nodes.find((node) => node.id === pendingSource)?.label}</span><button type="button" onClick={() => setPendingSource(null)} aria-label="Cancel connection"><X className="h-3 w-3" /></button></div>}
    {error && <div role="alert" className="rounded border border-[#71313B] bg-[#321B20] p-1.5 text-[9px] text-[#FCA5A5]">{error}</div>}
    <div className="overflow-auto rounded border border-[#242D3A]">
      <div className="relative" style={{ width, height, backgroundImage: 'radial-gradient(rgba(148,163,184,0.16) 1px, transparent 1px)', backgroundSize: '18px 18px' }} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={cancelDrag}>
        <svg className="pointer-events-none absolute inset-0" width={width} height={height}>
          {graph.connections.map((edge) => { const from = positions.get(edge.from), to = positions.get(edge.to); if (!from || !to) return null; const x1 = from.x + NODE_WIDTH, y1 = from.y + NODE_HEIGHT / 2, x2 = to.x, y2 = to.y + NODE_HEIGHT / 2, bend = Math.max(42, Math.abs(x2 - x1) * 0.42); return <path key={edge.id} d={'M ' + x1 + ' ' + y1 + ' C ' + (x1 + bend) + ' ' + y1 + ', ' + (x2 - bend) + ' ' + y2 + ', ' + x2 + ' ' + y2} fill="none" stroke="#8B78BD" strokeWidth="2.2" opacity="0.85" />; })}
        </svg>
        {displayNodes.map((node) => <div key={node.id} onPointerDown={(event) => startDrag(event, node.id)} style={{ left: node.x, top: node.y, width: NODE_WIDTH, height: NODE_HEIGHT }} className={'absolute rounded-md border shadow-lg select-none ' + (selectedNodeId === node.id ? 'border-[#A78BFA] ring-1 ring-[#A78BFA]/35 ' : 'border-[#394457] ') + (node.enabled ? 'bg-[#191D28]' : 'bg-[#11141A] opacity-55')}>
          <div className="flex h-7 items-center justify-between gap-1 rounded-t-md border-b border-[#303747] bg-[#262438] px-2 cursor-grab active:cursor-grabbing"><button type="button" onClick={() => onSelectNode(node.id)} className="min-w-0 flex-1 truncate text-left text-[10px] font-semibold text-[#F1EAFE]">{node.label}</button><span className="text-[7px] font-mono text-[#A89AC7]">{labels[node.kind]}</span></div>
          <div className="flex h-9 items-center justify-between px-2">
            <button type="button" onClick={() => connect(node.id, 'input')} title="Connect input" className={'h-4 w-4 rounded-full border ' + (pendingSource ? 'border-white bg-[#60A5FA]' : 'border-[#8793A6] bg-[#313C50]')} />
            {node.kind !== 'input' && node.kind !== 'output' && <div className="flex items-center gap-1"><button type="button" onClick={() => { onSelectNode(node.id); onChange(updateColorNode(graph, node.id, { enabled: !node.enabled })); }} className="rounded bg-[#282D3A] px-1.5 py-1 text-[8px] text-[#CED8E7]">{node.enabled ? 'On' : 'Off'}</button><button type="button" onClick={() => onChange(removeColorNode(graph, node.id))} aria-label={'Remove ' + node.label} className="rounded p-1 text-[#9AA5B6] hover:bg-[#3A242B] hover:text-[#FCA5A5]"><Trash2 className="h-3 w-3" /></button></div>}
            <button type="button" onClick={() => connect(node.id, 'output')} title="Connect output" className={'h-4 w-4 rounded-full border ' + (pendingSource === node.id ? 'border-white bg-[#F59E0B]' : 'border-[#8793A6] bg-[#313C50]')} />
          </div>
        </div>)}
      </div>
    </div>
    {graph.connections.length > 0 && <div className="flex gap-1 overflow-x-auto pb-1">{graph.connections.map((edge) => <button key={edge.id} type="button" onClick={() => onChange(disconnectColorNodeConnection(graph, edge.id))} title="Disconnect cable" className="flex shrink-0 items-center gap-1 rounded border border-[#34344A] bg-[#171725] px-1.5 py-1 text-[8px] text-[#C6BCD9] hover:border-[#8A5264] hover:text-[#FCA5A5]">{graph.nodes.find((node) => node.id === edge.from)?.label} → {graph.nodes.find((node) => node.id === edge.to)?.label}<X className="h-2.5 w-2.5" /></button>)}</div>}
    <div className="flex items-center justify-between text-[9px] text-[#7E8CA0]"><span>{graph.nodes.length} nodes · {graph.connections.length} cables</span><span>Drag nodes · Output → Input · Select a node to edit</span></div>
  </div>;
};
