import type { AudioClip, DawProject, Track } from '../types/daw';
import {
  processOversampledAnalog,
  type AnalogCircuitModel,
  type OversampleFactor,
} from '../dsp/analogWdfAndVocoder';
import {
  calculateIntegratedLufs,
  calculateTruePeakDb,
  encodeWavBuffer,
} from '../dsp/dynamicsAndMeters';

export interface MacroPreset {
  id: string;
  name: string;
  description: string;
  code: string;
}

export const MACRO_PRESETS: MacroPreset[] = [
  {
    id: 'macro-color-stage',
    name: 'Auto-Color & Gain-Stage Tracks',
    description: 'Assigns studio bus prefixes, uniform palette colors, and -6.5 dB headroom staging.',
    code: `// Cadence Studio Scripting API (Non-AI Deterministic Macro)
const palette = ['#F59E0B', '#38BDF8', '#34D399', '#FB7185', '#A78BFA'];
const tracks = studio.getTracks();
tracks.forEach((t, idx) => {
  const num = String(idx + 1).padStart(2, '0');
  if (!t.name.startsWith(num + '_')) {
    studio.renameTrack(t.id, num + '_' + t.name);
  }
  studio.setTrackColor(t.id, palette[idx % palette.length]);
  studio.setTrackVolumeDb(t.id, -6.5);
  studio.log('Staged ' + t.name + ' -> ' + palette[idx % palette.length]);
});`,
  },
  {
    id: 'macro-broadcast',
    name: 'Broadcast -14 LUFS & WDF Tape Prep',
    description: 'Enables 4x oversampled tape hysteresis on drums/bass and locks True Peak ceiling at -1.0 dBTP.',
    code: `studio.setMasterCeiling(-1.0);
studio.getTracks().forEach((t) => {
  if (t.role === 'drums' || t.role === 'bass') {
    studio.enableWdfSaturation(t.id, 'tape-hysteresis', 4, 0.28);
    studio.log('Enabled 4x WDF tape saturation on ' + t.name);
  }
});
studio.log('Master ceiling locked to -1.0 dBTP for streaming delivery.');`,
  },
  {
    id: 'macro-midi-arp',
    name: 'Algorithmic Midi-to-Synth Arp Generator',
    description: 'Generates a deterministic 16th-note Minor Pentatonic arpeggio synced to session BPM.',
    code: `const notes = [57, 60, 62, 64, 67, 69, 64, 62]; // A Minor Pentatonic
const clipName = studio.createSynthPattern('trk-keys', notes, 4);
studio.log('Inserted algorithmic MIDI-to-Audio clip: ' + clipName);`,
  },
];

export interface GeneratedMacroAudio {
  sourceId: string;
  clip: AudioClip;
  targetTrackId: string;
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
}

export interface MacroExecutionResult {
  project: DawProject;
  logs: string[];
  generatedClips: GeneratedMacroAudio[];
  error: string | null;
}

function synthesizeMidiNotesPcm(
  notes: number[],
  bpm: number,
  bars: number,
  sampleRate: number
): { left: Float32Array; right: Float32Array; durationSec: number } {
  const stepSec = 60 / bpm / 2; // 8th notes
  const totalSteps = Math.max(4, bars * 8);
  const durationSec = totalSteps * stepSec;
  const totalFrames = Math.floor(durationSec * sampleRate);
  const left = new Float32Array(totalFrames);
  const right = new Float32Array(totalFrames);

  for (let s = 0; s < totalSteps; s++) {
    const midi = notes[s % notes.length] ?? 60;
    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    const startSample = Math.floor(s * stepSec * sampleRate);
    const stepFrames = Math.floor(stepSec * sampleRate);
    const pan = s % 2 === 0 ? -0.35 : 0.35;

    for (let i = 0; i < stepFrames && startSample + i < totalFrames; i++) {
      const t = i / sampleRate;
      const env = Math.min(1, t / 0.008) * Math.exp(-t * 6.5);
      // Band-limited additive saw/tri blend
      const osc =
        Math.sin(2 * Math.PI * freq * t) * 0.55 +
        Math.sin(2 * Math.PI * freq * 2 * t) * 0.22 +
        Math.sin(2 * Math.PI * freq * 3 * t) * 0.1;
      const val = osc * env * 0.35;
      left[startSample + i] += val * (1 - Math.max(0, pan));
      right[startSample + i] += val * (1 + Math.min(0, pan));
    }
  }

  return { left, right, durationSec };
}

