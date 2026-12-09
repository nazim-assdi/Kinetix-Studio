/**
 * Additional offline mastering, restoration, spatial and vocal DSP.
 * All routines are deterministic and return new arrays; none mutate source input.
 */

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const dbToGain = (db: number) => Math.pow(10, db / 20);

function lowpass(input: Float32Array, sampleRate: number, cutoff: number): Float32Array {
  const out = new Float32Array(input.length);
  const a = Math.exp(-2 * Math.PI * clamp(cutoff, 20, sampleRate * 0.45) / sampleRate);
  let z = 0;
  for (let i = 0; i < input.length; i++) {
    z = (1 - a) * input[i] + a * z;
    out[i] = z;
  }
  return out;
}

function interpolate(input: Float32Array, position: number): number {
  const p = clamp(position, 0, Math.max(0, input.length - 1));
  const i = Math.floor(p);
  const f = p - i;
  return (input[i] ?? 0) * (1 - f) + (input[Math.min(input.length - 1, i + 1)] ?? 0) * f;
}

export function subHarmonicAlignSamples(
  left: Float32Array, right: Float32Array, sampleRate: number,
  cutoffHz: number, maxDelayMs: number, mix: number
): { left: Float32Array; right: Float32Array; offsetSamples: number } {
  const length = Math.min(left.length, right.length);
  const l = left.subarray(0, length);
  const r = right.subarray(0, length);
  const lowL = lowpass(l, sampleRate, cutoffHz);
  const lowR = lowpass(r, sampleRate, cutoffHz);
  const maxLag = clamp(Math.round(sampleRate * maxDelayMs / 1000), 0, Math.min(512, Math.floor(length / 8)));
  let bestLag = 0;
  let bestScore = -Infinity;
  const stride = Math.max(1, Math.floor(sampleRate / 12000));
  for (let lag = -maxLag; lag <= maxLag; lag++) {
    let dot = 0, energyL = 0, energyR = 0;
    for (let i = maxLag; i < length - maxLag; i += stride) {
      const a = lowL[i];
      const b = lowR[i + lag];
      dot += a * b;
      energyL += a * a;
      energyR += b * b;
    }
    const score = dot / Math.sqrt(Math.max(1e-15, energyL * energyR));
    if (score > bestScore) { bestScore = score; bestLag = lag; }
  }
  const wet = clamp(mix, 0, 1);
  const outL = new Float32Array(length);
  const outR = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const alignedLowL = lowL[i];
    const alignedLowR = interpolate(lowR, i + bestLag);
    outL[i] = l[i] + (alignedLowL - lowL[i]) * wet;
    outR[i] = r[i] + (alignedLowR - lowR[i]) * wet;
  }
  return { left: outL, right: outR, offsetSamples: bestLag };
}

export function spectralRepairSamples(
  input: Float32Array, sampleRate: number, sensitivity: number, windowMs: number, mix: number
): Float32Array {
  const out = new Float32Array(input);
  const radius = clamp(Math.round(sampleRate * windowMs / 2000), 2, 64);
  const wet = clamp(mix, 0, 1);
  const thresholdScale = clamp(sensitivity, 2, 14);
  for (let i = radius; i < input.length - radius; i++) {
    let slopeSum = 0;
    for (let k = 1; k < radius; k++) {
      slopeSum += Math.abs(input[i - k] - input[i - k - 1]);
      slopeSum += Math.abs(input[i + k + 1] - input[i + k]);
    }
    const predicted = (input[i - 1] + input[i + 1]) * 0.5;
    const localVariation = slopeSum / Math.max(1, (radius - 1) * 2);
    const deviation = Math.abs(input[i] - predicted);
    const limit = Math.max(0.003, localVariation * thresholdScale * 1.3);
    if (deviation > limit) {
      const strength = clamp((deviation - limit) / Math.max(0.002, deviation), 0, 1) * wet;
      out[i] = input[i] * (1 - strength) + predicted * strength;
    }
  }
  return out;
}

