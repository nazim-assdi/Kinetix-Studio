import { useState } from 'react';
import { Sparkles, Mic2, Layers, CheckCircle2, Music, WandSparkles } from 'lucide-react';
import type { Track } from '../types/daw';
import type {
  DrumStepPattern,
  SynthSequenceNote,
  SynthWaveform,
} from '../dsp/audioUtilities';
import { StemSeparationPanel } from './StemSeparationPanel';
import { DrumAndSynthPanel } from './DrumAndSynthPanel';
import { HarmonyArchitect } from './HarmonyArchitect';

interface GenerativeStudioProps {
  bpm: number;
  tracks: Track[];
  onGeneratePromptAudio: (params: {
    prompt: string;
    musicalKey: string;
    durationSec: number;
    category: 'sfx' | 'loop';
  }) => Promise<string>;
  onGenerateMidiVocal: (params: {
    lyrics: string;
    musicalKey: string;
    melodyPattern: 'anthem' | 'ballad' | 'hook';
  }) => Promise<string>;
  onRunMidSideSeparation: (params: {
    target: 'mix' | string;
    vocalLowCutHz: number;
    vocalHighCutHz: number;
    centerFocus: number;
    sideBoostDb: number;
  }) => Promise<number>;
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

const PROMPT_EXAMPLES = [
  'Cinematic sub impact and metallic riser',
  'Footsteps on gravel foley',
  'Analog synth arp loop',
  'Vinyl rain ambient texture',
];

export function GenerativeStudio({
  bpm,
  tracks,
  onGeneratePromptAudio,
  onGenerateMidiVocal,
  onRunMidSideSeparation,
  onRenderDrumPattern,
  onRenderSynthSequence,
}: GenerativeStudioProps) {
  const [subTab, setSubTab] = useState<'sfx' | 'vocal' | 'stems' | 'sequencer' | 'harmony'>('sfx');

  // Text-to-SFX / Loop state
  const [prompt, setPrompt] = useState('Cinematic sub impact and metallic riser');
  const [musicalKey, setMusicalKey] = useState('A');
  const [durationSec, setDurationSec] = useState(4);
  const [genStatus, setGenStatus] = useState<string | null>(null);

  // MIDI-to-Vocal state
  const [lyrics, setLyrics] = useState('Hold on through the mid-night light');
  const [melodyPattern, setMelodyPattern] = useState<'anthem' | 'ballad' | 'hook'>('anthem');
  const [vocalStatus, setVocalStatus] = useState<string | null>(null);

  const handleGenerateSfx = async () => {
    const clipName = await onGeneratePromptAudio({
      prompt,
      musicalKey,
      durationSec,
      category: prompt.toLowerCase().includes('loop') || prompt.toLowerCase().includes('arp') ? 'loop' : 'sfx',
    });
    setGenStatus(`Generated "${clipName}" (${durationSec}s @ ${bpm} BPM, Key ${musicalKey}) on timeline.`);
  };

  const handleGenerateVocal = async () => {
    const clipName = await onGenerateMidiVocal({
      lyrics,
      musicalKey,
      melodyPattern,
    });
    setVocalStatus(`Synthesized MIDI-to-Vocal guide "${clipName}" onto Lead Vocal track.`);
  };

  return (
    <section className="flex-1 min-h-0 flex flex-col bg-[#0E1014] overflow-hidden">
      <div className="studio-modulebar shrink-0">
        <div className="min-w-0">
          <span className="studio-eyebrow">CREATIVE TOOLS</span>
          <h1 className="mt-1 font-display text-sm font-semibold text-[#E8E5D9]">
            Generative Studio
          </h1>
          <p className="mt-1 text-[11px] text-[#B8B7AA]">
            Audio generation, stem separation and MIDI-based instruments
          </p>
        </div>

        <div className="studio-tablist">
          <button
            type="button"
            onClick={() => setSubTab('sfx')}
            aria-pressed={subTab === 'sfx'} className={`studio-tab ${subTab === 'sfx' ? 'is-selected' : ''}`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Text-to-SFX & Loops</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('vocal')}
            aria-pressed={subTab === 'vocal'} className={`studio-tab ${subTab === 'vocal' ? 'is-selected' : ''}`}
          >
            <Mic2 className="w-3.5 h-3.5" />
            <span>MIDI-to-Vocal Synth</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('stems')}
            aria-pressed={subTab === 'stems'} className={`studio-tab ${subTab === 'stems' ? 'is-selected' : ''}`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Hybrid Stem Engine</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('sequencer')}
            aria-pressed={subTab === 'sequencer'} className={`studio-tab ${subTab === 'sequencer' ? 'is-selected' : ''}`}
          >
            <Music className="w-3.5 h-3.5" />
            <span>Drum Machine & Synth</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('harmony')}
            aria-pressed={subTab === 'harmony'}
            className={`studio-tab ${subTab === 'harmony' ? 'is-selected' : ''}`}
          >
            <WandSparkles className="w-3.5 h-3.5" />
            <span>Harmony Architect</span>
          </button>
        </div>
      </div>

