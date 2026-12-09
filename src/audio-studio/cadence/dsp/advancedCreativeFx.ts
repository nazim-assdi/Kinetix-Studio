/**
 * Offline utility DSP for Cadence Studio's creative effects.
 * Functions accept Float32Array audio and return new arrays without mutating inputs.
 */

export function combFilterSamples(
  input: Float32Array,
  sampleRate: number,
  delayMs: number,
  feedback: number,
  mix: number
): Float32Array {
  const delay = Math.max(1, Math.min(input.length || 1, Math.round(sampleRate * delayMs / 1000)));
  const fb = Math.max(-0.95, Math.min(0.95, feedback));
  const wet = Math.max(0, Math.min(1, mix));
  const out = new Float32Array(input.length);
  const ring = new Float32Array(delay + 1);
  for (let i = 0; i < input.length; i++) {
    const delayed = i >= delay ? ring[(i - delay) % ring.length] : 0;
    const y = input[i] + delayed * fb;
    ring[i % ring.length] = y;
    out[i] = input[i] * (1 - wet) + y * wet;
  }
  return out;
}

/** Single-sideband Hilbert frequency shifter: moves spectral components by Hz, not semitones. */
export function frequencyShiftSamples(
  input: Float32Array,
  sampleRate: number,
  shiftHz: number,
  mix: number
): Float32Array {
  const out = new Float32Array(input.length);
  const wet = Math.max(0, Math.min(1, mix));
  const shift = Math.max(-Math.min(18000, sampleRate * 0.4), Math.min(sampleRate * 0.4, shiftHz));
  const half = 31;
  const taps = half * 2 + 1;
  const kernel = new Float64Array(taps);
  for (let i = 0; i < taps; i++) {
    const offset = i - half;
    if (offset === 0 || offset % 2 === 0) continue;
    const window = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / (taps - 1))
      + 0.08 * Math.cos((4 * Math.PI * i) / (taps - 1));
    kernel[i] = (2 / (Math.PI * offset)) * window;
  }
  let phase = 0;
  const phaseStep = (2 * Math.PI * shift) / sampleRate;
  for (let n = 0; n < input.length; n++) {
    let quadrature = 0;
    for (let k = 0; k < taps; k++) {
      const index = n - k;
      if (index >= 0) quadrature += kernel[k] * input[index];
    }
    const delayedReal = n >= half ? input[n - half] : 0;
    const shifted = delayedReal * Math.cos(phase) - quadrature * Math.sin(phase);
    out[n] = input[n] * (1 - wet) + shifted * wet;
    phase += phaseStep;
    if (phase > Math.PI * 2) phase -= Math.PI * 2;
    else if (phase < -Math.PI * 2) phase += Math.PI * 2;
  }
  return out;
}

export function midSideProcessSamples(
  left: Float32Array,
  right: Float32Array,
  midGainDb: number,
  sideGainDb: number,
  width: number
): { left: Float32Array; right: Float32Array } {
  const length = Math.min(left.length, right.length);
  const midGain = Math.pow(10, Math.max(-24, Math.min(12, midGainDb)) / 20);
  const sideGain = Math.pow(10, Math.max(-24, Math.min(12, sideGainDb)) / 20)
    * Math.max(0, Math.min(2, width));
  const outL = new Float32Array(length);
  const outR = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const mid = (left[i] + right[i]) * 0.5 * midGain;
    const side = (left[i] - right[i]) * 0.5 * sideGain;
    outL[i] = Math.max(-1, Math.min(1, mid + side));
    outR[i] = Math.max(-1, Math.min(1, mid - side));
  }
  return { left: outL, right: outR };
}

export function transientGateSamples(
  input: Float32Array,
  sampleRate: number,
  thresholdDb: number,
  holdMs: number,
  releaseMs: number
): Float32Array {
  const threshold = Math.pow(10, thresholdDb / 20);
  const holdSamples = Math.max(0, Math.round(sampleRate * holdMs / 1000));
  const attackCoeff = Math.exp(-1 / Math.max(1, sampleRate * 0.0015));
  const releaseCoeff = Math.exp(-1 / Math.max(1, sampleRate * releaseMs / 1000));
  const out = new Float32Array(input.length);
  let envelope = 0;
  let gain = 0;
  let hold = 0;
  for (let i = 0; i < input.length; i++) {
    const level = Math.abs(input[i]);
    const c = level > envelope ? attackCoeff : releaseCoeff;
    envelope = c * envelope + (1 - c) * level;
    if (envelope >= threshold) hold = holdSamples;
    else if (hold > 0) hold--;
    const target = envelope >= threshold || hold > 0 ? 1 : 0;
    const coeff = target > gain ? attackCoeff : releaseCoeff;
    gain = coeff * gain + (1 - coeff) * target;
    out[i] = input[i] * gain;
  }
  return out;
}

export function gateExpanderSamples(
  input: Float32Array,
  sampleRate: number,
  thresholdDb: number,
  ratio: number,
  rangeDb: number,
  attackMs: number,
  releaseMs: number
): Float32Array {
  const threshold = Math.pow(10, thresholdDb / 20);
  const maxReduction = Math.max(0, Math.min(60, rangeDb));
  const attack = Math.exp(-1 / Math.max(1, sampleRate * attackMs / 1000));
  const release = Math.exp(-1 / Math.max(1, sampleRate * releaseMs / 1000));
  const out = new Float32Array(input.length);
  let env = 0;
  let gain = 1;
  for (let i = 0; i < input.length; i++) {
    const level = Math.abs(input[i]);
    const coeff = level > env ? attack : release;
    env = coeff * env + (1 - coeff) * level;
    const below = env > 1e-9 && env < threshold
      ? Math.min(maxReduction, (thresholdDb - 20 * Math.log10(env)) * Math.max(0, ratio - 1))
      : env <= 1e-9 ? maxReduction : 0;
    const target = Math.pow(10, -below / 20);
    const smoothing = target < gain ? attack : release;
    gain = smoothing * gain + (1 - smoothing) * target;
    out[i] = input[i] * gain;
  }
  return out;
}

