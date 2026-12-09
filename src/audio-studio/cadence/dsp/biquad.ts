import type { EqBand, EqFilterType } from '../types/daw';

export interface BiquadCoefficients {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/**
 * Audio EQ Cookbook (Robert Bristow-Johnson) biquad filter coefficients.
 * Normalized by a0.
 */
export function computeBiquadCoefficients(
  type: EqFilterType,
  freqHz: number,
  gainDb: number,
  q: number,
  sampleRate: number
): BiquadCoefficients {
  const clampedFreq = Math.max(10, Math.min(sampleRate * 0.48, freqHz));
  const clampedQ = Math.max(0.1, Math.min(24, q));
  const omega = (2 * Math.PI * clampedFreq) / sampleRate;
  const sinW = Math.sin(omega);
  const cosW = Math.cos(omega);
  const alpha = sinW / (2 * clampedQ);
  const A = Math.pow(10, gainDb / 40);

  let b0 = 1;
  let b1 = 0;
  let b2 = 0;
  let a0 = 1;
  let a1 = 0;
  let a2 = 0;

  switch (type) {
    case 'peaking': {
      b0 = 1 + alpha * A;
      b1 = -2 * cosW;
      b2 = 1 - alpha * A;
      a0 = 1 + alpha / A;
      a1 = -2 * cosW;
      a2 = 1 - alpha / A;
      break;
    }
    case 'lowshelf': {
      const twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 - (A - 1) * cosW + twoSqrtAAlpha);
      b1 = 2 * A * (A - 1 - (A + 1) * cosW);
      b2 = A * (A + 1 - (A - 1) * cosW - twoSqrtAAlpha);
      a0 = A + 1 + (A - 1) * cosW + twoSqrtAAlpha;
      a1 = -2 * (A - 1 + (A + 1) * cosW);
      a2 = A + 1 + (A - 1) * cosW - twoSqrtAAlpha;
      break;
    }
    case 'highshelf': {
      const twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 + (A - 1) * cosW + twoSqrtAAlpha);
      b1 = -2 * A * (A - 1 + (A + 1) * cosW);
      b2 = A * (A + 1 + (A - 1) * cosW - twoSqrtAAlpha);
      a0 = A + 1 - (A - 1) * cosW + twoSqrtAAlpha;
      a1 = 2 * (A - 1 - (A + 1) * cosW);
      a2 = A + 1 - (A - 1) * cosW - twoSqrtAAlpha;
      break;
    }
    case 'highpass': {
      b0 = (1 + cosW) / 2;
      b1 = -(1 + cosW);
      b2 = (1 + cosW) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
      break;
    }
    case 'lowpass': {
      b0 = (1 - cosW) / 2;
      b1 = 1 - cosW;
      b2 = (1 - cosW) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
      break;
    }
  }

  return {
    b0: b0 / a0,
    b1: b1 / a0,
    b2: b2 / a0,
    a1: a1 / a0,
    a2: a2 / a0,
  };
}

/**
 * Evaluates the magnitude response in dB at a given frequency for a single biquad filter.
 */
export function evaluateBiquadMagnitudeDb(
  coeffs: BiquadCoefficients,
  freqHz: number,
  sampleRate: number
): number {
  const omega = (2 * Math.PI * freqHz) / sampleRate;
  const cos1 = Math.cos(omega);
  const sin1 = Math.sin(omega);
  const cos2 = Math.cos(2 * omega);
  const sin2 = Math.sin(2 * omega);

  const numRe = coeffs.b0 + coeffs.b1 * cos1 + coeffs.b2 * cos2;
  const numIm = -coeffs.b1 * sin1 - coeffs.b2 * sin2;
  const denRe = 1 + coeffs.a1 * cos1 + coeffs.a2 * cos2;
  const denIm = -coeffs.a1 * sin1 - coeffs.a2 * sin2;

  const numMagSq = numRe * numRe + numIm * numIm;
  const denMagSq = Math.max(1e-18, denRe * denRe + denIm * denIm);
  const mag = Math.sqrt(numMagSq / denMagSq);
  return 20 * Math.log10(Math.max(1e-6, mag));
}

/**
 * Evaluates the combined magnitude curve (in dB) across all enabled EQ bands.
 */
export function evaluateEqCurve(
  bands: EqBand[],
  frequenciesHz: number[],
  sampleRate = 48000,
  eqEnabled = true
): number[] {
  if (!eqEnabled) {
    return frequenciesHz.map(() => 0);
  }
  const activeCoeffs = bands
    .filter((b) => b.enabled)
    .map((b) => computeBiquadCoefficients(b.type, b.freq, b.gainDb, b.q, sampleRate));

  return frequenciesHz.map((f) => {
    let totalDb = 0;
    for (let i = 0; i < activeCoeffs.length; i++) {
      totalDb += evaluateBiquadMagnitudeDb(activeCoeffs[i], f, sampleRate);
    }
    return totalDb;
  });
}

/**
 * Processes a mono Float32Array in-place using a biquad filter.
 */
export function processBiquadBuffer(
  samples: Float32Array,
  coeffs: BiquadCoefficients
): Float32Array {
  const out = new Float32Array(samples.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;

  for (let i = 0; i < samples.length; i++) {
    const x0 = samples[i];
    const y0 =
      coeffs.b0 * x0 +
      coeffs.b1 * x1 +
      coeffs.b2 * x2 -
      coeffs.a1 * y1 -
      coeffs.a2 * y2;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    out[i] = y0;
  }
  return out;
}
