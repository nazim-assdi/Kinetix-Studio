import { useState } from 'react';
import { CheckCircle2, Music, Play, Volume2 } from 'lucide-react';
import type { Track } from '../types/daw';
import type {
  DrumStepPattern,
  SynthSequenceNote,
  SynthWaveform,
} from '../dsp/audioUtilities';
import { audioEngine } from '../engine/audioEngine';

interface DrumAndSynthPanelProps {
  bpm: number;
  tracks: Track[];
  onRenderDrumPattern: (
    pattern: DrumStepPattern,
    swingPct: number,
    targetTrackId: string
  ) => Promise<string>;
  onRenderSynthSequence: (
    notes: SynthSequenceNote[],
    waveform: SynthWaveform,
    cutoffHz: number,
    drive: number,
    targetTrackId: string
  ) => Promise<string>;
}

const DEFAULT_DRUMS: DrumStepPattern = {
  kick: [true, false, false, false, true, false, false, false, true, false, false, false, true, false, false, false],
  snare: [false, false, false, false, true, false, false, false, false, false, false, false, true, false, false, false],
  hat: [true, false, true, false, true, false, true, false, true, false, true, false, true, false, true, true],
  clap: [false, false, false, false, false, false, false, false, false, false, false, false, true, false, false, true],
};

const DRUM_PRESETS: Record<'house' | 'boombap' | 'trap' | 'clear', DrumStepPattern> = {
  house: DEFAULT_DRUMS,
  boombap: {
    kick: [true, false, false, true, false, false, false, true, false, false, true, false, false, false, false, false],
    snare: [false, false, false, false, true, false, false, false, false, false, false, false, true, false, false, false],
    hat: [true, false, true, false, true, false, true, false, true, false, true, false, true, false, true, false],
    clap: [false, false, false, false, false, false, false, false, false, false, false, false, true, false, false, false],
  },
  trap: {
    kick: [true, false, false, false, false, false, true, false, false, false, true, false, false, false, false, false],
    snare: [false, false, false, false, false, false, false, false, true, false, false, false, false, false, false, false],
    hat: [true, true, true, false, true, true, true, true, true, false, true, true, true, true, true, true],
    clap: [false, false, false, false, false, false, false, false, true, false, false, false, false, false, false, true],
  },
  clear: {
    kick: Array(16).fill(false),
    snare: Array(16).fill(false),
    hat: Array(16).fill(false),
    clap: Array(16).fill(false),
  },
};

const PIANO_KEYS: Array<{ midi: number; label: string; isSharp: boolean }> = [
  { midi: 60, label: 'C4', isSharp: false },
  { midi: 61, label: 'C#', isSharp: true },
  { midi: 62, label: 'D4', isSharp: false },
  { midi: 63, label: 'Eb', isSharp: true },
  { midi: 64, label: 'E4', isSharp: false },
  { midi: 65, label: 'F4', isSharp: false },
  { midi: 66, label: 'F#', isSharp: true },
  { midi: 67, label: 'G4', isSharp: false },
  { midi: 68, label: 'Ab', isSharp: true },
  { midi: 69, label: 'A4', isSharp: false },
  { midi: 70, label: 'Bb', isSharp: true },
  { midi: 71, label: 'B4', isSharp: false },
];

const SYNTH_PRESETS: Record<'arp' | 'chord' | 'bass', SynthSequenceNote[]> = {
  arp: [
    { step: 0, midi: 57, durationSteps: 2 },
    { step: 2, midi: 60, durationSteps: 2 },
    { step: 4, midi: 64, durationSteps: 2 },
    { step: 6, midi: 67, durationSteps: 2 },
    { step: 8, midi: 69, durationSteps: 2 },
    { step: 10, midi: 67, durationSteps: 2 },
    { step: 12, midi: 64, durationSteps: 2 },
    { step: 14, midi: 60, durationSteps: 2 },
  ],
  chord: [
    { step: 0, midi: 57, durationSteps: 6 },
    { step: 0, midi: 60, durationSteps: 6 },
    { step: 0, midi: 64, durationSteps: 6 },
    { step: 8, midi: 55, durationSteps: 6 },
    { step: 8, midi: 59, durationSteps: 6 },
    { step: 8, midi: 62, durationSteps: 6 },
  ],
  bass: [
    { step: 0, midi: 45, durationSteps: 3 },
    { step: 3, midi: 45, durationSteps: 1 },
    { step: 6, midi: 48, durationSteps: 2 },
    { step: 8, midi: 50, durationSteps: 3 },
    { step: 12, midi: 48, durationSteps: 2 },
    { step: 14, midi: 43, durationSteps: 2 },
  ],
};

