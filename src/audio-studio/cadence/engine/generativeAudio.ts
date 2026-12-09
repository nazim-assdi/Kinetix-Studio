/**
 * Procedural Generative Foley, BPM-Locked Loop & MIDI-to-Vocal Guide Synthesizer
 * Generates real stereo PCM AudioBuffers locked to project BPM and musical key.
 */

const NOTE_BASE_HZ: Record<string, number> = {
  C: 130.81,
  'C#': 138.59,
  D: 146.83,
  Eb: 155.56,
  E: 164.81,
  F: 174.61,
  'F#': 185.0,
  G: 196.0,
  Ab: 207.65,
  A: 220.0,
  Bb: 233.08,
  B: 246.94,
};

function pseudoNoise(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

export function generatePromptAudioBuffer(
  ctx: BaseAudioContext,
  prompt: string,
  bpm: number,
  musicalKey: string,
  durationSec = 4
): AudioBuffer {
  const sr = ctx.sampleRate || 48000;
  const len = Math.max(sr, Math.floor(durationSec * sr));
  const buf = ctx.createBuffer(2, len, sr);
  const L = buf.getChannelData(0);
  const R = buf.getChannelData(1);

  const lower = prompt.toLowerCase();
  const rootHz = NOTE_BASE_HZ[musicalKey] ?? 220;
  const beatSec = 60 / Math.max(40, bpm);

  const isRiser = lower.includes('riser') || lower.includes('sweep') || lower.includes('whoosh');
  const isImpact = lower.includes('impact') || lower.includes('boom') || lower.includes('hit') || lower.includes('slam');
  const isFootsteps = lower.includes('footstep') || lower.includes('gravel') || lower.includes('walk') || lower.includes('foley');
  const isRain = lower.includes('rain') || lower.includes('wind') || lower.includes('texture') || lower.includes('ambient');
  const isLoop = lower.includes('arp') || lower.includes('loop') || lower.includes('bass') || lower.includes('synth') || (!isRiser && !isImpact && !isFootsteps && !isRain);

  if (isImpact) {
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const freq = 42 + 140 * Math.exp(-t * 22);
      const sub = Math.tanh(Math.sin(2 * Math.PI * freq * t) * 1.8) * Math.exp(-t * 2.4);
      const crunch = pseudoNoise(i) * Math.exp(-t * 11) * 0.35;
      L[i] += (sub * 0.72 + crunch * 0.9);
      R[i] += (sub * 0.72 + crunch * 1.05);
    }
  }

  if (isRiser) {
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const p = t / durationSec;
      const freq = rootHz * (0.5 + p * 5.5);
      const osc = Math.sin(2 * Math.PI * freq * t) * 0.3 + Math.sin(4 * Math.PI * freq * t) * 0.15;
      const air = pseudoNoise(i * 1.3) * p * 0.38;
      const env = Math.pow(p, 1.8) * Math.min(1, (durationSec - t) * 20);
      L[i] += (osc + air * 0.85) * env;
      R[i] += (osc + air * 1.15) * env;
    }
  }

  if (isFootsteps) {
    const stepPeriod = beatSec;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const stepIdx = Math.floor(t / stepPeriod);
      const localT = t % stepPeriod;
      const env = Math.exp(-localT * 38);
      const thud = Math.sin(2 * Math.PI * (95 - stepIdx % 2 * 12) * localT) * Math.exp(-localT * 55) * 0.55;
      const grit = pseudoNoise(i + stepIdx * 97) * env * 0.42;
      const panL = stepIdx % 2 === 0 ? 1.0 : 0.75;
      const panR = stepIdx % 2 === 0 ? 0.75 : 1.0;
      L[i] += (thud + grit) * panL;
      R[i] += (thud + grit) * panR;
    }
  }

  if (isRain) {
    let lpL = 0;
    let lpR = 0;
    for (let i = 0; i < len; i++) {
      const nL = pseudoNoise(i * 1.7);
      const nR = pseudoNoise(i * 2.3 + 51);
      lpL = lpL * 0.82 + nL * 0.18;
      lpR = lpR * 0.82 + nR * 0.18;
      const droplet = (i % 1973 < 28) ? Math.sin(2 * Math.PI * 2400 * (i / sr)) * 0.08 : 0;
      L[i] += lpL * 0.45 + droplet;
      R[i] += lpR * 0.45 - droplet * 0.6;
    }
  }

  if (isLoop) {
    const stepSec = beatSec / 2; // 8th-note arpeggio locked to project BPM
    const minorIntervals = [0, 3, 7, 10, 12, 7, 3, 10];
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const step = Math.floor(t / stepSec);
      const localT = t % stepSec;
      const semi = minorIntervals[step % minorIntervals.length];
      const freq = rootHz * Math.pow(2, semi / 12);
      const env = Math.min(1, localT * 70) * Math.exp(-localT * 6.5);
      const oscL =
        Math.sin(2 * Math.PI * (freq - 0.5) * t) * 0.45 +
        Math.sin(4 * Math.PI * freq * t) * 0.22 +
        Math.sin(6 * Math.PI * freq * t) * 0.1;
      const oscR =
        Math.sin(2 * Math.PI * (freq + 0.5) * t + 0.3) * 0.45 +
        Math.sin(4 * Math.PI * freq * t + 0.2) * 0.22 +
        Math.sin(6 * Math.PI * freq * t) * 0.1;
      L[i] += oscL * env * 0.5;
      R[i] += oscR * env * 0.5;
    }
  }

  return buf;
}

