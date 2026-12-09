import { useState } from 'react';
import type { DitherAlgorithm, MasterBusState, MeterSnapshot, Track, VcaGroup } from '../types/daw';
import { getDitherSpecs } from '../dsp/dynamicsAndMeters';
import { BroadcastMetersView } from './BroadcastMetersView';
import { MasteringStudio, type MasterRenderSummary } from './MasteringStudio';

interface MixerConsoleProps {
  tracks: Track[];
  vcaGroups: VcaGroup[];
  master: MasterBusState;
  meters: MeterSnapshot;
  selectedTrackId: string;
  onSelectTrack: (trackId: string) => void;
  onUpdateTrack: (trackId: string, patch: Partial<Track>) => void;
  onUpdateVcaGroup: (vcaId: string, patch: Partial<VcaGroup>) => void;
  onUpdateMaster: (patch: Partial<MasterBusState>) => void;
  onAnalyzeMaster: () => Promise<MasterRenderSummary>;
  onOpenExport: () => void;
}

export function MixerConsole({
  tracks,
  vcaGroups,
  master,
  meters,
  selectedTrackId,
  onSelectTrack,
  onUpdateTrack,
  onUpdateVcaGroup,
  onUpdateMaster,
  onAnalyzeMaster,
  onOpenExport,
}: MixerConsoleProps) {
  const [subView, setSubView] = useState<'console' | 'meters' | 'mastering'>('console');
  const corrPct = ((meters.phaseCorrelation + 1) / 2) * 100;

  return (
    <section className="flex-1 min-h-0 bg-[#0E1014] flex flex-col overflow-hidden">
      <div className="studio-modulebar shrink-0">
        <div className="min-w-0">
          <span className="studio-eyebrow">CHANNEL MANAGEMENT</span>
          <h1 className="mt-1 font-display text-sm font-semibold text-[#E8E5D9]">
            Mixer Console
          </h1>
        </div>
        <div className="studio-tablist">

          <button
            type="button"
            onClick={() => setSubView('console')}
            aria-pressed={subView === 'console'}
            className={`studio-tab ${subView === 'console' ? 'is-selected' : ''}`}
          >
            Channel Strips
          </button>
          <button
            type="button"
            onClick={() => setSubView('meters')}
            aria-pressed={subView === 'meters'}
            className={`studio-tab ${subView === 'meters' ? 'is-selected' : ''}`}
          >
            Meters & Bus
          </button>
          <button
            type="button"
            onClick={() => setSubView('mastering')}
            aria-pressed={subView === 'mastering'}
            className={`studio-tab ${subView === 'mastering' ? 'is-selected' : ''}`}
          >
            Mastering Studio
          </button>
        </div>
      </div>

      {subView === 'meters' ? (
        <BroadcastMetersView
          tracks={tracks}
          vcaGroups={vcaGroups}
          meters={meters}
          selectedTrackId={selectedTrackId}
          onSelectTrack={onSelectTrack}
          onUpdateTrack={onUpdateTrack}
        />
      ) : subView === 'mastering' ? (
        <MasteringStudio
          master={master}
          meters={meters}
          trackCount={tracks.length}
          onUpdateMaster={onUpdateMaster}
          onAnalyze={onAnalyzeMaster}
          onOpenExport={onOpenExport}
        />
      ) : (
        <div className="flex-1 min-h-0 flex overflow-x-auto p-5 gap-4">
          {/* Channel Strips */}
          <div className="flex items-stretch gap-3">
            {tracks.map((track) => {
              const isSelected = track.id === selectedTrackId;
              const peak = meters.trackPeaks[track.id] ?? 0;

              return (
                <div
                  key={track.id}
                  onClick={() => onSelectTrack(track.id)}
                  className={`studio-panel w-[156px] shrink-0 flex flex-col justify-between p-3 transition-colors ${isSelected ? 'is-active' : ''}`}
                >
                  {/* Strip Header */}
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-xs shrink-0"
                        style={{ backgroundColor: track.color }}
                      />
                      <span className="text-xs font-semibold text-[#F3F4F6] truncate">
                        {track.name}
                      </span>
                    </div>

                    {/* Bus & VCA Assignment */}
                    <div
                      className="flex items-center justify-between gap-1 text-[10px] font-mono"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <span className="text-[#9CA3AF] uppercase truncate">
                        {track.busRoute ?? 'master'}
                      </span>
                      <select
                        aria-label={`Strip VCA ${track.name}`}
                        value={track.vcaGroupId ?? ''}
                        onChange={(e) =>
                          onUpdateTrack(track.id, { vcaGroupId: e.target.value || null })
                        }
                        className="bg-[#0E1014] border border-white/[0.08] rounded px-1 py-0.5 text-[10px] text-sky-300 max-w-[68px]"
                      >
                        <option value="">No VCA</option>
                        {vcaGroups.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name.split(' ')[0]} {v.name.split(' ')[1]}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Input Gain */}
                    <div className="space-y-1 text-[11px]" onClick={(e) => e.stopPropagation()}>
                      <div className="flex justify-between text-[#9CA3AF] font-mono tabular-nums">
                        <span>In Gain</span>
                        <span>{track.inputGainDb > 0 ? `+${track.inputGainDb}` : track.inputGainDb}dB</span>
                      </div>
                      <input
                        type="range"
                        aria-label={`Input Gain ${track.name}`}
                        min={-18}
                        max={18}
                        step={0.5}
                        value={track.inputGainDb}
                        onChange={(e) =>
                          onUpdateTrack(track.id, { inputGainDb: Number(e.target.value) })
                        }
                        className="studio-slider w-full"
                      />
                    </div>

                    {/* Send A/B + Pre/Post */}
                    <div
                      className="pt-2 border-t border-white/[0.07] space-y-1.5 text-[11px]"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[#9CA3AF]">Sends</span>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateTrack(track.id, { sendPreFader: !track.sendPreFader })
                          }
                          className={`px-1.5 py-0.5 text-[10px] font-mono rounded border ${
                            track.sendPreFader
                              ? 'bg-sky-500/20 border-sky-500/40 text-sky-400'
                              : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF]'
                          }`}
                        >
                          {track.sendPreFader ? 'PRE' : 'POST'}
                        </button>
                      </div>
                      <div className="font-mono tabular-nums">
                        <div className="flex justify-between text-[10px] text-[#6B7280]">
                          <span>Reverb</span>
                          <span>{Math.round(track.sendReverb * 100)}%</span>
                        </div>
                        <input
                          type="range"
                          aria-label={`Reverb Send ${track.name}`}
                          min={0}
                          max={1}
                          step={0.02}
                          value={track.sendReverb}
                          onChange={(e) =>
                            onUpdateTrack(track.id, { sendReverb: Number(e.target.value) })
                          }
                          className="studio-slider w-full"
                        />
                      </div>
                      <div className="font-mono tabular-nums">
                        <div className="flex justify-between text-[10px] text-[#6B7280]">
                          <span>Delay</span>
                          <span>{Math.round(track.sendDelay * 100)}%</span>
                        </div>
                        <input
                          type="range"
                          aria-label={`Delay Send ${track.name}`}
                          min={0}
                          max={1}
                          step={0.02}
                          value={track.sendDelay}
                          onChange={(e) =>
                            onUpdateTrack(track.id, { sendDelay: Number(e.target.value) })
                          }
                          className="studio-slider w-full"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Pan + Mute/Solo/Phase */}
                  <div className="space-y-2 py-2 border-y border-white/[0.07]" onClick={(e) => e.stopPropagation()}>
                    <div className="font-mono text-[10px] tabular-nums">
                      <div className="flex justify-between text-[#9CA3AF]">
                        <span>Pan</span>
                        <span>
                          {Math.abs(track.pan) < 0.03
                            ? 'C'
                            : track.pan < 0
                            ? `L${Math.round(Math.abs(track.pan) * 100)}`
                            : `R${Math.round(track.pan * 100)}`}
                        </span>
                      </div>
                      <input
                        type="range"
                        aria-label={`Mixer Pan ${track.name}`}
                        min={-1}
                        max={1}
                        step={0.02}
                        value={track.pan}
                        onChange={(e) => onUpdateTrack(track.id, { pan: Number(e.target.value) })}
                        className="studio-slider w-full"
                      />
                    </div>

                    <div className="grid grid-cols-3 gap-1">
                      <button
                        type="button"
                        onClick={() => onUpdateTrack(track.id, { mute: !track.mute })}
                        className={`py-1 text-[11px] font-semibold rounded border ${
                          track.mute
                            ? 'bg-amber-500/20 border-amber-500/40 text-amber-400'
                            : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF]'
                        }`}
                      >
                        M
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateTrack(track.id, { solo: !track.solo })}
                        className={`py-1 text-[11px] font-semibold rounded border ${
                          track.solo
                            ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-400'
                            : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF]'
                        }`}
                      >
                        S
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateTrack(track.id, { phaseInvert: !track.phaseInvert })}
                        className={`py-1 text-[11px] font-semibold rounded border ${
                          track.phaseInvert
                            ? 'bg-sky-500/20 border-sky-500/40 text-sky-400'
                            : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF]'
                        }`}
                      >
                        Ø
                      </button>
                    </div>
                  </div>

                  {/* Vertical Fader + Peak Meter */}
                  <div className="flex flex-col items-center gap-2 pt-2" onClick={(e) => e.stopPropagation()}>
                    <div className="h-[155px] flex items-center justify-center gap-4">
                      <input
                        type="range"
                        aria-label={`Fader ${track.name}`}
                        min={-48}
                        max={6}
                        step={0.5}
                        value={track.volumeDb}
                        onChange={(e) =>
                          onUpdateTrack(track.id, { volumeDb: Number(e.target.value) })
                        }
                        className="studio-fader h-[145px]"
                      />
                      <div className="w-3 h-[145px] bg-[#090B0E] border border-white/[0.08] rounded-xs flex flex-col justify-end overflow-hidden">
                        <div
                          className={`w-full transition-all duration-75 ${
                            peak > 0.92 ? 'bg-red-500' : peak > 0.72 ? 'bg-amber-400' : 'bg-emerald-500'
                          }`}
                          style={{ height: `${Math.min(100, peak * 100)}%` }}
                        />
                      </div>
                    </div>
                    <span className="font-mono text-xs text-[#E6E8EC] tabular-nums">
                      {track.volumeDb.toFixed(1)} dB
                    </span>
                  </div>
                </div>
              );
            })}

            {/* VCA Master Strips */}
            {vcaGroups.map((vca) => (
              <div
                key={vca.id}
                className="w-[128px] shrink-0 rounded border border-sky-500/30 bg-[#121722] flex flex-col justify-between p-3"
              >
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-sky-300 truncate">{vca.name}</div>
                  <div className="text-[10px] font-mono text-[#9CA3AF]">
                    {tracks.filter((t) => t.vcaGroupId === vca.id).length} assigned
                  </div>
                  <button
                    type="button"
                    onClick={() => onUpdateVcaGroup(vca.id, { mute: !vca.mute })}
                    className={`w-full py-1 text-[11px] font-semibold rounded border ${
                      vca.mute
                        ? 'bg-amber-500/20 border-amber-500/40 text-amber-400'
                        : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF]'
                    }`}
                  >
                    {vca.mute ? 'VCA Muted' : 'Mute VCA'}
                  </button>
                </div>

                <div className="flex flex-col items-center gap-2 pt-2">
                  <div className="h-[180px] flex items-center justify-center">
                    <input
                      type="range"
                      aria-label={`VCA Fader ${vca.name}`}
                      min={-24}
                      max={6}
                      step={0.5}
                      value={vca.gainDb}
                      onChange={(e) =>
                        onUpdateVcaGroup(vca.id, { gainDb: Number(e.target.value) })
                      }
                      className="studio-fader h-[170px]"
                    />
                  </div>
                  <span className="font-mono text-xs text-sky-300 tabular-nums">
                    {vca.gainDb >= 0 ? `+${vca.gainDb.toFixed(1)}` : vca.gainDb.toFixed(1)} dB
                  </span>
                </div>
              </div>
            ))}
          </div>

          {/* Master Bus + LUFS / Bit-Depth Dither / Phase Correlation */}
          <div className="w-[276px] shrink-0 ml-auto bg-[#151922] border border-amber-500/30 rounded p-3.5 flex flex-col justify-between gap-2.5 overflow-y-auto">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-1.5">
                <h2 className="font-display text-sm font-bold text-[#F3F4F6]">Master Bus</h2>
                <button
                  type="button"
                  onClick={() => onUpdateMaster({ limiterEnabled: !master.limiterEnabled })}
                  className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${
                    master.limiterEnabled
                      ? 'bg-amber-500/20 border-amber-500/40 text-[#F59E0B]'
                      : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF]'
                  }`}
                >
                  Limiter {master.limiterEnabled ? 'On' : 'Off'}
                </button>
              </div>

              {/* Monitor Control: Mono Sum + -12dB Dim */}
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  aria-pressed={Boolean(master.monoCheck)}
                  onClick={() => onUpdateMaster({ monoCheck: !master.monoCheck })}
                  className={`py-1 text-[11px] font-semibold rounded border transition-colors ${
                    master.monoCheck
                      ? 'bg-sky-500/20 border-sky-500/40 text-sky-300'
                      : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF] hover:text-[#E6E8EC]'
                  }`}
                >
                  Mono {master.monoCheck ? 'On' : 'Sum'}
                </button>
                <button
                  type="button"
                  aria-pressed={Boolean(master.dimEnabled)}
                  onClick={() => onUpdateMaster({ dimEnabled: !master.dimEnabled })}
                  className={`py-1 text-[11px] font-semibold rounded border transition-colors ${
                    master.dimEnabled
                      ? 'bg-amber-500/20 border-amber-500/40 text-[#F59E0B]'
                      : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF] hover:text-[#E6E8EC]'
                  }`}
                >
                  Dim -12dB
                </button>
              </div>

              {/* LUFS & True Peak Telemetry */}
              <div
                className="bg-[#0A0C10] border border-white/[0.08] rounded p-3 space-y-1.5 font-mono text-xs tabular-nums"
                data-testid="master-lufs-panel"
              >
                <div className="flex justify-between">
                  <span className="text-[#9CA3AF]">LUFS (Mom)</span>
                  <span className="text-[#F3F4F6] font-semibold">
                    {meters.lufsMomentary <= -69 ? '-∞' : meters.lufsMomentary.toFixed(1)} LUFS
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#9CA3AF]">LUFS (3s)</span>
                  <span className="text-sky-400 font-semibold">
                    {meters.lufsShortTerm <= -69 ? '-∞' : meters.lufsShortTerm.toFixed(1)} LUFS
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#9CA3AF]">LUFS (Int)</span>
                  <span className="text-amber-400 font-semibold">
                    {meters.lufsIntegrated <= -69 ? '-∞' : meters.lufsIntegrated.toFixed(1)} LUFS
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#9CA3AF]">True Peak</span>
                  <span
                    className={
                      meters.masterTruePeakDb > -0.5 ? 'text-red-400 font-semibold' : 'text-emerald-400'
                    }
                  >
                    {meters.masterTruePeakDb <= -90 ? '-∞' : meters.masterTruePeakDb.toFixed(1)} dBTP
                  </span>
                </div>
                <div className="pt-1.5 border-t border-white/[0.06] flex items-center justify-between gap-1 text-[10px]">
                  <span className="text-[#9CA3AF] font-sans">Target</span>
                  <select
                    aria-label="Master Loudness Target"
                    value={master.loudnessTargetLufs ?? -14}
                    onChange={(e) =>
                      onUpdateMaster({
                        loudnessTargetLufs: Number(e.target.value) as MasterBusState['loudnessTargetLufs'],
                      })
                    }
                    className="bg-[#14171E] border border-white/[0.1] rounded px-1.5 py-0.5 text-[10px] text-[#E6E8EC]"
                  >
                    <option value={-14}>-14 LUFS (Streaming)</option>
                    <option value={-16}>-16 LUFS (Apple)</option>
                    <option value={-23}>-23 LUFS (EBU R128)</option>
                    <option value={-8}>-8 LUFS (Club)</option>
                  </select>
                </div>
              </div>

              {/* Phase Correlation Meter */}
              <div className="space-y-1.5">
                <div className="flex justify-between text-[11px] font-mono tabular-nums text-[#9CA3AF]">
                  <span>Phase Correlation</span>
                  <span className={meters.phaseCorrelation < 0 ? 'text-red-400' : 'text-emerald-400'}>
                    {meters.phaseCorrelation.toFixed(2)}
                  </span>
                </div>
                <div className="h-2.5 bg-[#0A0C10] border border-white/[0.08] rounded relative overflow-hidden">
                  <div className="absolute left-1/2 top-0 bottom-0 w-px bg-white/20" />
                  <div
                    className={`absolute top-0.5 bottom-0.5 w-2 rounded-xs transition-all duration-75 ${
                      meters.phaseCorrelation < 0 ? 'bg-red-500' : 'bg-emerald-400'
                    }`}
                    style={{ left: `calc(${Math.max(4, Math.min(96, corrPct))}% - 4px)` }}
                  />
                </div>
                <div className="flex justify-between text-[10px] font-mono text-[#6B7280]">
                  <span>-1</span>
                  <span>0</span>
                  <span>+1</span>
                </div>
              </div>
              {/* Bit-Depth Dither Module (24-bit -> 16-bit Quantization Protection) */}
              <div
                className="bg-[#0A0C10] border border-white/[0.08] rounded p-2.5 space-y-2"
                data-testid="master-dither-module"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-semibold text-[#F3F4F6]">
                    Bit-Depth Dither
                  </span>
                  <span className="font-mono text-[10px] text-amber-400 tabular-nums">
                    {getDitherSpecs(master.bitDepth, master.dither, Boolean(master.ditherNoiseShaping)).noiseFloorDbfs}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-1" role="group" aria-label="Master Target Bit Depth">
                  {([16, 24, 32] as const).map((depth) => {
                    const active = master.bitDepth === depth;
                    return (
                      <button
                        key={depth}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onUpdateMaster({ bitDepth: depth })}
                        className={`py-1 text-[10px] font-mono font-semibold rounded border transition-colors ${
                          active
                            ? 'bg-amber-500/20 border-amber-500/45 text-[#F59E0B]'
                            : 'bg-[#14171E] border-white/[0.08] text-[#9CA3AF] hover:text-[#E6E8EC]'
                        }`}
                      >
                        {depth === 32 ? '32-bit f' : `${depth}-bit`}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-1.5">
                  <select
                    aria-label="Master Bit-Depth Dither"
                    disabled={master.bitDepth === 32}
                    value={master.dither}
                    onChange={(e) =>
                      onUpdateMaster({ dither: e.target.value as DitherAlgorithm })
                    }
                    className="flex-1 min-w-0 bg-[#14171E] border border-white/[0.1] rounded px-1.5 py-1 text-[11px] text-[#E6E8EC] disabled:opacity-45"
                  >
                    <option value="tpdf">Triangular (TPDF)</option>
                    <option value="rpdf">Rectangular (RPDF)</option>
                    <option value="none">None (Truncate)</option>
                  </select>
                  <button
                    type="button"
                    disabled={master.bitDepth === 32 || master.dither === 'none'}
                    aria-pressed={Boolean(master.ditherNoiseShaping)}
                    onClick={() =>
                      onUpdateMaster({ ditherNoiseShaping: !master.ditherNoiseShaping })
                    }
                    title="1st-Order Psychoacoustic Error-Feedback Noise Shaping"
                    className={`px-2 py-1 text-[10px] font-semibold rounded border whitespace-nowrap transition-colors disabled:opacity-40 ${
                      master.ditherNoiseShaping && master.bitDepth !== 32 && master.dither !== 'none'
                        ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                        : 'bg-[#14171E] border-white/[0.08] text-[#9CA3AF]'
                    }`}
                  >
                    Shape
                  </button>
                </div>
              </div>
            </div>

            {/* Stereo Master Fader + Dual L/R Meters */}
            <div className="flex flex-col items-center gap-1.5 pt-2.5 border-t border-white/[0.08]">
              <div className="h-[125px] flex items-center gap-5">
                <input
                  type="range"
                  aria-label="Master Bus Fader"
                  min={-48}
                  max={6}
                  step={0.5}
                  value={master.volumeDb}
                  onChange={(e) => onUpdateMaster({ volumeDb: Number(e.target.value) })}
                  className="studio-fader h-[115px]"
                />
                <div className="flex items-center gap-1.5">
                  {[meters.masterPeakL, meters.masterPeakR].map((pk, idx) => (
                    <div
                      key={idx}
                      className="w-3.5 h-[115px] bg-[#090B0E] border border-white/[0.08] rounded-xs flex flex-col justify-end overflow-hidden"
                    >
                      <div
                        className={`w-full transition-all duration-75 ${
                          pk > 0.92 ? 'bg-red-500' : pk > 0.72 ? 'bg-amber-400' : 'bg-emerald-500'
                        }`}
                        style={{ height: `${Math.min(100, pk * 100)}%` }}
                      />
                    </div>
                  ))}
                </div>
              </div>
              <span className="font-mono text-xs font-semibold text-[#F59E0B] tabular-nums">
                Master {master.volumeDb.toFixed(1)} dB
              </span>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
