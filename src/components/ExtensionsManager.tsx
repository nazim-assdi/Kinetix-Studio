import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, FolderOpen, Info, PackagePlus, Play, Power, Puzzle, RefreshCw, ShieldCheck, Trash2, X } from 'lucide-react';
import type { KinetixExtensionPanelPayload, KinetixInstalledExtension } from '../types/desktop';

export type ExtensionApiAction = 'project.getInfo' | 'timeline.getState' | 'timeline.seek' | 'layer.add' | 'ui.notify';

interface ExtensionsManagerProps {
  onClose: () => void;
  onApiCall: (action: ExtensionApiAction, args: unknown[]) => Promise<unknown>;
  startWithInstall?: boolean;
}

const PERMISSIONS: Record<string, { label: string; detail: string }> = {
  'project:read': { label: 'Read project details', detail: 'Project name, dimensions and frame rate' },
  'timeline:read': { label: 'Read timeline state', detail: 'Playhead, tracks and selected clip summary' },
  'timeline:seek': { label: 'Move playhead', detail: 'Seek to a requested timeline time' },
  'layer:create': { label: 'Create layers', detail: 'Text, shape, solid, camera, light or null layers' },
  'ui:notify': { label: 'Show notifications', detail: 'Display a short message in Kinetix' },
};

const ACTION_PERMISSION: Record<ExtensionApiAction, string> = {
  'project.getInfo': 'project:read',
  'timeline.getState': 'timeline:read',
  'timeline.seek': 'timeline:seek',
  'layer.add': 'layer:create',
  'ui.notify': 'ui:notify',
};

