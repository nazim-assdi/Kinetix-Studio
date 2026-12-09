export type SynthWaveform = 'sawtooth' | 'square' | 'triangle' | 'fm-bell';

export interface DrumStepPattern {
  kick: boolean[];
  snare: boolean[];
  hat: boolean[];
  clap: boolean[];
}

export interface SynthSequenceNote {
  step: number; // 16th-note step index; may extend across multiple bars
  midi: number; // e.g., 57 = A3
  durationSteps: number; // 1..4
}

export interface PitchDetectionResult {
  freqHz: number;
  noteName: string;
  octave: number;
  cents: number;
  confidence: number;
}

const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function computeClipPeakDb(
  left: Float32Array,
  right: Float32Array,
  startSample = 0,
  lengthSamples = left.length
): number {
  const s0 = Math.max(0, Math.floor(startSample));
  const s1 = Math.min(left.length, Math.floor(s0 + Math.max(1, lengthSamples)));
  let peak = 0;
  for (let i = s0; i < s1; i++) {
    const aL = Math.abs(left[i]);
    const aR = i < right.length ? Math.abs(right[i]) : aL;
    if (aL > peak) peak = aL;
    if (aR > peak) peak = aR;
  }
  if (peak < 1e-7) return -96;
  return Number((20 * Math.log10(peak)).toFixed(2));
}

export function computeNormalizeGainDb(peakDb: number, targetDb = -0.5): number {
  if (peakDb <= -90) return 0;
  const delta = targetDb - peakDb;
  return Math.max(-24, Math.min(18, Number(delta.toFixed(1))));
}

export function reverseStereoData(
  left: Float32Array,
  right: Float32Array
): { left: Float32Array; right: Float32Array } {
  const n = left.length;
  const outL = new Float32Array(n);
  const outR = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    outL[i] = left[n - 1 - i];
    outR[i] = right[Math.min(right.length - 1, n - 1 - i)];
  }
  return { left: outL, right: outR };
}

export function detectPitchAutocorrelation(
  samples: Float32Array,
  sampleRate: number,
  referenceA4Hz = 440
): PitchDetectionResult | null {
  const n = Math.min(samples.length, 4096);
  if (n < 512) return null;

  let rmsSq = 0;
  for (let i = 0; i < n; i++) {
    rmsSq += samples[i] * samples[i];
  }
  const rms = Math.sqrt(rmsSq / n);
  if (rms < 0.008) return null;

  const minLag = Math.max(8, Math.floor(sampleRate / 1200));
  const maxLag = Math.min(Math.floor(n / 2) - 2, Math.floor(sampleRate / 65));
  if (maxLag <= minLag + 2) return null;

  // Normalized Square Difference Function (NSDF / McLeod style)
  const nsdf = new Float32Array(maxLag + 1);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let acf = 0;
    let energy = 0;
    const limit = n - lag;
    for (let i = 0; i < limit; i++) {
      const a = samples[i];
      const b = samples[i + lag];
      acf += a * b;
      energy += a * a + b * b;
    }
    nsdf[lag] = energy > 1e-12 ? (2 * acf) / energy : 0;
  }

  // Pick first major peak above 0.72 * globalMax so we lock onto fundamental rather than sub-octave
  let globalMax = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (nsdf[lag] > globalMax) globalMax = nsdf[lag];
  }
  if (globalMax < 0.45) return null;

  const threshold = Math.max(0.45, globalMax * 0.85);
  let bestLag = -1;
  let inPositive = false;
  let localPeakLag = -1;
  let localPeakVal = -1;

  for (let lag = minLag; lag <= maxLag; lag++) {
    const v = nsdf[lag];
    if (v > 0) {
      inPositive = true;
      if (v > localPeakVal) {
        localPeakVal = v;
        localPeakLag = lag;
      }
    } else if (inPositive) {
      if (localPeakVal >= threshold) {
        bestLag = localPeakLag;
        break;
      }
      inPositive = false;
      localPeakVal = -1;
    }
  }
  if (bestLag < 0) bestLag = localPeakLag > 0 ? localPeakLag : minLag;

  // Parabolic interpolation for sub-sample frequency precision
  let refinedLag = bestLag;
  if (bestLag > minLag && bestLag < maxLag) {
    const y0 = nsdf[bestLag - 1];
    const y1 = nsdf[bestLag];
    const y2 = nsdf[bestLag + 1];
    const denom = 2 * (2 * y1 - y0 - y2);
    if (Math.abs(denom) > 1e-9) {
      refinedLag += Math.max(-0.5, Math.min(0.5, (y2 - y0) / denom));
    }
  }

  const freqHz = sampleRate / refinedLag;
  if (!Number.isFinite(freqHz) || freqHz <= 20) return null;

  const midiFloat = 69 + 12 * Math.log2(freqHz / referenceA4Hz);
  const nearestMidi = Math.round(midiFloat);
  const cents = Math.round((midiFloat - nearestMidi) * 100);
  const noteIdx = ((nearestMidi % 12) + 12) % 12;
  const octave = Math.floor(nearestMidi / 12) - 1;

  return {
    freqHz: Number(freqHz.toFixed(2)),
    noteName: NOTE_NAMES[noteIdx],
    octave,
    cents,
    confidence: Number(Math.max(0, Math.min(1, globalMax)).toFixed(2)),
  };
}

