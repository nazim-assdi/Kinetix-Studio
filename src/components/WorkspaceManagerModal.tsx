import React, { useRef, useState } from 'react';
import { Download, LayoutDashboard, Plus, Trash2, Upload, X } from 'lucide-react';
import type { LeftDockTab, ViewLayoutMode, WorkspacePreset } from '../types/editor';

export interface SavedWorkspaceProfile {
  id: string;
  name: string;
  workspace: WorkspacePreset;
  leftTab: LeftDockTab;
  viewLayout: ViewLayoutMode;
  panelLayout: Record<string, { x: number; y: number; w: number; h: number }>;
}

interface CurrentWorkspaceState {
  workspace: WorkspacePreset;
  leftTab: LeftDockTab;
  viewLayout: ViewLayoutMode;
  panelLayout: Record<string, { x: number; y: number; w: number; h: number }>;
}

interface WorkspaceManagerModalProps {
  isOpen: boolean;
  current: CurrentWorkspaceState;
  profiles: SavedWorkspaceProfile[];
  onSave: (name: string) => void;
  onApply: (profile: SavedWorkspaceProfile) => void;
  onDelete: (id: string) => void;
  onImport: (profiles: SavedWorkspaceProfile[]) => void;
  onClose: () => void;
}

const isProfile = (value: unknown): value is SavedWorkspaceProfile => {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<SavedWorkspaceProfile>;
  const workspaceValues: WorkspacePreset[] = ['compositing', 'media', 'cut', 'editing', 'color', 'motion3d', 'fusion', 'fairlight'];
  const viewValues: ViewLayoutMode[] = ['1-view', '2-views-h', '2-views-v', '4-views'];
  const dockValues: LeftDockTab[] = ['bin', 'source', 'fonts', 'effects', 'packs', 'sfx', 'transitions', 'color', 'audio', 'fusion', 'tracker', 'remove', 'backup', 'captions', 'studio', 'ai'];
  const panel = item.panelLayout as Record<string, unknown> | undefined;
  const requiredPanels = ['controls', 'project', 'preview', 'timeline'];
  const validPanels = Boolean(panel && requiredPanels.every((id) => {
    const rect = panel[id] as { x?: unknown; y?: unknown; w?: unknown; h?: unknown } | undefined;
    return Boolean(rect && [rect.x, rect.y, rect.w, rect.h].every((number) => typeof number === 'number' && Number.isFinite(number)) &&
      (rect.w as number) >= 240 && (rect.h as number) >= 170);
  }));
  return typeof item.id === 'string' && typeof item.name === 'string' && item.name.trim().length > 0 &&
    workspaceValues.includes(item.workspace as WorkspacePreset) &&
    dockValues.includes(item.leftTab as LeftDockTab) && viewValues.includes(item.viewLayout as ViewLayoutMode) &&
    validPanels;
};

