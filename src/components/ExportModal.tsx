import React, { useCallback, useEffect, useRef, useState } from 'react';
import { X, Film, CheckCircle2, AlertCircle, Camera, FolderOpen } from 'lucide-react';
import {
  CompositionSettings,
  TimelineClip,
  TimelineTrack,
  ViewportOrbitState,
} from '../types/editor';
import {
  awaitMediaReadyForFrame,
  createMediaCache,
  MediaCache,
  renderCompositionFrame,
  settleNativeOpenFxFrame,
} from '../renderer/canvasRenderer';
import { renderTimelineAudioPcm } from '../renderer/offlineAudioRenderer';
import { Timeline3DViewport } from './Timeline3DViewport';
import type { ProjectAsset } from '../types/editor';
import { resolveExportRange } from '../engine/exportRange';
import { EXPORT_QUALITY_OPTIONS, isHdr10ExportCompatible, type ExportQualityId } from '../engine/exportSettings';
import { ensureCanvasTextFontLoaded } from '../engine/textFonts';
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
  assets: ProjectAsset[];
  sharedSceneDocument: string;
  orbitView: ViewportOrbitState;
  orbitViewActive: boolean;
  mediaCache: MediaCache;
  playheadTime?: number;
  selectedClipId?: string | null;
  onSaveProjectFile?: (mode: 'automatic' | 'manual') => Promise<{ name: string; size: number; folder: string }>;
  onRenderAdded?: (asset: ProjectAsset) => void;
}

const RESOLUTION_PRESETS = [
  { id: '720p', label: '720p HD (1280×720)', width: 1280, height: 720, bitrate: 12_000_000 },
  { id: '1080p', label: '1080p Full HD (1920×1080)', width: 1920, height: 1080, bitrate: 24_000_000 },
  { id: '2k', label: '2K QHD (2560×1440)', width: 2560, height: 1440, bitrate: 38_000_000 },
  { id: '4k', label: '4K UHD (3840×2160)', width: 3840, height: 2160, bitrate: 70_000_000 },
] as const;

const EXPORT_PROJECT_AUTOSAVE_KEY = 'kinetix_render_project_autosave_v1';

