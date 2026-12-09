import type { TrackFxState } from '../types/daw';
import type { AnalogCircuitModel, OversampleFactor } from '../dsp/analogWdfAndVocoder';

export type StoreCategory =
  | 'Vocals'
  | 'Drums'
  | 'Bass'
  | 'Synth & Keys'
  | 'Mastering'
  | 'Spatial 3D'
  | 'WDF Analog'
  | 'Cinema Foley';

export interface StoreItem {
  id: string;
  title: string;
  creator: string;
  kind: 'FX Chain' | 'Loop Pack';
  category: StoreCategory;
  price: string;
  bpmOrKey: string;
  description: string;
  prompt?: string;
  musicalKey?: string;
  fxConfig?: {
    hpfHz?: number;
    presenceGainDb?: number;
    airGainDb?: number;
    compThresholdDb?: number;
    compRatio?: number;
    deEsser?: boolean;
    reverbMix?: number;
    delayMix?: number;
    wdfModel?: AnalogCircuitModel;
    oversample?: OversampleFactor;
    satDrive?: number;
    stereoWidth?: number;
    spatial3D?: { azimuthDeg: number; elevationDeg: number; distanceM: number };
    transientAttack?: number;
    transientSustain?: number;
  };
}

const FX_BASES: Array<{
  prefix: string;
  category: StoreCategory;
  creator: string;
  summary: string;
  cfg: NonNullable<StoreItem['fxConfig']>;
}> = [
  {
    prefix: 'Vocal Air & Sibilance Polish',
    category: 'Vocals',
    creator: 'Cadence Mastering Lab',
    summary: '85Hz HPF, crisp 10.5kHz air shelf, 3.5:1 opto compression, and split-band de-esser.',
    cfg: { hpfHz: 85, airGainDb: 3.0, compThresholdDb: -18, compRatio: 3.5, deEsser: true, reverbMix: 0.2 },
  },
  {
    prefix: 'Radio Broadcast Voiceover',
    category: 'Vocals',
    creator: 'Soho Post Audio',
    summary: 'Warm low-mid chest contour, tight 6:1 limiting, and de-plosive protection.',
    cfg: { hpfHz: 95, presenceGainDb: 2.5, compThresholdDb: -22, compRatio: 6.0, deEsser: true, satDrive: 0.16 },
  },
  {
    prefix: 'Analog Tape Drum Glue',
    category: 'Drums',
    creator: 'Sunset Bus Works',
    summary: '4x oversampled tape hysteresis saturation, punchy transient attack, and bus compression.',
    cfg: { wdfModel: 'tape-hysteresis', oversample: 4, satDrive: 0.42, compThresholdDb: -16, compRatio: 4.0, transientAttack: 0.35 },
  },
  {
    prefix: 'Parallel Room Smash',
    category: 'Drums',
    creator: 'Abbey Alley DSP',
    summary: 'Heavy 10:1 FET squeeze with extended sustain tail and transformer harmonic weight.',
    cfg: { wdfModel: 'transformer', oversample: 4, satDrive: 0.36, compThresholdDb: -26, compRatio: 10.0, transientSustain: 0.45 },
  },
  {
    prefix: 'Sub Bass Console Weight',
    category: 'Bass',
    creator: 'LowEnd Foundry',
    summary: 'Nickel-iron transformer harmonics with 8x oversampling and mono-safe low-end focus.',
    cfg: { wdfModel: 'transformer', oversample: 8, satDrive: 0.32, stereoWidth: 0.7, compThresholdDb: -15, compRatio: 4.5 },
  },
  {
    prefix: '3D Binaural Horizon Ambience',
    category: 'Spatial 3D',
    creator: 'Spatial Sound Foundry',
    summary: 'HRTF 3D spatializer positioning with lush convolution decay and widened M/S stereo image.',
    cfg: { spatial3D: { azimuthDeg: -35, elevationDeg: 18, distanceM: 1.8 }, stereoWidth: 1.45, reverbMix: 0.35 },
  },
  {
    prefix: 'WDF Triode Tube Warmth',
    category: 'WDF Analog',
    creator: 'Vacuum Circuit Lab',
    summary: 'Class-A asymmetric triode modeling at 8x linear-phase oversampling for silky 2nd harmonics.',
    cfg: { wdfModel: 'wdf-tube', oversample: 8, satDrive: 0.38, airGainDb: 1.5 },
  },
  {
    prefix: 'Streaming -14 LUFS Master Chain',
    category: 'Mastering',
    creator: 'Cadence Mastering Lab',
    summary: '30Hz sub-cleanup, gentle 1.8:1 glue compression, subtle tape polish, and stereo width trim.',
    cfg: { hpfHz: 30, airGainDb: 1.2, compThresholdDb: -14, compRatio: 1.8, wdfModel: 'tape-hysteresis', oversample: 8, satDrive: 0.14, stereoWidth: 1.15 },
  },
  {
    prefix: 'PolySynth Shimmer & Width',
    category: 'Synth & Keys',
    creator: 'Klangwerk Collective',
    summary: 'Dotted-eighth BPM delay, 140% stereo imaging, and airy 4.2kHz presence boost.',
    cfg: { presenceGainDb: 2.0, stereoWidth: 1.4, delayMix: 0.28, reverbMix: 0.3 },
  },
  {
    prefix: 'Cinema Foley Room & Slap',
    category: 'Cinema Foley',
    creator: 'Burbank Foley Stage',
    summary: 'Fast transient snap (+40%) with short convolution early reflections and 3D panning.',
    cfg: { transientAttack: 0.4, reverbMix: 0.22, spatial3D: { azimuthDeg: 25, elevationDeg: 5, distanceM: 1.4 } },
  },
];