export function DrumAndSynthPanel({
  bpm,
  tracks,
  onRenderDrumPattern,
  onRenderSynthSequence,
}: DrumAndSynthPanelProps) {
  const [pattern, setPattern] = useState<DrumStepPattern>(DEFAULT_DRUMS);
  const [swingPct, setSwingPct] = useState(10);
  const [drumTrackId, setDrumTrackId] = useState<string>(tracks[0]?.id ?? '');

  const [waveform, setWaveform] = useState<SynthWaveform>('sawtooth');
  const [cutoffHz, setCutoffHz] = useState(3200);
  const [drive, setDrive] = useState(0.28);
  const [synthNotes, setSynthNotes] = useState<SynthSequenceNote[]>(SYNTH_PRESETS.arp);
  const [activeStep, setActiveStep] = useState(0);
  const [synthTrackId, setSynthTrackId] = useState<string>(
    tracks.find((t) => t.role === 'keys')?.id ?? tracks[0]?.id ?? ''
  );
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const toggleDrumStep = (lane: keyof DrumStepPattern, step: number) => {
    setPattern((prev) => ({
      ...prev,
      [lane]: prev[lane].map((val, idx) => (idx === step ? !val : val)),
    }));
  };

  const handleAuditionKey = async (midi: number) => {
    await audioEngine.previewSynthNote(midi, waveform);
    setSynthNotes((prev) => {
      const exists = prev.some((n) => n.step === activeStep && n.midi === midi);
      if (exists) {
        return prev.filter((n) => !(n.step === activeStep && n.midi === midi));
      }
      return [...prev, { step: activeStep, midi, durationSteps: 2 }];
    });
  };

  const handleRenderDrums = async () => {
    const clipName = await onRenderDrumPattern(pattern, swingPct, drumTrackId);
    setStatusMsg(`Rendered 16-step drum pattern "${clipName}" onto timeline (${bpm} BPM).`);
  };

  const handleRenderSynth = async () => {
    const clipName = await onRenderSynthSequence(
      synthNotes,
      waveform,
      cutoffHz,
      drive,
      synthTrackId
    );
    setStatusMsg(`Rendered ${waveform} synth clip "${clipName}" (${synthNotes.length} notes) onto timeline.`);
  };

  return (
    <div className="flex-1 overflow-y-auto p-6">
      <div className="max-w-6xl mx-auto space-y-5">
        {statusMsg && (
          <div
            role="status"
            className="flex items-center gap-2 p-3 bg-emerald-500/10 border border-emerald-500/30 rounded text-xs text-emerald-300"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{statusMsg}</span>
          </div>
        )}

        {/* 16-Step Drum Machine */}
        <div className="p-5 bg-[#13161D] border border-white/[0.08] rounded space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-[#F3F4F6]">
                16-Step Drum Machine & Groove Sequencer ({bpm} BPM)
              </h2>
              <p className="text-xs text-[#9CA3AF]">
                Program Kick, Snare, Hi-Hat, and Clap grooves with swing and render directly to any track.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'house', label: 'House 4/4' },
                  { id: 'boombap', label: 'Boom Bap' },
                  { id: 'trap', label: 'Trap' },
                  { id: 'clear', label: 'Clear' },
                ] as const
              ).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setPattern(DRUM_PRESETS[preset.id])}
                  className="px-2.5 py-1 text-xs bg-[#0E1014] border border-white/[0.08] rounded text-[#D1D5DB] hover:border-amber-500/40 hover:text-[#F59E0B]"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2 overflow-x-auto pb-1">
            {(
              [
                { key: 'kick', label: 'Kick 808', color: 'bg-[#F59E0B] text-[#0E1014]' },
                { key: 'snare', label: 'Snare', color: 'bg-sky-400 text-[#0E1014]' },
                { key: 'hat', label: 'Closed Hat', color: 'bg-emerald-400 text-[#0E1014]' },
                { key: 'clap', label: 'Studio Clap', color: 'bg-rose-400 text-[#0E1014]' },
              ] as const
            ).map((lane) => (
              <div key={lane.key} className="flex items-center gap-2 min-w-[680px]">
                <span className="w-24 shrink-0 text-xs font-medium text-[#D1D5DB]">
                  {lane.label}
                </span>
                <div className="flex-1 grid grid-cols-16 gap-1">
                  {pattern[lane.key].map((active, stepIdx) => (
                    <button
                      key={stepIdx}
                      type="button"
                      aria-label={`${lane.label} Step ${stepIdx + 1}`}
                      aria-pressed={active}
                      onClick={() => toggleDrumStep(lane.key, stepIdx)}
                      className={`h-8 rounded-xs text-[10px] font-mono tabular-nums border transition-colors ${
                        active
                          ? `${lane.color} border-transparent font-bold`
                          : stepIdx % 4 === 0
                          ? 'bg-[#191E28] border-white/[0.12] text-[#9CA3AF] hover:border-white/30'
                          : 'bg-[#0E1014] border-white/[0.06] text-[#6B7280] hover:border-white/25'
                      }`}
                    >
                      {stepIdx + 1}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-white/[0.08]">
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <div className="flex items-center gap-2 font-mono tabular-nums">
                <label htmlFor="drum-swing" className="font-sans text-[#9CA3AF]">
                  Swing
                </label>
                <input
                  id="drum-swing"
                  type="range"
                  min={0}
                  max={45}
                  value={swingPct}
                  onChange={(e) => setSwingPct(Number(e.target.value))}
                  className="studio-slider w-28"
                />
                <span className="text-[#E6E8EC] w-9">{swingPct}%</span>
              </div>

              <div className="flex items-center gap-2">
                <label htmlFor="drum-target-track" className="text-[#9CA3AF]">
                  Target Track
                </label>
                <select
                  id="drum-target-track"
                  value={drumTrackId}
                  onChange={(e) => setDrumTrackId(e.target.value)}
                  className="bg-[#0E1014] border border-white/[0.1] rounded px-2.5 py-1.5 text-xs text-[#E6E8EC]"
                >
                  {tracks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleRenderDrums()}
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#F59E0B] text-[#0E1014] rounded hover:bg-[#FBBF24] transition-colors"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Render Drum Pattern to Timeline</span>
            </button>
          </div>
        </div>

        {/* Polyphonic Synth & Interactive Piano Keyboard */}
        <div className="p-5 bg-[#13161D] border border-white/[0.08] rounded space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-[#F3F4F6]">
                Polyphonic Synthesizer & Step Piano Roll
              </h2>
              <p className="text-xs text-[#9CA3AF]">
                Select an active 16th-step slot, play piano keys to preview live audio and toggle notes, or load a preset sequence.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'arp', label: 'Minor Arp' },
                  { id: 'chord', label: 'Am7 Pad' },
                  { id: 'bass', label: 'Sub Groove' },
                ] as const
              ).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setSynthNotes(SYNTH_PRESETS[preset.id])}
                  className="px-2.5 py-1 text-xs bg-[#0E1014] border border-white/[0.08] rounded text-[#D1D5DB] hover:border-amber-500/40 hover:text-[#F59E0B]"
                >
                  {preset.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setSynthNotes([])}
                className="px-2.5 py-1 text-xs bg-[#0E1014] border border-white/[0.08] rounded text-[#9CA3AF] hover:text-[#F3F4F6]"
              >
                Clear Notes
              </button>
            </div>
          </div>

          {/* Step Selector Row */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs text-[#9CA3AF]">
              <span>Active Step Slot (Step {activeStep + 1} · {synthNotes.length} notes programmed)</span>
              <span className="font-mono text-[#F59E0B]">Click a step, then click piano keys below</span>
            </div>
            <div className="grid grid-cols-16 gap-1">
              {Array.from({ length: 16 }, (_, idx) => {
                const noteCount = synthNotes.filter((n) => n.step === idx).length;
                const isActive = activeStep === idx;
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setActiveStep(idx)}
                    className={`py-1.5 text-[11px] font-mono tabular-nums rounded-xs border transition-colors ${
                      isActive
                        ? 'bg-[#F59E0B] border-transparent text-[#0E1014] font-bold'
                        : noteCount > 0
                        ? 'bg-sky-500/20 border-sky-500/40 text-sky-300'
                        : 'bg-[#0E1014] border-white/[0.08] text-[#9CA3AF]'
                    }`}
                  >
                    {idx + 1}
                    {noteCount > 0 ? ` (${noteCount})` : ''}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Clickable Audition Keyboard */}
          <div className="grid grid-cols-6 sm:grid-cols-12 gap-1.5">
            {PIANO_KEYS.map((key) => {
              const hasNoteAtStep = synthNotes.some(
                (n) => n.step === activeStep && n.midi === key.midi
              );
              return (
                <button
                  key={key.midi}
                  type="button"
                  onClick={() => void handleAuditionKey(key.midi)}
                  className={`h-14 rounded border flex flex-col items-center justify-between py-2 px-1 text-xs font-mono transition-colors ${
                    hasNoteAtStep
                      ? 'bg-amber-500/25 border-amber-400 text-[#FBBF24] font-bold'
                      : key.isSharp
                      ? 'bg-[#090B0E] border-white/[0.12] text-[#9CA3AF] hover:border-amber-500/50'
                      : 'bg-[#1B202A] border-white/[0.12] text-[#F3F4F6] hover:border-amber-500/50'
                  }`}
                >
                  <Volume2 className="w-3 h-3 opacity-60" />
                  <span>{key.label}</span>
                </button>
              );
            })}
          </div>

          {/* Synth Tone & Render Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-2 border-t border-white/[0.08] text-xs">
            <div>
              <label htmlFor="synth-wave" className="block text-[#9CA3AF] mb-1">
                Oscillator Waveform
              </label>
              <select
                id="synth-wave"
                value={waveform}
                onChange={(e) => setWaveform(e.target.value as SynthWaveform)}
                className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-2.5 py-1.5 text-[#E6E8EC]"
              >
                <option value="sawtooth">Analog Sawtooth</option>
                <option value="square">Hollow Square</option>
                <option value="triangle">Warm Triangle</option>
                <option value="fm-bell">FM Metallic Bell</option>
              </select>
            </div>

            <div className="font-mono tabular-nums">
              <div className="flex justify-between text-[#9CA3AF] mb-1">
                <span className="font-sans">Lowpass Cutoff</span>
                <span>{cutoffHz} Hz</span>
              </div>
              <input
                type="range"
                aria-label="Synth Filter Cutoff"
                min={300}
                max={12000}
                step={100}
                value={cutoffHz}
                onChange={(e) => setCutoffHz(Number(e.target.value))}
                className="studio-slider w-full"
              />
            </div>

            <div className="font-mono tabular-nums">
              <div className="flex justify-between text-[#9CA3AF] mb-1">
                <span className="font-sans">Analog Drive</span>
                <span>{Math.round(drive * 100)}%</span>
              </div>
              <input
                type="range"
                aria-label="Synth Analog Drive"
                min={0}
                max={1}
                step={0.05}
                value={drive}
                onChange={(e) => setDrive(Number(e.target.value))}
                className="studio-slider w-full"
              />
            </div>

            <div>
              <label htmlFor="synth-target-track" className="block text-[#9CA3AF] mb-1">
                Target Track
              </label>
              <select
                id="synth-target-track"
                value={synthTrackId}
                onChange={(e) => setSynthTrackId(e.target.value)}
                className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-2.5 py-1.5 text-[#E6E8EC]"
              >
                {tracks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={synthNotes.length === 0}
              onClick={() => void handleRenderSynth()}
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#F59E0B] text-[#0E1014] rounded hover:bg-[#FBBF24] disabled:opacity-40 transition-colors"
            >
              <Music className="w-3.5 h-3.5" />
              <span>Render Synth Sequence to Timeline</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