/**
 * Ethical MIDI-to-Vocal Guide Synthesizer:
 * Tokenizes typed lyrics into syllables paced to project BPM and synthesizes
 * formant-filtered pitch-quantized guide vocals.
 */
export function generateMidiToVocalGuide(
  ctx: BaseAudioContext,
  lyrics: string,
  bpm: number,
  musicalKey: string,
  melodyPattern: 'anthem' | 'ballad' | 'hook' = 'anthem'
): AudioBuffer {
  const sr = ctx.sampleRate || 48000;
  const syllables = lyrics
    .trim()
    .split(/[\s-]+/)
    .filter(Boolean);
  const count = Math.max(4, syllables.length);
  const noteDurSec = 60 / Math.max(40, bpm);
  const totalSec = count * noteDurSec;
  const len = Math.floor(totalSec * sr);
  const buf = ctx.createBuffer(2, len, sr);
  const L = buf.getChannelData(0);
  const R = buf.getChannelData(1);

  const rootHz = (NOTE_BASE_HZ[musicalKey] ?? 220) * 2; // Vocal register (C4..B4)
  const patterns: Record<string, number[]> = {
    anthem: [0, 3, 5, 7, 10, 7, 5, 3],
    ballad: [0, 2, 3, 7, 5, 3, 2, 0],
    hook: [7, 10, 12, 10, 7, 5, 7, 12],
  };
  const scale = patterns[melodyPattern] ?? patterns.anthem;

  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const sylIdx = Math.min(count - 1, Math.floor(t / noteDurSec));
    const localT = t % noteDurSec;
    const semi = scale[sylIdx % scale.length];
    const baseFreq = rootHz * Math.pow(2, semi / 12);
    const vibrato = 1 + 0.009 * Math.sin(2 * Math.PI * 5.4 * t) * Math.min(1, localT * 3);
    const f = baseFreq * vibrato;

    // Select vowel formant shift from syllable characters
    const syl = syllables[sylIdx % syllables.length] ?? 'la';
    const vowelSeed = (syl.charCodeAt(0) % 5);
    const f1Mult = 2.0 + vowelSeed * 0.35;
    const f2Mult = 4.5 + vowelSeed * 0.6;

    const env = Math.min(1, localT * 24) * Math.min(1, (noteDurSec - localT) * 18);
    const carrier =
      Math.sin(2 * Math.PI * f * t) * 0.42 +
      Math.sin(2 * Math.PI * f * f1Mult * t) * 0.25 +
      Math.sin(2 * Math.PI * f * f2Mult * t) * 0.14;
    const consonantBreath = pseudoNoise(i) * Math.exp(-localT * 45) * 0.12;
    const sample = (carrier + consonantBreath) * env * 0.45;

    L[i] = sample;
    R[i] = sample;
  }

  return buf;
}
