import { useState } from 'react';
import type { ReactNode } from 'react';
import type { AdvancedFxState, AutomationKeyframe } from '../types/daw';

const AUTOMATION_TARGETS = [
  { key: 'dePlosiveCutoffHz', label: 'De-Plosive · Cutoff', min: 45, max: 220, unit: ' Hz' },
  { key: 'deReverbThresholdDb', label: 'De-Reverb · Threshold', min: -60, max: -18, unit: ' dB' },
  { key: 'vocoderMix', label: 'Vocoder · Mix', min: 0, max: 1, unit: '' },
  { key: 'ringModMix', label: 'Ring Mod · Mix', min: 0, max: 1, unit: '' },
  { key: 'autoPanDepth', label: 'Auto-Pan · Depth', min: 0, max: 1, unit: '' },
  { key: 'tremoloDepth', label: 'Tremolo · Depth', min: 0, max: 1, unit: '' },
  { key: 'bitcrusherBits', label: 'Bitcrusher · Bit Depth', min: 2, max: 16, unit: ' bit' },
  { key: 'envelopeFollowerDepth', label: 'Envelope Follower · Depth', min: 0, max: 1, unit: '' },
  { key: 'subBassMix', label: 'Sub-Bass · Mix', min: 0, max: 0.6, unit: '' },
  { key: 'vocalDoublerMix', label: 'Vocal Doubler · Mix', min: 0, max: 1, unit: '' },
  { key: 'vinylCrackle', label: 'Vinyl · Crackle', min: 0, max: 1, unit: '' },
  { key: 'resonatorMix', label: 'Resonator · Mix', min: 0, max: 1, unit: '' },
  { key: 'envelopeShaperThresholdDb', label: 'Envelope Shaper · Threshold', min: -72, max: -18, unit: ' dB' },
  { key: 'harmonizerMix', label: 'Harmonizer · Mix', min: 0, max: 1, unit: '' },
  { key: 'dynamicEqRangeDb', label: 'Dynamic EQ · Range', min: -18, max: 0, unit: ' dB' },
  { key: 'tubeMix', label: 'Tube · Mix', min: 0, max: 1, unit: '' },
  { key: 'multiTapMix', label: 'Multi-Tap · Mix', min: 0, max: 1, unit: '' },
  { key: 'combFilterMix', label: 'Comb Filter · Mix', min: 0, max: 1, unit: '' },
  { key: 'frequencyShiftMix', label: 'Frequency Shifter · Mix', min: 0, max: 1, unit: '' },
  { key: 'transientModMix', label: 'Transient Modulator · Mix', min: 0, max: 1, unit: '' },
  { key: 'talkboxMix', label: 'Talkbox · Mix', min: 0, max: 1, unit: '' },
  { key: 'ensembleMix', label: 'Ensemble · Mix', min: 0, max: 1, unit: '' },
  { key: 'subBassSynthMix', label: 'Sub-Bass Synth · Level', min: 0, max: 0.6, unit: '' },
  { key: 'transientGateThresholdDb', label: 'Transient Gate · Threshold', min: -60, max: -12, unit: ' dB' },
  { key: 'fdnMix', label: 'Feedback Delay Network · Mix', min: 0, max: 1, unit: '' },
  { key: 'gateExpanderRangeDb', label: 'Gate/Expander · Range', min: 0, max: 60, unit: ' dB' },
  { key: 'deBiggerCutDb', label: 'De-Bigger · Cut', min: 0, max: 18, unit: ' dB' },
  { key: 'autoWahMix', label: 'Auto-Wah · Mix', min: 0, max: 1, unit: '' },
  { key: 'resonantFilterMix', label: 'Resonant Filter · Mix', min: 0, max: 1, unit: '' },
  { key: 'hardTuneMix', label: 'Hard-Tune · Mix', min: 0, max: 1, unit: '' },
  { key: 'midSideWidth', label: 'Mid-Side · Width', min: 0, max: 2, unit: '' },
  { key: 'transientShaperProMix', label: 'Transient Shaper Pro · Mix', min: 0, max: 1, unit: '' },
  { key: 'tapeFlutterMix', label: 'Tape Flutter · Mix', min: 0, max: 1, unit: '' },
  { key: 'subHarmonicAlignMix', label: 'Sub-Harmonic Align · Amount', min: 0, max: 1, unit: '' },
  { key: 'spectralDeClickMix', label: 'De-Click · Repair Mix', min: 0, max: 1, unit: '' },
  { key: 'transientMatrixLowAttack', label: 'Transient Matrix · Low Attack', min: -1, max: 1, unit: '' },
  { key: 'vocalFormantShift', label: 'Vocal Formant · Character', min: -1, max: 1, unit: '' },
  { key: 'ensembleChorusMix', label: 'Ensemble Chorus · Mix', min: 0, max: 1, unit: '' },
  { key: 'binauralAzimuthDeg', label: 'Binaural Panner · Azimuth', min: -180, max: 180, unit: '°' },
  { key: 'transientClipperCeilingDb', label: 'Transient Clipper · Ceiling', min: -12, max: -0.1, unit: ' dBFS' },
  { key: 'resonanceSuppressorRangeDb', label: 'Resonance Suppressor · Max Reduction', min: 0, max: 18, unit: ' dB' },
  { key: 'spectralGateThresholdDb', label: 'Spectral Gate · Threshold', min: -90, max: -12, unit: ' dB' },
  { key: 'phaseRotatorMix', label: 'Phase Rotator · Mix', min: 0, max: 1, unit: '' },
  { key: 'softClipMix', label: 'Soft Saturation · Mix', min: 0, max: 1, unit: '' },
  { key: 'melodyCorrectionMix', label: 'Melody Correction · Mix', min: 0, max: 1, unit: '' },
  { key: 'multiModeFilterEndHz', label: 'Multi-Mode Filter · End Frequency', min: 25, max: 18000, unit: ' Hz' },
  { key: 'harmonicEnhancerAirDb', label: 'Harmonic Enhancer · Air Lift', min: 0, max: 12, unit: ' dB' },
  { key: 'crossfeedAmount', label: 'Headphone Crossfeed · Amount', min: 0, max: 0.7, unit: '' },
  { key: 'dynamicTransientShaperAttack', label: 'Dynamic Transient Shaper · Attack', min: -1, max: 1, unit: '' },
] as const;

interface AdvancedEffectsPanelProps {
  value: AdvancedFxState;
  onChange: (patch: Partial<AdvancedFxState>) => void;
  onRenderHarmonizer: () => void;
  onRenderAdvanced: () => Promise<void>;
  automation: Partial<Record<keyof AdvancedFxState, AutomationKeyframe[]>>;
  playheadSec: number;
  isPlaying: boolean;
  realtimeReady: boolean;
  onAddAutomationPoint: (param: keyof AdvancedFxState, timeSec: number, value01: number) => void;
  onDeleteAutomationPoint: (param: keyof AdvancedFxState, timeSec: number) => void;
}

function Toggle({ value, onChange }: { value: boolean; onChange: (next: boolean) => void }) {
  return (
    <button
      type="button"
      aria-pressed={value}
      onClick={() => onChange(!value)}
      className={`px-2.5 py-1 rounded border text-[11px] font-semibold ${value
        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
        : 'bg-[#0E1014] border-white/[0.1] text-[#9CA3AF]'}`}
    >
      {value ? 'ACTIVE' : 'BYPASS'}
    </button>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  unit = '',
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (next: number) => void;
}) {
  return (
    <label className="block space-y-1.5 text-[11px]">
      <span className="flex items-center justify-between gap-3 text-[#9CA3AF]">
        <span>{label}</span>
        <span className="font-mono tabular-nums text-[#D1D5DB]">{Number(value.toFixed(2))}{unit}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="studio-slider w-full"
      />
    </label>
  );
}