function shapeBand(
  input: Float32Array, sampleRate: number, attack: number, sustain: number, sensitivity = 1
): Float32Array {
  const out = new Float32Array(input.length);
  const fastA = Math.exp(-1 / Math.max(1, sampleRate * 0.003));
  const slowA = Math.exp(-1 / Math.max(1, sampleRate * 0.055));
  let fast = 0, slow = 0;
  for (let i = 0; i < input.length; i++) {
    const level = Math.abs(input[i]);
    fast = fastA * fast + (1 - fastA) * level;
    slow = slowA * slow + (1 - slowA) * level;
    const transient = clamp((fast - slow) / Math.max(0.015, slow + 0.015) * sensitivity, -1, 1);
    const body = clamp(slow * 2.2, 0, 1);
    const gain = clamp(1 + attack * transient * 0.9 + sustain * body * 0.75, 0.15, 2.5);
    out[i] = input[i] * gain;
  }
  return out;
}

export function transientMatrixSamples(
  input: Float32Array, sampleRate: number,
  lowAttack: number, lowSustain: number, midAttack: number, midSustain: number,
  highAttack: number, highSustain: number, lowCrossoverHz: number, highCrossoverHz: number
): Float32Array {
  const low = lowpass(input, sampleRate, lowCrossoverHz);
  const belowHigh = lowpass(input, sampleRate, highCrossoverHz);
  const mid = new Float32Array(input.length);
  const high = new Float32Array(input.length);
  for (let i = 0; i < input.length; i++) {
    mid[i] = belowHigh[i] - low[i];
    high[i] = input[i] - belowHigh[i];
  }
  const a = shapeBand(low, sampleRate, lowAttack, lowSustain, 0.8);
  const b = shapeBand(mid, sampleRate, midAttack, midSustain, 1);
  const c = shapeBand(high, sampleRate, highAttack, highSustain, 1.2);
  const out = new Float32Array(input.length);
  for (let i = 0; i < out.length; i++) out[i] = a[i] + b[i] + c[i];
  return out;
}

function biquadBandpass(input: Float32Array, sampleRate: number, centerHz: number, q: number): Float32Array {
  const out = new Float32Array(input.length);
  const f = clamp(centerHz, 30, sampleRate * 0.44);
  const w = 2 * Math.PI * f / sampleRate;
  const alpha = Math.sin(w) / (2 * clamp(q, 0.3, 12));
  const a0 = 1 + alpha;
  const b0 = alpha / a0, b2 = -alpha / a0;
  const a1 = -2 * Math.cos(w) / a0, a2 = (1 - alpha) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x = input[i];
    const y = b0 * x + b2 * x2 - a1 * y1 - a2 * y2;
    out[i] = y;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
  }
  return out;
}

export function vocalFormantShiftSamples(
  input: Float32Array, sampleRate: number, shift: number, mix: number
): Float32Array {
  const amount = clamp(shift, -1, 1);
  const wet = clamp(mix, 0, 1);
  const sourceCenters = [650, 1200, 2600];
  const shiftFactor = Math.pow(2, amount * 0.72);
  const shifted = sourceCenters.map((f) => f * shiftFactor);
  const bands = shifted.map((f, index) => biquadBandpass(input, sampleRate, f, index === 2 ? 2.2 : 1.7));
  const out = new Float32Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const color = bands[0][i] * 1.45 + bands[1][i] * 1.15 + bands[2][i] * 0.8;
    out[i] = input[i] * (1 - wet) + (input[i] * 0.5 + color * 0.85) * wet;
  }
  return out;
}

