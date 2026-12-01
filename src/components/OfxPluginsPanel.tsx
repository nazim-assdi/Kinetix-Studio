import React, { useState } from 'react';
import { AlertTriangle, Blocks, FolderSearch, Loader2, ShieldAlert, TerminalSquare } from 'lucide-react';

type OfxPlugin = {
  identifier: string;
  label: string;
  vendor: string;
  version: { major: number; minor: number; patch: number };
  api: string;
  apiVersion: number;
  contexts: string[];
  pixelFormats: string[];
  trustedByUser: boolean;
};

export const OfxPluginsPanel: React.FC = () => {
  const [loading, setLoading] = useState(false);
  const [plugins, setPlugins] = useState<OfxPlugin[]>([]);
  const [warning, setWarning] = useState('');
  const [error, setError] = useState('');

  const scan = async () => {
    const bridge = window.kinetixDesktop?.scanOpenFxPlugins;
    if (!bridge || loading) {
      if (!bridge) setError('Native OFX scanning is available in a desktop build that includes the native OFX helper.');
      return;
    }
    setLoading(true);
    setError('');
    setWarning('');
    setPlugins([]);
    try {
      const result = await bridge();
      if (result.cancelled) return;
      setPlugins(Array.isArray(result.plugins) ? result.plugins : []);
      setWarning(result.warning || '');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-y-auto p-3 text-[#DDE3EE]">
      <div className="flex items-start gap-3 rounded-lg border border-[#35435A] bg-[#182333] p-3">
        <div className="rounded-md border border-[#4A6386] bg-[#223954] p-2">
          <Blocks className="h-5 w-5 text-[#BBD4FF]" />
        </div>
        <div className="min-w-0">
          <div className="text-[12px] font-semibold text-white">Native OpenFX Host</div>
          <p className="mt-1 text-[10px] leading-4 text-[#9DAEC4]">
            Scans a folder you choose using the isolated C++ OpenFX helper and the official OpenFX HostSupport suites.
          </p>
        </div>
      </div>

      <div className="rounded-lg border border-[#303947] bg-[#151A22] p-3">
        <div className="flex items-center gap-2 text-[11px] font-semibold text-white">
          <ShieldAlert className="h-4 w-4 text-[#E5B46A]" /> Native plug-in security
        </div>
        <p className="mt-1 text-[10px] leading-4 text-[#9AA7B9]">
          An OFX bundle is native code and may execute during discovery. Select only folders from vendors you trust. The helper runs in a separate process; that is not a complete security sandbox.
        </p>
      </div>

      <button
        type="button"
        onClick={() => void scan()}
        disabled={loading}
        className="flex items-center justify-center gap-2 rounded-lg border border-[#56739C] bg-[#294364] px-3 py-2.5 text-[11px] font-semibold text-white hover:bg-[#34547C] disabled:cursor-wait disabled:opacity-50"
      >
        {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FolderSearch className="h-3.5 w-3.5" />}
        {loading ? 'Scanning native plug-ins…' : 'Choose OFX Folder & Scan'}
      </button>

      {error && <div role="alert" className="rounded border border-[#70424A] bg-[#2E2026] p-2 text-[10px] leading-4 text-[#F2B9BE]">{error}</div>}
      {warning && (
        <div className="flex items-start gap-2 rounded border border-[#665331] bg-[#2B2519] p-2 text-[10px] leading-4 text-[#E6CE9E]">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{warning}
        </div>
      )}

      {plugins.length > 0 ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[10px] text-[#A9B6C8]">
            <span>Discovered plug-ins</span><span>{plugins.length}</span>
          </div>
          {plugins.map((plugin) => (
            <div key={plugin.identifier} className="rounded-lg border border-[#303947] bg-[#151A22] p-3">
              <div className="text-[11px] font-semibold text-white">{plugin.label || plugin.identifier}</div>
              <div className="mt-1 break-all font-mono text-[9px] text-[#7F91A9]">{plugin.identifier}</div>
              <div className="mt-2 flex flex-wrap gap-1.5 text-[9px]">
                <span className="rounded bg-[#273142] px-1.5 py-1 text-[#C6D2E5]">v{plugin.version.major}.{plugin.version.minor}.{plugin.version.patch}</span>
                {plugin.contexts.map((context) => <span key={context} className="rounded bg-[#202B3C] px-1.5 py-1 text-[#AFC8ED]">{context}</span>)}
                {plugin.pixelFormats.map((format) => <span key={format} className="rounded bg-[#2B2A25] px-1.5 py-1 text-[#DDC991]">{format}</span>)}
              </div>
            </div>
          ))}
        </div>
      ) : (
        !loading && <div className="rounded-lg border border-dashed border-[#3A4658] p-4 text-center text-[10px] text-[#8291A6]">
          <TerminalSquare className="mx-auto mb-2 h-5 w-5 opacity-60" />
          {warning ? 'No plug-ins returned from the selected folder.' : 'No plug-ins scanned yet.'}
        </div>
      )}

      <p className="mt-auto text-[9px] leading-4 text-[#77869A]">
        This milestone loads bundles and calls OpenFX load/describe/describe-in-context actions. Effect instances, parameter editing, pixel-buffer rendering and GPU suites are not enabled yet. After Effects .aex binaries are not OpenFX plug-ins.
      </p>
    </div>
  );
};
