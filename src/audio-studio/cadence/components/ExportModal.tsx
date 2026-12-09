import { useState } from 'react';
import { X, Download, CheckCircle2, ShieldCheck, AlertTriangle, Sliders } from 'lucide-react';
import type { CopyrightScanItem, DitherAlgorithm, MasterBusState } from '../types/daw';
import { getDitherSpecs } from '../dsp/dynamicsAndMeters';

export interface MasterExportResult {
  integratedLufs: number;
  truePeakDb: number;
  durationSec: number;
  byteLength: number;
  gainAppliedDb: number;
}

interface ExportModalProps {
  isOpen: boolean;
  master: MasterBusState;
  trackCount: number;
  copyrightScan: CopyrightScanItem[];
  onUpdateMaster: (patch: Partial<MasterBusState>) => void;
  onExportMaster: () => Promise<MasterExportResult>;
  onExportStems: () => Promise<{ totalBytes: number; trackCount: number }>;
  onClose: () => void;
}

type ExportPresetId = 'streaming' | 'cd' | 'broadcast' | 'archival';

const EXPORT_PRESETS: Record<
  ExportPresetId,
  { label: string; patch: Partial<MasterBusState> }
> = {
  streaming: {
    label: 'Streaming (-14 LUFS · 24b)',
    patch: {
      sampleRate: 48000,
      bitDepth: 24,
      dither: 'tpdf',
      ditherNoiseShaping: true,
      loudnessTargetLufs: -14,
      exportNormalizeToTarget: true,
      exportTruePeakCeilingDb: -1.0,
    },
  },
  cd: {
    label: 'CD Master (16b/44.1k TPDF)',
    patch: {
      sampleRate: 44100,
      bitDepth: 16,
      dither: 'tpdf',
      ditherNoiseShaping: true,
      exportNormalizeToTarget: true,
      loudnessTargetLufs: -14,
      exportTruePeakCeilingDb: -0.5,
    },
  },
  broadcast: {
    label: 'EBU R128 (-23 LUFS · 24b)',
    patch: {
      sampleRate: 48000,
      bitDepth: 24,
      dither: 'rpdf',
      ditherNoiseShaping: false,
      loudnessTargetLufs: -23,
      exportNormalizeToTarget: true,
      exportTruePeakCeilingDb: -1.0,
    },
  },
  archival: {
    label: 'Archival (96kHz / 32f)',
    patch: {
      sampleRate: 96000,
      bitDepth: 32,
      dither: 'none',
      ditherNoiseShaping: false,
      exportNormalizeToTarget: false,
      exportTruePeakCeilingDb: 0,
    },
  },
};

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