export function hardTuneSamples(
  input: Float32Array,
  sampleRate: number,
  key: string,
  scale: 'Major' | 'Minor' | 'Chromatic' | 'Pentatonic',
  speedMs: number,
  mix: number,
  pitchOffsetsCents: number[] = []
): Float32Array {
  const out = new Float32Array(input.length);
  const wet = Math.max(0, Math.min(1, mix));
  if (wet <= 0 || input.length < 1024) return new Float32Array(input);
  const keyAliases: Record<string, number> = {
    C: 0, 'B#': 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3,
    E: 4, Fb: 4, F: 5, 'E#': 5, 'F#': 6, Gb: 6, G: 7,
    'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11, Cb: 11,
  };
  const root = keyAliases[key] ?? 0;
  const scales: Record<typeof scale, number[]> = {
    Major: [0, 2, 4, 5, 7, 9, 11],
    Minor: [0, 2, 3, 5, 7, 8, 10],
    Chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    Pentatonic: [0, 2, 4, 7, 9],
  };
  const allowed = scales[scale].map((v) => (v + root) % 12);
  const windowSize = 2048;
  const hop = 1024;
  const window = new Float32Array(windowSize);
  for (let i = 0; i < windowSize; i++) window[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (windowSize - 1));
  const accum = new Float64Array(input.length + windowSize);
  const weights = new Float64Array(input.length + windowSize);
  const minLag = Math.max(2, Math.floor(sampleRate / 500));
  const maxLag = Math.min(windowSize >> 1, Math.floor(sampleRate / 70));
  const speed = Math.max(1, speedMs) / 1000;
  for (let start = 0; start < input.length; start += hop) {
    const frame = new Float32Array(windowSize);
    let energy = 0;
    for (let i = 0; i < windowSize; i++) {
      const index = Math.min(input.length - 1, start + i);
      frame[i] = input[index] * window[i];
      energy += frame[i] * frame[i];
    }
    if (energy / windowSize < 1e-7) {
      for (let i = 0; i < windowSize && start + i < accum.length; i++) {
        accum[start + i] += input[Math.min(input.length - 1, start + i)] * window[i] * window[i];
        weights[start + i] += window[i] * window[i];
      }
      continue;
    }
    let bestLag = 0;
    let bestCorr = 0;
    const usableMaxLag = Math.min(maxLag, windowSize - 256);
    for (let lag = minLag; lag <= usableMaxLag; lag++) {
      let dot = 0;
      let e0 = 0;
      let e1 = 0;
      for (let i = 0; i < windowSize - lag; i += 2) {
        const x = frame[i];
        const y = frame[i + lag];
        dot += x * y;
        e0 += x * x;
        e1 += y * y;
      }
      const corr = dot / Math.sqrt(Math.max(1e-12, e0 * e1));
      if (corr > bestCorr) { bestCorr = corr; bestLag = lag; }
    }
    let shiftSemitones = 0;
    if (bestLag > 0 && bestCorr > 0.5) {
      const frequency = sampleRate / bestLag;
      const midi = 69 + 12 * Math.log2(frequency / 440);
      const nearest = Math.round(midi);
      const pitchClass = ((nearest % 12) + 12) % 12;
      let bestNote = nearest;
      let bestDistance = 99;
      for (let offset = -2; offset <= 2; offset++) {
        const candidate = nearest + offset;
        const pc = ((candidate % 12) + 12) % 12;
        if (!allowed.includes(pc)) continue;
        const distance = Math.abs(candidate - midi);
        if (distance < bestDistance) { bestDistance = distance; bestNote = candidate; }
      }
      if (bestDistance < 99) {
        const timeBlend = Math.min(1, hop / (sampleRate * speed));
        const curveIndex = Math.min(7, Math.floor((start / Math.max(1, input.length)) * 8));
        const manualOffset = Number.isFinite(pitchOffsetsCents[curveIndex]) ? pitchOffsetsCents[curveIndex] / 100 : 0;
        shiftSemitones = ((bestNote - midi) + manualOffset) * timeBlend;
      }
      void pitchClass;
    }
    const factor = Math.pow(2, shiftSemitones / 12);
    const center = (windowSize - 1) * 0.5;
    for (let i = 0; i < windowSize; i++) {
      const sourcePos = Math.max(0, Math.min(windowSize - 1,
        center + (i - center) * factor));
      const idx = Math.floor(sourcePos);
      const frac = sourcePos - idx;
      const a = frame[idx];
      const b = frame[Math.min(windowSize - 1, idx + 1)];
      const tuned = a + (b - a) * frac;
      const dry = input[Math.min(input.length - 1, start + i)];
      const value = dry * (1 - wet) + tuned * wet;
      const w = window[i];
      if (start + i < accum.length) {
        accum[start + i] += value * w;
        weights[start + i] += w;
      }
    }
  }
  for (let i = 0; i < input.length; i++) out[i] = weights[i] > 1e-7 ? accum[i] / weights[i] : input[i];
  return out;
}
