import { useState } from 'react';
import { Layers, Cpu, CheckCircle2 } from 'lucide-react';
import type { Track } from '../types/daw';

interface StemSeparationPanelProps {
  tracks: Track[];
  onRunMidSideSeparation: (params: {
    target: 'mix' | string;
    vocalLowCutHz: number;
    vocalHighCutHz: number;
    centerFocus: number;
    sideBoostDb: number;
  }) => Promise<number>;
}

export function StemSeparationPanel({
  tracks,
  onRunMidSideSeparation,
}: StemSeparationPanelProps) {
  const [mode, setMode] = useState<'dsp' | 'onnx'>('dsp');
  const [target, setTarget] = useState<'mix' | string>('mix');
  const [vocalLowCutHz, setVocalLowCutHz] = useState(180);
  const [vocalHighCutHz, setVocalHighCutHz] = useState(7500);
  const [centerFocus, setCenterFocus] = useState(0.92);
  const [sideBoostDb, setSideBoostDb] = useState(1.5);
  const [onnxModel, setOnnxModel] = useState<'htdemucs_4stem' | 'spleeter_5stem'>('htdemucs_4stem');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);

  const handleRun = async () => {
    setIsProcessing(true);
    setStatusMessage(null);
    try {
      const createdCount = await onRunMidSideSeparation({
        target,
        vocalLowCutHz,
        vocalHighCutHz,
        centerFocus,
        sideBoostDb,
      });
      setStatusMessage(
        `Separated ${createdCount} stems (Vocals, Instrumental, Bass, Drums) and added them to your Arrange timeline.`
      );
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <section className="flex-1 min-h-0 overflow-y-auto bg-[#0E1014] p-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
          <div>
            <h1 className="font-display text-xl font-bold text-[#F3F4F6]">
              Hybrid Stem Separation Engine
            </h1>
            <p className="text-sm text-[#9CA3AF] mt-1">
              Isolate Vocals, Drums, Bass, and Instrumental stems using real-time Mid-Side DSP or local ONNX neural models.
            </p>
          </div>

          <div className="flex items-center gap-1 bg-[#14171F] border border-white/[0.08] rounded p-1">
            <button
              type="button"
              onClick={() => setMode('dsp')}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-sm transition-colors ${
                mode === 'dsp'
                  ? 'bg-[#222834] text-[#F59E0B]'
                  : 'text-[#9CA3AF] hover:text-[#E6E8EC]'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Offline DSP Mode</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('onnx')}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-sm transition-colors ${
                mode === 'onnx'
                  ? 'bg-[#222834] text-[#F59E0B]'
                  : 'text-[#9CA3AF] hover:text-[#E6E8EC]'
              }`}
            >
              <Cpu className="w-3.5 h-3.5" />
              <span>AI ONNX Mode</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Configuration Card */}
          <div className="p-6 bg-[#13161D] border border-white/[0.08] rounded space-y-5">
            <h2 className="font-display text-base font-semibold text-[#F3F4F6]">
              {mode === 'dsp'
                ? 'Mid-Side Phase Cancellation & Spectral Crossover'
                : 'Local Demucs / Spleeter ONNX Pipeline'}
            </h2>

            <div>
              <label htmlFor="stem-source" className="block text-xs text-[#9CA3AF] mb-1.5">
                Source Audio Bus
              </label>
              <select
                id="stem-source"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-3 py-2 text-xs text-[#E6E8EC]"
              >
                <option value="mix">Full Stereo Master Mixdown</option>
                {tracks.map((t) => (
                  <option key={t.id} value={t.id}>
                    Track: {t.name}
                  </option>
                ))}
              </select>
            </div>

            {mode === 'dsp' ? (
              <div className="space-y-4 text-xs font-mono tabular-nums">
                <div>
                  <div className="flex justify-between text-[#9CA3AF]">
                    <span>Vocal High-Pass Cutoff</span>
                    <span>{vocalLowCutHz} Hz</span>
                  </div>
                  <input
                    type="range"
                    min={80}
                    max={400}
                    step={10}
                    value={vocalLowCutHz}
                    onChange={(e) => setVocalLowCutHz(Number(e.target.value))}
                    className="studio-slider w-full"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[#9CA3AF]">
                    <span>Vocal Low-Pass Cutoff</span>
                    <span>{vocalHighCutHz} Hz</span>
                  </div>
                  <input
                    type="range"
                    min={3500}
                    max={14000}
                    step={100}
                    value={vocalHighCutHz}
                    onChange={(e) => setVocalHighCutHz(Number(e.target.value))}
                    className="studio-slider w-full"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[#9CA3AF]">
                    <span>Center Focus (Phase Cancellation Depth)</span>
                    <span>{Math.round(centerFocus * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.3}
                    max={1.0}
                    step={0.02}
                    value={centerFocus}
                    onChange={(e) => setCenterFocus(Number(e.target.value))}
                    className="studio-slider w-full"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[#9CA3AF]">
                    <span>Instrumental Side Boost</span>
                    <span>{sideBoostDb > 0 ? `+${sideBoostDb}` : sideBoostDb} dB</span>
                  </div>
                  <input
                    type="range"
                    min={-6}
                    max={6}
                    step={0.5}
                    value={sideBoostDb}
                    onChange={(e) => setSideBoostDb(Number(e.target.value))}
                    className="studio-slider w-full"
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-4 text-xs">
                <div>
                  <label htmlFor="onnx-model" className="block text-[#9CA3AF] mb-1.5">
                    Quantized Neural Model Architecture
                  </label>
                  <select
                    id="onnx-model"
                    value={onnxModel}
                    onChange={(e) => setOnnxModel(e.target.value as 'htdemucs_4stem' | 'spleeter_5stem')}
                    className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-3 py-2 text-xs text-[#E6E8EC]"
                  >
                    <option value="htdemucs_4stem">HTDemucs v4 (Vocals / Drums / Bass / Other)</option>
                    <option value="spleeter_5stem">Spleeter 5-Stem (Vocals / Drums / Bass / Piano / Other)</option>
                  </select>
                </div>
                <p className="text-[#9CA3AF] leading-relaxed">
                  In the native C++ desktop/mobile build, ONNX Runtime executes quantized INT8 STFT/ISTFT inference on a background thread. In browser mode, triggering separation executes the deterministic Mid-Side + Linkwitz-Riley spectral engine directly on your PCM buffers.
                </p>
              </div>
            )}

            <button
              type="button"
              disabled={isProcessing}
              onClick={handleRun}
              className="w-full py-2.5 px-4 text-xs font-semibold bg-[#F59E0B] text-[#0E1014] rounded hover:bg-[#FBBF24] disabled:opacity-50 transition-colors"
            >
              {isProcessing ? 'Processing PCM Buffers...' : 'Separate & Add Stems to Timeline'}
            </button>

            {statusMessage && (
              <div className="flex items-start gap-2 p-3 bg-emerald-500/10 border border-emerald-500/30 rounded text-xs text-emerald-300">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{statusMessage}</span>
              </div>
            )}
          </div>

          {/* Signal Flow Breakdown */}
          <div className="p-6 bg-[#13161D] border border-white/[0.08] rounded space-y-4">
            <h2 className="font-display text-base font-semibold text-[#F3F4F6]">
              DSP Separation Signal Chain
            </h2>
            <div className="divide-y divide-white/[0.07] text-xs text-[#D1D5DB]">
              <div className="py-3 first:pt-0">
                <div className="font-semibold text-[#F3F4F6]">1. Mid-Side Matrix Encoding</div>
                <p className="text-[#9CA3AF] mt-1 font-mono text-[11px]">
                  M[n] = 0.5 · (L[n] + R[n]) &nbsp;|&nbsp; S[n] = 0.5 · (L[n] - R[n])
                </p>
              </div>
              <div className="py-3">
                <div className="font-semibold text-[#F3F4F6]">2. Vocal Bandpass Extraction</div>
                <p className="text-[#9CA3AF] mt-1">
                  Cascaded 24dB/oct biquad filters isolate center-panned vocal formants ({vocalLowCutHz}Hz – {vocalHighCutHz}Hz) while attenuating wide stereo ambience.
                </p>
              </div>
              <div className="py-3 last:pb-0">
                <div className="font-semibold text-[#F3F4F6]">3. Phase-Cancelled Instrumental & Bass/Drum Split</div>
                <p className="text-[#9CA3AF] mt-1">
                  Subtracts the isolated vocal band from Mid and recombines with boosted Side energy, followed by a 165Hz sub crossover for Bass and Drums isolation.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
