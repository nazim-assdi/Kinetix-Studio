import { useEffect, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import type { Track } from '../types/daw';
import {
  detectPitchAutocorrelation,
  type PitchDetectionResult,
} from '../dsp/audioUtilities';
import { audioEngine } from '../engine/audioEngine';

interface ChromaticTunerPanelProps {
  track: Track;
  sources: Record<string, AudioBuffer>;
}

const REFERENCE_TONES = [
  { label: 'E2 (82.4 Hz)', freq: 82.41 },
  { label: 'A2 (110 Hz)', freq: 110.0 },
  { label: 'C4 (261.6 Hz)', freq: 261.63 },
  { label: 'A4 (440 Hz)', freq: 440.0 },
];

export function ChromaticTunerPanel({ track, sources }: ChromaticTunerPanelProps) {
  const [sourceMode, setSourceMode] = useState<'master' | 'clip'>('clip');
  const [referenceA4, setReferenceA4] = useState<number>(440);
  const [scanOffsetSec, setScanOffsetSec] = useState<number>(0);
  const [pitch, setPitch] = useState<PitchDetectionResult | null>(null);
  const [activeRefFreq, setActiveRefFreq] = useState<number | null>(null);

  const firstClip = track.clips[0];
  const clipBuffer = firstClip ? sources[firstClip.sourceId] : undefined;

  // Analyze selected clip slice or live master stereo output
  useEffect(() => {
    if (sourceMode === 'clip') {
      if (!clipBuffer) {
        setPitch(null);
        return;
      }
      const sr = clipBuffer.sampleRate;
      const startSample = Math.min(
        Math.max(0, Math.floor(scanOffsetSec * sr)),
        Math.max(0, clipBuffer.length - 4096)
      );
      const len = Math.min(4096, clipBuffer.length - startSample);
      const slice = clipBuffer.getChannelData(0).subarray(startSample, startSample + len);
      setPitch(detectPitchAutocorrelation(slice, sr, referenceA4));
      return;
    }

    const left = new Float32Array(2048);
    const right = new Float32Array(2048);
    const id = window.setInterval(() => {
      const ok = audioEngine.getMasterTimeDomainStereo(left, right);
      if (!ok) {
        setPitch(null);
        return;
      }
      const mono = new Float32Array(left.length);
      for (let i = 0; i < left.length; i++) {
        mono[i] = 0.5 * (left[i] + right[i]);
      }
      setPitch(detectPitchAutocorrelation(mono, 48000, referenceA4));
    }, 120);

    return () => window.clearInterval(id);
  }, [sourceMode, clipBuffer, scanOffsetSec, referenceA4]);

  useEffect(() => {
    return () => {
      void audioEngine.setReferenceTone(null);
    };
  }, []);

  const handleToggleTone = async (freq: number) => {
    if (activeRefFreq === freq) {
      await audioEngine.setReferenceTone(null);
      setActiveRefFreq(null);
    } else {
      await audioEngine.setReferenceTone(freq);
      setActiveRefFreq(freq);
    }
  };

  const cents = pitch?.cents ?? 0;
  const inTune = pitch !== null && Math.abs(cents) <= 5;
  const needlePct = 50 + Math.max(-50, Math.min(50, cents));

  return (
    <div className="max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-2 gap-5">
      <div className="p-5 bg-[#13161D] border border-white/[0.08] rounded space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-[#F3F4F6]">
              Chromatic Pitch Tuner & Analyzer
            </h2>
            <p className="text-xs text-[#9CA3AF]">
              NSDF autocorrelation fundamental tracker with ±1 cent resolution.
            </p>
          </div>

          <div className="flex items-center gap-1 bg-[#0E1014] border border-white/[0.08] rounded p-1">
            <button
              type="button"
              onClick={() => setSourceMode('clip')}
              className={`px-2.5 py-1 text-xs rounded-sm font-medium transition-colors ${
                sourceMode === 'clip'
                  ? 'bg-[#222834] text-[#F59E0B]'
                  : 'text-[#9CA3AF] hover:text-[#E6E8EC]'
              }`}
            >
              Track Clip
            </button>
            <button
              type="button"
              onClick={() => setSourceMode('master')}
              className={`px-2.5 py-1 text-xs rounded-sm font-medium transition-colors ${
                sourceMode === 'master'
                  ? 'bg-[#222834] text-[#F59E0B]'
                  : 'text-[#9CA3AF] hover:text-[#E6E8EC]'
              }`}
            >
              Live Playback
            </button>
          </div>
        </div>

        {/* Tuner Readout */}
        <div
          className="p-6 bg-[#090B0E] border border-white/[0.08] rounded flex flex-col items-center gap-3"
          data-testid="chromatic-tuner-readout"
        >
          <div className="flex items-baseline gap-2">
            <span
              className={`font-display text-4xl font-bold tabular-nums ${
                pitch ? (inTune ? 'text-emerald-400' : 'text-[#F59E0B]') : 'text-[#4B5563]'
              }`}
            >
              {pitch ? `${pitch.noteName}${pitch.octave}` : '--'}
            </span>
            <span className="font-mono text-sm text-[#9CA3AF] tabular-nums">
              {pitch ? `${pitch.freqHz.toFixed(1)} Hz` : 'No Pitch Signal'}
            </span>
          </div>

          {/* Cents Gauge */}
          <div className="w-full space-y-1.5">
            <div className="h-3 bg-[#14171F] border border-white/[0.08] rounded relative overflow-hidden">
              <div className="absolute left-1/2 top-0 bottom-0 w-0.5 bg-emerald-500/40" />
              {pitch && (
                <div
                  className={`absolute top-0.5 bottom-0.5 w-2.5 rounded-xs transition-all duration-75 ${
                    inTune ? 'bg-emerald-400' : 'bg-[#F59E0B]'
                  }`}
                  style={{ left: `calc(${needlePct}% - 5px)` }}
                />
              )}
            </div>
            <div className="flex justify-between text-[11px] font-mono text-[#9CA3AF] tabular-nums">
              <span>-50c Flat</span>
              <span className={inTune ? 'text-emerald-400 font-semibold' : 'text-[#D1D5DB]'}>
                {pitch ? `${cents >= 0 ? `+${cents}` : cents} cents` : '0 cents'}
              </span>
              <span>+50c Sharp</span>
            </div>
          </div>

          <div className="text-[11px] font-mono text-[#6B7280] tabular-nums">
            Confidence: {pitch ? `${Math.round(pitch.confidence * 100)}%` : '0%'} · Ref A4 = {referenceA4} Hz
          </div>
        </div>

        {sourceMode === 'clip' && clipBuffer && (
          <div className="space-y-1.5 text-xs font-mono tabular-nums">
            <div className="flex justify-between text-[#9CA3AF]">
              <span className="font-sans">Inspect Clip Position ({firstClip.name})</span>
              <span>{scanOffsetSec.toFixed(2)}s / {clipBuffer.duration.toFixed(2)}s</span>
            </div>
            <input
              type="range"
              aria-label="Inspect Clip Tuner Position"
              min={0}
              max={Math.max(0.1, Number((clipBuffer.duration - 0.1).toFixed(2)))}
              step={0.05}
              value={scanOffsetSec}
              onChange={(e) => setScanOffsetSec(Number(e.target.value))}
              className="studio-slider w-full"
            />
          </div>
        )}
      </div>

      {/* Reference Calibration & Tone Generator */}
      <div className="p-5 bg-[#13161D] border border-white/[0.08] rounded space-y-4">
        <div>
          <h3 className="font-display text-sm font-semibold text-[#F3F4F6]">
            Concert Pitch Calibration & Reference Tone Generator
          </h3>
          <p className="text-xs text-[#9CA3AF] mt-1">
            Adjust A4 tuning standard or audition pure sine calibration tones for acoustic instruments and vocalists.
          </p>
        </div>

        <div className="space-y-2 text-xs">
          <span className="block text-[#9CA3AF]">A4 Reference Standard</span>
          <div className="grid grid-cols-3 gap-2">
            {[432, 440, 442].map((hz) => (
              <button
                key={hz}
                type="button"
                onClick={() => setReferenceA4(hz)}
                className={`py-2 px-3 font-mono rounded border transition-colors ${
                  referenceA4 === hz
                    ? 'bg-[#222834] border-[#F59E0B]/50 text-[#F59E0B] font-semibold'
                    : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF] hover:text-[#E6E8EC]'
                }`}
              >
                {hz} Hz
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2 text-xs pt-2 border-t border-white/[0.08]">
          <span className="block text-[#9CA3AF]">Pure Sine Reference Pitch Generator</span>
          <div className="grid grid-cols-2 gap-2">
            {REFERENCE_TONES.map((tone) => {
              const isActive = activeRefFreq === tone.freq;
              return (
                <button
                  key={tone.label}
                  type="button"
                  onClick={() => void handleToggleTone(tone.freq)}
                  className={`flex items-center justify-between px-3 py-2 rounded border font-mono text-xs transition-colors ${
                    isActive
                      ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300 font-semibold'
                      : 'bg-[#0E1014] border-white/[0.08] text-[#D1D5DB] hover:border-amber-500/40'
                  }`}
                >
                  <span>{tone.label}</span>
                  <Volume2 className="w-3.5 h-3.5" />
                </button>
              );
            })}
          </div>
          {activeRefFreq !== null && (
            <button
              type="button"
              onClick={() => {
                void audioEngine.setReferenceTone(null);
                setActiveRefFreq(null);
              }}
              className="w-full flex items-center justify-center gap-1.5 py-2 text-xs font-semibold bg-red-500/15 border border-red-500/40 text-red-300 rounded"
            >
              <VolumeX className="w-3.5 h-3.5" />
              <span>Mute Reference Tone</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