// Scene-linear finishing stays enabled with neutral defaults while its controls
// remain hidden to keep the export panel focused.
const SCENE_LINEAR_FINISHING = {
  enabled: true,
  exposureStops: 0,
  contrast: 1,
  saturation: 1,
} as const;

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
  assets,
  sharedSceneDocument,
  orbitView,
  orbitViewActive,
  mediaCache,
  playheadTime = 0,
  selectedClipId = null,
  onSaveProjectFile,
  onRenderAdded,
}) => {
  const [resId, setResId] = useState<string>(() => getDefaultResolutionId(composition.width, composition.height));
  const [aspectId, setAspectId] = useState<string>('sequence');
  const [exportFps, setExportFps] = useState(composition.fps);
  const [formatId, setFormatId] = useState<ExportFormatId>('h264');
  const [exportQuality, setExportQuality] = useState<ExportQualityId>('master');
  const [hdr10Enabled, setHdr10Enabled] = useState(false);
  const [renderScope, setRenderScope] = useState<'sequence' | 'selected-layer'>('sequence');
  const [autoSaveProjectFile, setAutoSaveProjectFile] = useState(() => {
    try { return window.localStorage.getItem(EXPORT_PROJECT_AUTOSAVE_KEY) !== 'false'; } catch { return true; }
  });
  const [projectSaveStatus, setProjectSaveStatus] = useState('');
  const [status, setStatus] = useState<'idle' | 'rendering' | 'done' | 'error'>(
    'idle'
  );
  const [progress, setProgress] = useState(0);
  const [frameLabel, setFrameLabel] = useState<string>('');
  const [completedRender, setCompletedRender] = useState<{ id: string; name: string; size: number } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const handleOrbitMediaLoaded = useCallback(() => undefined, []);
  const [orbitExportSurface, setOrbitExportSurface] = useState<{
    width: number; height: number; composition: CompositionSettings;
    tracks: TimelineTrack[]; clips: TimelineClip[]; sharedSceneDocument: string;
    orbit: ViewportOrbitState; mediaCache: MediaCache; frameRequest: number;
    playheadTime: number; frameDelta: number;
  } | null>(null);
  const abortRef = useRef(false);
  const activeRenderIdRef = useRef<string | null>(null);
  const orbitSurfaceReadyResolverRef = useRef<(() => void) | null>(null);
  const orbitSurfaceReadyRejectRef = useRef<((error: Error) => void) | null>(null);
  const orbitSurfaceReadyTimerRef = useRef<number | null>(null);
  const orbitFrameSequenceRef = useRef(0);
  const orbitOutputContextRef = useRef<CanvasRenderingContext2D | null>(null);
  const orbitFrameWaitersRef = useRef(new Map<number, { resolve: () => void; reject: (error: Error) => void; timer: number }>());
  const handleOrbitExportReady = useCallback(() => {
    if (orbitSurfaceReadyTimerRef.current !== null) window.clearTimeout(orbitSurfaceReadyTimerRef.current);
    orbitSurfaceReadyTimerRef.current = null;
    orbitSurfaceReadyRejectRef.current = null;
    const resolve = orbitSurfaceReadyResolverRef.current;
    orbitSurfaceReadyResolverRef.current = null;
    resolve?.();
  }, []);
  const handleOrbitFrameRendered = useCallback((requestId: number, sourceCanvas: HTMLCanvasElement) => {
    const waiter = orbitFrameWaitersRef.current.get(requestId);
    if (!waiter) return;
    orbitFrameWaitersRef.current.delete(requestId);
    window.clearTimeout(waiter.timer);
    try {
      const output = orbitOutputContextRef.current;
      if (!output) throw new Error('Orbit export output canvas is not available.');
      output.clearRect(0, 0, output.canvas.width, output.canvas.height);
      output.drawImage(sourceCanvas, 0, 0, output.canvas.width, output.canvas.height);
      waiter.resolve();
    } catch (error) {
      waiter.reject(error instanceof Error ? error : new Error('Could not capture the Orbit 3D frame.'));
    }
  }, []);

  useEffect(() => {
    setExportFps(composition.fps);
  }, [composition.fps]);

  useEffect(() => {
    setResId(getDefaultResolutionId(composition.width, composition.height));
  }, [composition.width, composition.height]);

  useEffect(() => {
    try { window.localStorage.setItem(EXPORT_PROJECT_AUTOSAVE_KEY, String(autoSaveProjectFile)); } catch { /* Keep the setting session-local when storage is unavailable. */ }
  }, [autoSaveProjectFile]);

  useEffect(() => {
    return () => {
      abortRef.current = true;
      const renderId = activeRenderIdRef.current;
      if (renderId) void window.kinetixDesktop?.cancelNativeRender(renderId);
    };
  }, []);

  const requestOrbitExportFrame = useCallback((time: number, frameDelta: number) => new Promise<void>((resolve, reject) => {
    const requestId = ++orbitFrameSequenceRef.current;
    const timer = window.setTimeout(() => {
      orbitFrameWaitersRef.current.delete(requestId);
      reject(new Error(`Orbit 3D preview did not return export frame ${requestId} in time.`));
    }, 30000);
    orbitFrameWaitersRef.current.set(requestId, { resolve, reject, timer });
    setOrbitExportSurface((current) => current
      ? { ...current, frameRequest: requestId, playheadTime: time, frameDelta }
      : current);
  }), []);

  if (!isOpen) return null;

  const preset =
    RESOLUTION_PRESETS.find((r) => r.id === resId) ?? RESOLUTION_PRESETS[1];
  const aspectPreset = ASPECT_PRESETS.find((item) => item.id === aspectId) ?? ASPECT_PRESETS[0];
  const formatPreset = EXPORT_FORMATS.find((item) => item.id === formatId) ?? EXPORT_FORMATS[2];
  const hdr10Compatible = isHdr10ExportCompatible(formatId);
  const hdr10Active = hdr10Enabled && hdr10Compatible;
  // The default scene-linear controls are neutral (0 EV / 1.0 contrast / 1.0
  // saturation). That transform is an exact identity, so avoid allocating
  // full-frame Float32 and WebGPU buffers for 4K exports until a grade changes.
  const sceneLinearPassRequired = SCENE_LINEAR_FINISHING.enabled && (
    SCENE_LINEAR_FINISHING.exposureStops !== 0 ||
    SCENE_LINEAR_FINISHING.contrast !== 1 ||
    SCENE_LINEAR_FINISHING.saturation !== 1
  );
  const exportRatio = aspectPreset.ratio ?? composition.width / Math.max(1, composition.height);
  const portrait = exportRatio < 1;
  const outW = portrait ? preset.height : preset.width;
  const outH = Math.max(1, Math.round(outW / exportRatio));

  const selectedLayerClip = selectedClipId ? clips.find((clip) => clip.id === selectedClipId) ?? null : null;
  const isRenderableVisualClip = (clip: TimelineClip) =>
    !['audio', 'camera', 'light', 'null', 'adjustment'].includes(clip.kind);
  const sequenceVisualClips = clips.filter(isRenderableVisualClip);
  const canRenderSelectedLayer = Boolean(selectedLayerClip && isRenderableVisualClip(selectedLayerClip));
  const canStartRender = orbitViewActive || (renderScope === 'sequence'
    ? sequenceVisualClips.length > 0
    : canRenderSelectedLayer);
  const rotoBrushClips = clips.filter((clip) =>
    isRenderableVisualClip(clip) && clip.rotoBrush?.enabled && clip.rotoBrush.frames.length > 0
  );
  const selectedRoto = selectedLayerClip?.rotoBrush?.enabled && selectedLayerClip.rotoBrush.frames.length > 0
    ? selectedLayerClip.rotoBrush
    : null;
  const rotoModelLabel = (mode: string | undefined) =>
    mode === 'temporal' ? 'Temporal Video · SAM 2.1 Tiny'
      : mode === 'general' ? 'General Object · ISNet'
        : 'Person + Hair · MODNet';
  // Entire Sequence is the default export scope. Selected Layer Only is an
  // explicit opt-in that passes renderOnlyClipId to the frame renderer.
  const exportRange = resolveExportRange(clips);
  const { startSec, endSec, exportDuration } = exportRange;
  const renderTracks = tracks.map((track) => ({ ...track, solo: false }));
  const renderClips = clips.map((clip) => ['camera', 'light'].includes(clip.kind) ? clip : { ...clip, solo: false });
  // Sequence duration is resolved from every timeline layer (including
  // audio-only clips). Mix every audible audio/video source through that end,
  // while the video frame renderer remains restricted to selectedLayerClip.
  const renderAudioClips = renderClips.filter((clip) => clip.kind === 'audio' || clip.kind === 'video');
  const framePreparationClips = orbitViewActive
    ? clips
    : renderScope === 'sequence'
      ? sequenceVisualClips
      : selectedLayerClip ? [selectedLayerClip] : [];

  const handleSnapshotPng = async () => {
    try {
      await Promise.all(clips.filter((clip) => clip.kind === 'text' && clip.textProps).map((clip) =>
        ensureCanvasTextFontLoaded({
          family: clip.textProps?.fontFamily ?? 'Plus Jakarta Sans',
          assetData: clip.textProps?.fontAssetData,
          sampleText: clip.textProps?.text,
          fontSize: clip.textProps?.fontSize,
          fontWeight: clip.textProps?.fontWeight,
          fontStyle: clip.textProps?.fontStyle,
        })
      ));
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

  const handleManualProjectSave = async () => {
    if (!onSaveProjectFile) return;
    setProjectSaveStatus('Saving project file...');
    try {
      const saved = await onSaveProjectFile('manual');
      setProjectSaveStatus(`Saved ${saved.name} · Videos / Kinetix Editor Renders / ${saved.folder}`);
    } catch (error) {
      setProjectSaveStatus(error instanceof Error ? error.message : 'Manual project save failed.');
    }
  };

  const handleStartRender = async () => {
    // Entire Sequence can render without an active selection. Only the explicit
    // Selected Layer Only mode requires a selected visual clip.
    if (!orbitViewActive && renderScope === 'selected-layer' && !canRenderSelectedLayer) {
      setErrorMsg(selectedClipId
        ? 'The selected item is not a renderable visual layer. Select a video, image, text, shape or 3D layer.'
        : 'Select a visual layer on the timeline before rendering.');
      setStatus('error');
      return;
    }
    if (!orbitViewActive && renderScope === 'sequence' && sequenceVisualClips.length === 0) {
      setErrorMsg('Add at least one visual layer to the timeline before rendering the sequence.');
      setStatus('error');
      return;
    }
    const desktop = window.kinetixDesktop;
    if (!desktop?.startNativeRender || !desktop.writeRenderChunk || !desktop.endRenderStream || !desktop.finishNativeRender) {
      setErrorMsg('The native FFmpeg codec engine is available in the Windows desktop build. Open Kinetix Editor from its installer to render.');
      setStatus('error');
      return;
    }

    setStatus('rendering');
    setProgress(0);
    setFrameLabel(autoSaveProjectFile ? 'Saving project file beside render...' : 'Preparing audio mix...');
    setErrorMsg(null);
    setCompletedRender(null);
    abortRef.current = false;
    let renderId: string | null = null;
    let hdrCompositor: Awaited<ReturnType<typeof createHdrTimelineCompositor>> | null = null;
    let renderMediaCache: MediaCache | null = null;

    try {
      setFrameLabel('Loading text fonts...');
      await Promise.all(framePreparationClips.filter((clip) => clip.kind === 'text' && clip.textProps).map((clip) =>
        ensureCanvasTextFontLoaded({
          family: clip.textProps?.fontFamily ?? 'Plus Jakarta Sans',
          assetData: clip.textProps?.fontAssetData,
          sampleText: clip.textProps?.text,
          fontSize: clip.textProps?.fontSize,
          fontWeight: clip.textProps?.fontWeight,
          fontStyle: clip.textProps?.fontStyle,
        })
      ));
      if (abortRef.current) { setStatus('idle'); return; }
      if (autoSaveProjectFile) {
        try {
          if (!onSaveProjectFile) throw new Error('Project file auto-save is unavailable in this build.');
          const savedProject = await onSaveProjectFile('automatic');
          setProjectSaveStatus(`Auto-saved ${savedProject.name} · Videos / Kinetix Editor Renders / ${savedProject.folder}`);
        } catch (saveError) {
          const message = saveError instanceof Error ? saveError.message : 'Project auto-save failed.';
          console.warn('Project sidecar auto-save failed; continuing video render:', saveError);
          setProjectSaveStatus(`Auto-save failed: ${message}`);
        }
        if (abortRef.current) { setStatus('idle'); return; }
      }
      // The monitor and offline renderer must never seek the same video elements.
      const exportMediaCache = createMediaCache();
      exportMediaCache.text3DRenderer = mediaCache.text3DRenderer;
      renderMediaCache = exportMediaCache;
      if (orbitViewActive) {
        // Build each timeline image/video texture in the export cache before
        // mounting the shared Three.js viewport. This avoids its first scene
        // construction capturing null textures and then rebuilding mid-render.
        setFrameLabel('Preparing Orbit scene media textures...');
        const orbitMediaClips = clips.filter((clip) =>
          (clip.kind === 'image' || clip.kind === 'video') &&
          Boolean(clip.src) && clip.duration > 0 &&
          clip.start < endSec && clip.start + clip.duration > startSec
        );
        for (let index = 0; index < orbitMediaClips.length; index++) {
          if (abortRef.current) throw new Error('Render cancelled.');
          const clip = orbitMediaClips[index];
          const sampleTime = Math.max(startSec, clip.start);
          await awaitMediaReadyForFrame(exportMediaCache, [clip], sampleTime, exportFps);
          setProgress(2 + Math.round(((index + 1) / Math.max(1, orbitMediaClips.length)) * 4));
          setFrameLabel(`Preparing Orbit media ${index + 1}/${orbitMediaClips.length}`);
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('Could not create the off-screen render canvas.');

      // Mix all timeline audio offline at a fixed 48 kHz clock. FFmpeg muxes this
      // PCM stream with H.264 video, so the final MP4 has one consistent timeline.
      setFrameLabel('Mixing timeline audio...');
      let pcm = await renderTimelineAudioPcm({
        clips: renderAudioClips,
        tracks: renderTracks,
        startSec,
        endSec,
        fps: exportFps,
        sourcePathsByAssetId: Object.fromEntries(
          assets.filter((asset) => Boolean(asset.sourcePath)).map((asset) => [asset.id, asset.sourcePath!]),
        ),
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
        quality: exportQuality,
        format: formatId,
        hdr10: hdr10Active,
      });
      renderId = renderSession.renderId;
      activeRenderIdRef.current = renderId;
      setFrameLabel(renderSession.hardwareAccelerated
        ? `GPU encoding active · ${renderSession.videoEncoder}`
        : `Software encoding · ${renderSession.videoEncoder}`);
      if (sceneLinearPassRequired || hdr10Active) {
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
      if (orbitViewActive) {
        setFrameLabel('Preparing the same Three.js Orbit scene used by Preview...');
        orbitOutputContextRef.current = context;
        const readyPromise = new Promise<void>((resolve, reject) => {
          orbitSurfaceReadyResolverRef.current = resolve;
          orbitSurfaceReadyRejectRef.current = reject;
          orbitSurfaceReadyTimerRef.current = window.setTimeout(() => {
            orbitSurfaceReadyResolverRef.current = null;
            orbitSurfaceReadyRejectRef.current = null;
            reject(new Error('The Orbit 3D export surface could not finish loading its scene and models.'));
          }, 30000);
        });
        setOrbitExportSurface({
          width: outW,
          height: outH,
          composition,
          tracks,
          clips,
          sharedSceneDocument,
          orbit: orbitView,
          mediaCache: exportMediaCache,
          frameRequest: 0,
          playheadTime: startSec,
          frameDelta: 0,
        });
        await readyPromise;
      }
      for (let frameIndex = 0; frameIndex < totalFrames; frameIndex++) {
        if (abortRef.current) throw new Error('Render cancelled.');
        const ptsSeconds = frameIndex * renderSession.timeBaseNumerator / renderSession.timeBaseDenominator;
        const time = Math.min(endSec, startSec + ptsSeconds);
        await awaitMediaReadyForFrame(exportMediaCache, framePreparationClips, time, exportFps);
        if (orbitViewActive) {
          await requestOrbitExportFrame(time, frameIndex === 0 ? 0 : 1 / exportFps);
        } else {
          await settleNativeOpenFxFrame(exportMediaCache, () => renderCompositionFrame({
            canvas,
            composition: frameComposition,
            tracks: renderTracks,
            clips: renderClips,
            playheadTime: time,
            selectedClipId: null,
            showSafeMargins: false,
            showTransparencyGrid: false,
            cameraAngle: 'active',
            isPlaying: false,
            mediaCache: exportMediaCache,
            drawGizmo: false,
            motionBlurEnabled: true,
            quality: 'final',
            renderOnlyClipId: !orbitViewActive && renderScope === 'selected-layer' ? selectedLayerClip?.id ?? null : null,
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
              exposureStops: SCENE_LINEAR_FINISHING.exposureStops,
              contrast: SCENE_LINEAR_FINISHING.contrast,
              saturation: SCENE_LINEAR_FINISHING.saturation,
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
      if (orbitSurfaceReadyTimerRef.current !== null) window.clearTimeout(orbitSurfaceReadyTimerRef.current);
      orbitSurfaceReadyTimerRef.current = null;
      orbitSurfaceReadyResolverRef.current = null;
      orbitSurfaceReadyRejectRef.current = null;
      orbitFrameWaitersRef.current.forEach((waiter) => {
        window.clearTimeout(waiter.timer);
        waiter.reject(new Error('Orbit 3D export was stopped.'));
      });
      orbitFrameWaitersRef.current.clear();
      orbitOutputContextRef.current = null;
      setOrbitExportSurface(null);
      hdrCompositor?.destroy();
      if (renderMediaCache) {
        for (const video of renderMediaCache.videos.values()) {
          try { video.pause(); video.removeAttribute('src'); video.load(); } catch { /* Release export-only decoder resources. */ }
        }
        renderMediaCache.videos.clear();
        renderMediaCache.images.clear();
        renderMediaCache.scratch.clear();
      }
    }
  };

  const handleClose = () => {
    abortRef.current = true;
    orbitSurfaceReadyRejectRef.current?.(new Error('Render cancelled.'));
    orbitFrameWaitersRef.current.forEach((waiter) => {
      window.clearTimeout(waiter.timer);
      waiter.reject(new Error('Render cancelled.'));
    });
    orbitFrameWaitersRef.current.clear();
    const renderId = activeRenderIdRef.current;
    activeRenderIdRef.current = null;
    if (renderId) void window.kinetixDesktop?.cancelNativeRender(renderId);
    setStatus('idle');
    onClose();
  };

  return (
    <>
    {orbitExportSurface && (
      <div aria-hidden="true" style={{
        position: 'fixed', left: '-10000px', top: 0,
        width: orbitExportSurface.width + 'px', height: orbitExportSurface.height + 'px',
        overflow: 'hidden', pointerEvents: 'none', zIndex: -1,
      }}>
        <Timeline3DViewport
          composition={orbitExportSurface.composition}
          tracks={orbitExportSurface.tracks}
          clips={orbitExportSurface.clips}
          sharedSceneDocument={orbitExportSurface.sharedSceneDocument}
          sharedSceneSelectedObjectId={null}
          playheadTime={orbitExportSurface.playheadTime}
          isPlaying={false}
          selectedClipId={null}
          mediaCache={orbitExportSurface.mediaCache}
          renderTick={0}
          zoomLevel={100}
          orbit={orbitExportSurface.orbit}
          onMediaLoaded={handleOrbitMediaLoaded}
          exportMode
          exportSize={{ width: orbitExportSurface.width, height: orbitExportSurface.height }}
          exportFrameRequest={orbitExportSurface.frameRequest}
          exportFrameDelta={orbitExportSurface.frameDelta}
          onExportReady={handleOrbitExportReady}
          onExportFrameRendered={handleOrbitFrameRendered}
        />
      </div>
    )}
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md max-h-[calc(100vh-2rem)] flex flex-col bg-[#181A1F] border border-[#2B303A] rounded-lg shadow-2xl overflow-hidden">
        <div className="shrink-0 px-4 py-3 bg-[#14161A] border-b border-[#2B303A] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Film className="w-4 h-4 text-[#3B82F6]" />
            <h2
              id="export-modal-title"
              className="text-sm font-semibold text-white"
            >
              Render Export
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

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 space-y-3.5">
          <div className="rounded border border-[#2B303A] bg-[#111215] px-3 py-2.5 min-w-0 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="export-render-scope" className="text-[10px] text-[#9BA1AD]">Render scope</label>
              <select id="export-render-scope" value={orbitViewActive ? 'sequence' : renderScope}
                disabled={status === 'rendering' || orbitViewActive}
                onChange={(event) => setRenderScope(event.target.value as 'sequence' | 'selected-layer')}
                className="rounded border border-[#344054] bg-[#1A202B] px-2 py-1 text-[10px] text-[#E5E7EB]">
                <option value="sequence">Entire Sequence · All Layers</option>
                <option value="selected-layer">Selected Layer Only</option>
              </select>
            </div>
            <div className="text-xs text-white truncate" title={orbitViewActive ? 'The full active Orbit camera and visible 3D timeline scene' : renderScope === 'sequence' ? 'All enabled visible timeline layers' : selectedLayerClip?.name ?? ''}>
              {orbitViewActive
                ? 'Active Orbit camera · Shared 3D scene · Timeline 3D layers'
                : renderScope === 'sequence'
                  ? 'Full composition · ' + sequenceVisualClips.length + ' visual layer(s)'
                  : selectedLayerClip?.name ?? 'No layer selected'}
            </div>
            {renderScope === 'selected-layer' && !orbitViewActive && !canRenderSelectedLayer ? (
              <div className="text-[10px] text-amber-300">Select a visual layer on the timeline</div>
            ) : renderScope === 'sequence' && !orbitViewActive && sequenceVisualClips.length === 0 ? (
              <div className="text-[10px] text-amber-300">Add at least one visual layer before rendering the sequence</div>
            ) : (
              <div className="text-[10px] text-[#9BA1AD]">
                Sequence range · 00:00 → {exportDuration.toFixed(2)}s (longest timeline layer)
              </div>
            )}
            {rotoBrushClips.length > 0 && (
              <div className="rounded border border-[#31534A] bg-[#10221E] px-2.5 py-2">
                <div className="flex items-center gap-1.5 text-[10px] font-semibold text-[#9FE6D3]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#5EEAD4]" />
                  {renderScope === 'selected-layer' && !orbitViewActive && !selectedRoto
                    ? 'Roto Brush · Found on other layers'
                    : 'Roto Brush · Included in render'}
                </div>
                {renderScope === 'selected-layer' && !orbitViewActive ? (
                  selectedRoto ? (
                    <div className="mt-1 text-[10px] text-[#C2D8D0]">
                      {rotoModelLabel(selectedRoto.aiMode)} · {selectedRoto.frames.length} matte frame(s)
                    </div>
                  ) : (
                    <div className="mt-1 text-[10px] text-amber-200">
                      Selected layer has no Roto Brush matte. {rotoBrushClips.length} other Roto Brush layer(s) are in the sequence.
                    </div>
                  )
                ) : (
                  <div className="mt-1 text-[10px] text-[#C2D8D0]">
                    {rotoBrushClips.length} Roto Brush layer(s) · {rotoBrushClips.reduce((sum, clip) => sum + (clip.rotoBrush?.frames.length ?? 0), 0)} matte frame(s)
                  </div>
                )}
              </div>
            )}
          </div>
          <div className="flex items-center justify-between gap-2 rounded border border-[#2B303A] bg-[#14161A] px-3 py-2">
            <label className="flex items-center gap-2 text-[11px] text-[#C8CDD6] min-w-0">
              <input
                type="checkbox"
                checked={autoSaveProjectFile}
                disabled={status === 'rendering'}
                onChange={(event) => setAutoSaveProjectFile(event.target.checked)}
                className="accent-blue-500"
              />
              <span>Auto-save project beside render</span>
            </label>
            <button
              type="button"
              disabled={status === 'rendering' || !onSaveProjectFile}
              onClick={() => void handleManualProjectSave()}
              className="shrink-0 rounded border border-[#3B82F6]/50 bg-[#1C2C45] px-2.5 py-1.5 text-[11px] font-semibold text-[#BFDBFE] hover:bg-[#223B5F] disabled:opacity-50"
            >
              Save Project Now
            </button>
          </div>
          {projectSaveStatus && <div className="text-[10px] text-[#93C5FD] break-words">{projectSaveStatus}</div>}
          <div className="grid grid-cols-2 gap-3">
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
                <option value={25}>25 fps (PAL)</option>
                <option value={30}>30 fps (Standard)</option>
                <option value={50}>50 fps (PAL High Motion)</option>
                <option value={60}>60 fps (High Motion)</option>
              </select>
            </div>


            <div>
              <label htmlFor="export-format-select" className="block text-[11px] text-[#9BA1AD] mb-1">Master / Delivery Format</label>
              <select
                id="export-format-select"
                disabled={status === 'rendering'}
                value={formatId}
                onChange={(e) => {
                  const nextFormat = e.target.value as ExportFormatId;
                  setFormatId(nextFormat);
                  if (!isHdr10ExportCompatible(nextFormat)) setHdr10Enabled(false);
                }}
                className="w-full bg-[#111215] border border-[#2B303A] rounded px-2.5 py-1.5 text-xs text-white"
              >
                {EXPORT_FORMATS.map((item) => (
                  <option key={item.id} value={item.id}>{item.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="export-quality-select" className="block text-[11px] text-[#9BA1AD] mb-1">H.264 Encoding Quality</label>
              <select
                id="export-quality-select"
                disabled={status === 'rendering' || formatId !== 'h264'}
                value={exportQuality}
                onChange={(event) => setExportQuality(event.target.value as ExportQualityId)}
                className="w-full bg-[#111215] border border-[#2B303A] rounded px-2.5 py-1.5 text-xs text-white disabled:opacity-50"
              >
                {EXPORT_QUALITY_OPTIONS.map((option) => (
                  <option key={option.id} value={option.id}>{option.label}</option>
                ))}
              </select>
              <p className="mt-1 text-[9px] leading-relaxed text-[#768396]">
                {formatId === 'h264'
                  ? EXPORT_QUALITY_OPTIONS.find((option) => option.id === exportQuality)?.description
                  : 'Quality selection is only used by the H.264 encoder. Master codecs use their fixed codec profiles.'}
              </p>
            </div>
            <div className="rounded border border-[#2B303A] bg-[#14161A] px-2.5 py-2">
              <label className={`flex items-center gap-2 text-[11px] ${hdr10Compatible ? 'text-[#DCE8F5]' : 'text-[#7D8796]'}`}>
                <input
                  type="checkbox"
                  checked={hdr10Active}
                  disabled={status === 'rendering' || !hdr10Compatible}
                  onChange={(event) => setHdr10Enabled(event.target.checked)}
                  className="accent-blue-500"
                />
                <span>HDR10 · PQ / Rec.2020</span>
              </label>
              <p className="mt-1 text-[9px] leading-relaxed text-[#8291A4]">
                {hdr10Compatible
                  ? 'Outputs a 16-bit PQ / Rec.2020 stream through the scene-linear finishing pipeline. SDR source clips remain limited by their original captured range and bit depth.'
                  : 'Select ProRes 422 HQ / 4444 or DNxHR HQX / 444 to enable HDR10 output.'}
              </p>
              {hdr10Active && outW * outH >= 3840 * 2160 && (
                <p className="mt-1 text-[9px] text-amber-200">4K HDR uses significantly more memory. Close other heavy applications before rendering on low-memory PCs.</p>
              )}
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

        <div className="shrink-0 px-4 py-3 bg-[#14161A] border-t border-[#2B303A] flex items-center justify-between gap-2">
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
              data-testid="export-start-render"
              aria-label="Start Render"
              disabled={status === 'rendering' || !canStartRender}
              onClick={handleStartRender}
              className="px-4 py-1.5 rounded bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-50 text-xs font-semibold text-white"
            >
              {status === 'rendering' ? 'Rendering...' : 'Start Render'}
            </button>
          </div>
        </div>
      </div>
    </div>
    </>
  );
};
