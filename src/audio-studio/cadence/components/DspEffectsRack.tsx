import { useEffect, useRef, useState } from 'react';
import type { EqBand, ModularNodeGraph, Spatial3DState, Track, TrackFxState } from '../types/daw';
import { evaluateEqCurve } from '../dsp/biquad';
import { computeBinauralCues, computeSurroundSpeakerGains } from '../dsp/spatialHrtf';
import {
  computeCrossCorrelationAlignment,
  processPsolaTimeAndPitch,
  processTransientShaper,
  type AnalogCircuitModel,
  type OversampleFactor,
  type PhaseAlignmentResult,
} from '../dsp/analogWdfAndVocoder';
import { audioEngine } from '../engine/audioEngine';
import { denoiseAudioBuffer } from '../dsp/spectralNoiseReduction';
import { renderAdvancedFxBuffer } from '../dsp/advancedFxRender';
import { NodePatchbayView } from './NodePatchbayView';
import { ChromaticTunerPanel } from './ChromaticTunerPanel';
import { AdvancedEffectsPanel } from './AdvancedEffectsPanel';
import { VoiceToneStudio } from './VoiceToneStudio';
import { MixIntelligenceStudio } from './MixIntelligenceStudio';
import type { MixBlueprintSuggestion } from '../dsp/mixIntelligence';

interface DspEffectsRackProps {
  tracks: Track[];
  sources: Record<string, AudioBuffer>;
  selectedTrackId: string;
  selectedClipId: string | null;
  bpm: number;
  playheadSec: number;
  isPlaying: boolean;
  gainReductionDb: Record<string, number>;
  nodeGraph: ModularNodeGraph;
  onSelectTrack: (trackId: string) => void;
  onUpdateTrack: (trackId: string, patch: Partial<Track>) => void;
  onUpdateTrackFx: (trackId: string, updater: (fx: TrackFxState) => TrackFxState) => void;
  onUpdateNodeGraph: (next: ModularNodeGraph) => void;
  onReplaceClipBuffer: (trackId: string, clipId: string, buffer: AudioBuffer, suffix: string) => void;
}

type FxTab =
  | 'mixIntelligence'
  | 'eq'
  | 'dynamics'
  | 'vocal'
  | 'voiceTone'
  | 'spatial'
  | 'spatial3d'
  | 'analog'
  | 'phaseTransient'
  | 'patchbay'
  | 'tuner'
  | 'advanced';

const FX_TABS: { id: FxTab; label: string }[] = [
  { id: 'mixIntelligence', label: 'Mix Intelligence' },
  { id: 'eq', label: '8-Band EQ' },
  { id: 'dynamics', label: 'Dynamics' },
  { id: 'vocal', label: 'Vocal Suite' },
  { id: 'voiceTone', label: 'Voice Tone · 20' },
  { id: 'spatial', label: 'Reverb & Delay' },
  { id: 'spatial3d', label: '3D Spatial HRTF' },
  { id: 'analog', label: 'WDF Analog & M/S' },
  { id: 'phaseTransient', label: 'Phase & Transients' },
  { id: 'patchbay', label: 'Patchbay & VST3' },
  { id: 'tuner', label: 'Chromatic Tuner' },
  { id: 'advanced', label: 'Advanced FX · 48' },
];

function freqToX(freq: number, width: number): number {
  const minLog = Math.log10(20);
  const maxLog = Math.log10(20000);
  return ((Math.log10(Math.max(20, Math.min(20000, freq))) - minLog) / (maxLog - minLog)) * width;
}

function xToFreq(x: number, width: number): number {
  const minLog = Math.log10(20);
  const maxLog = Math.log10(20000);
  const norm = Math.max(0, Math.min(1, x / width));
  return Math.round(Math.pow(10, minLog + norm * (maxLog - minLog)));
}

function gainToY(db: number, height: number): number {
  const clamped = Math.max(-18, Math.min(18, db));
  return ((18 - clamped) / 36) * height;
}

function yToGain(y: number, height: number): number {
  const norm = Math.max(0, Math.min(1, y / height));
  return Number((18 - norm * 36).toFixed(1));
}

