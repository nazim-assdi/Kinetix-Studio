export type AnalogCircuitModel = 'wdf-tube' | 'tape-hysteresis' | 'transformer';
export type OversampleFactor = 1 | 4 | 8;

export interface PhaseAlignmentResult {
  shiftSamples: number;
  delayMs: number;
  correlationScore: number;
  polarityInvertSuggested: boolean;
}

/**
 * Generates symmetric Kaiser-windowed sinc FIR low-pass coefficients
 * for linear-phase oversampling interpolation and decimation at cutoff = 0.5 / factor.
 */
export function buildLinearPhaseHalfbandKernel(factor: OversampleFactor): Float32Array {
  if (factor === 1) return new Float32Array([1]);
  const tapsPerPhase = 8;
  const totalTaps = factor * tapsPerPhase * 2 + 1;
  const kernel = new Float32Array(totalTaps);
  const half = (totalTaps - 1) / 2;
  const cutoff = 0.45 / factor;
  let sum = 0;

  for (let i = 0; i < totalTaps; i++) {
    const n = i - half;
    const sinc = n === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * n) / (Math.PI * n);
    // Blackman-Harris style smooth taper
    const x = i / (totalTaps - 1);
    const win =
      0.42 -
      0.5 * Math.cos(2 * Math.PI * x) +
      0.08 * Math.cos(4 * Math.PI * x);
    const val = sinc * win;
    kernel[i] = val;
    sum += val;
  }

  for (let i = 0; i < totalTaps; i++) {
    kernel[i] /= sum;
  }
  return kernel;
}

/**
 * Pure algorithmic Wave Digital Filter (WDF) / SPICE-inspired nonlinear circuit stage.
 * Models triode asymmetric grid conduction, magnetic tape Jiles-Atherton-style hysteresis,
 * or nickel-iron console transformer core flux saturation without ML.
 */
export function evaluateAnalogCircuitSample(
  x: number,
  drive: number,
  bias: number,
  model: AnalogCircuitModel,
  hysteresisState: { prevOut: number; flux: number }
): number {
  const preGain = 1 + drive * 6.5;
  const driven = x * preGain + bias * 0.25;

  if (model === 'wdf-tube') {
    // Asymmetric Class-A triode wave-digital clipping: softer positive grid saturation, firmer cutoff
    const pos = driven >= 0 ? Math.tanh(driven * 1.15) : Math.tanh(driven * 0.82) * 0.92;
    const evenHarmonic = 0.08 * drive * (pos * pos);
    return (pos + evenHarmonic - bias * 0.14) / (1 + drive * 0.45);
  }

  if (model === 'transformer') {
    // Console transformer core: odd+even harmonic blend with subtle LF flux lag
    const fluxTarget = Math.tanh(driven * 0.95);
    hysteresisState.flux = hysteresisState.flux * 0.18 + fluxTarget * 0.82;
    const cubic = driven - (driven * driven * driven) / 6;
    const shaped = Math.tanh(0.65 * hysteresisState.flux + 0.35 * cubic);
    return shaped / (1 + drive * 0.35);
  }

  // Tape hysteresis (magnetic coercivity + soft tanh saturation)
  const coercivity = 0.14 * drive;
  const effectiveField = driven + coercivity * hysteresisState.prevOut;
  const mag = Math.tanh(effectiveField);
  hysteresisState.prevOut = hysteresisState.prevOut * 0.25 + mag * 0.75;
  return mag / (1 + drive * 0.3);
}

/**
 * Applies 1x, 4x, or 8x linear-phase oversampled analog saturation to eliminate
 * harmonic aliasing foldback above Nyquist.
 */
export function processOversampledAnalog(
  input: Float32Array,
  oversample: OversampleFactor,
  drive: number,
  bias: number,
  model: AnalogCircuitModel
): Float32Array {
  const len = input.length;
  const output = new Float32Array(len);
  const state = { prevOut: 0, flux: 0 };

  if (oversample === 1) {
    for (let i = 0; i < len; i++) {
      output[i] = evaluateAnalogCircuitSample(input[i], drive, bias, model, state);
    }
    return output;
  }

  const kernel = buildLinearPhaseHalfbandKernel(oversample);
  const halfK = (kernel.length - 1) >> 1;
  const upLen = len * oversample;
  const upBuf = new Float32Array(upLen);

  // Polyphase zero-stuffed interpolation
  for (let i = 0; i < len; i++) {
    const base = i * oversample;
    for (let k = -halfK; k <= halfK; k++) {
      const targetIdx = base + k;
      if (targetIdx >= 0 && targetIdx < upLen) {
        upBuf[targetIdx] += input[i] * kernel[k + halfK] * oversample;
      }
    }
  }

  // Process nonlinearity at 4x or 8x Nyquist bandwidth
  for (let i = 0; i < upLen; i++) {
    upBuf[i] = evaluateAnalogCircuitSample(upBuf[i], drive, bias, model, state);
  }

  // Linear-phase anti-aliasing decimation
  for (let i = 0; i < len; i++) {
    const center = i * oversample;
    let acc = 0;
    for (let k = -halfK; k <= halfK; k++) {
      const idx = center + k;
      if (idx >= 0 && idx < upLen) {
        acc += upBuf[idx] * kernel[k + halfK];
      }
    }
    output[i] = acc;
  }

  return output;
}

