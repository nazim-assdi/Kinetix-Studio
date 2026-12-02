import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Blocks, Check, FolderSearch, ImagePlus, Loader2, ShieldAlert, TerminalSquare } from 'lucide-react';
import type { TimelineClip } from '../types/editor';

type OfxPlugin = {
  identifier: string;
  label: string;
  vendor: string;
  version: { major: number; minor: number; patch: number };
  api: string;
  apiVersion: number;
  contexts: string[];
  pixelFormats: string[];
  parameters?: Array<{
    id: string;
    label: string;
    type: string;
    defaultValue: number;
    defaultValues?: number[];
    dimension?: number;
    min: number;
    max: number;
    step: number;
  }>;
  parametersByContext?: Record<string, Array<{
    id: string;
    label: string;
    type: string;
    defaultValue: number;
    defaultValues?: number[];
    dimension?: number;
    min: number;
    max: number;
    step: number;
  }>>;
  trustedByUser: boolean;
};

const SUPPORTED_NATIVE_CONTEXTS = [
  'OfxImageEffectContextFilter',
  'OfxImageEffectContextGenerator',
  'OfxImageEffectContextTransition',
  'OfxImageEffectContextGeneral',
] as const;

function getSupportedNativeContexts(contexts: string[]): string[] {
  return SUPPORTED_NATIVE_CONTEXTS.filter((context) =>
    contexts.some((candidate) => candidate === context || candidate.toLowerCase() === context.replace('OfxImageEffectContext', '').toLowerCase())
  );
}

function supportsFilterContext(contexts: string[]): boolean {
  return getSupportedNativeContexts(contexts).includes('OfxImageEffectContextFilter');
}

