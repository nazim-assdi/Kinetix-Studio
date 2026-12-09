import { useEffect, useMemo, useRef, useState } from 'react';
import { Scissors, Trash2, Copy, ArrowLeftRight, Sparkles } from 'lucide-react';
import type {
  AudioClip,
  EditTool,
  FadeCurve,
  GridSnap,
  Track,
} from '../types/daw';
import {
  computeFadeGain,
  slipClip,
  snapTimeToGrid,
  trimClip,
} from '../engine/timelineMath';

interface TimelineCanvasProps {
  tracks: Track[];
  sources: Record<string, AudioBuffer>;
  bpm: number;
  timeSigNum: number;
  playheadSec: number;
  loopEnabled: boolean;
  loopStartSec: number;
  loopEndSec: number;
  zoomPxPerSec: number;
  gridSnap: GridSnap;
  activeTool: EditTool;
  selectedTrackId: string;
  selectedClipId: string | null;
  onSeekPlayhead: (timeSec: number) => void;
  onSelectClip: (trackId: string, clipId: string) => void;
  onUpdateClip: (trackId: string, clipId: string, patch: Partial<AudioClip>) => void;
  onMoveClipToTrack: (sourceTrackId: string, targetTrackId: string, clipId: string, startTimeSec: number) => void;
  onSplitClip: (trackId: string, clipId: string, splitTimeSec: number) => void;
  onDeleteClip: (trackId: string, clipId: string) => void;
  onDuplicateClip: (trackId: string, clipId: string) => void;
  onNormalizeClip: (trackId: string, clipId: string) => void;
  onReverseClip: (trackId: string, clipId: string) => void;
  onAddAutomationPoint: (trackId: string, timeSec: number, value01: number) => void;
}

interface PeakCacheEntry {
  binsPerSec: number;
  peaks: Float32Array;
}

const RULER_HEIGHT = 32;
const BASE_TRACK_HEIGHT = 104;
const AUTO_LANE_HEIGHT = 48;