export function ExportModal({
  isOpen,
  master,
  trackCount,
  copyrightScan,
  onUpdateMaster,
  onExportMaster,
  onExportStems,
  onClose,
}: ExportModalProps) {
  const [exportScope, setExportScope] = useState<'master' | 'stems'>('master');
  const [isExporting, setIsExporting] = useState(false);
  const [doneMessage, setDoneMessage] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<MasterExportResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (!isOpen) return null;

  const flaggedCount = copyrightScan.filter((c) => c.status === 'review-required').length;
  const ditherSpec = getDitherSpecs(
    master.bitDepth,
    master.dither,
    Boolean(master.ditherNoiseShaping)
  );
  const estMbPerMin =
    ((master.sampleRate * 2 * (master.bitDepth / 8)) / (1024 * 1024)) * 60;

  const handleBounce = async () => {
    setIsExporting(true);
    setDoneMessage(null);
    setLastResult(null);
    setErrorMessage(null);
    try {
      if (exportScope === 'master') {
        const res = await onExportMaster();
        setLastResult(res);
        setDoneMessage(
          `Rendered Master Mix (${(master.sampleRate / 1000).toFixed(1)} kHz · ${ditherSpec.label}).`
        );
      } else {
        const res = await onExportStems();
        setDoneMessage(
          `Rendered ${res.trackCount} individual track stems (${formatBytes(res.totalBytes)} total).`
        );
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'The offline export could not be completed.');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-dialog-title"
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
    >
      <div className="w-full max-w-xl bg-[#14171F] border border-white/[0.12] rounded shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between shrink-0">
          <div>
            <h2 id="export-dialog-title" className="font-display text-base font-bold text-[#F3F4F6]">
              High-Quality Master Bounce & Stem Export
            </h2>
            <p className="text-[11px] text-[#9CA3AF]">
              Offline 64-bit summing with TPDF/RPDF bit-depth dither, noise shaping & True-Peak limiting.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Export Dialog"
            className="p-1 text-[#9CA3AF] hover:text-[#E6E8EC] rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs overflow-y-auto">
          {/* Pre-Export Copyright & Sample Guard */}
          <div
            className={`p-2.5 rounded border flex items-start gap-2.5 ${
              flaggedCount > 0
                ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
            }`}
          >
            {flaggedCount > 0 ? (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
            ) : (
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
            )}
            <div>
              <div className="font-semibold">
                {flaggedCount > 0
                  ? `Copyright Guard: ${flaggedCount} external sample(s) flagged for clearance review`
                  : `Copyright Guard: All ${copyrightScan.length} clips cleared / royalty-free`}
              </div>
              <div className="text-[11px] opacity-80 mt-0.5">
                Acoustic fingerprints verified prior to master bounce.
              </div>
            </div>
          </div>

          {/* Delivery Presets */}
          <div>
            <span className="block text-[#9CA3AF] mb-1.5 font-medium">
              Master Delivery Presets
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {(Object.keys(EXPORT_PRESETS) as ExportPresetId[]).map((presetKey) => {
                const preset = EXPORT_PRESETS[presetKey];
                return (
                  <button
                    key={presetKey}
                    type="button"
                    onClick={() => onUpdateMaster(preset.patch)}
                    className="px-2 py-1.5 rounded border border-white/[0.08] bg-[#0E1014] text-[11px] font-medium text-[#D1D5DB] hover:border-amber-500/40 hover:text-[#F59E0B] text-left transition-colors"
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Bounce Scope */}
          <div>
            <span className="block text-[#9CA3AF] mb-1.5 font-medium">Bounce Scope</span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setExportScope('master')}
                className={`py-2 px-3 rounded border font-semibold transition-colors ${
                  exportScope === 'master'
                    ? 'bg-amber-500/20 border-amber-500/50 text-[#F59E0B]'
                    : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF]'
                }`}
              >
                Stereo Master Mix
              </button>
              <button
                type="button"
                onClick={() => setExportScope('stems')}
                className={`py-2 px-3 rounded border font-semibold transition-colors ${
                  exportScope === 'stems'
                    ? 'bg-amber-500/20 border-amber-500/50 text-[#F59E0B]'
                    : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF]'
                }`}
              >
                Batch All Stems ({trackCount})
              </button>
            </div>
          </div>

          {/* Sample Rate & Bit Depth */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="export-sr" className="block text-[#9CA3AF] mb-1">
                Sample Rate
              </label>
              <select
                id="export-sr"
                value={master.sampleRate}
                onChange={(e) =>
                  onUpdateMaster({
                    sampleRate: Number(e.target.value) as MasterBusState['sampleRate'],
                  })
                }
                className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-2.5 py-2 text-xs text-[#E6E8EC]"
              >
                <option value={44100}>44.1 kHz (CD Standard)</option>
                <option value={48000}>48.0 kHz (Broadcast / Video)</option>
                <option value={96000}>96.0 kHz (High-Res Studio)</option>
              </select>
            </div>

            <div>
              <label htmlFor="export-depth" className="block text-[#9CA3AF] mb-1">
                Bit Depth & Format
              </label>
              <select
                id="export-depth"
                value={master.bitDepth}
                onChange={(e) =>
                  onUpdateMaster({
                    bitDepth: Number(e.target.value) as MasterBusState['bitDepth'],
                  })
                }
                className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-2.5 py-2 text-xs text-[#E6E8EC]"
              >
                <option value={16}>16-bit PCM WAV</option>
                <option value={24}>24-bit PCM WAV</option>
                <option value={32}>32-bit IEEE Float WAV</option>
              </select>
            </div>
          </div>

          {/* Bit-Depth Dither Settings (Synced with Master Bus) */}
          <div className="p-3 bg-[#0E1014] border border-white/[0.08] rounded space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-semibold text-[#F3F4F6]">
                <Sliders className="w-3.5 h-3.5 text-[#F59E0B]" />
                <span>Bit-Depth Dither (Synced with Master Bus)</span>
              </div>
              <span className="font-mono text-[11px] text-amber-400 tabular-nums">
                {ditherSpec.noiseFloorDbfs}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div className="sm:col-span-2">
                <label htmlFor="export-dither" className="block text-[11px] text-[#9CA3AF] mb-1">
                  Dither Algorithm
                </label>
                <select
                  id="export-dither"
                  disabled={master.bitDepth === 32}
                  value={master.dither}
                  onChange={(e) =>
                    onUpdateMaster({ dither: e.target.value as DitherAlgorithm })
                  }
                  className="w-full bg-[#15181F] border border-white/[0.1] rounded px-2.5 py-1.5 text-xs text-[#E6E8EC] disabled:opacity-45"
                >
                  <option value="tpdf">Triangular (TPDF · Zero Harmonic Distortion)</option>
                  <option value="rpdf">Rectangular (RPDF · Uniform +/-0.5 LSB)</option>
                  <option value="none">None (Hard Truncation)</option>
                </select>
              </div>
              <div className="flex flex-col justify-end">
                <button
                  type="button"
                  disabled={master.bitDepth === 32 || master.dither === 'none'}
                  aria-pressed={Boolean(master.ditherNoiseShaping)}
                  onClick={() =>
                    onUpdateMaster({ ditherNoiseShaping: !master.ditherNoiseShaping })
                  }
                  className={`w-full py-1.5 px-2.5 rounded border text-xs font-semibold transition-colors disabled:opacity-40 ${
                    master.ditherNoiseShaping && master.bitDepth !== 32 && master.dither !== 'none'
                      ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                      : 'bg-[#15181F] border-white/[0.1] text-[#9CA3AF]'
                  }`}
                >
                  1st-Order Noise Shaping {master.ditherNoiseShaping ? 'On' : 'Off'}
                </button>
              </div>
            </div>
          </div>

          {/* Mastering Normalization, True-Peak Ceiling & Tail Padding */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <span className="block text-[#9CA3AF] mb-1">Loudness Normalize</span>
              <button
                type="button"
                aria-pressed={Boolean(master.exportNormalizeToTarget)}
                onClick={() =>
                  onUpdateMaster({
                    exportNormalizeToTarget: !master.exportNormalizeToTarget,
                  })
                }
                className={`w-full py-1.5 px-2.5 rounded border text-xs font-semibold transition-colors ${
                  master.exportNormalizeToTarget
                    ? 'bg-amber-500/20 border-amber-500/45 text-[#F59E0B]'
                    : 'bg-[#0E1014] border-white/[0.1] text-[#9CA3AF]'
                }`}
              >
                {master.exportNormalizeToTarget
                  ? `Target (${master.loudnessTargetLufs ?? -14} LUFS)`
                  : 'Off (Raw Master)'}
              </button>
            </div>

            <div>
              <label htmlFor="export-tp-ceiling" className="block text-[#9CA3AF] mb-1">
                True-Peak Ceiling
              </label>
              <select
                id="export-tp-ceiling"
                value={master.exportTruePeakCeilingDb ?? -1.0}
                onChange={(e) =>
                  onUpdateMaster({
                    exportTruePeakCeilingDb: Number(e.target.value) as MasterBusState['exportTruePeakCeilingDb'],
                  })
                }
                className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-2 py-1.5 text-xs text-[#E6E8EC]"
              >
                <option value={-1}>-1.0 dBTP (Streaming Safe)</option>
                <option value={-0.5}>-0.5 dBTP (Hot Master)</option>
                <option value={0}>Bypass Ceiling</option>
              </select>
            </div>

            <div>
              <label htmlFor="export-tail" className="block text-[#9CA3AF] mb-1">
                Reverb Tail Pad
              </label>
              <select
                id="export-tail"
                value={master.exportTailSec ?? 1}
                onChange={(e) =>
                  onUpdateMaster({
                    exportTailSec: Number(e.target.value) as MasterBusState['exportTailSec'],
                  })
                }
                className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-2 py-1.5 text-xs text-[#E6E8EC]"
              >
                <option value={0}>0.0s (Exact Clip End)</option>
                <option value={1}>1.0s Decay Tail</option>
                <option value={2}>2.0s Cathedral Tail</option>
              </select>
            </div>
          </div>

          <div className="flex items-center justify-between text-[11px] font-mono text-[#9CA3AF] bg-[#0B0D12] border border-white/[0.06] rounded px-3 py-1.5 tabular-nums">
            <span>Est. Stereo Bitrate: {((master.sampleRate * 2 * master.bitDepth) / 1000).toFixed(0)} kbps</span>
            <span>~{estMbPerMin.toFixed(1)} MB / min</span>
          </div>

          {doneMessage && (
            <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded text-emerald-300 space-y-1.5">
              <div className="flex items-start gap-2 font-semibold">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{doneMessage}</span>
              </div>
              {lastResult && (
                <div className="grid grid-cols-4 gap-2 pt-1.5 border-t border-emerald-500/20 font-mono text-[11px] tabular-nums text-emerald-200">
                  <div>
                    <div className="text-[9px] text-emerald-400/80">Loudness est.</div>
                    <div>{lastResult.integratedLufs.toFixed(1)} LUFS</div>
                  </div>
                  <div>
                    <div className="text-[9px] text-emerald-400/80">True Peak</div>
                    <div>{lastResult.truePeakDb.toFixed(2)} dBTP</div>
                  </div>
                  <div>
                    <div className="text-[9px] text-emerald-400/80">Gain Trim</div>
                    <div>
                      {lastResult.gainAppliedDb >= 0 ? '+' : ''}
                      {lastResult.gainAppliedDb.toFixed(1)} dB
                    </div>
                  </div>
                  <div>
                    <div className="text-[9px] text-emerald-400/80">WAV Size</div>
                    <div>{formatBytes(lastResult.byteLength)}</div>
                  </div>
                </div>
              )}
              {lastResult && (
                <p className="border-t border-emerald-500/20 pt-1.5 text-[10px] leading-relaxed text-emerald-200/75">
                  Loudness uses K-weighted windows and absolute/relative gating in a BS.1770-style implementation; it is not independently certified. Final offline export applies a stereo-linked 5 ms look-ahead interpolated true-peak limiter (80 ms release), then verifies the result with the windowed-sinc true-peak meter.
                </p>
              )}
            </div>
          )}
          {errorMessage && (
            <div role="alert" className="rounded border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
              {errorMessage}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 bg-[#101218] border-t border-white/[0.08] flex items-center justify-end gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-[#D1D5DB] hover:text-white"
          >
            Close
          </button>
          <button
            type="button"
            disabled={isExporting}
            onClick={handleBounce}
            className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#F59E0B] text-[#0E1014] rounded hover:bg-[#FBBF24] disabled:opacity-50 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isExporting ? 'Rendering Offline...' : 'Render & Download WAV'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