export function binauralPannerSamples(
  left: Float32Array, right: Float32Array, sampleRate: number,
  azimuthDeg: number, elevationDeg: number, distanceM: number, width: number, mix: number
): { left: Float32Array; right: Float32Array } {
  const length = Math.min(left.length, right.length);
  const az = clamp(azimuthDeg, -180, 180) * Math.PI / 180;
  const elevation = clamp(elevationDeg, -90, 90);
  const distance = clamp(distanceM, 0.5, 20);
  const pan = Math.sin(az);
  const delaySamples = Math.abs(pan) * sampleRate * 0.00062;
  const farGain = 1 - Math.abs(pan) * 0.28;
  const distanceGain = 1 / (1 + (distance - 1) * 0.12);
  const farCutoff = clamp(15500 - Math.abs(pan) * 8500 - Math.abs(elevation) * 18, 1800, sampleRate * 0.44);
  const wet = clamp(mix, 0, 1);
  const widthValue = clamp(width, 0, 2);
  const mid = new Float32Array(length);
  const side = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    mid[i] = (left[i] + right[i]) * 0.5;
    side[i] = (left[i] - right[i]) * 0.5 * widthValue;
  }
  const farSource = pan >= 0 ? right : left;
  const farLow = lowpass(farSource.subarray(0, length), sampleRate, farCutoff);
  const outL = new Float32Array(length);
  const outR = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    let l = mid[i] + side[i];
    let r = mid[i] - side[i];
    const delayed = interpolate(farLow, i - delaySamples);
    if (pan >= 0) r = delayed * farGain;
    else l = delayed * farGain;
    const panGainL = Math.sqrt((1 - pan) * 0.5) * 1.4142;
    const panGainR = Math.sqrt((1 + pan) * 0.5) * 1.4142;
    const targetL = l * panGainL * distanceGain;
    const targetR = r * panGainR * distanceGain;
    outL[i] = left[i] * (1 - wet) + targetL * wet;
    outR[i] = right[i] * (1 - wet) + targetR * wet;
  }
  return { left: outL, right: outR };
}

export function transientClipperSamples(
  input: Float32Array, thresholdDb: number, ceilingDb: number, mix: number
): Float32Array {
  const ceiling = dbToGain(clamp(ceilingDb, -12, -0.1));
  const threshold = Math.min(dbToGain(clamp(thresholdDb, -18, 0)), ceiling * 0.98);
  const wet = clamp(mix, 0, 1);
  const out = new Float32Array(input.length);
  const knee = threshold * 0.18;
  for (let i = 0; i < input.length; i++) {
    const x = input[i];
    const magnitude = Math.abs(x);
    let clipped = x;
    if (magnitude > threshold - knee) {
      const over = Math.max(0, magnitude - threshold + knee);
      const soft = threshold - knee + knee * Math.tanh(over / Math.max(1e-6, knee));
      clipped = Math.sign(x) * Math.min(ceiling, soft);
    }
    out[i] = x * (1 - wet) + clipped * wet;
  }
  return out;
}

export function dynamicResonanceSuppressSamples(
  input: Float32Array, sampleRate: number, sensitivity: number, maxReductionDb: number, releaseMs: number
): Float32Array {
  const centers = [180, 320, 560, 950, 1600, 2700, 4500, 7200, 10500];
  const out = new Float32Array(input);
  const sensitivityValue = clamp(sensitivity, 0.05, 1);
  const maxGain = dbToGain(-clamp(maxReductionDb, 0, 18));
  const release = Math.exp(-1 / Math.max(1, sampleRate * releaseMs / 1000));
  for (const center of centers) {
    const band = biquadBandpass(input, sampleRate, center, 5.5);
    const attack = Math.exp(-1 / Math.max(1, sampleRate * 0.004));
    let env = 0;
    for (let i = 0; i < out.length; i++) {
      const level = Math.abs(band[i]);
      env = (level > env ? attack : release) * env + (1 - (level > env ? attack : release)) * level;
      const threshold = 0.012 + sensitivityValue * 0.09;
      const over = clamp((env - threshold) / Math.max(0.01, threshold * 2.2), 0, 1);
      const attenuation = 1 - over * (1 - maxGain);
      out[i] -= band[i] * (1 - attenuation);
    }
  }
  return out;
}

