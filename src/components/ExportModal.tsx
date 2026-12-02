import React, { useEffect, useMemo, useRef, useState } from 'react';
import { X, Film, CheckCircle2, AlertCircle, Camera, FolderOpen } from 'lucide-react';
import {
  CompositionSettings,
  TimelineClip,
  TimelineTrack,
} from '../types/editor';
import {
  awaitMediaReadyForFrame,
  MediaCache,
  renderCompositionFrame,
  renderCompositionFrameAsync,
} from '../renderer/canvasRenderer';
import { renderTimelineAudioPcm } from '../renderer/offlineAudioRenderer';
import { resolveActiveTimelineContentRange } from '../engine/timelineRenderRange';
import type { ProjectAsset } from '../types/editor';

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  composition: CompositionSettings;
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  assets: ProjectAsset[];
  mediaCache: MediaCache;
  playheadTime?: number;
  onRenderAdded?: (asset: ProjectAsset) => void;
}

const RESOLUTION_PRESETS = [
  { id: '720p', label: '720p HD (1280×720)', width: 1280, height: 720, bitrate: 12_000_000 },
  { id: '1080p', label: '1080p Full HD (1920×1080)', width: 1920, height: 1080, bitrate: 24_000_000 },
  { id: '2k', label: '2K QHD (2560×1440)', width: 2560, height: 1440, bitrate: 38_000_000 },
  { id: '4k', label: '4K UHD (3840×2160)', width: 3840, height: 2160, bitrate: 70_000_000 },
] as const;

