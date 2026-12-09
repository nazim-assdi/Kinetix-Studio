import type { AdvancedFxState } from '../types/daw';

type NumericAdvancedKey = {
  [Key in keyof AdvancedFxState]: AdvancedFxState[Key] extends number ? Key : never;
}[keyof AdvancedFxState];

type BooleanAdvancedKey = {
  [Key in keyof AdvancedFxState]: AdvancedFxState[Key] extends boolean ? Key : never;
}[keyof AdvancedFxState];

interface VoiceToneSliderSpec {
  key: NumericAdvancedKey;
  label: string;
  min: number;
  max: number;
  step: number;
  unit?: string;
}

interface VoiceToneEffectSpec {
  id: string;
  title: string;
  subtitle: string;
  enabledKey: BooleanAdvancedKey;
  controls: VoiceToneSliderSpec[];
}

interface VoiceToneStudioProps {
  fx: AdvancedFxState;
  onChange: (patch: Partial<AdvancedFxState>) => void;
  isPlaying: boolean;
}

const VOICE_TONE_EFFECTS: VoiceToneEffectSpec[] = [
  {
    id: 'sub-body',
    title: '01 · Chest & Low Body',
    subtitle: 'Adds controlled low-frequency weight for a fuller voice.',
    enabledKey: 'subBassEnabled',
    controls: [
      { key: 'subBassMix', label: 'Body amount', min: 0, max: 0.6, step: 0.01 },
      { key: 'subBassFrequencyHz', label: 'Body focus', min: 35, max: 120, step: 1, unit: ' Hz' },
    ],
  },
  {
    id: 'sub-harmonic',
    title: '02 · Sub-Harmonic Voice',
    subtitle: 'Creates a restrained low harmonic foundation.',
    enabledKey: 'subBassSynthEnabled',
    controls: [
      { key: 'subBassSynthMix', label: 'Harmonic level', min: 0, max: 0.6, step: 0.01 },
      { key: 'subBassSynthMinHz', label: 'Tracking floor', min: 28, max: 100, step: 1, unit: ' Hz' },
    ],
  },
  {
    id: 'chest-resonance',
    title: '03 · Chest Resonator',
    subtitle: 'Adds a focused chest resonance; use small amounts.',
    enabledKey: 'resonatorEnabled',
    controls: [
      { key: 'resonatorMix', label: 'Resonance mix', min: 0, max: 0.8, step: 0.01 },
      { key: 'resonatorFrequencyHz', label: 'Resonance', min: 80, max: 1800, step: 1, unit: ' Hz' },
    ],
  },
  {
    id: 'formant',
    title: '04 · Vocal Formant',
    subtitle: 'Shifts vocal tone colour without changing clip timing.',
    enabledKey: 'vocalFormantEnabled',
    controls: [
      { key: 'vocalFormantShift', label: 'Formant character', min: -1, max: 1, step: 0.01 },
      { key: 'vocalFormantMix', label: 'Formant blend', min: 0, max: 1, step: 0.01 },
    ],
  },
  {
    id: 'doubler',
    title: '05 · Vocal Doubler',
    subtitle: 'Adds a subtle doubled layer for thickness and width.',
    enabledKey: 'vocalDoublerEnabled',
    controls: [
      { key: 'vocalDoublerMix', label: 'Doubler blend', min: 0, max: 0.7, step: 0.01 },
      { key: 'vocalDoublerDelayMs', label: 'Double delay', min: 8, max: 40, step: 0.5, unit: ' ms' },
    ],
  },
  {
    id: 'harmonizer',
    title: '06 · Harmonic Layer',
    subtitle: 'Blends a pitch-shifted layer beneath or above the lead.',
    enabledKey: 'harmonizerEnabled',
    controls: [
      { key: 'harmonizerSemitones', label: 'Interval', min: -12, max: 12, step: 1, unit: ' st' },
      { key: 'harmonizerMix', label: 'Layer blend', min: 0, max: 0.6, step: 0.01 },
    ],
  },
  {
    id: 'ensemble',
    title: '07 · Ensemble Thickener',
    subtitle: 'Creates a wider multi-voice texture around the centre.',
    enabledKey: 'ensembleEnabled',
    controls: [
      { key: 'ensembleMix', label: 'Ensemble amount', min: 0, max: 0.6, step: 0.01 },
      { key: 'ensembleVoices', label: 'Voices', min: 2, max: 8, step: 1 },
    ],
  },
  {
    id: 'chorus',
    title: '08 · Micro Chorus',
    subtitle: 'Adds gentle movement to a thin or static vocal.',
    enabledKey: 'ensembleChorusEnabled',
    controls: [
      { key: 'ensembleChorusMix', label: 'Chorus blend', min: 0, max: 0.6, step: 0.01 },
      { key: 'ensembleChorusRateHz', label: 'Rate', min: 0.1, max: 2.5, step: 0.05, unit: ' Hz' },
    ],
  },
  {
    id: 'tube',
    title: '09 · Tube Warmth',
    subtitle: 'Adds soft nonlinear harmonics for a denser midrange.',
    enabledKey: 'tubeEnabled',
    controls: [
      { key: 'tubeDrive', label: 'Drive', min: 0, max: 0.8, step: 0.01 },
      { key: 'tubeMix', label: 'Tube blend', min: 0, max: 0.7, step: 0.01 },
    ],
  },
  {
    id: 'harmonic-enhancer',
    title: '10 · Harmonic Enhancer',
    subtitle: 'Adds upper harmonics and controllable air without a large EQ boost.',
    enabledKey: 'harmonicEnhancerEnabled',
    controls: [
      { key: 'harmonicEnhancerMix', label: 'Enhancer blend', min: 0, max: 0.8, step: 0.01 },
      { key: 'harmonicEnhancerAirDb', label: 'Air lift', min: 0, max: 8, step: 0.1, unit: ' dB' },
    ],
  },
  {
    id: 'dynamic-eq',
    title: '11 · Dynamic Body EQ',
    subtitle: 'Controls a moving frequency area to keep the voice balanced.',
    enabledKey: 'dynamicEqEnabled',
    controls: [
      { key: 'dynamicEqFrequencyHz', label: 'Target frequency', min: 120, max: 7000, step: 10, unit: ' Hz' },
      { key: 'dynamicEqRangeDb', label: 'Dynamic range', min: -18, max: 0, step: 0.5, unit: ' dB' },
    ],
  },
  {
    id: 'de-bigger',
    title: '12 · Boxiness & Mud Cut',
    subtitle: 'Reduces boxy low-mids so added body does not become muddy.',
    enabledKey: 'deBiggerEnabled',
    controls: [
      { key: 'deBiggerFrequencyHz', label: 'Cut frequency', min: 50, max: 1100, step: 5, unit: ' Hz' },
      { key: 'deBiggerCutDb', label: 'Cut amount', min: 0, max: 12, step: 0.25, unit: ' dB' },
    ],
  },
  {
    id: 'resonance',
    title: '13 · Resonance Tamer',
    subtitle: 'Smooths sharp resonances that make a voice sound harsh.',
    enabledKey: 'resonanceSuppressorEnabled',
    controls: [
      { key: 'resonanceSuppressorSensitivity', label: 'Sensitivity', min: 0, max: 1, step: 0.01 },
      { key: 'resonanceSuppressorRangeDb', label: 'Maximum reduction', min: 0, max: 12, step: 0.25, unit: ' dB' },
    ],
  },
  {
    id: 'soft-clip',
    title: '14 · Soft Saturation',
    subtitle: 'Gently rounds peaks to make vocal density feel more consistent.',
    enabledKey: 'softClipSaturationEnabled',
    controls: [
      { key: 'softClipDrive', label: 'Drive', min: 1, max: 7, step: 0.1 },
      { key: 'softClipMix', label: 'Saturation blend', min: 0, max: 0.7, step: 0.01 },
    ],
  },
  {
    id: 'sub-align',
    title: '15 · Low-End Alignment',
    subtitle: 'Aligns the low harmonic area to keep added weight controlled.',
    enabledKey: 'subHarmonicAlignEnabled',
    controls: [
      { key: 'subHarmonicAlignFrequencyHz', label: 'Alignment frequency', min: 35, max: 150, step: 1, unit: ' Hz' },
      { key: 'subHarmonicAlignMix', label: 'Alignment amount', min: 0, max: 1, step: 0.01 },
    ],
  },
  {
    id: 'talkbox',
    title: '16 · Formant Colour',
    subtitle: 'Adds a subtle vowel-shaped character layer.',
    enabledKey: 'talkboxEnabled',
    controls: [
      { key: 'talkboxFormant', label: 'Formant colour', min: 0, max: 1, step: 0.01 },
      { key: 'talkboxMix', label: 'Colour blend', min: 0, max: 0.5, step: 0.01 },
    ],
  },
  {
    id: 'de-plosive',
    title: '17 · Plosive Control',
    subtitle: 'Tames excessive P and B bursts without removing all vocal low end.',
    enabledKey: 'dePlosiveEnabled',
    controls: [
      { key: 'dePlosiveCutoffHz', label: 'Low-cut focus', min: 45, max: 220, step: 1, unit: ' Hz' },
    ],
  },
  {
    id: 'de-reverb',
    title: '18 · Room Tail Reducer',
    subtitle: 'Reduces unwanted room/reverb tail on close-miked voice.',
    enabledKey: 'deReverbEnabled',
    controls: [
      { key: 'deReverbThresholdDb', label: 'Detection threshold', min: -60, max: -18, step: 1, unit: ' dB' },
      { key: 'deReverbReductionDb', label: 'Tail reduction', min: 0, max: 24, step: 0.5, unit: ' dB' },
    ],
  },
  {
    id: 'hard-tune',
    title: '19 · Pitch Stabilizer',
    subtitle: 'Provides fast monophonic pitch correction for sustained notes.',
    enabledKey: 'hardTuneEnabled',
    controls: [
      { key: 'hardTuneSpeedMs', label: 'Correction speed', min: 1, max: 120, step: 1, unit: ' ms' },
      { key: 'hardTuneMix', label: 'Correction blend', min: 0, max: 1, step: 0.01 },
    ],
  },
  {
    id: 'melody-correction',
    title: '20 · Melody Correction',
    subtitle: 'Adds gentle note-centering for a clean, stable lead vocal.',
    enabledKey: 'melodyCorrectionEnabled',
    controls: [
      { key: 'melodyCorrectionSpeedMs', label: 'Correction speed', min: 1, max: 120, step: 1, unit: ' ms' },
      { key: 'melodyCorrectionMix', label: 'Correction blend', min: 0, max: 1, step: 0.01 },
    ],
  },
];