const FX_VARIANTS = [
  'Mk I',
  'Warm',
  'Crisp',
  'Tight',
  'Wide',
  'Vintage',
  'Modern',
  'Punchy',
  'Velvet',
  'Studio Pro',
];

const LOOP_BASES: Array<{
  title: string;
  category: StoreCategory;
  creator: string;
  prompt: string;
  key: string;
  desc: string;
}> = [
  {
    title: 'Midnight Berlin Synth Arp',
    category: 'Synth & Keys',
    creator: 'Klangwerk Collective',
    prompt: 'analog synth arp loop',
    key: 'A',
    desc: 'BPM-locked stereo analog arpeggio with zero-crossing tail fades.',
  },
  {
    title: 'Analog Breakbeat Pocket',
    category: 'Drums',
    creator: 'Sunset Bus Works',
    prompt: 'punchy breakbeat drum loop',
    key: 'C',
    desc: 'Tape-saturated acoustic kick, snare, and crisp hi-hat groove.',
  },
  {
    title: 'Moog Sub Bass Pulse',
    category: 'Bass',
    creator: 'LowEnd Foundry',
    prompt: 'deep sub bass synth pulse',
    key: 'F',
    desc: 'Phase-locked analog bassline built for club and cinema low-end.',
  },
  {
    title: 'Neon Alleyway Rain & Impact',
    category: 'Cinema Foley',
    creator: 'Burbank Foley Stage',
    prompt: 'cinematic impact foley riser',
    key: 'D',
    desc: 'Post-production transition hit synced to SMPTE frame grid.',
  },
  {
    title: 'Glass Rhodes Chord Swell',
    category: 'Synth & Keys',
    creator: 'Soho Post Audio',
    prompt: 'warm rhodes electric piano pad',
    key: 'G',
    desc: 'Stereo electric piano harmonics with gentle chorus modulation.',
  },
  {
    title: 'Industrial Metal Slam Cue',
    category: 'Cinema Foley',
    creator: 'Foley Foundry',
    prompt: 'metallic door slam impact sfx',
    key: 'E',
    desc: 'High-transient mechanical impact tailored for scene cuts.',
  },
  {
    title: 'Modular Glitch Percussion',
    category: 'Drums',
    creator: 'Eurorack Lab',
    prompt: 'modular percussion click groove',
    key: 'A',
    desc: 'Algorithmic FM hats and resonant woody percussive clicks.',
  },
  {
    title: '3D Orbital Choir Texture',
    category: 'Spatial 3D',
    creator: 'Spatial Sound Foundry',
    prompt: 'ethereal choir vocal pad',
    key: 'Bb',
    desc: 'Wide binaural atmospheric texture ideal for overhead spatial stems.',
  },
  {
    title: 'Tape Wobble Lo-Fi Keys',
    category: 'WDF Analog',
    creator: 'Vacuum Circuit Lab',
    prompt: 'lofi tape keys chord loop',
    key: 'Eb',
    desc: 'Hysteresis-saturated harmonic chords with vintage wow-and-flutter.',
  },
  {
    title: 'Vocal Chop Hook Phrase',
    category: 'Vocals',
    creator: 'Cadence Mastering Lab',
    prompt: 'formant vocal chop melody',
    key: 'A',
    desc: 'Formant-sculpted rhythmic vocal motif locked to project tempo.',
  },
];

const LOOP_EDITIONS = [
  'Vol. 1',
  'Vol. 2',
  'Dry',
  'Wet',
  'Tape',
  'Wide',
  'Sub',
  'Club',
  'Cinema',
  'Deluxe',
];