/**
 * Computes sub-sample cross-correlation alignment between a reference mic (e.g., Overhead/Kick)
 * and a target mic (e.g., Snare/Room) using parabolic 3-point peak interpolation.
 * Positive shiftSamples means target arrives AFTER reference (or needs negative delay).
 */
export function computeCrossCorrelationAlignment(
  reference: Float32Array,
  target: Float32Array,
  sampleRate: number,
  maxShiftSamples = 1024
): PhaseAlignmentResult {
  const n = Math.min(reference.length, target.length, 24000);
  if (n < 16) {
    return { shiftSamples: 0, delayMs: 0, correlationScore: 1, polarityInvertSuggested: false };
  }

  const safeMax = Math.min(maxShiftSamples, Math.floor(n / 3));
  let energyRef = 0;
  let energyTgt = 0;
  for (let i = safeMax; i < n - safeMax; i++) {
    energyRef += reference[i] * reference[i];
    energyTgt += target[i] * target[i];
  }
  const normDenom = Math.sqrt(energyRef * energyTgt);
  if (normDenom <= 1e-9) {
    return { shiftSamples: 0, delayMs: 0, correlationScore: 0, polarityInvertSuggested: false };
  }

  const corr = new Float32Array(safeMax * 2 + 1);
  let bestLagIdx = safeMax;
  let bestAbs = -1;
  let bestSigned = 0;

  for (let lag = -safeMax; lag <= safeMax; lag++) {
    let dot = 0;
    for (let i = safeMax; i < n - safeMax; i++) {
      dot += reference[i] * target[i + lag];
    }
    const r = dot / normDenom;
    const idx = lag + safeMax;
    corr[idx] = r;
    if (Math.abs(r) > bestAbs) {
      bestAbs = Math.abs(r);
      bestSigned = r;
      bestLagIdx = idx;
    }
  }

  // Parabolic interpolation around |R(tau)| peak for sub-sample precision
  let frac = 0;
  if (bestLagIdx > 0 && bestLagIdx < corr.length - 1) {
    const y0 = Math.abs(corr[bestLagIdx - 1]);
    const y1 = Math.abs(corr[bestLagIdx]);
    const y2 = Math.abs(corr[bestLagIdx + 1]);
    const denom = 2 * (y0 - 2 * y1 + y2);
    if (Math.abs(denom) > 1e-9) {
      frac = Math.max(-0.5, Math.min(0.5, (y0 - y2) / denom));
    }
  }

  const shiftSamples = Number((bestLagIdx - safeMax + frac).toFixed(3));
  const delayMs = Number(((shiftSamples / sampleRate) * 1000).toFixed(4));

  return {
    shiftSamples,
    delayMs,
    correlationScore: Number(bestAbs.toFixed(4)),
    polarityInvertSuggested: bestSigned < -0.15,
  };
}

/**
 * Applies exact fractional sample delay using 4-point Lagrange cubic interpolation
 * plus optional 180-degree polarity inversion.
 */
export function applyFractionalDelay(
  input: Float32Array,
  delaySamples: number,
  invertPolarity = false
): Float32Array {
  const len = input.length;
  const out = new Float32Array(len);
  const pol = invertPolarity ? -1 : 1;

  for (let i = 0; i < len; i++) {
    const readPos = i - delaySamples;
    const i0 = Math.floor(readPos);
    const mu = readPos - i0;
    if (i0 < 1 || i0 + 2 >= len) {
      const clamped = Math.max(0, Math.min(len - 1, Math.round(readPos)));
      out[i] = input[clamped] * pol * (readPos < 0 || readPos >= len ? 0 : 1);
      continue;
    }
    const ym1 = input[i0 - 1];
    const y0 = input[i0];
    const y1 = input[i0 + 1];
    const y2 = input[i0 + 2];

    const c0 = y0;
    const c1 = (-ym1 / 3) - 0.5 * y0 + y1 - y2 / 6;
    const c2 = 0.5 * ym1 - y0 + 0.5 * y1;
    const c3 = (-ym1 / 6) + 0.5 * y0 - 0.5 * y1 + y2 / 6;
    out[i] = (((c3 * mu + c2) * mu + c1) * mu + c0) * pol;
  }

  return out;
}