function pseudoNoise(idx: number): number {
  const x = Math.sin(idx * 12.9898 + 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

export function synthesizeDrumStepBuffer(
  pattern: DrumStepPattern,
  bpm: number,
  sampleRate: number,
  swingPct = 0
): { left: Float32Array; right: Float32Array } {
  const safeBpm = Math.max(40, Math.min(240, bpm));
  const stepSec = 60 / safeBpm / 4; // 16th note
  const barSec = stepSec * 16;
  const totalSamples = Math.max(1024, Math.floor(barSec * sampleRate));
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  const swingOffset = (Math.max(0, Math.min(50, swingPct)) / 100) * stepSec * 0.5;

  for (let step = 0; step < 16; step++) {
    const startSec = step * stepSec + (step % 2 === 1 ? swingOffset : 0);
    const startIdx = Math.floor(startSec * sampleRate);

    if (pattern.kick[step]) {
      const len = Math.floor(0.32 * sampleRate);
      let phase = 0;
      for (let i = 0; i < len && startIdx + i < totalSamples; i++) {
        const t = i / sampleRate;
        const freq = 44 + 105 * Math.exp(-t * 28);
        phase += (2 * Math.PI * freq) / sampleRate;
        const env = Math.exp(-t * 9.5);
        const s = Math.sin(phase) * env * 0.78;
        left[startIdx + i] += s;
        right[startIdx + i] += s;
      }
    }

    if (pattern.snare[step]) {
      const len = Math.floor(0.22 * sampleRate);
      for (let i = 0; i < len && startIdx + i < totalSamples; i++) {
        const t = i / sampleRate;
        const body = Math.sin(2 * Math.PI * 188 * t) * Math.exp(-t * 22) * 0.36;
        const snap = pseudoNoise(step * 4096 + i) * Math.exp(-t * 16) * 0.42;
        const s = body + snap;
        left[startIdx + i] += s;
        right[startIdx + i] += s * 0.96;
      }
    }

    if (pattern.hat[step]) {
      const len = Math.floor(0.08 * sampleRate);
      let prevN = 0;
      for (let i = 0; i < len && startIdx + i < totalSamples; i++) {
        const t = i / sampleRate;
        const raw = pseudoNoise(step * 8192 + i);
        const hp = raw - prevN * 0.85;
        prevN = raw;
        const metal = Math.sin(2 * Math.PI * 6420 * t) * 0.14;
        const env = Math.exp(-t * 48);
        const s = (hp * 0.34 + metal) * env;
        left[startIdx + i] += s * 0.85;
        right[startIdx + i] += s * 1.05;
      }
    }

    if (pattern.clap[step]) {
      const len = Math.floor(0.24 * sampleRate);
      for (let i = 0; i < len && startIdx + i < totalSamples; i++) {
        const t = i / sampleRate;
        const burst =
          t < 0.04
            ? Math.abs(Math.sin(t * Math.PI * 100))
            : Math.exp(-(t - 0.04) * 18);
        const s = pseudoNoise(step * 12288 + i) * burst * 0.38;
        left[startIdx + i] += s * 1.04;
        right[startIdx + i] += s * 0.86;
      }
    }
  }

  for (let i = 0; i < totalSamples; i++) {
    left[i] = Math.tanh(left[i]);
    right[i] = Math.tanh(right[i]);
  }
  return { left, right };
}

export function synthesizePolySynthBuffer(
  notes: SynthSequenceNote[],
  waveform: SynthWaveform,
  bpm: number,
  sampleRate: number,
  cutoffHz = 3600,
  drive = 0.25
): { left: Float32Array; right: Float32Array } {
  const safeBpm = Math.max(40, Math.min(240, bpm));
  const stepSec = 60 / safeBpm / 4;
  const barSec = stepSec * 16;
  const requiredSteps = notes.reduce(
    (maxStep, note) =>
      Math.max(maxStep, Math.max(0, note.step) + Math.max(1, note.durationSteps)),
    16
  );
  const bars = Math.max(1, Math.min(16, Math.ceil(requiredSteps / 16)));
  const totalSamples = Math.max(1024, Math.floor(barSec * bars * sampleRate));
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);

  for (const note of notes) {
    const startIdx = Math.floor(Math.max(0, note.step) * stepSec * sampleRate);
    const durSec = Math.max(0.08, note.durationSteps * stepSec);
    const lenSamples = Math.floor(durSec * sampleRate);
    const freq = midiToFreq(note.midi);

    for (let i = 0; i < lenSamples && startIdx + i < totalSamples; i++) {
      const t = i / sampleRate;
      const p = (t * freq) % 1;
      const pDetune = (t * freq * 1.004) % 1;

      let oscL = 0;
      let oscR = 0;
      if (waveform === 'sawtooth') {
        oscL = p * 2 - 1;
        oscR = pDetune * 2 - 1;
      } else if (waveform === 'square') {
        oscL = p < 0.5 ? 0.8 : -0.8;
        oscR = pDetune < 0.5 ? 0.8 : -0.8;
      } else if (waveform === 'triangle') {
        oscL = 1 - 4 * Math.abs(p - 0.5);
        oscR = 1 - 4 * Math.abs(pDetune - 0.5);
      } else {
        // FM bell
        const mod = Math.sin(2 * Math.PI * freq * 2.0 * t) * Math.exp(-t * 5) * 2.2;
        oscL = Math.sin(2 * Math.PI * freq * t + mod);
        oscR = Math.sin(2 * Math.PI * freq * 1.003 * t + mod);
      }

      const attack = Math.min(1, t / 0.012);
      const release = Math.min(1, (durSec - t) / 0.045);
      const env = Math.max(0, Math.min(1, attack * release * Math.exp(-t * 1.6)));

      left[startIdx + i] += oscL * env * 0.28;
      right[startIdx + i] += oscR * env * 0.28;
    }
  }

  // 1-pole resonant lowpass smoothing + subtle analog drive
  const alpha = Math.min(0.99, Math.max(0.02, 1 - Math.exp((-2 * Math.PI * cutoffHz) / sampleRate)));
  const driveGain = 1 + Math.max(0, Math.min(1, drive)) * 2.5;
  let lpL = 0;
  let lpR = 0;
  for (let i = 0; i < totalSamples; i++) {
    lpL += alpha * (left[i] - lpL);
    lpR += alpha * (right[i] - lpR);
    left[i] = Math.tanh(lpL * driveGain) * 0.85;
    right[i] = Math.tanh(lpR * driveGain) * 0.85;
  }

  return { left, right };
}
