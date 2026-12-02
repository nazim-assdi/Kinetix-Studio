import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Blocks, Check, FolderSearch, ImagePlus, Loader2, ShieldAlert, TerminalSquare } from 'lucide-react';
import type { TimelineClip } from '../types/editor';

type OfxPixelFormat = 'RGBA8' | 'RGBA16F' | 'RGBA32F';

type OfxPluginParameter = {
  name: string;
  label: string;
  type: string;
  editable: boolean;
  secret: boolean;
  default?: number;
  min?: number;
  max?: number;
  options?: string[];
};

type OfxPlugin = {
  identifier: string;
  label: string;
  vendor: string;
  version: { major: number; minor: number; patch: number };
  api: string;
  apiVersion: number;
  contexts: string[];
  pixelFormats: string[];
  pixelFormatsByContext?: Record<string, string[]>;
  parameters: OfxPluginParameter[];
  trustedByUser: boolean;
};

function supportsFilterContext(contexts: string[]): boolean {
  return contexts.some((context) =>
    context === 'filter' || context === 'OfxImageEffectContextFilter' || context.toLowerCase().includes('filter')
  );
}

function supportsTransitionContext(contexts: string[]): boolean {
  return contexts.some((context) =>
    context === 'transition' || context === 'OfxImageEffectContextTransition' || context.toLowerCase().includes('transition')
  );
}

