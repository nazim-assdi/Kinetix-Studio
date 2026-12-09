import type { SynthSequenceNote } from './audioUtilities';

export type HarmonyScale = 'major' | 'minor' | 'dorian';
export type HarmonyMood = 'uplifting' | 'emotional' | 'cinematic' | 'dark' | 'ambient';
export type HarmonyTexture = 'chords' | 'arpeggio' | 'bass' | 'full';
export type HarmonyKey =
  | 'C' | 'C#' | 'D' | 'Eb' | 'E' | 'F'
  | 'F#' | 'G' | 'Ab' | 'A' | 'Bb' | 'B';

export interface HarmonyArchitectOptions {
  key: HarmonyKey;
  scale: HarmonyScale;
  mood: HarmonyMood;
  bars: 4 | 8 | 16;
  texture: HarmonyTexture;
}

export interface HarmonyChord {
  bar: number;
  degree: number;
  roman: string;
  symbol: string;
  notes: number[];
  noteNames: string[];
}

export interface HarmonySequence {
  notes: SynthSequenceNote[];
  chords: HarmonyChord[];
  bars: number;
  keyLabel: string;
}

const KEY_PITCH_CLASS: Record<HarmonyKey, number> = {
  C: 0, 'C#': 1, D: 2, Eb: 3, E: 4, F: 5,
  'F#': 6, G: 7, Ab: 8, A: 9, Bb: 10, B: 11,
};

const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

const SCALE_INTERVALS: Record<HarmonyScale, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
};

const ROMAN_NUMERALS: Record<HarmonyScale, string[]> = {
  major: ['I', 'ii', 'iii', 'IV', 'V', 'vi', 'vii°'],
  minor: ['i', 'ii°', 'III', 'iv', 'v', 'VI', 'VII'],
  dorian: ['i', 'ii', 'III', 'IV', 'v', 'vi°', 'VII'],
};

const MOOD_PROGRESSIONS: Record<HarmonyMood, number[]> = {
  uplifting: [0, 4, 5, 3],
  emotional: [5, 3, 0, 4],
  cinematic: [0, 3, 5, 4],
  dark: [0, 5, 2, 6],
  ambient: [0, 3, 1, 4],
};

function noteName(midi: number): string {
  const pitch = NOTE_NAMES[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  return `${pitch}${octave}`;
}

function makeChord(
  key: HarmonyKey,
  scale: HarmonyScale,
  degree: number,
  bar: number
): HarmonyChord {
  const intervals = SCALE_INTERVALS[scale];
  const rootMidi = 48 + KEY_PITCH_CLASS[key] + intervals[degree];
  const notes = [0, 2, 4].map((step) => {
    const absoluteDegree = degree + step;
    const octaveOffset = Math.floor(absoluteDegree / 7);
    const interval = intervals[absoluteDegree % 7];
    return rootMidi + interval - intervals[degree] + octaveOffset * 12;
  });
  const third = notes[1] - notes[0];
  const fifth = notes[2] - notes[0];
  const quality = third === 3 && fifth === 6 ? 'dim' : third === 3 ? 'm' : '';
  const rootName = NOTE_NAMES[((notes[0] % 12) + 12) % 12];

  return {
    bar,
    degree,
    roman: ROMAN_NUMERALS[scale][degree],
    symbol: `${rootName}${quality}`,
    notes,
    noteNames: notes.map(noteName),
  };
}

export function generateHarmonySequence(options: HarmonyArchitectOptions): HarmonySequence {
  const { key, scale, mood, bars, texture } = options;
  const progression = MOOD_PROGRESSIONS[mood];
  const chords = Array.from({ length: bars }, (_, index) =>
    makeChord(key, scale, progression[index % progression.length], index + 1)
  );

  const notes: SynthSequenceNote[] = [];
  for (const chord of chords) {
    const baseStep = (chord.bar - 1) * 16;
    if (texture === 'chords' || texture === 'full') {
      for (const midi of chord.notes) {
        notes.push({ step: baseStep, midi, durationSteps: 15 });
      }
    }
    if (texture === 'arpeggio' || texture === 'full') {
      for (let step = 0; step < 16; step += 2) {
        const tone = chord.notes[(step / 2) % chord.notes.length];
        notes.push({ step: baseStep + step, midi: tone + 12, durationSteps: 2 });
      }
    }
    if (texture === 'bass') {
      notes.push({ step: baseStep, midi: chord.notes[0] - 12, durationSteps: 7 });
      notes.push({ step: baseStep + 8, midi: chord.notes[0] - 12, durationSteps: 6 });
    }
  }

  return {
    notes,
    chords,
    bars,
    keyLabel: `${key} ${scale.charAt(0).toUpperCase() + scale.slice(1)}`,
  };
}
