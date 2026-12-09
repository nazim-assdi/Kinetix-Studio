export interface AudioSignalBuffer {
  readonly sampleRate: number;
  readonly length: number;
  readonly numberOfChannels: number;
  readonly duration?: number;
  getChannelData(channel: number): Float32Array;
}

export interface AudioDnaReport {
  durationSec: number;
  sampleRate: number;
  channels: number;
  peakDbfs: number;
  rmsDbfs: number;
  crestFactorDb: number;
  dynamicRangeDb: number;
  clippingPercent: number;
  lowSharePercent: number;
  midSharePercent: number;
  highSharePercent: number;
  stereoWidthPercent: number;
  phaseCorrelation: number;
  analyzedSamples: number;
}

export type MixBlueprintChange =
  | { kind: 'track-trim'; gainDb: number }
  | { kind: 'eq-band'; bandId: string; patch: { freq?: number; gainDb?: number; enabled?: boolean } }
  | { kind: 'compressor'; thresholdDb: number; ratio: number; attackMs: number; releaseMs: number }
  | { kind: 'stereo-width'; width: number };

export interface MixBlueprintSuggestion {
  id: string;
  title: string;
  reason: string;
  change: MixBlueprintChange | null;
}

function dbFromLinear(value: number): number {
  return value > 1e-9 ? 20 * Math.log10(value) : -96;
}

function percentile(sorted: number[], fraction: number): number {
  if (sorted.length === 0) return -96;
  const index = Math.max(0, Math.min(sorted.length - 1, Math.round((sorted.length - 1) * fraction)));
  return sorted[index];
}

/**
 * Local, deterministic audio profiling. This is a sample/spectral-balance analysis,
 * not an ITU-R BS.1770 LUFS meter or a source-separation model.
 */
export function analyzeAudioDna(buffer: AudioSignalBuffer): AudioDnaReport {
  if (!Number.isFinite(buffer.sampleRate) || buffer.sampleRate <= 0) {
    throw new Error('Audio buffer has an invalid sample rate.');
  }
  if (!Number.isInteger(buffer.length) || buffer.length <= 0) {
    throw new Error('Audio buffer is empty.');
  }
  if (!Number.isInteger(buffer.numberOfChannels) || buffer.numberOfChannels < 1) {
    throw new Error('Audio buffer has no readable channels.');
  }

  const left = buffer.getChannelData(0);
  const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
  if (left.length !== buffer.length || right.length !== buffer.length) {
    throw new Error('Audio channel data does not match the buffer length.');
  }

  // Bound analysis cost on long, high-sample-rate sessions while retaining enough
  // temporal resolution for practical mix profiling.
  const stride = Math.max(1, Math.floor(buffer.sampleRate / 12000));
  const effectiveRate = buffer.sampleRate / stride;
  const alphaLow = 1 - Math.exp((-2 * Math.PI * Math.min(160, effectiveRate * 0.12)) / effectiveRate);
  const alphaTop = 1 - Math.exp((-2 * Math.PI * Math.min(4200, effectiveRate * 0.42)) / effectiveRate);
  const windowSize = Math.max(1, Math.round(effectiveRate * 0.25));

  let peak = 0;
  let sumMonoSq = 0;
  let sumLeftSq = 0;
  let sumRightSq = 0;
  let sumMidSq = 0;
  let sumSideSq = 0;
  let sumCross = 0;
  let lowSq = 0;
  let midSq = 0;
  let highSq = 0;
  let clippedSamples = 0;
  let analyzedSamples = 0;
  let lowStateL = 0;
  let lowStateR = 0;
  let topStateL = 0;
  let topStateR = 0;
  let windowSq = 0;
  let windowCount = 0;
  const windowLevelsDb: number[] = [];

  for (let index = 0; index < buffer.length; index += stride) {
    const l = Number.isFinite(left[index]) ? left[index] : 0;
    const r = Number.isFinite(right[index]) ? right[index] : 0;
    const mid = (l + r) * 0.5;
    const side = (l - r) * 0.5;
    const absPeak = Math.max(Math.abs(l), Math.abs(r));

    peak = Math.max(peak, absPeak);
    if (absPeak >= 0.999) clippedSamples += 1;

    sumLeftSq += l * l;
    sumRightSq += r * r;
    sumCross += l * r;
    sumMidSq += mid * mid;
    sumSideSq += side * side;
    const channelEnergy = (l * l + r * r) * 0.5;
    sumMonoSq += channelEnergy;

    lowStateL += alphaLow * (l - lowStateL);
    lowStateR += alphaLow * (r - lowStateR);
    topStateL += alphaTop * (l - topStateL);
    topStateR += alphaTop * (r - topStateR);
    const lowL = lowStateL;
    const lowR = lowStateR;
    const midL = topStateL - lowStateL;
    const midR = topStateR - lowStateR;
    const highL = l - topStateL;
    const highR = r - topStateR;
    lowSq += (lowL * lowL + lowR * lowR) * 0.5;
    midSq += (midL * midL + midR * midR) * 0.5;
    highSq += (highL * highL + highR * highR) * 0.5;

    windowSq += channelEnergy;
    windowCount += 1;
    analyzedSamples += 1;
    if (windowCount >= windowSize) {
      windowLevelsDb.push(dbFromLinear(Math.sqrt(windowSq / windowCount)));
      windowSq = 0;
      windowCount = 0;
    }
  }

  if (windowCount > 0) {
    windowLevelsDb.push(dbFromLinear(Math.sqrt(windowSq / windowCount)));
  }

  const rms = Math.sqrt(sumMonoSq / analyzedSamples);
  const midRms = Math.sqrt(sumMidSq / analyzedSamples);
  const sideRms = Math.sqrt(sumSideSq / analyzedSamples);
  const totalBandEnergy = lowSq + midSq + highSq || 1e-12;
  const sortedWindows = windowLevelsDb.filter((level) => level > -90).sort((a, b) => a - b);
  const dynamicRangeDb = sortedWindows.length > 1
    ? Math.max(0, percentile(sortedWindows, 0.95) - percentile(sortedWindows, 0.10))
    : 0;
  const correlationDenominator = Math.sqrt(sumLeftSq * sumRightSq);
  const phaseCorrelation = correlationDenominator > 1e-12
    ? Math.max(-1, Math.min(1, sumCross / correlationDenominator))
    : 1;

  return {
    durationSec: buffer.length / buffer.sampleRate,
    sampleRate: buffer.sampleRate,
    channels: buffer.numberOfChannels,
    peakDbfs: dbFromLinear(peak),
    rmsDbfs: dbFromLinear(rms),
    crestFactorDb: Math.max(0, dbFromLinear(peak) - dbFromLinear(rms)),
    dynamicRangeDb,
    clippingPercent: (clippedSamples / analyzedSamples) * 100,
    lowSharePercent: (lowSq / totalBandEnergy) * 100,
    midSharePercent: (midSq / totalBandEnergy) * 100,
    highSharePercent: (highSq / totalBandEnergy) * 100,
    stereoWidthPercent: midRms > 1e-9
      ? Math.min(1000, (sideRms / midRms) * 100)
      : sideRms > 1e-9 ? 1000 : 0,
    phaseCorrelation,
    analyzedSamples,
  };
}

