import React, { useState } from 'react';
import { Crosshair, Play, Link2, CheckCircle2, Loader2, AlertCircle } from 'lucide-react';
import { MotionTrackData, TimelineClip } from '../types/editor';
import { analyzeVideoMotionTrack } from '../engine/motionTracker';

interface MotionTrackerPanelProps {
  selectedClip: TimelineClip | null;
  allClips: TimelineClip[];
  sourceUrl?: string;
  fps: number;
  compositionWidth: number;
  compositionHeight: number;
  onUpdateTrackData: (clipId: string, data: MotionTrackData) => void;
  onApplyTrackToLayer: (sourceClipId: string, targetClipId: string) => void;
}

export const MotionTrackerPanel: React.FC<MotionTrackerPanelProps> = ({
  selectedClip,
  allClips,
  sourceUrl,
  fps,
  compositionWidth,
  compositionHeight,
  onUpdateTrackData,
  onApplyTrackToLayer,
}) => {
  const [targetLayerId, setTargetLayerId] = useState('');
  const [appliedMsg, setAppliedMsg] = useState<string | null>(null);
  const [tracking, setTracking] = useState(false);
  const [progress, setProgress] = useState(0);
  const [trackError, setTrackError] = useState<string | null>(null);

  if (!selectedClip || selectedClip.kind !== 'video') {
    return (
      <div className="p-4 text-center space-y-2">
        <Crosshair className="w-7 h-7 text-[#4B5261] mx-auto" />
        <p className="text-xs font-medium text-[#C8CDD6]">Select a Video Layer to Track</p>
        <p className="text-[11px] text-[#7E899A]">Tracking now analyses actual decoded video frames. It does not invent motion when no footage is loaded.</p>
      </div>
    );
  }

  const trackData: MotionTrackData = selectedClip.trackData ?? {
    targetX: 0,
    targetY: 0,
    points: [],
  };

  const targetCandidates = allClips.filter(
    (clip) => clip.id !== selectedClip.id &&
      clip.kind !== 'audio' &&
      clip.kind !== 'camera' &&
      clip.kind !== 'light'
  );
  const chosenTarget = targetLayerId || targetCandidates[0]?.id || '';
  const averageConfidence = trackData.points.length
    ? trackData.points.reduce((sum, point) => sum + point.confidence, 0) / trackData.points.length
    : 0;

  const handleAnalyze = async () => {
    if (!sourceUrl || tracking) return;
    setTracking(true);
    setProgress(0);
    setTrackError(null);
    setAppliedMsg(null);
    try {
      const points = await analyzeVideoMotionTrack(
        sourceUrl,
        selectedClip,
        trackData.targetX,
        trackData.targetY,
        fps,
        compositionWidth,
        compositionHeight,
        setProgress
      );
      onUpdateTrackData(selectedClip.id, { ...trackData, points });
    } catch (error) {
      setTrackError(error instanceof Error ? error.message : 'Optical tracking failed.');
    } finally {
      setTracking(false);
    }
  };

  const handleApply = () => {
    if (!chosenTarget || trackData.points.length === 0) return;
    onApplyTrackToLayer(selectedClip.id, chosenTarget);
    const targetName = targetCandidates.find((clip) => clip.id === chosenTarget)?.name || 'Target';
    setAppliedMsg('Baked ' + trackData.points.length + ' measured track points to "' + targetName + '".');
  };

  return (
    <div className="space-y-3 p-1" data-testid="motion-tracker-panel">
      <div className="flex items-center gap-1.5">
        <Crosshair className="w-3.5 h-3.5 text-[#14B8A6]" />
        <span className="text-xs font-semibold text-[#E6E8EC]">Optical Motion Tracker</span>
      </div>

      <div className="bg-[#14161A] border border-[#262B34] rounded p-2.5 space-y-2.5">
        {!sourceUrl && (
          <div className="rounded border border-[#6B3434] bg-[#29191B] p-2 text-[10px] text-[#F3B7B7]">
            Source video unavailable. Re-import the video file before tracking.
          </div>
        )}
        <div>
          <div className="flex justify-between text-[10px] mb-1">
            <span className="text-[#9BA1AD]">Track Point Offset X</span>
            <span className="font-mono-tabular text-[#14B8A6]">{trackData.targetX}px</span>
          </div>
          <input
            type="range" aria-label="Track Target X" min={-400} max={400}
            value={trackData.targetX}
            disabled={tracking}
            onChange={(event) => onUpdateTrackData(selectedClip.id, { ...trackData, targetX: Number(event.target.value), points: [] })}
            className="w-full studio-slider"
          />
        </div>

        <div>
          <div className="flex justify-between text-[10px] mb-1">
            <span className="text-[#9BA1AD]">Track Point Offset Y</span>
            <span className="font-mono-tabular text-[#14B8A6]">{trackData.targetY}px</span>
          </div>
          <input
            type="range" aria-label="Track Target Y" min={-250} max={250}
            value={trackData.targetY}
            disabled={tracking}
            onChange={(event) => onUpdateTrackData(selectedClip.id, { ...trackData, targetY: Number(event.target.value), points: [] })}
            className="w-full studio-slider"
          />
        </div>

        <button
          type="button"
          onClick={() => void handleAnalyze()}
          disabled={!sourceUrl || tracking}
          className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded bg-[#14B8A6] hover:bg-[#0D9488] text-xs font-semibold text-[#0D1117] transition-colors disabled:opacity-40"
        >
          {tracking ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5 fill-current" />}
          <span>{tracking ? 'Tracking ' + Math.round(progress * 100) + '%' : 'Analyze & Track Forward'}</span>
        </button>
        {tracking && (
          <div className="h-1.5 overflow-hidden rounded bg-[#232730]">
            <div className="h-full rounded bg-[#14B8A6] transition-all" style={{ width: (progress * 100) + '%' }} />
          </div>
        )}
        {trackError && (
          <div className="flex items-start gap-1.5 rounded border border-[#6B3434] bg-[#29191B] p-2 text-[10px] leading-relaxed text-[#F3B7B7]">
            <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
            <span>{trackError}</span>
          </div>
        )}
      </div>

      {trackData.points.length > 0 && (
        <div className="bg-[#14161A] border border-[#262B34] rounded p-2.5 space-y-2">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-[#99F6E4] font-medium">{trackData.points.length} Tracked Points</span>
            <span className="font-mono-tabular text-[#7E899A]">{Math.round(averageConfidence * 100)}% measured correlation</span>
          </div>

          <div>
            <label className="text-[10px] text-[#8D95A5] block mb-1">Target Layer (Text / Shape / Null)</label>
            <select
              aria-label="Track Target Layer"
              value={chosenTarget}
              onChange={(event) => setTargetLayerId(event.target.value)}
              className="w-full bg-[#111215] border border-[#2B303A] rounded px-2 py-1 text-xs text-[#E6E8EC] focus:outline-none"
            >
              {targetCandidates.map((clip) => <option key={clip.id} value={clip.id}>{clip.name} ({clip.kind})</option>)}
            </select>
          </div>

          <button
            type="button"
            disabled={!chosenTarget || tracking}
            onClick={handleApply}
            className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-45 text-xs font-semibold text-white transition-colors"
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>Apply Track to Target</span>
          </button>

          {appliedMsg && (
            <div className="flex items-start gap-1.5 text-[11px] text-[#99F6E4] pt-1">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{appliedMsg}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