function formatContext(context: string): string {
  return context.replace(/^OfxImageEffectContext/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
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
  onAttachTransitionToTimeline: (clipId: string, transition: {
    identifier: string;
    label: string;
    duration: number;
    parameters: Record<string, number | boolean>;
    pixelFormat: OfxPixelFormat;
  }) => void;
}

export const OfxPluginsPanel: React.FC<OfxPluginsPanelProps> = ({
  selectedClip,
  sourceUrl,
  onApplyToClip,
  onAttachTransitionToTimeline,
}) => {
  const [loading, setLoading] = useState(false);
  const [plugins, setPlugins] = useState<OfxPlugin[]>([]);
  const [warning, setWarning] = useState('');
  const [error, setError] = useState('');
  const [renderingId, setRenderingId] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [transitionToFile, setTransitionToFile] = useState<File | null>(null);
  const [timelineTransitionDuration, setTimelineTransitionDuration] = useState(0.75);
  const [parameterValues, setParameterValues] = useState<Record<string, Record<string, number | boolean>>>({});
  const [selectedPixelFormats, setSelectedPixelFormats] = useState<Record<string, OfxPixelFormat>>({});
  const [preview, setPreview] = useState<{ pluginId: string; pluginLabel: string; width: number; height: number; rgba: ArrayBuffer; source: 'test' | 'selected-still' | 'transition' } | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const transitionFileInputRef = useRef<HTMLInputElement>(null);

  const getSupportedPixelFormats = (plugin: OfxPlugin, context: 'filter' | 'transition'): OfxPixelFormat[] => {
    const contextKey = context === 'filter'
      ? 'OfxImageEffectContextFilter'
      : 'OfxImageEffectContextTransition';
    const reported = plugin.pixelFormatsByContext?.[contextKey] ?? plugin.pixelFormats;
    return (reported ?? []).filter((format): format is OfxPixelFormat =>
      format === 'RGBA8' || format === 'RGBA16F' || format === 'RGBA32F'
    );
  };

  const getRenderPixelFormat = (plugin: OfxPlugin, context: 'filter' | 'transition'): OfxPixelFormat => {
    const formats = getSupportedPixelFormats(plugin, context);
    const selectionKey = plugin.identifier + ':' + context;
    const selected = selectedPixelFormats[selectionKey];
    if (selected && formats.includes(selected)) return selected;
    if (formats.includes('RGBA16F')) return 'RGBA16F';
    if (formats.includes('RGBA32F')) return 'RGBA32F';
    return 'RGBA8';
  };

  const getRenderParameters = (plugin: OfxPlugin): Record<string, number | boolean> => {
    const values = parameterValues[plugin.identifier] ?? {};
    const result: Record<string, number | boolean> = {};
    for (const parameter of plugin.parameters ?? []) {
      if (!parameter.editable || parameter.secret) continue;
      const value = values[parameter.name];
      if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) {
        result[parameter.name] = value;
      } else if (parameter.type === 'OfxParamTypeBoolean') {
        result[parameter.name] = Boolean(parameter.default ?? false);
      } else {
        result[parameter.name] = Number(parameter.default ?? 0);
      }
    }
    return result;
  };

  const updateParameter = (pluginId: string, name: string, value: number | boolean) => {
    setParameterValues((current) => ({
      ...current,
      [pluginId]: { ...(current[pluginId] ?? {}), [name]: value },
    }));
  };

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
      const result = await bridge({
        identifier: pluginId,
        context: 'filter',
        width,
        height,
        fps: 30,
        timeSeconds: 0,
        pixelAspect: 1,
        rgba: frame.data.slice().buffer,
        pixelFormat: getRenderPixelFormat(plugins.find((plugin) => plugin.identifier === pluginId) ?? {
          identifier: pluginId, label: pluginId, vendor: '', version: { major: 0, minor: 0, patch: 0 },
          api: '', apiVersion: 1, contexts: [], pixelFormats: ['RGBA8'], parameters: [], trustedByUser: false,
        }, 'filter'),
        parameters: getRenderParameters(plugins.find((plugin) => plugin.identifier === pluginId) ?? {
          identifier: pluginId, label: pluginId, vendor: '', version: { major: 0, minor: 0, patch: 0 },
          api: '', apiVersion: 1, contexts: [], pixelFormats: [], parameters: [], trustedByUser: false,
        }),
      });
      if (result.width !== width || result.height !== height || result.rgba.byteLength !== width * height * 4) {
        throw new Error('The native OFX host returned an invalid RGBA8 test frame.');
      }
      const selectedPlugin = plugins.find((plugin) => plugin.identifier === pluginId);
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
        const result = await bridge({
          identifier: plugin.identifier,
          context: 'filter',
          width,
          height,
          fps: 30,
          timeSeconds: 0,
          pixelAspect: 1,
          pixelFormat: getRenderPixelFormat(plugin, 'filter'),
          rgba: frame.data.slice().buffer,
          parameters: getRenderParameters(plugin),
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

  const attachTimelineTransition = (plugin: OfxPlugin) => {
    if (!selectedClip) {
      setError('Select an incoming video clip on the timeline first.');
      return;
    }
    if (!supportsTransitionContext(plugin.contexts)) {
      setError('This plug-in does not expose the OpenFX Transition context.');
      return;
    }
    const parameters = getRenderParameters(plugin);
    delete parameters.Transition;
    onAttachTransitionToTimeline(selectedClip.id, {
      identifier: plugin.identifier,
      label: plugin.label || plugin.identifier,
      duration: Math.max(2 / 120, Math.min(4, timelineTransitionDuration)),
      parameters,
      pixelFormat: getRenderPixelFormat(plugin, 'transition'),
    });
    setWarning('OpenFX transition attached to the selected edit point. Adjust its duration in the Timeline transition controls.');
  };

  const renderTransition = async (plugin: OfxPlugin) => {
    const bridge = window.kinetixDesktop?.renderOpenFxFrame;
    if (!bridge || renderingId) return;
    if (!selectedClip || selectedClip.kind !== 'image' || !sourceUrl) {
      setError('Select a still-image clip as SourceFrom before rendering a transition.');
      return;
    }
    if (!transitionToFile) {
      setError('Choose a second still image for the SourceTo transition input.');
      return;
    }
    if (!/^image\/(png|jpeg|webp)$/i.test(transitionToFile.type)) {
      setError('SourceTo must be a PNG, JPEG or WebP image.');
      return;
    }
    if (transitionToFile.size > 32 * 1024 * 1024) {
      setError('The SourceTo image is larger than the 32 MB native OFX input limit.');
      return;
    }

    setRenderingId(plugin.identifier);
    setError('');
    setWarning('');
    let fromBitmap: ImageBitmap | null = null;
    let toBitmap: ImageBitmap | null = null;
    try {
      const fromResponse = await fetch(sourceUrl);
      if (!fromResponse.ok) throw new Error('Could not read the selected SourceFrom still image.');
      const fromBlob = await fromResponse.blob();
      if (!/^image\/(png|jpeg|webp)$/i.test(fromBlob.type || 'image/png') || fromBlob.size > 32 * 1024 * 1024) {
        throw new Error('SourceFrom must be a PNG, JPEG or WebP image no larger than 32 MB.');
      }
      fromBitmap = await createImageBitmap(fromBlob);
      toBitmap = await createImageBitmap(transitionToFile);
      const width = fromBitmap.width;
      const height = fromBitmap.height;
      if (width < 1 || height < 1 || width > 4096 || height > 4096 || width * height > 16_777_216) {
        throw new Error('Resize SourceFrom to at most 4096 × 4096 (16.7 megapixels) for this OFX host.');
      }

      const makeFrame = (bitmap: ImageBitmap) => {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (!context) throw new Error('Could not prepare a connected transition input frame.');
        context.drawImage(bitmap, 0, 0, width, height);
        return context.getImageData(0, 0, width, height).data.slice().buffer;
      };
      const sourceFrom = makeFrame(fromBitmap);
      const sourceTo = makeFrame(toBitmap);
      const parameters = getRenderParameters(plugin);
      if (typeof parameters.Transition !== 'number') parameters.Transition = 0.5;

      const result = await bridge({
        identifier: plugin.identifier,
        context: 'transition',
        width,
        height,
        fps: 30,
        timeSeconds: 0,
        pixelAspect: 1,
        pixelFormat: getRenderPixelFormat(plugin, 'transition'),
        inputs: [
          { name: 'SourceFrom', frames: [{ timeSeconds: 0, rgba: sourceFrom }] },
          { name: 'SourceTo', frames: [{ timeSeconds: 0, rgba: sourceTo }] },
        ],
        parameters,
      });
      if (result.context !== 'transition' || result.width !== width || result.height !== height ||
          result.rgba.byteLength !== width * height * 4) {
        throw new Error('The native OFX host returned an invalid transition RGBA8 frame.');
      }
      setPreview({
        pluginId: plugin.identifier,
        pluginLabel: plugin.label || plugin.identifier,
        width,
        height,
        rgba: result.rgba,
        source: 'transition',
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      fromBitmap?.close();
      toBitmap?.close();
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
          <div className="mt-1 text-[9px] text-[#8192A8]">{preview.width.toLocaleString()} × {preview.height.toLocaleString()} · RGBA8 · OFX {preview.source === 'transition' ? 'Transition' : 'Filter'} context · {preview.source === 'test' ? 'test frame' : preview.source === 'transition' ? 'two-source transition preview' : 'selected still image'}</div>
          {preview.source !== 'test' && selectedClip?.kind === 'image' && (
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
              {applying ? 'Saving rendered image…' : 'Apply rendered frame to selected layer'}
            </button>
          )}
        </div>
      )}

      {plugins.some((plugin) => supportsTransitionContext(plugin.contexts)) && (
        <div className="rounded-lg border border-[#3A4D67] bg-[#151D29] p-3">
          <div className="mb-1 text-[10px] font-semibold text-white">Transition SourceTo image</div>
          <p className="mb-2 text-[9px] leading-4 text-[#8F9EB3]">
            SourceFrom is the selected still-image clip. Choose a second still image for SourceTo.
          </p>
          <input
            ref={transitionFileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(event) => setTransitionToFile(event.target.files?.[0] ?? null)}
            className="block w-full text-[10px] text-[#AFC0D6] file:mr-2 file:rounded file:border-0 file:bg-[#263D59] file:px-2 file:py-1.5 file:text-[10px] file:font-semibold file:text-[#D9E8FF] hover:file:bg-[#315174]"
          />
          {transitionToFile && <div className="mt-1 truncate text-[9px] text-[#8FA4BE]">{transitionToFile.name}</div>}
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
                {plugin.contexts.map((context) => <span key={context} className="rounded bg-[#202B3C] px-1.5 py-1 text-[#AFC8ED]">{formatContext(context)}</span>)}
                {plugin.pixelFormats.map((format) => <span key={format} className="rounded bg-[#2B2A25] px-1.5 py-1 text-[#DDC991]">{format}</span>)}
                {(['filter', 'transition'] as const).map((context) => {
                  const formats = getSupportedPixelFormats(plugin, context);
                  const supportsContext = context === 'filter'
                    ? supportsFilterContext(plugin.contexts)
                    : supportsTransitionContext(plugin.contexts);
                  if (!supportsContext || formats.length < 2) return null;
                  const selectionKey = plugin.identifier + ':' + context;
                  return (
                    <label key={context} className="ml-auto flex items-center gap-1 text-[9px] text-[#B8C7DB]">
                      {context === 'filter' ? 'Filter depth' : 'Transition depth'}
                      <select
                        value={getRenderPixelFormat(plugin, context)}
                        onChange={(event) => setSelectedPixelFormats((current) => ({
                          ...current,
                          [selectionKey]: event.target.value as OfxPixelFormat,
                        }))}
                        className="rounded border border-[#3B4A5D] bg-[#1B2431] px-1.5 py-1 text-[9px] text-white"
                      >
                        {formats.map((format) => <option key={format} value={format}>{format}</option>)}
                      </select>
                    </label>
                  );
                })}
              </div>
              {plugin.parameters?.some((parameter) => parameter.editable && !parameter.secret) && (
                <div className="mt-3 space-y-2 rounded border border-[#2D3A4B] bg-[#111923] p-2">
                  <div className="text-[9px] font-semibold uppercase tracking-wide text-[#8EA6C4]">Plug-in parameters</div>
                  {plugin.parameters.filter((parameter) => parameter.editable && !parameter.secret).map((parameter) => {
                    const stored = parameterValues[plugin.identifier]?.[parameter.name];
                    const fallback = parameter.type === 'OfxParamTypeBoolean'
                      ? Boolean(parameter.default ?? false)
                      : Number(parameter.default ?? 0);
                    const value = stored ?? fallback;
                    if (parameter.type === 'OfxParamTypeBoolean') {
                      return (
                        <label key={parameter.name} className="flex items-center justify-between gap-2 text-[10px] text-[#C5D2E3]">
                          <span>{parameter.label || parameter.name}</span>
                          <input
                            type="checkbox"
                            checked={Boolean(value)}
                            onChange={(event) => updateParameter(plugin.identifier, parameter.name, event.target.checked)}
                          />
                        </label>
                      );
                    }
                    if (parameter.type === 'OfxParamTypeChoice' && parameter.options?.length) {
                      return (
                        <label key={parameter.name} className="block text-[10px] text-[#C5D2E3]">
                          <span className="mb-1 block">{parameter.label || parameter.name}</span>
                          <select
                            value={String(Number(value))}
                            onChange={(event) => updateParameter(plugin.identifier, parameter.name, Number(event.target.value))}
                            className="w-full rounded border border-[#36465B] bg-[#1B2635] px-2 py-1.5 text-[10px] text-white"
                          >
                            {parameter.options.map((option, index) => <option key={option + index} value={index}>{option}</option>)}
                          </select>
                        </label>
                      );
                    }
                    const min = Number.isFinite(parameter.min) ? Number(parameter.min) : 0;
                    const maxCandidate = Number.isFinite(parameter.max) ? Number(parameter.max) : 1;
                    const max = maxCandidate > min ? maxCandidate : min + 1;
                    return (
                      <label key={parameter.name} className="block text-[10px] text-[#C5D2E3]">
                        <span className="mb-1 flex justify-between gap-2">
                          <span>{parameter.label || parameter.name}</span>
                          <span className="font-mono text-[#90A8C7]">{Number(value).toFixed(2)}</span>
                        </span>
                        <input
                          type="range"
                          min={min}
                          max={max}
                          step={parameter.type === 'OfxParamTypeInteger' ? 1 : Math.max((max - min) / 1000, 0.001)}
                          value={Math.min(max, Math.max(min, Number(value)))}
                          onChange={(event) => updateParameter(plugin.identifier, parameter.name, Number(event.target.value))}
                          className="w-full accent-[#77A9E6]"
                        />
                      </label>
                    );
                  })}
                </div>
              )}

              {supportsTransitionContext(plugin.contexts) && (
                <label className="mt-3 block rounded border border-[#49385F] bg-[#171422] p-2 text-[9px] text-[#C9B9E1]">
                  <span className="mb-1 flex justify-between gap-2">
                    <span>Timeline transition duration</span>
                    <span className="font-mono">{timelineTransitionDuration.toFixed(2)} s</span>
                  </span>
                  <input
                    type="range"
                    min={0.1}
                    max={4}
                    step={0.05}
                    value={timelineTransitionDuration}
                    onChange={(event) => setTimelineTransitionDuration(Number(event.target.value))}
                    className="w-full accent-[#A78BFA]"
                  />
                </label>
              )}
              <div className="mt-3 grid grid-cols-1 gap-1.5">
                <button
                  type="button"
                  onClick={() => void renderTestFrame(plugin.identifier)}
                  disabled={Boolean(renderingId) || !supportsFilterContext(plugin.contexts)}
                  className="w-full rounded border border-[#52729B] bg-[#243B58] px-3 py-2 text-[10px] font-semibold text-[#D9E8FF] hover:bg-[#2B4C73] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {renderingId === plugin.identifier ? 'Rendering…' : 'Render filter test frame'}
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
                <button
                  type="button"
                  onClick={() => attachTimelineTransition(plugin)}
                  disabled={!selectedClip || !supportsTransitionContext(plugin.contexts)}
                  className="w-full rounded border border-[#7A5BA0] bg-[#30213F] px-3 py-2 text-[10px] font-semibold text-[#E8D8FA] hover:bg-[#49305F] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Attach OpenFX transition to selected cut
                </button>
                <button
                  type="button"
                  onClick={() => void renderTransition(plugin)}
                  disabled={Boolean(renderingId) || !supportsTransitionContext(plugin.contexts) ||
                    selectedClip?.kind !== 'image' || !sourceUrl || !transitionToFile}
                  className="w-full rounded border border-[#785C99] bg-[#38294A] px-3 py-2 text-[10px] font-semibold text-[#E4D5F4] hover:bg-[#4A3562] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {renderingId === plugin.identifier ? 'Rendering…' : 'Render two-source transition'}
                </button>
              </div>
              {selectedClip?.kind !== 'image' && (
                <div className="mt-1 text-[9px] text-[#8392A7]">Select a still-image clip to enable image rendering.</div>
              )}
              {!supportsFilterContext(plugin.contexts) && !supportsTransitionContext(plugin.contexts) && (
                <div className="mt-1 text-[9px] text-[#8392A7]">This plug-in exposes no host-supported Filter or Transition context.</div>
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
        This host renders Filter and two-input Transition contexts with RGBA8 frames, discrete timestamped clip access and scalar Double/Integer/Boolean/Choice parameters. The panel previews still-image transitions and can bake a rendered frame. Persistent editable timeline effects, timeline video playback/export, temporal interpolation, float/half formats, GPU suites and vendor custom UI are not implemented. After Effects .aex binaries are not OpenFX plug-ins.
      </p>
    </div>
  );
};
