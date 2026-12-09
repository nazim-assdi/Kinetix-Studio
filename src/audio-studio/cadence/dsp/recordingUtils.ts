import type { RecordChannelMode } from '../types/daw';

export interface InputMeterTelemetry {
  peakLinear: number;
  peakDbfs: number;
  rmsDbfs: number;
  clipped: boolean;
}

export function computeInputMeterTelemetry(samples: Float32Array): InputMeterTelemetry {
  if (samples.length === 0) {
    return { peakLinear: 0, peakDbfs: -96, rmsDbfs: -96, clipped: false };
  }
  let peak = 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const abs = Math.abs(samples[i]);
    if (abs > peak) peak = abs;
    sumSq += samples[i] * samples[i];
  }
  const rms = Math.sqrt(sumSq / samples.length);
  const peakDbfs = peak > 1e-5 ? Number((20 * Math.log10(peak)).toFixed(1)) : -96;
  const rmsDbfs = rms > 1e-5 ? Number((20 * Math.log10(rms)).toFixed(1)) : -96;
  return {
    peakLinear: Math.min(1, peak),
    peakDbfs,
    rmsDbfs,
    clipped: peak >= 0.99,
  };
}

export function applyInputChannelAndPreamp(
  left: Float32Array,
  right: Float32Array,
  options: {
    channelMode: RecordChannelMode;
    inputGainDb: number;
    hpfHz: 0 | 80 | 120;
    sampleRate: number;
  }
): { left: Float32Array; right: Float32Array } {
  const n = left.length;
  const outL = new Float32Array(n);
  const outR = new Float32Array(n);
  const gainLin = Math.pow(10, Math.max(-24, Math.min(24, options.inputGainDb)) / 20);

  // 1-pole highpass filter coefficient for vocal rumble cut
  const useHpf = options.hpfHz > 0;
  const dt = 1 / Math.max(8000, options.sampleRate);
  const rc = useHpf ? 1 / (2 * Math.PI * options.hpfHz) : 1;
  const alpha = useHpf ? rc / (rc + dt) : 0;

  let prevInL = 0;
  let prevOutL = 0;
  let prevInR = 0;
  let prevOutR = 0;

  for (let i = 0; i < n; i++) {
    const rawL = left[i];
    const rawR = i < right.length ? right[i] : rawL;
    let srcL = rawL;
    let srcR = rawR;

    if (options.channelMode === 'mono-left') {
      srcL = rawL;
      srcR = rawL;
    } else if (options.channelMode === 'mono-right') {
      srcL = rawR;
      srcR = rawR;
    }

    let gL = srcL * gainLin;
    let gR = srcR * gainLin;

    if (useHpf) {
      const hpL = alpha * (prevOutL + gL - prevInL);
      prevInL = gL;
      prevOutL = hpL;
      gL = hpL;

      const hpR = alpha * (prevOutR + gR - prevInR);
      prevInR = gR;
      prevOutR = hpR;
      gR = hpR;
    }

    outL[i] = Math.max(-0.999, Math.min(0.999, Math.tanh(gL * 0.98) / 0.98));
    outR[i] = Math.max(-0.999, Math.min(0.999, Math.tanh(gR * 0.98) / 0.98));
  }

  return { left: outL, right: outR };
}

export function applyLatencyCompensationTrim(
  left: Float32Array,
  right: Float32Array,
  latencyCompMs: number,
  sampleRate: number
): { left: Float32Array; right: Float32Array } {
  const trimSamples = Math.max(0, Math.round((latencyCompMs / 1000) * sampleRate));
  if (trimSamples === 0 || trimSamples >= left.length - 64) {
    return { left, right };
  }
  return {
    left: left.subarray(trimSamples),
    right: right.subarray(trimSamples),
  };
}

export function formatCountInBeatLabel(
  remainingBeats: number,
  beatsPerBar: number
): string {
  const safeBeats = Math.max(1, remainingBeats);
  const safeBar = Math.max(1, beatsPerBar);
  const barIdx = Math.ceil(safeBeats / safeBar);
  const beatInBar = ((safeBeats - 1) % safeBar) + 1;
  return `Count-In: Bar ${barIdx} · Beat ${beatInBar}`;
}
