import React, { useEffect, useRef, useState } from 'react';
import { X, Keyboard, RotateCcw, CircleDot, Search, Download, Upload } from 'lucide-react';
import {
  DEFAULT_SHORTCUT_BINDINGS,
  SHORTCUT_ACTIONS,
  SHORTCUT_DESCRIPTIONS,
  normalizeShortcutBinding,
  shortcutFromKeyboardEvent,
  type ShortcutAction,
  type ShortcutBindings,
} from '../data/keyboardShortcuts';

interface ShortcutsModalProps {
  isOpen: boolean;
  bindings: ShortcutBindings;
  onClose: () => void;
  onChangeBinding: (action: ShortcutAction, binding: string) => void;
  onResetBindings: () => void;
}

const GROUPS: { label: string; actions: ShortcutAction[] }[] = [
  { label: 'Project & Export', actions: ['save', 'openProject', 'newSequence', 'exportVideo', 'exportProject'] },
  { label: 'Playback & Navigation', actions: ['playPause', 'previousFrame', 'nextFrame', 'previousEditPoint', 'nextEditPoint', 'addMarker', 'workAreaIn', 'workAreaOut'] },
  { label: 'Timeline Editing', actions: ['selectAll', 'addEdit', 'addEditAllTracks', 'nudgeSelectedLeft', 'nudgeSelectedRight', 'nudgeSelectedLeft5', 'nudgeSelectedRight5', 'duplicate', 'rippleDelete', 'delete', 'undo', 'redo', 'toggleSnapping'] },
  { label: 'Tools & Layers', actions: ['selectTool', 'razorTool', 'penTool', 'pinTool', 'maskTool', 'textLayer', 'shapeLayer', 'splitSelectedLayers', 'revealAnimatedProperties'] },
  { label: 'Panels & Studios', actions: ['openGraphEditor', 'open3DStudio', 'openEffectsLibrary', 'openTransitionsLibrary', 'openPresetsLibrary', 'openSfxLibrary', 'openColorLibrary', 'openAudioLibrary'] },
];

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({
  isOpen, bindings, onClose, onChangeBinding, onResetBindings,
}) => {
  const [recording, setRecording] = useState<ShortcutAction | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [activeGroup, setActiveGroup] = useState('All');
  const importRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!recording || !isOpen) return;
    const capture = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') {
        setRecording(null);
        setError('');
        return;
      }
      const binding = shortcutFromKeyboardEvent(event);
      if (!binding) return;
      const conflict = SHORTCUT_ACTIONS.find((action) =>
        action !== recording && normalizeShortcutBinding(bindings[action]) === normalizeShortcutBinding(binding)
      );
      if (conflict) {
        setError('Already used by: ' + SHORTCUT_DESCRIPTIONS[conflict]);
        return;
      }
      onChangeBinding(recording, binding);
      setRecording(null);
      setError('');
      setNotice('Shortcut updated and saved on this computer.');
    };
    window.addEventListener('keydown', capture, true);
    return () => window.removeEventListener('keydown', capture, true);
  }, [recording, isOpen, bindings, onChangeBinding]);

  useEffect(() => {
    if (!isOpen) {
      setRecording(null);
      setError('');
      setNotice('');
      setSearch('');
      setActiveGroup('All');
    }
  }, [isOpen]);

  const exportBindings = () => {
    const blob = new Blob([JSON.stringify({ version: 1, app: 'Kinetix Studio', bindings }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'kinetix-keyboard-shortcuts.json';
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice('Shortcut profile exported.');
  };

  const importBindings = async (file?: File) => {
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as { bindings?: Record<string, unknown> } | Record<string, unknown>;
      const source: Record<string, unknown> = 'bindings' in parsed && parsed.bindings && typeof parsed.bindings === 'object'
        ? parsed.bindings as Record<string, unknown>
        : parsed as Record<string, unknown>;
      const candidate: Partial<ShortcutBindings> = {};
      for (const action of SHORTCUT_ACTIONS) {
        const raw = source[action];
        if (typeof raw !== 'string') continue;
        const binding = normalizeShortcutBinding(raw);
        if (binding) candidate[action] = binding;
      }
      const entries = Object.entries(candidate) as [ShortcutAction, string][];
      if (entries.length === 0) throw new Error('No valid shortcut entries were found in this file.');
      const merged = { ...bindings, ...candidate };
      const owners = new Map<string, ShortcutAction>();
      for (const action of SHORTCUT_ACTIONS) {
        const binding = normalizeShortcutBinding(merged[action]);
        const existing = owners.get(binding);
        if (existing) {
          throw new Error('Profile has a shortcut conflict: ' + SHORTCUT_DESCRIPTIONS[action] + ' and ' + SHORTCUT_DESCRIPTIONS[existing] + ' both use ' + binding + '. Resolve the conflict before importing.');
        }
        owners.set(binding, action);
      }
      entries.forEach(([action, binding]) => onChangeBinding(action, binding));
      setNotice(`Imported ${entries.length} shortcut bindings.`);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not import this shortcut profile.');
      setNotice('');
    } finally {
      if (importRef.current) importRef.current.value = '';
    }
  };

  if (!isOpen) return null;
  const query = search.trim().toLowerCase();

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="shortcuts-modal-title"
      className="fixed inset-0 z-[10050] bg-black/70 flex items-center justify-center p-4">
      <div className="w-full max-w-3xl max-h-[86vh] bg-[#181A1F] border border-[#2B303A] rounded-xl shadow-2xl overflow-hidden flex flex-col">
        <div className="px-4 py-3 bg-[#14161A] border-b border-[#2B303A] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Keyboard className="w-4 h-4 text-[#3B82F6] shrink-0" />
            <div className="min-w-0">
              <h2 id="shortcuts-modal-title" className="text-sm font-semibold text-white">Studio Keyboard Shortcuts</h2>
              <p className="text-[10px] text-[#7F8B9C]">Search, remap, import or export a complete shortcut profile</p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <input ref={importRef} type="file" accept="application/json,.json" className="hidden"
              onChange={(event) => void importBindings(event.target.files?.[0])} />
            <button type="button" onClick={() => importRef.current?.click()} title="Import shortcut JSON"
              className="p-1.5 rounded text-[#9BA1AD] hover:text-white hover:bg-[#232730]"><Upload className="w-4 h-4" /></button>
            <button type="button" onClick={exportBindings} title="Export shortcut JSON"
              className="p-1.5 rounded text-[#9BA1AD] hover:text-white hover:bg-[#232730]"><Download className="w-4 h-4" /></button>
            <button type="button" onClick={() => { onResetBindings(); setRecording(null); setError(''); setNotice('Default shortcuts restored.'); }}
              title="Restore default shortcuts" aria-label="Restore default shortcuts"
              className="p-1.5 rounded text-[#9BA1AD] hover:text-white hover:bg-[#232730]"><RotateCcw className="w-4 h-4" /></button>
            <button type="button" onClick={onClose} aria-label="Close Shortcuts"
              className="p-1.5 rounded text-[#9BA1AD] hover:text-white hover:bg-[#232730]"><X className="w-4 h-4" /></button>
          </div>
        </div>
        <div className="space-y-3 overflow-y-auto p-3">
          <div className="flex flex-wrap gap-2">
            <div className="relative min-w-[180px] flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#74849A]" />
              <input value={search} onChange={(event) => setSearch(event.target.value)}
                placeholder="Search action or shortcut..." aria-label="Search keyboard shortcuts"
                className="w-full rounded border border-[#344255] bg-[#101720] py-2 pl-8 pr-2 text-[10px] text-white outline-none focus:border-[#60A5FA]" />
            </div>
            <select value={activeGroup} onChange={(event) => setActiveGroup(event.target.value)} aria-label="Filter shortcut category"
              className="rounded border border-[#344255] bg-[#101720] px-2 py-2 text-[10px] text-white">
              <option value="All">All Categories</option>
              {GROUPS.map((group) => <option key={group.label} value={group.label}>{group.label}</option>)}
            </select>
          </div>

          {GROUPS.filter((group) => activeGroup === 'All' || activeGroup === group.label).map((group) => {
            const actions = group.actions.filter((action) =>
              !query || [SHORTCUT_DESCRIPTIONS[action], action, bindings[action]].join(' ').toLowerCase().includes(query)
            );
            if (actions.length === 0) return null;
            return (
              <section key={group.label} className="space-y-1.5">
                <h3 className="px-1 text-[9px] font-bold uppercase tracking-[0.14em] text-[#7E91AA]">{group.label}</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {actions.map((action) => {
                    const active = recording === action;
                    return (
                      <div key={action} className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 ${active ? 'border-[#8B5CF6] bg-[#211A32]' : 'border-[#2A3039] bg-[#14181F]'}`}>
                        <span className="min-w-0 flex-1 text-[10px] leading-4 text-[#C8CDD6]">{SHORTCUT_DESCRIPTIONS[action]}</span>
                        <button type="button" onClick={() => { setRecording(active ? null : action); setError(''); setNotice(''); }}
                          aria-pressed={active} title={active ? 'Press a new shortcut or Escape to cancel' : 'Change keyboard shortcut'}
                          className={`flex min-w-[94px] items-center justify-center gap-1 rounded border px-2 py-1.5 font-mono text-[10px] font-semibold transition-colors ${active ? 'border-[#8B5CF6] bg-[#39275B] text-white' : 'border-[#39465A] bg-[#111720] text-[#9FC8F5] hover:bg-[#202D3E]'}`}>
                          {active ? <><CircleDot className="h-3 w-3 animate-pulse" /> Press key…</> : (bindings[action] || DEFAULT_SHORTCUT_BINDINGS[action])}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
          {notice && <p className="rounded border border-[#315D4B] bg-[#14251F] px-3 py-2 text-[10px] text-[#A7D7BE]" role="status">{notice}</p>}
          {error && <p className="rounded border border-[#6B4141] bg-[#2B1D22] px-3 py-2 text-[10px] text-[#FCA5A5]" role="alert">{error}</p>}
          <p className="text-[9px] leading-4 text-[#718096]">Escape cancels recording. Duplicate combinations are rejected. Profiles are JSON files and can be moved between computers.</p>
        </div>
      </div>
    </div>
  );
};
