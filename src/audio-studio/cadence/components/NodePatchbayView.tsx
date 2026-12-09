import { useState } from 'react';
import { Cpu, Plus, ShieldAlert, ShieldCheck, Copy, Check } from 'lucide-react';
import type { ModularNodeGraph, PatchNode, PluginFormat, SandboxedPluginState } from '../types/daw';

interface NodePatchbayViewProps {
  nodeGraph: ModularNodeGraph;
  onUpdateNodeGraph: (next: ModularNodeGraph) => void;
}

export function NodePatchbayView({
  nodeGraph,
  onUpdateNodeGraph,
}: NodePatchbayViewProps) {
  const [selectedNodeId, setSelectedNodeId] = useState<string>(
    nodeGraph.nodes[0]?.id ?? ''
  );
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [dragOffset, setDragOffset] = useState<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const [showJson, setShowJson] = useState(false);
  const [copied, setCopied] = useState(false);
  const [sandboxNotice, setSandboxNotice] = useState<string | null>(null);

  const selectedNode = nodeGraph.nodes.find((n) => n.id === selectedNodeId);
  const totalLatency = nodeGraph.plugins
    .filter((p) => !p.bypassed)
    .reduce((sum, p) => sum + p.latencySamples, 0);

  const handleToggleBypassNode = (nodeId: string) => {
    onUpdateNodeGraph({
      ...nodeGraph,
      nodes: nodeGraph.nodes.map((n) =>
        n.id === nodeId ? { ...n, bypassed: !n.bypassed } : n
      ),
    });
  };

  const handleAddNode = (type: PatchNode['type'], label: string) => {
    const newNode: PatchNode = {
      id: `n-${Date.now()}`,
      type,
      label,
      x: 260 + ((nodeGraph.nodes.length * 35) % 240),
      y: 65 + ((nodeGraph.nodes.length * 40) % 190),
      bypassed: false,
      params:
        type === 'lfo'
          ? { rateHz: 1.5, depth: 0.5 }
          : type === 'saturator'
          ? { drive: 0.35 }
          : { cutoffHz: 2400, resonance: 1.2 },
    };
    onUpdateNodeGraph({
      ...nodeGraph,
      nodes: [...nodeGraph.nodes, newNode],
    });
    setSelectedNodeId(newNode.id);
  };

  const handleAddPlugin = (format: PluginFormat) => {
    const names: Record<PluginFormat, string> = {
      VST3: 'Serum FX Rack',
      AU: 'AU Space Designer',
      CLAP: 'Surge XT Filter',
    };
    const nextPlugin: SandboxedPluginState = {
      id: `plg-${Date.now()}`,
      name: names[format],
      vendor: 'External SDK',
      format,
      version: '1.0.0',
      sandboxed: true,
      sandboxPid: 48300 + nodeGraph.plugins.length * 7,
      latencySamples: format === 'CLAP' ? 32 : 64,
      bypassed: false,
      stateChunkBase64: btoa(`CADENCE_${format}_STATE_${Date.now()}`),
    };
    onUpdateNodeGraph({
      ...nodeGraph,
      plugins: [...nodeGraph.plugins, nextPlugin],
    });
  };

  const handleSimulateCrashRecovery = (pluginId: string) => {
    const target = nodeGraph.plugins.find((p) => p.id === pluginId);
    if (!target) return;
    onUpdateNodeGraph({
      ...nodeGraph,
      plugins: nodeGraph.plugins.map((p) =>
        p.id === pluginId
          ? { ...p, bypassed: true, sandboxPid: p.sandboxPid + 1 }
          : p
      ),
    });
    setSandboxNotice(
      `Sandbox caught fault in "${target.name}" (PID ${target.sandboxPid}). Bypassed slot with 5ms crossfade; audio engine stayed dropout-free.`
    );
  };

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(nodeGraph, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard restriction
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-semibold text-[#F3F4F6]">
            Modular DSP Patchbay & Sandboxed External Plugin Host
          </h2>
          <p className="text-xs text-[#9CA3AF]">
            Drag DSP nodes, inspect audio/CV routing cables, and manage isolated VST3, AU, and CLAP plugin hosts (Total PDC: {totalLatency} samples).
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => handleAddNode('lfo', 'Free LFO')}
            className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-[#181C24] border border-white/[0.08] rounded hover:border-sky-500/40"
          >
            <Plus className="w-3.5 h-3.5 text-sky-400" />
            <span>Add LFO</span>
          </button>
          <button
            type="button"
            onClick={() => handleAddNode('saturator', 'Tape Saturator')}
            className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-[#181C24] border border-white/[0.08] rounded hover:border-amber-500/40"
          >
            <Plus className="w-3.5 h-3.5 text-amber-400" />
            <span>Add Saturator</span>
          </button>
          <button
            type="button"
            onClick={() => setShowJson((v) => !v)}
            className="px-2.5 py-1.5 text-xs font-medium bg-[#181C24] border border-white/[0.08] rounded text-[#D1D5DB] hover:text-white"
          >
            {showJson ? 'Hide Graph JSON' : 'Inspect Graph JSON'}
          </button>
        </div>
      </div>

      {/* Visual Node Graph Canvas */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div
          className="lg:col-span-2 relative h-[320px] bg-[#090B0E] border border-white/[0.08] rounded overflow-hidden select-none"
          onPointerMove={(e) => {
            if (!draggingNodeId) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const nx = Math.max(12, Math.min(rect.width - 156, e.clientX - rect.left - dragOffset.dx));
            const ny = Math.max(12, Math.min(rect.height - 64, e.clientY - rect.top - dragOffset.dy));
            onUpdateNodeGraph({
              ...nodeGraph,
              nodes: nodeGraph.nodes.map((n) =>
                n.id === draggingNodeId ? { ...n, x: Math.round(nx), y: Math.round(ny) } : n
              ),
            });
          }}
          onPointerUp={() => setDraggingNodeId(null)}
        >
          {/* SVG Patch Cables */}
          <svg className="absolute inset-0 w-full h-full pointer-events-none">
            {nodeGraph.connections.map((conn) => {
              const from = nodeGraph.nodes.find((n) => n.id === conn.fromNodeId);
              const to = nodeGraph.nodes.find((n) => n.id === conn.toNodeId);
              if (!from || !to) return null;
              const x1 = from.x + 144;
              const y1 = from.y + 28;
              const x2 = to.x;
              const y2 = to.y + 28;
              const cx = (x1 + x2) / 2;
              return (
                <path
                  key={conn.id}
                  d={`M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`}
                  fill="none"
                  stroke={conn.kind === 'cv' ? '#38BDF8' : '#F59E0B'}
                  strokeWidth={conn.kind === 'cv' ? 1.5 : 2}
                  strokeDasharray={conn.kind === 'cv' ? '4 3' : undefined}
                  opacity={0.75}
                />
              );
            })}
          </svg>

          {/* Nodes */}
          {nodeGraph.nodes.map((node) => {
            const isSel = node.id === selectedNodeId;
            return (
              <div
                key={node.id}
                onPointerDown={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  setSelectedNodeId(node.id);
                  setDraggingNodeId(node.id);
                  setDragOffset({ dx: e.clientX - rect.left, dy: e.clientY - rect.top });
                }}
                style={{ left: node.x, top: node.y }}
                className={`absolute w-[144px] rounded border px-2.5 py-2 cursor-grab active:cursor-grabbing ${
                  node.bypassed
                    ? 'bg-[#11141B] border-white/[0.06] opacity-55'
                    : isSel
                    ? 'bg-[#1C222D] border-amber-500/60'
                    : 'bg-[#151922] border-white/[0.12]'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-semibold text-[#F3F4F6] truncate">
                    {node.label}
                  </span>
                  <span className="text-[9px] font-mono text-[#9CA3AF] uppercase">
                    {node.type}
                  </span>
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[10px] font-mono text-[#9CA3AF]">
                  <span>{node.bypassed ? 'Bypassed' : 'Active'}</span>
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => handleToggleBypassNode(node.id)}
                    className="px-1.5 py-0.5 rounded bg-[#0E1014] hover:text-amber-400"
                  >
                    {node.bypassed ? 'Enable' : 'Bypass'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Sandboxed External Plugin Host Rack */}
        <div className="p-4 bg-[#13161D] border border-white/[0.08] rounded flex flex-col justify-between gap-3">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Cpu className="w-4 h-4 text-amber-400" />
                <h3 className="font-display text-sm font-semibold text-[#F3F4F6]">
                  External Plugin Sandbox
                </h3>
              </div>
              <div className="flex items-center gap-1">
                {(['VST3', 'AU', 'CLAP'] as PluginFormat[]).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => handleAddPlugin(fmt)}
                    className="px-1.5 py-0.5 text-[10px] font-mono font-semibold bg-[#1C212B] border border-white/[0.08] rounded hover:border-amber-500/40"
                  >
                    +{fmt}
                  </button>
                ))}
              </div>
            </div>

            {sandboxNotice && (
              <div className="p-2.5 bg-amber-500/10 border border-amber-500/30 rounded text-[11px] text-amber-200">
                {sandboxNotice}
              </div>
            )}

            <div className="divide-y divide-white/[0.07]">
              {nodeGraph.plugins.map((plg) => (
                <div key={plg.id} className="py-2.5 first:pt-0 last:pb-0 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#F3F4F6] truncate">
                        {plg.name}
                      </div>
                      <div className="text-[10px] font-mono text-[#9CA3AF]">
                        {plg.format} · PID {plg.sandboxPid} · PDC {plg.latencySamples} smp
                      </div>
                    </div>
                    <span
                      className={`flex items-center gap-1 text-[10px] font-medium ${
                        plg.bypassed ? 'text-amber-400' : 'text-emerald-400'
                      }`}
                    >
                      {plg.bypassed ? (
                        <ShieldAlert className="w-3 h-3" />
                      ) : (
                        <ShieldCheck className="w-3 h-3" />
                      )}
                      <span>{plg.bypassed ? 'Safe Bypass' : 'Sandboxed'}</span>
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateNodeGraph({
                          ...nodeGraph,
                          plugins: nodeGraph.plugins.map((p) =>
                            p.id === plg.id ? { ...p, bypassed: !p.bypassed } : p
                          ),
                        })
                      }
                      className="px-2 py-0.5 text-[10px] font-medium bg-[#0E1014] border border-white/[0.08] rounded text-[#D1D5DB]"
                    >
                      {plg.bypassed ? 'Resume' : 'Bypass'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSimulateCrashRecovery(plg.id)}
                      className="px-2 py-0.5 text-[10px] font-medium bg-[#0E1014] border border-white/[0.08] rounded text-amber-300 hover:border-amber-500/40"
                    >
                      Test Crash Guard
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {selectedNode && (
            <div className="pt-3 border-t border-white/[0.08] text-[11px] font-mono text-[#9CA3AF]">
              Selected: <span className="text-[#F3F4F6]">{selectedNode.label}</span> ({selectedNode.x}, {selectedNode.y})
            </div>
          )}
        </div>
      </div>

      {showJson && (
        <div className="p-4 bg-[#090B0E] border border-white/[0.08] rounded space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#F3F4F6]">
              Serialized Node Graph & Plugin State Chunks (JSON)
            </span>
            <button
              type="button"
              onClick={handleCopyJson}
              className="flex items-center gap-1 px-2 py-1 text-xs bg-[#181C24] border border-white/[0.08] rounded"
            >
              {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
              <span>{copied ? 'Copied' : 'Copy JSON'}</span>
            </button>
          </div>
          <pre className="text-[11px] font-mono text-[#D1D5DB] overflow-x-auto max-h-56">
            {JSON.stringify(nodeGraph, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
}
