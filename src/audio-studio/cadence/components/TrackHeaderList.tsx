import { Plus, Sliders, Activity } from 'lucide-react';
import type { AutomationParam, Track } from '../types/daw';

interface TrackHeaderListProps {
  tracks: Track[];
  selectedTrackId: string;
  trackPeaks: Record<string, number>;
  onSelectTrack: (trackId: string) => void;
  onUpdateTrack: (trackId: string, patch: Partial<Track>) => void;
  onAddTrack: () => void;
  onOpenTrackFx: (trackId: string) => void;
}

export function TrackHeaderList({
  tracks,
  selectedTrackId,
  trackPeaks,
  onSelectTrack,
  onUpdateTrack,
  onAddTrack,
  onOpenTrackFx,
}: TrackHeaderListProps) {
  return (
    <div className="w-[290px] shrink-0 bg-[#13161D] border-r border-white/[0.08] flex flex-col select-none">
      {/* Ruler Spacer Header */}
      <div className="h-8 px-3 border-b border-white/[0.08] flex items-center justify-between bg-[#101218]">
        <span className="text-xs font-semibold text-[#9CA3AF]">Tracks ({tracks.length})</span>
        <button
          type="button"
          onClick={onAddTrack}
          className="flex items-center gap-1 px-2 py-0.5 text-xs font-medium text-[#E6E8EC] bg-[#1F242F] border border-white/[0.08] rounded hover:bg-[#2A303E] transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-3 h-3" />
          <span>Add Track</span>
        </button>
      </div>

      {/* Track Headers */}
      <div className="flex-1 overflow-y-auto divide-y divide-white/[0.06]">
        {tracks.map((track) => {
          const isSelected = track.id === selectedTrackId;
          const rowHeight = track.showAutomation ? 'h-[152px]' : 'h-[104px]';
          const peak = trackPeaks[track.id] ?? 0;

          return (
            <div
              key={track.id}
              onClick={() => onSelectTrack(track.id)}
              className={`${rowHeight} px-3 py-2.5 flex flex-col justify-between transition-colors cursor-pointer ${
                isSelected ? 'bg-[#1B202A]' : 'bg-[#13161D] hover:bg-[#171B23]'
              }`}
            >
              {/* Top Row: Color marker + Name + M/S/R/Ø */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-xs shrink-0"
                    style={{ backgroundColor: track.color }}
                  />
                  <span className="text-xs font-semibold text-[#F3F4F6] truncate">
                    {track.name}
                  </span>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    aria-label={`Mute ${track.name}`}
                    aria-pressed={track.mute}
                    onClick={(e) => {
                      e.stopPropagation();
                      onUpdateTrack(track.id, { mute: !track.mute });
                    }}
                    className={`w-6 h-6 text-[11px] font-semibold rounded border transition-colors ${
                      track.mute
                        ? 'bg-amber-500/20 text-amber-400 border-amber-500/40'
                        : 'bg-[#0E1014] text-[#9CA3AF] border-white/[0.08] hover:text-[#E6E8EC]'
                    }`}
                  >
                    M
                  </button>
                  <button
                    type="button"
                    aria-label={`Solo ${track.name}`}
                    aria-pressed={track.solo}
                    onClick={(e) => {
                      e.stopPropagation();
                      onUpdateTrack(track.id, { solo: !track.solo });
                    }}
                    className={`w-6 h-6 text-[11px] font-semibold rounded border transition-colors ${
                      track.solo
                        ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40'
                        : 'bg-[#0E1014] text-[#9CA3AF] border-white/[0.08] hover:text-[#E6E8EC]'
                    }`}
                  >
                    S
                  </button>
                  <button
                    type="button"
                    aria-label={`Record Arm ${track.name}`}
                    aria-pressed={track.recordArm}
                    onClick={(e) => {
                      e.stopPropagation();
                      onUpdateTrack(track.id, { recordArm: !track.recordArm });
                    }}
                    className={`w-6 h-6 text-[11px] font-semibold rounded border transition-colors ${
                      track.recordArm
                        ? 'bg-red-500/25 text-red-400 border-red-500/50'
                        : 'bg-[#0E1014] text-[#9CA3AF] border-white/[0.08] hover:text-[#E6E8EC]'
                    }`}
                  >
                    R
                  </button>
                  <button
                    type="button"
                    aria-label={`Phase Invert ${track.name}`}
                    aria-pressed={track.phaseInvert}
                    title="Phase Invert (180°)"
                    onClick={(e) => {
                      e.stopPropagation();
                      onUpdateTrack(track.id, { phaseInvert: !track.phaseInvert });
                    }}
                    className={`w-6 h-6 text-[11px] font-semibold rounded border transition-colors ${
                      track.phaseInvert
                        ? 'bg-sky-500/20 text-sky-400 border-sky-500/40'
                        : 'bg-[#0E1014] text-[#9CA3AF] border-white/[0.08] hover:text-[#E6E8EC]'
                    }`}
                  >
                    Ø
                  </button>
                </div>
              </div>

              {/* Middle Row: Volume slider + Pan + FX button */}
              <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                <div className="flex-1 flex flex-col gap-1">
                  <div className="flex items-center justify-between text-[10px] text-[#9CA3AF] font-mono tabular-nums">
                    <span>Vol {track.volumeDb.toFixed(1)} dB</span>
                    <span>
                      Pan{' '}
                      {Math.abs(track.pan) < 0.03
                        ? 'C'
                        : track.pan < 0
                        ? `L${Math.round(Math.abs(track.pan) * 100)}`
                        : `R${Math.round(track.pan * 100)}`}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="range"
                      aria-label={`Volume ${track.name}`}
                      min={-48}
                      max={6}
                      step={0.5}
                      value={track.volumeDb}
                      onChange={(e) =>
                        onUpdateTrack(track.id, { volumeDb: Number(e.target.value) })
                      }
                      className="studio-slider flex-1"
                    />
                    <input
                      type="range"
                      aria-label={`Pan ${track.name}`}
                      min={-1}
                      max={1}
                      step={0.02}
                      value={track.pan}
                      onChange={(e) =>
                        onUpdateTrack(track.id, { pan: Number(e.target.value) })
                      }
                      className="studio-slider w-14"
                    />
                  </div>
                </div>

                {/* Mini Peak Meter */}
                <div className="w-2 h-7 bg-[#090B0E] rounded-xs overflow-hidden flex flex-col justify-end border border-white/[0.06]">
                  <div
                    className={`w-full transition-all duration-75 ${
                      peak > 0.92 ? 'bg-red-500' : peak > 0.72 ? 'bg-amber-400' : 'bg-emerald-500'
                    }`}
                    style={{ height: `${Math.min(100, peak * 100)}%` }}
                  />
                </div>
              </div>

              {/* Bottom Row: FX & Automation */}
              <div
                className="flex items-center justify-between gap-2"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onOpenTrackFx(track.id)}
                    className="flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium bg-[#0E1014] border border-white/[0.08] rounded text-[#D1D5DB] hover:border-amber-500/50 hover:text-[#F59E0B] transition-colors whitespace-nowrap shrink-0"
                  >
                    <Sliders className="w-3 h-3" />
                    <span>FX Rack</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={track.showAutomation}
                    onClick={() =>
                      onUpdateTrack(track.id, { showAutomation: !track.showAutomation })
                    }
                    className={`flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium border rounded transition-colors whitespace-nowrap shrink-0 ${
                      track.showAutomation
                        ? 'bg-amber-500/15 border-amber-500/40 text-[#F59E0B]'
                        : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF] hover:text-[#E6E8EC]'
                    }`}
                  >
                    <Activity className="w-3 h-3" />
                    <span>Auto</span>
                  </button>
                </div>

                {track.showAutomation && (
                  <select
                    aria-label={`Automation parameter for ${track.name}`}
                    value={track.activeAutomationParam}
                    onChange={(e) =>
                      onUpdateTrack(track.id, {
                        activeAutomationParam: e.target.value as AutomationParam,
                      })
                    }
                    className="bg-[#0E1014] border border-white/[0.08] rounded px-1.5 py-0.5 text-[11px] text-[#E6E8EC]"
                  >
                    <option value="volume">Volume</option>
                    <option value="pan">Pan</option>
                    <option value="reverbMix">Reverb Send</option>
                    <option value="eqPresence">EQ Presence</option>
                  </select>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
