export type FadeCurve = 'linear' | 'exponential' | 's-curve';

export type EditTool = 'select' | 'split' | 'trim' | 'slip' | 'fade';

export type GridSnap = 'bar' | 'beat' | '1/4' | '1/8' | '1/16' | 'off';

export type WorkspaceView = 'arrange' | 'mixer' | 'fx' | 'midi' | 'plugins' | 'generative' | 'record' | 'ecosystem';

export type RecordInputMode = 'microphone' | 'internal-bus';
export type RecordChannelMode = 'stereo' | 'mono-left' | 'mono-right';

export interface RecordingConfig {
  inputMode: RecordInputMode;
  deviceId: string;
  channelMode: RecordChannelMode;
  inputGainDb: number;
  hpfHz: 0 | 80 | 120;
  monitorEnabled: boolean;
  countInBars: 0 | 1 | 2;
  punchEnabled: boolean;
  punchInSec: number;
  punchOutSec: number;
  latencyCompMs: number;
}

export interface RecordedTake {
  id: string;
  sourceId: string;
  clipId: string;
  trackId: string;
  trackName: string;
  name: string;
  startTimeSec: number;
  durationSec: number;
  peakDbfs: number;
  inputMode: RecordInputMode;
  createdAt: string;
}

export type SmpteFps = 23.976 | 24 | 25 | 30 | 60;

export interface VideoHitpoint {
  id: string;
  timeSec: number;
  frameNumber: number;
  confidence: number; // 0..1
  label: string;
  type: 'scene-cut' | 'impact' | 'cue';
}

export interface VideoTrackState {
  enabled: boolean;
  visible: boolean;
  filename: string;
  fps: SmpteFps;
  durationSec: number;
  offsetSec: number;
  videoUrl: string | null;
  hitpoints: VideoHitpoint[];
}

export interface Spatial3DState {
  enabled: boolean;
  mode: 'binaural-hrtf' | 'surround-5.1' | 'surround-7.1' | 'atmos-7.1.4';
  azimuthDeg: number; // -180 to +180
  elevationDeg: number; // -90 to +90
  distanceM: number; // 0.5 to 20.0
  roomSize: number; // 0 to 1
}

export type PluginFormat = 'VST3' | 'AU' | 'CLAP';

export interface SandboxedPluginState {
  id: string;
  name: string;
  vendor: string;
  format: PluginFormat;
  version: string;
  sandboxed: boolean;
  sandboxPid: number;
  latencySamples: number;
  bypassed: boolean;
  stateChunkBase64: string;
}

export interface PatchNode {
  id: string;
  type: 'input' | 'lfo' | 'envelope' | 'filter' | 'saturator' | 'spatial3d' | 'vst3' | 'output';
  label: string;
  x: number;
  y: number;
  bypassed: boolean;
  params: Record<string, number | string>;
  pluginRefId?: string;
}

export interface PatchConnection {
  id: string;
  fromNodeId: string;
  fromPort: string;
  toNodeId: string;
  toPort: string;
  kind: 'audio' | 'cv';
}

export interface ModularNodeGraph {
  version: string;
  trackId: string;
  nodes: PatchNode[];
  connections: PatchConnection[];
  plugins: SandboxedPluginState[];
}

export interface CopyrightScanItem {
  clipId: string;
  clipName: string;
  trackName: string;
  fingerprintHash: string;
  status: 'cleared' | 'royalty-free-ai' | 'review-required';
  matchConfidence: number;
  notes: string;
}

export interface EqFilterTypeMap {
  type: 'highpass' | 'lowshelf' | 'peaking' | 'highshelf' | 'lowpass';
}

export type EqFilterType = 'highpass' | 'lowshelf' | 'peaking' | 'highshelf' | 'lowpass';

export interface EqBand {
  id: string;
  label: string;
  freq: number;
  gainDb: number;
  q: number;
  type: EqFilterType;
  enabled: boolean;
}

export interface CompressorState {
  enabled: boolean;
  thresholdDb: number;
  ratio: number;
  attackMs: number;
  releaseMs: number;
  kneeDb: number;
  makeupDb: number;
  sidechainSourceId: string | null;
}

