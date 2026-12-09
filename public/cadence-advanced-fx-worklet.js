/* Cadence Studio realtime Advanced FX worklet.
 * Audio processing runs on the AudioWorklet render thread. No DOM or network APIs.
 */
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const dbGain = (db) => Math.pow(10, db / 20);
const TAU = Math.PI * 2;
const HILBERT_HALF = 31;
const HILBERT_SIZE = HILBERT_HALF * 2 + 1;
const HILBERT_KERNEL = new Float64Array(HILBERT_SIZE);
for (let i = 0; i < HILBERT_SIZE; i++) {
  const offset = i - HILBERT_HALF;
  if (offset === 0 || offset % 2 === 0) continue;
  const window = 0.42 - 0.5 * Math.cos(TAU * i / (HILBERT_SIZE - 1))
    + 0.08 * Math.cos(2 * TAU * i / (HILBERT_SIZE - 1));
  HILBERT_KERNEL[i] = 2 / (Math.PI * offset) * window;
}

const RESONANCE_CENTERS = [180, 320, 560, 950, 1600, 2700, 4500, 7200, 10500];
const NOTE_ALIASES = { C:0, "C#":1, Db:1, D:2, "D#":3, Eb:3, E:4, F:5, "F#":6, Gb:6, G:7, "G#":8, Ab:8, A:9, "A#":10, Bb:10, B:11 };
const SCALE_NOTES = {
  Major:[0,2,4,5,7,9,11],
  Minor:[0,2,3,5,7,8,10],
  Chromatic:[0,1,2,3,4,5,6,7,8,9,10,11],
  Pentatonic:[0,2,4,7,9],
};
const AUTOMATION_RANGES = {
  dePlosiveCutoffHz: [45, 220],
  deReverbThresholdDb: [-60, -18],
  vocoderMix: [0, 1],
  ringModMix: [0, 1],
  autoPanDepth: [0, 1],
  tremoloDepth: [0, 1],
  bitcrusherBits: [2, 16],
  envelopeFollowerDepth: [0, 1],
  subBassMix: [0, 0.6],
  vocalDoublerMix: [0, 1],
  vinylCrackle: [0, 1],
  resonatorMix: [0, 1],
  envelopeShaperThresholdDb: [-72, -18],
  harmonizerMix: [0, 1],
  dynamicEqRangeDb: [-18, 0],
  tubeMix: [0, 1],
  multiTapMix: [0, 1],
  combFilterMix: [0, 1],
  frequencyShiftMix: [0, 1],
  transientModMix: [0, 1],
  talkboxMix: [0, 1],
  ensembleMix: [0, 1],
  subBassSynthMix: [0, 0.6],
  transientGateThresholdDb: [-60, -12],
  fdnMix: [0, 1],
  gateExpanderRangeDb: [0, 60],
  deBiggerCutDb: [0, 18],
  autoWahMix: [0, 1],
  resonantFilterMix: [0, 1],
  hardTuneMix: [0, 1],
  midSideWidth: [0, 2],
  transientShaperProMix: [0, 1],
  tapeFlutterMix: [0, 1],
  subHarmonicAlignMix: [0, 1],
  spectralDeClickMix: [0, 1],
  transientMatrixLowAttack: [-1, 1],
  vocalFormantShift: [-1, 1],
  ensembleChorusMix: [0, 1],
  binauralAzimuthDeg: [-180, 180],
  transientClipperCeilingDb: [-12, -0.1],
  resonanceSuppressorRangeDb: [0, 18],
  spectralGateThresholdDb: [-90, -12],
  phaseRotatorMix: [0, 1],
  softClipMix: [0, 1],
  melodyCorrectionMix: [0, 1],
  multiModeFilterEndHz: [25, 18000],
  harmonicEnhancerAirDb: [0, 12],
  crossfeedAmount: [0, 0.7],
  dynamicTransientShaperAttack: [-1, 1],
};

function makeChannelState() {
  return {
    env: Object.create(null),
    low: Object.create(null),
    hp: Object.create(null),
    phase: Object.create(null),
    delay: Object.create(null),
    filters: Object.create(null),
    previous: Object.create(null),
    held: Object.create(null),
    lfo: Object.create(null),
    pitch: { crossing: 0, period: 0, samples: 0, hz: 110, midi: 45 },
    frequencyShiftRing: new Float32Array(HILBERT_SIZE),
    frequencyShiftPosition: 0,
  };
}

function onePoleLow(ch, key, input, cutoff, sr) {
  const f = clamp(cutoff, 10, sr * 0.45);
  const a = Math.exp(-TAU * f / sr);
  const old = ch.low[key] || 0;
  const next = old * a + input * (1 - a);
  ch.low[key] = next;
  return next;
}

function onePoleHigh(ch, key, input, cutoff, sr) {
  const low = onePoleLow(ch, key, input, cutoff, sr);
  return input - low;
}

function envelope(ch, key, input, attackMs, releaseMs, sr) {
  const level = Math.abs(input);
  const previous = ch.env[key] || 0;
  const ms = level > previous ? attackMs : releaseMs;
  const coeff = Math.exp(-1 / Math.max(1, sr * Math.max(0.1, ms) / 1000));
  const next = previous * coeff + level * (1 - coeff);
  ch.env[key] = next;
  return next;
}

function lfo(ch, key, rate, sr) {
  const phase = ch.phase[key] || 0;
  const next = phase + TAU * clamp(rate, 0, 20) / sr;
  ch.phase[key] = next >= TAU ? next - TAU : next;
  return Math.sin(phase);
}

function delayTap(ch, key, input, delaySamples, feedback, sr, maxSeconds = 2) {
  const capacity = Math.max(64, Math.ceil(sr * maxSeconds) + 4);
  let line = ch.delay[key];
  if (!line || line.data.length !== capacity) {
    line = { data: new Float32Array(capacity), pos: 0 };
    ch.delay[key] = line;
  }
  const delay = clamp(Math.round(delaySamples), 1, capacity - 2);
  const read = (line.pos - delay + capacity) % capacity;
  const delayed = line.data[read];
  line.data[line.pos] = clamp(input + delayed * feedback, -8, 8);
  line.pos = (line.pos + 1) % capacity;
  return delayed;
}