export function DspEffectsRack({
  tracks,
  sources,
  selectedTrackId,
  selectedClipId,
  bpm,
  playheadSec,
  isPlaying,
  gainReductionDb,
  nodeGraph,
  onSelectTrack,
  onUpdateTrack,
  onUpdateTrackFx,
  onUpdateNodeGraph,
  onReplaceClipBuffer,
}: DspEffectsRackProps) {
  const [activeTab, setActiveTab] = useState<FxTab>('eq');
  const [selectedBandId, setSelectedBandId] = useState<string>('b5');
  const [draggingBandId, setDraggingBandId] = useState<string | null>(null);
  const [refTrackId, setRefTrackId] = useState<string>(tracks[0]?.id ?? '');
  const [phaseReport, setPhaseReport] = useState<PhaseAlignmentResult | null>(null);
  const [psolaStretch, setPsolaStretch] = useState<number>(1.0);
  const [psolaPitch, setPsolaPitch] = useState<number>(0);
  const [preserveFormants, setPreserveFormants] = useState<boolean>(true);
  const [dspStatusMsg, setDspStatusMsg] = useState<string | null>(null);
  const [noiseProfileStartSec, setNoiseProfileStartSec] = useState(0);
  const [noiseProfileDurationSec, setNoiseProfileDurationSec] = useState(0.35);
  const eqCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const track = tracks.find((t) => t.id === selectedTrackId) ?? tracks[0];
  if (!track) return null;
  const fx = track.fx;
  const firstClip = track.clips.find((clip) => clip.id === selectedClipId) ?? track.clips[0];
  const firstClipBuffer = firstClip ? sources[firstClip.sourceId] : undefined;

  // 60fps Canvas for Real-Time FFT Spectrum + Biquad Magnitude Curve
  useEffect(() => {
    if (activeTab !== 'eq') return;
    let rafId = 0;
    const fftBuffer = new Uint8Array(1024);

    const render = () => {
      const canvas = eqCanvasRef.current;
      if (canvas) {
        const w = canvas.clientWidth || 760;
        const h = canvas.clientHeight || 220;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
          canvas.width = w * dpr;
          canvas.height = h * dpr;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.save();
          ctx.scale(dpr, dpr);

          // Background
          ctx.fillStyle = '#2D312A';
          ctx.fillRect(0, 0, w, h);

          // Grid lines (Hz)
          const gridFreqs = [30, 60, 120, 250, 500, 1000, 2000, 4000, 8000, 16000];
          ctx.font = '10px "JetBrains Mono", monospace';
          ctx.textBaseline = 'bottom';
          for (const f of gridFreqs) {
            const x = Math.round(freqToX(f, w)) + 0.5;
            ctx.strokeStyle = 'rgba(255,255,255,0.06)';
            ctx.beginPath();
            ctx.moveTo(x, 0);
            ctx.lineTo(x, h);
            ctx.stroke();
            ctx.fillStyle = '#B8B7AA';
            ctx.fillText(f >= 1000 ? `${f / 1000}k` : `${f}`, x + 3, h - 4);
          }

          // dB horizontal lines
          for (const db of [-12, -6, 0, 6, 12]) {
            const y = Math.round(gainToY(db, h)) + 0.5;
            ctx.strokeStyle = db === 0 ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.05)';
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(w, y);
            ctx.stroke();
          }

          // Real-Time FFT Spectrum Analyzer
          const hasAudio = audioEngine.getFftData(fftBuffer);
          if (hasAudio) {
            ctx.fillStyle = 'rgba(56, 189, 248, 0.18)';
            ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(0, h);
            const sampleRate = 48000;
            const binHz = sampleRate / 2048;
            for (let px = 0; px <= w; px += 4) {
              const freq = xToFreq(px, w);
              const bin = Math.min(fftBuffer.length - 1, Math.max(1, Math.round(freq / binHz)));
              const amp = fftBuffer[bin] / 255;
              const y = h - amp * (h * 0.85);
              ctx.lineTo(px, y);
            }
            ctx.lineTo(w, h);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
          }

          // 8-Band Biquad EQ Frequency Response Curve
          const sampleFreqs: number[] = [];
          for (let px = 0; px <= w; px += 3) {
            sampleFreqs.push(xToFreq(px, w));
          }
          const dbValues = evaluateEqCurve(fx.eqBands, sampleFreqs, 48000, fx.eqEnabled);

          ctx.strokeStyle = fx.eqEnabled ? '#D09A64' : '#96988C';
          ctx.lineWidth = 2;
          ctx.beginPath();
          for (let i = 0; i < sampleFreqs.length; i++) {
            const x = i * 3;
            const y = gainToY(dbValues[i], h);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();

          // Band Handles
          for (const band of fx.eqBands) {
            const bx = freqToX(band.freq, w);
            const by = gainToY(band.type === 'highpass' || band.type === 'lowpass' ? 0 : band.gainDb, h);
            const isSel = band.id === selectedBandId;
            ctx.fillStyle = band.enabled ? (isSel ? '#D8A46E' : '#B0B49F') : '#92968B';
            ctx.beginPath();
            ctx.arc(bx, by, isSel ? 6 : 4.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#30342D';
            ctx.lineWidth = 1.5;
            ctx.stroke();
          }

          ctx.restore();
        }
      }
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [activeTab, fx.eqBands, fx.eqEnabled, selectedBandId]);

  const updateBand = (bandId: string, patch: Partial<EqBand>) => {
    onUpdateTrackFx(track.id, (prev) => ({
      ...prev,
      eqBands: prev.eqBands.map((b) => (b.id === bandId ? { ...b, ...patch } : b)),
    }));
  };

  const handleEqPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = eqCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    let closest: EqBand | null = null;
    let minDist = 22;
    for (const b of fx.eqBands) {
      const bx = freqToX(b.freq, rect.width);
      const by = gainToY(b.type === 'highpass' || b.type === 'lowpass' ? 0 : b.gainDb, rect.height);
      const d = Math.hypot(x - bx, y - by);
      if (d < minDist) {
        minDist = d;
        closest = b;
      }
    }

    if (closest) {
      setSelectedBandId(closest.id);
      setDraggingBandId(closest.id);
      e.currentTarget.setPointerCapture(e.pointerId);
    }
  };

  const handleEqPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!draggingBandId || !eqCanvasRef.current) return;
    const rect = eqCanvasRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const nextFreq = xToFreq(x, rect.width);
    const nextGain = yToGain(y, rect.height);
    const targetBand = fx.eqBands.find((b) => b.id === draggingBandId);
    if (!targetBand) return;
    updateBand(draggingBandId, {
      freq: nextFreq,
      gainDb:
        targetBand.type === 'highpass' || targetBand.type === 'lowpass'
          ? 0
          : nextGain,
    });
  };

  const grDb = gainReductionDb[track.id] ?? 0;

  const applyMixBlueprint = (suggestions: MixBlueprintSuggestion[]) => {
    const actionable = suggestions.filter((suggestion) => suggestion.change !== null);
    if (actionable.length === 0) return;

    const trimSuggestion = actionable.find((suggestion) => suggestion.change?.kind === 'track-trim');
    if (trimSuggestion?.change?.kind === 'track-trim') {
      onUpdateTrack(track.id, {
        volumeDb: Math.max(-48, Math.min(6, track.volumeDb + trimSuggestion.change.gainDb)),
      });
    }

    const fxSuggestions = actionable.filter((suggestion) =>
      suggestion.change?.kind !== 'track-trim'
    );
    if (fxSuggestions.length > 0) {
      onUpdateTrackFx(track.id, (previous) => {
        let eqEnabled = previous.eqEnabled;
        let eqBands = previous.eqBands;
        let compressor = previous.compressor;
        let analog = previous.analog;

        for (const suggestion of fxSuggestions) {
          const change = suggestion.change;
          if (!change) continue;

          if (change.kind === 'eq-band') {
            eqEnabled = true;
            eqBands = eqBands.map((band) =>
              band.id === change.bandId ? { ...band, ...change.patch } : band
            );
          } else if (change.kind === 'compressor') {
            compressor = {
              ...compressor,
              enabled: true,
              thresholdDb: change.thresholdDb,
              ratio: change.ratio,
              attackMs: change.attackMs,
              releaseMs: change.releaseMs,
            };
          } else if (change.kind === 'stereo-width') {
            analog = { ...analog, imagerEnabled: true, stereoWidth: change.width };
          }
        }

        return { ...previous, eqEnabled, eqBands, compressor, analog };
      });
    }
    setDspStatusMsg(`Applied ${actionable.length} Mix Intelligence suggestion(s). Use Undo to step back through the changes.`);
  };

  return (
    <section className="flex-1 min-h-0 flex flex-col bg-[#0E1014] overflow-hidden">
      <div className="studio-modulebar flex-col items-stretch">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="studio-eyebrow">PROCESSING RACK</span>
            <h2 className="mt-1 font-display text-sm font-semibold text-[#E8E5D9]">
              DSP & Patchbay
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="fx-track-select" className="studio-eyebrow">
              CHANNEL
            </label>
            <select
              id="fx-track-select"
              value={track.id}
              onChange={(e) => onSelectTrack(e.target.value)}
              className="min-w-[160px] rounded-lg border border-white/[0.1] bg-[#0E1014] px-3 py-2 text-xs font-semibold text-[#F3F4F6] focus:outline-none focus:border-amber-500"
            >
              {tracks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div role="tablist" aria-label="Audio processing modules" className="studio-tablist">
          {FX_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                aria-pressed={active}
                onClick={() => setActiveTab(tab.id)}
                className="studio-tab"
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-5">
        {activeTab === 'mixIntelligence' && (
          <MixIntelligenceStudio
            track={track}
            clipName={firstClip?.name ?? null}
            buffer={firstClipBuffer}
            onApply={applyMixBlueprint}
          />
        )}

        {activeTab === 'eq' && (
          <div className="max-w-6xl mx-auto space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-semibold text-[#F3F4F6]">
                  8-Band Parametric EQ & Real-Time FFT Analyzer
                </h2>
                <p className="text-xs text-[#9CA3AF]">
                  Drag EQ nodes directly on the response curve or adjust band frequency, gain, and Q below.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  onUpdateTrackFx(track.id, (prev) => ({
                    ...prev,
                    eqEnabled: !prev.eqEnabled,
                  }))
                }
                className={`px-3 py-1.5 text-xs font-semibold rounded border transition-colors ${
                  fx.eqEnabled
                    ? 'bg-amber-500/20 border-amber-500/50 text-[#F59E0B]'
                    : 'bg-[#171B24] border-white/[0.08] text-[#9CA3AF]'
                }`}
              >
                {fx.eqEnabled ? 'EQ Active' : 'EQ Bypassed'}
              </button>
            </div>

            <div className="border border-white/[0.08] rounded overflow-hidden bg-[#0A0C10]">
              <canvas
                ref={eqCanvasRef}
                data-testid="eq-fft-canvas"
                onPointerDown={handleEqPointerDown}
                onPointerMove={handleEqPointerMove}
                onPointerUp={() => setDraggingBandId(null)}
                className="w-full h-[230px] block cursor-crosshair"
              />
            </div>

            {/* 8-Band Strip Controls */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
              {fx.eqBands.map((band) => {
                const isSel = band.id === selectedBandId;
                return (
                  <div
                    key={band.id}
                    onClick={() => setSelectedBandId(band.id)}
                    className={`p-3 rounded border transition-colors ${
                      isSel
                        ? 'bg-[#1A1F29] border-amber-500/50'
                        : 'bg-[#13161D] border-white/[0.08]'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-semibold text-[#F3F4F6]">{band.label}</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          updateBand(band.id, { enabled: !band.enabled });
                        }}
                        className={`px-1.5 py-0.5 text-[10px] font-semibold rounded ${
                          band.enabled
                            ? 'bg-emerald-500/20 text-emerald-400'
                            : 'bg-[#0E1014] text-[#6B7280]'
                        }`}
                      >
                        {band.enabled ? 'On' : 'Off'}
                      </button>
                    </div>

                    <div className="space-y-2 text-[11px] font-mono tabular-nums">
                      <div>
                        <div className="flex justify-between text-[#9CA3AF]">
                          <span>Freq</span>
                          <span>{band.freq >= 1000 ? `${(band.freq / 1000).toFixed(1)}k` : `${band.freq}Hz`}</span>
                        </div>
                        <input
                          type="range"
                          aria-label={`${band.label} Frequency`}
                          min={20}
                          max={20000}
                          step={5}
                          value={band.freq}
                          onChange={(e) => updateBand(band.id, { freq: Number(e.target.value) })}
                          className="studio-slider w-full"
                        />
                      </div>

                      {band.type !== 'highpass' && band.type !== 'lowpass' && (
                        <div>
                          <div className="flex justify-between text-[#9CA3AF]">
                            <span>Gain</span>
                            <span>{band.gainDb > 0 ? `+${band.gainDb}` : band.gainDb} dB</span>
                          </div>
                          <input
                            type="range"
                            aria-label={`${band.label} Gain`}
                            min={-18}
                            max={18}
                            step={0.5}
                            value={band.gainDb}
                            onChange={(e) => updateBand(band.id, { gainDb: Number(e.target.value) })}
                            className="studio-slider w-full"
                          />
                        </div>
                      )}

                      <div>
                        <div className="flex justify-between text-[#9CA3AF]">
                          <span>Q</span>
                          <span>{band.q.toFixed(2)}</span>
                        </div>
                        <input
                          type="range"
                          aria-label={`${band.label} Q`}
                          min={0.3}
                          max={12}
                          step={0.1}
                          value={band.q}
                          onChange={(e) => updateBand(band.id, { q: Number(e.target.value) })}
                          className="studio-slider w-full"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {activeTab === 'dynamics' && (
          <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Single-Band Compressor + Sidechain */}
            <div className="p-5 bg-[#13161D] border border-white/[0.08] rounded space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-[#F3F4F6]">
                  Studio Compressor & Sidechain
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateTrackFx(track.id, (p) => ({
                      ...p,
                      compressor: { ...p.compressor, enabled: !p.compressor.enabled },
                    }))
                  }
                  className={`px-2.5 py-1 text-xs font-semibold rounded border ${
                    fx.compressor.enabled
                      ? 'bg-amber-500/20 border-amber-500/40 text-[#F59E0B]'
                      : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF]'
                  }`}
                >
                  {fx.compressor.enabled ? 'Active' : 'Bypass'}
                </button>
              </div>

              <div className="p-2.5 bg-[#0A0C10] border border-white/[0.06] rounded flex items-center justify-between text-xs font-mono tabular-nums">
                <span className="text-[#9CA3AF]">Gain Reduction</span>
                <span className="text-amber-400">-{grDb.toFixed(1)} dB</span>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <div className="flex justify-between text-[#9CA3AF] font-mono tabular-nums">
                    <span>Threshold</span>
                    <span>{fx.compressor.thresholdDb} dB</span>
                  </div>
                  <input
                    type="range"
                    min={-48}
                    max={0}
                    step={0.5}
                    value={fx.compressor.thresholdDb}
                    onChange={(e) =>
                      onUpdateTrackFx(track.id, (p) => ({
                        ...p,
                        compressor: { ...p.compressor, thresholdDb: Number(e.target.value) },
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[#9CA3AF] font-mono tabular-nums">
                    <span>Ratio</span>
                    <span>{fx.compressor.ratio}:1</span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={20}
                    step={0.5}
                    value={fx.compressor.ratio}
                    onChange={(e) =>
                      onUpdateTrackFx(track.id, (p) => ({
                        ...p,
                        compressor: { ...p.compressor, ratio: Number(e.target.value) },
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="flex justify-between text-[#9CA3AF] font-mono tabular-nums">
                      <span>Attack</span>
                      <span>{fx.compressor.attackMs} ms</span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={100}
                      value={fx.compressor.attackMs}
                      onChange={(e) =>
                        onUpdateTrackFx(track.id, (p) => ({
                          ...p,
                          compressor: { ...p.compressor, attackMs: Number(e.target.value) },
                        }))
                      }
                      className="studio-slider w-full"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-[#9CA3AF] font-mono tabular-nums">
                      <span>Release</span>
                      <span>{fx.compressor.releaseMs} ms</span>
                    </div>
                    <input
                      type="range"
                      min={20}
                      max={800}
                      step={10}
                      value={fx.compressor.releaseMs}
                      onChange={(e) =>
                        onUpdateTrackFx(track.id, (p) => ({
                          ...p,
                          compressor: { ...p.compressor, releaseMs: Number(e.target.value) },
                        }))
                      }
                      className="studio-slider w-full"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="sidechain-src" className="block text-[#9CA3AF] mb-1">
                    Sidechain Key Input
                  </label>
                  <select
                    id="sidechain-src"
                    value={fx.compressor.sidechainSourceId ?? ''}
                    onChange={(e) =>
                      onUpdateTrackFx(track.id, (p) => ({
                        ...p,
                        compressor: {
                          ...p.compressor,
                          sidechainSourceId: e.target.value || null,
                        },
                      }))
                    }
                    className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-2.5 py-1.5 text-xs text-[#E6E8EC]"
                  >
                    <option value="">Internal Detector (None)</option>
                    {tracks
                      .filter((t) => t.id !== track.id)
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          Sidechain from: {t.name}
                        </option>
                      ))}
                  </select>
                </div>
              </div>
            </div>

            {/* Multiband Compressor */}
            <div className="p-5 bg-[#13161D] border border-white/[0.08] rounded space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-[#F3F4F6]">
                  3-Band Multiband Compressor
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateTrackFx(track.id, (p) => ({
                      ...p,
                      multiband: { ...p.multiband, enabled: !p.multiband.enabled },
                    }))
                  }
                  className={`px-2.5 py-1 text-xs font-semibold rounded border ${
                    fx.multiband.enabled
                      ? 'bg-amber-500/20 border-amber-500/40 text-[#F59E0B]'
                      : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF]'
                  }`}
                >
                  {fx.multiband.enabled ? 'Active' : 'Bypass'}
                </button>
              </div>
              <div className="space-y-3 text-xs font-mono tabular-nums">
                <div>
                  <div className="flex justify-between text-[#9CA3AF]">
                    <span>Low Thresh (&lt;{fx.multiband.lowCrossoverHz}Hz)</span>
                    <span>{fx.multiband.lowThresholdDb} dB</span>
                  </div>
                  <input
                    type="range"
                    min={-40}
                    max={0}
                    value={fx.multiband.lowThresholdDb}
                    onChange={(e) =>
                      onUpdateTrackFx(track.id, (p) => ({
                        ...p,
                        multiband: { ...p.multiband, lowThresholdDb: Number(e.target.value) },
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[#9CA3AF]">
                    <span>Mid Thresh</span>
                    <span>{fx.multiband.midThresholdDb} dB</span>
                  </div>
                  <input
                    type="range"
                    min={-40}
                    max={0}
                    value={fx.multiband.midThresholdDb}
                    onChange={(e) =>
                      onUpdateTrackFx(track.id, (p) => ({
                        ...p,
                        multiband: { ...p.multiband, midThresholdDb: Number(e.target.value) },
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[#9CA3AF]">
                    <span>High Thresh (&gt;{fx.multiband.highCrossoverHz}Hz)</span>
                    <span>{fx.multiband.highThresholdDb} dB</span>
                  </div>
                  <input
                    type="range"
                    min={-40}
                    max={0}
                    value={fx.multiband.highThresholdDb}
                    onChange={(e) =>
                      onUpdateTrackFx(track.id, (p) => ({
                        ...p,
                        multiband: { ...p.multiband, highThresholdDb: Number(e.target.value) },
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </div>
              </div>
            </div>

            {/* Noise Gate & Brickwall Limiter */}
            <div className="p-5 bg-[#13161D] border border-white/[0.08] rounded space-y-5">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-sm font-semibold text-[#F3F4F6]">Noise Gate</h3>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateTrackFx(track.id, (p) => ({
                        ...p,
                        gateLimiter: { ...p.gateLimiter, gateEnabled: !p.gateLimiter.gateEnabled },
                      }))
                    }
                    className={`px-2.5 py-1 text-xs font-semibold rounded border ${
                      fx.gateLimiter.gateEnabled
                        ? 'bg-amber-500/20 border-amber-500/40 text-[#F59E0B]'
                        : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF]'
                    }`}
                  >
                    {fx.gateLimiter.gateEnabled ? 'Active' : 'Bypass'}
                  </button>
                </div>
                <div className="text-xs font-mono tabular-nums">
                  <div className="flex justify-between text-[#9CA3AF]">
                    <span>Gate Threshold</span>
                    <span>{fx.gateLimiter.gateThresholdDb} dB</span>
                  </div>
                  <input
                    type="range"
                    min={-80}
                    max={-12}
                    value={fx.gateLimiter.gateThresholdDb}
                    onChange={(e) =>
                      onUpdateTrackFx(track.id, (p) => ({
                        ...p,
                        gateLimiter: {
                          ...p.gateLimiter,
                          gateThresholdDb: Number(e.target.value),
                        },
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </div>
              </div>

              <div className="border-t border-white/[0.08] pt-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-sm font-semibold text-[#F3F4F6]">
                    Brickwall Limiter
                  </h3>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateTrackFx(track.id, (p) => ({
                        ...p,
                        gateLimiter: {
                          ...p.gateLimiter,
                          limiterEnabled: !p.gateLimiter.limiterEnabled,
                        },
                      }))
                    }
                    className={`px-2.5 py-1 text-xs font-semibold rounded border ${
                      fx.gateLimiter.limiterEnabled
                        ? 'bg-amber-500/20 border-amber-500/40 text-[#F59E0B]'
                        : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF]'
                    }`}
                  >
                    {fx.gateLimiter.limiterEnabled ? 'Active' : 'Bypass'}
                  </button>
                </div>
                <div className="text-xs font-mono tabular-nums">
                  <div className="flex justify-between text-[#9CA3AF]">
                    <span>Output Ceiling</span>
                    <span>{fx.gateLimiter.limiterCeilingDb.toFixed(1)} dBTP</span>
                  </div>
                  <input
                    type="range"
                    min={-6}
                    max={0}
                    step={0.1}
                    value={fx.gateLimiter.limiterCeilingDb}
                    onChange={(e) =>
                      onUpdateTrackFx(track.id, (p) => ({
                        ...p,
                        gateLimiter: {
                          ...p.gateLimiter,
                          limiterCeilingDb: Number(e.target.value),
                        },
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'vocal' && (
          <div className="max-w-6xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* De-Esser & De-Plosive */}
            <div className="p-5 bg-[#13161D] border border-white/[0.08] rounded space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-[#F3F4F6]">
                  Split-Band De-Esser & De-Plosive
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateTrackFx(track.id, (p) => ({
                      ...p,
                      vocal: { ...p.vocal, deEsserEnabled: !p.vocal.deEsserEnabled },
                    }))
                  }
                  className={`px-2.5 py-1 text-xs font-semibold rounded border ${
                    fx.vocal.deEsserEnabled
                      ? 'bg-amber-500/20 border-amber-500/40 text-[#F59E0B]'
                      : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF]'
                  }`}
                >
                  {fx.vocal.deEsserEnabled ? 'De-Esser On' : 'Bypass'}
                </button>
              </div>
              <div className="space-y-3 text-xs font-mono tabular-nums">
                <div>
                  <div className="flex justify-between text-[#9CA3AF]">
                    <span>Sibilance Center Freq</span>
                    <span>{fx.vocal.deEsserFreqHz} Hz</span>
                  </div>
                  <input
                    type="range"
                    min={3500}
                    max={11000}
                    step={100}
                    value={fx.vocal.deEsserFreqHz}
                    onChange={(e) =>
                      onUpdateTrackFx(track.id, (p) => ({
                        ...p,
                        vocal: { ...p.vocal, deEsserFreqHz: Number(e.target.value) },
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[#9CA3AF]">
                    <span>Sibilance Threshold</span>
                    <span>{fx.vocal.deEsserThresholdDb} dB</span>
                  </div>
                  <input
                    type="range"
                    min={-40}
                    max={0}
                    value={fx.vocal.deEsserThresholdDb}
                    onChange={(e) =>
                      onUpdateTrackFx(track.id, (p) => ({
                        ...p,
                        vocal: { ...p.vocal, deEsserThresholdDb: Number(e.target.value) },
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </div>
                <div className="pt-2 border-t border-white/[0.08] flex items-center justify-between">
                  <span className="font-sans text-[#D1D5DB]">De-Plosive Sub-HPF ({fx.vocal.dePlosiveCutoffHz} Hz)</span>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateTrackFx(track.id, (p) => {
                        const enabled = !p.vocal.dePlosiveEnabled;
                        return {
                          ...p,
                          vocal: { ...p.vocal, dePlosiveEnabled: enabled },
                          advanced: { ...p.advanced, dePlosiveEnabled: enabled },
                        };
                      })
                    }
                    className={`px-2 py-0.5 text-xs rounded border ${
                      fx.vocal.dePlosiveEnabled
                        ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-400'
                        : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF]'
                    }`}
                  >
                    {fx.vocal.dePlosiveEnabled ? 'Enabled' : 'Off'}
                  </button>
                </div>
              </div>
            </div>

            {/* Chromatic Auto-Tune & Spectral Denoise */}
            <div className="p-5 bg-[#13161D] border border-white/[0.08] rounded space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-[#F3F4F6]">
                  Chromatic Auto-Tune & Spectral Repair
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateTrackFx(track.id, (p) => ({
                      ...p,
                      vocal: { ...p.vocal, autoTuneEnabled: !p.vocal.autoTuneEnabled },
                    }))
                  }
                  className={`px-2.5 py-1 text-xs font-semibold rounded border ${
                    fx.vocal.autoTuneEnabled
                      ? 'bg-amber-500/20 border-amber-500/40 text-[#F59E0B]'
                      : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF]'
                  }`}
                >
                  {fx.vocal.autoTuneEnabled ? 'Auto-Tune On' : 'Bypass'}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <label htmlFor="at-key" className="block text-[#9CA3AF] mb-1">
                    Root Key
                  </label>
                  <select
                    id="at-key"
                    value={fx.vocal.autoTuneKey}
                    onChange={(e) =>
                      onUpdateTrackFx(track.id, (p) => ({
                        ...p,
                        vocal: { ...p.vocal, autoTuneKey: e.target.value },
                      }))
                    }
                    className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-2.5 py-1.5"
                  >
                    {['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'].map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="at-scale" className="block text-[#9CA3AF] mb-1">
                    Scale Snap
                  </label>
                  <select
                    id="at-scale"
                    value={fx.vocal.autoTuneScale}
                    onChange={(e) =>
                      onUpdateTrackFx(track.id, (p) => ({
                        ...p,
                        vocal: {
                          ...p.vocal,
                          autoTuneScale: e.target.value as TrackFxState['vocal']['autoTuneScale'],
                        },
                      }))
                    }
                    className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-2.5 py-1.5"
                  >
                    <option value="Chromatic">Chromatic</option>
                    <option value="Major">Major</option>
                    <option value="Minor">Natural Minor</option>
                    <option value="Pentatonic">Pentatonic</option>
                  </select>
                </div>
              </div>
              <div className="text-xs font-mono tabular-nums">
                <div className="flex justify-between text-[#9CA3AF]">
                  <span>Retune Speed</span>
                  <span>{fx.vocal.autoTuneSpeedMs} ms</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={fx.vocal.autoTuneSpeedMs}
                  onChange={(e) =>
                    onUpdateTrackFx(track.id, (p) => ({
                      ...p,
                      vocal: { ...p.vocal, autoTuneSpeedMs: Number(e.target.value) },
                    }))
                  }
                  className="studio-slider w-full"
                />
              </div>
              <div className="pt-2 border-t border-white/[0.08] space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-[#D1D5DB]">Spectral Noise Reduction · Offline Render</span>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateTrackFx(track.id, (p) => ({
                        ...p,
                        vocal: {
                          ...p.vocal,
                          spectralDenoiseEnabled: !p.vocal.spectralDenoiseEnabled,
                        },
                      }))
                    }
                    className={`px-2 py-0.5 text-xs rounded border ${
                      fx.vocal.spectralDenoiseEnabled
                        ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-400'
                        : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF]'
                    }`}
                  >
                    {fx.vocal.spectralDenoiseEnabled ? 'Ready' : 'Off'}
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1 text-[#9CA3AF]">
                    <span className="block">Noise sample start (s)</span>
                    <input
                      type="number"
                      min={0}
                      max={firstClipBuffer?.duration ?? 999}
                      step={0.05}
                      value={noiseProfileStartSec}
                      onChange={(e) => setNoiseProfileStartSec(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-2 py-1.5 text-[#E5E7EB]"
                    />
                  </label>
                  <label className="space-y-1 text-[#9CA3AF]">
                    <span className="block">Sample length (s)</span>
                    <input
                      type="number"
                      min={0.05}
                      max={5}
                      step={0.05}
                      value={noiseProfileDurationSec}
                      onChange={(e) => setNoiseProfileDurationSec(Math.max(0.05, Number(e.target.value) || 0.35))}
                      className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-2 py-1.5 text-[#E5E7EB]"
                    />
                  </label>
                </div>
                <input
                  type="range"
                  aria-label="Spectral Noise Reduction Amount"
                  min={0}
                  max={1}
                  step={0.05}
                  value={fx.vocal.spectralDenoiseAmount}
                  onChange={(e) =>
                    onUpdateTrackFx(track.id, (p) => ({
                      ...p,
                      vocal: { ...p.vocal, spectralDenoiseAmount: Number(e.target.value) },
                    }))
                  }
                  className="studio-slider w-full"
                />
                <div className="flex items-center justify-between gap-3">
                  <p className="text-[10px] leading-relaxed text-[#9CA3AF]">
                    Use a noise-only section (fan, hiss or room tone) as the profile. This renders a processed copy of the selected track's first clip.
                  </p>
                  <button
                    type="button"
                    disabled={!fx.vocal.spectralDenoiseEnabled || !firstClip || !firstClipBuffer}
                    onClick={() => {
                      if (!firstClip || !firstClipBuffer) return;
                      const safeStart = Math.min(noiseProfileStartSec, Math.max(0, firstClipBuffer.duration - 0.05));
                      const safeDuration = Math.min(noiseProfileDurationSec, Math.max(0.05, firstClipBuffer.duration - safeStart));
                      const denoised = denoiseAudioBuffer(firstClipBuffer, {
                        noiseStartSec: safeStart,
                        noiseDurationSec: safeDuration,
                        amount: fx.vocal.spectralDenoiseAmount,
                        fftSize: 2048,
                      });
                      onReplaceClipBuffer(track.id, firstClip.id, denoised, '_Denoised');
                      setDspStatusMsg(`Spectral noise reduction rendered to ${firstClip.name}.`);
                    }}
                    className="shrink-0 px-3 py-2 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    Render Denoise
                  </button>
                </div>
                {dspStatusMsg && <p role="status" className="text-xs text-emerald-300">{dspStatusMsg}</p>}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'voiceTone' && (
          <VoiceToneStudio
            fx={fx.advanced}
            isPlaying={isPlaying}
            onChange={(patch) =>
              onUpdateTrackFx(track.id, (prev) => ({
                ...prev,
                advanced: { ...prev.advanced, ...patch },
              }))
            }
          />
        )}

        {activeTab === 'spatial' && (
          <div className="max-w-6xl mx-auto grid grid-cols-1 md:grid-cols-3 gap-5">
            {/* Reverb */}
            <div className="p-5 bg-[#13161D] border border-white/[0.08] rounded space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-[#F3F4F6]">
                  Algorithmic / Convolution Reverb
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateTrackFx(track.id, (p) => ({
                      ...p,
                      spatial: { ...p.spatial, reverbEnabled: !p.spatial.reverbEnabled },
                    }))
                  }
                  className={`px-2.5 py-1 rounded border font-semibold ${
                    fx.spatial.reverbEnabled
                      ? 'bg-amber-500/20 border-amber-500/40 text-[#F59E0B]'
                      : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF]'
                  }`}
                >
                  {fx.spatial.reverbEnabled ? 'On' : 'Off'}
                </button>
              </div>
              <div className="font-mono tabular-nums">
                <div className="flex justify-between text-[#9CA3AF]">
                  <span>Wet Mix</span>
                  <span>{Math.round(fx.spatial.reverbMix * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={fx.spatial.reverbMix}
                  onChange={(e) =>
                    onUpdateTrackFx(track.id, (p) => ({
                      ...p,
                      spatial: { ...p.spatial, reverbMix: Number(e.target.value) },
                    }))
                  }
                  className="studio-slider w-full"
                />
              </div>
              <div className="font-mono tabular-nums">
                <div className="flex justify-between text-[#9CA3AF]">
                  <span>Decay Time</span>
                  <span>{fx.spatial.reverbDecaySec.toFixed(1)} s</span>
                </div>
                <input
                  type="range"
                  min={0.4}
                  max={6}
                  step={0.1}
                  value={fx.spatial.reverbDecaySec}
                  onChange={(e) =>
                    onUpdateTrackFx(track.id, (p) => ({
                      ...p,
                      spatial: { ...p.spatial, reverbDecaySec: Number(e.target.value) },
                    }))
                  }
                  className="studio-slider w-full"
                />
              </div>
            </div>

            {/* Stereo Delay */}
            <div className="p-5 bg-[#13161D] border border-white/[0.08] rounded space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-[#F3F4F6]">
                  BPM-Sync Stereo Delay
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateTrackFx(track.id, (p) => ({
                      ...p,
                      spatial: { ...p.spatial, delayEnabled: !p.spatial.delayEnabled },
                    }))
                  }
                  className={`px-2.5 py-1 rounded border font-semibold ${
                    fx.spatial.delayEnabled
                      ? 'bg-amber-500/20 border-amber-500/40 text-[#F59E0B]'
                      : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF]'
                  }`}
                >
                  {fx.spatial.delayEnabled ? 'On' : 'Off'}
                </button>
              </div>
              <div>
                <label htmlFor="delay-div" className="block text-[#9CA3AF] mb-1">
                  Sync Division
                </label>
                <select
                  id="delay-div"
                  value={fx.spatial.delaySyncDivision}
                  onChange={(e) =>
                    onUpdateTrackFx(track.id, (p) => ({
                      ...p,
                      spatial: {
                        ...p.spatial,
                        delaySyncDivision: e.target.value as TrackFxState['spatial']['delaySyncDivision'],
                      },
                    }))
                  }
                  className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-2 py-1.5"
                >
                  <option value="1/4">1/4 Note</option>
                  <option value="1/8">1/8 Note</option>
                  <option value="1/8D">1/8 Dotted</option>
                  <option value="1/16">1/16 Note</option>
                </select>
              </div>
              <div className="font-mono tabular-nums">
                <div className="flex justify-between text-[#9CA3AF]">
                  <span>Delay Mix</span>
                  <span>{Math.round(fx.spatial.delayMix * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={fx.spatial.delayMix}
                  onChange={(e) =>
                    onUpdateTrackFx(track.id, (p) => ({
                      ...p,
                      spatial: { ...p.spatial, delayMix: Number(e.target.value) },
                    }))
                  }
                  className="studio-slider w-full"
                />
              </div>
            </div>

            {/* Modulation */}
            <div className="p-5 bg-[#13161D] border border-white/[0.08] rounded space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-[#F3F4F6]">
                  Chorus / Flanger / Phaser
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateTrackFx(track.id, (p) => ({
                      ...p,
                      spatial: { ...p.spatial, modulationEnabled: !p.spatial.modulationEnabled },
                    }))
                  }
                  className={`px-2.5 py-1 rounded border font-semibold ${
                    fx.spatial.modulationEnabled
                      ? 'bg-amber-500/20 border-amber-500/40 text-[#F59E0B]'
                      : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF]'
                  }`}
                >
                  {fx.spatial.modulationEnabled ? 'On' : 'Off'}
                </button>
              </div>
              <div>
                <label htmlFor="mod-type" className="block text-[#9CA3AF] mb-1">
                  Modulation Mode
                </label>
                <select
                  id="mod-type"
                  value={fx.spatial.modulationType}
                  onChange={(e) =>
                    onUpdateTrackFx(track.id, (p) => ({
                      ...p,
                      spatial: {
                        ...p.spatial,
                        modulationType: e.target.value as TrackFxState['spatial']['modulationType'],
                      },
                    }))
                  }
                  className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-2 py-1.5"
                >
                  <option value="chorus">Stereo Chorus</option>
                  <option value="flanger">Jet Flanger</option>
                  <option value="phaser">6-Stage Phaser</option>
                </select>
              </div>
              <div className="font-mono tabular-nums">
                <div className="flex justify-between text-[#9CA3AF]">
                  <span>LFO Rate</span>
                  <span>{fx.spatial.modulationRateHz.toFixed(2)} Hz</span>
                </div>
                <input
                  type="range"
                  min={0.1}
                  max={6}
                  step={0.05}
                  value={fx.spatial.modulationRateHz}
                  onChange={(e) =>
                    onUpdateTrackFx(track.id, (p) => ({
                      ...p,
                      spatial: { ...p.spatial, modulationRateHz: Number(e.target.value) },
                    }))
                  }
                  className="studio-slider w-full"
                />
              </div>
            </div>
          </div>
        )}

        {activeTab === 'spatial3d' && (
          <div className="max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="p-5 bg-[#13161D] border border-white/[0.08] rounded space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-display text-base font-semibold text-[#F3F4F6]">
                    360° Object-Based 3D Spatial Panner (HRTF)
                  </h2>
                  <p className="text-xs text-[#9CA3AF]">
                    Real-time Web Audio HRTF binaural positioning & surround bed matrix.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateTrackFx(track.id, (p) => ({
                      ...p,
                      spatial3D: { ...p.spatial3D, enabled: !p.spatial3D.enabled },
                    }))
                  }
                  className={`px-3 py-1 text-xs font-semibold rounded border ${
                    fx.spatial3D.enabled
                      ? 'bg-amber-500/20 border-amber-500/40 text-[#F59E0B]'
                      : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF]'
                  }`}
                >
                  {fx.spatial3D.enabled ? '3D Active' : 'Bypass'}
                </button>
              </div>

              {/* Interactive Polar Radar */}
              <div className="flex items-center justify-center py-2">
                <div
                  role="application"
                  aria-label="3D Azimuth and Distance Radar"
                  onPointerDown={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const cx = rect.width / 2;
                    const cy = rect.height / 2;
                    const dx = e.clientX - rect.left - cx;
                    const dy = e.clientY - rect.top - cy;
                    const az = Math.round((Math.atan2(dx, -dy) * 180) / Math.PI);
                    const dist = Number(
                      Math.max(0.5, Math.min(10, (Math.hypot(dx, dy) / cx) * 8)).toFixed(1)
                    );
                    onUpdateTrackFx(track.id, (p) => ({
                      ...p,
                      spatial3D: { ...p.spatial3D, enabled: true, azimuthDeg: az, distanceM: dist },
                    }));
                  }}
                  className="w-56 h-56 rounded-full bg-[#0A0C10] border border-white/[0.12] relative cursor-crosshair select-none"
                >
                  <div className="absolute inset-8 rounded-full border border-white/[0.06]" />
                  <div className="absolute inset-16 rounded-full border border-white/[0.06]" />
                  <div className="absolute inset-y-0 left-1/2 w-px bg-white/[0.06]" />
                  <div className="absolute inset-x-0 top-1/2 h-px bg-white/[0.06]" />
                  <span className="absolute top-1.5 left-1/2 -translate-x-1/2 text-[10px] font-mono text-[#6B7280]">
                    0° Front
                  </span>
                  <span className="absolute bottom-1.5 left-1/2 -translate-x-1/2 text-[10px] font-mono text-[#6B7280]">
                    180°
                  </span>
                  <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-3 h-3 rounded-full bg-[#374151] border border-white/20" />
                  {(() => {
                    const azRad = (fx.spatial3D.azimuthDeg * Math.PI) / 180;
                    const rNorm = Math.min(1, fx.spatial3D.distanceM / 8) * 96;
                    const px = 112 + Math.sin(azRad) * rNorm;
                    const py = 112 - Math.cos(azRad) * rNorm;
                    return (
                      <div
                        style={{ left: px - 7, top: py - 7 }}
                        className="absolute w-3.5 h-3.5 rounded-full bg-[#F59E0B] border-2 border-[#090B0E] shadow"
                      />
                    );
                  })()}
                </div>
              </div>

              <div className="space-y-3 text-xs font-mono tabular-nums">
                <div>
                  <div className="flex justify-between text-[#9CA3AF]">
                    <span>Azimuth</span>
                    <span>{fx.spatial3D.azimuthDeg}°</span>
                  </div>
                  <input
                    type="range"
                    aria-label="3D Azimuth"
                    min={-180}
                    max={180}
                    value={fx.spatial3D.azimuthDeg}
                    onChange={(e) =>
                      onUpdateTrackFx(track.id, (p) => ({
                        ...p,
                        spatial3D: { ...p.spatial3D, azimuthDeg: Number(e.target.value) },
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[#9CA3AF]">
                    <span>Elevation</span>
                    <span>{fx.spatial3D.elevationDeg}°</span>
                  </div>
                  <input
                    type="range"
                    aria-label="3D Elevation"
                    min={-90}
                    max={90}
                    value={fx.spatial3D.elevationDeg}
                    onChange={(e) =>
                      onUpdateTrackFx(track.id, (p) => ({
                        ...p,
                        spatial3D: { ...p.spatial3D, elevationDeg: Number(e.target.value) },
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-[#9CA3AF]">
                    <span>Distance</span>
                    <span>{fx.spatial3D.distanceM.toFixed(1)} m</span>
                  </div>
                  <input
                    type="range"
                    aria-label="3D Distance"
                    min={0.5}
                    max={10}
                    step={0.1}
                    value={fx.spatial3D.distanceM}
                    onChange={(e) =>
                      onUpdateTrackFx(track.id, (p) => ({
                        ...p,
                        spatial3D: { ...p.spatial3D, distanceM: Number(e.target.value) },
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </div>
              </div>
            </div>

            {/* Binaural HRTF Telemetry & Surround ADM Bed Matrix */}
            <div className="p-5 bg-[#13161D] border border-white/[0.08] rounded space-y-4">
              <div>
                <label htmlFor="spatial-mode" className="block text-xs text-[#9CA3AF] mb-1.5">
                  Monitoring & ADM Surround Bus Format
                </label>
                <select
                  id="spatial-mode"
                  value={fx.spatial3D.mode}
                  onChange={(e) =>
                    onUpdateTrackFx(track.id, (p) => ({
                      ...p,
                      spatial3D: {
                        ...p.spatial3D,
                        mode: e.target.value as Spatial3DState['mode'],
                      },
                    }))
                  }
                  className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-3 py-2 text-xs text-[#E6E8EC]"
                >
                  <option value="binaural-hrtf">Binaural Headphone HRTF</option>
                  <option value="surround-5.1">5.1 Surround Bed</option>
                  <option value="surround-7.1">7.1 Surround Bed</option>
                  <option value="atmos-7.1.4">7.1.4 Atmos ADM BWF</option>
                </select>
              </div>

              {(() => {
                const cues = computeBinauralCues(
                  fx.spatial3D.azimuthDeg,
                  fx.spatial3D.elevationDeg,
                  fx.spatial3D.distanceM
                );
                const speakers = computeSurroundSpeakerGains(
                  fx.spatial3D.azimuthDeg,
                  fx.spatial3D.elevationDeg,
                  fx.spatial3D.mode
                );
                return (
                  <div className="space-y-4">
                    <div className="p-3.5 bg-[#0A0C10] border border-white/[0.08] rounded space-y-1.5 font-mono text-xs tabular-nums">
                      <div className="flex justify-between">
                        <span className="text-[#9CA3AF]">Woodworth ITD</span>
                        <span className="text-amber-400">
                          {(cues.itdSeconds * 1000).toFixed(3)} ms
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#9CA3AF]">Binaural L / R Gain</span>
                        <span className="text-[#F3F4F6]">
                          {cues.gainLeft.toFixed(2)} / {cues.gainRight.toFixed(2)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#9CA3AF]">Head-Shadow LPF (L/R)</span>
                        <span className="text-[#D1D5DB]">
                          {Math.round(cues.headShadowCutoffLeftHz)} /{' '}
                          {Math.round(cues.headShadowCutoffRightHz)} Hz
                        </span>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <span className="text-xs font-semibold text-[#F3F4F6]">
                        Speaker Bed Distribution
                      </span>
                      <div className="grid grid-cols-3 gap-2 font-mono text-[11px] tabular-nums">
                        {Object.entries(speakers).map(([ch, val]) => (
                          <div
                            key={ch}
                            className="p-2 bg-[#0E1014] border border-white/[0.06] rounded flex justify-between"
                          >
                            <span className="text-[#9CA3AF]">{ch}</span>
                            <span className="text-emerald-400">{Math.round(val * 100)}%</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        )}

        {activeTab === 'patchbay' && (
          <NodePatchbayView
            nodeGraph={nodeGraph}
            onUpdateNodeGraph={onUpdateNodeGraph}
          />
        )}

        {activeTab === 'analog' && (
          <div className="max-w-6xl mx-auto grid grid-cols-1 md:grid-cols-3 gap-5">
            {/* WDF & Oversampled Analog Circuit Modeling */}
            <div className="p-5 bg-[#13161D] border border-white/[0.08] rounded space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-[#F3F4F6]">
                  WDF Circuit Modeling & Oversampling
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateTrackFx(track.id, (p) => ({
                      ...p,
                      analog: { ...p.analog, saturationEnabled: !p.analog.saturationEnabled },
                    }))
                  }
                  className={`px-2.5 py-1 rounded border font-semibold ${
                    fx.analog.saturationEnabled
                      ? 'bg-amber-500/20 border-amber-500/40 text-[#F59E0B]'
                      : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF]'
                  }`}
                >
                  {fx.analog.saturationEnabled ? 'On' : 'Off'}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="wdf-model" className="block text-[#9CA3AF] mb-1">
                    Circuit Topology
                  </label>
                  <select
                    id="wdf-model"
                    value={fx.analog.circuitModel ?? 'tape-hysteresis'}
                    onChange={(e) =>
                      onUpdateTrackFx(track.id, (p) => ({
                        ...p,
                        analog: {
                          ...p.analog,
                          circuitModel: e.target.value as AnalogCircuitModel,
                        },
                      }))
                    }
                    className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-2 py-1.5"
                  >
                    <option value="wdf-tube">WDF Vacuum Tube</option>
                    <option value="tape-hysteresis">Tape Hysteresis</option>
                    <option value="transformer">Console Transformer</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="wdf-os" className="block text-[#9CA3AF] mb-1">
                    Linear-Phase OS
                  </label>
                  <select
                    id="wdf-os"
                    value={fx.analog.oversampleFactor ?? 4}
                    onChange={(e) =>
                      onUpdateTrackFx(track.id, (p) => ({
                        ...p,
                        analog: {
                          ...p.analog,
                          oversampleFactor: Number(e.target.value) as OversampleFactor,
                        },
                      }))
                    }
                    className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-2 py-1.5"
                  >
                    <option value={1}>1x (Direct)</option>
                    <option value={4}>4x Anti-Alias</option>
                    <option value={8}>8x Ultra Linear</option>
                  </select>
                </div>
              </div>
              <div className="font-mono tabular-nums">
                <div className="flex justify-between text-[#9CA3AF]">
                  <span>Harmonic Drive</span>
                  <span>{Math.round(fx.analog.saturationDrive * 100)}%</span>
                </div>
                <input
                  type="range"
                  aria-label="WDF Harmonic Drive"
                  min={0}
                  max={1}
                  step={0.02}
                  value={fx.analog.saturationDrive}
                  onChange={(e) =>
                    onUpdateTrackFx(track.id, (p) => ({
                      ...p,
                      analog: { ...p.analog, saturationDrive: Number(e.target.value) },
                    }))
                  }
                  className="studio-slider w-full"
                />
              </div>
              <div className="font-mono tabular-nums">
                <div className="flex justify-between text-[#9CA3AF]">
                  <span>Tube / Tape Bias</span>
                  <span>{(fx.analog.bias ?? 0.08).toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  aria-label="Circuit Bias"
                  min={-0.5}
                  max={0.5}
                  step={0.02}
                  value={fx.analog.bias ?? 0.08}
                  onChange={(e) =>
                    onUpdateTrackFx(track.id, (p) => ({
                      ...p,
                      analog: { ...p.analog, bias: Number(e.target.value) },
                    }))
                  }
                  className="studio-slider w-full"
                />
              </div>
            </div>

            {/* Harmonic Exciter */}
            <div className="p-5 bg-[#13161D] border border-white/[0.08] rounded space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-[#F3F4F6]">
                  Harmonic Exciter
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateTrackFx(track.id, (p) => ({
                      ...p,
                      analog: { ...p.analog, exciterEnabled: !p.analog.exciterEnabled },
                    }))
                  }
                  className={`px-2.5 py-1 rounded border font-semibold ${
                    fx.analog.exciterEnabled
                      ? 'bg-amber-500/20 border-amber-500/40 text-[#F59E0B]'
                      : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF]'
                  }`}
                >
                  {fx.analog.exciterEnabled ? 'On' : 'Off'}
                </button>
              </div>
              <div className="font-mono tabular-nums">
                <div className="flex justify-between text-[#9CA3AF]">
                  <span>Air Drive</span>
                  <span>{Math.round(fx.analog.exciterDrive * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={fx.analog.exciterDrive}
                  onChange={(e) =>
                    onUpdateTrackFx(track.id, (p) => ({
                      ...p,
                      analog: { ...p.analog, exciterDrive: Number(e.target.value) },
                    }))
                  }
                  className="studio-slider w-full"
                />
              </div>
            </div>

            {/* Stereo Imager */}
            <div className="p-5 bg-[#13161D] border border-white/[0.08] rounded space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-[#F3F4F6]">
                  Mid-Side Stereo Imager
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateTrackFx(track.id, (p) => ({
                      ...p,
                      analog: { ...p.analog, imagerEnabled: !p.analog.imagerEnabled },
                    }))
                  }
                  className={`px-2.5 py-1 rounded border font-semibold ${
                    fx.analog.imagerEnabled
                      ? 'bg-amber-500/20 border-amber-500/40 text-[#F59E0B]'
                      : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF]'
                  }`}
                >
                  {fx.analog.imagerEnabled ? 'On' : 'Off'}
                </button>
              </div>
              <div className="font-mono tabular-nums">
                <div className="flex justify-between text-[#9CA3AF]">
                  <span>Stereo Width</span>
                  <span>{Math.round(fx.analog.stereoWidth * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.05}
                  value={fx.analog.stereoWidth}
                  onChange={(e) =>
                    onUpdateTrackFx(track.id, (p) => ({
                      ...p,
                      analog: { ...p.analog, stereoWidth: Number(e.target.value) },
                    }))
                  }
                  className="studio-slider w-full"
                />
              </div>
            </div>
          </div>
        )}

        {activeTab === 'phaseTransient' && (
          <div className="max-w-6xl mx-auto space-y-4">
            {dspStatusMsg && (
              <div className="p-2.5 bg-emerald-500/10 border border-emerald-500/30 rounded text-xs text-emerald-300">
                {dspStatusMsg}
              </div>
            )}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Sub-Sample Cross-Correlation Phase Alignment */}
              <div className="p-5 bg-[#13161D] border border-white/[0.08] rounded space-y-4 text-xs">
                <div>
                  <h3 className="font-display text-sm font-semibold text-[#F3F4F6]">
                    Sub-Sample Cross-Correlation Phase Alignment
                  </h3>
                  <p className="text-[#9CA3AF] mt-0.5">
                    Compute normalized cross-correlation lag against a reference mic (e.g., Drum Overhead) and apply sub-sample fractional delay.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="phase-ref-select" className="block text-[#9CA3AF] mb-1">
                      Reference Track
                    </label>
                    <select
                      id="phase-ref-select"
                      value={refTrackId}
                      onChange={(e) => setRefTrackId(e.target.value)}
                      className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-2.5 py-1.5"
                    >
                      {tracks
                        .filter((t) => t.id !== track.id)
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div className="flex items-end">
                    <button
                      type="button"
                      onClick={() => {
                        const refTrack = tracks.find((t) => t.id === refTrackId) ?? tracks[0];
                        const refClip = refTrack?.clips[0];
                        const tgtClip = track.clips[0];
                        const refBuf = refClip ? sources[refClip.sourceId] : undefined;
                        const tgtBuf = tgtClip ? sources[tgtClip.sourceId] : undefined;
                        if (!refBuf || !tgtBuf) {
                          setDspStatusMsg('Both tracks need an active audio clip to analyze cross-correlation.');
                          return;
                        }
                        const res = computeCrossCorrelationAlignment(
                          refBuf.getChannelData(0),
                          tgtBuf.getChannelData(0),
                          refBuf.sampleRate,
                          512
                        );
                        setPhaseReport(res);
                        setDspStatusMsg(
                          `Analyzed "${track.name}" vs "${refTrack.name}": ${res.shiftSamples} samples (${res.delayMs} ms), r=${res.correlationScore}.`
                        );
                      }}
                      className="w-full py-1.5 px-3 font-semibold bg-[#F59E0B] text-[#0E1014] rounded hover:bg-[#FBBF24]"
                    >
                      Analyze Cross-Correlation
                    </button>
                  </div>
                </div>

                <div className="p-3 bg-[#0A0C10] border border-white/[0.08] rounded space-y-1.5 font-mono tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-[#9CA3AF]">Detected Sub-Sample Offset</span>
                    <span className="text-amber-400">
                      {phaseReport ? `${phaseReport.shiftSamples} smp (${phaseReport.delayMs} ms)` : `${(fx.phaseAlign?.delaySamples ?? 0).toFixed(2)} smp`}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#9CA3AF]">Peak Correlation |R(τ)|</span>
                    <span className="text-emerald-400">
                      {phaseReport ? phaseReport.correlationScore.toFixed(3) : '—'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#9CA3AF]">Polarity Recommendation</span>
                    <span className="text-[#D1D5DB]">
                      {phaseReport?.polarityInvertSuggested ? 'Invert 180° (Ø)' : 'Normal (0°)'}
                    </span>
                  </div>
                </div>

                <div className="space-y-2 font-mono tabular-nums">
                  <div className="flex justify-between text-[#9CA3AF]">
                    <span>Manual Sub-Sample Delay</span>
                    <span>{(fx.phaseAlign?.delaySamples ?? 0).toFixed(2)} samples</span>
                  </div>
                  <input
                    type="range"
                    aria-label="Manual Sub-Sample Delay"
                    min={0}
                    max={250}
                    step={0.25}
                    value={fx.phaseAlign?.delaySamples ?? 0}
                    onChange={(e) =>
                      onUpdateTrackFx(track.id, (p) => ({
                        ...p,
                        phaseAlign: { ...p.phaseAlign, delaySamples: Number(e.target.value) },
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </div>

                {phaseReport && (
                  <button
                    type="button"
                    onClick={() => {
                      const compDelay = Math.max(0, -phaseReport.shiftSamples);
                      onUpdateTrackFx(track.id, (p) => ({
                        ...p,
                        phaseAlign: {
                          delaySamples: compDelay,
                          referenceTrackId: refTrackId,
                          lastScore: phaseReport.correlationScore,
                        },
                      }));
                      if (phaseReport.polarityInvertSuggested) {
                        onUpdateTrack(track.id, { phaseInvert: !track.phaseInvert });
                      }
                      setDspStatusMsg(`Applied sub-sample delay (${compDelay.toFixed(2)} smp) to "${track.name}".`);
                    }}
                    className="px-3 py-1.5 font-semibold bg-[#1B212C] border border-sky-500/40 text-sky-300 rounded hover:bg-[#222A38]"
                  >
                    Apply Sub-Sample Phase Lock
                  </button>
                )}
              </div>

              {/* Algorithmic Dynamic Transient Shaper & PSOLA Engine */}
              <div className="p-5 bg-[#13161D] border border-white/[0.08] rounded space-y-4 text-xs">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-display text-sm font-semibold text-[#F3F4F6]">
                      Dynamic Transient Shaper & PSOLA Engine
                    </h3>
                    <p className="text-[#9CA3AF] mt-0.5">
                      Dual-envelope Attack/Sustain shaper + formant-preserving PSOLA time/pitch DSP.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateTrackFx(track.id, (p) => ({
                        ...p,
                        transient: { ...p.transient, enabled: !p.transient?.enabled },
                      }))
                    }
                    className={`px-2.5 py-1 rounded border font-semibold ${
                      fx.transient?.enabled
                        ? 'bg-amber-500/20 border-amber-500/40 text-[#F59E0B]'
                        : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF]'
                    }`}
                  >
                    {fx.transient?.enabled ? 'Active' : 'Bypass'}
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3 font-mono tabular-nums">
                  <div>
                    <div className="flex justify-between text-[#9CA3AF]">
                      <span>Attack Punch</span>
                      <span>{Math.round((fx.transient?.attack ?? 0) * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      aria-label="Transient Attack"
                      min={-1}
                      max={1}
                      step={0.05}
                      value={fx.transient?.attack ?? 0}
                      onChange={(e) =>
                        onUpdateTrackFx(track.id, (p) => ({
                          ...p,
                          transient: { ...p.transient, attack: Number(e.target.value) },
                        }))
                      }
                      className="studio-slider w-full"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-[#9CA3AF]">
                      <span>Sustain Tail</span>
                      <span>{Math.round((fx.transient?.sustain ?? 0) * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      aria-label="Transient Sustain"
                      min={-1}
                      max={1}
                      step={0.05}
                      value={fx.transient?.sustain ?? 0}
                      onChange={(e) =>
                        onUpdateTrackFx(track.id, (p) => ({
                          ...p,
                          transient: { ...p.transient, sustain: Number(e.target.value) },
                        }))
                      }
                      className="studio-slider w-full"
                    />
                  </div>
                </div>

                <div className="pt-3 border-t border-white/[0.08] space-y-3 font-mono tabular-nums">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <div className="flex justify-between text-[#9CA3AF]">
                        <span>PSOLA Stretch</span>
                        <span>{psolaStretch.toFixed(2)}x</span>
                      </div>
                      <input
                        type="range"
                        aria-label="PSOLA Time Stretch"
                        min={0.6}
                        max={1.5}
                        step={0.05}
                        value={psolaStretch}
                        onChange={(e) => setPsolaStretch(Number(e.target.value))}
                        className="studio-slider w-full"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[#9CA3AF]">
                        <span>Pitch Shift</span>
                        <span>{psolaPitch > 0 ? `+${psolaPitch}` : psolaPitch} st</span>
                      </div>
                      <input
                        type="range"
                        aria-label="PSOLA Pitch Shift"
                        min={-7}
                        max={7}
                        step={1}
                        value={psolaPitch}
                        onChange={(e) => setPsolaPitch(Number(e.target.value))}
                        className="studio-slider w-full"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between font-sans">
                    <button
                      type="button"
                      onClick={() => setPreserveFormants((v) => !v)}
                      className={`px-2.5 py-1 rounded border text-xs ${
                        preserveFormants
                          ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-400'
                          : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF]'
                      }`}
                    >
                      Formant Preservation: {preserveFormants ? 'On' : 'Off'}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        const firstClip = track.clips[0];
                        if (!firstClip) {
                          setDspStatusMsg('Selected track has no clips to process.');
                          return;
                        }
                        const buf = sources[firstClip.sourceId];
                        if (!buf) return;
                        const ctx = audioEngine.ensureInitialized({
                          version: '1.0.0',
                          name: 'proc',
                          bpm: 120,
                          timeSignatureNum: 4,
                          timeSignatureDen: 4,
                          loopEnabled: false,
                          loopStartSec: 0,
                          loopEndSec: 16,
                          videoTrack: {
                            enabled: false,
                            visible: false,
                            filename: '',
                            fps: 24,
                            durationSec: 16,
                            offsetSec: 0,
                            videoUrl: null,
                            hitpoints: [],
                          },
                          nodeGraph,
                          vcaGroups: [],
                          tracks,
                          master: {
                            volumeDb: -2,
                            limiterEnabled: true,
                            limiterCeilingDb: -1,
                            dither: 'tpdf',
                            sampleRate: 48000,
                            bitDepth: 24,
                          },
                        });
                        const lShaped = processTransientShaper(
                          buf.getChannelData(0),
                          buf.sampleRate,
                          fx.transient?.attack ?? 0,
                          fx.transient?.sustain ?? 0
                        );
                        const rShaped = processTransientShaper(
                          buf.numberOfChannels > 1 ? buf.getChannelData(1) : buf.getChannelData(0),
                          buf.sampleRate,
                          fx.transient?.attack ?? 0,
                          fx.transient?.sustain ?? 0
                        );
                        const lOut = processPsolaTimeAndPitch(lShaped, psolaStretch, psolaPitch, preserveFormants);
                        const rOut = processPsolaTimeAndPitch(rShaped, psolaStretch, psolaPitch, preserveFormants);
                        const outBuf = ctx.createBuffer(2, lOut.length, buf.sampleRate);
                        outBuf.getChannelData(0).set(lOut);
                        outBuf.getChannelData(1).set(rOut);
                        onReplaceClipBuffer(track.id, firstClip.id, outBuf, '_PSOLA');
                        setDspStatusMsg(`Rendered Transient + PSOLA DSP onto "${firstClip.name}".`);
                      }}
                      className="px-3 py-1.5 font-semibold bg-[#F59E0B] text-[#0E1014] rounded hover:bg-[#FBBF24]"
                    >
                      Render Transient & PSOLA onto Clip
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'tuner' && (
          <ChromaticTunerPanel track={track} sources={sources} />
        )}

        {activeTab === 'advanced' && (
          <AdvancedEffectsPanel
            value={fx.advanced}
            automation={track.fxAutomation ?? {}}
            playheadSec={playheadSec}
            isPlaying={isPlaying}
            realtimeReady={audioEngine.getAdvancedFxRealtimeReady()}
            onAddAutomationPoint={(param, timeSec, value01) => {
              const current = track.fxAutomation ?? {};
              const existing = current[param] ?? [];
              const next = [
                ...existing.filter((point) => Math.abs(point.timeSec - timeSec) > 0.05),
                { id: `afx-${Date.now()}`, timeSec, value: Math.max(0, Math.min(1, value01)) },
              ].sort((a, b) => a.timeSec - b.timeSec);
              onUpdateTrack(track.id, { fxAutomation: { ...current, [param]: next } });
            }}
            onDeleteAutomationPoint={(param, timeSec) => {
              const current = track.fxAutomation ?? {};
              const existing = current[param] ?? [];
              onUpdateTrack(track.id, {
                fxAutomation: {
                  ...current,
                  [param]: existing.filter((point) => Math.abs(point.timeSec - timeSec) > 0.05),
                },
              });
            }}
            onChange={(patch) => onUpdateTrackFx(track.id, (prev) => ({
              ...prev,
              vocal: patch.dePlosiveEnabled === undefined && patch.dePlosiveCutoffHz === undefined
                ? prev.vocal
                : {
                    ...prev.vocal,
                    ...(patch.dePlosiveEnabled === undefined ? {} : { dePlosiveEnabled: patch.dePlosiveEnabled }),
                    ...(patch.dePlosiveCutoffHz === undefined ? {} : { dePlosiveCutoffHz: patch.dePlosiveCutoffHz }),
                  },
              advanced: { ...prev.advanced, ...patch },
            }))}
            onRenderAdvanced={async () => {
              const clip = track.clips.find((item) => item.id === selectedClipId) ?? track.clips[0];
              const buffer = clip ? sources[clip.sourceId] : undefined;
              if (!clip || !buffer) {
                throw new Error('Select a clip with decoded audio before rendering Advanced FX.');
              }
              const output = await renderAdvancedFxBuffer(buffer, fx.advanced, bpm);
              onReplaceClipBuffer(track.id, clip.id, output, '_AdvancedFX');
              setDspStatusMsg(`Rendered Advanced FX chain to ${clip.name}.`);
            }}
            onRenderHarmonizer={() => {
              const clip = track.clips.find((item) => item.id === selectedClipId) ?? track.clips[0];
              const buffer = clip ? sources[clip.sourceId] : undefined;
              if (!clip || !buffer) {
                setDspStatusMsg('Select a clip with decoded audio before rendering a harmony layer.');
                return;
              }
              const harmonyChannels = Array.from({ length: buffer.numberOfChannels }, (_, channel) =>
                processPsolaTimeAndPitch(
                  buffer.getChannelData(channel),
                  1,
                  fx.advanced.harmonizerSemitones,
                  true
                )
              );
              const output = new AudioBuffer({
                numberOfChannels: buffer.numberOfChannels,
                length: buffer.length,
                sampleRate: buffer.sampleRate,
              });
              for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
                const dry = buffer.getChannelData(channel);
                const wet = harmonyChannels[channel];
                const target = output.getChannelData(channel);
                for (let i = 0; i < target.length; i++) {
                  target[i] = Math.max(-1, Math.min(1,
                    (dry[i] * (1 - fx.advanced.harmonizerMix) + (wet[i] ?? 0) * fx.advanced.harmonizerMix) /
                    Math.max(1, fx.advanced.harmonizerMix + (1 - fx.advanced.harmonizerMix))
                  ));
                }
              }
              onReplaceClipBuffer(track.id, clip.id, output, '_Harmony');
              setDspStatusMsg(`Rendered ${fx.advanced.harmonizerSemitones} semitone harmony to ${clip.name}.`);
            }}
          />
        )}
      </div>
    </section>
  );
}