export interface MultibandCompressorState {
  enabled: boolean;
  lowCrossoverHz: number;
  highCrossoverHz: number;
  lowThresholdDb: number;
  midThresholdDb: number;
  highThresholdDb: number;
  lowGainDb: number;
  midGainDb: number;
  highGainDb: number;
}

export interface GateLimiterState {
  gateEnabled: boolean;
  gateThresholdDb: number;
  gateReleaseMs: number;
  limiterEnabled: boolean;
  limiterCeilingDb: number;
}

export interface VocalRestorationState {
  deEsserEnabled: boolean;
  deEsserFreqHz: number;
  deEsserThresholdDb: number;
  dePlosiveEnabled: boolean;
  dePlosiveCutoffHz: number;
  spectralDenoiseEnabled: boolean;
  spectralDenoiseAmount: number;
  autoTuneEnabled: boolean;
  autoTuneKey: string;
  autoTuneScale: 'Chromatic' | 'Major' | 'Minor' | 'Pentatonic';
  autoTuneSpeedMs: number;
}

export interface SpatialFxState {
  reverbEnabled: boolean;
  reverbMode: 'algorithmic' | 'convolution';
  reverbDecaySec: number;
  reverbPreDelayMs: number;
  reverbMix: number;
  delayEnabled: boolean;
  delaySyncDivision: '1/4' | '1/8' | '1/8D' | '1/16';
  delayFeedback: number;
  delayMix: number;
  modulationEnabled: boolean;
  modulationType: 'chorus' | 'flanger' | 'phaser';
  modulationRateHz: number;
  modulationDepth: number;
}

export interface AnalogStereoState {
  exciterEnabled: boolean;
  exciterDrive: number;
  exciterFreqHz: number;
  saturationEnabled: boolean;
  saturationMode: 'tape' | 'tube';
  circuitModel: 'wdf-tube' | 'tape-hysteresis' | 'transformer';
  oversampleFactor: 1 | 4 | 8;
  bias: number;
  saturationDrive: number;
  imagerEnabled: boolean;
  stereoWidth: number; // 0 = mono, 1 = normal, 2 = ultra-wide
  midSideBalanceDb: number; // -12 to +12
}

export interface TransientShaperState {
  enabled: boolean;
  attack: number; // -1 to +1
  sustain: number; // -1 to +1
}

export interface PhaseAlignState {
  delaySamples: number;
  referenceTrackId: string | null;
  lastScore: number | null;
}