const ASPECT_PRESETS = [
  { id: 'sequence', label: 'Use Sequence', ratio: null },
  { id: '16:9', label: 'YouTube · 16:9', ratio: 16 / 9 },
  { id: '9:16', label: 'Reels / TikTok · 9:16', ratio: 9 / 16 },
  { id: '1:1', label: 'Square · 1:1', ratio: 1 },
  { id: '4:5', label: 'Facebook Feed · 4:5', ratio: 4 / 5 },
  { id: '4:3', label: 'Classic · 4:3', ratio: 4 / 3 },
  { id: '2.39:1', label: 'Cinema · 2.39:1', ratio: 2.39 },
] as const;

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  onClose,
  composition,
  tracks,
  clips,
  assets,
  mediaCache,
  playheadTime = 0,
  onRenderAdded,
}) => {
  const [resId, setResId] = useState<string>(() => {
    const maxDimension = Math.max(composition.width, composition.height);
    if (maxDimension >= 3500) return '4k';
    if (maxDimension >= 2300) return '2k';
    if (maxDimension >= 1700) return '1080p';
    return '720p';
  });
  const [aspectId, setAspectId] = useState<string>('sequence');
  const [exportFps, setExportFps] = useState(composition.fps);
  const [status, setStatus] = useState<'idle' | 'rendering' | 'done' | 'error'>(
    'idle'
  );
  const [progress, setProgress] = useState(0);
  const [renderEngine, setRenderEngine] = useState<'native' | 'cycles'>('native');
  const [frameLabel, setFrameLabel] = useState<string>('');
  const [completedRender, setCompletedRender] = useState<{ id: string; name: string; size: number } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const abortRef = useRef(false);
  const activeRenderIdRef = useRef<string | null>(null);
  const activeCyclesSessionIdRef = useRef<string | null>(null);

  useEffect(() => {
    setExportFps(composition.fps);
  }, [composition.fps]);

  // Start at the sequence's native resolution so a high-resolution project is
  // not silently exported at 1080p. Users can still choose any explicit preset.
  useEffect(() => {
    const maxDimension = Math.max(composition.width, composition.height);
    const nextResolution = maxDimension >= 3500 ? '4k'
      : maxDimension >= 2300 ? '2k'
      : maxDimension >= 1700 ? '1080p'
      : '720p';
    setResId(nextResolution);
  }, [composition.width, composition.height]);

  useEffect(() => {
    return () => {
      abortRef.current = true;
      const renderId = activeRenderIdRef.current;
      if (renderId) void window.kinetixDesktop?.cancelNativeRender(renderId);
      const cyclesSessionId = activeCyclesSessionIdRef.current;
      if (cyclesSessionId) void window.kinetixDesktop?.cancelCyclesTimelineRender(cyclesSessionId);
    };
  }, []);

  const exportClips = useMemo(() => clips.map((clip) => {
    const timelineAsset = assets.find((asset) => asset.id === clip.assetId);
    const originalAsset = timelineAsset?.proxyForAssetId
      ? assets.find((asset) => asset.id === timelineAsset.proxyForAssetId)
      : timelineAsset;
    // Timeline preview may use a linked proxy (including a proxy asset placed
    // directly on the timeline); every master export resolves the original.
    if (originalAsset?.kind === 'video' && originalAsset.src && clip.src !== originalAsset.src) {
      return { ...clip, src: originalAsset.src };
    }
    return clip;
  }), [clips, assets]);

  if (!isOpen) return null;

  const preset =
    RESOLUTION_PRESETS.find((r) => r.id === resId) ?? RESOLUTION_PRESETS[1];
  const aspectPreset = ASPECT_PRESETS.find((item) => item.id === aspectId) ?? ASPECT_PRESETS[0];
  const exportRatio = aspectPreset.ratio ?? composition.width / Math.max(1, composition.height);
  const portrait = exportRatio < 1;
  const outW = portrait ? preset.height : preset.width;
  const outH = Math.max(1, Math.round(outW / exportRatio));

  const contentRange = resolveActiveTimelineContentRange(exportClips, tracks);
  const hasContent = contentRange.hasContent;
  const contentClips = contentRange.clips;
  const startSec = contentRange.startSec;
  const endSec = contentRange.endSec;
  const exportDuration = contentRange.duration;

  const handleSnapshotPng = async () => {
    try {
      await awaitMediaReadyForFrame(mediaCache, exportClips, playheadTime, composition.fps);
      const offscreen = document.createElement('canvas');
      offscreen.width = outW;
      offscreen.height = outH;
      await renderCompositionFrameAsync({
        canvas: offscreen,
        composition: {
        ...composition,
        width: outW,
        height: outH,
        fitMode: aspectId === 'sequence' ? composition.fitMode ?? 'contain' : 'cover',
      },
        tracks,
        clips: exportClips,
        playheadTime,
        selectedClipId: null,
        showSafeMargins: false,
        showTransparencyGrid: false,
        cameraAngle: 'active',
        isPlaying: false,
        mediaCache,
        drawGizmo: false,
        renderScale: 1,
        perspectiveQuality: 'master',
        nativeOfxRenderer: window.kinetixDesktop?.renderOpenFxFrame,
      });
      const url = offscreen.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = `${composition.name}_frame_${resId}.png`;
      a.click();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Snapshot export failed.');
      setStatus('error');
    }
  };

  const handleStartRender = async () => {
    if (!hasContent) {
      setErrorMsg('There is no visible, unmuted timeline content to render. Enable a video track or unmute an audio track first.');
      setStatus('error');
      return;
    }
    const desktop = window.kinetixDesktop;
    const cyclesSelected = renderEngine === 'cycles';
    if (cyclesSelected) {
      if (!desktop?.startCyclesTimelineRender || !desktop.writeCyclesTimelineFrame ||
          !desktop.writeCyclesTimelineAudio || !desktop.finishCyclesTimelineRender) {
        setErrorMsg('The Cycles timeline master renderer is available in the installed desktop build. Install Blender 4.x/5.x and restart Kinetix Editor.');
        setStatus('error');
        return;
      }
    } else if (!desktop?.startNativeRender || !desktop.writeRenderChunk || !desktop.endRenderStream || !desktop.finishNativeRender) {
      setErrorMsg('The native FFmpeg codec engine is available in the Windows desktop build. Open Kinetix Editor from its installer to render.');
      setStatus('error');
      return;
    }

    setStatus('rendering');
    setProgress(0);
    setFrameLabel('Preparing audio mix...');
    setErrorMsg(null);
    setCompletedRender(null);
    abortRef.current = false;
    let renderId: string | null = null;
    let cyclesSessionId: string | null = null;

    try {
      // Render directly at the selected delivery dimensions. Master perspective
      // tessellation and the highest encoder preset are used without supersampling.
      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const outputCanvas = document.createElement('canvas');
      outputCanvas.width = outW;
      outputCanvas.height = outH;
      const outputContext = outputCanvas.getContext('2d', { willReadFrequently: true });
      if (!outputContext) throw new Error('Could not create the final output canvas.');

      // Mix all timeline audio offline at a fixed 48 kHz clock. FFmpeg muxes this
      // PCM stream with H.264 video, so the final MP4 has one consistent timeline.
      setFrameLabel('Mixing timeline audio...');
      const pcm = await renderTimelineAudioPcm({
        clips: exportClips,
        tracks,
        startSec,
        endSec,
        fps: exportFps,
        onProgress: (done, total) => {
          setProgress(total > 0 ? Math.min(8, Math.round((done / total) * 8)) : 8);
          setFrameLabel(`Mixing audio ${done}/${total}`);
        },
      });
      if (abortRef.current) { setStatus('idle'); return; }

      const totalFrames = Math.max(1, Math.ceil(exportDuration * exportFps));
      const audioChunkFloats = 512 * 1024;
      const audioTotalChunks = Math.ceil(pcm.length / audioChunkFloats);

      if (cyclesSelected) {
        const session = await desktop.startCyclesTimelineRender({
          width: outW,
          height: outH,
          fps: exportFps,
          duration: exportDuration,
          frameCount: totalFrames,
          samples: 128,
          projectName: composition.name,
        });
        if (!session) { setStatus('idle'); return; }
        cyclesSessionId = session.sessionId;
        activeCyclesSessionIdRef.current = cyclesSessionId;
        setFrameLabel('Uploading audio mix for Cycles master...');
        for (let offset = 0, chunkIndex = 0; offset < pcm.length; offset += audioChunkFloats, chunkIndex++) {
          if (abortRef.current) throw new Error('Render cancelled.');
          const chunk = pcm.slice(offset, Math.min(pcm.length, offset + audioChunkFloats));
          await desktop.writeCyclesTimelineAudio(cyclesSessionId, chunk.buffer as ArrayBuffer);
          setProgress(8 + Math.round(((chunkIndex + 1) / Math.max(1, audioTotalChunks)) * 4));
        }
      } else {
        const renderSession = await desktop.startNativeRender({
          width: outW,
          height: outH,
          fps: exportFps,
          duration: exportDuration,
          projectName: composition.name,
          quality: 'master',
        });
        renderId = renderSession.renderId;
        activeRenderIdRef.current = renderId;
        for (let offset = 0, chunkIndex = 0; offset < pcm.length; offset += audioChunkFloats, chunkIndex++) {
          if (abortRef.current) throw new Error('Render cancelled.');
          const chunk = pcm.slice(offset, Math.min(pcm.length, offset + audioChunkFloats));
          await desktop.writeRenderChunk(renderId, 'audio', chunk.buffer as ArrayBuffer);
          setProgress(8 + Math.round(((chunkIndex + 1) / Math.max(1, audioTotalChunks)) * 4));
        }
        await desktop.endRenderStream(renderId, 'audio');
      }
      let renderThumbnail: string | undefined;
      const frameComposition = {
        ...composition,
        width: outW,
        height: outH,
        fitMode: aspectId === 'sequence' ? composition.fitMode ?? 'contain' : 'cover',
      };

      for (let frameIndex = 0; frameIndex < totalFrames; frameIndex++) {
        if (abortRef.current) throw new Error('Render cancelled.');
        const time = Math.min(endSec, startSec + frameIndex / exportFps);
        await awaitMediaReadyForFrame(mediaCache, exportClips, time, exportFps);
        if (abortRef.current) throw new Error('Render cancelled.');

        await renderCompositionFrameAsync({
          canvas,
          composition: frameComposition,
          tracks,
          clips: exportClips,
          playheadTime: time,
          selectedClipId: null,
          showSafeMargins: false,
          showTransparencyGrid: false,
          cameraAngle: 'active',
          isPlaying: false,
          mediaCache,
          drawGizmo: false,
          renderScale: 1,
          perspectiveQuality: 'master',
          nativeOfxRenderer: desktop?.renderOpenFxFrame,
        });

        outputContext.setTransform(1, 0, 0, 1, 0, 0);
        outputContext.clearRect(0, 0, outW, outH);
        outputContext.drawImage(canvas, 0, 0, outW, outH);
        const pixels = outputContext.getImageData(0, 0, outW, outH);
        if (frameIndex === 0) {
          try { renderThumbnail = outputCanvas.toDataURL('image/jpeg', 0.88); } catch { /* Thumbnail is optional. */ }
        }
        if (cyclesSelected && cyclesSessionId) {
          const png = await new Promise<Blob>((resolve, reject) => {
            outputCanvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Could not encode the timeline frame as PNG.')), 'image/png');
          });
          await desktop.writeCyclesTimelineFrame(cyclesSessionId, frameIndex, await png.arrayBuffer());
          if (frameIndex % 2 === 0 || frameIndex === totalFrames - 1) {
            const percent = 12 + Math.round(((frameIndex + 1) / totalFrames) * 70);
            setProgress(Math.min(82, percent));
            setFrameLabel('Preparing Cycles frame ' + (frameIndex + 1) + '/' + totalFrames);
          }
        } else if (renderId) {
          // Native FFmpeg mode uses a bounded RGBA stream; Cycles mode uploads a
          // PNG frame sequence so Blender can produce a scene-linear EXR master.
          const pixelData = pixels.data;
          const frameBuffer = pixelData.byteOffset === 0 && pixelData.byteLength === pixelData.buffer.byteLength
            ? pixelData.buffer
            : pixelData.buffer.slice(pixelData.byteOffset, pixelData.byteOffset + pixelData.byteLength);
          await desktop.writeRenderChunk(renderId, 'video', frameBuffer as ArrayBuffer);
          if (frameIndex % 2 === 0 || frameIndex === totalFrames - 1) {
            const percent = 12 + Math.round(((frameIndex + 1) / totalFrames) * 87);
            setProgress(Math.min(99, percent));
            setFrameLabel('Encoding frame ' + (frameIndex + 1) + '/' + totalFrames + ' · H.264/AAC');
          }
        }
        // Yield periodically so progress and cancel controls stay responsive without
        // throttling every offline frame to the monitor refresh rate.
        if (frameIndex % 4 === 3 || frameIndex === totalFrames - 1) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
      }

      if (cyclesSelected && cyclesSessionId) {
        setProgress(84);
        setFrameLabel('Rendering Cycles multilayer EXR master...');
        const result = await desktop.finishCyclesTimelineRender(cyclesSessionId);
        activeCyclesSessionIdRef.current = null;
        cyclesSessionId = null;
        const asset: ProjectAsset = {
          id: 'render_' + result.id,
          name: result.name,
          kind: 'video',
          src: result.src,
          duration: result.duration,
          width: result.width,
          height: result.height,
          thumbnail: renderThumbnail,
        };
        onRenderAdded?.(asset);
        setProgress(100);
        setFrameLabel('Cycles EXR master + H.264/AAC preview saved');
        setCompletedRender({ id: result.id, name: result.name, size: result.size });
        setStatus('done');
        return;
      }

      if (!renderId) throw new Error('Native render session was lost.');
      await desktop.endRenderStream(renderId, 'video');
      setFrameLabel('Finalizing MP4 container...');
      const result = await desktop.finishNativeRender(renderId);
      activeRenderIdRef.current = null;
      renderId = null;

      const asset: ProjectAsset = {
        id: 'render_' + result.id,
        name: result.name,
        kind: 'video',
        src: result.src,
        duration: result.duration,
        width: result.width,
        height: result.height,
        thumbnail: renderThumbnail,
      };
      onRenderAdded?.(asset);
      setProgress(100);
      setFrameLabel('Saved to Videos · Kinetix Editor Renders');
      setCompletedRender({ id: result.id, name: result.name, size: result.size });
      setStatus('done');
    } catch (err) {
      if (renderId) {
        await desktop.cancelNativeRender(renderId).catch(() => false);
        if (activeRenderIdRef.current === renderId) activeRenderIdRef.current = null;
      }
      if (cyclesSessionId) {
        await desktop.cancelCyclesTimelineRender?.(cyclesSessionId).catch(() => false);
        if (activeCyclesSessionIdRef.current === cyclesSessionId) activeCyclesSessionIdRef.current = null;
      }
      if (abortRef.current) { setStatus('idle'); return; }
      setErrorMsg(err instanceof Error ? err.message : 'Native FFmpeg render failed.');
      setStatus('error');
    }
  };

  const handleClose = () => {
    abortRef.current = true;
    const renderId = activeRenderIdRef.current;
    activeRenderIdRef.current = null;
    if (renderId) void window.kinetixDesktop?.cancelNativeRender(renderId);
    const cyclesSessionId = activeCyclesSessionIdRef.current;
    activeCyclesSessionIdRef.current = null;
    if (cyclesSessionId) void window.kinetixDesktop?.cancelCyclesTimelineRender(cyclesSessionId);
    setStatus('idle');
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md bg-[#181A1F] border border-[#2B303A] rounded-lg shadow-2xl overflow-hidden">
        <div className="px-4 py-3 bg-[#14161A] border-b border-[#2B303A] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Film className="w-4 h-4 text-[#3B82F6]" />
            <h2
              id="export-modal-title"
              className="text-sm font-semibold text-white"
            >
              Export Master Render (Up to 4K)
            </h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close Export Modal"
            className="p-1 rounded text-[#9BA1AD] hover:text-white hover:bg-[#232730]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-[#9BA1AD] mb-1">Frame Renderer</label>
              <select
                aria-label="Frame renderer"
                disabled={status === 'rendering'}
                value={renderEngine}
                onChange={(event) => setRenderEngine(event.target.value as 'native' | 'cycles')}
                className="w-full bg-[#111215] border border-[#2B303A] rounded px-2.5 py-1.5 text-xs text-white"
              >
                <option value="native">Canvas 2D / 2.5D + FFmpeg</option>
                <option value="cycles">Cycles Hybrid Master · EXR</option>
              </select>
            </div>
            <div>
              <label
                htmlFor="export-aspect-select"
                className="block text-[11px] text-[#9BA1AD] mb-1"
              >
                Aspect Ratio / Crop
              </label>
              <select
                id="export-aspect-select"
                disabled={status === 'rendering'}
                value={aspectId}
                onChange={(e) => setAspectId(e.target.value)}
                className="w-full bg-[#111215] border border-[#2B303A] rounded px-2.5 py-1.5 text-xs text-white"
              >
                {ASPECT_PRESETS.map((item) => (
                  <option key={item.id} value={item.id}>{item.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label
                htmlFor="export-res-select"
                className="block text-[11px] text-[#9BA1AD] mb-1"
              >
                Resolution (HD → 4K)
              </label>
              <select
                id="export-res-select"
                disabled={status === 'rendering'}
                value={resId}
                onChange={(e) => setResId(e.target.value)}
                className="w-full bg-[#111215] border border-[#2B303A] rounded px-2.5 py-1.5 text-xs text-white"
              >
                {RESOLUTION_PRESETS.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="export-fps-select"
                className="block text-[11px] text-[#9BA1AD] mb-1"
              >
                Frame Rate
              </label>
              <select
                id="export-fps-select"
                disabled={status === 'rendering'}
                value={exportFps}
                onChange={(e) => setExportFps(Number(e.target.value))}
                className="w-full bg-[#111215] border border-[#2B303A] rounded px-2.5 py-1.5 text-xs text-white"
              >
                <option value={24}>24 fps (Cinema)</option>
                <option value={30}>30 fps (Standard)</option>
                <option value={60}>60 fps (High Motion)</option>
              </select>
            </div>


            <div className="flex flex-col justify-end">
              <span className="block text-[11px] text-[#9BA1AD] mb-1">Export Quality</span>
              <div className="rounded border border-[#2B303A] bg-[#111215] px-2.5 py-1.5 text-xs text-[#E6E8EC]">
                {renderEngine === 'cycles' ? '128 Cycles samples · 16-bit multilayer EXR + H.264/AAC' : 'Master · H.264 CRF 16 · Slow · AAC 256k'}
              </div>
            </div>
          </div>

          {renderEngine === 'cycles' && (
            <div className="rounded border border-[#496848] bg-[#142218] p-2.5 text-[10px] leading-relaxed text-[#DDEED7]">
              Full timeline composite: Canvas evaluates all visible tracks, transitions, masks and editor effects frame-by-frame; Blender Cycles then renders those frames to a scene-linear EXR master. Effects are baked into the source frames, not translated into native Cycles nodes.
            </div>
          )}
          <div className="rounded bg-[#111215] border border-[#262B34] p-3 text-xs text-[#9BA1AD] space-y-1">
            <div className="flex justify-between">
              <span>Output Dimensions</span>
              <span className="text-[#E6E8EC] font-mono-tabular">
                {outW} × {outH}
              </span>
            </div>
            <div className="flex justify-between">
              <span>Codec / Quality</span>
              <span className="text-[#E6E8EC] font-mono-tabular">
                H.264 CRF 16 · slow · AAC 256k
              </span>
            </div>
            <div className="flex justify-between">
              <span>Render Duration</span>
              <span className="text-[#E6E8EC] font-mono-tabular">
                {exportDuration.toFixed(1)}s ({startSec.toFixed(1)}s → {endSec.toFixed(1)}s)
              </span>
            </div>
          </div>

          {status === 'rendering' && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <span className="text-[#C8CDD6]">
                  Rendering {resId.toUpperCase()} {frameLabel ? `(${frameLabel})` : 'frames...'}
                </span>
                <span className="font-mono-tabular text-[#3B82F6]">
                  {progress}%
                </span>
              </div>
              <div className="h-2 bg-[#111215] rounded overflow-hidden border border-[#2B303A]">
                <div
                  style={{ width: `${progress}%` }}
                  className="h-full bg-[#3B82F6] transition-all duration-100"
                />
              </div>
            </div>
          )}

          {status === 'done' && completedRender && (
            <div className="p-3 rounded bg-[#14B8A6]/10 border border-[#14B8A6]/40 space-y-1.5">
              <div className="flex items-center gap-2 text-xs text-[#5EEAD4]">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{renderEngine === 'cycles' ? 'Cycles master complete · ' : 'Render complete · '}{outW}×{outH} · H.264/AAC MP4</span>
              </div>
              <div className="text-[11px] text-[#A7F3D0] break-all">{completedRender.name}</div>
              <div className="text-[11px] text-[#9BA1AD]">
                Saved to Videos \\ Kinetix Editor Renders and added to Project Bin ({(completedRender.size / (1024 * 1024)).toFixed(1)} MB). No folder permission prompt is required.
              </div>
              <button type="button" onClick={() => void window.kinetixDesktop?.revealRenderedMedia(completedRender.id)} className="mt-1 flex items-center gap-1.5 rounded-md border border-[#278779]/60 bg-[#173B36] px-2.5 py-1.5 text-[11px] font-semibold text-[#A7F3D0] hover:bg-[#1D5148]">
                <FolderOpen className="h-3.5 w-3.5" /> Show in Folder
              </button>
            </div>
          )}

          {status === 'error' && (
            <div className="p-3 rounded bg-[#EF4444]/10 border border-[#EF4444]/40 flex items-center gap-2 text-xs text-[#FCA5A5]">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        <div className="px-4 py-3 bg-[#14161A] border-t border-[#2B303A] flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleSnapshotPng}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#232730] hover:bg-[#2C313D] text-xs font-medium text-[#E6E8EC]"
          >
            <Camera className="w-3.5 h-3.5 text-[#14B8A6]" />
            <span>PNG Snapshot</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleClose}
              className="px-3 py-1.5 rounded bg-[#232730] hover:bg-[#2C313D] text-xs font-medium text-[#E6E8EC]"
            >
              Close
            </button>
            <button
              type="button"
              disabled={status === 'rendering' || !hasContent}
              onClick={handleStartRender}
              className="px-4 py-1.5 rounded bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-50 text-xs font-semibold text-white"
            >
              {status === 'rendering' ? 'Rendering...' : renderEngine === 'cycles' ? 'Render Cycles Master' : 'Start Render'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