function formatContext(context: string): string {
  return context.replace(/^OfxImageEffectContext/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
}

function parametersForContext(plugin: OfxPlugin | undefined, context: string): OfxPlugin['parameters'] {
  return plugin?.parametersByContext?.[context] ?? plugin?.parameters;
}

function getDefaultOfxParameterValues(parameters: OfxPlugin['parameters']): Record<string, number | number[]> {
  return Object.fromEntries((parameters ?? []).map((parameter) => {
    const dimension = parameter.dimension ?? parameter.defaultValues?.length ?? 1;
    return [
      parameter.id,
      dimension > 1
        ? (parameter.defaultValues ?? Array.from({ length: dimension }, () => parameter.defaultValue)).slice(0, 4)
        : parameter.defaultValue,
    ];
  }));
}


interface OfxPluginsPanelProps {
  selectedClip: TimelineClip | null;
  sourceUrl?: string;
  onApplyToClip: (clipId: string, rendered: {
    identifier: string;
    label: string;
    width: number;
    height: number;
    rgba: ArrayBuffer;
  }) => void | Promise<void>;
  onAddToTimeline: (clipId: string, plugin: {
    identifier: string;
    label: string;
    context: string;
    parameters?: OfxPlugin['parameters'];
  }) => void;
}

export const OfxPluginsPanel: React.FC<OfxPluginsPanelProps> = ({
  selectedClip,
  sourceUrl,
  onApplyToClip,
  onAddToTimeline,
}) => {
  const [loading, setLoading] = useState(false);
  const [plugins, setPlugins] = useState<OfxPlugin[]>([]);
  const [contextSelections, setContextSelections] = useState<Record<string, string>>({});
  const [warning, setWarning] = useState('');
  const [error, setError] = useState('');
  const [renderingId, setRenderingId] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [preview, setPreview] = useState<{ pluginId: string; pluginLabel: string; width: number; height: number; rgba: ArrayBuffer; source: 'test' | 'selected-still' } | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas || !preview) return;
    canvas.width = preview.width;
    canvas.height = preview.height;
    const context = canvas.getContext('2d');
    if (!context) return;
    context.putImageData(new ImageData(new Uint8ClampedArray(preview.rgba), preview.width, preview.height), 0, 0);
  }, [preview]);

  const renderTestFrame = async (pluginId: string) => {
    const bridge = window.kinetixDesktop?.renderOpenFxFrame;
    if (!bridge || renderingId) return;
    const width = 320;
    const height = 180;
    const sourceCanvas = document.createElement('canvas');
    sourceCanvas.width = width;
    sourceCanvas.height = height;
    const context = sourceCanvas.getContext('2d');
    if (!context) {
      setError('Could not create a test frame for the native OFX render.');
      return;
    }
    const gradient = context.createLinearGradient(0, 0, width, height);
    gradient.addColorStop(0, '#102B52');
    gradient.addColorStop(0.5, '#C65C38');
    gradient.addColorStop(1, '#E7C56A');
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);
    for (let y = 0; y < height; y += 24) {
      for (let x = 0; x < width; x += 24) {
        if ((x / 24 + y / 24) % 2 === 0) {
          context.fillStyle = 'rgba(255,255,255,0.16)';
          context.fillRect(x, y, 24, 24);
        }
      }
    }
    context.fillStyle = '#FFFFFF';
    context.beginPath();
    context.arc(160, 90, 42, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = '#142238';
    context.font = 'bold 16px sans-serif';
    context.textAlign = 'center';
    context.fillText('KINETIX OFX', 160, 96);
    const frame = context.getImageData(0, 0, width, height);
    setRenderingId(pluginId);
    setError('');
    try {
      const selectedPlugin = plugins.find((plugin) => plugin.identifier === pluginId);
      const parameters = getDefaultOfxParameterValues(parametersForContext(selectedPlugin, 'OfxImageEffectContextFilter'));
      const result = await bridge({
        identifier: pluginId,
        context: 'OfxImageEffectContextFilter',
        width,
        height,
        fps: 30,
        timeSeconds: 0,
        pixelAspect: 1,
        parameters,
        rgba: frame.data.slice().buffer,
      });
      if (result.width !== width || result.height !== height || result.rgba.byteLength !== width * height * 4) {
        throw new Error('The native OFX host returned an invalid RGBA8 test frame.');
      }
      setPreview({ pluginId, pluginLabel: selectedPlugin?.label || pluginId, width, height, rgba: result.rgba, source: 'test' });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setRenderingId(null);
    }
  };

  const renderSelectedStill = async (plugin: OfxPlugin) => {
    const bridge = window.kinetixDesktop?.renderOpenFxFrame;
    if (!bridge || renderingId) return;
    if (!selectedClip || selectedClip.kind !== 'image' || !sourceUrl) {
      setError('Select a still-image clip on the timeline before applying an OFX filter.');
      return;
    }
    setRenderingId(plugin.identifier);
    setError('');
    setWarning('');
    try {
      const response = await fetch(sourceUrl);
      if (!response.ok) throw new Error('Could not read the selected still image. Re-import it and try again.');
      const blob = await response.blob();
      if (!/^image\/(png|jpeg|webp)$/i.test(blob.type || 'image/png')) {
        throw new Error('Native OFX still-image rendering accepts PNG, JPEG or WebP sources.');
      }
      if (blob.size > 32 * 1024 * 1024) throw new Error('The source image is larger than the 32 MB native OFX input limit.');
      const bitmap = await createImageBitmap(blob);
      try {
        const width = bitmap.width;
        const height = bitmap.height;
        if (width < 1 || height < 1 || width > 4096 || height > 4096 || width * height > 16_777_216) {
          throw new Error('Resize the image to at most 4096 × 4096 (16.7 megapixels) for this OFX host.');
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (!context) throw new Error('Could not prepare the selected image for OFX rendering.');
        context.drawImage(bitmap, 0, 0);
        const frame = context.getImageData(0, 0, width, height);
        const selectedContext = contextSelections[plugin.identifier] ?? getSupportedNativeContexts(plugin.contexts)[0] ?? 'OfxImageEffectContextFilter';
        const parameters = getDefaultOfxParameterValues(parametersForContext(plugin, selectedContext));
        const result = await bridge({
          identifier: plugin.identifier,
          context: 'OfxImageEffectContextFilter',
          width,
          height,
          fps: 30,
          timeSeconds: 0,
          pixelAspect: 1,
          parameters,
          rgba: frame.data.slice().buffer,
        });
        if (result.width !== width || result.height !== height || result.rgba.byteLength !== width * height * 4) {
          throw new Error('The native OFX host returned an invalid image frame.');
        }
        setPreview({
          pluginId: plugin.identifier,
          pluginLabel: plugin.label || plugin.identifier,
          width,
          height,
          rgba: result.rgba,
          source: 'selected-still',
        });
      } finally {
        bitmap.close();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setRenderingId(null);
    }
  };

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

      {preview && (
        <div className="rounded-lg border border-[#3A4D67] bg-[#111923] p-2">
          <div className="mb-2 text-[10px] font-semibold text-[#D8E6FA]">Native OFX output · {preview.pluginLabel}</div>
          <canvas ref={previewCanvasRef} className="block h-auto w-full rounded border border-[#29384B]" />
          <div className="mt-1 text-[9px] text-[#8192A8]">{preview.width.toLocaleString()} × {preview.height.toLocaleString()} · RGBA8 · OFX Filter context · {preview.source === 'test' ? 'test frame' : 'selected still image'}</div>
          {preview.source === 'selected-still' && selectedClip?.kind === 'image' && (
            <button
              type="button"
              disabled={applying}
              onClick={() => {
                if (!selectedClip || selectedClip.kind !== 'image') return;
                setApplying(true);
                setError('');
                void Promise.resolve(onApplyToClip(selectedClip.id, {
                  identifier: preview.pluginId,
                  label: preview.pluginLabel,
                  width: preview.width,
                  height: preview.height,
                  rgba: preview.rgba,
                }))
                  .then(() => setWarning('Rendered image added to the selected clip. The original source remains in Project Bin.'))
                  .catch((cause) => setError(cause instanceof Error ? cause.message : String(cause)))
                  .finally(() => setApplying(false));
              }}
              className="mt-2 flex w-full items-center justify-center gap-2 rounded border border-[#326B59] bg-[#18342A] px-3 py-2 text-[10px] font-semibold text-[#B8E8D5] hover:bg-[#214536] disabled:cursor-wait disabled:opacity-50"
            >
              {applying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              {applying ? 'Saving rendered image…' : 'Apply rendered image to selected layer'}
            </button>
          )}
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
              <div className="mt-1 text-[9px] text-[#91A2B8]">{parametersForContext(plugin, contextSelections[plugin.identifier] ?? getSupportedNativeContexts(plugin.contexts)[0] ?? 'OfxImageEffectContextFilter')?.length ?? 0} standard controls discovered</div>
              <div className="mt-2 flex flex-wrap gap-1.5 text-[9px]">
                <span className="rounded bg-[#273142] px-1.5 py-1 text-[#C6D2E5]">v{plugin.version.major}.{plugin.version.minor}.{plugin.version.patch}</span>
                {plugin.contexts.map((context) => <span key={context} className="rounded bg-[#202B3C] px-1.5 py-1 text-[#AFC8ED]">{formatContext(context)}</span>)}
                {plugin.pixelFormats.map((format) => <span key={format} className="rounded bg-[#2B2A25] px-1.5 py-1 text-[#DDC991]">{format}</span>)}
              </div>
              <div className="mt-3 space-y-1.5">
                <label className="block text-[9px] text-[#91A2B8]">
                  OpenFX context
                  <select
                    value={contextSelections[plugin.identifier] ?? getSupportedNativeContexts(plugin.contexts)[0] ?? ''}
                    onChange={(event) => setContextSelections((previous) => ({ ...previous, [plugin.identifier]: event.target.value }))}
                    className="mt-1 w-full rounded border border-[#303947] bg-[#0E141D] px-2 py-1.5 text-[10px] text-[#E0E6F0]"
                  >
                    {getSupportedNativeContexts(plugin.contexts).map((context) => (
                      <option key={context} value={context}>{formatContext(context)}</option>
                    ))}
                  </select>
                </label>
                <div className="grid grid-cols-1 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    if (!selectedClip || ['audio', 'camera', 'light', 'null'].includes(selectedClip.kind)) return;
                    const context = contextSelections[plugin.identifier] ?? getSupportedNativeContexts(plugin.contexts)[0];
                    if (!context) return;
                    onAddToTimeline(selectedClip.id, {
                      identifier: plugin.identifier,
                      label: plugin.label || plugin.identifier,
                      context,
                      parameters: parametersForContext(plugin, context),
                    });
                  }}
                  disabled={!selectedClip || ['audio', 'camera', 'light', 'null'].includes(selectedClip.kind) || getSupportedNativeContexts(plugin.contexts).length === 0}
                  className="flex w-full items-center justify-center gap-1.5 rounded border border-[#5B6486] bg-[#242B43] px-3 py-2 text-[10px] font-semibold text-[#D7DFFF] hover:bg-[#303A5D] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Add live timeline effect
                </button>
                <button
                  type="button"
                  onClick={() => void renderTestFrame(plugin.identifier)}
                  disabled={Boolean(renderingId) || !supportsFilterContext(plugin.contexts)}
                  className="w-full rounded border border-[#52729B] bg-[#243B58] px-3 py-2 text-[10px] font-semibold text-[#D9E8FF] hover:bg-[#2B4C73] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {renderingId === plugin.identifier ? 'Rendering…' : 'Render test frame'}
                </button>
                <button
                  type="button"
                  onClick={() => void renderSelectedStill(plugin)}
                  disabled={Boolean(renderingId) || !supportsFilterContext(plugin.contexts) || selectedClip?.kind !== 'image' || !sourceUrl}
                  className="flex w-full items-center justify-center gap-1.5 rounded border border-[#326B59] bg-[#1B332C] px-3 py-2 text-[10px] font-semibold text-[#B8E8D5] hover:bg-[#254A3C] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {renderingId === plugin.identifier ? <Loader2 className="h-3 w-3 animate-spin" /> : <ImagePlus className="h-3 w-3" />}
                  Apply to selected still
                </button>
                </div>
              </div>
              {selectedClip?.kind !== 'image' && (
                <div className="mt-1 text-[9px] text-[#8392A7]">Select a still-image clip to enable image rendering.</div>
              )}
              {!supportsFilterContext(plugin.contexts) && (
                <div className="mt-1 text-[9px] text-[#8392A7]">Only Filter-context rendering is supported by this first host.</div>
              )}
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
        Scanned Filter, Generator, Transition and General plug-ins can be attached as editable timeline effects. Named temporal clip inputs are supported by the helper bridge; RGB/RGBA and 2D vector controls are exposed from standard descriptors. Native GPU suites and vendor-specific custom interact UI require a host graphics/UI context and are not falsely advertised as active. After Effects .aex binaries are not OpenFX plug-ins.
      </p>
    </div>
  );
};