export interface AdvancedFxState {
  dePlosiveEnabled: boolean;
  dePlosiveCutoffHz: number;
  deReverbEnabled: boolean;
  deReverbThresholdDb: number;
  deReverbReductionDb: number;
  vocoderEnabled: boolean;
  vocoderCarrier: 'sawtooth' | 'square';
  vocoderFrequencyHz: number;
  vocoderMix: number;
  vocoderBands: number;
  ringModEnabled: boolean;
  ringModFrequencyHz: number;
  ringModMix: number;
  autoPanEnabled: boolean;
  autoPanRateHz: number;
  autoPanDepth: number;
  tremoloEnabled: boolean;
  tremoloRateHz: number;
  tremoloDepth: number;
  bitcrusherEnabled: boolean;
  bitcrusherBits: number;
  bitcrusherSampleRate: number;
  envelopeFollowerEnabled: boolean;
  envelopeFollowerAttackMs: number;
  envelopeFollowerReleaseMs: number;
  envelopeFollowerDepth: number;
  subBassEnabled: boolean;
  subBassFrequencyHz: number;
  subBassMix: number;
  vocalDoublerEnabled: boolean;
  vocalDoublerDelayMs: number;
  vocalDoublerDetuneCents: number;
  vocalDoublerMix: number;
  vinylEnabled: boolean;
  vinylCrackle: number;
  vinylWow: number;
  vinylNoise: number;
  resonatorEnabled: boolean;
  resonatorFrequencyHz: number;
  resonatorQ: number;
  resonatorMix: number;
  envelopeShaperEnabled: boolean;
  envelopeShaperThresholdDb: number;
  envelopeShaperReleaseMs: number;
  harmonizerEnabled: boolean;
  harmonizerSemitones: number;
  harmonizerMix: number;
  dynamicEqEnabled: boolean;
  dynamicEqFrequencyHz: number;
  dynamicEqThresholdDb: number;
  dynamicEqRangeDb: number;
  tubeEnabled: boolean;
  tubeDrive: number;
  tubeMix: number;
  multiTapEnabled: boolean;
  multiTapFeedback: number;
  multiTapMix: number;
  multiTapDivision: '1/4' | '1/8' | '1/8D' | '1/16';
  combFilterEnabled: boolean;
  combFilterDelayMs: number;
  combFilterFeedback: number;
  combFilterMix: number;
  frequencyShifterEnabled: boolean;
  frequencyShiftHz: number;
  frequencyShiftMix: number;
  transientModulatorEnabled: boolean;
  transientModAttack: number;
  transientModSustain: number;
  transientModReleaseMs: number;
  transientModMix: number;
  talkboxEnabled: boolean;
  talkboxFormant: number;
  talkboxMix: number;
  ensembleEnabled: boolean;
  ensembleVoices: number;
  ensembleRateHz: number;
  ensembleDepthMs: number;
  ensembleMix: number;
  subBassSynthEnabled: boolean;
  subBassSynthTracking: number;
  subBassSynthMix: number;
  subBassSynthMinHz: number;
  transientGateEnabled: boolean;
  transientGateThresholdDb: number;
  transientGateHoldMs: number;
  transientGateReleaseMs: number;
  fdnEnabled: boolean;
  fdnSizeMs: number;
  fdnFeedback: number;
  fdnDampingHz: number;
  fdnMix: number;
  gateExpanderEnabled: boolean;
  gateExpanderThresholdDb: number;
  gateExpanderRatio: number;
  gateExpanderRangeDb: number;
  gateExpanderAttackMs: number;
  gateExpanderReleaseMs: number;
  deBiggerEnabled: boolean;
  deBiggerFrequencyHz: number;
  deBiggerQ: number;
  deBiggerCutDb: number;
  autoWahEnabled: boolean;
  autoWahSensitivity: number;
  autoWahMinHz: number;
  autoWahMaxHz: number;
  autoWahQ: number;
  autoWahMix: number;
  resonantFilterEnabled: boolean;
  resonantFilterType: 'lowpass' | 'highpass';
  resonantFilterCutoffHz: number;
  resonantFilterResonance: number;
  resonantFilterSweepHz: number;
  resonantFilterRateHz: number;
  resonantFilterMix: number;
  hardTuneEnabled: boolean;
  hardTuneKey: string;
  hardTuneScale: 'Major' | 'Minor' | 'Chromatic' | 'Pentatonic';
  hardTuneSpeedMs: number;
  hardTuneMix: number;
  midSideProcessorEnabled: boolean;
  midSideMidGainDb: number;
  midSideSideGainDb: number;
  midSideWidth: number;
  transientShaperProEnabled: boolean;
  transientShaperProAttack: number;
  transientShaperProSustain: number;
  transientShaperProReleaseMs: number;
  transientShaperProMix: number;
  tapeFlutterEnabled: boolean;
  tapeFlutterAmount: number;
  tapeFlutterRateHz: number;
  tapeHysteresisDrive: number;
  tapeFlutterMix: number;
  subHarmonicAlignEnabled: boolean;
  subHarmonicAlignFrequencyHz: number;
  subHarmonicAlignMaxDelayMs: number;
  subHarmonicAlignMix: number;
  spectralDeClickEnabled: boolean;
  spectralDeClickSensitivity: number;
  spectralDeClickWindowMs: number;
  spectralDeClickMix: number;
  transientMatrixEnabled: boolean;
  transientMatrixLowAttack: number;
  transientMatrixLowSustain: number;
  transientMatrixMidAttack: number;
  transientMatrixMidSustain: number;
  transientMatrixHighAttack: number;
  transientMatrixHighSustain: number;
  transientMatrixLowCrossoverHz: number;
  transientMatrixHighCrossoverHz: number;
  vocalFormantEnabled: boolean;
  vocalFormantShift: number;
  vocalFormantMix: number;
  ensembleChorusEnabled: boolean;
  ensembleChorusVoices: number;
  ensembleChorusRateHz: number;
  ensembleChorusDepthMs: number;
  ensembleChorusMix: number;
  binauralPannerEnabled: boolean;
  binauralAzimuthDeg: number;
  binauralElevationDeg: number;
  binauralDistanceM: number;
  binauralWidth: number;
  binauralMix: number;
  transientClipperEnabled: boolean;
  transientClipperThresholdDb: number;
  transientClipperCeilingDb: number;
  transientClipperMix: number;
  resonanceSuppressorEnabled: boolean;
  resonanceSuppressorSensitivity: number;
  resonanceSuppressorRangeDb: number;
  resonanceSuppressorReleaseMs: number;
  spectralGateEnabled: boolean;
  spectralGateThresholdDb: number;
  spectralGateReductionDb: number;
  spectralGateAttackMs: number;
  spectralGateReleaseMs: number;
  phaseRotatorEnabled: boolean;
  phaseRotatorFrequencyHz: number;
  phaseRotatorStages: number;
  phaseRotatorMix: number;
  softClipSaturationEnabled: boolean;
  softClipThresholdDb: number;
  softClipDrive: number;
  softClipMix: number;
  melodyCorrectionEnabled: boolean;
  melodyCorrectionKey: string;
  melodyCorrectionScale: 'Major' | 'Minor' | 'Chromatic' | 'Pentatonic';
  melodyCorrectionSpeedMs: number;
  melodyCorrectionMix: number;
  melodyPitchOffsetsCents: number[];
  multiModeFilterSweepEnabled: boolean;
  multiModeFilterType: 'lowpass' | 'highpass' | 'bandpass';
  multiModeFilterStartHz: number;
  multiModeFilterEndHz: number;
  multiModeFilterRateHz: number;
  multiModeFilterResonance: number;
  multiModeFilterMix: number;
  harmonicEnhancerEnabled: boolean;
  harmonicEnhancerDrive: number;
  harmonicEnhancerAirDb: number;
  harmonicEnhancerCrossoverHz: number;
  harmonicEnhancerMix: number;
  crossfeedEnabled: boolean;
  crossfeedAmount: number;
  crossfeedCutoffHz: number;
  crossfeedDelayMs: number;
  dynamicTransientShaperEnabled: boolean;
  dynamicTransientShaperSensitivity: number;
  dynamicTransientShaperAttack: number;
  dynamicTransientShaperSustain: number;
  dynamicTransientShaperMix: number;
  }

