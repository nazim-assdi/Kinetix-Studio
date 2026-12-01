import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Brush, Cpu, Eraser, Loader2, ScanFace, ShieldCheck, Sparkles, XCircle } from 'lucide-react';
import type { TimelineClip } from '../types/editor';
import {
  createMediaPipePersonSegmentationProvider,
  segmentVideoToPersonMattes,
  type MatteFrame,
  type PersonSegmentationProvider,
} from '../engine/personSegmentation';
import {
  deletePersonMatteSequence,
  getPersonMatteFrame,
  savePersonMatteSequence,
  writePersonMatteFrame,
  type PersonMatteSequenceRef,
} from '../engine/personMatteStore';

interface PersonMattePanelProps {
  selectedClip: TimelineClip | null;
  sourceUrl?: string;
  playheadTime: number;
  fps: number;
  onApply: (clipId: string, matte: PersonMatteSequenceRef) => void;
}

function waitForVideo(video: HTMLVideoElement, signal: AbortSignal): Promise<void> {
  if (video.readyState >= HTMLMediaElement.HAVE_METADATA) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      video.removeEventListener('loadedmetadata', done);
      video.removeEventListener('error', failed);
      signal.removeEventListener('abort', aborted);
      clearTimeout(timeout);
    };
    const done = () => { cleanup(); resolve(); };
    const failed = () => { cleanup(); reject(new Error('The selected clip could not be decoded.')); };
    const aborted = () => { cleanup(); reject(new DOMException('Segmentation cancelled.', 'AbortError')); };
    const timeout = window.setTimeout(() => {
      cleanup();
      reject(new Error('Timed out while loading the selected video.'));
    }, 20_000);
    video.addEventListener('loadedmetadata', done, { once: true });
    video.addEventListener('error', failed, { once: true });
    signal.addEventListener('abort', aborted, { once: true });
  });
}

 
function seekPreviewVideoFrame(video: HTMLVideoElement, timeSeconds: number, signal: AbortSignal): Promise<void> {
  if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && Math.abs(video.currentTime - timeSeconds) < 0.002) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      cleanup();
      reject(new Error('Timed out while decoding the selected matte preview frame.'));
    }, 15_000);
    const cleanup = () => {
      window.clearTimeout(timeout);
      video.removeEventListener('seeked', check);
      video.removeEventListener('loadeddata', check);
      video.removeEventListener('timeupdate', check);
      video.removeEventListener('error', failed);
      signal.removeEventListener('abort', aborted);
    };
    const check = () => {
      if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || Math.abs(video.currentTime - timeSeconds) >= 0.002) return;
      cleanup();
      resolve();
    };
    const failed = () => {
      cleanup();
      reject(new Error('The selected source frame could not be decoded for matte editing.'));
    };
    const aborted = () => {
      cleanup();
      reject(new DOMException('Matte preview loading was cancelled.', 'AbortError'));
    };
    video.addEventListener('seeked', check);
    video.addEventListener('loadeddata', check);
    video.addEventListener('timeupdate', check);
    video.addEventListener('error', failed, { once: true });
    signal.addEventListener('abort', aborted, { once: true });
    try {
      video.currentTime = Math.max(0, Math.min(timeSeconds, Math.max(0, video.duration - 0.001)));
      check();
    } catch (error) {
      cleanup();
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

function paintAlphaCircle(alpha: Uint8Array, width: number, height: number, x: number, y: number, radius: number, mode: 'add' | 'erase'): void {
  const left = Math.max(0, Math.floor(x - radius));
  const right = Math.min(width - 1, Math.ceil(x + radius));
  const top = Math.max(0, Math.floor(y - radius));
  const bottom = Math.min(height - 1, Math.ceil(y + radius));
  const squaredRadius = radius * radius;
  for (let py = top; py <= bottom; py++) {
    for (let px = left; px <= right; px++) {
      const dx = px - x;
      const dy = py - y;
      if (dx * dx + dy * dy <= squaredRadius) {
        alpha[py * width + px] = mode === 'add' ? 255 : 0;
      }
    }
  }
}

export const PersonMattePanel: React.FC<PersonMattePanelProps> = ({
  selectedClip,
  sourceUrl,
  playheadTime,
  fps,
  onApply,
}) => {
  const [delegate, setDelegate] = useState<'GPU' | 'CPU' | null>(null);
  const [lowThreshold, setLowThreshold] = useState(0.35);
  const [highThreshold, setHighThreshold] = useState(0.65);
  const [temporalStability, setTemporalStability] = useState(0.18);
  const [progress, setProgress] = useState({ completed: 0, total: 0 });
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('Ready');
  const [brushMode, setBrushMode] = useState<'add' | 'erase'>('add');
  const [brushSize, setBrushSize] = useState(24);
  const [editFrame, setEditFrame] = useState<MatteFrame | null>(null);
  const [sourceFrameRevision, setSourceFrameRevision] = useState(0);
  const [editStatus, setEditStatus] = useState('');
  const editorCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sourceFrameCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const editFrameRef = useRef<MatteFrame | null>(null);
  const paintingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const providerRef = useRef<PersonSegmentationProvider | null>(null);

  useEffect(() => () => {
    abortRef.current?.abort();
    providerRef.current?.close();
  }, []);

  const matteSequence = selectedClip?.personMatte ?? null;
  const editFrameIndex = matteSequence && selectedClip
    ? Math.max(0, Math.min(
        Math.max(0, matteSequence.frameCount - 1),
        Math.floor(Math.max(0, Math.min(selectedClip.duration, playheadTime - selectedClip.start)) * matteSequence.fps)
      ))
    : -1;

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const loadEditorFrame = async () => {
      if (!selectedClip || selectedClip.kind !== 'video' || !matteSequence || editFrameIndex < 0 || !sourceUrl) {
        setEditFrame(null);
        editFrameRef.current = null;
        sourceFrameCanvasRef.current = null;
        setEditStatus('');
        return;
      }
      setEditStatus('Loading the frame at the current playhead…');
      try {
        const frame = await getPersonMatteFrame(matteSequence.id, editFrameIndex);
        if (!frame) {
          if (!cancelled) setEditStatus('No matte exists for this frame.');
          return;
        }
        const video = document.createElement('video');
        video.crossOrigin = 'anonymous';
        video.muted = true;
        video.playsInline = true;
        video.preload = 'auto';
        video.src = sourceUrl;
        try {
          await waitForVideo(video, controller.signal);
          const sourceTime = matteSequence.sourceStartSeconds +
            (editFrameIndex / matteSequence.fps) * matteSequence.sourceRate;
          await seekPreviewVideoFrame(video, sourceTime, controller.signal);
          const sourceCanvas = document.createElement('canvas');
          sourceCanvas.width = frame.width;
          sourceCanvas.height = frame.height;
          const context = sourceCanvas.getContext('2d');
          if (!context) throw new Error('Could not create the matte editor preview canvas.');
          context.drawImage(video, 0, 0, frame.width, frame.height);
          if (!cancelled) {
            sourceFrameCanvasRef.current = sourceCanvas;
            editFrameRef.current = frame;
            setEditFrame(frame);
            setSourceFrameRevision((value) => value + 1);
            setEditStatus('Frame ' + (editFrameIndex + 1).toLocaleString() + ' · Add or erase foreground matte pixels.');
          }
        } finally {
          video.pause();
          video.removeAttribute('src');
          video.load();
        }
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause);
        if (!cancelled && message !== 'Matte preview loading was cancelled.') setEditStatus(message);
      }
    };
    void loadEditorFrame();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [selectedClip?.id, selectedClip?.personMatte?.id, selectedClip?.personMatte?.revision, selectedClip?.start, selectedClip?.duration, sourceUrl, editFrameIndex]);

  useEffect(() => {
    const canvas = editorCanvasRef.current;
    const frame = editFrame;
    const sourceCanvas = sourceFrameCanvasRef.current;
    if (!canvas || !frame || !sourceCanvas) return;
    canvas.width = frame.width;
    canvas.height = frame.height;
    const context = canvas.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, frame.width, frame.height);
    context.drawImage(sourceCanvas, 0, 0, frame.width, frame.height);
    const overlay = document.createElement('canvas');
    overlay.width = frame.width;
    overlay.height = frame.height;
    const overlayContext = overlay.getContext('2d');
    if (!overlayContext) return;
    const pixels = overlayContext.createImageData(frame.width, frame.height);
    for (let index = 0; index < frame.alpha.length; index++) {
      const offset = index * 4;
      pixels.data[offset] = 72;
      pixels.data[offset + 1] = 169;
      pixels.data[offset + 2] = 255;
      pixels.data[offset + 3] = Math.round(frame.alpha[index] * 0.42);
    }
    overlayContext.putImageData(pixels, 0, 0);
    context.drawImage(overlay, 0, 0);
  }, [editFrame, sourceFrameRevision]);

  const pointFromPointer = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const frame = editFrameRef.current;
    if (!frame || rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: Math.max(0, Math.min(frame.width - 1, ((event.clientX - rect.left) / rect.width) * frame.width)),
      y: Math.max(0, Math.min(frame.height - 1, ((event.clientY - rect.top) / rect.height) * frame.height)),
    };
  };

  const paintBetween = (from: { x: number; y: number } | null, to: { x: number; y: number }) => {
    const frame = editFrameRef.current;
    if (!frame) return;
    const radius = Math.max(1, brushSize / 2);
    if (!from) {
      paintAlphaCircle(frame.alpha, frame.width, frame.height, to.x, to.y, radius, brushMode);
    } else {
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const distance = Math.hypot(dx, dy);
      const steps = Math.max(1, Math.ceil(distance / Math.max(1, radius * 0.35)));
      for (let step = 1; step <= steps; step++) {
        const t = step / steps;
        paintAlphaCircle(frame.alpha, frame.width, frame.height, from.x + dx * t, from.y + dy * t, radius, brushMode);
      }
    }
    const updated = { ...frame, alpha: new Uint8Array(frame.alpha) };
    editFrameRef.current = updated;
    setEditFrame(updated);
  };

  const handleBrushDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!editFrameRef.current || running) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    paintingRef.current = true;
    const point = pointFromPointer(event);
    lastPointRef.current = point;
    if (point) paintBetween(null, point);
  };

  const handleBrushMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!paintingRef.current) return;
    event.preventDefault();
    const point = pointFromPointer(event);
    if (!point) return;
    paintBetween(lastPointRef.current, point);
    lastPointRef.current = point;
  };

  const saveBrushEdit = async () => {
    const frame = editFrameRef.current;
    if (!frame || !selectedClip || !matteSequence) return;
    try {
      await writePersonMatteFrame(matteSequence.id, frame);
      const nextReference: PersonMatteSequenceRef = {
        ...matteSequence,
        revision: (matteSequence.revision ?? 0) + 1,
      };
      await savePersonMatteSequence(nextReference);
      onApply(selectedClip.id, nextReference);
      setEditStatus('Frame ' + (frame.frameIndex + 1).toLocaleString() + ' saved · Program Monitor updated.');
    } catch (cause) {
      setEditStatus(cause instanceof Error ? cause.message : 'Could not save the manual matte edit.');
    }
  };

  const handleBrushUp = () => {
    if (!paintingRef.current) return;
    paintingRef.current = false;
    lastPointRef.current = null;
    void saveBrushEdit();
  };

  const canRun = selectedClip?.kind === 'video' && Boolean(sourceUrl) &&
    !selectedClip.reversed && !selectedClip.speedRamp?.length;

  const start = async () => {
    if (!selectedClip || !sourceUrl || selectedClip.kind !== 'video' || running) return;
    if (selectedClip.reversed || selectedClip.speedRamp?.length) {
      setError('Reverse or speed-ramp clips are not supported by this matte pass yet.');
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setError(null);
    setDelegate(null);
    setProgress({ completed: 0, total: 0 });
    setStatus('Loading video and AI model…');
    let video: HTMLVideoElement | null = document.createElement('video');
    let provider: PersonSegmentationProvider | null = null;
    const sequenceId = 'matte_' + crypto.randomUUID();
    try {
      video.crossOrigin = 'anonymous';
      video.muted = true;
      video.playsInline = true;
      video.preload = 'auto';
      video.src = sourceUrl;
      await waitForVideo(video, controller.signal);
      await new Promise<void>((resolve, reject) => {
        if (video && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) { resolve(); return; }
        let timer: number;
        const cleanup = () => {
          if (!video) return;
          video.removeEventListener('loadeddata', onReady);
          video.removeEventListener('error', onError);
          controller.signal.removeEventListener('abort', onAbort);
          window.clearTimeout(timer);
        };
        const onReady = () => { cleanup(); resolve(); };
        const onError = () => { cleanup(); reject(new Error('Could not decode the first video frame.')); };
        const onAbort = () => { cleanup(); reject(new DOMException('Segmentation cancelled.', 'AbortError')); };
        timer = window.setTimeout(() => {
          cleanup();
          reject(new Error('Timed out while decoding the first video frame.'));
        }, 20_000);
        video?.addEventListener('loadeddata', onReady, { once: true });
        video?.addEventListener('error', onError, { once: true });
        controller.signal.addEventListener('abort', onAbort, { once: true });
        video?.load();
      });
      if (!video || !Number.isFinite(video.duration) || video.duration <= 0) {
        throw new Error('The selected source has no valid video duration.');
      }
      const sourceRate = selectedClip.speed ?? 1;
      if (!Number.isFinite(sourceRate) || sourceRate <= 0 || sourceRate > 4) {
        throw new Error('Choose a constant positive clip speed between 0 and 4x for person matte generation.');
      }
      const durationSeconds = Math.min(
        selectedClip.duration,
        Math.max(0, (video.duration - selectedClip.sourceIn) / sourceRate)
      );
      if (durationSeconds <= 0) throw new Error('The selected clip has no available source frames.');
      setStatus('Initialising local person segmentation…');
      provider = await createMediaPipePersonSegmentationProvider({ delegate: 'auto' });
      providerRef.current = provider;
      setDelegate(provider.delegate);
      const reference: PersonMatteSequenceRef = {
        id: sequenceId,
        model: 'MediaPipe Selfie Segmenter',
        modelVersion: 'float16/1',
        fps: Math.max(1, Math.round(fps)),
        frameCount: 0,
        durationSeconds,
        sourceStartSeconds: selectedClip.sourceIn,
        sourceRate,
        sourceWidth: video.videoWidth,
        sourceHeight: video.videoHeight,
        matteWidth: 0,
        matteHeight: 0,
        createdAt: new Date().toISOString(),
      };
      await savePersonMatteSequence(reference);
      setStatus('Generating frame mattes locally…');
      const result = await segmentVideoToPersonMattes(
        video,
        provider,
        { writeFrame: (frame) => writePersonMatteFrame(sequenceId, frame) },
        {
          fps: reference.fps,
          durationSeconds,
          sourceStartSeconds: selectedClip.sourceIn,
          sourceRate,
          lowThreshold,
          highThreshold,
          temporalStability,
          signal: controller.signal,
          onProgress: (completed, total) => {
            setProgress({ completed, total });
            if (completed % 5 === 0 || completed === total) {
              setStatus('Processing frame ' + completed.toLocaleString() + ' / ' + total.toLocaleString());
            }
          },
        }
      );
      const finalReference = {
        ...reference,
        frameCount: result.frameCount,
        matteWidth: result.matteWidth,
        matteHeight: result.matteHeight,
      };
      await savePersonMatteSequence(finalReference);
      onApply(selectedClip.id, finalReference);
      setStatus('Matte ready · attached to selected timeline clip');
    } catch (cause) {
      await deletePersonMatteSequence(sequenceId).catch(() => undefined);
      const message = cause instanceof Error ? cause.message : String(cause);
      if (message !== 'Segmentation cancelled.' && message !== 'Person segmentation was cancelled.') setError(message);
      setStatus(controller.signal.aborted ? 'Cancelled' : 'Could not create matte');
    } finally {
      provider?.close();
      providerRef.current = null;
      video?.pause();
      if (video) {
        video.removeAttribute('src');
        video.load();
      }
      video = null;
      abortRef.current = null;
      setRunning(false);
    }
  };

  const percent = progress.total > 0 ? Math.min(100, (progress.completed / progress.total) * 100) : 0;

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-y-auto p-3 text-[#DDE3EE]">
      <div className="flex items-start gap-3 rounded-lg border border-[#344157] bg-[#182131] p-3">
        <div className="rounded-md border border-[#46638E] bg-[#223652] p-2">
          <ScanFace className="h-5 w-5 text-[#B8D2FF]" />
        </div>
        <div className="min-w-0">
          <div className="text-[12px] font-semibold text-white">AI Person Matte</div>
          <p className="mt-1 text-[10px] leading-4 text-[#9EADC3]">
            Local video segmentation. Creates an alpha matte sequence for the selected clip. No Gemini key or video upload required.
          </p>
        </div>
      </div>

      <div className="rounded-lg border border-[#303947] bg-[#151A22] p-3">
        <div className="text-[10px] uppercase tracking-wider text-[#8E9AAF]">Source clip</div>
        <div className="mt-1 truncate text-[12px] font-medium text-white">{selectedClip?.name ?? 'No clip selected'}</div>
        <div className="mt-1 text-[10px] text-[#8794A8]">
          {selectedClip?.kind === 'video' ? selectedClip.duration.toFixed(2) + 's · ' + Math.round(fps) + ' FPS sequence' : 'Select a video layer in the timeline'}
        </div>
        {selectedClip?.personMatte && (
          <div className="mt-2 flex items-center gap-1.5 text-[10px] text-[#70D8B8]">
            <ShieldCheck className="h-3.5 w-3.5" />
            Existing matte attached · {selectedClip.personMatte.frameCount.toLocaleString()} frames
          </div>
        )}
      </div>

      {matteSequence && editFrame && (
        <div className="space-y-2 rounded-lg border border-[#3A4D67] bg-[#151B25] p-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[11px] font-semibold text-white">Manual Roto Brush</div>
              <div className="mt-0.5 text-[9px] text-[#93A4BA]">Frame {editFrame.frameIndex + 1} · {editFrame.width} × {editFrame.height}</div>
            </div>
            <span className="rounded bg-[#223954] px-2 py-1 text-[9px] text-[#BCD7FA]">Preview edit</span>
          </div>
          <div className="flex gap-1.5">
            <button type="button" onClick={() => setBrushMode('add')} className={`flex flex-1 items-center justify-center gap-1 rounded px-2 py-1.5 text-[10px] font-semibold ${brushMode === 'add' ? 'bg-[#2F5A4F] text-[#C5F3E6]' : 'bg-[#242B36] text-[#9CAAC0]'}`}>
              <Brush className="h-3 w-3" /> Keep subject
            </button>
            <button type="button" onClick={() => setBrushMode('erase')} className={`flex flex-1 items-center justify-center gap-1 rounded px-2 py-1.5 text-[10px] font-semibold ${brushMode === 'erase' ? 'bg-[#60383C] text-[#F3C5C8]' : 'bg-[#242B36] text-[#9CAAC0]'}`}>
              <Eraser className="h-3 w-3" /> Remove background
            </button>
          </div>
          <label className="block">
            <span className="flex justify-between text-[10px] text-[#AAB5C5]"><span>Brush size</span><span>{brushSize}px</span></span>
            <input className="mt-1 w-full accent-[#7CA8E8]" type="range" min="2" max="96" step="1" value={brushSize} onChange={(event) => setBrushSize(Number(event.target.value))} disabled={running} />
          </label>
          <canvas
            ref={editorCanvasRef}
            onPointerDown={handleBrushDown}
            onPointerMove={handleBrushMove}
            onPointerUp={handleBrushUp}
            onPointerCancel={handleBrushUp}
            onLostPointerCapture={handleBrushUp}
            className="block max-h-[240px] w-full cursor-crosshair rounded border border-[#33435A] bg-[#0E131B] object-contain"
            style={{ touchAction: 'none' }}
            aria-label="Manual person matte brush editor"
          />
          <div className="text-[9px] leading-4 text-[#8D9CB2]">{editStatus || 'Paint blue to keep a person pixel; erase to restore background.'}</div>
        </div>
      )}
      {matteSequence && !editFrame && (
        <div className="rounded border border-[#303947] bg-[#151A22] p-2 text-[10px] text-[#9AA7B9]">
          {editStatus || 'Move the playhead inside this clip to refine its matte frame.'}
        </div>
      )}

      <div className="space-y-3 rounded-lg border border-[#303947] bg-[#151A22] p-3">
        <div className="text-[11px] font-semibold text-white">Matte confidence range</div>
        <label className="block">
          <span className="flex justify-between text-[10px] text-[#AAB5C5]"><span>Background rejection</span><span>{lowThreshold.toFixed(2)}</span></span>
          <input className="mt-1 w-full accent-[#7CA8E8]" type="range" min="0.05" max="0.9" step="0.01" value={lowThreshold} onChange={(event) => setLowThreshold(Math.min(Number(event.target.value), highThreshold - 0.05))} disabled={running} />
        </label>
        <label className="block">
          <span className="flex justify-between text-[10px] text-[#AAB5C5]"><span>Foreground confidence</span><span>{highThreshold.toFixed(2)}</span></span>
          <input className="mt-1 w-full accent-[#7CA8E8]" type="range" min="0.1" max="0.98" step="0.01" value={highThreshold} onChange={(event) => setHighThreshold(Math.max(Number(event.target.value), lowThreshold + 0.05))} disabled={running} />
        </label>
        <label className="block">
          <span className="flex justify-between text-[10px] text-[#AAB5C5]"><span>Temporal edge stability</span><span>{temporalStability.toFixed(2)}</span></span>
          <input className="mt-1 w-full accent-[#7CA8E8]" type="range" min="0" max="0.5" step="0.01" value={temporalStability} onChange={(event) => setTemporalStability(Number(event.target.value))} disabled={running} />
        </label>
        <div className="text-[9px] leading-4 text-[#7E8BA0]">Only uncertain edge pixels blend with the previous frame. This reduces confidence flicker; it does not motion-warp the matte.</div>
      </div>

      {running && (
        <div className="space-y-2 rounded-lg border border-[#354967] bg-[#172333] p-3">
          <div className="flex items-center gap-2 text-[11px] text-[#DCEBFF]"><Loader2 className="h-3.5 w-3.5 animate-spin" />{status}</div>
          <div className="h-1.5 overflow-hidden rounded bg-[#293548]"><div className="h-full rounded bg-[#7CA8E8] transition-[width]" style={{ width: percent + '%' }} /></div>
          <div className="flex justify-between text-[10px] tabular-nums text-[#98A9C1]"><span>{progress.completed.toLocaleString()} / {progress.total.toLocaleString()} frames</span><span>{percent.toFixed(1)}%</span></div>
          <button type="button" onClick={() => abortRef.current?.abort()} className="w-full rounded border border-[#68434A] bg-[#34232A] px-3 py-2 text-[11px] font-semibold text-[#F2B7BC] hover:bg-[#422A32]">Cancel</button>
        </div>
      )}

      {delegate && <div className="flex items-center gap-1.5 text-[10px] text-[#92C8B9]"><Cpu className="h-3.5 w-3.5" />Running on {delegate}</div>}
      {!running && !error && <div className="text-[10px] text-[#91A0B5]">{status}</div>}
      {error && <div role="alert" className="flex gap-2 rounded border border-[#654248] bg-[#2A1E23] p-2 text-[10px] leading-4 text-[#F4B6BC]"><XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{error}</div>}

      <button type="button" disabled={!canRun || running} onClick={() => void start()} className="mt-auto flex items-center justify-center gap-2 rounded-lg border border-[#52729E] bg-[#294365] px-3 py-2.5 text-[11px] font-semibold text-white hover:bg-[#34547F] disabled:cursor-not-allowed disabled:opacity-45">
        <Sparkles className="h-3.5 w-3.5" />{running ? 'Generating matte…' : 'Generate Person Matte'}
      </button>
      <p className="text-[9px] leading-4 text-[#78869A]">
        First use downloads the model and WASM runtime. The local portrait model is not hair-perfect; the manual brush refines individual preview frames, while optical-flow propagation, hair refinement and export integration remain outstanding.
      </p>
    </div>
  );
};