function Card({
  title,
  subtitle,
  enabled,
  onToggle,
  children,
}: {
  title: string;
  subtitle: string;
  enabled: boolean;
  onToggle: (next: boolean) => void;
  children: ReactNode;
}) {
  return (
    <section
      title={subtitle}
      className="studio-panel p-4 space-y-3 min-w-0"
    >
      <div className="flex items-center justify-between gap-3">
        <h3 className="min-w-0 truncate text-sm font-semibold text-[#E8E5D9]">{title}</h3>
        <Toggle value={enabled} onChange={onToggle} />
      </div>
      {children}
    </section>
  );
}

export function AdvancedEffectsPanel({
  value: fx,
  onChange,
  onRenderHarmonizer,
  onRenderAdvanced,
  automation,
  playheadSec,
  isPlaying,
  realtimeReady,
  onAddAutomationPoint,
  onDeleteAutomationPoint,
}: AdvancedEffectsPanelProps) {
  const [renderingHarmony, setRenderingHarmony] = useState(false);
  const [automationParam, setAutomationParam] = useState<keyof AdvancedFxState>('transientClipperThresholdDb');
  const [renderingAdvanced, setRenderingAdvanced] = useState(false);
  const [renderMessage, setRenderMessage] = useState<string | null>(null);

  const renderHarmony = async () => {
    setRenderingHarmony(true);
    try {
      onRenderHarmonizer();
    } finally {
      window.setTimeout(() => setRenderingHarmony(false), 500);
    }
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-4">
      <div className="max-w-7xl mx-auto space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#F3F4F6]">Advanced Creative FX · 48 Processors</h2>
            <p className="text-xs text-[#7D8795] mt-1">
              Expanded studio DSP suite · Track level · Settings are saved inside the project
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-1 rounded bg-[#0E1014] border border-white/[0.08] text-[10px] text-[#9CA3AF]">
              {isPlaying && realtimeReady ? 'LIVE WORKLET ACTIVE' : 'LIVE WORKLET · PLAY TO PREVIEW'}
            </span>
            <button
              type="button"
              disabled={renderingAdvanced}
              onClick={async () => {
                setRenderingAdvanced(true);
                setRenderMessage(null);
                try {
                  await onRenderAdvanced();
                  setRenderMessage('Advanced FX render completed.');
                } catch (error) {
                  setRenderMessage(error instanceof Error ? error.message : 'Render failed.');
                } finally {
                  setRenderingAdvanced(false);
                }
              }}
              className="px-3 py-2 rounded bg-amber-500 text-[#111318] text-xs font-semibold disabled:opacity-50"
            >
              {renderingAdvanced ? 'Rendering selected clip…' : 'Render enabled FX to selected clip'}
            </button>
          </div>
        </div>

        {renderMessage && <p role="status" className="text-xs text-emerald-300">{renderMessage}</p>}
        <section className="rounded-lg border border-sky-500/25 bg-[#111B27] p-4 space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <h3 className="text-sm font-semibold text-[#E5F0FF]">Realtime FX Automation</h3>
              <p className="text-[10px] text-[#8FA7C2] mt-1">Add keyframes at the transport playhead. Values interpolate continuously inside the audio worklet; slider edits update live without restarting playback.</p>
            </div>
            <span className="px-2 py-1 rounded border border-sky-400/20 text-[10px] text-sky-200 font-mono">
              {playheadSec.toFixed(2)} s
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_auto] gap-3 items-end">
            <label className="block text-[11px] text-[#9CA3AF] space-y-1">
              <span className="block">Automated parameter</span>
              <select
                value={automationParam}
                onChange={(e) => setAutomationParam(e.target.value as keyof AdvancedFxState)}
                className="w-full bg-[#0E1014] rounded border border-white/[0.1] px-2 py-2 text-[#E5E7EB]"
              >
                {AUTOMATION_TARGETS.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
              </select>
            </label>
            <button
              type="button"
              onClick={() => {
                const target = AUTOMATION_TARGETS.find((item) => item.key === automationParam)!;
                const current = Number(fx[automationParam] ?? target.min);
                const normalized = Math.max(0, Math.min(1, (current - target.min) / (target.max - target.min)));
                onAddAutomationPoint(automationParam, playheadSec, normalized);
              }}
              className="px-3 py-2 rounded bg-sky-400 text-[#07111C] text-xs font-semibold"
            >
              Add keyframe at playhead
            </button>
          </div>
          <div className="space-y-2">
            {(automation[automationParam] ?? []).slice().sort((a, b) => a.timeSec - b.timeSec).map((point) => {
              const target = AUTOMATION_TARGETS.find((item) => item.key === automationParam)!;
              const actual = target.min + point.value * (target.max - target.min);
              return (
                <div key={point.id} className="grid grid-cols-[72px_minmax(0,1fr)_76px_28px] gap-2 items-center">
                  <span className="text-[10px] font-mono text-[#9CA3AF]">{point.timeSec.toFixed(2)}s</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={point.value}
                    aria-label={target.label + ' automation at ' + point.timeSec.toFixed(2) + ' seconds'}
                    onChange={(e) => onAddAutomationPoint(automationParam, point.timeSec, Number(e.target.value))}
                    className="studio-slider w-full"
                  />
                  <span className="text-[10px] text-right font-mono text-[#D1D5DB]">{Number(actual.toFixed(2))}{target.unit}</span>
                  <button
                    type="button"
                    title="Remove keyframe"
                    aria-label="Remove automation keyframe"
                    onClick={() => onDeleteAutomationPoint(automationParam, point.timeSec)}
                    className="text-[#9CA3AF] hover:text-rose-300"
                  >×</button>
                </div>
              );
            })}
            {(!automation[automationParam] || automation[automationParam]?.length === 0) && (
              <p className="text-[10px] text-[#72849A]">No keyframes for this parameter yet. Move the playhead and add one.</p>
            )}
          </div>
        </section>
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
          <Card title="1 · De-Plosive" subtitle="Low-frequency air bursts from P/B consonants; a variable subsonic/high-pass stage." enabled={fx.dePlosiveEnabled} onToggle={(v) => onChange({ dePlosiveEnabled: v })}>
            <Slider label="High-pass cutoff" value={fx.dePlosiveCutoffHz} min={45} max={220} step={5} unit=" Hz" onChange={(v) => onChange({ dePlosiveCutoffHz: v })} />
          </Card>

          <Card title="2 · De-Reverb / Room Tail Reducer" subtitle="Adaptive downward expansion reduces low-level room tails. It does not perform blind source separation." enabled={fx.deReverbEnabled} onToggle={(v) => onChange({ deReverbEnabled: v })}>
            <Slider label="Gate threshold" value={fx.deReverbThresholdDb} min={-65} max={-12} unit=" dB" onChange={(v) => onChange({ deReverbThresholdDb: v })} />
            <Slider label="Tail reduction" value={fx.deReverbReductionDb} min={0} max={30} unit=" dB" onChange={(v) => onChange({ deReverbReductionDb: v })} />
          </Card>

          <Card title="4 · Vocoder & Talkbox" subtitle="Voice-controlled filterbank driven by an internal oscillator carrier." enabled={fx.vocoderEnabled} onToggle={(v) => onChange({ vocoderEnabled: v })}>
            <div className="grid grid-cols-2 gap-3">
              <label className="text-[11px] text-[#9CA3AF] space-y-1">
                <span className="block">Carrier waveform</span>
                <select value={fx.vocoderCarrier} onChange={(e) => onChange({ vocoderCarrier: e.target.value as AdvancedFxState['vocoderCarrier'] })} className="w-full bg-[#0E1014] rounded border border-white/[0.1] px-2 py-1.5 text-[#E5E7EB]">
                  <option value="sawtooth">Sawtooth</option><option value="square">Square</option>
                </select>
              </label>
              <Slider label="Carrier frequency" value={fx.vocoderFrequencyHz} min={55} max={440} step={1} unit=" Hz" onChange={(v) => onChange({ vocoderFrequencyHz: v })} />
            </div>
            <Slider label="Vocoder wet mix" value={fx.vocoderMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ vocoderMix: v })} />
            <Slider label="Filter bands" value={fx.vocoderBands} min={4} max={16} step={1} onChange={(v) => onChange({ vocoderBands: v })} />
            <div className="flex items-center justify-between border-t border-white/[0.08] pt-3">
              <div>
                <span className="text-xs text-[#D1D5DB]">Talkbox formant layer</span>
                <p className="text-[10px] text-[#7D8795]">Formant emphasis over the carrier voice</p>
              </div>
              <Toggle value={fx.talkboxEnabled} onChange={(v) => onChange({ talkboxEnabled: v })} />
            </div>
            <Slider label="Mouth / vowel position" value={fx.talkboxFormant} min={0} max={1} step={0.01} onChange={(v) => onChange({ talkboxFormant: v })} />
            <Slider label="Talkbox mix" value={fx.talkboxMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ talkboxMix: v })} />
          </Card>

          <Card title="4 · Ring Modulator" subtitle="Multiplies the input by an oscillator for metallic and inharmonic tones." enabled={fx.ringModEnabled} onToggle={(v) => onChange({ ringModEnabled: v })}>
            <Slider label="Modulator frequency" value={fx.ringModFrequencyHz} min={20} max={2000} step={1} unit=" Hz" onChange={(v) => onChange({ ringModFrequencyHz: v })} />
            <Slider label="Wet mix" value={fx.ringModMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ ringModMix: v })} />
          </Card>

          <Card title="5 · Auto-Pan" subtitle="LFO-driven stereo position movement." enabled={fx.autoPanEnabled} onToggle={(v) => onChange({ autoPanEnabled: v })}>
            <Slider label="LFO rate" value={fx.autoPanRateHz} min={0.05} max={8} step={0.05} unit=" Hz" onChange={(v) => onChange({ autoPanRateHz: v })} />
            <Slider label="Pan depth" value={fx.autoPanDepth} min={0} max={1} step={0.01} onChange={(v) => onChange({ autoPanDepth: v })} />
          </Card>

          <Card title="5 · Tremolo" subtitle="LFO-driven amplitude movement, independent of Auto-Pan." enabled={fx.tremoloEnabled} onToggle={(v) => onChange({ tremoloEnabled: v })}>
            <Slider label="Rate" value={fx.tremoloRateHz} min={0.1} max={18} step={0.1} unit=" Hz" onChange={(v) => onChange({ tremoloRateHz: v })} />
            <Slider label="Depth" value={fx.tremoloDepth} min={0} max={1} step={0.01} onChange={(v) => onChange({ tremoloDepth: v })} />
          </Card>

          <Card title="6 · Bitcrusher / Downsampler" subtitle="Offline sample-hold reduction and bit-depth quantization are both applied when rendered." enabled={fx.bitcrusherEnabled} onToggle={(v) => onChange({ bitcrusherEnabled: v })}>
            <Slider label="Bit depth" value={fx.bitcrusherBits} min={2} max={16} step={1} unit=" bit" onChange={(v) => onChange({ bitcrusherBits: v })} />
            <Slider label="Target sample rate" value={fx.bitcrusherSampleRate} min={2000} max={48000} step={250} unit=" Hz" onChange={(v) => onChange({ bitcrusherSampleRate: v })} />
          </Card>

          <Card title="7 · Envelope Follower" subtitle="Tracks the input envelope and provides a smoothed control signal for modulation targets." enabled={fx.envelopeFollowerEnabled} onToggle={(v) => onChange({ envelopeFollowerEnabled: v })}>
            <Slider label="Attack" value={fx.envelopeFollowerAttackMs} min={1} max={150} step={1} unit=" ms" onChange={(v) => onChange({ envelopeFollowerAttackMs: v })} />
            <Slider label="Release" value={fx.envelopeFollowerReleaseMs} min={10} max={1000} step={5} unit=" ms" onChange={(v) => onChange({ envelopeFollowerReleaseMs: v })} />
            <Slider label="Modulation depth" value={fx.envelopeFollowerDepth} min={0} max={1} step={0.01} onChange={(v) => onChange({ envelopeFollowerDepth: v })} />
          </Card>

          <Card title="8 · Sub-Bass Enhancer" subtitle="Adds a controlled low-frequency sine layer, keyed by the track's low-band envelope; not a pitch-tracked octave divider." enabled={fx.subBassEnabled} onToggle={(v) => onChange({ subBassEnabled: v })}>
            <Slider label="Sub oscillator" value={fx.subBassFrequencyHz} min={25} max={90} step={1} unit=" Hz" onChange={(v) => onChange({ subBassFrequencyHz: v })} />
            <Slider label="Sub level" value={fx.subBassMix} min={0} max={0.5} step={0.005} onChange={(v) => onChange({ subBassMix: v })} />
          </Card>

          <Card title="9 · Vocal Doubler / Widener" subtitle="Short modulated delay for a double-tracked impression; does not synthesize a separate harmony line." enabled={fx.vocalDoublerEnabled} onToggle={(v) => onChange({ vocalDoublerEnabled: v })}>
            <Slider label="Delay time" value={fx.vocalDoublerDelayMs} min={8} max={45} step={1} unit=" ms" onChange={(v) => onChange({ vocalDoublerDelayMs: v })} />
            <Slider label="Detune / modulation" value={fx.vocalDoublerDetuneCents} min={0} max={25} step={0.5} unit=" cents" onChange={(v) => onChange({ vocalDoublerDetuneCents: v })} />
            <Slider label="Wet mix" value={fx.vocalDoublerMix} min={0} max={0.8} step={0.01} onChange={(v) => onChange({ vocalDoublerMix: v })} />
          </Card>

          <Card title="10 · Vinyl / Tape Simulation" subtitle="Adds controlled tape-style wow/flutter modulation and low-level record surface texture." enabled={fx.vinylEnabled} onToggle={(v) => onChange({ vinylEnabled: v })}>
            <Slider label="Crackle amount" value={fx.vinylCrackle} min={0} max={1} step={0.01} onChange={(v) => onChange({ vinylCrackle: v })} />
            <Slider label="Wow / flutter" value={fx.vinylWow} min={0} max={1} step={0.01} onChange={(v) => onChange({ vinylWow: v })} />
            <Slider label="Noise floor" value={fx.vinylNoise} min={0} max={0.2} step={0.005} onChange={(v) => onChange({ vinylNoise: v })} />
          </Card>

          <Card title="11 · Resonator" subtitle="Tuned band-pass resonance adds a pitched ring to the source." enabled={fx.resonatorEnabled} onToggle={(v) => onChange({ resonatorEnabled: v })}>
            <Slider label="Resonance frequency" value={fx.resonatorFrequencyHz} min={80} max={12000} step={10} unit=" Hz" onChange={(v) => onChange({ resonatorFrequencyHz: v })} />
            <Slider label="Q" value={fx.resonatorQ} min={0.5} max={24} step={0.1} onChange={(v) => onChange({ resonatorQ: v })} />
            <Slider label="Wet mix" value={fx.resonatorMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ resonatorMix: v })} />
          </Card>

          <Card title="12 · Envelope Shaper / Gate" subtitle="Adaptive downward expansion controls low-level tails; clip-level attack/sustain shaping remains available in Phase & Transients." enabled={fx.envelopeShaperEnabled} onToggle={(v) => onChange({ envelopeShaperEnabled: v })}>
            <Slider label="Gate threshold" value={fx.envelopeShaperThresholdDb} min={-70} max={-12} unit=" dB" onChange={(v) => onChange({ envelopeShaperThresholdDb: v })} />
            <Slider label="Release" value={fx.envelopeShaperReleaseMs} min={10} max={1000} step={5} unit=" ms" onChange={(v) => onChange({ envelopeShaperReleaseMs: v })} />
          </Card>

          <Card title="13 · Harmonizer / Pitch Quantizer" subtitle="Render a pitch-shifted harmony layer into the selected clip using the existing PSOLA-style offline processor." enabled={fx.harmonizerEnabled} onToggle={(v) => onChange({ harmonizerEnabled: v })}>
            <Slider label="Harmony interval" value={fx.harmonizerSemitones} min={-12} max={12} step={1} unit=" semitones" onChange={(v) => onChange({ harmonizerSemitones: v })} />
            <Slider label="Harmony mix" value={fx.harmonizerMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ harmonizerMix: v })} />
            <button type="button" disabled={!fx.harmonizerEnabled || renderingHarmony} onClick={() => void renderHarmony()} className="px-3 py-2 rounded bg-amber-500 text-[#111318] text-xs font-semibold disabled:opacity-40">
              {renderingHarmony ? 'Rendering…' : 'Render harmony to selected clip'}
            </button>
          </Card>

          <Card title="14 · Dynamic EQ" subtitle="A detector follows the selected band energy and dynamically reduces harsh resonances above a threshold." enabled={fx.dynamicEqEnabled} onToggle={(v) => onChange({ dynamicEqEnabled: v })}>
            <Slider label="Detector / EQ frequency" value={fx.dynamicEqFrequencyHz} min={100} max={12000} step={10} unit=" Hz" onChange={(v) => onChange({ dynamicEqFrequencyHz: v })} />
            <Slider label="Threshold" value={fx.dynamicEqThresholdDb} min={-50} max={0} unit=" dB" onChange={(v) => onChange({ dynamicEqThresholdDb: v })} />
            <Slider label="Maximum cut" value={fx.dynamicEqRangeDb} min={-18} max={0} step={0.5} unit=" dB" onChange={(v) => onChange({ dynamicEqRangeDb: v })} />
          </Card>

          <Card title="15 · Tube / Valve Simulator" subtitle="Uses the WDF-inspired asymmetric tube transfer curve already used by the analog stage." enabled={fx.tubeEnabled} onToggle={(v) => onChange({ tubeEnabled: v })}>
            <Slider label="Tube drive" value={fx.tubeDrive} min={0} max={1} step={0.01} onChange={(v) => onChange({ tubeDrive: v })} />
            <Slider label="Wet mix" value={fx.tubeMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ tubeMix: v })} />
          </Card>

          <Card title="16 · Multi-Tap Delay" subtitle="Four tempo-synced taps with shared feedback and return level." enabled={fx.multiTapEnabled} onToggle={(v) => onChange({ multiTapEnabled: v })}>
            <label className="block text-[11px] text-[#9CA3AF] space-y-1">
              <span className="block">Tap grid</span>
              <select value={fx.multiTapDivision} onChange={(e) => onChange({ multiTapDivision: e.target.value as AdvancedFxState['multiTapDivision'] })} className="w-full bg-[#0E1014] rounded border border-white/[0.1] px-2 py-1.5 text-[#E5E7EB]">
                <option value="1/4">Quarter</option><option value="1/8">Eighth</option><option value="1/8D">Dotted eighth</option><option value="1/16">Sixteenth</option>
              </select>
            </label>
            <Slider label="Feedback" value={fx.multiTapFeedback} min={0} max={0.8} step={0.01} onChange={(v) => onChange({ multiTapFeedback: v })} />
            <Slider label="Wet mix" value={fx.multiTapMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ multiTapMix: v })} />
          </Card>
        </div>
        <div className="border-t border-white/[0.08] pt-5 space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-[#F3F4F6]">Expanded DSP Suite · 16 More Effects</h3>
            <p className="text-[10px] text-[#7D8795] mt-1">Offline clip processing. Monophonic pitch tracking works best on an isolated vocal, lead or bass source.</p>
          </div>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
          <Card title="1 · Comb Filter" subtitle="Short self-delay with positive or negative feedback creates hollow, metallic notches and resonances." enabled={fx.combFilterEnabled} onToggle={(v) => onChange({ combFilterEnabled: v })}>
            <Slider label="Delay time" value={fx.combFilterDelayMs} min={0.5} max={24} step={0.1} unit=" ms" onChange={(v) => onChange({ combFilterDelayMs: v })} />
            <Slider label="Feedback" value={fx.combFilterFeedback} min={-0.95} max={0.95} step={0.01} onChange={(v) => onChange({ combFilterFeedback: v })} />
            <Slider label="Mix" value={fx.combFilterMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ combFilterMix: v })} />
          </Card>

          <Card title="2 · Frequency Shifter" subtitle="Hilbert single-sideband shifting moves partials by a fixed number of hertz, unlike musical semitone pitch shifting." enabled={fx.frequencyShifterEnabled} onToggle={(v) => onChange({ frequencyShifterEnabled: v })}>
            <Slider label="Shift amount" value={fx.frequencyShiftHz} min={-1500} max={1500} step={1} unit=" Hz" onChange={(v) => onChange({ frequencyShiftHz: v })} />
            <Slider label="Mix" value={fx.frequencyShiftMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ frequencyShiftMix: v })} />
          </Card>

          <Card title="3 · Transient Modulator / Shaper" subtitle="Dedicated attack and sustain contour with adjustable release, separate from the standard track transient control." enabled={fx.transientModulatorEnabled} onToggle={(v) => onChange({ transientModulatorEnabled: v })}>
            <Slider label="Attack" value={fx.transientModAttack} min={-1} max={1} step={0.01} onChange={(v) => onChange({ transientModAttack: v })} />
            <Slider label="Sustain" value={fx.transientModSustain} min={-1} max={1} step={0.01} onChange={(v) => onChange({ transientModSustain: v })} />
            <Slider label="Release" value={fx.transientModReleaseMs} min={20} max={800} step={5} unit=" ms" onChange={(v) => onChange({ transientModReleaseMs: v })} />
            <Slider label="Mix" value={fx.transientModMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ transientModMix: v })} />
          </Card>

          <Card title="5 · Ensemble / Dimension Chorus" subtitle="Multiple phase-offset modulated delay voices create a broad, smooth chorus field." enabled={fx.ensembleEnabled} onToggle={(v) => onChange({ ensembleEnabled: v })}>
            <Slider label="Voices" value={fx.ensembleVoices} min={2} max={6} step={1} onChange={(v) => onChange({ ensembleVoices: v })} />
            <Slider label="Modulation rate" value={fx.ensembleRateHz} min={0.05} max={3} step={0.01} unit=" Hz" onChange={(v) => onChange({ ensembleRateHz: v })} />
            <Slider label="Delay depth" value={fx.ensembleDepthMs} min={1} max={18} step={0.1} unit=" ms" onChange={(v) => onChange({ ensembleDepthMs: v })} />
            <Slider label="Mix" value={fx.ensembleMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ ensembleMix: v })} />
          </Card>

          <Card title="6 · Sub-Bass Synthesizer" subtitle="Tracks upward zero-crossings of a monophonic source and generates a phase-continuous sub-octave layer." enabled={fx.subBassSynthEnabled} onToggle={(v) => onChange({ subBassSynthEnabled: v })}>
            <Slider label="Minimum tracked note" value={fx.subBassSynthMinHz} min={28} max={100} step={1} unit=" Hz" onChange={(v) => onChange({ subBassSynthMinHz: v })} />
            <Slider label="Tracking smoothness" value={fx.subBassSynthTracking} min={0} max={1} step={0.01} onChange={(v) => onChange({ subBassSynthTracking: v })} />
            <Slider label="Sub level" value={fx.subBassSynthMix} min={0} max={0.6} step={0.01} onChange={(v) => onChange({ subBassSynthMix: v })} />
          </Card>

          <Card title="7 · Transient Gate / Envelope Gate" subtitle="Fast attack detector, hold and release pass drum hits while attenuating the spaces between them." enabled={fx.transientGateEnabled} onToggle={(v) => onChange({ transientGateEnabled: v })}>
            <Slider label="Threshold" value={fx.transientGateThresholdDb} min={-65} max={-6} step={1} unit=" dB" onChange={(v) => onChange({ transientGateThresholdDb: v })} />
            <Slider label="Hold" value={fx.transientGateHoldMs} min={0} max={300} step={1} unit=" ms" onChange={(v) => onChange({ transientGateHoldMs: v })} />
            <Slider label="Release" value={fx.transientGateReleaseMs} min={10} max={800} step={5} unit=" ms" onChange={(v) => onChange({ transientGateReleaseMs: v })} />
          </Card>

          <Card title="8 · Feedback Delay Network" subtitle="Four interconnected delay lines with a Hadamard feedback matrix and damped high-frequency decay." enabled={fx.fdnEnabled} onToggle={(v) => onChange({ fdnEnabled: v })}>
            <Slider label="Room / delay size" value={fx.fdnSizeMs} min={15} max={120} step={1} unit=" ms" onChange={(v) => onChange({ fdnSizeMs: v })} />
            <Slider label="Feedback / decay" value={fx.fdnFeedback} min={0} max={0.88} step={0.01} onChange={(v) => onChange({ fdnFeedback: v })} />
            <Slider label="Damping" value={fx.fdnDampingHz} min={800} max={16000} step={100} unit=" Hz" onChange={(v) => onChange({ fdnDampingHz: v })} />
            <Slider label="Wet mix" value={fx.fdnMix} min={0} max={0.8} step={0.01} onChange={(v) => onChange({ fdnMix: v })} />
          </Card>

          <Card title="9 · Gate / Expander" subtitle="Downward expansion with a configurable ratio and attenuation range for noise-floor control." enabled={fx.gateExpanderEnabled} onToggle={(v) => onChange({ gateExpanderEnabled: v })}>
            <Slider label="Threshold" value={fx.gateExpanderThresholdDb} min={-70} max={-8} step={1} unit=" dB" onChange={(v) => onChange({ gateExpanderThresholdDb: v })} />
            <Slider label="Expansion ratio" value={fx.gateExpanderRatio} min={1} max={12} step={0.1} onChange={(v) => onChange({ gateExpanderRatio: v })} />
            <Slider label="Maximum reduction" value={fx.gateExpanderRangeDb} min={0} max={60} step={1} unit=" dB" onChange={(v) => onChange({ gateExpanderRangeDb: v })} />
            <Slider label="Attack" value={fx.gateExpanderAttackMs} min={0.5} max={80} step={0.5} unit=" ms" onChange={(v) => onChange({ gateExpanderAttackMs: v })} />
            <Slider label="Release" value={fx.gateExpanderReleaseMs} min={10} max={1000} step={5} unit=" ms" onChange={(v) => onChange({ gateExpanderReleaseMs: v })} />
          </Card>

          <Card title="10 · De-Bigger / Low-Frequency Resonator" subtitle="A tunable low-end bell cut tightens boom around the selected bass resonance." enabled={fx.deBiggerEnabled} onToggle={(v) => onChange({ deBiggerEnabled: v })}>
            <Slider label="Focus frequency" value={fx.deBiggerFrequencyHz} min={35} max={260} step={1} unit=" Hz" onChange={(v) => onChange({ deBiggerFrequencyHz: v })} />
            <Slider label="Q / bandwidth" value={fx.deBiggerQ} min={0.5} max={8} step={0.1} onChange={(v) => onChange({ deBiggerQ: v })} />
            <Slider label="Cut amount" value={fx.deBiggerCutDb} min={0} max={12} step={0.1} unit=" dB" onChange={(v) => onChange({ deBiggerCutDb: v })} />
          </Card>

          <Card title="11 · Envelope Filter / Auto-Wah" subtitle="An amplitude follower sweeps a resonant band-pass filter for funk guitar and animated sound design." enabled={fx.autoWahEnabled} onToggle={(v) => onChange({ autoWahEnabled: v })}>
            <Slider label="Sensitivity" value={fx.autoWahSensitivity} min={0.1} max={2} step={0.01} onChange={(v) => onChange({ autoWahSensitivity: v })} />
            <Slider label="Minimum frequency" value={fx.autoWahMinHz} min={100} max={1200} step={10} unit=" Hz" onChange={(v) => onChange({ autoWahMinHz: v })} />
            <Slider label="Maximum frequency" value={fx.autoWahMaxHz} min={800} max={6000} step={25} unit=" Hz" onChange={(v) => onChange({ autoWahMaxHz: v })} />
            <Slider label="Resonance Q" value={fx.autoWahQ} min={0.5} max={12} step={0.1} onChange={(v) => onChange({ autoWahQ: v })} />
            <Slider label="Mix" value={fx.autoWahMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ autoWahMix: v })} />
          </Card>

          <Card title="12 · Resonant Low-Pass / High-Pass" subtitle="Resonance and LFO cutoff movement create DJ sweeps and filter builds." enabled={fx.resonantFilterEnabled} onToggle={(v) => onChange({ resonantFilterEnabled: v })}>
            <label className="block text-[11px] text-[#9CA3AF] space-y-1">
              <span className="block">Filter topology</span>
              <select value={fx.resonantFilterType} onChange={(e) => onChange({ resonantFilterType: e.target.value as AdvancedFxState['resonantFilterType'] })} className="w-full bg-[#0E1014] rounded border border-white/[0.1] px-2 py-1.5 text-[#E5E7EB]">
                <option value="lowpass">Resonant low-pass</option><option value="highpass">Resonant high-pass</option>
              </select>
            </label>
            <Slider label="Cutoff frequency" value={fx.resonantFilterCutoffHz} min={40} max={18000} step={10} unit=" Hz" onChange={(v) => onChange({ resonantFilterCutoffHz: v })} />
            <Slider label="Resonance" value={fx.resonantFilterResonance} min={0.5} max={14} step={0.1} onChange={(v) => onChange({ resonantFilterResonance: v })} />
            <Slider label="Sweep range" value={fx.resonantFilterSweepHz} min={0} max={12000} step={25} unit=" Hz" onChange={(v) => onChange({ resonantFilterSweepHz: v })} />
            <Slider label="LFO rate" value={fx.resonantFilterRateHz} min={0.02} max={8} step={0.02} unit=" Hz" onChange={(v) => onChange({ resonantFilterRateHz: v })} />
            <Slider label="Mix" value={fx.resonantFilterMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ resonantFilterMix: v })} />
          </Card>

          <Card title="13 · Pitch Quantizer / Hard-Tune" subtitle="Monophonic autocorrelation pitch tracking snaps detected notes to the selected key and scale." enabled={fx.hardTuneEnabled} onToggle={(v) => onChange({ hardTuneEnabled: v })}>
            <label className="block text-[11px] text-[#9CA3AF] space-y-1">
              <span className="block">Root key</span>
              <select value={fx.hardTuneKey} onChange={(e) => onChange({ hardTuneKey: e.target.value })} className="w-full bg-[#0E1014] rounded border border-white/[0.1] px-2 py-1.5 text-[#E5E7EB]">
                {['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'].map((key) => <option key={key} value={key}>{key}</option>)}
              </select>
            </label>
            <label className="block text-[11px] text-[#9CA3AF] space-y-1">
              <span className="block">Scale</span>
              <select value={fx.hardTuneScale} onChange={(e) => onChange({ hardTuneScale: e.target.value as AdvancedFxState['hardTuneScale'] })} className="w-full bg-[#0E1014] rounded border border-white/[0.1] px-2 py-1.5 text-[#E5E7EB]">
                {['Major', 'Minor', 'Chromatic', 'Pentatonic'].map((scale) => <option key={scale} value={scale}>{scale}</option>)}
              </select>
            </label>
            <Slider label="Retune speed" value={fx.hardTuneSpeedMs} min={1} max={200} step={1} unit=" ms" onChange={(v) => onChange({ hardTuneSpeedMs: v })} />
            <Slider label="Correction mix" value={fx.hardTuneMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ hardTuneMix: v })} />
          </Card>

          <Card title="14 · Mid-Side Processor" subtitle="Independent mid and side gain controls with side-width management for stereo sources." enabled={fx.midSideProcessorEnabled} onToggle={(v) => onChange({ midSideProcessorEnabled: v })}>
            <Slider label="Mid level" value={fx.midSideMidGainDb} min={-24} max={12} step={0.1} unit=" dB" onChange={(v) => onChange({ midSideMidGainDb: v })} />
            <Slider label="Side level" value={fx.midSideSideGainDb} min={-24} max={12} step={0.1} unit=" dB" onChange={(v) => onChange({ midSideSideGainDb: v })} />
            <Slider label="Side width" value={fx.midSideWidth} min={0} max={2} step={0.01} onChange={(v) => onChange({ midSideWidth: v })} />
          </Card>

          <Card title="15 · Transient Shaper Pro" subtitle="Punch and tail shaping with an independent release contour and wet/dry control." enabled={fx.transientShaperProEnabled} onToggle={(v) => onChange({ transientShaperProEnabled: v })}>
            <Slider label="Attack punch" value={fx.transientShaperProAttack} min={-1} max={1} step={0.01} onChange={(v) => onChange({ transientShaperProAttack: v })} />
            <Slider label="Sustain / tail" value={fx.transientShaperProSustain} min={-1} max={1} step={0.01} onChange={(v) => onChange({ transientShaperProSustain: v })} />
            <Slider label="Release" value={fx.transientShaperProReleaseMs} min={15} max={1000} step={5} unit=" ms" onChange={(v) => onChange({ transientShaperProReleaseMs: v })} />
            <Slider label="Mix" value={fx.transientShaperProMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ transientShaperProMix: v })} />
          </Card>

          <Card title="16 · Tape Hysteresis & Flutter" subtitle="Tape-style magnetic hysteresis saturation combined with wow and flutter modulation." enabled={fx.tapeFlutterEnabled} onToggle={(v) => onChange({ tapeFlutterEnabled: v })}>
            <Slider label="Flutter amount" value={fx.tapeFlutterAmount} min={0} max={1} step={0.01} onChange={(v) => onChange({ tapeFlutterAmount: v })} />
            <Slider label="Flutter rate" value={fx.tapeFlutterRateHz} min={1} max={18} step={0.1} unit=" Hz" onChange={(v) => onChange({ tapeFlutterRateHz: v })} />
            <Slider label="Hysteresis drive" value={fx.tapeHysteresisDrive} min={0} max={0.8} step={0.01} onChange={(v) => onChange({ tapeHysteresisDrive: v })} />
            <Slider label="Mix" value={fx.tapeFlutterMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ tapeFlutterMix: v })} />
          </Card>
          </div>
        </div>

        <div className="border-t border-white/[0.08] pt-5 space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-[#F3F4F6]">Mastering, Restoration & Spatial Suite · 16 New FX</h3>
            <p className="text-[10px] text-[#7D8795] mt-1">
              Offline selected-clip DSP. Binaural panning is an ITD/ILD + head-shadow approximation; vocal formant processing is a formant-color layer, not a full LPC/phase-vocoder editor.
            </p>
          </div>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
            <Card title="1 · Sub-Harmonic Aligner" subtitle="Measures low-band stereo correlation and shifts only the sub component toward a tighter mono-compatible alignment. Stereo sources only." enabled={fx.subHarmonicAlignEnabled} onToggle={(v) => onChange({ subHarmonicAlignEnabled: v })}>
              <Slider label="Low-band focus" value={fx.subHarmonicAlignFrequencyHz} min={45} max={240} step={1} unit=" Hz" onChange={(v) => onChange({ subHarmonicAlignFrequencyHz: v })} />
              <Slider label="Search range" value={fx.subHarmonicAlignMaxDelayMs} min={0.1} max={8} step={0.1} unit=" ms" onChange={(v) => onChange({ subHarmonicAlignMaxDelayMs: v })} />
              <Slider label="Alignment amount" value={fx.subHarmonicAlignMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ subHarmonicAlignMix: v })} />
            </Card>

            <Card title="2 · Spectral De-Clicker & De-Crackler" subtitle="Adaptive short-window impulse repair for vinyl ticks, pops and digital clicks. This is sample-domain offline repair, not FFT spectral interpolation." enabled={fx.spectralDeClickEnabled} onToggle={(v) => onChange({ spectralDeClickEnabled: v })}>
              <Slider label="Detection sensitivity" value={fx.spectralDeClickSensitivity} min={2} max={14} step={0.1} onChange={(v) => onChange({ spectralDeClickSensitivity: v })} />
              <Slider label="Repair window" value={fx.spectralDeClickWindowMs} min={0.2} max={3} step={0.05} unit=" ms" onChange={(v) => onChange({ spectralDeClickWindowMs: v })} />
              <Slider label="Repair mix" value={fx.spectralDeClickMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ spectralDeClickMix: v })} />
            </Card>

            <Card title="3 · Transient Modulator Matrix" subtitle="Independent low, mid and high-band attack/sustain envelopes with adjustable crossovers." enabled={fx.transientMatrixEnabled} onToggle={(v) => onChange({ transientMatrixEnabled: v })}>
              <div className="grid grid-cols-2 gap-3">
                <Slider label="Low attack" value={fx.transientMatrixLowAttack} min={-1} max={1} step={0.01} onChange={(v) => onChange({ transientMatrixLowAttack: v })} />
                <Slider label="Low sustain" value={fx.transientMatrixLowSustain} min={-1} max={1} step={0.01} onChange={(v) => onChange({ transientMatrixLowSustain: v })} />
                <Slider label="Mid attack" value={fx.transientMatrixMidAttack} min={-1} max={1} step={0.01} onChange={(v) => onChange({ transientMatrixMidAttack: v })} />
                <Slider label="Mid sustain" value={fx.transientMatrixMidSustain} min={-1} max={1} step={0.01} onChange={(v) => onChange({ transientMatrixMidSustain: v })} />
                <Slider label="High attack" value={fx.transientMatrixHighAttack} min={-1} max={1} step={0.01} onChange={(v) => onChange({ transientMatrixHighAttack: v })} />
                <Slider label="High sustain" value={fx.transientMatrixHighSustain} min={-1} max={1} step={0.01} onChange={(v) => onChange({ transientMatrixHighSustain: v })} />
              </div>
              <Slider label="Low crossover" value={fx.transientMatrixLowCrossoverHz} min={80} max={500} step={5} unit=" Hz" onChange={(v) => onChange({ transientMatrixLowCrossoverHz: v })} />
              <Slider label="High crossover" value={fx.transientMatrixHighCrossoverHz} min={1200} max={10000} step={50} unit=" Hz" onChange={(v) => onChange({ transientMatrixHighCrossoverHz: v })} />
            </Card>

            <Card title="4 · Vocal Formant Shifter" subtitle="Moves three vocal-formant emphasis regions while leaving the fundamental pitch track unchanged; useful for character/timbre shaping." enabled={fx.vocalFormantEnabled} onToggle={(v) => onChange({ vocalFormantEnabled: v })}>
              <Slider label="Formant character" value={fx.vocalFormantShift} min={-1} max={1} step={0.01} onChange={(v) => onChange({ vocalFormantShift: v })} />
              <Slider label="Blend" value={fx.vocalFormantMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ vocalFormantMix: v })} />
            </Card>

            <Card title="5 · Ensemble & Chorus Modulator" subtitle="Independent multi-voice modulated delay bank for organic width and motion." enabled={fx.ensembleChorusEnabled} onToggle={(v) => onChange({ ensembleChorusEnabled: v })}>
              <Slider label="Voices" value={fx.ensembleChorusVoices} min={2} max={8} step={1} onChange={(v) => onChange({ ensembleChorusVoices: v })} />
              <Slider label="Rate" value={fx.ensembleChorusRateHz} min={0.03} max={4} step={0.01} unit=" Hz" onChange={(v) => onChange({ ensembleChorusRateHz: v })} />
              <Slider label="Depth" value={fx.ensembleChorusDepthMs} min={1} max={22} step={0.1} unit=" ms" onChange={(v) => onChange({ ensembleChorusDepthMs: v })} />
              <Slider label="Mix" value={fx.ensembleChorusMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ ensembleChorusMix: v })} />
            </Card>

            <Card title="6 · Binaural / 360° Spatial Panner" subtitle="Virtual azimuth/elevation, interaural time and level differences, distance gain and far-ear filtering. Stereo binaural approximation; not a full-order Ambisonics encoder." enabled={fx.binauralPannerEnabled} onToggle={(v) => onChange({ binauralPannerEnabled: v })}>
              <Slider label="Azimuth" value={fx.binauralAzimuthDeg} min={-180} max={180} step={1} unit="°" onChange={(v) => onChange({ binauralAzimuthDeg: v })} />
              <Slider label="Elevation" value={fx.binauralElevationDeg} min={-90} max={90} step={1} unit="°" onChange={(v) => onChange({ binauralElevationDeg: v })} />
              <Slider label="Distance" value={fx.binauralDistanceM} min={0.5} max={20} step={0.1} unit=" m" onChange={(v) => onChange({ binauralDistanceM: v })} />
              <Slider label="Stereo width" value={fx.binauralWidth} min={0} max={2} step={0.01} onChange={(v) => onChange({ binauralWidth: v })} />
              <Slider label="Mix" value={fx.binauralMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ binauralMix: v })} />
            </Card>

            <Card title="7 · Transient Clipper / Peak Limiter" subtitle="Soft-knee peak trimming to make short transients fit the headroom ceiling with less broadband gain reduction." enabled={fx.transientClipperEnabled} onToggle={(v) => onChange({ transientClipperEnabled: v })}>
              <Slider label="Start threshold" value={fx.transientClipperThresholdDb} min={-18} max={0} step={0.1} unit=" dBFS" onChange={(v) => onChange({ transientClipperThresholdDb: v })} />
              <Slider label="Peak ceiling" value={fx.transientClipperCeilingDb} min={-12} max={-0.1} step={0.1} unit=" dBFS" onChange={(v) => onChange({ transientClipperCeilingDb: v })} />
              <Slider label="Clip amount" value={fx.transientClipperMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ transientClipperMix: v })} />
            </Card>

            <Card title="8 · Dynamic Resonance Suppressor" subtitle="Detects excess energy around nine resonant center frequencies and applies bounded dynamic attenuation during offline render." enabled={fx.resonanceSuppressorEnabled} onToggle={(v) => onChange({ resonanceSuppressorEnabled: v })}>
              <Slider label="Sensitivity" value={fx.resonanceSuppressorSensitivity} min={0.05} max={1} step={0.01} onChange={(v) => onChange({ resonanceSuppressorSensitivity: v })} />
              <Slider label="Maximum reduction" value={fx.resonanceSuppressorRangeDb} min={0} max={18} step={0.1} unit=" dB" onChange={(v) => onChange({ resonanceSuppressorRangeDb: v })} />
              <Slider label="Release" value={fx.resonanceSuppressorReleaseMs} min={20} max={800} step={5} unit=" ms" onChange={(v) => onChange({ resonanceSuppressorReleaseMs: v })} />
            </Card>

            <Card title="9 · Spectral Gate" subtitle="Four broad frequency regions use separate envelope gates and a frequency-selective noise floor." enabled={fx.spectralGateEnabled} onToggle={(v) => onChange({ spectralGateEnabled: v })}>
              <Slider label="Threshold" value={fx.spectralGateThresholdDb} min={-90} max={-12} step={1} unit=" dBFS" onChange={(v) => onChange({ spectralGateThresholdDb: v })} />
              <Slider label="Below-threshold reduction" value={fx.spectralGateReductionDb} min={0} max={60} step={1} unit=" dB" onChange={(v) => onChange({ spectralGateReductionDb: v })} />
              <Slider label="Attack" value={fx.spectralGateAttackMs} min={1} max={80} step={1} unit=" ms" onChange={(v) => onChange({ spectralGateAttackMs: v })} />
              <Slider label="Release" value={fx.spectralGateReleaseMs} min={10} max={1000} step={5} unit=" ms" onChange={(v) => onChange({ spectralGateReleaseMs: v })} />
            </Card>

            <Card title="10 · Phase Rotator" subtitle="Cascaded all-pass stages rotate waveform phase around a selected pivot without changing the static frequency magnitude response." enabled={fx.phaseRotatorEnabled} onToggle={(v) => onChange({ phaseRotatorEnabled: v })}>
              <Slider label="Pivot frequency" value={fx.phaseRotatorFrequencyHz} min={25} max={2000} step={1} unit=" Hz" onChange={(v) => onChange({ phaseRotatorFrequencyHz: v })} />
              <Slider label="All-pass stages" value={fx.phaseRotatorStages} min={1} max={8} step={1} onChange={(v) => onChange({ phaseRotatorStages: v })} />
              <Slider label="Mix" value={fx.phaseRotatorMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ phaseRotatorMix: v })} />
            </Card>

            <Card title="11 · Transient Clipper & Soft Saturation" subtitle="Threshold-aware soft saturation for drum and percussion peaks; increases harmonic density while controlling sharp excursions." enabled={fx.softClipSaturationEnabled} onToggle={(v) => onChange({ softClipSaturationEnabled: v })}>
              <Slider label="Soft threshold" value={fx.softClipThresholdDb} min={-18} max={0} step={0.1} unit=" dBFS" onChange={(v) => onChange({ softClipThresholdDb: v })} />
              <Slider label="Drive" value={fx.softClipDrive} min={0.1} max={6} step={0.05} onChange={(v) => onChange({ softClipDrive: v })} />
              <Slider label="Saturation mix" value={fx.softClipMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ softClipMix: v })} />
            </Card>

            <Card title="12 · Vocal Tuning & Melody Correction" subtitle="Scale-aware monophonic correction plus an editable 8-region pitch contour. This is a compact pitch lane, not a full note-separation/Melodyne editor." enabled={fx.melodyCorrectionEnabled} onToggle={(v) => onChange({ melodyCorrectionEnabled: v })}>
              <div className="grid grid-cols-2 gap-3">
                <label className="block text-[11px] text-[#9CA3AF] space-y-1">
                  <span className="block">Key</span>
                  <select value={fx.melodyCorrectionKey} onChange={(e) => onChange({ melodyCorrectionKey: e.target.value })} className="w-full bg-[#0E1014] rounded border border-white/[0.1] px-2 py-1.5 text-[#E5E7EB]">
                    {['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'].map((key) => <option key={key} value={key}>{key}</option>)}
                  </select>
                </label>
                <label className="block text-[11px] text-[#9CA3AF] space-y-1">
                  <span className="block">Scale</span>
                  <select value={fx.melodyCorrectionScale} onChange={(e) => onChange({ melodyCorrectionScale: e.target.value as AdvancedFxState['melodyCorrectionScale'] })} className="w-full bg-[#0E1014] rounded border border-white/[0.1] px-2 py-1.5 text-[#E5E7EB]">
                    {['Major','Minor','Chromatic','Pentatonic'].map((scale) => <option key={scale} value={scale}>{scale}</option>)}
                  </select>
                </label>
              </div>
              <Slider label="Retune speed" value={fx.melodyCorrectionSpeedMs} min={1} max={200} step={1} unit=" ms" onChange={(v) => onChange({ melodyCorrectionSpeedMs: v })} />
              <Slider label="Correction amount" value={fx.melodyCorrectionMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ melodyCorrectionMix: v })} />
              <div className="rounded-md border border-white/[0.08] bg-[#0E1014] p-3">
                <div className="flex justify-between text-[10px] text-[#9CA3AF] mb-2"><span>Pitch curve · clip regions 1–8</span><span>±100 cents</span></div>
                <div className="grid grid-cols-8 gap-2 items-end">
                  {Array.from({ length: 8 }, (_, index) => (
                    <label key={index} className="min-w-0 flex flex-col items-center gap-1">
                      <span className="text-[9px] text-[#D1D5DB] font-mono">{Math.round(fx.melodyPitchOffsetsCents?.[index] ?? 0)}</span>
                      <input
                        aria-label={"Melody pitch region " + (index + 1)}
                        type="range"
                        min={-100}
                        max={100}
                        step={5}
                        value={fx.melodyPitchOffsetsCents?.[index] ?? 0}
                        onChange={(e) => {
                          const offsets = Array.from({ length: 8 }, (_, i) => fx.melodyPitchOffsetsCents?.[i] ?? 0);
                          offsets[index] = Number(e.target.value);
                          onChange({ melodyPitchOffsetsCents: offsets });
                        }}
                        className="studio-slider w-full"
                      />
                      <span className="text-[9px] text-[#7D8795]">{index + 1}</span>
                    </label>
                  ))}
                </div>
              </div>
            </Card>

            <Card title="13 · Multi-Mode Filter Sweep" subtitle="Tempo-independent cyclic low-pass, high-pass or band-pass sweep with log-frequency movement." enabled={fx.multiModeFilterSweepEnabled} onToggle={(v) => onChange({ multiModeFilterSweepEnabled: v })}>
              <label className="block text-[11px] text-[#9CA3AF] space-y-1">
                <span className="block">Filter mode</span>
                <select value={fx.multiModeFilterType} onChange={(e) => onChange({ multiModeFilterType: e.target.value as AdvancedFxState['multiModeFilterType'] })} className="w-full bg-[#0E1014] rounded border border-white/[0.1] px-2 py-1.5 text-[#E5E7EB]">
                  <option value="lowpass">Low-pass</option><option value="highpass">High-pass</option><option value="bandpass">Band-pass</option>
                </select>
              </label>
              <Slider label="Start cutoff" value={fx.multiModeFilterStartHz} min={25} max={18000} step={5} unit=" Hz" onChange={(v) => onChange({ multiModeFilterStartHz: v })} />
              <Slider label="End cutoff" value={fx.multiModeFilterEndHz} min={25} max={18000} step={5} unit=" Hz" onChange={(v) => onChange({ multiModeFilterEndHz: v })} />
              <Slider label="Sweep rate" value={fx.multiModeFilterRateHz} min={0.01} max={8} step={0.01} unit=" Hz" onChange={(v) => onChange({ multiModeFilterRateHz: v })} />
              <Slider label="Resonance" value={fx.multiModeFilterResonance} min={0.3} max={12} step={0.1} onChange={(v) => onChange({ multiModeFilterResonance: v })} />
              <Slider label="Mix" value={fx.multiModeFilterMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ multiModeFilterMix: v })} />
            </Card>

            <Card title="14 · Harmonic Enhancer & Air Band" subtitle="Adds upper-harmonic density to the high band and an adjustable high-frequency air lift." enabled={fx.harmonicEnhancerEnabled} onToggle={(v) => onChange({ harmonicEnhancerEnabled: v })}>
              <Slider label="Harmonic drive" value={fx.harmonicEnhancerDrive} min={0} max={2} step={0.01} onChange={(v) => onChange({ harmonicEnhancerDrive: v })} />
              <Slider label="Air lift" value={fx.harmonicEnhancerAirDb} min={0} max={12} step={0.1} unit=" dB" onChange={(v) => onChange({ harmonicEnhancerAirDb: v })} />
              <Slider label="Crossover" value={fx.harmonicEnhancerCrossoverHz} min={1500} max={12000} step={50} unit=" Hz" onChange={(v) => onChange({ harmonicEnhancerCrossoverHz: v })} />
              <Slider label="Mix" value={fx.harmonicEnhancerMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ harmonicEnhancerMix: v })} />
            </Card>

            <Card title="15 · Headphone Crossfeed" subtitle="Blends a filtered, slightly delayed portion of the opposite stereo channel to soften hard-panned headphone imaging." enabled={fx.crossfeedEnabled} onToggle={(v) => onChange({ crossfeedEnabled: v })}>
              <Slider label="Crossfeed amount" value={fx.crossfeedAmount} min={0} max={0.7} step={0.01} onChange={(v) => onChange({ crossfeedAmount: v })} />
              <Slider label="Low-pass cutoff" value={fx.crossfeedCutoffHz} min={150} max={1800} step={10} unit=" Hz" onChange={(v) => onChange({ crossfeedCutoffHz: v })} />
              <Slider label="Interaural delay" value={fx.crossfeedDelayMs} min={0} max={1} step={0.01} unit=" ms" onChange={(v) => onChange({ crossfeedDelayMs: v })} />
            </Card>

            <Card title="16 · Dynamic Transient Shaper" subtitle="Adapts attack/sustain gain from the incoming envelope and smooths its response according to sensitivity." enabled={fx.dynamicTransientShaperEnabled} onToggle={(v) => onChange({ dynamicTransientShaperEnabled: v })}>
              <Slider label="Envelope sensitivity" value={fx.dynamicTransientShaperSensitivity} min={0.05} max={1} step={0.01} onChange={(v) => onChange({ dynamicTransientShaperSensitivity: v })} />
              <Slider label="Attack" value={fx.dynamicTransientShaperAttack} min={-1} max={1} step={0.01} onChange={(v) => onChange({ dynamicTransientShaperAttack: v })} />
              <Slider label="Sustain" value={fx.dynamicTransientShaperSustain} min={-1} max={1} step={0.01} onChange={(v) => onChange({ dynamicTransientShaperSustain: v })} />
              <Slider label="Mix" value={fx.dynamicTransientShaperMix} min={0} max={1} step={0.01} onChange={(v) => onChange({ dynamicTransientShaperMix: v })} />
            </Card>
          </div>
        </div>

        <p className="text-[10px] text-[#768293] leading-relaxed">
          All 48 Advanced FX are routed through the realtime track worklet during playback and remain available in offline selected-clip rendering. Automation keyframes are saved with the track and interpolated against the transport clock.
        </p>
      </div>
    </div>
  );
}