export interface TrackFxState {
  eqEnabled: boolean;
  eqBands: EqBand[];
  compressor: CompressorState;
  multiband: MultibandCompressorState;
  gateLimiter: GateLimiterState;
  vocal: VocalRestorationState;
  spatial: SpatialFxState;
  spatial3D: Spatial3DState;
  analog: AnalogStereoState;
  transient: TransientShaperState;
  phaseAlign: PhaseAlignState;
  advanced: AdvancedFxState;
}

export interface AudioClip {
  id: string;
  sourceId: string;
  name: string;
  startTimeSec: number;
  durationSec: number;
  sourceOffsetSec: number;
  fadeInSec: number;
  fadeOutSec: number;
  fadeInCurve: FadeCurve;
  fadeOutCurve: FadeCurve;
  gainDb: number;
  timeStretchRate: number; // 0.5 to 2.0
  pitchShiftSemitones: number; // -12 to +12
  reversed?: boolean;
  color: string;
  origin?: 'recording' | 'import' | 'stem-dsp' | 'generative-ai' | 'session';
}

export type AutomationParam = 'volume' | 'pan' | 'reverbMix' | 'eqPresence';

export interface AutomationKeyframe {
  id: string;
  timeSec: number;
  value: number; // normalized 0..1
}

export interface VcaGroup {
  id: string;
  name: string;
  gainDb: number;
  mute: boolean;
}