export function executeStudioMacroScript(
  code: string,
  project: DawProject,
  playheadSec: number
): MacroExecutionResult {
  const logs: string[] = [];
  const generatedClips: GeneratedMacroAudio[] = [];
  let nextProject: DawProject = structuredClone(project);

  const studioApi = {
    getTracks: (): Track[] => structuredClone(nextProject.tracks),
    getBpm: () => nextProject.bpm,
    renameTrack: (trackId: string, name: string) => {
      nextProject = {
        ...nextProject,
        tracks: nextProject.tracks.map((t) => (t.id === trackId ? { ...t, name } : t)),
      };
    },
    setTrackColor: (trackId: string, color: string) => {
      nextProject = {
        ...nextProject,
        tracks: nextProject.tracks.map((t) =>
          t.id === trackId
            ? {
                ...t,
                color,
                clips: t.clips.map((c) => ({ ...c, color })),
              }
            : t
        ),
      };
    },
    setTrackVolumeDb: (trackId: string, volumeDb: number) => {
      const clamped = Math.max(-48, Math.min(6, Number(volumeDb)));
      nextProject = {
        ...nextProject,
        tracks: nextProject.tracks.map((t) =>
          t.id === trackId ? { ...t, volumeDb: clamped } : t
        ),
      };
    },
    setMasterCeiling: (ceilingDb: number) => {
      nextProject = {
        ...nextProject,
        master: {
          ...nextProject.master,
          limiterEnabled: true,
          limiterCeilingDb: Math.max(-6, Math.min(0, Number(ceilingDb))),
        },
      };
    },
    enableWdfSaturation: (
      trackId: string,
      model: AnalogCircuitModel,
      oversampleFactor: OversampleFactor,
      drive: number
    ) => {
      nextProject = {
        ...nextProject,
        tracks: nextProject.tracks.map((t) =>
          t.id === trackId
            ? {
                ...t,
                fx: {
                  ...t.fx,
                  analog: {
                    ...t.fx.analog,
                    saturationEnabled: true,
                    circuitModel: model,
                    oversampleFactor,
                    saturationDrive: Math.max(0, Math.min(1, drive)),
                  },
                },
              }
            : t
        ),
      };
    },
    createSynthPattern: (trackId: string, notes: number[], bars = 2) => {
      const sr = 48000;
      const pcm = synthesizeMidiNotesPcm(
        Array.isArray(notes) && notes.length > 0 ? notes : [57, 60, 64, 67],
        nextProject.bpm,
        Math.max(1, Math.min(8, bars)),
        sr
      );
      const srcId = `src-macro-${Date.now()}-${generatedClips.length}`;
      const target = nextProject.tracks.find((t) => t.id === trackId) ?? nextProject.tracks[0];
      const clipName = `Macro_Arp_${nextProject.bpm}BPM.wav`;
      const clip: AudioClip = {
        id: `clip-macro-${Date.now()}-${generatedClips.length}`,
        sourceId: srcId,
        name: clipName,
        startTimeSec: Math.max(0, playheadSec),
        durationSec: pcm.durationSec,
        sourceOffsetSec: 0,
        fadeInSec: 0.02,
        fadeOutSec: 0.08,
        fadeInCurve: 'linear',
        fadeOutCurve: 's-curve',
        gainDb: -2,
        timeStretchRate: 1.0,
        pitchShiftSemitones: 0,
        color: target?.color ?? '#34D399',
        origin: 'session',
      };
      if (target) {
        generatedClips.push({
          sourceId: srcId,
          clip,
          targetTrackId: target.id,
          left: pcm.left,
          right: pcm.right,
          sampleRate: sr,
        });
        nextProject = {
          ...nextProject,
          tracks: nextProject.tracks.map((t) =>
            t.id === target.id ? { ...t, clips: [...t.clips, clip] } : t
          ),
        };
      }
      return clipName;
    },
    log: (msg: string) => {
      logs.push(String(msg));
    },
  };

  try {
    const fn = new Function('studio', `"use strict";\n${code}`);
    fn(studioApi);
    if (logs.length === 0) logs.push('Macro executed successfully.');
    return { project: nextProject, logs, generatedClips, error: null };
  } catch (err) {
    return {
      project,
      logs,
      generatedClips: [],
      error: err instanceof Error ? err.message : 'Script execution error',
    };
  }
}

export interface BatchProcessOptions {
  targetLufs: number;
  targetSampleRate: 44100 | 48000 | 96000;
  bitDepth: 16 | 24 | 32;
  applyWdfTape: boolean;
  oversampleFactor: OversampleFactor;
}

export interface BatchProcessOutput {
  wavBuffer: ArrayBuffer;
  achievedLufs: number;
  truePeakDb: number;
  durationSec: number;
}

function resampleLinear(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) return new Float32Array(input);
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const a = input[Math.min(input.length - 1, idx)];
    const b = input[Math.min(input.length - 1, idx + 1)];
    out[i] = a + (b - a) * frac;
  }
  return out;
}

export function processBatchStereoPcm(
  leftIn: Float32Array,
  rightIn: Float32Array,
  sourceSampleRate: number,
  options: BatchProcessOptions
): BatchProcessOutput {
  let procL = resampleLinear(leftIn, sourceSampleRate, options.targetSampleRate);
  let procR = resampleLinear(rightIn, sourceSampleRate, options.targetSampleRate);

  if (options.applyWdfTape) {
    procL = processOversampledAnalog(
      procL,
      options.oversampleFactor,
      0.24,
      0.06,
      'tape-hysteresis'
    );
    procR = processOversampledAnalog(
      procR,
      options.oversampleFactor,
      0.24,
      0.06,
      'tape-hysteresis'
    );
  }

  const currentLufs=calculateIntegratedLufs(procL,procR,options.targetSampleRate);
  const gainDb=currentLufs>-69?Math.max(-18,Math.min(18,options.targetLufs-currentLufs)):0;
  const gainLin = Math.pow(10, gainDb / 20);

  for (let i = 0; i < procL.length; i++) {
    procL[i] = Math.tanh(procL[i] * gainLin * 0.95);
    procR[i] = Math.tanh(procR[i] * gainLin * 0.95);
  }

  const achievedLufs = calculateIntegratedLufs(procL,procR,options.targetSampleRate);
  const truePeakDb = calculateTruePeakDb(procL, procR);
  const wavBuffer = encodeWavBuffer(
    [procL, procR],
    options.targetSampleRate,
    options.bitDepth,
    'tpdf'
  );

  return {
    wavBuffer,
    achievedLufs,
    truePeakDb,
    durationSec: procL.length / options.targetSampleRate,
  };
}
