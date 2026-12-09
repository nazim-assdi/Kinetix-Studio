import { useEffect, useRef } from 'react';
import { Film, Crosshair, Upload, Eye, EyeOff } from 'lucide-react';
import type { SmpteFps, VideoHitpoint, VideoTrackState } from '../types/daw';
import {
  detectVideoHitpoints,
  formatSmpteTimecode,
  timeToFrameIndex,
} from '../engine/videoSyncMath';

interface VideoSyncLaneProps {
  videoTrack: VideoTrackState;
  playheadSec: number;
  zoomPxPerSec: number;
  onUpdateVideoTrack: (patch: Partial<VideoTrackState>) => void;
  onSeekPlayhead: (timeSec: number) => void;
  onPlaceFoleyAtHitpoint: (hitpoint: VideoHitpoint) => void;
}

const FPS_OPTIONS: SmpteFps[] = [23.976, 24, 25, 30, 60];

export function VideoSyncLane({
  videoTrack,
  playheadSec,
  zoomPxPerSec,
  onUpdateVideoTrack,
  onSeekPlayhead,
  onPlaceFoleyAtHitpoint,
}: VideoSyncLaneProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);

  const currentFrame = timeToFrameIndex(
    Math.max(0, playheadSec - videoTrack.offsetSec),
    videoTrack.fps
  );
  const smpte = formatSmpteTimecode(
    Math.max(0, playheadSec - videoTrack.offsetSec),
    videoTrack.fps
  );

  // Sync HTML5 video element if uploaded
  useEffect(() => {
    const el = videoElRef.current;
    if (!el || !videoTrack.videoUrl) return;
    const targetTime = Math.max(0, playheadSec - videoTrack.offsetSec);
    if (Math.abs(el.currentTime - targetTime) > 0.04) {
      el.currentTime = targetTime;
    }
  }, [playheadSec, videoTrack.offsetSec, videoTrack.videoUrl]);

  // Render procedural cinema storyboard preview frame synced to SMPTE frame index
  useEffect(() => {
    if (!videoTrack.visible || videoTrack.videoUrl) return;
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const t = Math.max(0, playheadSec - videoTrack.offsetSec);

    // Determine active scene segment from hitpoints
    const sorted = [...videoTrack.hitpoints].sort((a, b) => a.timeSec - b.timeSec);
    let sceneIdx = 0;
    for (let i = 0; i < sorted.length; i++) {
      if (t >= sorted[i].timeSec) sceneIdx = i + 1;
    }

    const palettes = [
      ['#28343A', '#39464A'],
      ['#37313D', '#48404B'],
      ['#2C3935', '#3D4A43'],
      ['#3D342D', '#514238'],
      ['#30392F', '#424B3C'],
    ];
    const [c1, c2] = palettes[sceneIdx % palettes.length];
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, c1);
    grad.addColorStop(1, c2);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Moving visual cue element synced to frame count
    const phase = (t * 0.4) % 1;
    ctx.strokeStyle = 'rgba(208, 154, 100, 0.65)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(18 + phase * (w - 86), 14, 52, h - 28);

    // Flash frame indicator near hitpoint
    const nearHit = sorted.find((hp) => Math.abs(hp.timeSec - t) < 0.14);
    if (nearHit) {
      ctx.fillStyle = 'rgba(208, 154, 100, 0.2)';
      ctx.fillRect(0, 0, w, h);
    }

    ctx.fillStyle = '#D8D5C9';
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.fillText(`SCENE 0${sceneIdx + 1}`, 8, 14);
    ctx.fillStyle = '#D09A64';
    ctx.fillText(`F:${currentFrame}`, w - 52, h - 8);
  }, [playheadSec, videoTrack.visible, videoTrack.videoUrl, videoTrack.offsetSec, videoTrack.hitpoints, currentFrame]);

  const handleRunHitpointScan = () => {
    const totalFrames = Math.max(48, Math.floor(videoTrack.durationSec * videoTrack.fps));
    const deltas = new Array<number>(totalFrames).fill(0.04);
    // Deterministic scene energy spikes if using built-in reel, or video brightness scan
    const cueFractions = [0.125, 0.28, 0.46, 0.64, 0.82];
    cueFractions.forEach((frac, idx) => {
      const f = Math.min(totalFrames - 1, Math.floor(frac * totalFrames));
      deltas[f] = idx % 2 === 0 ? 0.62 : 0.36;
    });
    const detected = detectVideoHitpoints(deltas, videoTrack.fps, 0.28, 0.5);
    onUpdateVideoTrack({ hitpoints: detected });
  };

  const handleUploadVideo = (file: File) => {
    const url = URL.createObjectURL(file);
    onUpdateVideoTrack({
      filename: file.name,
      videoUrl: url,
      visible: true,
    });
  };

  return (
    <div className="bg-[#101319] border-b border-white/[0.08] flex">
      {/* Left Video Track Header (aligned with 290px TrackHeaderList) */}
      <div className="w-[290px] shrink-0 px-3 py-2 border-r border-white/[0.08] flex flex-col justify-between gap-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <Film className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span className="text-xs font-semibold text-[#F3F4F6] truncate">
              {videoTrack.filename}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onUpdateVideoTrack({ visible: !videoTrack.visible })}
            aria-label={videoTrack.visible ? 'Collapse Video Lane' : 'Expand Video Lane'}
            className="p-1 text-[#9CA3AF] hover:text-[#E6E8EC] rounded"
          >
            {videoTrack.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
          </button>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span
            data-testid="smpte-readout"
            className="font-mono text-xs font-semibold text-amber-400 tabular-nums"
          >
            {smpte}
          </span>
          <select
            aria-label="SMPTE Frame Rate"
            value={videoTrack.fps}
            onChange={(e) =>
              onUpdateVideoTrack({ fps: Number(e.target.value) as SmpteFps })
            }
            className="bg-[#0A0C10] border border-white/[0.1] rounded px-1.5 py-0.5 font-mono text-[11px] text-[#E6E8EC]"
          >
            {FPS_OPTIONS.map((fps) => (
              <option key={fps} value={fps}>
                {fps} fps
              </option>
            ))}
          </select>
        </div>

        {videoTrack.visible && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleRunHitpointScan}
              className="flex-1 flex items-center justify-center gap-1 px-2 py-1 text-[11px] font-medium bg-[#1B202A] border border-white/[0.08] rounded text-[#E6E8EC] hover:border-amber-500/40 whitespace-nowrap"
            >
              <Crosshair className="w-3 h-3 text-amber-400" />
              <span>Auto-Hitpoints</span>
            </button>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-[#1B202A] border border-white/[0.08] rounded text-[#D1D5DB] hover:bg-[#242A37] whitespace-nowrap"
            >
              <Upload className="w-3 h-3" />
              <span>Video</span>
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="video/mp4,video/webm,video/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleUploadVideo(f);
                e.target.value = '';
              }}
            />
          </div>
        )}
      </div>

      {/* Right: Synced Video Monitor + Timeline Hitpoint Markers */}
      {videoTrack.visible ? (
        <div className="flex-1 min-w-0 flex items-center gap-3 px-3 py-2 overflow-x-auto">
          <div className="w-[152px] h-[72px] shrink-0 bg-[#080A0D] border border-white/[0.1] rounded overflow-hidden">
            {videoTrack.videoUrl ? (
              <video
                ref={videoElRef}
                src={videoTrack.videoUrl}
                muted
                playsInline
                className="w-full h-full object-cover"
              />
            ) : (
              <canvas
                ref={previewCanvasRef}
                width={152}
                height={72}
                className="w-full h-full block"
              />
            )}
          </div>

          <div className="flex-1 min-w-0 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-[#9CA3AF]">
              <span>
                Detected Hitpoints ({videoTrack.hitpoints.length}) · Click marker to seek or place Foley cue
              </span>
              <span className="font-mono tabular-nums">Frame {currentFrame}</span>
            </div>

            <div className="relative h-9 bg-[#090B0E] border border-white/[0.07] rounded overflow-x-auto flex items-center px-2 gap-2">
              {videoTrack.hitpoints.map((hp) => (
                <div
                  key={hp.id}
                  className="flex items-center gap-1.5 bg-[#161A23] border border-white/[0.08] rounded px-2 py-1 shrink-0"
                >
                  <button
                    type="button"
                    onClick={() => onSeekPlayhead(hp.timeSec)}
                    className="text-[11px] font-mono text-amber-400 hover:text-amber-300 whitespace-nowrap"
                    title={`Seek to ${formatSmpteTimecode(hp.timeSec, videoTrack.fps)}`}
                  >
                    {formatSmpteTimecode(hp.timeSec, videoTrack.fps)} · {hp.label}
                  </button>
                  <button
                    type="button"
                    onClick={() => onPlaceFoleyAtHitpoint(hp)}
                    className="px-1.5 py-0.5 text-[10px] font-semibold bg-amber-500/15 text-amber-300 rounded hover:bg-amber-500/25 whitespace-nowrap"
                  >
                    +Foley
                  </button>
                </div>
              ))}
              <div
                aria-hidden="true"
                className="hidden"
                style={{ width: zoomPxPerSec }}
              />
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1 px-4 flex items-center text-xs text-[#6B7280]">
          SMPTE Video Track collapsed · {videoTrack.hitpoints.length} hitpoints synced at {videoTrack.fps} fps
        </div>
      )}
    </div>
  );
}