export function spectralGateSamples(
  input: Float32Array, sampleRate: number, thresholdDb: number,
  reductionDb: number, attackMs: number, releaseMs: number
): Float32Array {
  const low = lowpass(input, sampleRate, 180);
  const belowMid = lowpass(input, sampleRate, 900);
  const belowHigh = lowpass(input, sampleRate, 4200);
  const bands = [low, new Float32Array(input.length), new Float32Array(input.length), new Float32Array(input.length)];
  for (let i = 0; i < input.length; i++) {
    bands[1][i] = belowMid[i] - low[i];
    bands[2][i] = belowHigh[i] - belowMid[i];
    bands[3][i] = input[i] - belowHigh[i];
  }
  const threshold = dbToGain(clamp(thresholdDb, -90, -12));
  const floorGain = dbToGain(-clamp(reductionDb, 0, 60));
  const a = Math.exp(-1 / Math.max(1, sampleRate * attackMs / 1000));
  const r = Math.exp(-1 / Math.max(1, sampleRate * releaseMs / 1000));
  const out = new Float32Array(input.length);
  for (const band of bands) {
    let env = 0, gain = 1;
    for (let i = 0; i < band.length; i++) {
      const level = Math.abs(band[i]);
      env = (level > env ? a : r) * env + (1 - (level > env ? a : r)) * level;
      const target = env >= threshold ? 1 : floorGain;
      const c = target > gain ? a : r;
      gain = c * gain + (1 - c) * target;
      out[i] += band[i] * gain;
    }
  }
  return out;
}

export function phaseRotateSamples(
  input: Float32Array, sampleRate: number, frequencyHz: number, stages: number, mix: number
): Float32Array {
  const wet = clamp(mix, 0, 1);
  const f = clamp(frequencyHz, 25, sampleRate * 0.42);
  const tangent = Math.tan(Math.PI * f / sampleRate);
  const a = (tangent - 1) / (tangent + 1);
  const result = new Float32Array(input);
  const count = clamp(Math.round(stages), 1, 8);
  for (let stage = 0; stage < count; stage++) {
    let x1 = 0, y1 = 0;
    for (let i = 0; i < result.length; i++) {
      const x = result[i];
      const y = a * x + x1 - a * y1;
      result[i] = y;
      x1 = x;
      y1 = y;
    }
  }
  const out = new Float32Array(input.length);
  for (let i = 0; i < input.length; i++) out[i] = input[i] * (1 - wet) + result[i] * wet;
  return out;
}

export function softClipSaturationSamples(
  input: Float32Array, thresholdDb: number, drive: number, mix: number
): Float32Array {
  const threshold = dbToGain(clamp(thresholdDb, -18, 0));
  const amount = clamp(drive, 0.1, 6);
  const wet = clamp(mix, 0, 1);
  const norm = Math.tanh(amount);
  const out = new Float32Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const x = input[i];
    const above = Math.max(-1, Math.min(1, x / threshold));
    const saturated = Math.tanh(above * amount) / Math.max(0.001, norm) * threshold;
    const shaped = Math.abs(x) > threshold ? saturated : x;
    out[i] = x * (1 - wet) + shaped * wet;
  }
  return out;
}

export function multiModeFilterSweepSamples(
  input: Float32Array, sampleRate: number, mode: 'lowpass' | 'highpass' | 'bandpass',
  startHz: number, endHz: number, rateHz: number, resonance: number, mix: number
): Float32Array {
  const out = new Float32Array(input.length);
  const wet = clamp(mix, 0, 1);
  const q = clamp(resonance, 0.3, 12);
  const rate = clamp(rateHz, 0.01, 8);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const phase = (Math.sin(2 * Math.PI * rate * i / sampleRate) + 1) * 0.5;
    const frequency = Math.exp(Math.log(clamp(startHz, 25, sampleRate * 0.42)) * (1 - phase)
      + Math.log(clamp(endHz, 25, sampleRate * 0.42)) * phase);
    const w = 2 * Math.PI * frequency / sampleRate;
    const cos = Math.cos(w), sin = Math.sin(w), alpha = sin / (2 * q);
    let b0: number, b1: number, b2: number;
    if (mode === 'lowpass') { b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = b0; }
    else if (mode === 'highpass') { b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = b0; }
    else { b0 = alpha; b1 = 0; b2 = -alpha; }
    const a0 = 1 + alpha, a1 = -2 * cos, a2 = 1 - alpha;
    const x = input[i];
    const y = (b0 / a0) * x + (b1 / a0) * x1 + (b2 / a0) * x2
      - (a1 / a0) * y1 - (a2 / a0) * y2;
    out[i] = x * (1 - wet) + y * wet;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
  }
  return out;
}

