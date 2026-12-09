import { useMemo, useState } from 'react';
import {
  ShieldCheck,
  Store,
  Code2,
  Copy,
  Check,
  AlertTriangle,
  CheckCircle2,
  Terminal,
  Layers,
  Search,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import type { DawProject, TrackFxState } from '../types/daw';
import { scanProjectCopyright } from '../dsp/fingerprintScanner';
import type { GeneratedMacroAudio } from '../engine/macroAndBatchEngine';
import { ScriptingAndBatchView } from './ScriptingAndBatchView';
import {
  STORE_CATALOG,
  applyStoreFxConfig,
  type StoreCategory,
  type StoreItem,
} from '../data/storeCatalog';
import {
  CPP_DSP_BLUEPRINT,
  FOLDER_MODULE_STRUCTURE,
  IMPLEMENTATION_ROADMAP,
  NODE_GRAPH_SANDBOX_JSON,
  PHASE2_INTEGRATION_ARCHITECTURE,
  PHASE3_ALGORITHMIC_CPP_BLUEPRINT,
  PHASE3_PURE_DSP_ARCHITECTURE,
  PHASE3_SCRIPTING_BATCH_SCHEMA,
  SPATIAL_VIDEO_CPP_BLUEPRINT,
  SYSTEM_ARCHITECTURE_DIAGRAM,
} from '../data/architectureBlueprint';

interface StoreAndBlueprintViewProps {
  project: DawProject;
  sources: Record<string, AudioBuffer>;
  selectedTrackId: string;
  playheadSec: number;
  onApplyStoreFxPreset: (trackId: string, name: string, updater: (fx: TrackFxState) => TrackFxState) => void;
  onAddStoreLoop: (name: string, prompt: string, key: string) => Promise<void>;
  onApplyMacroProject: (next: DawProject, generated: GeneratedMacroAudio[]) => void;
}

const STORE_CATEGORIES: Array<'All' | StoreCategory> = [
  'All',
  'Vocals',
  'Drums',
  'Bass',
  'Synth & Keys',
  'Mastering',
  'Spatial 3D',
  'WDF Analog',
  'Cinema Foley',
];

const ITEMS_PER_PAGE = 24;

export function StoreAndBlueprintView({
  project,
  sources,
  selectedTrackId,
  playheadSec,
  onApplyStoreFxPreset,
  onAddStoreLoop,
  onApplyMacroProject,
}: StoreAndBlueprintViewProps) {
  const [activeTab, setActiveTab] = useState<'macros' | 'batch' | 'guard' | 'store' | 'blueprint'>('macros');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [storeNotice, setStoreNotice] = useState<string | null>(null);
  const [storeQuery, setStoreQuery] = useState('');
  const [storeKind, setStoreKind] = useState<'all' | 'FX Chain' | 'Loop Pack'>('all');
  const [storeCategory, setStoreCategory] = useState<'All' | StoreCategory>('All');
  const [storePage, setStorePage] = useState(1);
  const [showAllStore, setShowAllStore] = useState(false);

  const fxCount = useMemo(
    () => STORE_CATALOG.filter((item) => item.kind === 'FX Chain').length,
    []
  );
  const loopCount = useMemo(
    () => STORE_CATALOG.filter((item) => item.kind === 'Loop Pack').length,
    []
  );

  const filteredStoreItems = useMemo(() => {
    const q = storeQuery.trim().toLowerCase();
    return STORE_CATALOG.filter((item) => {
      if (storeKind !== 'all' && item.kind !== storeKind) return false;
      if (storeCategory !== 'All' && item.category !== storeCategory) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.creator.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.bpmOrKey.toLowerCase().includes(q)
      );
    });
  }, [storeQuery, storeKind, storeCategory]);

  const totalPages = Math.max(1, Math.ceil(filteredStoreItems.length / ITEMS_PER_PAGE));
  const safePage = Math.min(storePage, totalPages);
  const visibleStoreItems = useMemo(() => {
    if (showAllStore) return filteredStoreItems;
    const start = (safePage - 1) * ITEMS_PER_PAGE;
    return filteredStoreItems.slice(start, start + ITEMS_PER_PAGE);
  }, [filteredStoreItems, safePage, showAllStore]);

  const scanResults = useMemo(
    () => scanProjectCopyright(project, sources),
    [project, sources]
  );

  const copyBlock = async (id: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Ignore
    }
  };

  const handleInstallItem = async (item: StoreItem) => {
    const targetTrack =
      project.tracks.find((t) => t.id === selectedTrackId) ?? project.tracks[0];
    if (!targetTrack) return;

    if (item.kind === 'FX Chain' && item.fxConfig) {
      const cfg = item.fxConfig;
      onApplyStoreFxPreset(targetTrack.id, item.title, (fx) => applyStoreFxConfig(fx, cfg));
      setStoreNotice(`Applied "${item.title}" to track "${targetTrack.name}".`);
    } else if (item.prompt) {
      await onAddStoreLoop(item.title, item.prompt, item.musicalKey ?? 'A');
      setStoreNotice(`Added royalty-free loop "${item.title}" to Arrange timeline.`);
    }
  };

  return (
    <section className="flex-1 min-h-0 flex flex-col bg-[#0E1014] overflow-hidden">
      <div className="studio-modulebar shrink-0">
        <div className="min-w-0">
          <span className="studio-eyebrow">WORKFLOW & RESOURCES</span>
          <h1 className="mt-1 font-display text-sm font-semibold text-[#E8E5D9]">
            Studio Tools
          </h1>
          <p className="mt-1 text-[11px] text-[#B8B7AA]">
            Macros, batch processing, clearance checks, presets and technical references
          </p>
        </div>

        <div className="studio-tablist">
          <button
            type="button"
            onClick={() => setActiveTab('macros')}
            aria-pressed={activeTab === 'macros'} className={`studio-tab ${activeTab === 'macros' ? 'is-selected' : ''}`}
          >
            <Terminal className="w-3.5 h-3.5" />
            <span>Macro Scripting</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('batch')}
            aria-pressed={activeTab === 'batch'} className={`studio-tab ${activeTab === 'batch' ? 'is-selected' : ''}`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Batch Processor</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('guard')}
            aria-pressed={activeTab === 'guard'} className={`studio-tab ${activeTab === 'guard' ? 'is-selected' : ''}`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Copyright Guard</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('store')}
            aria-pressed={activeTab === 'store'} className={`studio-tab ${activeTab === 'store' ? 'is-selected' : ''}`}
          >
            <Store className="w-3.5 h-3.5" />
            <span>Preset & Loop Store</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('blueprint')}
            aria-pressed={activeTab === 'blueprint'} className={`studio-tab ${activeTab === 'blueprint' ? 'is-selected' : ''}`}
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>C++ Blueprint</span>
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        {(activeTab === 'macros' || activeTab === 'batch') && (
          <ScriptingAndBatchView
            mode={activeTab}
            project={project}
            sources={sources}
            playheadSec={playheadSec}
            onApplyMacroProject={onApplyMacroProject}
          />
        )}

        {activeTab === 'guard' && (
          <div className="max-w-5xl mx-auto space-y-4">
            <div className="p-4 bg-[#13161D] border border-white/[0.08] rounded flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-semibold text-[#F3F4F6]">
                  Pre-Export Acoustic Fingerprint & Sample Clearance Scanner
                </h2>
                <p className="text-xs text-[#9CA3AF]">
                  Scanned {scanResults.length} active timeline clips for spectral hash collisions and third-party sample usage.
                </p>
              </div>
              <span className="font-mono text-xs font-semibold text-emerald-400">
                {scanResults.filter((r) => r.status !== 'review-required').length}/{scanResults.length} Cleared
              </span>
            </div>

            <div className="bg-[#13161D] border border-white/[0.08] rounded overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#101218] border-b border-white/[0.08] text-[#9CA3AF]">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Clip</th>
                    <th className="py-2.5 px-4 font-medium">Track</th>
                    <th className="py-2.5 px-4 font-medium">Fingerprint</th>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                    <th className="py-2.5 px-4 font-medium">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {scanResults.map((item) => (
                    <tr key={item.clipId}>
                      <td className="py-2.5 px-4 font-semibold text-[#F3F4F6]">{item.clipName}</td>
                      <td className="py-2.5 px-4 text-[#D1D5DB]">{item.trackName}</td>
                      <td className="py-2.5 px-4 font-mono text-[#9CA3AF]">{item.fingerprintHash}</td>
                      <td className="py-2.5 px-4">
                        {item.status === 'review-required' ? (
                          <span className="inline-flex items-center gap-1 text-amber-400 font-medium">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            <span>Review Clearance</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>{item.status === 'royalty-free-ai' ? 'Royalty-Free Gen' : 'Cleared'}</span>
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-[#9CA3AF]">{item.notes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'store' && (
          <div className="max-w-6xl mx-auto space-y-4">
            <div className="p-4 bg-[#13161D] border border-white/[0.08] rounded flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-semibold text-[#F3F4F6]">
                    Creator Preset & Loop Store ({STORE_CATALOG.length} Presets & Loops)
                  </h2>
                  <p className="text-xs text-[#9CA3AF]">
                    {fxCount} studio DSP FX chains and {loopCount} BPM-locked loop & Foley packs. Showing {visibleStoreItems.length} of {filteredStoreItems.length} matching items.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1 bg-[#0E1014] border border-white/[0.08] rounded p-1">
                  {([
                    { id: 'all', label: `All (${STORE_CATALOG.length})` },
                    { id: 'FX Chain', label: `FX Chains (${fxCount})` },
                    { id: 'Loop Pack', label: `Loop Packs (${loopCount})` },
                  ] as const).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        setStoreKind(tab.id);
                        setStorePage(1);
                      }}
                      className={`px-2.5 py-1 text-xs font-medium rounded-sm transition-colors ${
                        storeKind === tab.id
                          ? 'bg-[#222834] text-[#F59E0B]'
                          : 'text-[#9CA3AF] hover:text-[#E6E8EC]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    aria-label="Search presets and loops"
                    value={storeQuery}
                    onChange={(e) => {
                      setStoreQuery(e.target.value);
                      setStorePage(1);
                    }}
                    placeholder="Search 200 presets & loops (e.g. WDF Triode, Berlin, Breakbeat, Foley)..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#0E1014] border border-white/[0.08] rounded text-[#F3F4F6] placeholder-[#6B7280] focus:outline-none focus:border-[#F59E0B]"
                  />
                </div>

                <select
                  aria-label="Filter store category"
                  value={storeCategory}
                  onChange={(e) => {
                    setStoreCategory(e.target.value as 'All' | StoreCategory);
                    setStorePage(1);
                  }}
                  className="px-3 py-1.5 text-xs bg-[#0E1014] border border-white/[0.08] rounded text-[#E5E7EB] focus:outline-none focus:border-[#F59E0B]"
                >
                  {STORE_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat === 'All' ? 'All Categories' : cat}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => setShowAllStore((prev) => !prev)}
                  className={`px-3 py-1.5 text-xs font-medium border rounded transition-colors ${
                    showAllStore
                      ? 'bg-[#222834] border-[#F59E0B]/50 text-[#F59E0B]'
                      : 'bg-[#0E1014] border-white/[0.08] text-[#D1D5DB] hover:text-[#F3F4F6]'
                  }`}
                >
                  {showAllStore ? 'Paginate (24/page)' : `Show All (${filteredStoreItems.length})`}
                </button>
              </div>
            </div>

            {storeNotice && (
              <div
                role="status"
                className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded text-xs text-emerald-300"
              >
                {storeNotice}
              </div>
            )}

            {visibleStoreItems.length === 0 ? (
              <div className="p-8 bg-[#13161D] border border-white/[0.08] rounded text-center space-y-2">
                <p className="text-sm font-medium text-[#F3F4F6]">
                  No presets or loop packs matched your filter.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setStoreQuery('');
                    setStoreKind('all');
                    setStoreCategory('All');
                    setStorePage(1);
                  }}
                  className="px-3 py-1.5 text-xs font-semibold bg-[#222834] text-[#F59E0B] rounded hover:bg-[#2A3140]"
                >
                  Reset Store Filters
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {visibleStoreItems.map((item) => (
                  <div
                    key={item.id}
                    className="p-4 bg-[#13161D] border border-white/[0.08] rounded flex flex-col justify-between gap-3.5"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-[11px] text-[#9CA3AF]">
                        <span className="truncate">
                          {item.kind} · {item.category}
                        </span>
                        <span className="font-mono text-amber-400 shrink-0">{item.price}</span>
                      </div>
                      <h3 className="font-display text-sm font-semibold text-[#F3F4F6] leading-snug">
                        {item.title}
                      </h3>
                      <div className="flex items-center justify-between text-[11px] font-mono text-[#6B7280]">
                        <span>{item.creator}</span>
                        <span>{item.bpmOrKey}</span>
                      </div>
                      <p className="text-xs text-[#9CA3AF] leading-relaxed">{item.description}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleInstallItem(item)}
                      className="self-start px-3 py-1.5 text-xs font-semibold bg-[#F59E0B] text-[#0E1014] rounded hover:bg-[#FBBF24] transition-colors"
                    >
                      {item.kind === 'FX Chain' ? 'Apply FX Chain to Track' : 'Add Loop to Timeline'}
                    </button>
                  </div>
                ))}
              </div>
            )}

            {!showAllStore && filteredStoreItems.length > ITEMS_PER_PAGE && (
              <div className="flex items-center justify-between pt-2 border-t border-white/[0.08] text-xs text-[#9CA3AF]">
                <span>
                  Page {safePage} of {totalPages} · Showing{' '}
                  {(safePage - 1) * ITEMS_PER_PAGE + 1}–
                  {Math.min(safePage * ITEMS_PER_PAGE, filteredStoreItems.length)} of{' '}
                  {filteredStoreItems.length}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setStorePage((p) => Math.max(1, p - 1))}
                    className="flex items-center gap-1 px-2.5 py-1 bg-[#13161D] border border-white/[0.08] rounded text-[#E5E7EB] disabled:opacity-40 hover:border-white/20"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Prev</span>
                  </button>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setStorePage((p) => Math.min(totalPages, p + 1))}
                    className="flex items-center gap-1 px-2.5 py-1 bg-[#13161D] border border-white/[0.08] rounded text-[#E5E7EB] disabled:opacity-40 hover:border-white/20"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'blueprint' && (
          <div className="max-w-5xl mx-auto space-y-8 pb-8">
            {/* Phase 3 Pure-DSP & Engineering Deliverables */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-semibold text-[#F3F4F6]">
                  01. Pure-DSP Architecture Diagram (4x/8x Oversampling, VCA/Surround & SPSC Telemetry)
                </h2>
                <button
                  type="button"
                  onClick={() => copyBlock('p3-arch', PHASE3_PURE_DSP_ARCHITECTURE)}
                  className="flex items-center gap-1 px-2.5 py-1 text-xs bg-[#181C24] border border-white/[0.08] rounded"
                >
                  {copiedId === 'p3-arch' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedId === 'p3-arch' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="p-4 bg-[#090B0E] border border-white/[0.08] rounded font-mono text-xs text-[#D1D5DB] overflow-x-auto leading-relaxed">
                {PHASE3_PURE_DSP_ARCHITECTURE}
              </pre>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-semibold text-[#F3F4F6]">
                  02. Algorithmic C++20 Blueprints (4x Tape Saturation, Cross-Correlation Phase, SPSC Ring)
                </h2>
                <button
                  type="button"
                  onClick={() => copyBlock('p3-cpp', PHASE3_ALGORITHMIC_CPP_BLUEPRINT)}
                  className="flex items-center gap-1 px-2.5 py-1 text-xs bg-[#181C24] border border-white/[0.08] rounded"
                >
                  {copiedId === 'p3-cpp' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedId === 'p3-cpp' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="p-4 bg-[#090B0E] border border-white/[0.08] rounded font-mono text-xs text-[#E5E7EB] overflow-x-auto leading-relaxed">
                {PHASE3_ALGORITHMIC_CPP_BLUEPRINT}
              </pre>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-semibold text-[#F3F4F6]">
                  03. Scripting API (Lua/JS) & Offline Batch Queue Schema
                </h2>
                <button
                  type="button"
                  onClick={() => copyBlock('p3-json', PHASE3_SCRIPTING_BATCH_SCHEMA)}
                  className="flex items-center gap-1 px-2.5 py-1 text-xs bg-[#181C24] border border-white/[0.08] rounded"
                >
                  {copiedId === 'p3-json' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedId === 'p3-json' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="p-4 bg-[#090B0E] border border-white/[0.08] rounded font-mono text-xs text-[#D1D5DB] overflow-x-auto leading-relaxed">
                {PHASE3_SCRIPTING_BATCH_SCHEMA}
              </pre>
            </div>

            {/* Phase 2 Deliverables */}
            <div className="space-y-3 pt-4 border-t border-white/[0.08]">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-semibold text-[#F3F4F6]">
                  04. Integration Architecture (SMPTE Video, 3D HRTF & Sandboxed VST3)
                </h2>
                <button
                  type="button"
                  onClick={() => copyBlock('p2-arch', PHASE2_INTEGRATION_ARCHITECTURE)}
                  className="flex items-center gap-1 px-2.5 py-1 text-xs bg-[#181C24] border border-white/[0.08] rounded"
                >
                  {copiedId === 'p2-arch' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedId === 'p2-arch' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="p-4 bg-[#090B0E] border border-white/[0.08] rounded font-mono text-xs text-[#D1D5DB] overflow-x-auto leading-relaxed">
                {PHASE2_INTEGRATION_ARCHITECTURE}
              </pre>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-semibold text-[#F3F4F6]">
                  02. Spatial HRTF Binaural & Audio-Video Clock Sync Blueprint (C++20)
                </h2>
                <button
                  type="button"
                  onClick={() => copyBlock('p2-cpp', SPATIAL_VIDEO_CPP_BLUEPRINT)}
                  className="flex items-center gap-1 px-2.5 py-1 text-xs bg-[#181C24] border border-white/[0.08] rounded"
                >
                  {copiedId === 'p2-cpp' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedId === 'p2-cpp' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="p-4 bg-[#090B0E] border border-white/[0.08] rounded font-mono text-xs text-[#E5E7EB] overflow-x-auto leading-relaxed">
                {SPATIAL_VIDEO_CPP_BLUEPRINT}
              </pre>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-semibold text-[#F3F4F6]">
                  03. Plugin Sandboxing & Modular Node Graph Data Model (JSON)
                </h2>
                <button
                  type="button"
                  onClick={() => copyBlock('p2-json', NODE_GRAPH_SANDBOX_JSON)}
                  className="flex items-center gap-1 px-2.5 py-1 text-xs bg-[#181C24] border border-white/[0.08] rounded"
                >
                  {copiedId === 'p2-json' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedId === 'p2-json' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="p-4 bg-[#090B0E] border border-white/[0.08] rounded font-mono text-xs text-[#D1D5DB] overflow-x-auto leading-relaxed">
                {NODE_GRAPH_SANDBOX_JSON}
              </pre>
            </div>

            {/* Original Core DAW Architecture Deliverables */}
            <div className="space-y-3 pt-4 border-t border-white/[0.08]">
              <h2 className="font-display text-base font-semibold text-[#F3F4F6]">
                04. Core DAW System Diagram, Folder Structure & Roadmap
              </h2>
              <pre className="p-4 bg-[#090B0E] border border-white/[0.08] rounded font-mono text-xs text-[#D1D5DB] overflow-x-auto leading-relaxed">
                {SYSTEM_ARCHITECTURE_DIAGRAM}
              </pre>
              <pre className="p-4 bg-[#090B0E] border border-white/[0.08] rounded font-mono text-xs text-[#D1D5DB] overflow-x-auto leading-relaxed">
                {FOLDER_MODULE_STRUCTURE}
              </pre>
              <pre className="p-4 bg-[#090B0E] border border-white/[0.08] rounded font-mono text-xs text-[#E5E7EB] overflow-x-auto leading-relaxed">
                {CPP_DSP_BLUEPRINT}
              </pre>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {IMPLEMENTATION_ROADMAP.map((item) => (
                  <div
                    key={item.phase}
                    className="p-4 bg-[#13161D] border border-white/[0.08] rounded space-y-2"
                  >
                    <div className="flex justify-between text-xs font-mono">
                      <span className="text-[#F59E0B]">{item.phase}</span>
                      <span className="text-[#9CA3AF]">{item.duration}</span>
                    </div>
                    <div className="text-sm font-semibold text-[#F3F4F6]">{item.title}</div>
                    <p className="text-xs text-[#9CA3AF]">{item.focus}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
