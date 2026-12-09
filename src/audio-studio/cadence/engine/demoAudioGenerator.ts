/**
 * Deterministic Studio Demo Audio Generator
 * Synthesizes 4 tempo-locked (120 BPM, 16 seconds = 8 bars) stereo AudioBuffers
 * for immediate multi-track DAW playback, DSP processing, and Mid-Side stem separation.
 */

function createStereoBuffer(
  ctx: BaseAudioContext,
  durationSec: number,
  sampleRate = 48000
): AudioBuffer {
  return ctx.createBuffer(2, Math.floor(durationSec * sampleRate), sampleRate);
}

export function generateStudioSeedStems(
  ctx: BaseAudioContext,
  bpm = 120
): Record<string, AudioBuffer> {
  const sr = ctx.sampleRate || 48000;
  const durationSec = 16;
  const beatSec = 60 / bpm;

  // 1. Drum Kit Bus (Kick, Snare, Closed Hats)
  const drums = createStereoBuffer(ctx, durationSec, sr);
  const dL = drums.getChannelData(0);
  const dR = drums.getChannelData(1);
  const totalBeats = Math.floor(durationSec / beatSec);

  for (let b = 0; b < totalBeats; b++) {
    const beatSample = Math.floor(b * beatSec * sr);
    // Kick on 1 & 3 (and syncopated &)
    if (b % 2 === 0) {
      const kickLen = Math.floor(0.24 * sr);
      for (let i = 0; i < kickLen && beatSample + i < dL.length; i++) {
        const t = i / sr;
        const freq = 48 + 115 * Math.exp(-t * 36);
        const env = Math.exp(-t * 14);
        const s = Math.tanh(Math.sin(2 * Math.PI * freq * t) * 1.6) * env * 0.65;
        dL[beatSample + i] += s;
        dR[beatSample + i] += s;
      }
    }
    // Snare on 2 & 4
    if (b % 2 === 1) {
      const snareLen = Math.floor(0.18 * sr);
      for (let i = 0; i < snareLen && beatSample + i < dL.length; i++) {
        const t = i / sr;
        const body = Math.sin(2 * Math.PI * 195 * t) * Math.exp(-t * 24) * 0.35;
        // Deterministic pseudo-random noise
        const n = Math.sin(i * 12.9898 + b * 78.233) * 43758.5453;
        const noise = ((n - Math.floor(n)) * 2 - 1) * Math.exp(-t * 28) * 0.32;
        dL[beatSample + i] += body + noise * 0.95;
        dR[beatSample + i] += body + noise * 1.05;
      }
    }
    // Eighth-note stereo hi-hats
    for (let sub = 0; sub < 2; sub++) {
      const hatSample = beatSample + Math.floor((sub * 0.5) * beatSec * sr);
      const hatLen = Math.floor(0.055 * sr);
      for (let i = 0; i < hatLen && hatSample + i < dL.length; i++) {
        const t = i / sr;
        const n = Math.sin((i + sub * 17) * 91.73) * 19283.11;
        const noise = ((n - Math.floor(n)) * 2 - 1) * Math.exp(-t * 65);
        const metallic = Math.sin(2 * Math.PI * 8400 * t) * 0.25;
        const val = (noise * 0.16 + metallic * Math.exp(-t * 70)) * (sub === 0 ? 1 : 0.65);
        dL[hatSample + i] += val * 1.15;
        dR[hatSample + i] += val * 0.85;
      }
    }
  }

  // 2. Analog Sub Bass (A minor progression: A1, F1, C2, G1)
  const bass = createStereoBuffer(ctx, durationSec, sr);
  const bL = bass.getChannelData(0);
  const bR = bass.getChannelData(1);
  const bassNotes = [55.0, 55.0, 43.65, 43.65, 65.41, 65.41, 49.0, 49.0]; // 2 sec per bar / 2
  for (let i = 0; i < bL.length; i++) {
    const t = i / sr;
    const step = Math.floor(t / (beatSec * 2)) % bassNotes.length;
    const stepT = t % (beatSec * 2);
    const freq = bassNotes[step];
    const env = Math.min(1, stepT * 45) * Math.exp(-stepT * 1.4);
    const fundamental = Math.sin(2 * Math.PI * freq * t);
    const second = Math.sin(2 * Math.PI * freq * 2 * t) * 0.38;
    const third = Math.sin(2 * Math.PI * freq * 3 * t) * 0.15;
    const sample = (fundamental + second + third) * env * 0.42;
    bL[i] = sample;
    bR[i] = sample;
  }

  // 3. Wide Stereo Pad & Rhodes (Deliberately wide Mid+Side stereo image)
  const keys = createStereoBuffer(ctx, durationSec, sr);
  const kL = keys.getChannelData(0);
  const kR = keys.getChannelData(1);
  const chords = [
    [220.0, 261.63, 329.63, 392.0], // Am7
    [174.61, 220.0, 261.63, 329.63], // Fmaj7
    [261.63, 329.63, 392.0, 493.88], // Cmaj7
    [196.0, 246.94, 293.66, 392.0], // G6
  ];
  for (let i = 0; i < kL.length; i++) {
    const t = i / sr;
    const barIdx = Math.floor(t / 4) % chords.length;
    const localT = t % 4;
    const env = Math.min(1, localT * 2.5) * Math.min(1, (4 - localT) * 3.0);
    const chord = chords[barIdx];
    let lSum = 0;
    let rSum = 0;
    for (let n = 0; n < chord.length; n++) {
      const f = chord[n];
      // Slight L/R detuning creates genuine Side information for Mid-Side separation
      const oscL = Math.sin(2 * Math.PI * (f - 0.6) * t) + 0.25 * Math.sin(4 * Math.PI * f * t);
      const oscR = Math.sin(2 * Math.PI * (f + 0.6) * t + 0.7) + 0.25 * Math.sin(4 * Math.PI * f * t + 0.4);
      const panOffset = n % 2 === 0 ? 0.75 : 1.25;
      lSum += oscL * (2 - panOffset) * 0.1;
      rSum += oscR * panOffset * 0.1;
    }
    kL[i] = lSum * env;
    kR[i] = rSum * env;
  }

  // 4. Lead Vocal Formant Synth (Center-panned, 12 seconds starting at 0s inside clip)
  const vocal = createStereoBuffer(ctx, 12, sr);
  const vL = vocal.getChannelData(0);
  const vR = vocal.getChannelData(1);
  const melody = [
    440.0, 523.25, 493.88, 392.0,
    440.0, 587.33, 523.25, 440.0,
    392.0, 440.0, 523.25, 659.25,
  ];
  for (let i = 0; i < vL.length; i++) {
    const t = i / sr;
    const noteIdx = Math.floor(t / 1.0) % melody.length;
    const noteT = t % 1.0;
    const baseF = melody[noteIdx];
    const vibrato = 1 + 0.006 * Math.sin(2 * Math.PI * 5.2 * t);
    const f = baseF * vibrato;
    const env = Math.min(1, noteT * 14) * Math.exp(-noteT * 1.8);
    // Formant-like harmonics around 900Hz & 2200Hz
    const carrier =
      Math.sin(2 * Math.PI * f * t) * 0.45 +
      Math.sin(2 * Math.PI * f * 2 * t) * 0.28 +
      Math.sin(2 * Math.PI * f * 3 * t) * 0.18 +
      Math.sin(2 * Math.PI * f * 5 * t) * 0.08;
    const breath = (Math.sin(i * 45.21) * 0.5) * 0.015 * env;
    const sample = carrier * env * 0.36 + breath;
    // Center panned so Mid-Side Vocal Isolation cleanly extracts it
    vL[i] = sample;
    vR[i] = sample;
  }

  return {
    'src-drums': drums,
    'src-bass': bass,
    'src-keys': keys,
    'src-vocal': vocal,
  };
}
