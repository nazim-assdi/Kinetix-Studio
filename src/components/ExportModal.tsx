import React, { useEffect, useRef, useState } from 'react';
import { X, Film, CheckCircle2, AlertCircle, Camera, FolderOpen } from 'lucide-react';
import {
  CompositionSettings,
  TimelineClip,
  TimelineTrack,
  WorkAreaRange,
} from '../types/editor';
import {
  awaitMediaReadyForFrame,
  MediaCache,
  renderCompositionFrame,
  settleNativeOpenFxFrame,
} from '../renderer/canvasRenderer';
import { renderTimelineAudioPcm } from '../renderer/offlineAudioRenderer';
import type { ProjectAsset } from '../types/editor';
import {
  createHdrTimelineCompositor,
  encodeHdr10Rec2020Rgba64,
  linearFloat32ToSrgb8Display,
  srgb8ToLinearFloat32,
} from '../renderer/hdrTimelineCompositor';

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  composition: CompositionSettings;
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  mediaCache: MediaCache;
  playheadTime?: number;
  workArea?: WorkAreaRange;
  onRenderAdded?: (asset: ProjectAsset) => void;
}

const RESOLUTION_PRESETS = [
  { id: '720p', label: '720p HD (1280×720)', width: 1280, height: 720, bitrate: 12_000_000 },
  { id: '1080p', label: '1080p Full HD (1920×1080)', width: 1920, height: 1080, bitrate: 24_000_000 },
  { id: '2k', label: '2K QHD (2560×1440)', width: 2560, height: 1440, bitrate: 38_000_000 },
  { id: '4k', label: '4K UHD (3840×2160)', width: 3840, height: 2160, bitrate: 70_000_000 },
] as const;

type ExportQualityId = 'compact' | 'balanced' | 'master' | 'max' | 'fast';

const QUALITY_PRESETS = [
  { id: 'compact', label: 'Compact · smaller file', crf: 22, preset: 'slow', audioBitrate: '160k' },
  { id: 'balanced', label: 'Balanced · recommended', crf: 20, preset: 'medium', audioBitrate: '192k' },
  { id: 'master', label: 'Master · high quality', crf: 16, preset: 'slow', audioBitrate: '256k' },
  { id: 'max', label: 'Kinetix Max · very slow / lowest loss', crf: 12, preset: 'veryslow', audioBitrate: '320k' },
  { id: 'fast', label: 'Fast export', crf: 21, preset: 'veryfast', audioBitrate: '160k' },
] as const;

const EXPORT_FORMATS = [
  { id: 'h264', label: 'H.264 · MP4 Delivery', codec: 'H.264 / AAC', container: 'MP4', spec: 'Compressed 8-bit 4:2:0 delivery export.', note: 'Best for YouTube, social media and broad playback compatibility.' },
  { id: 'prores422', label: 'ProRes 422 · MOV', codec: 'ProRes 422 / PCM 24-bit', container: 'MOV', spec: '10-bit 4:2:2 intraframe mezzanine master.', note: 'High-quality editing master. ProRes is visually high quality, not mathematically lossless.' },
  { id: 'prores422hq', label: 'ProRes 422 HQ · MOV', codec: 'ProRes 422 HQ / PCM 24-bit', container: 'MOV', spec: '10-bit 4:2:2 high-data-rate mezzanine master.', note: 'Recommended professional master for further editing, grading and handoff.' },
  { id: 'prores4444', label: 'ProRes 4444 + Alpha · MOV', codec: 'ProRes 4444 / PCM 24-bit', container: 'MOV', spec: '4:4:4:4 master with an alpha channel.', note: 'For alpha-capable compositing workflows. Alpha is retained from the rendered RGBA canvas.' },
  { id: 'dnxhrhq', label: 'DNxHR HQ · MOV', codec: 'DNxHR HQ / PCM 24-bit', container: 'MOV', spec: '8-bit 4:2:2 DNxHR mezzanine master.', note: 'Avid-friendly high-quality intermediate for editing and finishing.' },
  { id: 'dnxhrhqx', label: 'DNxHR HQX · MOV', codec: 'DNxHR HQX / PCM 24-bit', container: 'MOV', spec: '10-bit 4:2:2 DNxHR mezzanine master.', note: 'High-bit-depth intermediate; source frames are currently rendered as 8-bit RGBA.' },
  { id: 'dnxhr444', label: 'DNxHR 444 · MOV', codec: 'DNxHR 444 / PCM 24-bit', container: 'MOV', spec: '10-bit 4:4:4 DNxHR mezzanine master.', note: 'For 4:4:4 finishing pipelines; source frames are currently rendered as 8-bit RGBA.' },
  { id: 'ffv1', label: 'FFV1 · Mathematically Lossless · MKV', codec: 'FFV1 / PCM 24-bit', container: 'MKV', spec: 'Lossless RGB video plus lossless PCM audio.', note: 'Preserves every rendered pixel and PCM sample exactly. It cannot restore detail beyond the current 8-bit RGBA renderer.' },
] as const;