function buildExtensionDocument(payload: KinetixExtensionPanelPayload): string {
  const permissions = JSON.stringify(payload.permissions).replace(/</g, '\\u003c');
  const bootstrap = '<script>(()=>{' +
    'const pending=new Map();let sequence=0;' +
    'const call=(action,...args)=>new Promise((resolve,reject)=>{' +
    'const requestId="kx-"+(++sequence);pending.set(requestId,{resolve,reject});' +
    'parent.postMessage({type:"KINETIX_EXTENSION_CALL",requestId,action,args},"*");' +
    'setTimeout(()=>{const item=pending.get(requestId);if(item){pending.delete(requestId);reject(new Error("Kinetix host request timed out."));}},15000);});' +
    'window.addEventListener("message",event=>{const data=event.data;if(!data||data.type!=="KINETIX_EXTENSION_RESULT"||typeof data.requestId!=="string")return;const item=pending.get(data.requestId);if(!item)return;pending.delete(data.requestId);if(data.ok)item.resolve(data.result);else item.reject(new Error(String(data.error||"Host request denied.")));});' +
    'window.kinetix=Object.freeze({version:"1.0",grantedPermissions:Object.freeze(' + permissions + '),request:call,' +
    'project:Object.freeze({getInfo:()=>call("project.getInfo")}),timeline:Object.freeze({getState:()=>call("timeline.getState"),seek:seconds=>call("timeline.seek",seconds)}),' +
    'layers:Object.freeze({add:kind=>call("layer.add",kind||"text")}),ui:Object.freeze({notify:message=>call("ui.notify",String(message||""))})});' +
    'window.dispatchEvent(new CustomEvent("kinetix-extension-ready"));})();</script>';
  const csp = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\' \'unsafe-eval\' data: blob:; style-src \'unsafe-inline\' data:; img-src data: blob:; font-src data: blob:; media-src data: blob:; connect-src \'none\'; object-src \'none\'; frame-src \'none\'; form-action \'none\'; base-uri \'none\'">';
  const html = payload.html.replace(/<base\b[^>]*>/gi, '').replace(/<meta\b[^>]*http-equiv\s*=\s*["']?Content-Security-Policy["']?[^>]*>/gi, '');
  const additions = csp + bootstrap;
  return /<head\b[^>]*>/i.test(html)
    ? html.replace(/<head\b[^>]*>/i, (head) => head + additions)
    : '<!doctype html><html><head>' + additions + '</head><body>' + html + '</body></html>';
}

export const ExtensionsManager: React.FC<ExtensionsManagerProps> = ({ onClose, onApiCall, startWithInstall = false }) => {
  const [extensions, setExtensions] = useState<KinetixInstalledExtension[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [activePanel, setActivePanel] = useState<KinetixExtensionPanelPayload | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const panelFrameRef = useRef<HTMLIFrameElement>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      if (!window.kinetixDesktop) throw new Error('Extension installation is available in the Kinetix desktop app.');
      setExtensions(await window.kinetixDesktop.listExtensions());
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not read extensions.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const install = async () => {
    if (!window.kinetixDesktop) { setError('Install extensions from the Kinetix desktop app.'); return; }
    setInstalling(true); setError(''); setNotice('');
    try {
      const result = await window.kinetixDesktop.installExtension();
      if (result) {
        await refresh();
        setExpandedId(result.id);
        setNotice(result.host === 'kinetix'
          ? 'Package imported safely. Review permissions before enabling it.'
          : 'Adobe package detected and inventoried. Adobe host APIs are not available in Kinetix.');
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Extension installation failed.');
    } finally {
      setInstalling(false);
    }
  };

  useEffect(() => {
    if (startWithInstall) void install();
  }, [startWithInstall]);

  const updateRecord = (record: KinetixInstalledExtension) =>
    setExtensions((previous) => previous.map((item) => item.id === record.id ? record : item));

  const setEnabled = async (extension: KinetixInstalledExtension, enabled: boolean) => {
    if (!window.kinetixDesktop) return;
    setBusyId(extension.id); setError('');
    try {
      updateRecord(await window.kinetixDesktop.setExtensionState({
        id: extension.id, enabled, grantedPermissions: extension.grantedPermissions,
      }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update extension state.');
    } finally { setBusyId(null); }
  };

  const togglePermission = async (extension: KinetixInstalledExtension, permission: string) => {
    if (!window.kinetixDesktop || !extension.requestedPermissions.includes(permission)) return;
    const granted = extension.grantedPermissions.includes(permission)
      ? extension.grantedPermissions.filter((item) => item !== permission)
      : [...extension.grantedPermissions, permission];
    setBusyId(extension.id); setError('');
    try {
      updateRecord(await window.kinetixDesktop.setExtensionState({
        id: extension.id, enabled: extension.enabled, grantedPermissions: granted,
      }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update permissions.');
    } finally { setBusyId(null); }
  };

  const remove = async (extension: KinetixInstalledExtension) => {
    if (!window.kinetixDesktop || !window.confirm('Remove "' + extension.name + '" and its installed files?')) return;
    setBusyId(extension.id); setError('');
    try {
      await window.kinetixDesktop.removeExtension(extension.id);
      setExtensions((previous) => previous.filter((item) => item.id !== extension.id));
      if (activePanel?.id === extension.id) setActivePanel(null);
      setNotice(extension.name + ' was removed.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not remove extension.');
    } finally { setBusyId(null); }
  };

  const launch = async (extension: KinetixInstalledExtension) => {
    if (!window.kinetixDesktop) return;
    setBusyId(extension.id); setError('');
    try { setActivePanel(await window.kinetixDesktop.loadExtensionPanel(extension.id)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not launch extension panel.'); }
    finally { setBusyId(null); }
  };

  useEffect(() => {
    if (!activePanel) return;
    const listener = async (event: MessageEvent) => {
      if (event.source !== panelFrameRef.current?.contentWindow) return;
      const data = event.data as { type?: string; requestId?: string; action?: string; args?: unknown[] } | null;
      if (!data || data.type !== 'KINETIX_EXTENSION_CALL' || typeof data.requestId !== 'string') return;
      const action = data.action as ExtensionApiAction;
      const permission = ACTION_PERMISSION[action];
      const extension = extensions.find((item) => item.id === activePanel.id);
      const frame = panelFrameRef.current?.contentWindow;
      const reply = (ok: boolean, result?: unknown, message?: string) => frame?.postMessage({
        type: 'KINETIX_EXTENSION_RESULT',
        requestId: data.requestId,
        ok,
        ...(ok ? { result } : { error: message || 'Request denied.' }),
      }, '*');
      if (!extension?.enabled || !permission ||
          !extension.grantedPermissions.includes(permission) ||
          !activePanel.permissions.includes(permission)) {
        reply(false, undefined, 'This extension has not been granted the required permission.');
        return;
      }
      try { reply(true, await onApiCall(action, Array.isArray(data.args) ? data.args.slice(0, 4) : [])); }
      catch (cause) { reply(false, undefined, cause instanceof Error ? cause.message : 'Host request failed.'); }
    };
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  }, [activePanel, extensions, onApiCall]);

  const nativeCount = extensions.filter((item) => item.host === 'kinetix').length;
  const adobeCount = extensions.length - nativeCount;

  return (
    <div className="fixed inset-0 z-[500] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Extensions Manager">
      <div className="flex h-[min(780px,92vh)] w-[min(1180px,96vw)] overflow-hidden rounded-xl border border-[#343E4D] bg-[#141820] shadow-2xl">
        <aside className="flex w-60 shrink-0 flex-col border-r border-[#2B3442] bg-[#11151C] p-4">
          <div className="mb-6 flex items-center gap-2">
            <div className="rounded-lg border border-[#3A4C68] bg-[#1A2B42] p-2 text-[#9BC4F4]"><Puzzle className="h-5 w-5" /></div>
            <div><div className="text-sm font-semibold text-[#EAF1FA]">Extensions</div><div className="text-[10px] text-[#8090A5]">Kinetix Extension Hub</div></div>
          </div>
          <div className="rounded-lg border border-[#2A394B] bg-[#172130] p-3">
            <div className="text-[10px] uppercase tracking-wider text-[#8EA4BE]">Installed</div>
            <div className="mt-1 flex items-baseline gap-2"><span className="text-2xl font-semibold tabular-nums text-white">{extensions.length}</span><span className="text-[10px] text-[#8795A8]">extensions</span></div>
            <div className="mt-2 flex flex-wrap gap-1.5 text-[9px]"><span className="rounded bg-[#173B37] px-2 py-1 text-[#8BE0CC]">{nativeCount} Kinetix</span><span className="rounded bg-[#3A3020] px-2 py-1 text-[#F1CC85]">{adobeCount} Adobe detected</span></div>
          </div>
          <div className="mt-5 rounded-md bg-[#243349] px-3 py-2 text-xs font-semibold text-[#DBEAFE]">Installed Extensions</div>
          <div className="mt-auto rounded-lg border border-[#384352] bg-[#191F29] p-3 text-[10px] leading-relaxed text-[#9CAABD]">
            <ShieldCheck className="mb-2 h-4 w-4 text-[#6FCBB5]" />
            Panels run in a restricted sandbox. Network and native-code access are not granted.
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-14 shrink-0 items-center justify-between border-b border-[#2B3442] px-5">
            <div><h2 className="text-sm font-semibold text-[#ECF2FA]">Installed Extensions</h2><p className="text-[10px] text-[#8392A5]">Install, inspect, grant permissions and launch panels</p></div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => void refresh()} disabled={loading} title="Refresh extensions" className="rounded-md border border-[#344153] p-2 text-[#B7C5D8] hover:bg-[#242D3A] disabled:opacity-40"><RefreshCw className={'h-3.5 w-3.5 ' + (loading ? 'animate-spin' : '')} /></button>
              <button type="button" onClick={() => void install()} disabled={installing} className="flex items-center gap-2 rounded-md border border-[#416D9B] bg-[#25476B] px-3 py-2 text-xs font-semibold text-white hover:bg-[#315B86] disabled:opacity-50"><PackagePlus className="h-3.5 w-3.5" />{installing ? 'Importing…' : 'Install Extension'}</button>
              <button type="button" onClick={onClose} aria-label="Close Extensions Manager" className="rounded-md p-2 text-[#9AA8BA] hover:bg-[#2A3442] hover:text-white"><X className="h-4 w-4" /></button>
            </div>
          </header>

          {(error || notice) && <div className={'mx-5 mt-4 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ' + (error ? 'border-[#76434A] bg-[#321F27] text-[#FFB9B9]' : 'border-[#315C50] bg-[#17312D] text-[#A8E5D6]')}>
            {error ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> : <Check className="mt-0.5 h-4 w-4 shrink-0" />}
            <span>{error || notice}</span><button type="button" className="ml-auto opacity-70 hover:opacity-100" onClick={() => { setError(''); setNotice(''); }}><X className="h-3.5 w-3.5" /></button>
          </div>}

          <div className="min-h-0 flex-1 overflow-y-auto p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#8493A7]"><span>Installer types: .KXP · .ZIP · .CCX · .ZXP</span><span>Adobe packages are detected separately</span></div>
            {loading ? (
              <div className="flex h-40 items-center justify-center gap-2 text-xs text-[#91A0B4]"><RefreshCw className="h-4 w-4 animate-spin" />Loading extensions…</div>
            ) : extensions.length === 0 ? (
              <div className="flex min-h-64 flex-col items-center justify-center rounded-xl border border-dashed border-[#3A4657] bg-[#171D26] px-8 text-center">
                <div className="rounded-full border border-[#354B64] bg-[#1D2D41] p-4 text-[#91BCEB]"><Puzzle className="h-7 w-7" /></div>
                <h3 className="mt-4 text-sm font-semibold text-[#E5EDF8]">No extensions installed</h3>
                <p className="mt-2 max-w-md text-xs leading-relaxed text-[#8796A9]">Install a Kinetix .kxp panel package or import an Adobe .ccx / .zxp package to inspect its manifest and compatibility.</p>
                <button type="button" onClick={() => void install()} className="mt-4 flex items-center gap-2 rounded-md border border-[#416D9B] bg-[#25476B] px-3 py-2 text-xs font-semibold text-white hover:bg-[#315B86]"><FolderOpen className="h-3.5 w-3.5" />Browse Extension Package</button>
              </div>
            ) : (
              <div className="space-y-3">
                {extensions.map((extension) => {
                  const expanded = expandedId === extension.id;
                  const isAdobe = extension.host !== 'kinetix';
                  return (
                    <article key={extension.id} className="overflow-hidden rounded-xl border border-[#303C4D] bg-[#1A202A]">
                      <div className="flex items-center gap-3 p-4">
                        <div className={'rounded-lg border p-2.5 ' + (isAdobe ? 'border-[#6A5635] bg-[#30281C] text-[#E7BE78]' : 'border-[#3A5874] bg-[#1C3045] text-[#94C5F2]')}><Puzzle className="h-5 w-5" /></div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2"><h3 className="truncate text-sm font-semibold text-[#E7EEF8]">{extension.name}</h3><span className="rounded bg-[#252F3D] px-1.5 py-0.5 text-[9px] text-[#9AABC0]">v{extension.version}</span><span className={'rounded px-1.5 py-0.5 text-[9px] ' + (isAdobe ? 'bg-[#40331F] text-[#E9C987]' : extension.enabled ? 'bg-[#153D36] text-[#8BE0CC]' : 'bg-[#303947] text-[#A7B4C5]')}>{isAdobe ? extension.host.toUpperCase() : extension.enabled ? 'ENABLED' : 'DISABLED'}</span></div>
                          <p className="mt-1 truncate text-[10px] text-[#8D9BAE]">{extension.author} · {extension.sourceFormat.toUpperCase()}{extension.hostApps.length ? ' · ' + extension.hostApps.join(' / ') : ''}</p>
                        </div>
                        {!isAdobe && <button type="button" onClick={() => void setEnabled(extension, !extension.enabled)} disabled={busyId === extension.id} aria-label={extension.enabled ? 'Disable ' + extension.name : 'Enable ' + extension.name} className={'rounded-md border p-2 ' + (extension.enabled ? 'border-[#27695D] bg-[#173E36] text-[#95E5D2]' : 'border-[#3B4656] bg-[#232B37] text-[#AAB8C9]')}>{busyId === extension.id ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Power className="h-4 w-4" />}</button>}
                        <button type="button" onClick={() => setExpandedId(expanded ? null : extension.id)} aria-expanded={expanded} className="rounded-md p-2 text-[#95A5B9] hover:bg-[#2A3442]"><ChevronDown className={'h-4 w-4 transition-transform ' + (expanded ? 'rotate-180' : '')} /></button>
                        <button type="button" onClick={() => void remove(extension)} disabled={busyId === extension.id} title="Remove extension" className="rounded-md p-2 text-[#D58F94] hover:bg-[#46282F] disabled:opacity-40"><Trash2 className="h-4 w-4" /></button>
                      </div>
                      {expanded && <div className="border-t border-[#303C4D] bg-[#151B24] p-4">
                        <p className="text-xs leading-relaxed text-[#A5B2C3]">{extension.description || 'No description supplied.'}</p>
                        <div className="mt-3 rounded-lg border border-[#3A4656] bg-[#1B2531] p-3"><div className="flex items-center gap-2 text-[10px] font-semibold text-[#CAD7E7]"><Info className="h-3.5 w-3.5 text-[#8DBBE8]" />Compatibility</div><p className="mt-1 text-[10px] leading-relaxed text-[#9BAABD]">{extension.compatibilityNote}</p></div>
                        {!isAdobe && <div className="mt-3">
                          <div className="mb-2 flex items-center justify-between"><div className="text-[10px] font-semibold text-[#CAD7E7]">Requested permissions</div><div className="text-[9px] text-[#8595A9]">{extension.grantedPermissions.length} / {extension.requestedPermissions.length} granted</div></div>
                          {extension.requestedPermissions.length === 0 ? <p className="text-[10px] text-[#8292A7]">This panel has not requested host permissions.</p> : <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                            {extension.requestedPermissions.map((permission) => <label key={permission} className="flex cursor-pointer items-start gap-2 rounded-lg border border-[#303C4D] bg-[#1B222D] p-2.5">
                              <input type="checkbox" checked={extension.grantedPermissions.includes(permission)} disabled={busyId === extension.id} onChange={() => void togglePermission(extension, permission)} className="mt-0.5 accent-[#60A5FA]" />
                              <span><span className="block text-[10px] font-semibold text-[#CAD7E7]">{PERMISSIONS[permission]?.label ?? permission}</span><span className="mt-0.5 block text-[9px] text-[#8797AA]">{PERMISSIONS[permission]?.detail ?? permission}</span></span>
                            </label>)}
                          </div>}
                          <div className="mt-3 flex justify-end"><button type="button" onClick={() => void launch(extension)} disabled={!extension.enabled || busyId === extension.id} className="flex items-center gap-2 rounded-md border border-[#426D99] bg-[#25476B] px-3 py-2 text-xs font-semibold text-white hover:bg-[#315B86] disabled:cursor-not-allowed disabled:opacity-40"><Play className="h-3.5 w-3.5" />Launch Panel</button></div>
                        </div>}
                        {isAdobe && <div className="mt-3 flex items-start gap-2 rounded-lg border border-[#72552D] bg-[#2D261B] p-3 text-[10px] leading-relaxed text-[#E6C98F]"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />Manifest recognised, but this is not a full Adobe runtime. UXP and CEP extensions depend on host-specific Premiere Pro or After Effects APIs, event models and permissions that Kinetix does not emulate.</div>}
                      </div>}
                    </article>
                  );
                })}
              </div>
            )}
            <div className="mt-5 rounded-lg border border-[#384454] bg-[#181F29] p-3 text-[10px] leading-relaxed text-[#9BAABD]"><div className="mb-1 flex items-center gap-2 font-semibold text-[#CAD7E7]"><ShieldCheck className="h-3.5 w-3.5 text-[#79C9B7]" />Extension sandbox</div>Kinetix panels have no direct Node.js access, no automatic network access and no unrestricted filesystem access. Only host permissions selected above are exposed through the Kinetix Extension API.</div>
          </div>
        </div>
      </div>

      {activePanel && <div className="fixed inset-0 z-[520] flex items-center justify-center bg-black/75 p-5">
        <div className="flex h-[min(820px,94vh)] w-[min(1120px,96vw)] flex-col overflow-hidden rounded-xl border border-[#3A4657] bg-[#141A23] shadow-2xl">
          <header className="flex h-12 shrink-0 items-center justify-between border-b border-[#303B4A] px-4"><div className="flex items-center gap-2 text-xs font-semibold text-[#E4EDF8]"><Puzzle className="h-4 w-4 text-[#93C5FD]" />{activePanel.name}</div><button type="button" onClick={() => setActivePanel(null)} className="rounded p-1.5 text-[#9AA8BA] hover:bg-[#2A3442] hover:text-white" aria-label="Close extension panel"><X className="h-4 w-4" /></button></header>
          <iframe ref={panelFrameRef} title={activePanel.name} sandbox="allow-scripts allow-forms allow-downloads" referrerPolicy="no-referrer" srcDoc={buildExtensionDocument(activePanel)} className="min-h-0 flex-1 border-0 bg-[#11151C]" />
        </div>
      </div>}
    </div>
  );
};
