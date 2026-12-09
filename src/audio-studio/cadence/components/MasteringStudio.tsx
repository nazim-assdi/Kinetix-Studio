import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import {
  Activity,
  AudioWaveform,
  CheckCircle2,
  Disc3,
  Download,
  Gauge,
  RefreshCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import type { MasterBusState, MeterSnapshot } from '../types/daw';

export interface MasterRenderSummary {
  integratedLufs: number;
  truePeakDb: number;
  durationSec: number;
  byteLength: number;
  gainAppliedDb: number;
}

interface MasteringStudioProps {
  master: MasterBusState;
  meters: MeterSnapshot;
  trackCount: number;
  onUpdateMaster: (patch: Partial<MasterBusState>) => void;
  onAnalyze: () => Promise<MasterRenderSummary>;
  onOpenExport: () => void;
}

type MasterPresetId = 'streaming' | 'podcast' | 'broadcast' | 'club' | 'archival';

const MASTER_PRESETS: Record<
  MasterPresetId,
  { label: string; detail: string; patch: Partial<MasterBusState> }
> = {
  streaming: {
    label: 'Streaming',
    detail: '−14 LUFS · −1 dBTP',
    patch: {
      sampleRate: 48000,
      bitDepth: 24,
      dither: 'tpdf',
      ditherNoiseShaping: true,
      loudnessTargetLufs: -14,
      exportNormalizeToTarget: true,
      exportTruePeakCeilingDb: -1.0,
      limiterEnabled: true,
      limiterCeilingDb: -1,
    },
  },
  podcast: {
    label: 'Podcast',
    detail: '−16 LUFS · −1 dBTP',
    patch: {
      sampleRate: 48000,
      bitDepth: 24,
      dither: 'tpdf',
      ditherNoiseShaping: true,
      loudnessTargetLufs: -16,
      exportNormalizeToTarget: true,
      exportTruePeakCeilingDb: -1.0,
      limiterEnabled: true,
      limiterCeilingDb: -1,
    },
  },
  broadcast: {
    label: 'Broadcast',
    detail: '−23 LUFS · −1 dBTP',
    patch: {
      sampleRate: 48000,
      bitDepth: 24,
      dither: 'tpdf',
      ditherNoiseShaping: false,
      loudnessTargetLufs: -23,
      exportNormalizeToTarget: true,
      exportTruePeakCeilingDb: -1.0,
      limiterEnabled: true,
      limiterCeilingDb: -1,
    },
  },
  club: {
    label: 'Club / Loud',
    detail: '−8 LUFS · −0.5 dBTP',
    patch: {
      sampleRate: 48000,
      bitDepth: 24,
      dither: 'tpdf',
      ditherNoiseShaping: true,
      loudnessTargetLufs: -8,
      exportNormalizeToTarget: true,
      exportTruePeakCeilingDb: -0.5,
      limiterEnabled: true,
      limiterCeilingDb: -0.5,
    },
  },
  archival: {
    label: 'Archival',
    detail: '96 kHz · 32-bit float',
    patch: {
      sampleRate: 96000,
      bitDepth: 32,
      dither: 'none',
      ditherNoiseShaping: false,
      exportNormalizeToTarget: false,
      exportTruePeakCeilingDb: 0,
      limiterEnabled: false,
    },
  },
};

function formatDb(value: number, suffix = 'dB'): string {
  return value <= -95 ? `−∞ ${suffix}` : `${value > 0 ? '+' : ''}${value.toFixed(1)} ${suffix}`;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function MetricCard({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="studio-panel min-w-0 p-3.5">
      <span className="studio-eyebrow">{label}</span>
      <div className="mt-2 truncate font-mono text-xl font-semibold tabular-nums text-[#E8E5D9]">
        {value}
      </div>
      <p className="mt-1 text-[10px] text-[#96988C]">{detail}</p>
    </div>
  );
}

function SectionTitle({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-[#D09A64]">{icon}</span>
      <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-[#E8E5D9]">
        {children}
      </h3>
    </div>
  );
}

export function MasteringStudio({
  master,
  meters,
  trackCount,
  onUpdateMaster,
  onAnalyze,
  onOpenExport,
}: MasteringStudioProps) {
  const [analysis, setAnalysis] = useState<MasterRenderSummary | null>(null);
  const [analysisSignature, setAnalysisSignature] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const signature = useMemo(
    () => [
      master.volumeDb,
      master.limiterEnabled,
      master.limiterCeilingDb,
      master.loudnessTargetLufs,
      master.dither,
      master.ditherNoiseShaping,
      master.exportNormalizeToTarget,
      master.exportTruePeakCeilingDb,
      master.sampleRate,
      master.bitDepth,
      master.exportTailSec,
    ].join('|'),
    [master]
  );
  const analysisIsCurrent = analysis !== null && analysisSignature === signature;
  const target = master.loudnessTargetLufs ?? -14;
  const truePeakCeiling = master.exportTruePeakCeilingDb ?? -1;
  const estimatedReduction = analysis?.gainAppliedDb ?? 0;

  const applyPreset = (presetId: MasterPresetId) => {
    onUpdateMaster(MASTER_PRESETS[presetId].patch);
    setNotice(`${MASTER_PRESETS[presetId].label} delivery settings selected. Analyze the session to refresh the final report.`);
    setError(null);
  };

  const runAnalysis = async () => {
    if (trackCount === 0) {
      setError('There are no tracks to master in this session.');
      return;
    }
    setAnalyzing(true);
    setError(null);
    setNotice(null);
    try {
      const result = await onAnalyze();
      setAnalysis(result);
      setAnalysisSignature(signature);
      setNotice('Offline master render completed. The report reflects the current session and mastering settings.');
    } catch (cause) {
      setAnalysis(null);
      setAnalysisSignature(null);
      setError(cause instanceof Error ? cause.message : 'Could not render the offline master analysis.');
    } finally {
      setAnalyzing(false);
    }
  };

  const targetTone = master.exportNormalizeToTarget
    ? `Loudness target enabled · ${target} LUFS`
    : 'Raw output · loudness normalization off';

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-5">
      <div className="mx-auto max-w-[1500px] space-y-5">
        <header className="studio-module-heading">
          <div className="min-w-0">
            <span className="studio-eyebrow">FINAL DELIVERY · OFFLINE RENDER</span>
            <h2 className="mt-1 font-display text-lg font-semibold text-[#E8E5D9]">
              Mastering Studio
            </h2>
            <p className="mt-1 max-w-3xl text-xs leading-relaxed text-[#B8B7AA]">
              Set a delivery target, check the rendered session, then export a mastered WAV or separate stems without changing the arrangement.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="studio-metric-chip">{trackCount} TRACKS</span>
            <span className="studio-state-chip"><span className="studio-state-dot" /> OFFLINE BOUNCE</span>
          </div>
        </header>

        <section className="studio-panel space-y-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SectionTitle icon={<Disc3 className="h-4 w-4" />}>Delivery profiles</SectionTitle>
            <span className="text-[10px] text-[#96988C]">Profiles update export settings; they do not alter track FX.</span>
          </div>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-5">
            {(Object.entries(MASTER_PRESETS) as Array<[MasterPresetId, (typeof MASTER_PRESETS)[MasterPresetId]]>).map(([id, preset]) => (
              <button
                key={id}
                type="button"
                onClick={() => applyPreset(id)}
                className="rounded-lg border border-white/[0.08] bg-[#2D312A] p-3 text-left transition-colors hover:border-[#D09A64]/45 hover:bg-[#34392F]"
              >
                <span className="block text-xs font-semibold text-[#E8E5D9]">{preset.label}</span>
                <span className="mt-1 block font-mono text-[10px] text-[#D09A64]">{preset.detail}</span>
              </button>
            ))}
          </div>
        </section>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.1fr_0.9fr]">
          <section className="studio-panel space-y-4 p-4">
            <SectionTitle icon={<SlidersHorizontal className="h-4 w-4" />}>Master chain & delivery</SectionTitle>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-white/[0.07] bg-[#2D312A] p-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-[#E8E5D9]">Master bus limiter</p>
                    <p className="mt-1 text-[10px] text-[#96988C]">Dynamics control during offline summing</p>
                  </div>
                  <button
                    type="button"
                    aria-pressed={master.limiterEnabled}
                    onClick={() => onUpdateMaster({ limiterEnabled: !master.limiterEnabled })}
                    className={`rounded-md border px-3 py-1.5 text-[10px] font-bold transition-colors ${
                      master.limiterEnabled
                        ? 'border-[#D09A64]/40 bg-[#D09A64]/15 text-[#E8BD91]'
                        : 'border-white/[0.1] bg-[#242720] text-[#96988C]'
                    }`}
                  >
                    {master.limiterEnabled ? 'ACTIVE' : 'BYPASSED'}
                  </button>
                </div>
                <div className="mt-3 flex items-center justify-between gap-3 text-[11px]">
                  <label htmlFor="mastering-limiter-ceiling" className="text-[#B8B7AA]">Limiter threshold</label>
                  <select
                    id="mastering-limiter-ceiling"
                    value={master.limiterCeilingDb}
                    onChange={(event) => onUpdateMaster({ limiterCeilingDb: Number(event.target.value) })}
                    className="rounded-md border border-white/[0.1] bg-[#242720] px-2 py-1.5 font-mono text-[#E8E5D9]"
                  >
                    <option value={-3}>−3.0 dB</option>
                    <option value={-2}>−2.0 dB</option>
                    <option value={-1}>−1.0 dB</option>
                    <option value={-0.5}>−0.5 dB</option>
                  </select>
                </div>
              </div>

              <div className="rounded-lg border border-white/[0.07] bg-[#2D312A] p-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-[#E8E5D9]">Loudness normalization</p>
                    <p className="mt-1 text-[10px] text-[#96988C]">Apply the selected output target</p>
                  </div>
                  <button
                    type="button"
                    aria-pressed={Boolean(master.exportNormalizeToTarget)}
                    onClick={() => onUpdateMaster({ exportNormalizeToTarget: !master.exportNormalizeToTarget })}
                    className={`rounded-md border px-3 py-1.5 text-[10px] font-bold transition-colors ${
                      master.exportNormalizeToTarget
                        ? 'border-[#D09A64]/40 bg-[#D09A64]/15 text-[#E8BD91]'
                        : 'border-white/[0.1] bg-[#242720] text-[#96988C]'
                    }`}
                  >
                    {master.exportNormalizeToTarget ? 'ON' : 'OFF'}
                  </button>
                </div>
                <div className="mt-3 flex items-center justify-between gap-3 text-[11px]">
                  <label htmlFor="mastering-loudness" className="text-[#B8B7AA]">Target level</label>
                  <select
                    id="mastering-loudness"
                    value={target}
                    onChange={(event) => onUpdateMaster({ loudnessTargetLufs: Number(event.target.value) as MasterBusState['loudnessTargetLufs'] })}
                    className="rounded-md border border-white/[0.1] bg-[#242720] px-2 py-1.5 font-mono text-[#E8E5D9]"
                  >
                    <option value={-14}>−14 LUFS</option>
                    <option value={-16}>−16 LUFS</option>
                    <option value={-23}>−23 LUFS</option>
                    <option value={-8}>−8 LUFS</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1.5">
                <span className="studio-eyebrow">TRUE-PEAK SAFETY CEILING</span>
                <select
                  value={truePeakCeiling}
                  onChange={(event) => onUpdateMaster({ exportTruePeakCeilingDb: Number(event.target.value) as MasterBusState['exportTruePeakCeilingDb'] })}
                  className="w-full rounded-lg border border-white/[0.1] bg-[#242720] px-3 py-2.5 text-xs text-[#E8E5D9]"
                >
                  <option value={-1}>−1.0 dBTP · streaming-safe starting point</option>
                  <option value={-0.5}>−0.5 dBTP · tighter ceiling</option>
                  <option value={0}>0 dBTP · no attenuation</option>
                </select>
              </label>
              <label className="block space-y-1.5">
                <span className="studio-eyebrow">OUTPUT SAMPLE RATE</span>
                <select
                  value={master.sampleRate}
                  onChange={(event) => onUpdateMaster({ sampleRate: Number(event.target.value) as MasterBusState['sampleRate'] })}
                  className="w-full rounded-lg border border-white/[0.1] bg-[#242720] px-3 py-2.5 text-xs text-[#E8E5D9]"
                >
                  <option value={44100}>44.1 kHz</option>
                  <option value={48000}>48 kHz</option>
                  <option value={96000}>96 kHz</option>
                </select>
              </label>
              <label className="block space-y-1.5">
                <span className="studio-eyebrow">BIT DEPTH</span>
                <select
                  value={master.bitDepth}
                  onChange={(event) => {
                    const bitDepth = Number(event.target.value) as MasterBusState['bitDepth'];
                    onUpdateMaster({ bitDepth, ...(bitDepth === 32 ? { dither: 'none' as const, ditherNoiseShaping: false } : {}) });
                  }}
                  className="w-full rounded-lg border border-white/[0.1] bg-[#242720] px-3 py-2.5 text-xs text-[#E8E5D9]"
                >
                  <option value={16}>16-bit PCM</option>
                  <option value={24}>24-bit PCM</option>
                  <option value={32}>32-bit IEEE Float</option>
                </select>
              </label>
              <label className="block space-y-1.5">
                <span className="studio-eyebrow">DITHER</span>
                <select
                  disabled={master.bitDepth === 32}
                  value={master.dither}
                  onChange={(event) => onUpdateMaster({ dither: event.target.value as MasterBusState['dither'] })}
                  className="w-full rounded-lg border border-white/[0.1] bg-[#242720] px-3 py-2.5 text-xs text-[#E8E5D9] disabled:opacity-40"
                >
                  <option value="tpdf">TPDF</option>
                  <option value="rpdf">RPDF</option>
                  <option value="none">None</option>
                </select>
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] pt-3">
              <div>
                <p className="text-xs font-semibold text-[#E8E5D9]">Noise shaping</p>
                <p className="mt-1 text-[10px] text-[#96988C]">1st-order error feedback during integer PCM encoding</p>
              </div>
              <button
                type="button"
                disabled={master.bitDepth === 32 || master.dither === 'none'}
                aria-pressed={Boolean(master.ditherNoiseShaping)}
                onClick={() => onUpdateMaster({ ditherNoiseShaping: !master.ditherNoiseShaping })}
                className={`rounded-md border px-3 py-1.5 text-[10px] font-bold disabled:opacity-35 ${
                  master.ditherNoiseShaping
                    ? 'border-[#D09A64]/40 bg-[#D09A64]/15 text-[#E8BD91]'
                    : 'border-white/[0.1] bg-[#242720] text-[#96988C]'
                }`}
              >
                {master.ditherNoiseShaping ? 'ENABLED' : 'DISABLED'}
              </button>
            </div>

            <div className="rounded-lg border border-white/[0.07] bg-[#242720] p-3">
              <div className="flex items-center justify-between gap-3 text-[11px]">
                <span className="text-[#B8B7AA]">Master fader</span>
                <span className="font-mono tabular-nums text-[#E8E5D9]">{formatDb(master.volumeDb)}</span>
              </div>
              <input
                type="range"
                aria-label="Master fader"
                min={-24}
                max={6}
                step={0.5}
                value={master.volumeDb}
                onChange={(event) => onUpdateMaster({ volumeDb: Number(event.target.value) })}
                className="studio-slider mt-2 w-full"
              />
              <div className="flex justify-between text-[9px] text-[#777C70]"><span>−24 dB</span><span>0 dB</span><span>+6 dB</span></div>
            </div>
          </section>

          <section className="studio-panel flex flex-col gap-4 p-4">
            <SectionTitle icon={<Gauge className="h-4 w-4" />}>Render & verification</SectionTitle>
            <div className="grid grid-cols-2 gap-2">
              <MetricCard label="Live momentary" value={formatDb(meters.lufsMomentary, 'LUFS')} detail="During playback" />
              <MetricCard label="Live short-term" value={formatDb(meters.lufsShortTerm, 'LUFS')} detail="Recent window" />
              <MetricCard label="Live true peak" value={formatDb(meters.masterTruePeakDb, 'dBTP')} detail="Current playback" />
              <MetricCard label="Phase correlation" value={meters.phaseCorrelation.toFixed(2)} detail="−1 to +1" />
            </div>

            <button
              type="button"
              disabled={analyzing || trackCount === 0}
              onClick={() => void runAnalysis()}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-[#D09A64]/40 bg-[#B8794B] px-4 text-xs font-bold text-[#241E17] transition-colors hover:bg-[#D09A64] disabled:cursor-not-allowed disabled:opacity-40"
            >
              {analyzing ? <RefreshCcw className="h-4 w-4 animate-spin" /> : <Activity className="h-4 w-4" />}
              {analyzing ? 'Rendering full session…' : analysis ? 'Re-analyze master' : 'Analyze full session'}
            </button>

            {analysis && (
              <div className="space-y-3 rounded-lg border border-white/[0.08] bg-[#242720] p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[#E8E5D9]">Offline master report</p>
                  {analysisIsCurrent ? (
                    <span className="inline-flex items-center gap-1 text-[9px] font-bold uppercase tracking-wider text-emerald-300"><CheckCircle2 className="h-3 w-3" /> Current</span>
                  ) : (
                    <span className="text-[9px] font-bold uppercase tracking-wider text-amber-300">Settings changed</span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <MetricCard label="Output loudness" value={formatDb(analysis.integratedLufs, 'LUFS')} detail="Engine estimate" />
                  <MetricCard label="Output true peak" value={formatDb(analysis.truePeakDb, 'dBTP')} detail="After safety pass" />
                  <MetricCard label="Gain applied" value={formatDb(estimatedReduction)} detail="Normalization + ceiling" />
                  <MetricCard label="Duration / Size" value={`${Math.floor(analysis.durationSec / 60)}:${String(Math.round(analysis.durationSec % 60)).padStart(2, '0')}`} detail={formatBytes(analysis.byteLength)} />
                </div>
                {!analysisIsCurrent && (
                  <p className="text-[10px] text-amber-200">Delivery settings changed after this render. Run analysis again before exporting.</p>
                )}
                <p className="text-[10px] leading-relaxed text-[#96988C]">
                  {targetTone}. Loudness uses K-weighted 400 ms / 3 s windows and absolute/relative gating in a BS.1770-style implementation; it has not undergone independent standards certification. True peak uses 4× windowed-sinc interpolation. Final offline export now uses a stereo-linked 5 ms look-ahead true-peak limiter with an 80 ms release and a post-limiter sinc-meter safety check. The live monitor path remains low-latency.
                </p>
              </div>
            )}

            {error && <p role="alert" className="rounded-lg border border-rose-400/30 bg-rose-400/10 p-3 text-xs text-rose-200">{error}</p>}
            {notice && <p role="status" className="rounded-lg border border-emerald-400/20 bg-emerald-400/[0.07] p-3 text-[10px] leading-relaxed text-emerald-200">{notice}</p>}

            <div className="mt-auto space-y-2 border-t border-white/[0.08] pt-3">
              <div className="flex items-center gap-2 text-[10px] text-[#96988C]">
                <ShieldCheck className="h-3.5 w-3.5 text-[#D09A64]" />
                <span>Track processing → summing → master limiter → loudness / peak pass → dither → WAV</span>
              </div>
              <button
                type="button"
                onClick={onOpenExport}
                className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-white/[0.1] bg-[#3A4036] px-4 text-xs font-semibold text-[#E8E5D9] transition-colors hover:bg-[#444B3F]"
              >
                <Download className="h-4 w-4" />
                Open export & stem delivery
              </button>
            </div>
          </section>
        </div>

        <section className="studio-panel flex flex-wrap items-start justify-between gap-3 p-4">
          <div className="flex max-w-3xl items-start gap-3">
            <AudioWaveform className="mt-0.5 h-4 w-4 shrink-0 text-[#D09A64]" />
            <div>
              <p className="text-xs font-semibold text-[#E8E5D9]">Mastering quality note</p>
              <p className="mt-1 text-[10px] leading-relaxed text-[#96988C]">
                The offline chain provides a master-bus dynamics stage, BS.1770-style K-weighted and gated loudness analysis, 4× interpolated true-peak analysis, normalization, post-pass peak safety reduction and export dithering. The meter is not independently certified. The offline export path includes a 5 ms stereo-linked look-ahead true-peak limiter, 80 ms release and a post-limiter sinc-meter safety check; listen on headphones and speakers and verify final delivery against the destination platform's requirements.
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 text-[9px] font-semibold uppercase tracking-wider text-[#D09A64]">
            <Sparkles className="h-3 w-3" /> Session-safe workflow
          </span>
        </section>
      </div>
    </div>
  );
}