export function harmonicAirSamples(
  input: Float32Array, sampleRate: number, drive: number, airDb: number,
  crossoverHz: number, mix: number
): Float32Array {
  const low = lowpass(input, sampleRate, crossoverHz);
  const high = new Float32Array(input.length);
  const out = new Float32Array(input.length);
  const gain = dbToGain(clamp(airDb, 0, 12));
  const amount = clamp(drive, 0, 2);
  const wet = clamp(mix, 0, 1);
  const norm = Math.tanh(1 + amount);
  for (let i = 0; i < input.length; i++) {
    high[i] = input[i] - low[i];
    const enhanced = high[i] * gain + (Math.tanh(high[i] * (1 + amount * 5)) / norm) * amount * 0.45;
    out[i] = input[i] * (1 - wet) + (low[i] + enhanced) * wet;
  }
  return out;
}

export function crossfeedStereoSamples(
  left: Float32Array, right: Float32Array, sampleRate: number,
  amount: number, cutoffHz: number, delayMs: number
): { left: Float32Array; right: Float32Array } {
  const length = Math.min(left.length, right.length);
  const wet = clamp(amount, 0, 0.7);
  const lowL = lowpass(left.subarray(0, length), sampleRate, cutoffHz);
  const lowR = lowpass(right.subarray(0, length), sampleRate, cutoffHz);
  const delay = clamp(sampleRate * delayMs / 1000, 0, sampleRate * 0.001);
  const outL = new Float32Array(length);
  const outR = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const crossL = interpolate(lowR, i - delay);
    const crossR = interpolate(lowL, i - delay);
    outL[i] = left[i] * (1 - wet * 0.35) + crossL * wet * 0.35;
    outR[i] = right[i] * (1 - wet * 0.35) + crossR * wet * 0.35;
  }
  return { left: outL, right: outR };
}

export function dynamicTransientShaperSamples(
  input: Float32Array, sampleRate: number, sensitivity: number,
  attack: number, sustain: number, mix: number
): Float32Array {
  const wet = clamp(mix, 0, 1);
  const fastA = Math.exp(-1 / Math.max(1, sampleRate * 0.002));
  const slowA = Math.exp(-1 / Math.max(1, sampleRate * 0.06));
  const smooth = Math.exp(-1 / Math.max(1, sampleRate * (0.015 + (1 - sensitivity) * 0.11)));
  const shaped = new Float32Array(input.length);
  let fast = 0, slow = 0, adaptive = 1;
  for (let i = 0; i < input.length; i++) {
    const level = Math.abs(input[i]);
    fast = fastA * fast + (1 - fastA) * level;
    slow = slowA * slow + (1 - slowA) * level;
    const transient = clamp((fast - slow) / Math.max(0.01, slow + 0.01), -1, 1);
    const desired = clamp(1 + attack * transient + sustain * clamp(slow * 2, 0, 1), 0.1, 2.2);
    adaptive = smooth * adaptive + (1 - smooth) * desired;
    shaped[i] = input[i] * adaptive;
  }
  const out = new Float32Array(input.length);
  for (let i = 0; i < input.length; i++) out[i] = input[i] * (1 - wet) + shaped[i] * wet;
  return out;
}
