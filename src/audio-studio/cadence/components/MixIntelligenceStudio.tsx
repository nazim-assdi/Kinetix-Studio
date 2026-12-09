import { useEffect, useMemo, useState } from 'react';
import { Activity, AudioLines, CheckCircle2, Gauge, ScanSearch, Sparkles, WandSparkles } from 'lucide-react';
import type { Track } from '../types/daw';
import {
  analyzeAudioDna,
  buildMixBlueprint,
  type AudioDnaReport,
  type MixBlueprintSuggestion,
} from '../dsp/mixIntelligence';

interface MixIntelligenceStudioProps {
  track: Track;
  clipName: string | null;
  buffer?: AudioBuffer;
  onApply: (suggestions: MixBlueprintSuggestion[]) => void;
}

function formatDb(value: number): string {
  return value <= -95 ? '−∞ dBFS' : `${value > 0 ? '+' : ''}${value.toFixed(1)} dBFS`;
}

function Metric({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="studio-panel p-3.5">
      <span className="studio-eyebrow">{label}</span>
      <div className="mt-2 font-mono text-lg font-semibold tabular-nums text-[#E8E5D9]">{value}</div>
      <p className="mt-1 text-[10px] text-[#96988C]">{hint}</p>
    </div>
  );
}

function BandBar({ label, value }: { label: string; value: number }) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-[#B8B7AA]">{label}</span>
        <span className="font-mono tabular-nums text-[#E8E5D9]">{value.toFixed(1)}%</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-[#242820]">
        <div
          className="h-full rounded-full bg-[#C58C5A] transition-[width]"
          style={{ width: `${Math.max(0, Math.min(100, value))}%` }}
        />
      </div>
    </div>
  );
}