export function TimelineCanvas({
  tracks,
  sources,
  bpm,
  timeSigNum,
  playheadSec,
  loopEnabled,
  loopStartSec,
  loopEndSec,
  zoomPxPerSec,
  gridSnap,
  activeTool,
  selectedTrackId,
  selectedClipId,
  onSeekPlayhead,
  onSelectClip,
  onUpdateClip,
  onMoveClipToTrack,
  onSplitClip,
  onDeleteClip,
  onDuplicateClip,
  onNormalizeClip,
  onReverseClip,
  onAddAutomationPoint,
}: TimelineCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const peakCacheRef = useRef<Map<string, PeakCacheEntry>>(new Map());
  const dropTargetTrackRef = useRef<string | null>(null);
  const [dropTargetTrackId, setDropTargetTrackId] = useState<string | null>(null);

  const [dragState, setDragState] = useState<{
    mode: 'move' | 'trim-start' | 'trim-end' | 'slip' | 'fade-in' | 'fade-out' | 'scrub';
    trackId: string;
    clip?: AudioClip;
    startX: number;
    origStartSec: number;
    origDurationSec: number;
    origOffsetSec: number;
    origFadeIn: number;
    origFadeOut: number;
  } | null>(null);

  const totalTimelineSec = useMemo(() => {
    let maxSec = 24;
    for (const t of tracks) {
      for (const c of t.clips) {
        maxSec = Math.max(maxSec, c.startTimeSec + c.durationSec + 4);
      }
    }
    return maxSec;
  }, [tracks]);

  const totalHeight = useMemo(() => {
    return (
      RULER_HEIGHT +
      tracks.reduce(
        (acc, t) => acc + BASE_TRACK_HEIGHT + (t.showAutomation ? AUTO_LANE_HEIGHT : 0),
        0
      )
    );
  }, [tracks]);

  const canvasWidth = Math.max(1000, Math.ceil(totalTimelineSec * zoomPxPerSec));

  const getPeaksForSource = (sourceId: string): PeakCacheEntry | null => {
    const cached = peakCacheRef.current.get(sourceId);
    if (cached) return cached;
    const buf = sources[sourceId];
    if (!buf) return null;

    const binsPerSec = 120;
    const totalBins = Math.max(1, Math.ceil(buf.duration * binsPerSec));
    const peaks = new Float32Array(totalBins);
    const ch0 = buf.getChannelData(0);
    const ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : ch0;
    const samplesPerBin = Math.max(1, Math.floor(buf.sampleRate / binsPerSec));

    for (let b = 0; b < totalBins; b++) {
      const start = b * samplesPerBin;
      const end = Math.min(ch0.length, start + samplesPerBin);
      let maxVal = 0;
      for (let i = start; i < end; i += 4) {
        const v = Math.max(Math.abs(ch0[i]), Math.abs(ch1[i]));
        if (v > maxVal) maxVal = v;
      }
      peaks[b] = maxVal;
    }

    const entry = { binsPerSec, peaks };
    peakCacheRef.current.set(sourceId, entry);
    return entry;
  };

  // 60fps Canvas Render
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== canvasWidth * dpr || canvas.height !== totalHeight * dpr) {
      canvas.width = canvasWidth * dpr;
      canvas.height = totalHeight * dpr;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);

    // 1. Background
    ctx.fillStyle = '#242720';
    ctx.fillRect(0, 0, canvasWidth, totalHeight);

    // 2. Ruler background
    ctx.fillStyle = '#30342D';
    ctx.fillRect(0, 0, canvasWidth, RULER_HEIGHT);

    // Loop region highlight on ruler
    if (loopEnabled && loopEndSec > loopStartSec) {
      const lx = loopStartSec * zoomPxPerSec;
      const lw = (loopEndSec - loopStartSec) * zoomPxPerSec;
      ctx.fillStyle = 'rgba(208, 154, 100, 0.17)';
      ctx.fillRect(lx, 0, lw, RULER_HEIGHT);
      ctx.fillStyle = '#D09A64';
      ctx.fillRect(lx, 0, lw, 3);
    }

    // Beat & Bar Gridlines
    const beatSec = 60 / bpm;
    const totalBeats = Math.ceil(totalTimelineSec / beatSec);
    ctx.font = '11px "JetBrains Mono", monospace';
    ctx.textBaseline = 'middle';

    for (let b = 0; b <= totalBeats; b++) {
      const x = Math.round(b * beatSec * zoomPxPerSec) + 0.5;
      const isBar = b % timeSigNum === 0;

      ctx.strokeStyle = isBar ? 'rgba(232,228,215,0.16)' : 'rgba(232,228,215,0.06)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, isBar ? 0 : RULER_HEIGHT * 0.6);
      ctx.lineTo(x, totalHeight);
      ctx.stroke();

      if (isBar) {
        const barNum = Math.floor(b / timeSigNum) + 1;
        ctx.fillStyle = '#B8B7AA';
        ctx.fillText(`${barNum}`, x + 5, RULER_HEIGHT / 2 + 1);
      }
    }

    // Ruler bottom hairline
    ctx.strokeStyle = 'rgba(232,228,215,0.14)';
    ctx.beginPath();
    ctx.moveTo(0, RULER_HEIGHT + 0.5);
    ctx.lineTo(canvasWidth, RULER_HEIGHT + 0.5);
    ctx.stroke();

    // 3. Tracks & Clips
    let yCursor = RULER_HEIGHT;
    for (const track of tracks) {
      const rowH = BASE_TRACK_HEIGHT + (track.showAutomation ? AUTO_LANE_HEIGHT : 0);
      const isSelTrack = track.id === selectedTrackId;

      // Track lane tint and cross-track clip drop target
      ctx.fillStyle = isSelTrack ? 'rgba(208,154,100,0.075)' : 'transparent';
      ctx.fillRect(0, yCursor, canvasWidth, BASE_TRACK_HEIGHT);
      if (track.id === dropTargetTrackId) {
        ctx.fillStyle = 'rgba(208,154,100,0.18)';
        ctx.fillRect(0, yCursor, canvasWidth, BASE_TRACK_HEIGHT);
        ctx.strokeStyle = '#D09A64';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(1, yCursor + 1, canvasWidth - 2, BASE_TRACK_HEIGHT - 2);
      }

      // Draw Clips
      const sortedClips = [...track.clips].sort((a, b) => a.startTimeSec - b.startTimeSec);
      for (let cIdx = 0; cIdx < sortedClips.length; cIdx++) {
        const clip = sortedClips[cIdx];
        const cx = clip.startTimeSec * zoomPxPerSec;
        const cw = Math.max(6, clip.durationSec * zoomPxPerSec);
        const cy = yCursor + 6;
        const ch = BASE_TRACK_HEIGHT - 12;
        const isSelClip = clip.id === selectedClipId;

        // Clip body
        ctx.fillStyle = '#34382F';
        ctx.fillRect(cx, cy, cw, ch);

        // Clip header strip
        ctx.fillStyle = clip.color;
        ctx.globalAlpha = isSelClip ? 0.95 : 0.72;
        ctx.fillRect(cx, cy, cw, 18);
        ctx.globalAlpha = 1;

        // Clip title
        ctx.fillStyle = '#252921';
        ctx.font = '600 11px "Manrope", sans-serif';
        ctx.save();
        ctx.beginPath();
        ctx.rect(cx + 4, cy, Math.max(0, cw - 8), 18);
        ctx.clip();
        ctx.fillText(clip.name, cx + 6, cy + 9);
        ctx.restore();

        // Waveform rendering
        const peakEntry = getPeaksForSource(clip.sourceId);
        const waveTop = cy + 20;
        const waveHeight = ch - 24;
        const midY = waveTop + waveHeight / 2;

        if (peakEntry) {
          ctx.fillStyle = clip.color;
          ctx.globalAlpha = track.mute ? 0.3 : 0.85;
          const pixelStep = 2;
          for (let px = 0; px < cw; px += pixelStep) {
            const localSec = px / zoomPxPerSec;
            const srcSec = clip.sourceOffsetSec + localSec * clip.timeStretchRate;
            const bin = Math.floor(srcSec * peakEntry.binsPerSec);
            const rawAmp =
              bin >= 0 && bin < peakEntry.peaks.length ? peakEntry.peaks[bin] : 0;

            // Fade-in & fade-out visual envelope scaling
            let fadeGain = 1;
            if (clip.fadeInSec > 0 && localSec < clip.fadeInSec) {
              fadeGain *= computeFadeGain(localSec / clip.fadeInSec, clip.fadeInCurve, false);
            }
            if (clip.fadeOutSec > 0 && localSec > clip.durationSec - clip.fadeOutSec) {
              const pOut = (localSec - (clip.durationSec - clip.fadeOutSec)) / clip.fadeOutSec;
              fadeGain *= computeFadeGain(pOut, clip.fadeOutCurve, true);
            }

            const barH = Math.max(1, rawAmp * fadeGain * (waveHeight * 0.92));
            ctx.fillRect(cx + px, midY - barH / 2, 1.5, barH);
          }
          ctx.globalAlpha = 1;
        }

        // Fade-In curve overlay
        if (clip.fadeInSec > 0.01) {
          const fw = Math.min(cw, clip.fadeInSec * zoomPxPerSec);
          ctx.strokeStyle = 'rgba(238,233,221,0.72)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          for (let s = 0; s <= 16; s++) {
            const p = s / 16;
            const fx = cx + p * fw;
            const fy = cy + ch - computeFadeGain(p, clip.fadeInCurve, false) * (ch - 18);
            if (s === 0) ctx.moveTo(fx, fy);
            else ctx.lineTo(fx, fy);
          }
          ctx.stroke();
        }

        // Fade-Out curve overlay
        if (clip.fadeOutSec > 0.01) {
          const fw = Math.min(cw, clip.fadeOutSec * zoomPxPerSec);
          const fStart = cx + cw - fw;
          ctx.strokeStyle = 'rgba(238,233,221,0.72)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          for (let s = 0; s <= 16; s++) {
            const p = s / 16;
            const fx = fStart + p * fw;
            const fy = cy + ch - computeFadeGain(p, clip.fadeOutCurve, true) * (ch - 18);
            if (s === 0) ctx.moveTo(fx, fy);
            else ctx.lineTo(fx, fy);
          }
          ctx.stroke();
        }

        // Crossfade indicator if overlapping next clip
        if (cIdx < sortedClips.length - 1) {
          const next = sortedClips[cIdx + 1];
          const overlapStart = Math.max(clip.startTimeSec, next.startTimeSec);
          const overlapEnd = Math.min(
            clip.startTimeSec + clip.durationSec,
            next.startTimeSec + next.durationSec
          );
          if (overlapEnd > overlapStart + 0.02) {
            const ox = overlapStart * zoomPxPerSec;
            const ow = (overlapEnd - overlapStart) * zoomPxPerSec;
            ctx.fillStyle = 'rgba(208,154,100,0.18)';
            ctx.fillRect(ox, cy + 18, ow, ch - 18);
            ctx.strokeStyle = '#D09A64';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(ox, cy + ch);
            ctx.lineTo(ox + ow, cy + 18);
            ctx.moveTo(ox, cy + 18);
            ctx.lineTo(ox + ow, cy + ch);
            ctx.stroke();
          }
        }

        // Clip border
        ctx.strokeStyle = isSelClip ? '#D09A64' : 'rgba(232,228,215,0.19)';
        ctx.lineWidth = isSelClip ? 2 : 1;
        ctx.strokeRect(cx + 0.5, cy + 0.5, cw - 1, ch - 1);
      }

      // Automation Lane
      if (track.showAutomation) {
        const autoTop = yCursor + BASE_TRACK_HEIGHT;
        ctx.fillStyle = '#30342D';
        ctx.fillRect(0, autoTop, canvasWidth, AUTO_LANE_HEIGHT);

        const points = [...(track.automation[track.activeAutomationParam] ?? [])].sort(
          (a, b) => a.timeSec - b.timeSec
        );

        if (points.length > 0) {
          ctx.strokeStyle = '#D09A64';
          ctx.lineWidth = 1.75;
          ctx.beginPath();
          points.forEach((pt, idx) => {
            const px = pt.timeSec * zoomPxPerSec;
            const py = autoTop + (1 - pt.value) * (AUTO_LANE_HEIGHT - 12) + 6;
            if (idx === 0) {
              ctx.moveTo(0, py);
              ctx.lineTo(px, py);
            } else {
              ctx.lineTo(px, py);
            }
            if (idx === points.length - 1) {
              ctx.lineTo(canvasWidth, py);
            }
          });
          ctx.stroke();

          for (const pt of points) {
            const px = pt.timeSec * zoomPxPerSec;
            const py = autoTop + (1 - pt.value) * (AUTO_LANE_HEIGHT - 12) + 6;
            ctx.fillStyle = '#D8A46E';
            ctx.beginPath();
            ctx.arc(px, py, 4, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#252921';
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        }
      }

      // Track divider
      yCursor += rowH;
      ctx.strokeStyle = 'rgba(83,78,65,0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, yCursor + 0.5);
      ctx.lineTo(canvasWidth, yCursor + 0.5);
      ctx.stroke();
    }

    // 4. Playhead line & cap
    const playX = playheadSec * zoomPxPerSec;
    ctx.strokeStyle = '#D09A64';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(playX + 0.5, 0);
    ctx.lineTo(playX + 0.5, totalHeight);
    ctx.stroke();

    ctx.fillStyle = '#D09A64';
    ctx.beginPath();
    ctx.moveTo(playX - 6, 0);
    ctx.lineTo(playX + 6, 0);
    ctx.lineTo(playX + 6, 10);
    ctx.lineTo(playX, 16);
    ctx.lineTo(playX - 6, 10);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }, [
    tracks,
    sources,
    bpm,
    timeSigNum,
    playheadSec,
    loopEnabled,
    loopStartSec,
    loopEndSec,
    zoomPxPerSec,
    selectedTrackId,
    selectedClipId,
    canvasWidth,
    totalHeight,
    totalTimelineSec,
    dropTargetTrackId,
  ]);

  const hitTest = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const timeSec = Math.max(0, x / zoomPxPerSec);

    if (y <= RULER_HEIGHT) {
      return { zone: 'ruler' as const, timeSec, x, y };
    }

    let yCursor = RULER_HEIGHT;
    for (const track of tracks) {
      const rowH = BASE_TRACK_HEIGHT + (track.showAutomation ? AUTO_LANE_HEIGHT : 0);
      if (y >= yCursor && y < yCursor + rowH) {
        if (track.showAutomation && y >= yCursor + BASE_TRACK_HEIGHT) {
          const autoRelY = y - (yCursor + BASE_TRACK_HEIGHT);
          const value01 = Math.max(0, Math.min(1, 1 - (autoRelY - 6) / (AUTO_LANE_HEIGHT - 12)));
          return { zone: 'automation' as const, track, timeSec, value01, x, y };
        }
        const hitClip = [...track.clips]
          .reverse()
          .find(
            (c) => timeSec >= c.startTimeSec && timeSec <= c.startTimeSec + c.durationSec
          );
        return { zone: 'track' as const, track, clip: hitClip, timeSec, x, y };
      }
      yCursor += rowH;
    }
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const hit = hitTest(e.clientX, e.clientY);
    if (!hit) return;

    if (hit.zone === 'ruler') {
      const snapped = snapTimeToGrid(hit.timeSec, bpm, gridSnap, timeSigNum);
      onSeekPlayhead(snapped);
      dropTargetTrackRef.current = null;
      setDropTargetTrackId(null);
      setDragState({
        mode: 'scrub',
        trackId: selectedTrackId,
        startX: e.clientX,
        origStartSec: snapped,
        origDurationSec: 0,
        origOffsetSec: 0,
        origFadeIn: 0,
        origFadeOut: 0,
      });
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    if (hit.zone === 'automation') {
      const snapped = snapTimeToGrid(hit.timeSec, bpm, gridSnap, timeSigNum);
      onAddAutomationPoint(hit.track.id, snapped, hit.value01);
      return;
    }

    if (hit.zone === 'track' && hit.clip) {
      const clip = hit.clip;
      onSelectClip(hit.track.id, clip.id);

      if (activeTool === 'split') {
        const splitTime = snapTimeToGrid(hit.timeSec, bpm, gridSnap, timeSigNum);
        onSplitClip(hit.track.id, clip.id, splitTime);
        return;
      }

      const clipStartPx = clip.startTimeSec * zoomPxPerSec;
      const clipEndPx = (clip.startTimeSec + clip.durationSec) * zoomPxPerSec;
      const nearStart = Math.abs(hit.x - clipStartPx) < 12;
      const nearEnd = Math.abs(hit.x - clipEndPx) < 12;

      let mode: 'move' | 'trim-start' | 'trim-end' | 'slip' | 'fade-in' | 'fade-out' = 'move';
      if (activeTool === 'trim') {
        mode = hit.x - clipStartPx < (clipEndPx - clipStartPx) / 2 ? 'trim-start' : 'trim-end';
      } else if (activeTool === 'slip') {
        mode = 'slip';
      } else if (activeTool === 'fade') {
        mode = hit.x - clipStartPx < (clipEndPx - clipStartPx) / 2 ? 'fade-in' : 'fade-out';
      } else if (nearStart) {
        mode = 'trim-start';
      } else if (nearEnd) {
        mode = 'trim-end';
      }

      dropTargetTrackRef.current = null;
      setDropTargetTrackId(null);
      setDragState({
        mode,
        trackId: hit.track.id,
        clip,
        startX: e.clientX,
        origStartSec: clip.startTimeSec,
        origDurationSec: clip.durationSec,
        origOffsetSec: clip.sourceOffsetSec,
        origFadeIn: clip.fadeInSec,
        origFadeOut: clip.fadeOutSec,
      });
      e.currentTarget.setPointerCapture(e.pointerId);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragState) return;
    const dx = e.clientX - dragState.startX;
    const dt = dx / zoomPxPerSec;

    if (dragState.mode === 'move') {
      const dropHit = hitTest(e.clientX, e.clientY);
      const nextTargetTrackId =
        dropHit && (dropHit.zone === 'track' || dropHit.zone === 'automation')
          ? dropHit.track.id
          : null;
      const validTarget = nextTargetTrackId && nextTargetTrackId !== dragState.trackId
        ? nextTargetTrackId
        : null;
      dropTargetTrackRef.current = validTarget;
      setDropTargetTrackId((previous) => previous === validTarget ? previous : validTarget);
    }

    if (dragState.mode === 'scrub') {
      const hit = hitTest(e.clientX, 0);
      if (hit) {
        onSeekPlayhead(snapTimeToGrid(hit.timeSec, bpm, gridSnap, timeSigNum));
      }
      return;
    }

    const clip = dragState.clip;
    if (!clip) return;
    const maxSrcDur = sources[clip.sourceId]?.duration ?? 120;
    const baseClipSnapshot: AudioClip = {
      ...clip,
      startTimeSec: dragState.origStartSec,
      durationSec: dragState.origDurationSec,
      sourceOffsetSec: dragState.origOffsetSec,
      fadeInSec: dragState.origFadeIn,
      fadeOutSec: dragState.origFadeOut,
    };

    if (dragState.mode === 'move') {
      const nextStart = snapTimeToGrid(
        Math.max(0, dragState.origStartSec + dt),
        bpm,
        gridSnap,
        timeSigNum
      );
      onUpdateClip(dragState.trackId, clip.id, { startTimeSec: nextStart });
    } else if (dragState.mode === 'trim-start') {
      const targetStart = snapTimeToGrid(
        dragState.origStartSec + dt,
        bpm,
        gridSnap,
        timeSigNum
      );
      const trimmed = trimClip(baseClipSnapshot, 'start', targetStart, maxSrcDur);
      onUpdateClip(dragState.trackId, clip.id, trimmed);
    } else if (dragState.mode === 'trim-end') {
      const targetEnd = snapTimeToGrid(
        dragState.origStartSec + dragState.origDurationSec + dt,
        bpm,
        gridSnap,
        timeSigNum
      );
      const trimmed = trimClip(baseClipSnapshot, 'end', targetEnd, maxSrcDur);
      onUpdateClip(dragState.trackId, clip.id, trimmed);
    } else if (dragState.mode === 'slip') {
      const slipped = slipClip(baseClipSnapshot, -dt, maxSrcDur);
      onUpdateClip(dragState.trackId, clip.id, { sourceOffsetSec: slipped.sourceOffsetSec });
    } else if (dragState.mode === 'fade-in') {
      const nextFade = Math.max(0, Math.min(clip.durationSec * 0.5, dragState.origFadeIn + dt));
      onUpdateClip(dragState.trackId, clip.id, { fadeInSec: Number(nextFade.toFixed(2)) });
    } else if (dragState.mode === 'fade-out') {
      const nextFade = Math.max(0, Math.min(clip.durationSec * 0.5, dragState.origFadeOut - dt));
      onUpdateClip(dragState.trackId, clip.id, { fadeOutSec: Number(nextFade.toFixed(2)) });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragState?.mode === 'move' && dragState.clip) {
      const dropHit = hitTest(e.clientX, e.clientY);
      const hitTrackId =
        dropHit && (dropHit.zone === 'track' || dropHit.zone === 'automation')
          ? dropHit.track.id
          : dropTargetTrackRef.current;
      if (hitTrackId && hitTrackId !== dragState.trackId) {
        const dx = e.clientX - dragState.startX;
        const finalStart = snapTimeToGrid(
          Math.max(0, dragState.origStartSec + dx / zoomPxPerSec),
          bpm,
          gridSnap,
          timeSigNum
        );
        onMoveClipToTrack(dragState.trackId, hitTrackId, dragState.clip.id, finalStart);
      }
    }
    dropTargetTrackRef.current = null;
    setDropTargetTrackId(null);
    setDragState(null);
  };

  const handlePointerCancel = () => {
    dropTargetTrackRef.current = null;
    setDropTargetTrackId(null);
    setDragState(null);
  };

  // Selected Clip Details for Inspector Footer
  let selectedClipInfo: { track: Track; clip: AudioClip } | null = null;
  if (selectedClipId) {
    for (const t of tracks) {
      const found = t.clips.find((c) => c.id === selectedClipId);
      if (found) {
        selectedClipInfo = { track: t, clip: found };
        break;
      }
    }
  }

  return (
    <div className="flex-1 min-w-0 flex flex-col bg-[#242720]">
      <div ref={containerRef} className="flex-1 overflow-auto relative">
        <canvas
          ref={canvasRef}
          data-testid="timeline-canvas"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          style={{ width: canvasWidth, height: totalHeight }}
          className={`block ${
            activeTool === 'split'
              ? 'cursor-crosshair'
              : activeTool === 'slip'
              ? 'cursor-ew-resize'
              : 'cursor-default'
          }`}
        />
      </div>

      {/* Non-Destructive Clip Inspector Bar */}
      <div className="min-h-11 shrink-0 bg-[#13161D] border-t border-white/[0.08] px-3 py-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        {selectedClipInfo ? (
          <>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
              <div className="flex items-center gap-1.5 shrink-0">
                <span
                  className="w-2.5 h-2.5 rounded-xs"
                  style={{ backgroundColor: selectedClipInfo.clip.color }}
                />
                <span className="font-semibold text-[#F3F4F6] truncate max-w-[130px]">
                  {selectedClipInfo.clip.name}
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <label htmlFor="clip-gain" className="text-[#B8B7AA]">
                  Gain
                </label>
                <input
                  id="clip-gain"
                  type="number"
                  min={-24}
                  max={12}
                  step={0.5}
                  value={selectedClipInfo.clip.gainDb}
                  onChange={(e) =>
                    onUpdateClip(selectedClipInfo!.track.id, selectedClipInfo!.clip.id, {
                      gainDb: Number(e.target.value),
                    })
                  }
                  className="w-12 bg-[#0E1014] border border-white/[0.1] rounded px-1 py-0.5 font-mono text-xs tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                />
                <span className="text-[#6B7280]">dB</span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <label htmlFor="clip-stretch" className="text-[#B8B7AA]">
                  Stretch
                </label>
                <input
                  id="clip-stretch"
                  type="number"
                  min={0.5}
                  max={2.0}
                  step={0.05}
                  value={selectedClipInfo.clip.timeStretchRate}
                  onChange={(e) =>
                    onUpdateClip(selectedClipInfo!.track.id, selectedClipInfo!.clip.id, {
                      timeStretchRate: Number(e.target.value),
                    })
                  }
                  className="w-12 bg-[#0E1014] border border-white/[0.1] rounded px-1 py-0.5 font-mono text-xs tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                />
                <span className="text-[#6B7280]">x</span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <label htmlFor="clip-pitch" className="text-[#B8B7AA]">
                  Pitch
                </label>
                <input
                  id="clip-pitch"
                  type="number"
                  min={-12}
                  max={12}
                  step={1}
                  value={selectedClipInfo.clip.pitchShiftSemitones}
                  onChange={(e) =>
                    onUpdateClip(selectedClipInfo!.track.id, selectedClipInfo!.clip.id, {
                      pitchShiftSemitones: Number(e.target.value),
                    })
                  }
                  className="w-12 bg-[#0E1014] border border-white/[0.1] rounded px-1.5 py-0.5 font-mono text-xs tabular-nums"
                />
                <span className="text-[#6B7280]">st</span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <label htmlFor="clip-fadein" className="text-[#B8B7AA]">
                  Fade In
                </label>
                <input
                  id="clip-fadein"
                  type="number"
                  min={0}
                  max={4}
                  step={0.05}
                  value={selectedClipInfo.clip.fadeInSec}
                  onChange={(e) =>
                    onUpdateClip(selectedClipInfo!.track.id, selectedClipInfo!.clip.id, {
                      fadeInSec: Number(e.target.value),
                    })
                  }
                  className="w-12 bg-[#0E1014] border border-white/[0.1] rounded px-1 py-0.5 font-mono text-xs tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                />
                <select
                  aria-label="Fade In Curve"
                  value={selectedClipInfo.clip.fadeInCurve}
                  onChange={(e) =>
                    onUpdateClip(selectedClipInfo!.track.id, selectedClipInfo!.clip.id, {
                      fadeInCurve: e.target.value as FadeCurve,
                    })
                  }
                  className="bg-[#0E1014] border border-white/[0.1] rounded px-1.5 py-0.5 text-xs"
                >
                  <option value="linear">Linear</option>
                  <option value="exponential">Exponential</option>
                  <option value="s-curve">S-Curve</option>
                </select>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <label htmlFor="clip-fadeout" className="text-[#B8B7AA]">
                  Fade Out
                </label>
                <input
                  id="clip-fadeout"
                  type="number"
                  min={0}
                  max={4}
                  step={0.05}
                  value={selectedClipInfo.clip.fadeOutSec}
                  onChange={(e) =>
                    onUpdateClip(selectedClipInfo!.track.id, selectedClipInfo!.clip.id, {
                      fadeOutSec: Number(e.target.value),
                    })
                  }
                  className="w-12 bg-[#0E1014] border border-white/[0.1] rounded px-1 py-0.5 font-mono text-xs tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                />
                <select
                  aria-label="Fade Out Curve"
                  value={selectedClipInfo.clip.fadeOutCurve}
                  onChange={(e) =>
                    onUpdateClip(selectedClipInfo!.track.id, selectedClipInfo!.clip.id, {
                      fadeOutCurve: e.target.value as FadeCurve,
                    })
                  }
                  className="bg-[#0E1014] border border-white/[0.1] rounded px-1.5 py-0.5 text-xs"
                >
                  <option value="linear">Linear</option>
                  <option value="exponential">Exponential</option>
                  <option value="s-curve">S-Curve</option>
                </select>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() =>
                  onNormalizeClip(selectedClipInfo!.track.id, selectedClipInfo!.clip.id)
                }
                className="flex items-center gap-1 px-2 py-1 text-xs font-medium bg-[#1F242F] border border-white/[0.08] rounded hover:border-amber-500/40 hover:text-[#D09A64] whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Normalize</span>
              </button>
              <button
                type="button"
                aria-pressed={Boolean(selectedClipInfo.clip.reversed)}
                onClick={() =>
                  onReverseClip(selectedClipInfo!.track.id, selectedClipInfo!.clip.id)
                }
                className={`flex items-center gap-1 px-2 py-1 text-xs font-medium border rounded whitespace-nowrap transition-colors ${
                  selectedClipInfo.clip.reversed
                    ? 'bg-amber-500/20 border-amber-500/40 text-[#D09A64]'
                    : 'bg-[#1F242F] border-white/[0.08] hover:border-amber-500/40'
                }`}
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                <span>Reverse</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateClip(selectedClipInfo!.track.id, selectedClipInfo!.clip.id, {
                    fadeInSec: Math.max(0.015, selectedClipInfo!.clip.fadeInSec),
                    fadeOutSec: Math.max(0.015, selectedClipInfo!.clip.fadeOutSec),
                  })
                }
                className="px-2 py-1 text-xs font-medium bg-[#1F242F] border border-white/[0.08] rounded hover:bg-[#2A303E] whitespace-nowrap"
                title="Apply 15ms zero-crossing de-click micro-fades"
              >
                De-Click
              </button>
              <button
                type="button"
                onClick={() =>
                  onSplitClip(
                    selectedClipInfo!.track.id,
                    selectedClipInfo!.clip.id,
                    playheadSec
                  )
                }
                title="Split clip at playhead"
                className="flex items-center gap-1 px-2 py-1 text-xs font-medium bg-[#1F242F] border border-white/[0.08] rounded hover:bg-[#2A303E] whitespace-nowrap"
              >
                <Scissors className="w-3.5 h-3.5" />
                <span>Split</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  onDuplicateClip(selectedClipInfo!.track.id, selectedClipInfo!.clip.id)
                }
                aria-label="Duplicate Clip"
                className="p-1.5 text-[#B8B7AA] hover:text-[#E6E8EC] bg-[#1F242F] border border-white/[0.08] rounded"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  onDeleteClip(selectedClipInfo!.track.id, selectedClipInfo!.clip.id)
                }
                aria-label="Delete Clip"
                className="p-1.5 text-red-400 hover:bg-red-500/15 bg-[#1F242F] border border-white/[0.08] rounded"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </>
        ) : (
          <p className="text-xs text-[#6B7280]">
            Select any audio clip to inspect non-destructive gain, time-stretch, pitch shift, and fade curves.
          </p>
        )}
      </div>
    </div>
  );
}