function biquad(ch, key, input, type, frequency, q, sr, gainDb = 0) {
  const f = clamp(frequency, 20, sr * 0.44);
  const quality = clamp(q, 0.25, 18);
  const cached = ch.filters[key] || (ch.filters[key] = {
    x1: 0, x2: 0, y1: 0, y2: 0, f: -1, q: -1, gain: 999, type: ""
  });
  if (Math.abs(cached.f - f) > 0.5 || Math.abs(cached.q - quality) > 0.01
      || Math.abs(cached.gain - gainDb) > 0.05 || cached.type !== type) {
    const w = TAU * f / sr;
    const c = Math.cos(w);
    const s = Math.sin(w);
    const alpha = s / (2 * quality);
    let b0, b1, b2, a0, a1, a2;
    if (type === "highpass") {
      b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0;
      a0 = 1 + alpha; a1 = -2 * c; a2 = 1 - alpha;
    } else if (type === "lowpass") {
      b0 = (1 - c) / 2; b1 = 1 - c; b2 = b0;
      a0 = 1 + alpha; a1 = -2 * c; a2 = 1 - alpha;
    } else if (type === "peaking") {
      const A = Math.pow(10, gainDb / 40);
      b0 = 1 + alpha * A; b1 = -2 * c; b2 = 1 - alpha * A;
      a0 = 1 + alpha / A; a1 = -2 * c; a2 = 1 - alpha / A;
    } else if (type === "notch") {
      b0 = 1; b1 = -2 * c; b2 = 1;
      a0 = 1 + alpha; a1 = -2 * c; a2 = 1 - alpha;
    } else if (type === "allpass") {
      b0 = 1 - alpha; b1 = -2 * c; b2 = 1 + alpha;
      a0 = 1 + alpha; a1 = -2 * c; a2 = 1 - alpha;
    } else {
      b0 = alpha; b1 = 0; b2 = -alpha;
      a0 = 1 + alpha; a1 = -2 * c; a2 = 1 - alpha;
    }
    cached.b0 = b0 / a0; cached.b1 = b1 / a0; cached.b2 = b2 / a0;
    cached.a1 = a1 / a0; cached.a2 = a2 / a0;
    cached.f = f; cached.q = quality; cached.gain = gainDb; cached.type = type;
  }
  const y = cached.b0 * input + cached.b1 * cached.x1 + cached.b2 * cached.x2
    - cached.a1 * cached.y1 - cached.a2 * cached.y2;
  cached.x2 = cached.x1; cached.x1 = input;
  cached.y2 = cached.y1; cached.y1 = Number.isFinite(y) ? y : 0;
  return cached.y1;
}

function softClip(x, drive) {
  const d = clamp(drive, 0.05, 8);
  return Math.tanh(x * d) / Math.tanh(d);
}

function quantize(x, bits) {
  const levels = Math.pow(2, clamp(Math.round(bits), 2, 16) - 1);
  return Math.round(x * levels) / levels;
}

function pitchEstimate(ch, x, sr) {
  const p = ch.pitch;
  p.samples++;
  if (p.previous !== undefined && p.previous <= 0 && x > 0) {
    if (p.crossing > 0) {
      const period = p.samples - p.crossing;
      if (period > sr / 900 && period < sr / 55) {
        p.period = p.period ? p.period * 0.75 + period * 0.25 : period;
        p.hz = sr / p.period;
        p.midi = 69 + 12 * Math.log2(p.hz / 440);
      }
    }
    p.crossing = p.samples;
  }
  p.previous = x;
  return p;
}

function nearestScaleNote(midi, key, scale) {
  const root = NOTE_ALIASES[key] ?? 0;
  const allowed = SCALE_NOTES[scale || "Major"];
  let best = Math.round(midi);
  let distance = Infinity;
  for (let n = Math.round(midi) - 12; n <= Math.round(midi) + 12; n++) {
    const pc = ((n % 12) + 12) % 12;
    let allowedNote = false;
    for (let i = 0; i < allowed.length; i++) {
      if ((allowed[i] + root) % 12 === pc) { allowedNote = true; break; }
    }
    if (!allowedNote) continue;
    const d = Math.abs(n - midi);
    if (d < distance) { distance = d; best = n; }
  }
  return best;
}

class CadenceAdvancedFxProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.fx = {};
    this.automation = {};
    this.automationKeys = [];
    this.automationOverrides = Object.create(null);
    this.clipWindows = [];
    this.bpm = 120;
    this.transportTime = 0;
    this.playing = false;
    this.channels = [makeChannelState(), makeChannelState()];
    this.randomSeed = 0x1234567;
    this.port.onmessage = (event) => {
      const data = event.data || {};
      if (data.type === "config") {
        this.fx = data.fx || {};
        this.automation = data.automation || {};
        this.automationKeys = Object.keys(this.automation).filter((key) => AUTOMATION_RANGES[key]);
        this.clipWindows = Array.isArray(data.clipWindows) ? data.clipWindows : [];
        this.bpm = clamp(data.bpm || 120, 30, 300);
      } else if (data.type === "transport") {
        this.transportTime = Math.max(0, Number(data.startTimeSec) || 0);
        this.playing = Boolean(data.playing);
      }
    };
  }

  random() {
    this.randomSeed = (1664525 * this.randomSeed + 1013904223) >>> 0;
    return this.randomSeed / 4294967296;
  }

  value(key, timeSec) {
    const base = Number(this.fx[key]) || 0;
    const frames = this.automation[key];
    const range = AUTOMATION_RANGES[key];
    if (!Array.isArray(frames) || !frames.length || !range) return base;
    if (timeSec <= frames[0].timeSec) return range[0] + frames[0].value * (range[1] - range[0]);
    const last = frames[frames.length - 1];
    if (timeSec >= last.timeSec) return range[0] + last.value * (range[1] - range[0]);
    for (let i = 1; i < frames.length; i++) {
      if (timeSec <= frames[i].timeSec) {
        const a = frames[i - 1], b = frames[i];
        const span = Math.max(0.0001, b.timeSec - a.timeSec);
        const p = clamp((timeSec - a.timeSec) / span, 0, 1);
        const normalized = a.value + (b.value - a.value) * p;
        return range[0] + normalized * (range[1] - range[0]);
      }
    }
    return base;
  }

  getParam(key, timeSec, values) {
    const automated = values[key];
    return automated === undefined ? this.value(key, timeSec) : automated;
  }

  processChannel(input, channel, timeSec, values) {
    const fx = this.fx;
    const ch = this.channels[channel];
    const sr = sampleRate;
    let x = input;

    // 1. De-Plosive / De-Reverb
    if (fx.dePlosiveEnabled) x = onePoleHigh(ch, "dePlosive", x, this.getParam("dePlosiveCutoffHz", timeSec, values), sr);
    if (fx.deReverbEnabled) {
      const env = envelope(ch, "deReverb", x, 8, 240, sr);
      const threshold = dbGain(this.getParam("deReverbThresholdDb", timeSec, values));
      const floor = dbGain(-Math.abs(this.getParam("deReverbReductionDb", timeSec, values)));
      const target = env >= threshold ? 1 : floor;
      const old = ch.env.deReverbGain ?? 1;
      const gain = old + (target - old) * (target < old ? 0.02 : 0.002);
      ch.env.deReverbGain = gain;
      x *= gain;
    }

    // 2. Vocoder, ring modulation, tremolo, envelope and bit reduction
    if (fx.vocoderEnabled) {
      const env = envelope(ch, "vocoder", x, 8, 90, sr);
      const phase = lfo(ch, "vocoder", this.getParam("vocoderFrequencyHz", timeSec, values), sr);
      const carrierPhase = ch.phase.vocoderCarrier || 0;
      ch.phase.vocoderCarrier = (carrierPhase + TAU * this.getParam("vocoderFrequencyHz", timeSec, values) / sr) % TAU;
      const carrier = fx.vocoderCarrier === "square"
        ? (Math.sin(ch.phase.vocoderCarrier) >= 0 ? 1 : -1)
        : (ch.phase.vocoderCarrier / Math.PI - 1);
      const voice = carrier * env * 3;
      const amount = clamp(this.getParam("vocoderMix", timeSec, values), 0, 1);
      x = x * (1 - amount) + voice * amount;
      void phase;
    }
    if (fx.ringModEnabled) {
      const phase = lfo(ch, "ring", this.getParam("ringModFrequencyHz", timeSec, values), sr);
      x *= 1 - clamp(this.getParam("ringModMix", timeSec, values), 0, 1) + phase * clamp(this.getParam("ringModMix", timeSec, values), 0, 1);
    }
    if (fx.tremoloEnabled) {
      const mod = 0.5 + 0.5 * lfo(ch, "tremolo", this.getParam("tremoloRateHz", timeSec, values), sr);
      x *= 1 - clamp(this.getParam("tremoloDepth", timeSec, values), 0, 1) * 0.9 + mod * clamp(this.getParam("tremoloDepth", timeSec, values), 0, 1) * 0.9;
    }
    if (fx.envelopeFollowerEnabled) {
      const env = envelope(ch, "follower", x, this.getParam("envelopeFollowerAttackMs", timeSec, values), this.getParam("envelopeFollowerReleaseMs", timeSec, values), sr);
      x *= 1 - clamp(this.getParam("envelopeFollowerDepth", timeSec, values), 0, 1) + env * clamp(this.getParam("envelopeFollowerDepth", timeSec, values), 0, 1) * 2;
    }
    if (fx.bitcrusherEnabled) {
      const rate = clamp(this.getParam("bitcrusherSampleRate", timeSec, values), 1000, sr);
      const hold = Math.max(1, Math.round(sr / rate));
      const counter = (ch.held.bitcrusherCounter || 0) + 1;
      if (counter >= hold) {
        ch.held.bitcrusherCounter = 0;
        ch.held.bitcrusher = quantize(x, this.getParam("bitcrusherBits", timeSec, values));
      } else ch.held.bitcrusherCounter = counter;
      x = ch.held.bitcrusher ?? x;
    }

    // 3. Sub-bass, doubling, vinyl, resonator and gates
    if (fx.subBassEnabled) {
      const env = envelope(ch, "subBass", x, 15, 120, sr);
      const phase = lfo(ch, "subBass", this.getParam("subBassFrequencyHz", timeSec, values), sr);
      x += phase * env * clamp(this.getParam("subBassMix", timeSec, values), 0, 1) * 1.6;
    }
    if (fx.vocalDoublerEnabled) {
      const d = delayTap(ch, "doubler", x, this.getParam("vocalDoublerDelayMs", timeSec, values) * sr / 1000, 0, sr, 0.12);
      x = x * (1 - clamp(this.getParam("vocalDoublerMix", timeSec, values), 0, 1)) + d * clamp(this.getParam("vocalDoublerMix", timeSec, values), 0, 1);
    }
    if (fx.vinylEnabled) {
      const wow = 1 + Math.sin(timeSec * TAU * 0.4) * this.getParam("vinylWow", timeSec, values) * 0.0015;
      const d = delayTap(ch, "vinyl", x, 4 * wow, 0, sr, 0.02);
      const crackle = this.random() < this.getParam("vinylCrackle", timeSec, values) * 0.0007 ? (this.random() * 2 - 1) * 0.08 : 0;
      x = x * 0.96 + d * 0.04 + crackle + (this.random() * 2 - 1) * this.getParam("vinylNoise", timeSec, values) * 0.002;
    }
    if (fx.resonatorEnabled) {
      const band = biquad(ch, "resonator", x, "bandpass", this.getParam("resonatorFrequencyHz", timeSec, values), this.getParam("resonatorQ", timeSec, values), sr);
      x = x * (1 - clamp(this.getParam("resonatorMix", timeSec, values), 0, 1)) + band * clamp(this.getParam("resonatorMix", timeSec, values), 0, 1) * 2.5;
    }
    if (fx.envelopeShaperEnabled) {
      const env = envelope(ch, "envShaper", x, 5, this.getParam("envelopeShaperReleaseMs", timeSec, values), sr);
      const threshold = dbGain(this.getParam("envelopeShaperThresholdDb", timeSec, values));
      const gain = env > threshold ? 1 : 0.35;
      x *= gain;
    }
    if (fx.harmonizerEnabled) {
      const pitch = clamp(this.getParam("harmonizerSemitones", timeSec, values), -12, 12);
      const phase = lfo(ch, "harmonizer", 0.12 + Math.abs(pitch) * 0.012, sr);
      const delayed = delayTap(ch, "harmonizer", x, (18 + phase * 5) * sr / 1000, 0, sr, 0.06);
      x = x * (1 - clamp(this.getParam("harmonizerMix", timeSec, values), 0, 1)) + delayed * clamp(this.getParam("harmonizerMix", timeSec, values), 0, 1);
    }
    if (fx.dynamicEqEnabled) {
      const band = biquad(ch, "dynamicEq", x, "bandpass", this.getParam("dynamicEqFrequencyHz", timeSec, values), 1.8, sr);
      const env = envelope(ch, "dynamicEqEnv", band, 4, 90, sr);
      const over = clamp((env - dbGain(this.getParam("dynamicEqThresholdDb", timeSec, values))) * 6, 0, 1);
      x -= band * over * Math.abs(this.getParam("dynamicEqRangeDb", timeSec, values)) / 18;
    }
    if (fx.tubeEnabled) x = x * (1 - clamp(this.getParam("tubeMix", timeSec, values), 0, 1)) + softClip(x, 1 + this.getParam("tubeDrive", timeSec, values) * 6) * clamp(this.getParam("tubeMix", timeSec, values), 0, 1);
    if (fx.multiTapEnabled) {
      const beat = 60 / this.bpm;
      const division = fx.multiTapDivision === "1/4" ? 1 : fx.multiTapDivision === "1/8D" ? 0.75 : fx.multiTapDivision === "1/16" ? 0.25 : 0.5;
      const base = beat * division;
      const tap1 = delayTap(ch, "multiTap1", x, base * sr, clamp(this.getParam("multiTapFeedback", timeSec, values), 0, 0.8), sr, 2);
      const tap2 = delayTap(ch, "multiTap2", x, base * 2 * sr, clamp(this.getParam("multiTapFeedback", timeSec, values) * 0.75, 0, 0.8), sr, 2);
      x += (tap1 * 0.42 + tap2 * 0.28) * clamp(this.getParam("multiTapMix", timeSec, values), 0, 1);
    }

    // 4. Second-generation creative processors
    if (fx.combFilterEnabled) {
      const delayed = delayTap(ch, "comb", x, this.getParam("combFilterDelayMs", timeSec, values) * sr / 1000,
        this.getParam("combFilterFeedback", timeSec, values), sr, 0.04);
      const amount = clamp(this.getParam("combFilterMix", timeSec, values), 0, 1);
      x = x * (1 - amount) + (x + delayed) * amount;
    }
    if (fx.frequencyShifterEnabled) {
      const ring = ch.frequencyShiftRing;
      const position = ch.frequencyShiftPosition;
      ring[position] = x;
      let quadrature = 0;
      for (let k = 0; k < HILBERT_SIZE; k++) {
        const index = (position - k + HILBERT_SIZE) % HILBERT_SIZE;
        quadrature += HILBERT_KERNEL[k] * ring[index];
      }
      const realIndex = (position - HILBERT_HALF + HILBERT_SIZE) % HILBERT_SIZE;
      const delayedReal = ring[realIndex];
      const phase = ch.phase.frequencyShift || 0;
      const shifted = delayedReal * Math.cos(phase) - quadrature * Math.sin(phase);
      ch.phase.frequencyShift = (phase + TAU * this.getParam("frequencyShiftHz", timeSec, values) / sr) % TAU;
      ch.frequencyShiftPosition = (position + 1) % HILBERT_SIZE;
      const amount = clamp(this.getParam("frequencyShiftMix", timeSec, values), 0, 1);
      x = x * (1 - amount) + shifted * amount;
    }
    if (fx.transientModulatorEnabled) {
      const attack = this.getParam("transientModAttack", timeSec, values);
      const sustain = this.getParam("transientModSustain", timeSec, values);
      const amount = clamp(this.getParam("transientModMix", timeSec, values), 0, 1);
      const fast = envelope(ch, "transientFast", x, 2, 25, sr);
      const slow = envelope(ch, "transientSlow", x, 55, 180, sr);
      const transient = clamp((fast - slow) / Math.max(0.015, slow + 0.015), -1, 1);
      const gain = clamp(1 + attack * transient + sustain * clamp(slow * 2, 0, 1), 0.15, 2.3);
      x *= 1 - amount + gain * amount;
    }
    if (fx.talkboxEnabled) {
      const f = this.getParam("talkboxFormant", timeSec, values);
      const b1 = biquad(ch, "talkbox1", x, "bandpass", 320 + f * 380, 3.4, sr);
      const b2 = biquad(ch, "talkbox2", x, "bandpass", 850 + f * 1050, 3.0, sr);
      const b3 = biquad(ch, "talkbox3", x, "bandpass", 2200 + f * 1200, 2.5, sr);
      const color = b1 * 1.2 + b2 * 1.05 + b3 * 0.7;
      const amount = clamp(this.getParam("talkboxMix", timeSec, values), 0, 1);
      x = x * (1 - amount) + (x * 0.4 + color) * amount;
    }
    if (fx.ensembleEnabled || fx.ensembleChorusEnabled) {
      const voices = fx.ensembleChorusEnabled ? this.getParam("ensembleChorusVoices", timeSec, values) : this.getParam("ensembleVoices", timeSec, values);
      const rate = fx.ensembleChorusEnabled ? this.getParam("ensembleChorusRateHz", timeSec, values) : this.getParam("ensembleRateHz", timeSec, values);
      const depth = fx.ensembleChorusEnabled ? this.getParam("ensembleChorusDepthMs", timeSec, values) : this.getParam("ensembleDepthMs", timeSec, values);
      const amount = fx.ensembleChorusEnabled ? clamp(this.getParam("ensembleChorusMix", timeSec, values), 0, 1) : clamp(this.getParam("ensembleMix", timeSec, values), 0, 1);
      let sum = 0;
      const count = Math.max(2, Math.min(6, Math.round(voices)));
      for (let v = 0; v < count; v++) {
        const mod = lfo(ch, "ensemble" + v, rate * (1 + v * 0.07), sr);
        sum += delayTap(ch, "ensemble" + v, x, (7 + depth * 0.5 + mod * depth * 0.4 + v * 1.7) * sr / 1000, 0, sr, 0.06);
      }
      x = x * (1 - amount) + (sum / count) * amount;
    }
    if (fx.subBassSynthEnabled) {
      const pitch = pitchEstimate(ch, x, sr);
      const frequency = Math.max(this.getParam("subBassSynthMinHz", timeSec, values), pitch.hz * 0.5);
      ch.phase.subSynth = ((ch.phase.subSynth || 0) + TAU * frequency / sr) % TAU;
      const env = envelope(ch, "subBassSynth", x, 8, 90, sr);
      x += Math.sin(ch.phase.subSynth) * env * clamp(this.getParam("subBassSynthMix", timeSec, values), 0, 1) * 1.4;
    }
    if (fx.transientGateEnabled) {
      const env = envelope(ch, "transientGate", x, 1.5, this.getParam("transientGateReleaseMs", timeSec, values), sr);
      const threshold = dbGain(this.getParam("transientGateThresholdDb", timeSec, values));
      const old = ch.env.transientGateGain ?? 0;
      const target = env > threshold ? 1 : 0.0001;
      const hold = this.getParam("transientGateHoldMs", timeSec, values) * sr / 1000;
      ch.held.transientGate = env > threshold ? hold : Math.max(0, (ch.held.transientGate || 0) - 1);
      const next = env > threshold || ch.held.transientGate > 0 ? 1 : target;
      const gain = old + (next - old) * (next > old ? 0.08 : 0.001);
      ch.env.transientGateGain = gain;
      x *= gain;
    }
    if (fx.fdnEnabled) {
      const d1 = delayTap(ch, "fdn1", x, this.getParam("fdnSizeMs", timeSec, values) * sr / 1000, this.getParam("fdnFeedback", timeSec, values), sr, 0.35);
      const d2 = delayTap(ch, "fdn2", x, this.getParam("fdnSizeMs", timeSec, values) * 1.31 * sr / 1000, this.getParam("fdnFeedback", timeSec, values), sr, 0.35);
      const d3 = delayTap(ch, "fdn3", x, this.getParam("fdnSizeMs", timeSec, values) * 1.73 * sr / 1000, this.getParam("fdnFeedback", timeSec, values), sr, 0.35);
      const d4 = delayTap(ch, "fdn4", x, this.getParam("fdnSizeMs", timeSec, values) * 2.11 * sr / 1000, this.getParam("fdnFeedback", timeSec, values), sr, 0.35);
      const feedback = (d1 - d2 + d3 - d4) * 0.25;
      const damped = onePoleLow(ch, "fdnDamp", feedback, this.getParam("fdnDampingHz", timeSec, values), sr);
      const amount = clamp(this.getParam("fdnMix", timeSec, values), 0, 1);
      x = x * (1 - amount) + (d1 + d2 + d3 + d4 + damped) * 0.2 * amount;
    }
    if (fx.gateExpanderEnabled || fx.envelopeShaperEnabled) {
      const expander = fx.gateExpanderEnabled;
      const thresholdDb = expander ? this.getParam("gateExpanderThresholdDb", timeSec, values) : this.getParam("envelopeShaperThresholdDb", timeSec, values);
      const rangeDb = expander ? this.getParam("gateExpanderRangeDb", timeSec, values) : 18;
      const ratio = expander ? this.getParam("gateExpanderRatio", timeSec, values) : 3;
      const env = envelope(ch, "gateExpander", x, expander ? this.getParam("gateExpanderAttackMs", timeSec, values) : 5,
        expander ? this.getParam("gateExpanderReleaseMs", timeSec, values) : 160, sr);
      const below = env < dbGain(thresholdDb) ? clamp((thresholdDb - 20 * Math.log10(Math.max(1e-7, env))) * (ratio - 1), 0, rangeDb) : 0;
      const target = dbGain(-below);
      const old = ch.env.gateExpanderGain ?? 1;
      ch.env.gateExpanderGain = old + (target - old) * (target < old ? 0.02 : 0.002);
      x *= ch.env.gateExpanderGain;
    }
    if (fx.deBiggerEnabled) {
      const band = biquad(ch, "deBigger", x, "bandpass", this.getParam("deBiggerFrequencyHz", timeSec, values), this.getParam("deBiggerQ", timeSec, values), sr);
      x -= band * (1 - dbGain(-Math.abs(this.getParam("deBiggerCutDb", timeSec, values))));
    }
    if (fx.autoWahEnabled) {
      const env = envelope(ch, "autoWah", x, 5, 75, sr);
      const p = clamp(env * (1 + this.getParam("autoWahSensitivity", timeSec, values) * 16), 0, 1);
      const freq = this.getParam("autoWahMinHz", timeSec, values) + p * (this.getParam("autoWahMaxHz", timeSec, values) - this.getParam("autoWahMinHz", timeSec, values));
      const band = biquad(ch, "autoWah", x, "bandpass", freq, this.getParam("autoWahQ", timeSec, values), sr);
      const amount = clamp(this.getParam("autoWahMix", timeSec, values), 0, 1);
      x = x * (1 - amount) + band * amount * 2;
    }
    if (fx.resonantFilterEnabled) {
      const sweep = Math.sin(timeSec * TAU * this.getParam("resonantFilterRateHz", timeSec, values)) * this.getParam("resonantFilterSweepHz", timeSec, values);
      const cutoff = clamp(this.getParam("resonantFilterCutoffHz", timeSec, values) + sweep, 25, sr * 0.42);
      const type = fx.resonantFilterType === "highpass" ? "highpass" : "lowpass";
      const filtered = biquad(ch, "resonantFilter", x, type, cutoff, this.getParam("resonantFilterResonance", timeSec, values), sr);
      const amount = clamp(this.getParam("resonantFilterMix", timeSec, values), 0, 1);
      x = x * (1 - amount) + filtered * amount;
    }
    if (fx.hardTuneEnabled || fx.melodyCorrectionEnabled) {
      const melody = fx.melodyCorrectionEnabled;
      const pitch = pitchEstimate(ch, x, sr);
      const key = melody ? fx.melodyCorrectionKey : fx.hardTuneKey;
      const scale = melody ? fx.melodyCorrectionScale : fx.hardTuneScale;
      const targetMidi = nearestScaleNote(pitch.midi, key, scale);
      const correction = targetMidi - pitch.midi;
      const speed = melody ? this.getParam("melodyCorrectionSpeedMs", timeSec, values) : this.getParam("hardTuneSpeedMs", timeSec, values);
      const amount = melody ? clamp(this.getParam("melodyCorrectionMix", timeSec, values), 0, 1) : clamp(this.getParam("hardTuneMix", timeSec, values), 0, 1);
      const smooth = Math.min(1, 128 / (sr * Math.max(0.001, speed / 1000)));
      ch.pitch.midi += (targetMidi - ch.pitch.midi) * smooth;
      let offset = 0;
      if (melody && Array.isArray(fx.melodyPitchOffsetsCents)) {
        const clip = this.clipWindows.find((item) => timeSec >= item.startTimeSec && timeSec <= item.startTimeSec + item.durationSec);
        if (clip && clip.durationSec > 0) {
          const region = Math.min(7, Math.floor(((timeSec - clip.startTimeSec) / clip.durationSec) * 8));
          offset = (Number(fx.melodyPitchOffsetsCents[region]) || 0) / 100;
        }
      }
      const ratio = Math.pow(2, (correction + offset) * amount / 12);
      const mod = lfo(ch, "tune", Math.abs(1 - ratio) * pitch.hz, sr);
      const delay = delayTap(ch, "tune", x, (18 + mod * 4) * sr / 1000, 0, sr, 0.06);
      x = x * (1 - amount) + delay * amount;
    }
    if (fx.transientShaperProEnabled) {
      const fast = envelope(ch, "proFast", x, 2, 25, sr);
      const slow = envelope(ch, "proSlow", x, 55, this.getParam("transientShaperProReleaseMs", timeSec, values), sr);
      const t = clamp((fast - slow) / Math.max(0.01, slow + 0.01), -1, 1);
      const gain = clamp(1 + this.getParam("transientShaperProAttack", timeSec, values) * t + this.getParam("transientShaperProSustain", timeSec, values) * slow, 0.1, 2.2);
      x *= 1 - clamp(this.getParam("transientShaperProMix", timeSec, values), 0, 1) + gain * clamp(this.getParam("transientShaperProMix", timeSec, values), 0, 1);
    }
    if (fx.tapeFlutterEnabled) {
      const wow = lfo(ch, "tapeWow", 0.42, sr) * this.getParam("tapeFlutterAmount", timeSec, values) * 2;
      const flutter = lfo(ch, "tapeFlutter", this.getParam("tapeFlutterRateHz", timeSec, values), sr) * this.getParam("tapeFlutterAmount", timeSec, values);
      const d = delayTap(ch, "tapeFlutter", x, (2 + wow + flutter) * sr / 1000, 0, sr, 0.02);
      const saturated = softClip(d, 1 + this.getParam("tapeHysteresisDrive", timeSec, values) * 5);
      const amount = clamp(this.getParam("tapeFlutterMix", timeSec, values), 0, 1);
      x = x * (1 - amount) + saturated * amount;
    }

    // 5. Third-generation restoration, spatial and mastering processors
    if (fx.spectralDeClickEnabled) {
      const previous = ch.previous.deClickPrevious ?? x;
      const older = ch.previous.deClickOlder ?? previous;
      const prediction = (older + x) * 0.5;
      const deviation = Math.abs(previous - prediction);
      const local = Math.abs(previous - older) + Math.abs(x - previous);
      const threshold = Math.max(0.003, local * this.getParam("spectralDeClickSensitivity", timeSec, values) * 0.5);
      const repaired = deviation > threshold ? prediction : previous;
      ch.previous.deClickOlder = previous;
      ch.previous.deClickPrevious = x;
      const amount = clamp(this.getParam("spectralDeClickMix", timeSec, values), 0, 1);
      x = x * (1 - amount) + repaired * amount;
    }
    if (fx.transientMatrixEnabled) {
      const low = onePoleLow(ch, "matrixLow", x, this.getParam("transientMatrixLowCrossoverHz", timeSec, values), sr);
      const belowHigh = onePoleLow(ch, "matrixHigh", x, this.getParam("transientMatrixHighCrossoverHz", timeSec, values), sr);
      const lowFast = envelope(ch, "matrixFast0", low, 2, 20, sr);
      const lowSlow = envelope(ch, "matrixSlow0", low, 45, 140, sr);
      const lowTransient = clamp((lowFast - lowSlow) / Math.max(0.012, lowSlow + 0.012), -1, 1);
      const midBand = belowHigh - low;
      const midFast = envelope(ch, "matrixFast1", midBand, 2, 20, sr);
      const midSlow = envelope(ch, "matrixSlow1", midBand, 45, 140, sr);
      const midTransient = clamp((midFast - midSlow) / Math.max(0.012, midSlow + 0.012), -1, 1);
      const highBand = x - belowHigh;
      const highFast = envelope(ch, "matrixFast2", highBand, 2, 20, sr);
      const highSlow = envelope(ch, "matrixSlow2", highBand, 45, 140, sr);
      const highTransient = clamp((highFast - highSlow) / Math.max(0.012, highSlow + 0.012), -1, 1);
      x = low * clamp(1 + this.getParam("transientMatrixLowAttack", timeSec, values) * lowTransient
        + this.getParam("transientMatrixLowSustain", timeSec, values) * lowSlow * 2, 0.15, 2.5)
        + midBand * clamp(1 + this.getParam("transientMatrixMidAttack", timeSec, values) * midTransient
        + this.getParam("transientMatrixMidSustain", timeSec, values) * midSlow * 2, 0.15, 2.5)
        + highBand * clamp(1 + this.getParam("transientMatrixHighAttack", timeSec, values) * highTransient
        + this.getParam("transientMatrixHighSustain", timeSec, values) * highSlow * 2, 0.15, 2.5);
    }
    if (fx.vocalFormantEnabled) {
      const shift = Math.pow(2, this.getParam("vocalFormantShift", timeSec, values) * 0.72);
      const f1 = biquad(ch, "formant1", x, "bandpass", 650 * shift, 1.7, sr);
      const f2 = biquad(ch, "formant2", x, "bandpass", 1200 * shift, 1.7, sr);
      const f3 = biquad(ch, "formant3", x, "bandpass", 2600 * shift, 2.2, sr);
      const character = x * 0.45 + f1 * 1.4 + f2 * 1.15 + f3 * 0.8;
      const amount = clamp(this.getParam("vocalFormantMix", timeSec, values), 0, 1);
      x = x * (1 - amount) + character * amount;
    }
    if (fx.transientClipperEnabled) {
      const ceiling = dbGain(this.getParam("transientClipperCeilingDb", timeSec, values));
      const threshold = Math.min(dbGain(this.getParam("transientClipperThresholdDb", timeSec, values)), ceiling * 0.98);
      const magnitude = Math.abs(x);
      let clipped = x;
      if (magnitude > threshold * 0.82) {
        const knee = threshold * 0.18;
        const over = Math.max(0, magnitude - threshold + knee);
        clipped = Math.sign(x) * Math.min(ceiling, threshold - knee + knee * Math.tanh(over / knee));
      }
      const amount = clamp(this.getParam("transientClipperMix", timeSec, values), 0, 1);
      x = x * (1 - amount) + clipped * amount;
    }
    if (fx.resonanceSuppressorEnabled) {
      const centers = RESONANCE_CENTERS;
      const sensitivity = this.getParam("resonanceSuppressorSensitivity", timeSec, values);
      let reduction = 0;
      for (let i = 0; i < centers.length; i++) {
        const band = biquad(ch, "resonance" + i, x, "bandpass", centers[i], 5.5, sr);
        const env = envelope(ch, "resonanceEnv" + i, band, 4, this.getParam("resonanceSuppressorReleaseMs", timeSec, values), sr);
        const threshold = 0.012 + sensitivity * 0.09;
        const over = clamp((env - threshold) / (threshold * 2.2), 0, 1);
        reduction += band * over * (1 - dbGain(-this.getParam("resonanceSuppressorRangeDb", timeSec, values))) * 0.18;
      }
      x -= reduction;
    }
    if (fx.spectralGateEnabled) {
      const low = onePoleLow(ch, "spectralLow", x, 180, sr);
      const midLow = onePoleLow(ch, "spectralMid", x, 900, sr);
      const hiLow = onePoleLow(ch, "spectralHi", x, 4200, sr);
      const bands = [low, midLow - low, hiLow - midLow, x - hiLow];
      let sum = 0;
      for (let b = 0; b < 4; b++) {
        const env = envelope(ch, "spectralGate" + b, bands[b], this.getParam("spectralGateAttackMs", timeSec, values), this.getParam("spectralGateReleaseMs", timeSec, values), sr);
        const target = env >= dbGain(this.getParam("spectralGateThresholdDb", timeSec, values)) ? 1 : dbGain(-this.getParam("spectralGateReductionDb", timeSec, values));
        const old = ch.env["spectralGain" + b] ?? 1;
        const gain = old + (target - old) * (target > old ? 0.06 : 0.004);
        ch.env["spectralGain" + b] = gain;
        sum += bands[b] * gain;
      }
      x = sum;
    }
    if (fx.phaseRotatorEnabled) {
      const dry = x;
      const stages = Math.round(clamp(this.getParam("phaseRotatorStages", timeSec, values), 1, 8));
      for (let i = 0; i < stages; i++) {
        x = biquad(ch, "phaseRotator" + i, x, "allpass", this.getParam("phaseRotatorFrequencyHz", timeSec, values), 0.7, sr);
      }
      const amount = clamp(this.getParam("phaseRotatorMix", timeSec, values), 0, 1);
      x = dry * (1 - amount) + x * amount;
    }
    if (fx.softClipSaturationEnabled) {
      const threshold = dbGain(this.getParam("softClipThresholdDb", timeSec, values));
      const amount = clamp(this.getParam("softClipMix", timeSec, values), 0, 1);
      if (Math.abs(x) > threshold) {
        const shaped = softClip(x / threshold, 1 + this.getParam("softClipDrive", timeSec, values) * 3) * threshold;
        x = x * (1 - amount) + shaped * amount;
      }
    }
    if (fx.multiModeFilterSweepEnabled) {
      const phase = 0.5 + 0.5 * Math.sin(timeSec * TAU * this.getParam("multiModeFilterRateHz", timeSec, values));
      const start = Math.max(25, this.getParam("multiModeFilterStartHz", timeSec, values));
      const end = Math.max(25, this.getParam("multiModeFilterEndHz", timeSec, values));
      const cutoff = Math.exp(Math.log(start) * (1 - phase) + Math.log(end) * phase);
      const type = fx.multiModeFilterType === "highpass" ? "highpass"
        : fx.multiModeFilterType === "bandpass" ? "bandpass" : "lowpass";
      const filtered = biquad(ch, "multiModeSweep", x, type, cutoff, this.getParam("multiModeFilterResonance", timeSec, values), sr);
      const amount = clamp(this.getParam("multiModeFilterMix", timeSec, values), 0, 1);
      x = x * (1 - amount) + filtered * amount;
    }
    if (fx.harmonicEnhancerEnabled) {
      const high = onePoleHigh(ch, "airBand", x, this.getParam("harmonicEnhancerCrossoverHz", timeSec, values), sr);
      const lift = dbGain(this.getParam("harmonicEnhancerAirDb", timeSec, values));
      const enhanced = high * lift + Math.tanh(high * (1 + this.getParam("harmonicEnhancerDrive", timeSec, values) * 5)) * this.getParam("harmonicEnhancerDrive", timeSec, values) * 0.4;
      const amount = clamp(this.getParam("harmonicEnhancerMix", timeSec, values), 0, 1);
      x = x * (1 - amount) + (x - high + enhanced) * amount;
    }
    if (fx.dynamicTransientShaperEnabled) {
      const fast = envelope(ch, "dynTransientFast", x, 2, 22, sr);
      const slow = envelope(ch, "dynTransientSlow", x, 60, 180, sr);
      const transient = clamp((fast - slow) / Math.max(0.01, slow + 0.01), -1, 1);
      const sensitivity = this.getParam("dynamicTransientShaperSensitivity", timeSec, values);
      const smooth = ch.env.dynTransientGain ?? 1;
      const target = clamp(1 + this.getParam("dynamicTransientShaperAttack", timeSec, values) * transient * sensitivity
        + this.getParam("dynamicTransientShaperSustain", timeSec, values) * clamp(slow * 2, 0, 1), 0.1, 2.2);
      const gain = smooth + (target - smooth) * (0.002 + sensitivity * 0.025);
      ch.env.dynTransientGain = gain;
      const amount = clamp(this.getParam("dynamicTransientShaperMix", timeSec, values), 0, 1);
      x *= 1 - amount + gain * amount;
    }

    return Number.isFinite(x) ? clamp(x, -8, 8) : 0;
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || !output.length) return true;
    const leftIn = input && input[0];
    const rightIn = input && input[1] ? input[1] : leftIn;
    const leftOut = output[0];
    const rightOut = output[1] || output[0];
    const frames = leftOut.length;
    const sr = sampleRate;
    if (!this.playing || !leftIn) {
      leftOut.fill(0);
      if (rightOut !== leftOut) rightOut.fill(0);
      return true;
    }
    for (let i = 0; i < frames; i++) {
      const timeSec = this.transportTime + i / sr;
      const overrides = this.automationOverrides;
      for (let k = 0; k < this.automationKeys.length; k++) {
        const key = this.automationKeys[k];
        overrides[key] = this.value(key, timeSec);
      }
      let l = this.processChannel(leftIn[i] || 0, 0, timeSec, overrides);
      let r = this.processChannel(rightIn ? (rightIn[i] || 0) : l, 1, timeSec, overrides);

      // Stereo matrix / width processor
      if (this.fx.midSideProcessorEnabled) {
        const mid = (l + r) * 0.5 * dbGain(this.getParam("midSideMidGainDb", timeSec, overrides));
        const side = (l - r) * 0.5 * dbGain(this.getParam("midSideSideGainDb", timeSec, overrides))
          * this.getParam("midSideWidth", timeSec, overrides);
        l = mid + side; r = mid - side;
      }
      if (this.fx.subHarmonicAlignEnabled) {
        const lowL = onePoleLow(this.channels[0], "subAlign", l, this.getParam("subHarmonicAlignFrequencyHz", timeSec, overrides), sr);
        const lowR = onePoleLow(this.channels[1], "subAlign", r, this.getParam("subHarmonicAlignFrequencyHz", timeSec, overrides), sr);
        const common = (lowL + lowR) * 0.5;
        const amount = clamp(this.getParam("subHarmonicAlignMix", timeSec, overrides), 0, 1);
        l += (common - lowL) * amount;
        r += (common - lowR) * amount;
      }
      if (this.fx.binauralPannerEnabled) {
        const az = clamp(this.getParam("binauralAzimuthDeg", timeSec, overrides), -180, 180) * Math.PI / 180;
        const pan = Math.sin(az);
        const gainL = Math.sqrt((1 - pan) * 0.5) * 1.4142;
        const gainR = Math.sqrt((1 + pan) * 0.5) * 1.4142;
        const far = pan >= 0 ? r : l;
        const farCh = pan >= 0 ? 1 : 0;
        const shadow = onePoleLow(this.channels[farCh], "binauralShadow", far,
          15500 - Math.abs(pan) * 8500 - Math.abs(this.getParam("binauralElevationDeg", timeSec, overrides)) * 18, sr);
        const delayed = delayTap(this.channels[farCh], "binauralDelay", shadow,
          Math.abs(pan) * sr * 0.00062, 0, sr, 0.004);
        const near = pan >= 0 ? l : r;
        const farGain = 1 - Math.abs(pan) * 0.28;
        const distance = 1 / (1 + (this.getParam("binauralDistanceM", timeSec, overrides) - 1) * 0.12);
        const amount = clamp(this.getParam("binauralMix", timeSec, overrides), 0, 1);
        const targetL = (pan >= 0 ? near : delayed * farGain) * gainL * distance;
        const targetR = (pan >= 0 ? delayed * farGain : near) * gainR * distance;
        l = l * (1 - amount) + targetL * amount;
        r = r * (1 - amount) + targetR * amount;
      }
      if (this.fx.crossfeedEnabled) {
        const lowL = onePoleLow(this.channels[0], "crossfeed", l, this.getParam("crossfeedCutoffHz", timeSec, overrides), sr);
        const lowR = onePoleLow(this.channels[1], "crossfeed", r, this.getParam("crossfeedCutoffHz", timeSec, overrides), sr);
        const amount = clamp(this.getParam("crossfeedAmount", timeSec, overrides), 0, 0.7) * 0.35;
        const delay = this.getParam("crossfeedDelayMs", timeSec, overrides) * sr / 1000;
        const crossL = delayTap(this.channels[1], "crossfeedDelay", lowR, delay, 0, sr, 0.004);
        const crossR = delayTap(this.channels[0], "crossfeedDelay", lowL, delay, 0, sr, 0.004);
        l = l * (1 - amount) + crossL * amount;
        r = r * (1 - amount) + crossR * amount;
      }
      if (this.fx.autoPanEnabled) {
        const pan = lfo(this.channels[0], "autoPan", this.getParam("autoPanRateHz", timeSec, overrides), sr) * this.getParam("autoPanDepth", timeSec, overrides);
        const angle = clamp(pan, -1, 1) * Math.PI * 0.25;
        const leftGain = Math.cos(angle + Math.PI * 0.25);
        const rightGain = Math.sin(angle + Math.PI * 0.25);
        l *= leftGain * 1.4142; r *= rightGain * 1.4142;
      }
      leftOut[i] = l;
      rightOut[i] = r;
    }
    this.transportTime += frames / sr;
    return true;
  }
}

registerProcessor("cadence-advanced-fx", CadenceAdvancedFxProcessor);
