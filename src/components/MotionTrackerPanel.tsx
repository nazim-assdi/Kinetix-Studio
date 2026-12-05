import React, { useMemo, useRef, useState } from 'react';
import { Camera, CheckCircle2, Crosshair, Link2, Loader2, Play, ScanLine } from 'lucide-react';
import type { CameraTrackSolution, MotionTrackData, TimelineClip, ProjectAsset } from '../types/editor';
import { trackVideoPoint, solveVideoCameraMotion } from '../engine/cameraTracking';
import { clamp } from '../engine/timecode';

interface MotionTrackerPanelProps {
  selectedClip: TimelineClip | null;
  allClips: TimelineClip[];
  assets: ProjectAsset[];
  fps: number;
  compositionWidth: number;
  compositionHeight: number;
  onUpdateTrackData: (clipId: string, data: MotionTrackData) => void;
  onApplyTrackToLayer: (sourceClipId: string, targetClipId: string) => void;
  onApplyCameraTrack: (targetCameraId: string | null, sourceClipId: string, solution: CameraTrackSolution) => void;
}

export const MotionTrackerPanel: React.FC<MotionTrackerPanelProps> = ({
  selectedClip,
  allClips,
  assets,
  fps,
  compositionWidth,
  compositionHeight,
  onUpdateTrackData,
  onApplyTrackToLayer,
  onApplyCameraTrack,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [targetLayerId, setTargetLayerId] = useState('');
  const [targetCameraId, setTargetCameraId] = useState<string | null>(null);
  const [appliedMsg, setAppliedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyMode, setBusyMode] = useState<'point' | 'camera' | null>(null);
  const [progress, setProgress] = useState(0);
  const [cameraSolution, setCameraSolution] = useState<CameraTrackSolution | null>(null);

  const selectedAsset = useMemo(() => selectedClip ? assets.find((asset) => asset.id === selectedClip.assetId) : null, [assets, selectedClip?.assetId]);
  const sourceUrl = selectedAsset?.src ?? selectedClip?.src;
  const trackData: MotionTrackData = selectedClip?.trackData ?? { targetX: 0, targetY: 0, points: [] };
  const targetCandidates = allClips.filter((clip) => clip.id !== selectedClip?.id && clip.kind !== 'audio' && clip.kind !== 'camera' && clip.kind !== 'light');
  const cameraCandidates = allClips.filter((clip) => clip.kind === 'camera');
  const chosenTarget = targetLayerId || targetCandidates[0]?.id || '';
  const chosenCamera = targetCameraId === null ? (cameraCandidates[0]?.id ?? '') : targetCameraId;
  const canTrackVideo = Boolean(selectedClip?.kind === 'video' && sourceUrl);

  if (!selectedClip || selectedClip.kind === 'audio') {
    return <div className="space-y-2 p-4 text-center">
      <Crosshair className="mx-auto h-7 w-7 text-[#4B5261]" />
      <p className="text-xs font-medium text-[#C8CDD6]">Select a video layer to track</p>
      <p className="text-[10px] leading-4 text-[#7E8A9B]">The tracker analyzes decoded video frames instead of generating synthetic motion points.</p>
    </div>;
  }

  const ensureVideoReady = async () => {
    const video = videoRef.current;
    if (!video || !sourceUrl) throw new Error('The selected video source is unavailable.');
    if (video.readyState < 1) {
      await new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(() => { cleanup(); reject(new Error('Video metadata loading timed out.')); }, 12000);
        const ready = () => { cleanup(); resolve(); };
        const failed = () => { cleanup(); reject(new Error('The source video could not be decoded.')); };
        const cleanup = () => {
          window.clearTimeout(timer);
          video.removeEventListener('loadedmetadata', ready);
          video.removeEventListener('error', failed);
        };
        video.addEventListener('loadedmetadata', ready, { once: true });
        video.addEventListener('error', failed, { once: true });
        video.load();
      });
    }
    return video;
  };

  const handleSelectFeature = (event: React.MouseEvent<HTMLVideoElement>) => {
    if (!selectedClip || !event.currentTarget.videoWidth || !event.currentTarget.videoHeight) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const xRatio = clamp((event.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    const yRatio = clamp((event.clientY - rect.top) / Math.max(1, rect.height), 0, 1);
    const targetX = Math.round((xRatio - 0.5) * compositionWidth);
    const targetY = Math.round((yRatio - 0.5) * compositionHeight);
    onUpdateTrackData(selectedClip.id, { ...trackData, targetX, targetY, points: [] });
    setAppliedMsg('Tracking feature selected · click Analyze Video Feature to follow it');
    setError(null);
  };

  const handleAnalyzePoint = async () => {
    if (!selectedClip || !canTrackVideo || busyMode) return;
    setError(null); setAppliedMsg(null); setProgress(0); setBusyMode('point');
    try {
      const video = await ensureVideoReady();
      const points = await trackVideoPoint(
        video,
        selectedClip.sourceIn,
        selectedClip.duration,
        fps,
        compositionWidth,
        compositionHeight,
        trackData.targetX,
        trackData.targetY,
        setProgress
      );
      onUpdateTrackData(selectedClip.id, { ...trackData, points });
      setAppliedMsg(`Tracked ${points.length} source-video samples · average confidence ${Math.round(points.reduce((sum, point) => sum + point.confidence, 0) / points.length * 100)}%`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Optical tracking failed.');
    } finally {
      setBusyMode(null);
    }
  };

  const handleAnalyzeCamera = async () => {
    if (!selectedClip || !canTrackVideo || busyMode) return;
    setError(null); setAppliedMsg(null); setProgress(0); setBusyMode('camera');
    try {
      const video = await ensureVideoReady();
      const camera = cameraCandidates.find((item) => item.id === chosenCamera);
      const solution = await solveVideoCameraMotion(
        video,
        selectedClip.sourceIn,
        selectedClip.duration,
        fps,
        camera?.cameraProps?.focalLength ?? 35,
        camera?.cameraProps?.fov ?? 54,
        setProgress
      );
      setCameraSolution(solution);
      setAppliedMsg(`Solved ${solution.points.length} camera samples from ${solution.sourceWidth}×${solution.sourceHeight} footage`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Camera tracking failed.');
      setCameraSolution(null);
    } finally {
      setBusyMode(null);
    }
  };

  const handleApplyPointTrack = () => {
    if (!chosenTarget || trackData.points.length === 0 || !selectedClip) return;
    onApplyTrackToLayer(selectedClip.id, chosenTarget);
    const name = targetCandidates.find((item) => item.id === chosenTarget)?.name ?? 'Target';
    setAppliedMsg(`Baked ${trackData.points.length} optical keyframes to ${name}`);
  };

  const handleApplyCamera = () => {
    if (!selectedClip || !cameraSolution) return;
    onApplyCameraTrack(chosenCamera || null, selectedClip.id, cameraSolution);
    setAppliedMsg(`Camera motion applied · ${cameraSolution.points.length} transform samples`);
  };

  return <div className="space-y-3 p-1" data-testid="motion-tracker-panel">
    {sourceUrl && selectedClip.kind === 'video' && <div className="rounded border border-[#2B303A] bg-black p-2">
      <div className="mb-1.5 flex items-center justify-between text-[9px] text-[#9BA1AD]"><span>Click the frame to choose a tracking feature</span><span className="font-mono text-[#7DD3C7]">{trackData.targetX}, {trackData.targetY}</span></div>
      <div className="flex min-h-[92px] items-center justify-center">
        <div className="relative inline-flex max-h-36 max-w-full">
          <video ref={videoRef} src={sourceUrl} preload="metadata" muted playsInline onLoadedMetadata={(event) => {
            const sourceTime = Math.max(0, Math.min(selectedClip.sourceIn, Math.max(0, event.currentTarget.duration - 0.001)));
            if (sourceTime > 0) event.currentTarget.currentTime = sourceTime;
          }} onClick={handleSelectFeature} className="block max-h-36 max-w-full w-auto h-auto cursor-crosshair object-contain" />
          <div className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#5EEAD4] shadow-[0_0_0_2px_rgba(0,0,0,0.55)]"
            style={{ left: (50 + trackData.targetX / Math.max(1, compositionWidth) * 100) + '%', top: (50 + trackData.targetY / Math.max(1, compositionHeight) * 100) + '%' }} />
        </div>
      </div>
    </div>}
    <div className="flex items-center gap-1.5">
      <Crosshair className="h-3.5 w-3.5 text-[#14B8A6]" />
      <span className="text-xs font-semibold text-[#E6E8EC]">Motion & Camera Tracking</span>
    </div>
    <div className="rounded border border-[#2B303A] bg-[#14161A] p-2.5 space-y-2.5">
      <div className="text-[10px] font-semibold text-[#C7D5E6]">2D Feature Track</div>
      <div>
        <div className="mb-1 flex justify-between text-[10px]"><span className="text-[#9BA1AD]">Initial Feature Offset X</span><span className="font-mono text-[#14B8A6]">{trackData.targetX}px</span></div>
        <input type="range" aria-label="Track Target X" min={-Math.round(compositionWidth / 2)} max={Math.round(compositionWidth / 2)} value={trackData.targetX} onChange={(event) => onUpdateTrackData(selectedClip.id, { ...trackData, targetX: Number(event.target.value) })} className="w-full studio-slider" />
      </div>
      <div>
        <div className="mb-1 flex justify-between text-[10px]"><span className="text-[#9BA1AD]">Initial Feature Offset Y</span><span className="font-mono text-[#14B8A6]">{trackData.targetY}px</span></div>
        <input type="range" aria-label="Track Target Y" min={-Math.round(compositionHeight / 2)} max={Math.round(compositionHeight / 2)} value={trackData.targetY} onChange={(event) => onUpdateTrackData(selectedClip.id, { ...trackData, targetY: Number(event.target.value) })} className="w-full studio-slider" />
      </div>
      <button type="button" disabled={!canTrackVideo || Boolean(busyMode)} onClick={() => void handleAnalyzePoint()} className="flex w-full items-center justify-center gap-1.5 rounded bg-[#0F766E] py-1.5 text-xs font-semibold text-white hover:bg-[#0D9488] disabled:opacity-40">
        {busyMode === 'point' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5 fill-current" />} Analyze Video Feature
      </button>
      {trackData.points.length > 0 && <div className="space-y-2 border-t border-[#2B303A] pt-2">
        <div className="flex items-center justify-between text-[10px]"><span className="text-[#99F6E4]">{trackData.points.length} tracked samples</span><span className="font-mono text-[#8D95A5]">{Math.round(trackData.points.reduce((sum, point) => sum + point.confidence, 0) / trackData.points.length * 100)}% avg.</span></div>
        <label className="block text-[10px] text-[#8D95A5]">Target Layer</label>
        <select aria-label="Track Target Layer" value={chosenTarget} onChange={(event) => setTargetLayerId(event.target.value)} className="w-full rounded border border-[#2B303A] bg-[#111215] px-2 py-1 text-xs text-[#E6E8EC]">
          {targetCandidates.map((clip) => <option key={clip.id} value={clip.id}>{clip.name} ({clip.kind})</option>)}
        </select>
        <button type="button" disabled={!chosenTarget} onClick={handleApplyPointTrack} className="flex w-full items-center justify-center gap-1.5 rounded bg-[#2563EB] py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-40"><Link2 className="h-3.5 w-3.5" />Apply Track to Layer</button>
      </div>}
    </div>

    <div className="rounded border border-[#3B3151] bg-[#171421] p-2.5 space-y-2.5">
      <div className="flex items-center gap-1.5"><Camera className="h-3.5 w-3.5 text-[#C4B5FD]" /><span className="text-[10px] font-semibold text-[#E3D9FF]">Sparse 3D Camera Solve</span></div>
      <p className="text-[9px] leading-4 text-[#9C91B5]">Tracks multiple background features and estimates camera translation, zoom and rotation. The solve is a lightweight 2.5D estimate, not a full photogrammetric scene reconstruction.</p>
      <label className="block space-y-1">
        <span className="text-[10px] text-[#AFA4C6]">Target Camera Layer</span>
        <select aria-label="Target Camera Layer" value={chosenCamera} onChange={(event) => setTargetCameraId(event.target.value)} className="w-full rounded border border-[#3B3151] bg-[#100E18] px-2 py-1.5 text-[10px] text-white">
          <option value="">Create a new camera</option>
          {cameraCandidates.map((camera) => <option key={camera.id} value={camera.id}>{camera.name}</option>)}
        </select>
      </label>
      <button type="button" disabled={!canTrackVideo || Boolean(busyMode)} onClick={() => void handleAnalyzeCamera()} className="flex w-full items-center justify-center gap-1.5 rounded bg-[#6D4AC3] py-1.5 text-xs font-semibold text-white hover:bg-[#7955D8] disabled:opacity-40">
        {busyMode === 'camera' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ScanLine className="h-3.5 w-3.5" />} Solve Camera Motion
      </button>
      {cameraSolution && <div className="space-y-2 rounded bg-[#100E18] p-2">
        <div className="flex items-center justify-between text-[10px] text-[#DDD3F8]"><span>{cameraSolution.points.length} camera samples</span><span>{cameraSolution.sourceWidth}×{cameraSolution.sourceHeight}</span></div>
        <button type="button" onClick={handleApplyCamera} className="flex w-full items-center justify-center gap-1.5 rounded bg-[#4C3390] py-1.5 text-[10px] font-semibold text-white hover:bg-[#6247A8]"><Camera className="h-3.5 w-3.5" />Apply to Camera Layer</button>
      </div>}
    </div>
    {busyMode && <div className="space-y-1 rounded border border-[#2B3B53] bg-[#101824] p-2"><div className="flex justify-between text-[9px] text-[#BFD8F5]"><span>Analyzing source frames</span><span>{Math.round(progress * 100)}%</span></div><div className="h-1 overflow-hidden rounded-full bg-[#26364B]"><div className="h-full bg-[#38BDF8]" style={{ width: `${progress * 100}%` }} /></div></div>}
    {appliedMsg && <div className="flex items-start gap-1.5 rounded border border-[#235948] bg-[#14261F] p-2 text-[10px] text-[#9AE6C5]"><CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0" />{appliedMsg}</div>}
    {error && <div role="alert" className="rounded border border-[#6D303A] bg-[#2A181D] p-2 text-[10px] text-[#FCA5A5]">{error}</div>}
    {!canTrackVideo && <p className="text-[9px] leading-4 text-[#8491A1]">Select imported video footage with a readable local media source to enable frame analysis.</p>}
  </div>;
};
