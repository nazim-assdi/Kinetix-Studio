import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Box, Circle, Cylinder, GitBranch, Link2, Play, Plus, Trash2, X, Waves } from 'lucide-react';
import {
  addProceduralNode,
  connectProceduralNodes,
  createDefaultProceduralGraph,
  evaluateProceduralGraph,
  type ProceduralGraph,
  type ProceduralNode,
  type ProceduralNodeType,
} from '../engine/procedural3d';

const STORAGE_KEY = 'kinetix_3d_procedural_graph_v1';
const NODE_OPTIONS: { type: ProceduralNodeType; label: string; icon: React.ReactNode }[] = [
  { type: 'box', label: 'Box', icon: <Box className="h-3.5 w-3.5" /> },
  { type: 'sphere', label: 'Sphere', icon: <Circle className="h-3.5 w-3.5" /> },
  { type: 'cylinder', label: 'Cylinder', icon: <Cylinder className="h-3.5 w-3.5" /> },
  { type: 'transform', label: 'Transform', icon: <ArrowRight className="h-3.5 w-3.5" /> },
  { type: 'subdivide', label: 'Subdivide', icon: <GitBranch className="h-3.5 w-3.5" /> },
  { type: 'noise', label: 'Noise', icon: <Waves className="h-3.5 w-3.5" /> },
  { type: 'attribute', label: 'Attribute', icon: <GitBranch className="h-3.5 w-3.5" /> },
  { type: 'cloner', label: 'Cloner', icon: <Plus className="h-3.5 w-3.5" /> },
  { type: 'merge', label: 'Merge', icon: <GitBranch className="h-3.5 w-3.5" /> },
];

function loadGraph(): ProceduralGraph {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as ProceduralGraph;
      if (parsed.version === 1 && Array.isArray(parsed.nodes) && Array.isArray(parsed.connections)) {
        return parsed;
      }
    }
  } catch {
    // Fall back to a safe starter graph when stored graph data is invalid.
  }
  return createDefaultProceduralGraph();
}

function updateNode(graph: ProceduralGraph, nodeId: string, patch: Partial<ProceduralNode>): ProceduralGraph {
  return {
    ...graph,
    nodes: graph.nodes.map((node) => node.id === nodeId ? { ...node, ...patch } : node),
  };
}

interface ProceduralGraphEditorProps {
  isOpen: boolean;
  onClose: () => void;
  onApply: (geometry: import('three').BufferGeometry, instances: import('three').Matrix4[]) => void;
}

