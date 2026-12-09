import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { CheckCircle2, Music2, Play, Square, WandSparkles } from 'lucide-react';
import type { Track } from '../types/daw';
import type { SynthWaveform } from '../dsp/audioUtilities';
import {
  generateHarmonySequence,
  type HarmonyKey,
  type HarmonyMood,
  type HarmonyScale,
  type HarmonyTexture,
} from '../dsp/harmonyArchitect';
import { audioEngine } from '../engine/audioEngine';

interface HarmonyArchitectProps {
  bpm: number;
  tracks: Track[];
  onRenderSynthSequence: (
    notes: import('../dsp/audioUtilities').SynthSequenceNote[],
    waveform: SynthWaveform,
    cutoffHz: number,
    drive: number,
    targetTrackId: string
  ) => Promise<string>;
}

const KEYS: HarmonyKey[] = [
  'C', 'C#', 'D', 'Eb', 'E', 'F',
  'F#', 'G', 'Ab', 'A', 'Bb', 'B',
];

const MOODS: Array<{ id: HarmonyMood; label: string; detail: string }> = [
  { id: 'uplifting', label: 'Uplifting', detail: 'Bright and forward-moving' },
  { id: 'emotional', label: 'Emotional', detail: 'Warm, reflective movement' },
  { id: 'cinematic', label: 'Cinematic', detail: 'Wide, dramatic harmony' },
  { id: 'dark', label: 'Dark', detail: 'Tense and minor-leaning' },
  { id: 'ambient', label: 'Ambient', detail: 'Open and spacious' },
];