type ExportFormatId = (typeof EXPORT_FORMATS)[number]['id'];

const ASPECT_PRESETS = [
  { id: 'sequence', label: 'Use Sequence', ratio: null },
  { id: '16:9', label: 'YouTube · 16:9', ratio: 16 / 9 },
  { id: '9:16', label: 'Reels / TikTok · 9:16', ratio: 9 / 16 },
  { id: '1:1', label: 'Square · 1:1', ratio: 1 },
  { id: '4:5', label: 'Facebook Feed · 4:5', ratio: 4 / 5 },
  { id: '4:3', label: 'Classic · 4:3', ratio: 4 / 3 },
  { id: '2.39:1', label: 'Cinema · 2.39:1', ratio: 2.39 },
] as const;

function getDefaultResolutionId(width: number, height: number): string {
  const longSide = Math.max(width, height);
  if (longSide >= 3840) return '4k';
  if (longSide >= 2560) return '2k';
  if (longSide >= 1920) return '1080p';
  return '720p';
}

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  onClose,
  composition,
  tracks,
  clips,
  mediaCache,
  playheadTime = 0,
  workArea,
  onRenderAdded,
}) => {
  const [resId, setResId] = useState<string>(() => getDefaultResolutionId(composition.width, composition.height));
  const [aspectId, setAspectId] = useState<string>('sequence');
  const [exportFps, setExportFps] = useState(composition.fps);
  const [qualityId, setQualityId] = useState<ExportQualityId>('master');
  const [formatId, setFormatId] = useState<ExportFormatId>('prores422hq');
  const [motionBlurEnabled, setMotionBlurEnabled] = useState(false);
  const [motionBlurAngle, setMotionBlurAngle] = useState(180);
  const [motionBlurSamples, setMotionBlurSamples] = useState<2 | 4 | 8>(4);
  const [linearWorkingColorEnabled, setLinearWorkingColorEnabled] = useState(false);
  const [hdr10Enabled, setHdr10Enabled] = useState(false);
  const [linearExposureStops, setLinearExposureStops] = useState(0);
  const [linearContrast, setLinearContrast] = useState(1);
  const [linearSaturation, setLinearSaturation] = useState(1);
  const [rangeMode, setRangeMode] = useState<'full' | 'workArea'>(
    workArea?.enabled ? 'workArea' : 'full'
  );
  const [status, setStatus] = useState<'idle' | 'rendering' | 'done' | 'error'>(
    'idle'
  );
  const [progress, setProgress] = useState(0);
  const [frameLabel, setFrameLabel] = useState<string>('');
  const [completedRender, setCompletedRender] = useState<{ id: string; name: string; size: number } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const abortRef = useRef(false);
  const activeRenderIdRef = useRef<string | null>(null);

  useEffect(() => {
    setExportFps(composition.fps);
  }, [composition.fps]);

  useEffect(() => {
    setResId(getDefaultResolutionId(composition.width, composition.height));
  }, [composition.width, composition.height]);

  useEffect(() => {
    return () => {
      abortRef.current = true;
      const renderId = activeRenderIdRef.current;
      if (renderId) void window.kinetixDesktop?.cancelNativeRender(renderId);
    };
  }, []);

  if (!isOpen) return null;

  const preset =
    RESOLUTION_PRESETS.find((r) => r.id === resId) ?? RESOLUTION_PRESETS[1];
  const aspectPreset = ASPECT_PRESETS.find((item) => item.id === aspectId) ?? ASPECT_PRESETS[0];
  const qualityPreset = QUALITY_PRESETS.find((item) => item.id === qualityId) ?? QUALITY_PRESETS[0];
  const formatPreset = EXPORT_FORMATS.find((item) => item.id === formatId) ?? EXPORT_FORMATS[2];
  const hdr10Supported = ['prores422hq', 'prores4444', 'dnxhrhqx', 'dnxhr444'].includes(formatId);
  const hdr10Active = hdr10Enabled && hdr10Supported;
  const exportRatio = aspectPreset.ratio ?? composition.width / Math.max(1, composition.height);
  const portrait = exportRatio < 1;
  const outW = portrait ? preset.height : preset.width;
  const outH = Math.max(1, Math.round(outW / exportRatio));

  const contentEndTime = clips.reduce((end, clip) => Math.max(end, clip.start + clip.duration), 0);
  const renderEndLimit = Math.max(0.2, contentEndTime);
  const startSec = rangeMode === 'workArea' && workArea
    ? Math.min(Math.max(0, workArea.inTime), Math.max(0, renderEndLimit - 0.2))
    : 0;
  const endSec = rangeMode === 'workArea' && workArea
    ? Math.min(renderEndLimit, Math.max(startSec + 0.2, workArea.outTime))
    : renderEndLimit;
  const exportDuration = Number((endSec - startSec).toFixed(2));

  const handleSnapshotPng = async () => {
    try {
      await awaitMediaReadyForFrame(mediaCache, clips, playheadTime, composition.fps);
      const offscreen = document.createElement('canvas');
      offscreen.width = outW;
      offscreen.height = outH;
      await settleNativeOpenFxFrame(mediaCache, () => renderCompositionFrame({
        canvas: offscreen,
        composition: {
        ...composition,
        width: outW,
        height: outH,
        fitMode: aspectId === 'sequence' ? composition.fitMode ?? 'contain' : 'cover',
      },
        tracks,
        clips,
        playheadTime,
        selectedClipId: null,
        showSafeMargins: false,
        showTransparencyGrid: false,
        cameraAngle: 'active',
        isPlaying: false,
        mediaCache,
        drawGizmo: false,
        quality: 'final',
      }));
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
    const desktop = window.kinetixDesktop;
    if (!desktop?.startNativeRender || !desktop.writeRenderChunk || !desktop.endRenderStream || !desktop.finishNativeRender) {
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
    let hdrCompositor: Awaited<ReturnType<typeof createHdrTimelineCompositor>> | null = null;

    try {
      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('Could not create the off-screen render canvas.');

      // Mix all timeline audio offline at a fixed 48 kHz clock. FFmpeg muxes this
      // PCM stream with H.264 video, so the final MP4 has one consistent timeline.
      setFrameLabel('Mixing timeline audio...');
      let pcm = await renderTimelineAudioPcm({
        clips,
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

      const renderSession = await desktop.startNativeRender({
        width: outW,
        height: outH,
        fps: exportFps,
        duration: exportDuration,
        projectName: composition.name,
        quality: qualityId,
        format: formatId,
        hdr10: hdr10Active,
      });
      renderId = renderSession.renderId;
      activeRenderIdRef.current = renderId;
      if (linearWorkingColorEnabled || hdr10Active) {
        setFrameLabel('Preparing Float32 scene-linear colour pipeline...');
        hdrCompositor = await createHdrTimelineCompositor(true);
        setFrameLabel('Float32 finishing active · ' + hdrCompositor.backend.toUpperCase());
      }
      if (renderSession.audioSampleRate !== 48_000) {
        throw new Error('Native Media Core returned an unsupported audio sample rate.');
      }
      // The legacy export duration is rounded to centiseconds. Align the offline
      // mix to the C++ sample clock by trimming excess samples or padding silence.
      const expectedPcmFloats = renderSession.audioSampleFrames * 2;
      if (pcm.length !== expectedPcmFloats) {
        const alignedPcm = new Float32Array(expectedPcmFloats);
        alignedPcm.set(pcm.subarray(0, Math.min(pcm.length, expectedPcmFloats)));
        pcm = alignedPcm;
      }
      const expectedVideoFrameBytes = outW * outH * (hdr10Active ? 8 : 4);
      if (renderSession.rgbaFrameBytes !== outW * outH * 4 ||
          renderSession.videoFrameBytes !== expectedVideoFrameBytes || renderSession.frameCount < 1 ||
          renderSession.timeBaseNumerator < 1 || renderSession.timeBaseDenominator < 1) {
        throw new Error('Native Media Core returned an incompatible frame schedule.');
      }

      // Feed PCM first and close that input. FFmpeg can then read video frames
      // continuously without waiting on an audio pipe that has not been written.
      const audioChunkFloats = 512 * 1024;
      const audioTotalChunks = Math.ceil(pcm.length / audioChunkFloats);
      for (let offset = 0, chunkIndex = 0; offset < pcm.length; offset += audioChunkFloats, chunkIndex++) {
        if (abortRef.current) throw new Error('Render cancelled.');
        const chunk = pcm.slice(offset, Math.min(pcm.length, offset + audioChunkFloats));
        await desktop.writeRenderChunk(renderId, 'audio', chunk.buffer as ArrayBuffer);
        setProgress(8 + Math.round(((chunkIndex + 1) / Math.max(1, audioTotalChunks)) * 4));
      }
      await desktop.endRenderStream(renderId, 'audio');

      // C++ supplies the authoritative integer frame count and rational PTS base.
      const totalFrames = renderSession.frameCount;
      let renderThumbnail: string | undefined;
      const frameComposition = {
        ...composition,
        width: outW,
        height: outH,
        fitMode: aspectId === 'sequence' ? composition.fitMode ?? 'contain' : 'cover',
      };
      const temporalSampleCanvas = motionBlurEnabled ? document.createElement('canvas') : null;
      if (temporalSampleCanvas) {
        temporalSampleCanvas.width = outW;
        temporalSampleCanvas.height = outH;
      }

      for (let frameIndex = 0; frameIndex < totalFrames; frameIndex++) {
        if (abortRef.current) throw new Error('Render cancelled.');
        const ptsSeconds = frameIndex * renderSession.timeBaseNumerator / renderSession.timeBaseDenominator;
        const time = Math.min(endSec, startSec + ptsSeconds);
        if (motionBlurEnabled && temporalSampleCanvas) {
          context.clearRect(0, 0, outW, outH);
          context.globalCompositeOperation = 'lighter';
          context.globalAlpha = 1 / motionBlurSamples;
          const shutterSpan = (motionBlurAngle / 360) / exportFps;
          for (let sampleIndex = 0; sampleIndex < motionBlurSamples; sampleIndex++) {
            if (abortRef.current) throw new Error('Render cancelled.');
            const sampleOffset = ((sampleIndex + 0.5) / motionBlurSamples - 0.5) * shutterSpan;
            const sampleTime = Math.max(startSec, Math.min(Math.max(startSec, endSec - 0.0001), time + sampleOffset));
            await awaitMediaReadyForFrame(mediaCache, clips, sampleTime, exportFps);
            await settleNativeOpenFxFrame(mediaCache, () => renderCompositionFrame({
              canvas: temporalSampleCanvas,
              composition: frameComposition,
              tracks,
              clips,
              playheadTime: sampleTime,
              selectedClipId: null,
              showSafeMargins: false,
              showTransparencyGrid: false,
              cameraAngle: 'active',
              isPlaying: false,
              mediaCache,
              drawGizmo: false,
              quality: 'final',
            }));
            context.drawImage(temporalSampleCanvas, 0, 0);
          }
          context.globalAlpha = 1;
          context.globalCompositeOperation = 'source-over';
        } else {
          await awaitMediaReadyForFrame(mediaCache, clips, time, exportFps);
          await settleNativeOpenFxFrame(mediaCache, () => renderCompositionFrame({
            canvas,
            composition: frameComposition,
            tracks,
            clips,
            playheadTime: time,
            selectedClipId: null,
            showSafeMargins: false,
            showTransparencyGrid: false,
            cameraAngle: 'active',
            isPlaying: false,
            mediaCache,
            drawGizmo: false,
            quality: 'final',
          }));
        }
        if (abortRef.current) throw new Error('Render cancelled.');

        const pixels = context.getImageData(0, 0, outW, outH);
        let outputPixels: Uint8Array | Uint8ClampedArray | Uint16Array = pixels.data;
        if (hdrCompositor) {
          const sceneLinear = srgb8ToLinearFloat32(pixels.data);
          const transparentOverlay = new Float32Array(sceneLinear.length);
          const graded = await hdrCompositor.composite(
            sceneLinear, transparentOverlay, outW, outH, {
              exposureStops: linearExposureStops,
              contrast: linearContrast,
              saturation: linearSaturation,
              primaries: 'rec709',
            }
          );
          outputPixels = hdr10Active
            ? encodeHdr10Rec2020Rgba64(graded, 100, 1000)
            : linearFloat32ToSrgb8Display(graded);
        }
        if (frameIndex === 0) {
          try { renderThumbnail = canvas.toDataURL('image/jpeg', 0.72); } catch { /* Thumbnail is optional. */ }
        }
        // IPC sends a compact transferable payload per frame and waits for the
        // native pipe write to complete, preventing an unbounded frame queue.
        const pixelData = outputPixels;
        const frameBuffer = pixelData.byteOffset === 0 && pixelData.byteLength === pixelData.buffer.byteLength
          ? pixelData.buffer
          : pixelData.buffer.slice(pixelData.byteOffset, pixelData.byteOffset + pixelData.byteLength);
        if (frameBuffer.byteLength !== renderSession.videoFrameBytes) {
          throw new Error('Rendered video frame size does not match the native media-core input format.');
        }
        await desktop.writeRenderChunk(renderId, 'video', frameBuffer as ArrayBuffer);

        if (frameIndex % 2 === 0 || frameIndex === totalFrames - 1) {
          const percent = 12 + Math.round(((frameIndex + 1) / totalFrames) * 87);
          setProgress(Math.min(99, percent));
          setFrameLabel(`Encoding frame ${frameIndex + 1}/${totalFrames} · ${formatPreset.codec}`);
        }
        // Yield periodically so progress and cancel controls stay responsive without
        // throttling every offline frame to the monitor refresh rate.
        if (frameIndex % 4 === 3 || frameIndex === totalFrames - 1) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
      }

      await desktop.endRenderStream(renderId, 'video');
      setFrameLabel(`Finalizing ${formatPreset.container} master...`);
      const result = await desktop.finishNativeRender(renderId);
      activeRenderIdRef.current = null;
      renderId = null;

      const asset: ProjectAsset = {
        id: `render_${result.id}`,
        name: result.name,
        kind: 'video',
        src: result.src,
        duration: result.duration,
        width: result.width,
        height: result.height,
        thumbnail: renderThumbnail,
      };
      // Mezzanine and FFV1 masters are often not browser-decodable; only add
      // the broadly playable H.264 delivery file to the live Project Bin.
      if (formatId === 'h264') onRenderAdded?.(asset);
      setProgress(100);
      setFrameLabel(formatId === 'h264'
        ? 'Saved to Videos · Kinetix Editor Renders'
        : 'Master saved to Videos · use Show in Folder to open in a compatible editor');
      setCompletedRender({ id: result.id, name: result.name, size: result.size });
      setStatus('done');
    } catch (err) {
      if (renderId) {
        await desktop.cancelNativeRender(renderId).catch(() => false);
        if (activeRenderIdRef.current === renderId) activeRenderIdRef.current = null;
      }
      if (abortRef.current) { setStatus('idle'); return; }
      setErrorMsg(err instanceof Error ? err.message : 'Native FFmpeg render failed.');
      setStatus('error');
    } finally {
      hdrCompositor?.destroy();
    }
  };

  const handleClose = () => {
    abortRef.current = true;
    const renderId = activeRenderIdRef.current;
    activeRenderIdRef.current = null;
    if (renderId) void window.kinetixDesktop?.cancelNativeRender(renderId);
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
              <label className="block text-[11px] text-[#9BA1AD] mb-1">Render Engine</label>
              <div className="w-full bg-[#111215] border border-[#2B303A] rounded px-2.5 py-2 text-xs text-white">
                FFmpeg Native Codec · {formatPreset.codec}
              </div>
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

            <div>
              <label
                htmlFor="export-range-select"
                className="block text-[11px] text-[#9BA1AD] mb-1"
              >
                Render Range
              </label>
              <select
                id="export-range-select"
                disabled={status === 'rendering'}
                value={rangeMode}
                onChange={(e) => setRangeMode(e.target.value as 'full' | 'workArea')}
                className="w-full bg-[#111215] border border-[#2B303A] rounded px-2.5 py-1.5 text-xs text-white"
              >
                <option value="full">All Layers (0.0s – {contentEndTime.toFixed(1)}s)</option>
                {workArea && (
                  <option value="workArea">
                    Work Area ({workArea.inTime.toFixed(1)}s – {workArea.outTime.toFixed(1)}s)
                  </option>
                )}
              </select>
            </div>

            <div>
              <label htmlFor="export-format-select" className="block text-[11px] text-[#9BA1AD] mb-1">Master / Delivery Format</label>
              <select
                id="export-format-select"
                disabled={status === 'rendering'}
                value={formatId}
                onChange={(e) => setFormatId(e.target.value as ExportFormatId)}
                className="w-full bg-[#111215] border border-[#2B303A] rounded px-2.5 py-1.5 text-xs text-white"
              >
                {EXPORT_FORMATS.map((item) => (
                  <option key={item.id} value={item.id}>{item.label}</option>
                ))}
              </select>
            </div>
            {formatId === 'h264' && (
              <div>
                <label htmlFor="export-quality-select" className="block text-[11px] text-[#9BA1AD] mb-1">Quality / File Size</label>
                <select
                  id="export-quality-select"
                  disabled={status === 'rendering'}
                  value={qualityId}
                  onChange={(e) => setQualityId(e.target.value as ExportQualityId)}
                  className="w-full bg-[#111215] border border-[#2B303A] rounded px-2.5 py-1.5 text-xs text-white"
                >
                  {QUALITY_PRESETS.map((item) => (
                    <option key={item.id} value={item.id}>{item.label}</option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="rounded border border-[#36516D] bg-[#101B28] p-3 space-y-2">
            <label className="flex items-center gap-2 text-[11px] font-semibold text-[#D4E4F8]">
              <input type="checkbox" checked={linearWorkingColorEnabled} disabled={status === 'rendering'}
                onChange={(event) => setLinearWorkingColorEnabled(event.target.checked)} />
              Float32 Scene-Linear Colour Finishing · WebGPU / CPU Fallback
            </label>
            {linearWorkingColorEnabled && (
              <div className="grid grid-cols-3 gap-2">
                <label className="text-[9px] text-[#91A7C1]">Exposure · {linearExposureStops.toFixed(1)} stops
                  <input type="range" min={-3} max={3} step={0.1} value={linearExposureStops} disabled={status === 'rendering'}
                    onChange={(event) => setLinearExposureStops(Number(event.target.value))}
                    className="mt-1 w-full accent-[#60A5FA]" />
                </label>
                <label className="text-[9px] text-[#91A7C1]">Contrast · {linearContrast.toFixed(2)}
                  <input type="range" min={0.5} max={1.8} step={0.05} value={linearContrast} disabled={status === 'rendering'}
                    onChange={(event) => setLinearContrast(Number(event.target.value))}
                    className="mt-1 w-full accent-[#60A5FA]" />
                </label>
                <label className="text-[9px] text-[#91A7C1]">Saturation · {linearSaturation.toFixed(2)}
                  <input type="range" min={0} max={2} step={0.05} value={linearSaturation} disabled={status === 'rendering'}
                    onChange={(event) => setLinearSaturation(Number(event.target.value))}
                    className="mt-1 w-full accent-[#60A5FA]" />
                </label>
              </div>
            )}
            <p className="text-[9px] leading-4 text-[#7E91AA]">
              The final composition is promoted to Float32 scene-linear RGBA before finishing. WebGPU is used when available; otherwise the CPU path runs. Source decoding, layer effects and primary timeline composition still produce 8-bit sRGB frames, so this cannot restore highlight detail that is absent from the source.
            </p>
          </div>

          <div className="rounded border border-[#36516D] bg-[#101B28] p-3 space-y-2">
            <label className={`flex items-center gap-2 text-[11px] font-semibold ${hdr10Supported ? 'text-[#D4E4F8]' : 'text-[#7E8594]'}`}>
              <input type="checkbox" checked={hdr10Enabled} disabled={status === 'rendering' || !hdr10Supported}
                onChange={(event) => setHdr10Enabled(event.target.checked)} />
              PQ / Rec.2020 · 10-bit HDR master
            </label>
            <p className="text-[9px] leading-4 text-[#7E91AA]">
              {hdr10Supported
                ? 'Writes 16-bit RGBA PQ/Rec.2020 frames into a compatible 10-bit master, tagged BT.2020 / SMPTE ST 2084. SDR content is mapped with 100-nit paper white and a 1,000-nit ceiling; native camera HDR detail is not recovered.'
                : 'Choose ProRes 422 HQ, ProRes 4444, DNxHR HQX or DNxHR 444 to enable PQ / Rec.2020 output.'}
            </p>
          </div>

          <div className="rounded border border-[#33445B] bg-[#101822] p-3 space-y-2">
            <label className="flex items-center gap-2 text-[11px] font-semibold text-[#D4E4F8]">
              <input type="checkbox" checked={motionBlurEnabled} disabled={status === 'rendering'}
                onChange={(event) => setMotionBlurEnabled(event.target.checked)} />
              Export Motion Blur · Temporal Samples
            </label>
            {motionBlurEnabled && (
              <div className="grid grid-cols-2 gap-3">
                <label className="text-[10px] text-[#8FA4BE]">Shutter Angle · {motionBlurAngle}°
                  <input type="range" min={45} max={360} step={15} value={motionBlurAngle} disabled={status === 'rendering'}
                    onChange={(event) => setMotionBlurAngle(Number(event.target.value))}
                    className="mt-1 w-full accent-[#60A5FA]" />
                </label>
                <label className="text-[10px] text-[#8FA4BE]">Temporal Samples
                  <select value={motionBlurSamples} disabled={status === 'rendering'}
                    onChange={(event) => setMotionBlurSamples(Number(event.target.value) as 2 | 4 | 8)}
                    className="mt-1 w-full rounded border border-[#303744] bg-[#0C1015] px-2 py-1.5 text-[10px] text-white">
                    <option value={2}>2 · Faster</option><option value={4}>4 · Balanced</option><option value={8}>8 · Smoothest</option>
                  </select>
                </label>
              </div>
            )}
            <p className="text-[9px] leading-4 text-[#7E91AA]">Each frame is rendered at multiple sub-frame times and blended. More samples improve blur smoothness but increase export time proportionally.</p>
          </div>

          {formatId !== 'h264' && (
            <div className="rounded border border-[#33445B] bg-[#101822] p-3 text-[10px] leading-4 text-[#AFC4DD] space-y-1">
              <p className="font-semibold text-[#D4E4F8]">{formatPreset.spec}</p>
              <p>{formatPreset.note}</p>
              <p>Pipeline note: {hdr10Active ? 'PQ / Rec.2020 10-bit master output is enabled. The upstream source decode and layer renderer remain 8-bit sRGB.' : 'Rendered frames are 8-bit RGBA SDR. 10-bit master codecs preserve that SDR render at higher codec precision; they do not create HDR unless PQ / Rec.2020 is enabled.'}</p>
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
                {formatId === 'h264'
                  ? `H.264 CRF ${qualityPreset.crf} · ${qualityPreset.preset} · AAC ${qualityPreset.audioBitrate}`
                  : hdr10Active ? `PQ / Rec.2020 · 10-bit · ${formatPreset.label}` : formatPreset.spec}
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
                <span>Render complete · {outW}×{outH} · {formatPreset.label}</span>
              </div>
              <div className="text-[11px] text-[#A7F3D0] break-all">{completedRender.name}</div>
              <div className="text-[11px] text-[#9BA1AD]">
                Saved to Videos \\ Kinetix Editor Renders ({(completedRender.size / (1024 * 1024)).toFixed(1)} MB). {formatId === 'h264'
                  ? 'Added to Project Bin for immediate preview.'
                  : 'Master codecs are kept as external master files and are not added to browser preview, since the browser may not decode them.'}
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
              disabled={status === 'rendering'}
              onClick={handleStartRender}
              className="px-4 py-1.5 rounded bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-50 text-xs font-semibold text-white"
            >
              {status === 'rendering' ? 'Rendering...' : 'Start Render'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