export function buildMixBlueprint(
  report: AudioDnaReport,
  role: 'drums' | 'bass' | 'keys' | 'vocal' | 'stem' | 'audio'
): MixBlueprintSuggestion[] {
  const suggestions: MixBlueprintSuggestion[] = [];

  if (report.clippingPercent > 0.02 || report.peakDbfs > -0.3) {
    suggestions.push({
      id: 'headroom',
      title: 'Create mix headroom',
      reason: 'The source is close to full scale. A small track trim gives the mix bus more room.',
      change: { kind: 'track-trim', gainDb: -3 },
    });
  }

  if (role !== 'bass' && report.lowSharePercent > 38) {
    suggestions.push({
      id: 'low-cleanup',
      title: 'Control excess low energy',
      reason: 'Low-band energy is unusually dominant for this track role; a gentle high-pass and low-mid cut can reduce masking.',
      change: { kind: 'eq-band', bandId: 'b1', patch: { freq: role === 'vocal' ? 85 : 65, enabled: true } },
    });
    suggestions.push({
      id: 'mud-control',
      title: 'Reduce low-mid buildup',
      reason: 'A restrained low-mid reduction can make room for bass and kick without thinning the entire signal.',
      change: { kind: 'eq-band', bandId: 'b3', patch: { gainDb: -1.5, enabled: true } },
    });
  } else if (role === 'vocal' && report.lowSharePercent < 8) {
    suggestions.push({
      id: 'vocal-body',
      title: 'Restore a little vocal body',
      reason: 'The measured low-band contribution is light. A subtle low shelf may help, depending on the recording.',
      change: { kind: 'eq-band', bandId: 'b2', patch: { gainDb: 1.2, enabled: true } },
    });
  }

  if (report.highSharePercent > 22) {
    suggestions.push({
      id: 'soften-top',
      title: 'Tame excessive top-end energy',
      reason: 'High-band energy is prominent. A small air-shelf reduction is a safer starting point than a large cut.',
      change: { kind: 'eq-band', bandId: 'b7', patch: { gainDb: -1.5, enabled: true } },
    });
  } else if (role === 'vocal' && report.highSharePercent < 3.5) {
    suggestions.push({
      id: 'vocal-presence',
      title: 'Add gentle vocal presence',
      reason: 'The upper band is relatively quiet. A subtle presence lift may improve intelligibility on playback systems.',
      change: { kind: 'eq-band', bandId: 'b6', patch: { gainDb: 1, enabled: true } },
    });
  }

  if (report.crestFactorDb > 13 || report.dynamicRangeDb > 16) {
    const thresholdDb = Math.max(-36, Math.min(-8, report.rmsDbfs + 5));
    suggestions.push({
      id: 'dynamic-control',
      title: 'Add light dynamic control',
      reason: 'The source has large peak-to-average or section-to-section variation. Start gently and adjust by ear.',
      change: {
        kind: 'compressor',
        thresholdDb: Math.round(thresholdDb * 10) / 10,
        ratio: role === 'drums' ? 2 : 2.5,
        attackMs: role === 'drums' ? 18 : 12,
        releaseMs: 110,
      },
    });
  }

  if (report.phaseCorrelation < 0.05 && report.stereoWidthPercent > 25) {
    suggestions.push({
      id: 'mono-compatibility',
      title: 'Improve mono compatibility',
      reason: 'The stereo image is wide with weak or negative correlation. Narrow it slightly and check the result in mono.',
      change: { kind: 'stereo-width', width: 0.85 },
    });
  }

  if (suggestions.length === 0) {
    suggestions.push({
      id: 'preserve',
      title: 'Keep the current balance',
      reason: 'No strong issue was detected by the local profile. Avoid processing just to make the meters move.',
      change: null,
    });
  }

  return suggestions;
}