function SelectField({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <label className="block min-w-0 space-y-1.5">
      <span className="studio-eyebrow">{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-lg border border-white/[0.1] bg-[#2D312A] px-3 py-2.5 text-xs text-[#E8E5D9] outline-none focus:border-[#D09A64]/60"
      >
        {children}
      </select>
    </label>
  );
}

export function HarmonyArchitect({ bpm, tracks, onRenderSynthSequence }: HarmonyArchitectProps) {
  const [key, setKey] = useState<HarmonyKey>('C');
  const [scale, setScale] = useState<HarmonyScale>('major');
  const [mood, setMood] = useState<HarmonyMood>('uplifting');
  const [bars, setBars] = useState<4 | 8 | 16>(4);
  const [texture, setTexture] = useState<HarmonyTexture>('full');
  const [waveform, setWaveform] = useState<SynthWaveform>('triangle');
  const [targetTrackId, setTargetTrackId] = useState(
    tracks.find((track) => track.role === 'keys')?.id ?? tracks[0]?.id ?? ''
  );
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isRendering, setIsRendering] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const previewTokenRef = useRef(0);

  const sequence = useMemo(
    () => generateHarmonySequence({ key, scale, mood, bars, texture }),
    [key, scale, mood, bars, texture]
  );

  useEffect(() => {
    if (!tracks.some((track) => track.id === targetTrackId)) {
      setTargetTrackId(tracks.find((track) => track.role === 'keys')?.id ?? tracks[0]?.id ?? '');
    }
  }, [tracks, targetTrackId]);

  useEffect(() => () => {
    previewTokenRef.current += 1;
  }, []);

  const stopPreview = () => {
    previewTokenRef.current += 1;
    setIsPreviewing(false);
  };

  const previewProgression = async () => {
    const token = ++previewTokenRef.current;
    setIsPreviewing(true);
    setError(null);
    setStatus(null);
    try {
      for (const chord of sequence.chords) {
        if (previewTokenRef.current !== token) return;
        await Promise.all(
          chord.notes.map((midi) => audioEngine.previewSynthNote(midi, waveform))
        );
        await new Promise<void>((resolve) => window.setTimeout(resolve, 560));
      }
      if (previewTokenRef.current === token) {
        setStatus(`Previewed ${sequence.chords.length} bars in ${sequence.keyLabel}.`);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Progression preview failed.');
    } finally {
      if (previewTokenRef.current === token) setIsPreviewing(false);
    }
  };

  const renderProgression = async () => {
    if (!targetTrackId) {
      setError('Add a track before rendering the progression.');
      return;
    }
    stopPreview();
    setIsRendering(true);
    setError(null);
    setStatus(null);
    try {
      const name = await onRenderSynthSequence(
        sequence.notes,
        waveform,
        5200,
        0.16,
        targetTrackId
      );
      setStatus(`Rendered “${name}” · ${bars} bars · ${sequence.keyLabel} · ${bpm} BPM.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not render this progression.');
    } finally {
      setIsRendering(false);
    }
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-5">
      <div className="mx-auto max-w-[1500px] space-y-5">
        <header className="studio-module-heading">
          <div className="min-w-0">
            <span className="studio-eyebrow">COMPOSITION · HARMONY · MIDI</span>
            <h2 className="mt-1 font-display text-lg font-semibold text-[#E8E5D9]">
              Harmony Architect
            </h2>
            <p className="mt-1 max-w-3xl text-xs leading-relaxed text-[#B8B7AA]">
              Compose a scale-aware chord progression, audition the harmony, then render a multi-bar synth arrangement straight to your timeline.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="studio-metric-chip">{bpm} BPM</span>
            <span className="studio-state-chip"><span className="studio-state-dot" /> OFFLINE COMPOSITION</span>
          </div>
        </header>

        <section className="studio-panel space-y-4 p-4">
          <div className="flex items-center gap-2">
            <WandSparkles className="h-4 w-4 text-[#D09A64]" />
            <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-[#E8E5D9]">
              Composition settings
            </h3>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            <SelectField label="Root key" value={key} onChange={(value) => setKey(value as HarmonyKey)}>
              {KEYS.map((item) => <option key={item} value={item}>{item}</option>)}
            </SelectField>
            <SelectField label="Scale" value={scale} onChange={(value) => setScale(value as HarmonyScale)}>
              <option value="major">Major</option>
              <option value="minor">Natural minor</option>
              <option value="dorian">Dorian</option>
            </SelectField>
            <SelectField label="Length" value={String(bars)} onChange={(value) => setBars(Number(value) as 4 | 8 | 16)}>
              <option value="4">4 bars</option>
              <option value="8">8 bars</option>
              <option value="16">16 bars</option>
            </SelectField>
            <SelectField label="Arrangement" value={texture} onChange={(value) => setTexture(value as HarmonyTexture)}>
              <option value="chords">Chord pads</option>
              <option value="arpeggio">Arpeggio</option>
              <option value="bass">Bass roots</option>
              <option value="full">Pads + arpeggio</option>
            </SelectField>
            <SelectField label="Synth voice" value={waveform} onChange={(value) => setWaveform(value as SynthWaveform)}>
              <option value="triangle">Soft triangle</option>
              <option value="sawtooth">Analog saw</option>
              <option value="square">Pulse square</option>
              <option value="fm-bell">FM bell</option>
            </SelectField>
            <SelectField label="Target track" value={targetTrackId} onChange={setTargetTrackId}>
              {tracks.map((track) => <option key={track.id} value={track.id}>{track.name}</option>)}
            </SelectField>
          </div>

          <div className="space-y-2">
            <span className="studio-eyebrow">Musical direction</span>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-5">
              {MOODS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={mood === item.id}
                  onClick={() => setMood(item.id)}
                  className={`rounded-lg border px-3 py-2.5 text-left transition-colors ${
                    mood === item.id
                      ? 'border-[#D09A64]/55 bg-[#D09A64]/10'
                      : 'border-white/[0.08] bg-[#2D312A] hover:border-white/[0.18]'
                  }`}
                >
                  <span className="block text-xs font-semibold text-[#E8E5D9]">{item.label}</span>
                  <span className="mt-1 block text-[10px] text-[#96988C]">{item.detail}</span>
                </button>
              ))}
            </div>
          </div>
        </section>

        <section className="studio-panel space-y-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Music2 className="h-4 w-4 text-[#D09A64]" />
              <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-[#E8E5D9]">
                Chord progression
              </h3>
            </div>
            <span className="studio-metric-chip">{sequence.keyLabel.toUpperCase()} · {bars} BARS</span>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8">
            {sequence.chords.map((chord) => (
              <div key={chord.bar} className="rounded-lg border border-white/[0.08] bg-[#2D312A] p-3">
                <span className="studio-eyebrow">BAR {String(chord.bar).padStart(2, '0')}</span>
                <div className="mt-2 font-display text-xl font-semibold text-[#E8BD91]">{chord.symbol}</div>
                <div className="mt-1 text-[10px] font-semibold text-[#B8B7AA]">{chord.roman}</div>
                <div className="mt-2 border-t border-white/[0.07] pt-2 font-mono text-[10px] text-[#96988C]">
                  {chord.noteNames.join(' · ')}
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] pt-4">
            <div className="text-[10px] text-[#96988C]">
              {sequence.chords.length} chords · {sequence.notes.length} synth notes · {texture} texture
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isPreviewing || isRendering}
                onClick={() => void previewProgression()}
                className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-white/[0.12] bg-[#41463D] px-4 text-xs font-semibold text-[#E8E5D9] hover:bg-[#4A5045] disabled:opacity-40"
              >
                <Play className="h-3.5 w-3.5" />
                Preview progression
              </button>
              <button
                type="button"
                disabled={isRendering}
                onClick={isPreviewing ? stopPreview : () => void renderProgression()}
                className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-[#D09A64]/40 bg-[#B8794B] px-4 text-xs font-bold text-[#241E17] transition-colors hover:bg-[#D09A64] disabled:opacity-40"
              >
                {isPreviewing ? <Square className="h-3.5 w-3.5" /> : <WandSparkles className="h-3.5 w-3.5" />}
                {isPreviewing ? 'Stop preview' : isRendering ? 'Rendering…' : 'Render to timeline'}
              </button>
            </div>
          </div>
        </section>

        {error && (
          <p role="alert" className="rounded-lg border border-rose-400/30 bg-rose-400/10 p-3 text-xs text-rose-200">{error}</p>
        )}
        {status && (
          <div role="status" className="flex items-start gap-2 rounded-lg border border-emerald-400/25 bg-emerald-400/[0.08] p-3 text-xs text-emerald-200">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{status}</span>
          </div>
        )}
        <p className="text-[10px] leading-relaxed text-[#96988C]">
          Harmony is generated from scale intervals and deterministic progression patterns. Preview tones use the current synth voice; rendered clips use the project tempo and are editable on the multitrack timeline.
        </p>
      </div>
    </div>
  );
}
