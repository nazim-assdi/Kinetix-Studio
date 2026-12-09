/**
 * Lightweight STFT spectral-subtraction denoiser.
 *
 * The selected noise-only interval is used to estimate a per-bin noise floor.
 * This is an offline clip render (not a real-time neural denoiser).
 */

export interface SpectralDenoiseOptions {
  noiseStartSec: number;
  noiseDurationSec: number;
  amount: number;
  fftSize?: number;
}

function nextPowerOfTwo(value: number): number {
  let result = 1;
  while (result < value) result <<= 1;
  return result;
}

function fft(real: Float64Array, imag: Float64Array, inverse = false): void {
  const n = real.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [real[i], real[j]] = [real[j], real[i]];
      [imag[i], imag[j]] = [imag[j], imag[i]];
    }
  }

  for (let length = 2; length <= n; length <<= 1) {
    const angle = (inverse ? 2 : -2) * Math.PI / length;
    const wLenR = Math.cos(angle);
    const wLenI = Math.sin(angle);
    for (let i = 0; i < n; i += length) {
      let wr = 1;
      let wi = 0;
      const half = length >> 1;
      for (let j = 0; j < half; j++) {
        const even = i + j;
        const odd = even + half;
        const tr = real[odd] * wr - imag[odd] * wi;
        const ti = real[odd] * wi + imag[odd] * wr;
        real[odd] = real[even] - tr;
        imag[odd] = imag[even] - ti;
        real[even] += tr;
        imag[even] += ti;
        const nextWr = wr * wLenR - wi * wLenI;
        wi = wr * wLenI + wi * wLenR;
        wr = nextWr;
      }
    }
  }

  if (inverse) {
    for (let i = 0; i < n; i++) {
      real[i] /= n;
      imag[i] /= n;
    }
  }
}

function hann(size: number): Float64Array {
  const window = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));
  }
  return window;
}

export function reduceSpectralNoise(
  input: Float32Array,
  sampleRate: number,
  options: SpectralDenoiseOptions
): Float32Array {
  if (input.length === 0 || sampleRate <= 0) return new Float32Array(input);
  const size = nextPowerOfTwo(Math.max(512, Math.min(4096, options.fftSize ?? 2048)));
  const hop = size >> 2;
  const window = hann(size);
  const amount = Math.max(0, Math.min(1, options.amount));
  if (amount <= 0) return new Float32Array(input);

  const noiseStart = Math.max(0, Math.min(input.length, Math.floor(options.noiseStartSec * sampleRate)));
  const noiseEnd = Math.max(
    noiseStart + 1,
    Math.min(input.length, Math.floor((options.noiseStartSec + Math.max(0.05, options.noiseDurationSec)) * sampleRate))
  );
  const starts: number[] = [];
  for (let start = -size + hop; start < input.length; start += hop) starts.push(start);

  const noiseMagnitude = new Float64Array(size);
  let noiseFrames = 0;
  const real = new Float64Array(size);
  const imag = new Float64Array(size);

  for (const start of starts) {
    const frameMid = start + size / 2;
    if (frameMid < noiseStart || frameMid >= noiseEnd) continue;
    real.fill(0);
    imag.fill(0);
    for (let i = 0; i < size; i++) {
      const sampleIndex = start + i;
      if (sampleIndex >= 0 && sampleIndex < input.length) real[i] = input[sampleIndex] * window[i];
    }
    fft(real, imag);
    for (let bin = 0; bin < size; bin++) {
      noiseMagnitude[bin] += Math.hypot(real[bin], imag[bin]) / size;
    }
    noiseFrames++;
  }

  // Fall back to the opening 250 ms if the requested region did not include a full frame.
  if (noiseFrames === 0) {
    const fallbackEnd = Math.min(input.length, Math.max(size, Math.floor(sampleRate * 0.25)));
    for (const start of starts) {
      const frameMid = start + size / 2;
      if (frameMid < 0 || frameMid >= fallbackEnd) continue;
      real.fill(0);
      imag.fill(0);
      for (let i = 0; i < size; i++) {
        const sampleIndex = start + i;
        if (sampleIndex >= 0 && sampleIndex < input.length) real[i] = input[sampleIndex] * window[i];
      }
      fft(real, imag);
      for (let bin = 0; bin < size; bin++) {
        noiseMagnitude[bin] += Math.hypot(real[bin], imag[bin]) / size;
      }
      noiseFrames++;
    }
  }

  if (noiseFrames === 0) return new Float32Array(input);
  for (let bin = 0; bin < size; bin++) noiseMagnitude[bin] /= noiseFrames;

  const output = new Float64Array(input.length + size * 2);
  const weight = new Float64Array(input.length + size * 2);
  const floorRatio = 0.12 + (1 - amount) * 0.48;

  for (const start of starts) {
    real.fill(0);
    imag.fill(0);
    for (let i = 0; i < size; i++) {
      const sampleIndex = start + i;
      if (sampleIndex >= 0 && sampleIndex < input.length) real[i] = input[sampleIndex] * window[i];
    }
    fft(real, imag);

    for (let bin = 0; bin < size; bin++) {
      const magnitude = Math.hypot(real[bin], imag[bin]);
      const estimatedNoise = noiseMagnitude[bin] * amount * 1.35;
      const remaining = Math.max(magnitude * floorRatio, magnitude - estimatedNoise);
      const gain = magnitude > 1e-12 ? Math.max(0.04, Math.min(1, remaining / magnitude)) : 0;
      real[bin] *= gain;
      imag[bin] *= gain;
    }

    fft(real, imag, true);
    for (let i = 0; i < size; i++) {
      const sampleIndex = start + i;
      if (sampleIndex < 0 || sampleIndex >= output.length) continue;
      output[sampleIndex] += real[i] * window[i];
      weight[sampleIndex] += window[i] * window[i];
    }
  }

  const result = new Float32Array(input.length);
  for (let i = 0; i < input.length; i++) {
    result[i] = weight[i] > 1e-8 ? output[i] / weight[i] : input[i];
  }
  return result;
}

export function denoiseAudioBuffer(
  input: AudioBuffer,
  options: SpectralDenoiseOptions
): AudioBuffer {
  const output = new AudioBuffer({
    numberOfChannels: input.numberOfChannels,
    length: input.length,
    sampleRate: input.sampleRate,
  });
  for (let channel = 0; channel < input.numberOfChannels; channel++) {
    const processed = reduceSpectralNoise(input.getChannelData(channel), input.sampleRate, options);
    output.copyToChannel(new Float32Array(processed), channel);
  }
  return output;
}