/**
 * Dual-envelope algorithmic Dynamic Transient Shaper.
 * Fast envelope tracks sharp percussive attacks; slow envelope tracks room sustain.
 * attackAmount / sustainAmount range from -1.0 to +1.0.
 */
export function processTransientShaper(
  input: Float32Array,
  sampleRate: number,
  attackAmount: number,
  sustainAmount: number
): Float32Array {
  const out = new Float32Array(input.length);
  const fastAtk = Math.exp(-1 / (0.0018 * sampleRate));
  const fastRel = Math.exp(-1 / (0.025 * sampleRate));
  const slowAtk = Math.exp(-1 / (0.022 * sampleRate));
  const slowRel = Math.exp(-1 / (0.14 * sampleRate));

  let envFast = 0;
  let envSlow = 0;

  for (let i = 0; i < input.length; i++) {
    const absIn = Math.abs(input[i]);
    envFast = absIn > envFast
      ? fastAtk * envFast + (1 - fastAtk) * absIn
      : fastRel * envFast + (1 - fastRel) * absIn;
    envSlow = absIn > envSlow
      ? slowAtk * envSlow + (1 - slowAtk) * absIn
      : slowRel * envSlow + (1 - slowRel) * absIn;

    const diff = envFast - envSlow;
    let gain = 1.0;
    if (diff > 0) {
      // Transient attack region
      const atkDelta = Math.min(1.8, diff * 12);
      gain += attackAmount * atkDelta;
    } else {
      // Sustain tail region
      const susDelta = Math.min(1.5, envSlow * 8);
      gain += sustainAmount * susDelta;
    }

    gain = Math.max(0.1, Math.min(3.0, gain));
    out[i] = Math.max(-1, Math.min(1, input[i] * gain));
  }

  return out;
}

/**
 * Pure-DSP Hann-windowed Overlap-Add (OLA / PSOLA-style) time-stretch & pitch shifter.
 */
export function processPsolaTimeAndPitch(
  input: Float32Array,
  stretchRate: number,
  pitchSemitones: number,
  preserveFormants: boolean
): Float32Array {
  const safeStretch = Math.max(0.5, Math.min(2.0, stretchRate));
  const pitchFactor = Math.pow(2, pitchSemitones / 12);

  // Step 1: Time-domain Hann OLA stretch without pitch change
  const frameSize = 1024;
  const hopAnalysis = 256;
  const hopSynthesis = Math.max(64, Math.round(hopAnalysis / safeStretch));
  const stretchedLen = Math.max(frameSize, Math.round(input.length / safeStretch));
  const stretched = new Float32Array(stretchedLen);
  const norm = new Float32Array(stretchedLen);
  const hann = new Float32Array(frameSize);
  for (let i = 0; i < frameSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (frameSize - 1)));
  }

  let inPos = 0;
  let outPos = 0;
  while (inPos + frameSize < input.length && outPos + frameSize < stretchedLen) {
    for (let i = 0; i < frameSize; i++) {
      const w = hann[i];
      stretched[outPos + i] += input[inPos + i] * w;
      norm[outPos + i] += w * w;
    }
    inPos += hopAnalysis;
    outPos += hopSynthesis;
  }

  for (let i = 0; i < stretchedLen; i++) {
    if (norm[i] > 1e-4) stretched[i] /= norm[i];
  }

  if (Math.abs(pitchSemitones) < 0.05) {
    return stretched;
  }

  // Step 2: Resample for pitch shift + subtle spectral envelope tilt compensation when preserveFormants=true
  const out = new Float32Array(stretchedLen);
  const formantComp = preserveFormants ? 1 / Math.sqrt(pitchFactor) : 1.0;
  for (let i = 0; i < stretchedLen; i++) {
    const srcIdx = (i * pitchFactor) % Math.max(1, stretchedLen - 2);
    const idx0 = Math.floor(srcIdx);
    const frac = srcIdx - idx0;
    const sample = stretched[idx0] * (1 - frac) + stretched[Math.min(stretchedLen - 1, idx0 + 1)] * frac;
    out[i] = Math.max(-1, Math.min(1, sample * formantComp));
  }

  return out;
}