export const WorkspaceManagerModal: React.FC<WorkspaceManagerModalProps> = ({
  isOpen, current, profiles, onSave, onApply, onDelete, onImport, onClose,
}) => {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const importRef = useRef<HTMLInputElement>(null);

  const exportProfiles = () => {
    const blob = new Blob([JSON.stringify({ version: 1, app: 'Kinetix Studio', profiles }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'kinetix-workspace-profiles.json';
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice('Workspace profiles exported.');
  };

  const importProfiles = async (file?: File) => {
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as { profiles?: unknown } | unknown[];
      const source = Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' && 'profiles' in parsed ? parsed.profiles : [];
      if (!Array.isArray(source)) throw new Error('The selected file does not contain a workspace profile list.');
      const valid = source.filter(isProfile);
      if (valid.length === 0) throw new Error('No valid Kinetix workspace profiles were found.');
      onImport(valid);
      setNotice(`Imported ${valid.length} workspace profile(s).`);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Workspace import failed.');
      setNotice('');
    } finally {
      if (importRef.current) importRef.current.value = '';
    }
  };

  if (!isOpen) return null;

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="workspace-manager-title"
      className="fixed inset-0 z-[10060] flex items-center justify-center bg-black/75 p-4">
      <div className="flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[#303A49] bg-[#171C24] shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-[#2B303A] bg-[#121720] px-4 py-3">
          <div className="flex items-center gap-2">
            <LayoutDashboard className="h-4 w-4 text-[#93C5FD]" />
            <div>
              <h2 id="workspace-manager-title" className="text-sm font-semibold text-white">Custom Workspace Manager</h2>
              <p className="text-[10px] text-[#8392A5]">Save panel geometry, active studio tab and viewer layout on this PC</p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <input ref={importRef} type="file" accept=".json,application/json" className="hidden"
              onChange={(event) => void importProfiles(event.target.files?.[0])} />
            <button type="button" onClick={() => importRef.current?.click()} title="Import workspace profiles"
              className="rounded p-1.5 text-[#93A5BC] hover:bg-[#273140] hover:text-white"><Upload className="h-4 w-4" /></button>
            <button type="button" onClick={exportProfiles} title="Export workspace profiles"
              className="rounded p-1.5 text-[#93A5BC] hover:bg-[#273140] hover:text-white"><Download className="h-4 w-4" /></button>
            <button type="button" onClick={onClose} aria-label="Close workspace manager"
              className="rounded p-1.5 text-[#93A5BC] hover:bg-[#273140] hover:text-white"><X className="h-4 w-4" /></button>
          </div>
        </div>
        <div className="space-y-3 overflow-y-auto p-4">
          <div className="rounded-lg border border-[#344255] bg-[#101720] p-3">
            <div className="mb-2 text-[10px] font-semibold text-[#D4E2F3]">Current Layout Snapshot</div>
            <div className="grid grid-cols-3 gap-2 text-[9px] text-[#91A1B6]">
              <div><div className="text-[#667A93]">Workspace</div><div className="mt-0.5 font-semibold text-[#DCE8F7]">{current.workspace}</div></div>
              <div><div className="text-[#667A93]">Active Dock</div><div className="mt-0.5 font-semibold text-[#DCE8F7]">{current.leftTab}</div></div>
              <div><div className="text-[#667A93]">Viewer Layout</div><div className="mt-0.5 font-semibold text-[#DCE8F7]">{current.viewLayout}</div></div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <input value={name} onChange={(event) => setName(event.target.value)} maxLength={48}
                placeholder="Name this workspace..." aria-label="Custom workspace name"
                className="min-w-[160px] flex-1 rounded border border-[#344255] bg-[#0A1018] px-2.5 py-2 text-[10px] text-white outline-none focus:border-[#60A5FA]" />
              <button type="button" onClick={() => { onSave(name); setName(''); setNotice('Workspace layout saved.'); setError(''); }}
                disabled={!name.trim()} className="flex items-center gap-1 rounded bg-[#2563EB] px-3 py-2 text-[10px] font-semibold text-white disabled:opacity-40">
                <Plus className="h-3 w-3" /> Save Current Layout
              </button>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#8EA2BC]">Saved Workspaces</span>
            <span className="text-[9px] text-[#72849B]">{profiles.length} profiles</span>
          </div>
          {profiles.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#3B4657] p-6 text-center text-[10px] text-[#8393A8]">No custom workspace profiles yet. Save your current layout to create one.</div>
          ) : profiles.map((profile) => (
            <div key={profile.id} className="flex items-center gap-2 rounded-lg border border-[#2D3A49] bg-[#111923] p-2.5">
              <div className="min-w-0 flex-1">
                <div className="truncate text-[10px] font-semibold text-[#E0EAF6]">{profile.name}</div>
                <div className="mt-0.5 truncate text-[9px] text-[#788BA3]">{profile.workspace} · {profile.leftTab} · {profile.viewLayout}</div>
              </div>
              <button type="button" onClick={() => onApply(profile)}
                className="rounded border border-[#375A80] bg-[#1B2E43] px-3 py-1.5 text-[9px] font-semibold text-[#C7DFFF] hover:bg-[#264666]">Load</button>
              <button type="button" onClick={() => onDelete(profile.id)} aria-label={`Delete ${profile.name}`}
                className="rounded border border-[#49343A] bg-[#281C22] p-1.5 text-[#E5A5AF] hover:bg-[#3C242D]"><Trash2 className="h-3 w-3" /></button>
            </div>
          ))}
          {notice && <p role="status" className="rounded border border-[#315D4B] bg-[#14251F] px-3 py-2 text-[10px] text-[#A7D7BE]">{notice}</p>}
          {error && <p role="alert" className="rounded border border-[#6B4141] bg-[#2B1D22] px-3 py-2 text-[10px] text-[#FCA5A5]">{error}</p>}
        </div>
      </div>
    </div>
  );
};