function formatValue(value: number, unit = ''): string {
  const rounded = Number(value.toFixed(2));
  return `${rounded}${unit}`;
}

const VOICE_TONE_GROUPS = [
  { id: 'body', title: 'Body & Formant', start: 0, end: 5 },
  { id: 'width', title: 'Width & Harmonics', start: 5, end: 10 },
  { id: 'tone', title: 'Tone Control', start: 10, end: 16 },
  { id: 'finish', title: 'Cleanup & Pitch', start: 16, end: 20 },
] as const;

export function VoiceToneStudio({ fx, onChange, isPlaying }: VoiceToneStudioProps) {
  const enabledCount = VOICE_TONE_EFFECTS.filter((effect) =>
    Boolean(fx[effect.enabledKey] as boolean)
  ).length;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-5">
      <div className="mx-auto max-w-[1600px] space-y-6">
        <header className="studio-module-heading">
          <div className="min-w-0">
            <span className="studio-eyebrow">VOCAL PROCESSING</span>
            <h2 className="mt-1 font-display text-lg font-semibold text-[#E8E5D9]">
              Voice Tone Studio
            </h2>
            <p className="mt-1 text-xs text-[#B8B7AA]">
              Shape vocal weight, presence and width with 20 track-level processors
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="studio-metric-chip">{enabledCount} / 20 ACTIVE</span>
            <span className={`studio-state-chip ${isPlaying ? 'is-live' : ''}`}>
              <span className="studio-state-dot" />
              {isPlaying ? 'LIVE' : 'READY'}
            </span>
          </div>
        </header>

        {VOICE_TONE_GROUPS.map((group, groupIndex) => {
          const effects = VOICE_TONE_EFFECTS.slice(group.start, group.end);
          return (
            <section key={group.id} className="space-y-3">
              <div className="studio-section-heading">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="studio-section-index">{String(groupIndex + 1).padStart(2, '0')}</span>
                  <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-[#E8E5D9]">
                    {group.title}
                  </h3>
                </div>
                <span className="text-[10px] font-medium tracking-[0.1em] text-[#96988C]">
                  {effects.length} PROCESSORS
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5">
                {effects.map((effect) => {
                  const enabled = Boolean(fx[effect.enabledKey] as boolean);
                  return (
                    <section
                      key={effect.id}
                      title={effect.subtitle}
                      className={`studio-panel min-w-0 p-3.5 transition-colors ${enabled ? 'is-active' : ''}`}
                    >
                      <div className="mb-3 flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span className="studio-eyebrow text-[9px]">
                            {String(VOICE_TONE_EFFECTS.indexOf(effect) + 1).padStart(2, '0')} / PROCESSOR
                          </span>
                          <h4 className="mt-1 truncate text-[13px] font-semibold text-[#E8E5D9]">
                            {effect.title.replace(/^\d+ · /, '')}
                          </h4>
                        </div>
                        <button
                          type="button"
                          aria-label={`${enabled ? 'Bypass' : 'Enable'} ${effect.title}`}
                          aria-pressed={enabled}
                          onClick={() =>
                            onChange({ [effect.enabledKey]: !enabled } as Partial<AdvancedFxState>)
                          }
                          className={`studio-toggle shrink-0 ${enabled ? 'is-on' : ''}`}
                        >
                          {enabled ? 'ON' : 'OFF'}
                        </button>
                      </div>

                      <div className="space-y-3">
                        {effect.controls.map((control) => {
                          const value = Number(fx[control.key] as number);
                          return (
                            <label key={control.key} className="block space-y-1.5">
                              <span className="flex items-center justify-between gap-2 text-[10px] text-[#B8B7AA]">
                                <span>{control.label}</span>
                                <span className="font-mono tabular-nums text-[#E8E5D9]">
                                  {formatValue(value, control.unit)}
                                </span>
                              </span>
                              <input
                                type="range"
                                min={control.min}
                                max={control.max}
                                step={control.step}
                                value={value}
                                disabled={!enabled}
                                onChange={(event) =>
                                  onChange({
                                    [control.key]: Number(event.target.value),
                                  } as Partial<AdvancedFxState>)
                                }
                                className="studio-slider w-full disabled:opacity-35"
                              />
                            </label>
                          );
                        })}
                      </div>
                    </section>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