export type MidiWaveform = 'sine' | 'triangle' | 'sawtooth' | 'square';
export interface MidiNote { id:string; pitch:number; startBeat:number; durationBeats:number; velocity:number; }
export interface MidiClip { id:string; name:string; startBeat:number; lengthBeats:number; notes:MidiNote[]; }
export interface MidiSampleZone { id:string; name:string; sourceId:string; rootNote:number; lowNote:number; highNote:number; /** 0..1 velocity range; omitted in legacy projects means full range. */ lowVelocity?:number; highVelocity?:number; roundRobinGroup?:string; roundRobinOrder?:number; loop:boolean; }
export interface MidiInstrumentState {
  waveform:MidiWaveform; attackMs:number; decayMs:number; sustain:number; releaseMs:number;
  cutoffHz:number; resonance:number; detuneCents:number; secondOscillatorMix:number; outputLevel:number;
  /** Optional user-imported sample source used instead of oscillator synthesis. */
  sampleSourceId?:string;
  sampleRootNote?:number;
  sampleLoop?:boolean;
  /** Multi-zone sampled instrument mapping, one audio source per key range. */
  sampleZones?:MidiSampleZone[];
}
export interface Track {
  id: string;
  /** Original Kinetix audio track ID for reversible stem handoff. */
  kinetixSourceTrackId?: string;
  name: string;
  role: 'drums' | 'bass' | 'keys' | 'vocal' | 'stem' | 'audio';
  color: string;
  volumeDb: number;
  pan: number; // -1 to 1
  surroundPanY?: number; // -1 Rear to +1 Front
  busRoute?: 'master' | 'bus-a' | 'bus-b' | 'surround-5.1';
  vcaGroupId?: string | null;
  inputGainDb: number;
  mute: boolean;
  solo: boolean;
  phaseInvert: boolean;
  recordArm: boolean;
  sendReverb: number; // 0 to 1
  sendDelay: number; // 0 to 1
  sendPreFader: boolean;
  clips: AudioClip[];
  /** Native project MIDI clips; preserved as editable note events. */
  midiClips?: MidiClip[];
  instrument?: MidiInstrumentState;
  fx: TrackFxState;
  /** Advanced FX parameter automation, stored as normalized 0..1 keyframes keyed by AdvancedFxState field. */
  fxAutomation?: Partial<Record<keyof AdvancedFxState, AutomationKeyframe[]>>;
  showAutomation: boolean;
  activeAutomationParam: AutomationParam;
  automation: Record<AutomationParam, AutomationKeyframe[]>;
}

export type DitherAlgorithm = 'tpdf' | 'rpdf' | 'none';

export interface MasterBusState {
  volumeDb: number;
  limiterEnabled: boolean;
  limiterCeilingDb: number;
  monoCheck?: boolean;
  dimEnabled?: boolean;
  loudnessTargetLufs?: -14 | -16 | -23 | -8;
  dither: DitherAlgorithm;
  ditherNoiseShaping?: boolean;
  exportTailSec?: 0 | 1 | 2;
  exportNormalizeToTarget?: boolean;
  exportTruePeakCeilingDb?: -1.0 | -0.5 | 0;
  sampleRate: 44100 | 48000 | 96000;
  bitDepth: 16 | 24 | 32;
}

export interface DawProject {
  version: string;
  name: string;
  bpm: number;
  timeSignatureNum: number;
  timeSignatureDen: number;
  metronomeEnabled?: boolean;
  metronomeVolume?: number;
  loopEnabled: boolean;
  loopStartSec: number;
  loopEndSec: number;
  videoTrack: VideoTrackState;
  nodeGraph: ModularNodeGraph;
  vcaGroups: VcaGroup[];
  tracks: Track[];
  master: MasterBusState;
}

export interface MeterSnapshot {
  masterPeakL: number;
  masterPeakR: number;
  masterTruePeakDb: number;
  lufsMomentary: number;
  lufsShortTerm: number;
  lufsIntegrated: number;
  phaseCorrelation: number;
  trackPeaks: Record<string, number>;
  trackGainReductionDb: Record<string, number>;
}