      {subTab === 'sfx' && (
        <div className="flex-1 overflow-y-auto p-6">
          <div className="max-w-4xl mx-auto studio-panel p-6 space-y-5">
            <div>
              <h2 className="font-display text-base font-semibold text-[#F3F4F6]">
                Prompt-Driven Foley, Riser & BPM Loop Generator
              </h2>
              <p className="text-xs text-[#9CA3AF] mt-1">
                Locked automatically to project tempo ({bpm} BPM) and marked royalty-free in Pre-Export Copyright Guard.
              </p>
            </div>

            <div>
              <label htmlFor="sfx-prompt" className="block text-xs text-[#9CA3AF] mb-1.5">
                Sound Design Prompt
              </label>
              <input
                id="sfx-prompt"
                type="text"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-3 py-2 text-sm text-[#F3F4F6] focus:outline-none focus:border-amber-500"
              />
              <div className="mt-2 flex flex-wrap gap-2">
                {PROMPT_EXAMPLES.map((ex) => (
                  <button
                    key={ex}
                    type="button"
                    onClick={() => setPrompt(ex)}
                    className="px-2.5 py-1 text-[11px] bg-[#1B202A] border border-white/[0.08] rounded text-[#D1D5DB] hover:border-amber-500/40"
                  >
                    {ex}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label htmlFor="gen-key" className="block text-[#9CA3AF] mb-1.5">
                  Musical Key Lock
                </label>
                <select
                  id="gen-key"
                  value={musicalKey}
                  onChange={(e) => setMusicalKey(e.target.value)}
                  className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-3 py-2 text-[#E6E8EC]"
                >
                  {['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'].map((k) => (
                    <option key={k} value={k}>
                      {k} Minor / Major
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="gen-dur" className="block text-[#9CA3AF] mb-1.5">
                  Clip Duration
                </label>
                <select
                  id="gen-dur"
                  value={durationSec}
                  onChange={(e) => setDurationSec(Number(e.target.value))}
                  className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-3 py-2 text-[#E6E8EC]"
                >
                  <option value={2}>2 seconds (1 Bar @ 120)</option>
                  <option value={4}>4 seconds (2 Bars @ 120)</option>
                  <option value={8}>8 seconds (4 Bars @ 120)</option>
                </select>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleGenerateSfx()}
              className="px-5 py-2.5 text-xs font-semibold bg-[#F59E0B] text-[#0E1014] rounded hover:bg-[#FBBF24] transition-colors"
            >
              Generate & Insert onto Timeline
            </button>

            {genStatus && (
              <div className="flex items-start gap-2 p-3 bg-emerald-500/10 border border-emerald-500/30 rounded text-xs text-emerald-300">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{genStatus}</span>
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'vocal' && (
        <div className="flex-1 overflow-y-auto p-6">
          <div className="max-w-4xl mx-auto studio-panel p-6 space-y-5">
            <div>
              <h2 className="font-display text-base font-semibold text-[#F3F4F6]">
                Licensed MIDI-to-Vocal Guide Synthesizer
              </h2>
              <p className="text-xs text-[#9CA3AF] mt-1">
                Ethical guide-vocal synthesis: converts hyphenated lyrics into formant-filtered vibrato melodies locked to BPM ({bpm}) and key ({musicalKey}).
              </p>
            </div>

            <div>
              <label htmlFor="vocal-lyrics" className="block text-xs text-[#9CA3AF] mb-1.5">
                Lyrics (use spaces or hyphens to pace syllables per beat)
              </label>
              <input
                id="vocal-lyrics"
                type="text"
                value={lyrics}
                onChange={(e) => setLyrics(e.target.value)}
                className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-3 py-2 text-sm text-[#F3F4F6] focus:outline-none focus:border-amber-500"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label htmlFor="vocal-key" className="block text-[#9CA3AF] mb-1.5">
                  Root Key
                </label>
                <select
                  id="vocal-key"
                  value={musicalKey}
                  onChange={(e) => setMusicalKey(e.target.value)}
                  className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-3 py-2 text-[#E6E8EC]"
                >
                  {['C', 'D', 'Eb', 'E', 'F', 'G', 'A', 'Bb', 'B'].map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="vocal-melody" className="block text-[#9CA3AF] mb-1.5">
                  MIDI Melody Contour
                </label>
                <select
                  id="vocal-melody"
                  value={melodyPattern}
                  onChange={(e) =>
                    setMelodyPattern(e.target.value as 'anthem' | 'ballad' | 'hook')
                  }
                  className="w-full bg-[#0E1014] border border-white/[0.1] rounded px-3 py-2 text-[#E6E8EC]"
                >
                  <option value="anthem">Anthem Ascent (Minor Pentatonic)</option>
                  <option value="ballad">Warm Ballad Phrase</option>
                  <option value="hook">High Octave Hook</option>
                </select>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleGenerateVocal()}
              className="px-5 py-2.5 text-xs font-semibold bg-[#F59E0B] text-[#0E1014] rounded hover:bg-[#FBBF24] transition-colors"
            >
              Synthesize Guide Vocal Track
            </button>

            {vocalStatus && (
              <div className="flex items-start gap-2 p-3 bg-emerald-500/10 border border-emerald-500/30 rounded text-xs text-emerald-300">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{vocalStatus}</span>
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'stems' && (
        <StemSeparationPanel
          tracks={tracks}
          onRunMidSideSeparation={onRunMidSideSeparation}
        />
      )}

      {subTab === 'sequencer' && (
        <DrumAndSynthPanel
          bpm={bpm}
          tracks={tracks}
          onRenderDrumPattern={onRenderDrumPattern}
          onRenderSynthSequence={onRenderSynthSequence}
        />
      )}

      {subTab === 'harmony' && (
        <HarmonyArchitect
          bpm={bpm}
          tracks={tracks}
          onRenderSynthSequence={onRenderSynthSequence}
        />
      )}
    </section>
  );
}