export const ProceduralGraphEditor: React.FC<ProceduralGraphEditorProps> = ({ isOpen, onClose, onApply }) => {
  const [graph, setGraph] = useState<ProceduralGraph>(loadGraph);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>('transform-main');
  const [wireSource, setWireSource] = useState('');
  const [wireTarget, setWireTarget] = useState('');
  const [status, setStatus] = useState('Ready to evaluate');
  const [error, setError] = useState('');
  const [stats, setStats] = useState<{ vertices: number; triangles: number; instances: number } | null>(null);

  const selectedNode = graph.nodes.find((node) => node.id === selectedNodeId) ?? null;
  const outputNode = graph.nodes.find((node) => node.type === 'output');
  const connectionSummary = useMemo(() => graph.connections.map((connection) => ({
    ...connection,
    fromName: graph.nodes.find((node) => node.id === connection.from)?.name ?? 'Missing node',
    toName: graph.nodes.find((node) => node.id === connection.to)?.name ?? 'Missing node',
  })), [graph]);

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(graph)); } catch { /* graph remains editable in memory */ }
  }, [graph]);

  if (!isOpen) return null;

  const addNode = (type: ProceduralNodeType) => {
    try {
      const next = addProceduralNode(graph, type);
      const created = next.nodes[next.nodes.length - 1];
      setGraph(next);
      setSelectedNodeId(created.id);
      setError('');
      setStatus(created.name + ' node added');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not add this node.');
    }
  };

  const connectNodes = () => {
    try {
      if (!wireSource || !wireTarget) throw new Error('Choose a source and target node.');
      let base = graph;
      if (wireTarget !== 'merge' && graph.nodes.find((node) => node.id === wireTarget)?.type !== 'merge') {
        base = { ...graph, connections: graph.connections.filter((connection) => connection.to !== wireTarget) };
      }
      const next = connectProceduralNodes(base, wireSource, wireTarget);
      setGraph(next);
      setError('');
      setStatus('Wire connected');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not connect these nodes.');
    }
  };

  const setParameter = (node: ProceduralNode, key: string, value: number) => {
    setGraph((current) => updateNode(current, node.id, {
      params: { ...node.params, [key]: Number.isFinite(value) ? value : 0 },
    }));
  };

  const evaluate = () => {
    try {
      const result = evaluateProceduralGraph(graph);
      setStats({ vertices: result.vertexCount, triangles: result.triangleCount, instances: result.instances.length });
      setError('');
      setStatus('Evaluated ' + result.order.length + ' nodes successfully');
      onApply(result.geometry, result.instances);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Graph evaluation failed.');
      setStatus('Evaluation failed');
    }
  };

  const nodeColor = (type: ProceduralNodeType) => {
    if (type === 'box' || type === 'sphere' || type === 'cylinder') return 'border-[#3F6E9C] bg-[#172A3D]';
    if (type === 'output') return 'border-[#43856D] bg-[#172F2A]';
    if (type === 'noise' || type === 'subdivide') return 'border-[#8369A5] bg-[#2B2038]';
    if (type === 'cloner') return 'border-[#8D7546] bg-[#302A1B]';
    return 'border-[#526A85] bg-[#1B2838]';
  };

  return (
    <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-label="Procedural Geometry Node Editor">
      <div className="flex h-[min(850px,94vh)] w-[min(1480px,96vw)] flex-col overflow-hidden rounded-xl border border-[#35465B] bg-[#0D141E] shadow-2xl">
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-[#263649] bg-[#111B28] px-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-[#E4EDF9]"><GitBranch className="h-4 w-4 text-[#92BDF0]" />PROCEDURAL GEOMETRY GRAPH</div>
            <div className="text-[9px] text-[#8092A9]">DAG execution · live geometry evaluation · reusable node stacks</div>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={evaluate} className="flex items-center gap-1.5 rounded border border-[#4A7BAF] bg-[#1B3A5B] px-3 py-1.5 text-[11px] font-semibold text-[#E4F1FF] hover:bg-[#28527C]"><Play className="h-3.5 w-3.5" />Evaluate & Apply</button>
            <button type="button" onClick={onClose} title="Close node editor" className="rounded p-1.5 text-[#A5B5C9] hover:bg-[#2B3746] hover:text-white"><X className="h-4 w-4" /></button>
          </div>
        </header>

        <div className="flex min-h-0 flex-1">
          <aside className="w-[190px] shrink-0 border-r border-[#263649] bg-[#101925] p-2.5">
            <div className="mb-2 text-[9px] font-semibold uppercase tracking-[0.16em] text-[#8297B1]">Add Nodes</div>
            <div className="grid grid-cols-2 gap-1.5">
              {NODE_OPTIONS.map((option) => (
                <button key={option.type} type="button" onClick={() => addNode(option.type)} className="flex flex-col items-center gap-1.5 rounded border border-[#2B3A4D] bg-[#162333] px-1 py-2.5 text-[10px] text-[#C8D7E9] hover:border-[#5889BA] hover:bg-[#20344B]">{option.icon}{option.label}</button>
              ))}
            </div>
            <div className="mt-4 border-t border-[#2A394B] pt-3">
              <div className="mb-2 text-[9px] font-semibold uppercase tracking-[0.16em] text-[#8297B1]">Wire Nodes</div>
              <label className="mb-2 block text-[10px] text-[#9FB0C5]">From
                <select value={wireSource} onChange={(event) => setWireSource(event.target.value)} className="mt-1 w-full rounded border border-[#34475D] bg-[#111B27] px-2 py-1.5 text-[10px] text-white">
                  <option value="">Select source</option>
                  {graph.nodes.filter((node) => node.type !== 'output').map((node) => <option key={node.id} value={node.id}>{node.name}</option>)}
                </select>
              </label>
              <label className="mb-2 block text-[10px] text-[#9FB0C5]">To
                <select value={wireTarget} onChange={(event) => setWireTarget(event.target.value)} className="mt-1 w-full rounded border border-[#34475D] bg-[#111B27] px-2 py-1.5 text-[10px] text-white">
                  <option value="">Select target</option>
                  {graph.nodes.filter((node) => node.type !== 'box' && node.type !== 'sphere' && node.type !== 'cylinder').map((node) => <option key={node.id} value={node.id}>{node.name}</option>)}
                </select>
              </label>
              <button type="button" onClick={connectNodes} className="flex w-full items-center justify-center gap-1 rounded border border-[#3E6E9F] bg-[#1C3651] px-2 py-2 text-[10px] font-semibold text-[#D5E7FB] hover:bg-[#284C70]"><Link2 className="h-3.5 w-3.5" />Connect</button>
            </div>
            <div className="mt-4 border-t border-[#2A394B] pt-3">
              <div className="mb-2 text-[9px] font-semibold uppercase tracking-[0.16em] text-[#8297B1]">Graph Summary</div>
              <div className="space-y-1 text-[10px] text-[#96A9BF]"><div>{graph.nodes.length} nodes</div><div>{graph.connections.length} wires</div><div>{outputNode ? 'Output ready' : 'Output missing'}</div></div>
              {stats && <div className="mt-2 rounded border border-[#345542] bg-[#14271F] p-2 text-[10px] leading-5 text-[#A8E0C2]">{stats.vertices.toLocaleString()} vertices<br />{stats.triangles.toLocaleString()} triangles<br />{stats.instances.toLocaleString()} instances</div>}
            </div>
          </aside>

          <section className="flex min-w-0 flex-1 flex-col">
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex items-center justify-between border-b border-[#253448] px-3 py-2">
                <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#8EA3BA]">Node Canvas</span>
                <span className="text-[9px] text-[#72869E]">Select a node to edit its parameters</span>
              </div>
              <div className="relative min-h-0 flex-1 overflow-auto bg-[#0B121B]" style={{ backgroundImage: 'radial-gradient(#263548 1px, transparent 1px)', backgroundSize: '20px 20px' }}>
                <div className="relative min-h-[520px] min-w-[900px]">
                  <svg className="pointer-events-none absolute inset-0 h-full w-full" style={{ overflow: 'visible' }}>
                    {connectionSummary.map((connection) => {
                      const from = graph.nodes.find((node) => node.id === connection.from);
                      const to = graph.nodes.find((node) => node.id === connection.to);
                      if (!from || !to) return null;
                      const x1 = from.position.x + 172, y1 = from.position.y + 44;
                      const x2 = to.position.x, y2 = to.position.y + 44;
                      const middle = (x1 + x2) / 2;
                      return <path key={connection.id} d={'M ' + x1 + ' ' + y1 + ' C ' + middle + ' ' + y1 + ', ' + middle + ' ' + y2 + ', ' + x2 + ' ' + y2} fill="none" stroke="#5B91C6" strokeWidth="2" opacity="0.85" />;
                    })}
                  </svg>
                  {graph.nodes.map((node) => (
                    <button key={node.id} type="button" onClick={() => setSelectedNodeId(node.id)}
                      style={{ left: node.position.x, top: node.position.y }}
                      className={'absolute z-10 w-[172px] overflow-hidden rounded-lg border text-left shadow-lg transition ' + nodeColor(node.type) + (selectedNodeId === node.id ? ' ring-2 ring-[#8CC6FF] ring-offset-2 ring-offset-[#0B121B]' : ' hover:brightness-125')}>
                      <div className="flex items-center justify-between border-b border-white/10 px-2.5 py-2">
                        <span className="text-[10px] font-semibold text-[#E2ECF8]">{node.name}</span>
                        <span className="rounded bg-black/20 px-1 py-0.5 text-[8px] uppercase tracking-wide text-[#AABBD0]">{node.type}</span>
                      </div>
                      <div className="flex items-center justify-between px-2.5 py-2 text-[9px] text-[#9EB0C5]"><span>{graph.connections.filter((wire) => wire.to === node.id).length} input(s)</span><span>Output <ArrowRight className="ml-1 inline h-3 w-3" /></span></div>
                    </button>
                  ))}
                </div>
              </div>
              <div className="border-t border-[#27374B] bg-[#101925] px-3 py-2">
                <div className="mb-1.5 text-[9px] font-semibold uppercase tracking-[0.15em] text-[#8297B1]">Connections</div>
                <div className="flex flex-wrap gap-1.5">
                  {connectionSummary.map((connection) => (
                    <button key={connection.id} type="button" onClick={() => setGraph((current) => ({ ...current, connections: current.connections.filter((wire) => wire.id !== connection.id) }))} className="flex items-center gap-1 rounded border border-[#34465B] bg-[#162232] px-2 py-1 text-[9px] text-[#B4C5D9] hover:border-[#A65D69] hover:text-[#F2B8C0]">{connection.fromName}<ArrowRight className="h-2.5 w-2.5" />{connection.toName}<X className="ml-1 h-2.5 w-2.5" /></button>
                  ))}
                  {connectionSummary.length === 0 && <span className="text-[10px] text-[#72859D]">No connections yet</span>}
                </div>
              </div>
            </div>
          </section>

          <aside className="w-[260px] shrink-0 border-l border-[#263649] bg-[#101925] p-3">
            <div className="mb-3 text-[9px] font-semibold uppercase tracking-[0.16em] text-[#8297B1]">Node Inspector</div>
            {!selectedNode && <div className="text-[11px] leading-5 text-[#71859D]">Select a node in the graph to edit its parameters.</div>}
            {selectedNode && <>
              <div className="mb-3 rounded border border-[#30445D] bg-[#172638] px-2.5 py-2 text-[11px] font-semibold text-[#E0ECF9]">{selectedNode.name}</div>
              <label className="mb-3 block text-[10px] text-[#8EA3BA]">Node Name
                <input value={selectedNode.name} onChange={(event) => setGraph((current) => updateNode(current, selectedNode.id, { name: event.target.value.slice(0, 50) }))} className="mt-1 w-full rounded border border-[#34475D] bg-[#111B27] px-2 py-1.5 text-[11px] text-white" />
              </label>
              <div className="space-y-2">
                {Object.entries(selectedNode.params).map(([key, value]) => (
                  <label key={key} className="block text-[10px] capitalize text-[#91A5BD]">{key.replace(/([A-Z])/g, ' $1')}
                    {key === 'effector' ? (
                      <select value={value} onChange={(event) => setParameter(selectedNode, key, Number(event.target.value))}
                        className="mt-1 w-full rounded border border-[#34475D] bg-[#111B27] px-2 py-1.5 text-[11px] text-white">
                        <option value={0}>None</option><option value={1}>Wave</option><option value={2}>Radial Field</option><option value={3}>Random</option>
                      </select>
                    ) : (
                      <input type="number" step={key.toLowerCase().includes('segment') || key.toLowerCase().includes('count') || key === 'levels' ? 1 : 0.05} value={value}
                        onChange={(event) => setParameter(selectedNode, key, Number(event.target.value))}
                        className="mt-1 w-full rounded border border-[#34475D] bg-[#111B27] px-2 py-1.5 text-[11px] text-white" />
                    )}
                  </label>
                ))}
                {Object.keys(selectedNode.params).length === 0 && <div className="text-[10px] text-[#71859D]">This node has no editable parameters.</div>}
              </div>
            </>}
            {error && <div className="mt-3 rounded border border-[#814B56] bg-[#351E27] p-2 text-[10px] leading-4 text-[#FFC0C9]">{error}</div>}
            <div className="mt-3 border-t border-[#2A394B] pt-2 text-[10px] text-[#8194AA]">{status}</div>
          </aside>
        </div>
      </div>
    </div>
  );
};
