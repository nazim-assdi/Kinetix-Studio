import React, { useEffect, useRef, useState } from 'react';
import { Cpu, Loader2, ScanFace, ShieldCheck, Sparkles, XCircle } from 'lucide-react';
import type { TimelineClip } from '../types/editor';
import {
  createMediaPipePersonSegmentationProvider,
  segmentVideoToPersonMattes,
  type PersonSegmentationProvider,
} from '../engine/personSegmentation';
import {
  deletePersonMatteSequence,
  savePersonMatteSequence,
  writePersonMatteFrame,
  type PersonMatteSequenceRef,
} from '../engine/personMatteStore';

interface PersonMattePanelProps {
  selectedClip: TimelineClip | null;
  sourceUrl?: string;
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

export const PersonMattePanel: React.FC<PersonMattePanelProps> = ({
  selectedClip,
  sourceUrl,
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
  const abortRef = useRef<AbortController | null>(null);
  const providerRef = useRef<PersonSegmentationProvider | null>(null);

  useEffect(() => () => {
    abortRef.current?.abort();
    providerRef.current?.close();
  }, []);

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
        First use downloads the model and WASM runtime. This lightweight portrait model is not hair-perfect; temporal propagation, manual roto brushes and export integration are still required.
      </p>
    </div>
  );
};
