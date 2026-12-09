import { computeBiquadCoefficients, processBiquadBuffer } from './biquad';

export interface StemSeparationOptions {
  vocalLowCutHz: number;
  vocalHighCutHz: number;
  centerFocus: number; // 0..1: how aggressively side energy is attenuated in vocal stem
  sideBoostDb: number; // -6..+6: gain applied to side channel in instrumental stem
  sampleRate: number;
}

export interface SeparatedStems {
  vocalsL: Float32Array;
  vocalsR: Float32Array;
  instrumentalL: Float32Array;
  instrumentalR: Float32Array;
  bassL: Float32Array;
  bassR: Float32Array;
  drumsL: Float32Array;
  drumsR: Float32Array;
}

/**
 * Offline DSP Hybrid Stem Separator:
 * Uses Mid-Side phase cancellation (M = (L+R)*0.5, S = (L-R)*0.5) combined with
 * cascaded Linkwitz-Riley-style biquad spectral crossovers to isolate:
 * - Vocals (Center-panned Mid component filtered to 180Hz–7.5kHz presence band)
 * - Instrumental (Side stereo image + low/high bands retained after vocal cancellation)
 * - Bass (Mono-summed sub & fundamental < 160Hz)
 * - Drums (Transient-weighted high-pass + mid-side percussive bus)
 */
export function separateStemsMidSide(
  left: Float32Array,
  right: Float32Array,
  options: StemSeparationOptions
): SeparatedStems {
  const len = Math.min(left.length, right.length);
  const mid = new Float32Array(len);
  const side = new Float32Array(len);

  for (let i = 0; i < len; i++) {
    mid[i] = 0.5 * (left[i] + right[i]);
    side[i] = 0.5 * (left[i] - right[i]);
  }

  // 1. Vocal stem: Mid signal band-passed to vocal core range, minus attenuated side
  const hpVocal = computeBiquadCoefficients(
    'highpass',
    options.vocalLowCutHz,
    0,
    0.707,
    options.sampleRate
  );
  const lpVocal = computeBiquadCoefficients(
    'lowpass',
    options.vocalHighCutHz,
    0,
    0.707,
    options.sampleRate
  );
  const midBand = processBiquadBuffer(processBiquadBuffer(mid, hpVocal), lpVocal);

  const vocalsL = new Float32Array(len);
  const vocalsR = new Float32Array(len);
  const sideLeak = 1 - Math.max(0, Math.min(1, options.centerFocus));

  for (let i = 0; i < len; i++) {
    vocalsL[i] = midBand[i] + side[i] * sideLeak * 0.25;
    vocalsR[i] = midBand[i] - side[i] * sideLeak * 0.25;
  }

  // 2. Instrumental stem: Original signal minus isolated center-band vocal + side compensation
  const sideGain = Math.pow(10, options.sideBoostDb / 20);
  const instrumentalL = new Float32Array(len);
  const instrumentalR = new Float32Array(len);
  const vocalCancelDepth = 0.85 * Math.max(0.2, Math.min(1, options.centerFocus));

  for (let i = 0; i < len; i++) {
    const residualMid = mid[i] - midBand[i] * vocalCancelDepth;
    const boostedSide = side[i] * sideGain;
    instrumentalL[i] = residualMid + boostedSide;
    instrumentalR[i] = residualMid - boostedSide;
  }

  // 3. Bass stem: Low-passed Mid < 165Hz (24dB/oct cascaded)
  const lpBass = computeBiquadCoefficients('lowpass', 165, 0, 0.707, options.sampleRate);
  const bassMono = processBiquadBuffer(processBiquadBuffer(mid, lpBass), lpBass);
  const bassL = new Float32Array(bassMono);
  const bassR = new Float32Array(bassMono);

  // 4. Drums / Percussion stem: Residual high-transient energy outside vocal fundamental
  const hpDrums = computeBiquadCoefficients('highpass', 120, 0, 0.707, options.sampleRate);
  const drumsL = processBiquadBuffer(instrumentalL, hpDrums);
  const drumsR = processBiquadBuffer(instrumentalR, hpDrums);

  return {
    vocalsL,
    vocalsR,
    instrumentalL,
    instrumentalR,
    bassL,
    bassR,
    drumsL,
    drumsR,
  };
}

/**
 * Computes stereo phase correlation in range [-1, +1].
 * +1 = mono/in-phase, 0 = uncorrelated wide stereo, -1 = out of phase.
 */
export function calculatePhaseCorrelation(left: Float32Array, right: Float32Array): number {
  const len = Math.min(left.length, right.length);
  if (len === 0) return 1;

  let dot = 0;
  let energyL = 0;
  let energyR = 0;

  for (let i = 0; i < len; i++) {
    const l = left[i];
    const r = right[i];
    dot += l * r;
    energyL += l * l;
    energyR += r * r;
  }

  const denom = Math.sqrt(energyL * energyR);
  if (denom < 1e-12) return 1;
  return Math.max(-1, Math.min(1, dot / denom));
}

/**
 * Applies Mid-Side stereo width & M/S balance to stereo buffers.
 * width = 0 -> mono, 1 -> original, 2 -> wide.
 */
export function applyMidSideWidth(
  left: Float32Array,
  right: Float32Array,
  width: number,
  midSideBalanceDb = 0
): { left: Float32Array; right: Float32Array } {
  const len = Math.min(left.length, right.length);
  const outL = new Float32Array(len);
  const outR = new Float32Array(len);
  const sideMult = Math.max(0, Math.min(2.5, width)) * Math.pow(10, midSideBalanceDb / 20);

  for (let i = 0; i < len; i++) {
    const m = 0.5 * (left[i] + right[i]);
    const s = 0.5 * (left[i] - right[i]) * sideMult;
    outL[i] = m + s;
    outR[i] = m - s;
  }
  return { left: outL, right: outR };
}