function ProfileResults({
  report,
  suggestions,
  onApply,
  applied,
}: {
  report: AudioDnaReport;
  suggestions: MixBlueprintSuggestion[];
  onApply: () => void;
  applied: boolean;
}) {
  const actionableCount = suggestions.filter((suggestion) => suggestion.change !== null).length;
  const duration = report.durationSec >= 60
    ? `${Math.floor(report.durationSec / 60)}m ${Math.round(report.durationSec % 60)}s`
    : `${report.durationSec.toFixed(1)}s`;

  return (
    <div className="space-y-5">
      <section className="space-y-3">
        <div className="studio-section-heading">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[#D09A64]" />
            <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-[#E8E5D9]">
              Signal profile
            </h3>
          </div>
          <span className="text-[10px] text-[#96988C]">
            {duration} · {report.sampleRate.toLocaleString()} Hz · {report.channels} ch
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Metric label="Sample peak" value={formatDb(report.peakDbfs)} hint="Sample peak · not oversampled true peak" />
          <Metric label="Average RMS" value={formatDb(report.rmsDbfs)} hint="Signal energy · not LUFS" />
          <Metric label="Crest factor" value={`${report.crestFactorDb.toFixed(1)} dB`} hint="Peak versus average level" />
          <Metric label="Dynamic range" value={`${report.dynamicRangeDb.toFixed(1)} dB`} hint="Short-window RMS spread" />
          <Metric label="Clipped samples" value={`${report.clippingPercent.toFixed(3)}%`} hint="Samples at or above −0.01 dBFS" />
          <Metric label="Phase correlation" value={report.phaseCorrelation.toFixed(2)} hint="−1 opposite · +1 aligned" />
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[0.85fr_1.15fr]">
        <section className="studio-panel space-y-4 p-4">
          <div className="flex items-center gap-2">
            <AudioLines className="h-4 w-4 text-[#D09A64]" />
            <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-[#E8E5D9]">
              Frequency balance
            </h3>
          </div>
          <BandBar label="Low · 20–160 Hz" value={report.lowSharePercent} />
          <BandBar label="Mid · 160 Hz–4.2 kHz" value={report.midSharePercent} />
          <BandBar label="High · Above 4.2 kHz" value={report.highSharePercent} />
          <div className="border-t border-white/[0.08] pt-3">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[#B8B7AA]">Stereo width</span>
              <span className="font-mono tabular-nums text-[#E8E5D9]">{report.stereoWidthPercent.toFixed(1)}%</span>
            </div>
            <p className="mt-1 text-[10px] text-[#96988C]">
              Side-to-mid energy ratio. Use mono check before widening a mix.
            </p>
          </div>
        </section>

        <section className="studio-panel space-y-4 p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <WandSparkles className="h-4 w-4 text-[#D09A64]" />
              <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-[#E8E5D9]">
                Adaptive mix blueprint
              </h3>
            </div>
            <span className="studio-metric-chip">{actionableCount} SUGGESTED CHANGES</span>
          </div>

          <div className="space-y-2">
            {suggestions.map((suggestion, index) => (
              <div key={suggestion.id} className="flex items-start gap-3 rounded-lg border border-white/[0.07] bg-[#2D312A] p-3">
                <span className="studio-section-index shrink-0">{String(index + 1).padStart(2, '0')}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-[#E8E5D9]">{suggestion.title}</p>
                  <p className="mt-1 text-[10px] leading-relaxed text-[#B8B7AA]">{suggestion.reason}</p>
                  {suggestion.change === null && (
                    <span className="mt-2 inline-flex items-center gap-1 text-[9px] font-semibold uppercase tracking-wider text-emerald-300">
                      <CheckCircle2 className="h-3 w-3" /> No change required
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>

          <button
            type="button"
            disabled={actionableCount === 0 || applied}
            onClick={onApply}
            className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-lg border border-[#D09A64]/40 bg-[#B8794B] px-4 text-xs font-bold text-[#241E17] transition-colors hover:bg-[#D09A64] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {applied ? 'Blueprint applied · Re-analyze to refresh' : 'Apply mix blueprint'}
          </button>
        </section>
      </div>
      <p className="text-[10px] leading-relaxed text-[#96988C]">
        These are offline, role-aware starting suggestions—not an automatic mastering verdict. Always audition the result, preserve musical intent and compare at matched loudness.
      </p>
    </div>
  );
}

export function MixIntelligenceStudio({
  track,
  clipName,
  buffer,
  onApply,
}: MixIntelligenceStudioProps) {
  const [report, setReport] = useState<AudioDnaReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [applied, setApplied] = useState(false);

  useEffect(() => {
    setReport(null);
    setError(null);
    setApplied(false);
  }, [buffer, track.id]);

  const suggestions = useMemo(
    () => report ? buildMixBlueprint(report, track.role) : [],
    [report, track.role]
  );

  const handleAnalyze = () => {
    if (!buffer) {
      setError('এই track-এ audio clip নেই। আগে একটি clip import করুন।');
      return;
    }
    setAnalyzing(true);
    setError(null);
    setApplied(false);
    try {
      const nextReport = analyzeAudioDna(buffer);
      setReport(nextReport);
    } catch (cause) {
      setReport(null);
      setError(cause instanceof Error ? cause.message : 'Audio profile তৈরি করা যায়নি।');
    } finally {
      setAnalyzing(false);
    }
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-5">
      <div className="mx-auto max-w-[1500px] space-y-5">
        <header className="studio-module-heading">
          <div className="min-w-0">
            <span className="studio-eyebrow">LOCAL · OFFLINE · TRACK-AWARE</span>
            <h2 className="mt-1 font-display text-lg font-semibold text-[#E8E5D9]">
              Mix Intelligence
            </h2>
            <p className="mt-1 max-w-3xl text-xs leading-relaxed text-[#B8B7AA]">
              Build an Audio DNA profile, inspect spectral and stereo balance, then create a mix blueprint tailored to the selected track.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="studio-metric-chip">{track.role.toUpperCase()} CHANNEL</span>
            <span className="studio-state-chip"><span className="studio-state-dot" /> ON DEVICE</span>
          </div>
        </header>

        <section className="studio-panel flex flex-wrap items-center justify-between gap-4 p-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#D09A64]/30 bg-[#D09A64]/10">
              <ScanSearch className="h-5 w-5 text-[#D09A64]" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#E8E5D9]">{clipName ?? 'No audio clip selected'}</p>
              <p className="mt-1 text-[10px] text-[#96988C]">
                {buffer ? `${buffer.duration.toFixed(1)} sec · ${buffer.numberOfChannels} channel(s)` : 'Import or select an audio clip to begin'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={!buffer || analyzing}
            onClick={handleAnalyze}
            className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-[#D09A64]/40 bg-[#B8794B] px-4 text-xs font-bold text-[#241E17] transition-colors hover:bg-[#D09A64] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Gauge className="h-4 w-4" />
            {analyzing ? 'Analyzing…' : report ? 'Re-analyze clip' : 'Analyze audio DNA'}
          </button>
        </section>

        {error && <p role="alert" className="rounded-lg border border-rose-400/30 bg-rose-400/10 p-3 text-xs text-rose-200">{error}</p>}

        {report ? (
          <ProfileResults
            report={report}
            suggestions={suggestions}
            applied={applied}
            onApply={() => {
              onApply(suggestions);
              setApplied(true);
            }}
          />
        ) : (
          <section className="studio-panel flex min-h-[240px] flex-col items-center justify-center gap-3 p-8 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#D09A64]/30 bg-[#D09A64]/10">
              <AudioLines className="h-7 w-7 text-[#D09A64]" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-[#E8E5D9]">Your track has a sound signature</h3>
              <p className="mx-auto mt-1 max-w-lg text-xs leading-relaxed text-[#96988C]">
                Analyze a clip to reveal its level, dynamics, frequency balance and stereo behaviour. Then apply a reversible starter chain through the normal Undo history.
              </p>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