function build200StoreCatalog(): StoreItem[] {
  const items: StoreItem[] = [];

  // 100 FX Chain Presets (10 bases x 10 variants)
  for (let b = 0; b < FX_BASES.length; b++) {
    const base = FX_BASES[b];
    for (let v = 0; v < FX_VARIANTS.length; v++) {
      const idx = b * 10 + v + 1;
      const variant = FX_VARIANTS[v];
      const driveBoost = (v % 5) * 0.04;
      items.push({
        id: `fx-${String(idx).padStart(3, '0')}`,
        title: `${base.prefix} (${variant})`,
        creator: base.creator,
        kind: 'FX Chain',
        category: base.category,
        price: idx % 4 === 0 ? '$9.00 · Pro' : 'Included',
        bpmOrKey: base.cfg.oversample ? `${base.cfg.oversample}x OS` : 'Zero-Lat',
        description: `${base.summary} Tuned edition: ${variant}.`,
        fxConfig: {
          ...base.cfg,
          satDrive: base.cfg.satDrive !== undefined ? Math.min(0.95, Number((base.cfg.satDrive + driveBoost).toFixed(2))) : undefined,
        },
      });
    }
  }

  // 100 Loop & Foley Packs (10 bases x 10 editions)
  const keys = ['C', 'D', 'E', 'F', 'G', 'A', 'Bb', 'Eb', 'F#', 'Ab'];
  for (let b = 0; b < LOOP_BASES.length; b++) {
    const base = LOOP_BASES[b];
    for (let e = 0; e < LOOP_EDITIONS.length; e++) {
      const idx = b * 10 + e + 1;
      const edition = LOOP_EDITIONS[e];
      const musicalKey = keys[(b + e) % keys.length];
      items.push({
        id: `loop-${String(idx).padStart(3, '0')}`,
        title: `${base.title} — ${edition}`,
        creator: base.creator,
        kind: 'Loop Pack',
        category: base.category,
        price: idx % 5 === 0 ? '$12.00 · Pro' : 'Included',
        bpmOrKey: `BPM Sync · ${musicalKey}`,
        description: `${base.desc} (${edition} mixdown in ${musicalKey}).`,
        prompt: `${base.prompt} ${edition.toLowerCase()}`,
        musicalKey,
      });
    }
  }

  return items;
}

export const STORE_CATALOG: StoreItem[] = build200StoreCatalog();

export function applyStoreFxConfig(fx: TrackFxState, cfg: NonNullable<StoreItem['fxConfig']>): TrackFxState {
  return {
    ...fx,
    eqEnabled: true,
    eqBands: fx.eqBands.map((b) => {
      if (b.id === 'b1' && cfg.hpfHz) return { ...b, freq: cfg.hpfHz, enabled: true };
      if (b.id === 'b5' && cfg.presenceGainDb !== undefined) return { ...b, gainDb: cfg.presenceGainDb, enabled: true };
      if (b.id === 'b7' && cfg.airGainDb !== undefined) return { ...b, gainDb: cfg.airGainDb, enabled: true };
      return b;
    }),
    compressor: {
      ...fx.compressor,
      enabled: cfg.compThresholdDb !== undefined ? true : fx.compressor.enabled,
      thresholdDb: cfg.compThresholdDb ?? fx.compressor.thresholdDb,
      ratio: cfg.compRatio ?? fx.compressor.ratio,
    },
    vocal: {
      ...fx.vocal,
      deEsserEnabled: cfg.deEsser ?? fx.vocal.deEsserEnabled,
    },
    spatial: {
      ...fx.spatial,
      reverbEnabled: cfg.reverbMix !== undefined ? true : fx.spatial.reverbEnabled,
      reverbMix: cfg.reverbMix ?? fx.spatial.reverbMix,
      delayEnabled: cfg.delayMix !== undefined ? true : fx.spatial.delayEnabled,
      delayMix: cfg.delayMix ?? fx.spatial.delayMix,
    },
    spatial3D: cfg.spatial3D
      ? {
          ...fx.spatial3D,
          enabled: true,
          azimuthDeg: cfg.spatial3D.azimuthDeg,
          elevationDeg: cfg.spatial3D.elevationDeg,
          distanceM: cfg.spatial3D.distanceM,
        }
      : fx.spatial3D,
    analog: {
      ...fx.analog,
      saturationEnabled: cfg.satDrive !== undefined ? true : fx.analog.saturationEnabled,
      circuitModel: cfg.wdfModel ?? fx.analog.circuitModel,
      oversampleFactor: cfg.oversample ?? fx.analog.oversampleFactor,
      saturationDrive: cfg.satDrive ?? fx.analog.saturationDrive,
      imagerEnabled: cfg.stereoWidth !== undefined ? true : fx.analog.imagerEnabled,
      stereoWidth: cfg.stereoWidth ?? fx.analog.stereoWidth,
    },
    transient: {
      ...fx.transient,
      enabled:
        cfg.transientAttack !== undefined || cfg.transientSustain !== undefined
          ? true
          : fx.transient.enabled,
      attack: cfg.transientAttack ?? fx.transient.attack,
      sustain: cfg.transientSustain ?? fx.transient.sustain,
    },
  };
}
