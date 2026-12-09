import type {DawProject,MeterSnapshot,RecordingConfig,Track,MidiInstrumentState} from '../types/daw';
import {applyHighQualityMasterPass,encodeWavBuffer} from '../dsp/dynamicsAndMeters';
import {BS1770LoudnessMeter,measureTruePeakDb} from '../dsp/bs1770';
import {DEFAULT_MIDI_INSTRUMENT,midiNoteToFrequency,selectMidiSampleZone,MidiSampleRoundRobin} from '../dsp/midiEngine';
import { calculatePhaseCorrelation } from '../dsp/midSide';
import {
  applyInputChannelAndPreamp,
  applyLatencyCompensationTrim,
  computeInputMeterTelemetry,
  type InputMeterTelemetry,
} from '../dsp/recordingUtils';
import { computeFadeGain, dbToLinear } from './timelineMath';
import { generateStudioSeedStems } from './demoAudioGenerator';
import { sphericalToCartesian } from '../dsp/spatialHrtf';

import {
  evaluateAnalogCircuitSample,
  type AnalogCircuitModel,
} from '../dsp/analogWdfAndVocoder';

interface ActivePlaybackNode {
  source: AudioBufferSourceNode;
  clipGain: GainNode;
  trackId: string;
}
interface ActiveMidiVoice {sources:AudioScheduledSourceNode[];nodes:AudioNode[];}
function clampSynthValue(value:number):number{return Math.max(0,Math.min(1,Number.isFinite(value)?value:0));}
function scheduleMidiVoice(ctx:BaseAudioContext,destination:AudioNode,pitch:number,when:number,totalDuration:number,velocity:number,instrument:MidiInstrumentState,elapsed=0):ActiveMidiVoice{
 const duration=Math.max(.015,totalDuration),passed=Math.max(0,Math.min(duration,elapsed)),remaining=Math.max(.015,duration-passed);
 const attack=Math.max(.001,instrument.attackMs/1000),decay=Math.max(.005,instrument.decayMs/1000),release=Math.max(.01,instrument.releaseMs/1000);
 const peak=Math.max(.0001,Math.min(.45,instrument.outputLevel*clampSynthValue(velocity)*.32)),sustain=Math.max(.0001,peak*clampSynthValue(instrument.sustain));
 const noteEnd=when+remaining,releaseEnd=noteEnd+release;
 const filter=ctx.createBiquadFilter();filter.type='lowpass';
 filter.frequency.setValueAtTime(Math.max(80,Math.min(ctx.sampleRate*.48,instrument.cutoffHz)),when);
 filter.Q.setValueAtTime(Math.max(.1,Math.min(18,instrument.resonance)),when);
 const envelope=ctx.createGain();
 const level=passed<attack?peak*passed/attack:passed<attack+decay?peak+(sustain-peak)*(passed-attack)/decay:sustain;
 envelope.gain.setValueAtTime(Math.max(.0001,level),when);
 if(passed<attack&&attack<duration)envelope.gain.linearRampToValueAtTime(peak,when+attack-passed);
 if(passed<attack+decay&&attack+decay<duration)envelope.gain.linearRampToValueAtTime(sustain,when+attack+decay-passed);
 const endLevel=duration<attack?peak*duration/attack:duration<attack+decay?peak+(sustain-peak)*(duration-attack)/decay:sustain;
 envelope.gain.setValueAtTime(Math.max(.0001,endLevel),noteEnd);
 envelope.gain.linearRampToValueAtTime(.0001,releaseEnd);
 filter.connect(envelope);envelope.connect(destination);
 const frequency=midiNoteToFrequency(pitch),primary=ctx.createOscillator();
 primary.type=instrument.waveform;primary.frequency.setValueAtTime(frequency,when);
 primary.detune.setValueAtTime(-instrument.detuneCents/2,when);primary.connect(filter);
 const oscillators=[primary],nodes:AudioNode[]=[primary,filter,envelope];
 if(instrument.secondOscillatorMix>.0001){
  const second=ctx.createOscillator(),secondGain=ctx.createGain();
  second.type=instrument.waveform;second.frequency.setValueAtTime(frequency,when);
  second.detune.setValueAtTime(instrument.detuneCents/2,when);
  secondGain.gain.setValueAtTime(clampSynthValue(instrument.secondOscillatorMix),when);
  second.connect(secondGain);secondGain.connect(filter);oscillators.push(second);nodes.push(second,secondGain);
 }
 for(const oscillator of oscillators){oscillator.start(when);oscillator.stop(releaseEnd+.025);}
 return {sources:oscillators,nodes};
}


function resolveMidiSample(instrument:MidiInstrumentState,pitch:number,sources:Record<string,AudioBuffer>,velocity=1,roundRobin?:MidiSampleRoundRobin,scope=''): {buffer:AudioBuffer|undefined;instrument:MidiInstrumentState}{
 const zone=roundRobin?roundRobin.select(instrument.sampleZones??[],pitch,velocity,scope):selectMidiSampleZone(instrument.sampleZones??[],pitch,velocity);
 const sourceId=zone?.sourceId??instrument.sampleSourceId;
 return {buffer:sourceId?sources[sourceId]:undefined,instrument:zone?{...instrument,sampleRootNote:zone.rootNote,sampleLoop:zone.loop}:instrument};
}

function scheduleMidiSampleVoice(
 ctx:BaseAudioContext,destination:AudioNode,buffer:AudioBuffer,pitch:number,when:number,
 durationSec:number,velocity:number,instrument:MidiInstrumentState
):ActiveMidiVoice{
 const root=Math.max(0,Math.min(127,Math.round(instrument.sampleRootNote??60)));
 const rate=midiNoteToFrequency(pitch)/midiNoteToFrequency(root);
 const loop=Boolean(instrument.sampleLoop);
 const audibleDuration=loop?Math.max(.03,durationSec):Math.max(.03,buffer.duration/Math.max(.125,Math.min(8,rate)));
 const release=Math.max(.01,instrument.releaseMs/1000);
 const noteEnd=when+audibleDuration,releaseEnd=noteEnd+release;
 const source=ctx.createBufferSource();source.buffer=buffer;
 source.playbackRate.setValueAtTime(rate,when);source.loop=loop;
 const filter=ctx.createBiquadFilter();filter.type='lowpass';
 filter.frequency.setValueAtTime(Math.max(80,Math.min(ctx.sampleRate*.48,instrument.cutoffHz)),when);
 filter.Q.setValueAtTime(Math.max(.1,Math.min(18,instrument.resonance)),when);
 const envelope=ctx.createGain();
 const peak=Math.max(.0001,Math.min(.85,instrument.outputLevel*clampSynthValue(velocity)));
 const attack=Math.max(.001,instrument.attackMs/1000);
 envelope.gain.setValueAtTime(.0001,when);
 envelope.gain.linearRampToValueAtTime(peak,when+Math.min(attack,audibleDuration*.7));
 envelope.gain.setValueAtTime(peak,noteEnd);
 envelope.gain.linearRampToValueAtTime(.0001,releaseEnd);
 source.connect(filter);filter.connect(envelope);envelope.connect(destination);
 source.start(when);source.stop(releaseEnd+.025);
 return {sources:[source],nodes:[source,filter,envelope]};
}

interface TrackAudioNodes {
  inputGain: GainNode;
  phaseNode: GainNode;
  phaseDelay: DelayNode;
  eqFilters: BiquadFilterNode[];
  compressor: DynamicsCompressorNode;
  compressorMakeup: GainNode;
  deEsserDry: GainNode;
  deEsserLowPass: BiquadFilterNode;
  deEsserHighPass: BiquadFilterNode;
  deEsserCompressor: DynamicsCompressorNode;
  deEsserWet: GainNode;
  deEsserSum: GainNode;
  multibandDry: GainNode;
  multibandSum: GainNode;
  multibandLowPass: BiquadFilterNode;
  multibandMidHighPass: BiquadFilterNode;
  multibandMidLowPass: BiquadFilterNode;
  multibandHighPass: BiquadFilterNode;
  multibandLowCompressor: DynamicsCompressorNode;
  multibandMidCompressor: DynamicsCompressorNode;
  multibandHighCompressor: DynamicsCompressorNode;
  multibandLowGain: GainNode;
  multibandMidGain: GainNode;
  multibandHighGain: GainNode;
  saturator: WaveShaperNode;
  trackLimiter: DynamicsCompressorNode;
  exciterDry: GainNode;
  exciterHighPass: BiquadFilterNode;
  exciterShaper: WaveShaperNode;
  exciterWet: GainNode;
  exciterSum: GainNode;
  modulationDry: GainNode;
  modulationDelay: DelayNode;
  modulationDelayWet: GainNode;
  modulationPhaserWet: GainNode;
  modulationDepth: GainNode;
  modulationOscillator: OscillatorNode;
  phaserFilters: BiquadFilterNode[];
  modulationSum: GainNode;
  stereoSplitter: ChannelSplitterNode;
  stereoMerger: ChannelMergerNode;
  stereoGainLL: GainNode;
  stereoGainLR: GainNode;
  stereoGainRL: GainNode;
  stereoGainRR: GainNode;
  reverbPreDelay: DelayNode;
  reverbConvolver: ConvolverNode;
  reverbReturn: GainNode;
  reverbDecaySec: number;
  delayEffect: DelayNode;
  delayFeedbackGain: GainNode;
  delayReturn: GainNode;
  fader: GainNode;
  panner: StereoPannerNode;
  spatialPanner: PannerNode;
  reverbSend: GainNode;
  delaySend: GainNode;
  analyser: AnalyserNode;
  advancedFxNode: AudioWorkletNode | null;
}

function makeWdfSaturationCurve(
  drive: number,
  bias: number,
  model: AnalogCircuitModel
): Float32Array<ArrayBuffer> {
  const samples = 2048;
  const buffer = new ArrayBuffer(samples * 4);
  const curve = new Float32Array(buffer);
  const state = { prevOut: 0, flux: 0 };
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = evaluateAnalogCircuitSample(x, drive, bias, model, state);
  }
  return curve;
}

function createImpulseResponse(ctx: BaseAudioContext, decaySec: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const length = Math.max(sr * 0.4, Math.floor(sr * Math.min(4.5, decaySec)));
  const impulse = ctx.createBuffer(2, length, sr);
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      const env = Math.pow(1 - i / length, 2.4);
      data[i] = (Math.random() * 2 - 1) * env * 0.45;
    }
  }
  return impulse;
}

export class StudioAudioEngine {
  private ctx: AudioContext | null = null;
  private sources: Record<string, AudioBuffer> = {};
  private activeNodes: ActivePlaybackNode[] = [];
  private activeMidiVoices:ActiveMidiVoice[]=[];
  private midiSampleRoundRobin=new MidiSampleRoundRobin();
  private loudnessMeter=new BS1770LoudnessMeter(48000);
  private lastMeterCaptureSec=0;
  private trackNodes: Map<string, TrackAudioNodes> = new Map();
  private advancedFxModulePromise: Promise<boolean> | null = null;
  private advancedFxRealtimeReady = false;

  private masterGain: GainNode | null = null;
  private masterLimiter: DynamicsCompressorNode | null = null;
  private monitorSplitter: ChannelSplitterNode | null = null;
  private monitorMerger: ChannelMergerNode | null = null;
  private monoLL: GainNode | null = null;
  private monoRL: GainNode | null = null;
  private monoLR: GainNode | null = null;
  private monoRR: GainNode | null = null;
  private dimGain: GainNode | null = null;
  private masterSplitter: ChannelSplitterNode | null = null;
  private analyserL: AnalyserNode | null = null;
  private analyserR: AnalyserNode | null = null;
  private fftAnalyser: AnalyserNode | null = null;
  private reverbBus: ConvolverNode | null = null;
  private reverbReturn: GainNode | null = null;
  private delayBus: DelayNode | null = null;
  private delayFeedback: GainNode | null = null;
  private delayReturn: GainNode | null = null;

  private isPlaying = false;
  private playheadBaseSec = 0;
  private ctxStartSec = 0;

  // Metronome scheduler state
  private metronomeTimer: number | null = null;
  private nextBeatSec = 0;
  private beatCounter = 0;
  private metronomeEnabled = false;
  private metronomeBpm = 120;
  private metronomeTimeSig = 4;
  private metronomeVolume = 0.45;

  // Reference tuner oscillator
  private refToneOsc: OscillatorNode | null = null;
  private refToneGain: GainNode | null = null;
  private lastProject: DawProject | null = null;

  // Recording & Live Input Monitoring state
  private mediaStream: MediaStream | null = null;
  private recorderProcessor: ScriptProcessorNode | null = null;
  private recorderSilentGain: GainNode | null = null;
  private recorderSource: AudioNode | null = null;
  private inputHpfNode: BiquadFilterNode | null = null;
  private inputPreampNode: GainNode | null = null;
  private inputAnalyser: AnalyserNode | null = null;
  private inputMonitorGain: GainNode | null = null;
  private isInputMonitorActive = false;
  private activeInputMode: 'microphone' | 'internal-bus' = 'microphone';
  private recordedChunksL: Float32Array[] = [];
  private recordedChunksR: Float32Array[] = [];
  private recordingStartTimeSec = 0;
  private auditionSource: AudioBufferSourceNode | null = null;

  public ensureInitialized(project: DawProject): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx({ sampleRate: 48000 });
      this.buildMasterGraph(this.ctx, project);
      const seed = generateStudioSeedStems(this.ctx, project.bpm);
      this.sources = { ...seed, ...this.sources };
    }
    return this.ctx;
  }

  public initializeDemoBuffersOffline(): Record<string, AudioBuffer> {
    if (Object.keys(this.sources).length > 0) return this.sources;
    const OfflineCtx = window.OfflineAudioContext || (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext }).webkitOfflineAudioContext;
    if (!OfflineCtx) return {};
    const offline = new OfflineCtx(2, 48000 * 2, 48000);
    this.sources = generateStudioSeedStems(offline, 120);
    return this.sources;
  }

  public getSourceBuffer(sourceId: string): AudioBuffer | undefined {
    return this.sources[sourceId];
  }

  public registerSourceBuffer(sourceId: string, buffer: AudioBuffer): void {
    this.sources[sourceId] = buffer;
  }

  public getAllSources(): Record<string, AudioBuffer> {
    return this.sources;
  }

  public replaceSourceBuffers(sources: Record<string, AudioBuffer>): void {
    this.sources = { ...sources };
  }

  public async decodeAudioData(data: ArrayBuffer, project: DawProject): Promise<AudioBuffer> {
    const ctx = this.ensureInitialized(project);
    return await ctx.decodeAudioData(data.slice(0));
  }

  private buildMasterGraph(ctx: AudioContext, project: DawProject): void {
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = dbToLinear(project.master.volumeDb);

    this.masterLimiter = ctx.createDynamicsCompressor();
    this.masterLimiter.threshold.value = project.master.limiterCeilingDb;
    this.masterLimiter.knee.value = 0;
    this.masterLimiter.ratio.value = 20;
    this.masterLimiter.attack.value = 0.001;
    this.masterLimiter.release.value = 0.08;

    // Stereo / Mono-Sum Monitor Matrix
    this.monitorSplitter = ctx.createChannelSplitter(2);
    this.monitorMerger = ctx.createChannelMerger(2);
    this.monoLL = ctx.createGain();
    this.monoRL = ctx.createGain();
    this.monoLR = ctx.createGain();
    this.monoRR = ctx.createGain();
    this.monoLL.gain.value = 1;
    this.monoRL.gain.value = 0;
    this.monoLR.gain.value = 0;
    this.monoRR.gain.value = 1;

    this.monitorSplitter.connect(this.monoLL, 0);
    this.monitorSplitter.connect(this.monoRL, 1);
    this.monitorSplitter.connect(this.monoLR, 0);
    this.monitorSplitter.connect(this.monoRR, 1);
    this.monoLL.connect(this.monitorMerger, 0, 0);
    this.monoRL.connect(this.monitorMerger, 0, 0);
    this.monoLR.connect(this.monitorMerger, 0, 1);
    this.monoRR.connect(this.monitorMerger, 0, 1);

    this.dimGain = ctx.createGain();
    this.dimGain.gain.value = project.master.dimEnabled ? 0.251 : 1;

    this.fftAnalyser = ctx.createAnalyser();
    this.fftAnalyser.fftSize = 2048;
    this.fftAnalyser.smoothingTimeConstant = 0.78;

    this.masterSplitter = ctx.createChannelSplitter(2);
    this.analyserL = ctx.createAnalyser();
    this.analyserR = ctx.createAnalyser();
    this.analyserL.fftSize = 1024;
    this.analyserR.fftSize = 1024;

    this.reverbBus = ctx.createConvolver();
    this.reverbBus.buffer = createImpulseResponse(ctx, 1.8);
    this.reverbReturn = ctx.createGain();
    this.reverbReturn.gain.value = 0.75;
    this.reverbBus.connect(this.reverbReturn);
    this.reverbReturn.connect(this.masterGain);

    this.delayBus = ctx.createDelay(2.0);
    this.delayBus.delayTime.value = (60 / project.bpm) * 0.75; // dotted eighth
    this.delayFeedback = ctx.createGain();
    this.delayFeedback.gain.value = 0.32;
    this.delayReturn = ctx.createGain();
    this.delayReturn.gain.value = 0.65;
    this.delayBus.connect(this.delayFeedback);
    this.delayFeedback.connect(this.delayBus);
    this.delayBus.connect(this.delayReturn);
    this.delayReturn.connect(this.masterGain);

    this.masterGain.connect(this.masterLimiter);
    this.masterLimiter.connect(this.monitorSplitter);
    this.monitorMerger.connect(this.fftAnalyser);
    this.fftAnalyser.connect(this.masterSplitter);
    this.masterSplitter.connect(this.analyserL, 0);
    this.masterSplitter.connect(this.analyserR, 1);
    this.fftAnalyser.connect(this.dimGain);
    this.dimGain.connect(ctx.destination);
  }

  private getOrCreateTrackNodes(track: Track): TrackAudioNodes {
    const ctx = this.ctx!;
    const existing = this.trackNodes.get(track.id);
    if (existing) return existing;

    const inputGain = ctx.createGain();
    const phaseNode = ctx.createGain();
    const phaseDelay = ctx.createDelay(0.1);
    const eqFilters = track.fx.eqBands.map(() => ctx.createBiquadFilter());
    const compressor = ctx.createDynamicsCompressor();
    const compressorMakeup = ctx.createGain();

    const deEsserDry = ctx.createGain();
    const deEsserLowPass = ctx.createBiquadFilter();
    deEsserLowPass.type = 'lowpass';
    deEsserLowPass.Q.value = Math.SQRT1_2;
    const deEsserHighPass = ctx.createBiquadFilter();
    deEsserHighPass.type = 'highpass';
    deEsserHighPass.Q.value = Math.SQRT1_2;
    const deEsserCompressor = ctx.createDynamicsCompressor();
    deEsserCompressor.ratio.value = 5;
    deEsserCompressor.attack.value = 0.002;
    deEsserCompressor.release.value = 0.065;
    const deEsserWet = ctx.createGain();
    const deEsserSum = ctx.createGain();

    const multibandDry = ctx.createGain();
    const multibandSum = ctx.createGain();
    const multibandLowPass = ctx.createBiquadFilter();
    multibandLowPass.type = 'lowpass';
    multibandLowPass.Q.value = Math.SQRT1_2;
    const multibandMidHighPass = ctx.createBiquadFilter();
    multibandMidHighPass.type = 'highpass';
    multibandMidHighPass.Q.value = Math.SQRT1_2;
    const multibandMidLowPass = ctx.createBiquadFilter();
    multibandMidLowPass.type = 'lowpass';
    multibandMidLowPass.Q.value = Math.SQRT1_2;
    const multibandHighPass = ctx.createBiquadFilter();
    multibandHighPass.type = 'highpass';
    multibandHighPass.Q.value = Math.SQRT1_2;
    const multibandLowCompressor = ctx.createDynamicsCompressor();
    const multibandMidCompressor = ctx.createDynamicsCompressor();
    const multibandHighCompressor = ctx.createDynamicsCompressor();
    const multibandLowGain = ctx.createGain();
    const multibandMidGain = ctx.createGain();
    const multibandHighGain = ctx.createGain();

    const saturator = ctx.createWaveShaper();
    const trackLimiter = ctx.createDynamicsCompressor();
    trackLimiter.knee.value = 0;
    trackLimiter.ratio.value = 20;
    trackLimiter.attack.value = 0.001;
    trackLimiter.release.value = 0.06;

    const exciterDry = ctx.createGain();
    const exciterHighPass = ctx.createBiquadFilter();
    exciterHighPass.type = 'highpass';
    exciterHighPass.Q.value = 0.707;
    const exciterShaper = ctx.createWaveShaper();
    exciterShaper.oversample = '4x';
    const exciterWet = ctx.createGain();
    const exciterSum = ctx.createGain();

    const modulationDry = ctx.createGain();
    const modulationDelay = ctx.createDelay(0.1);
    const modulationDelayWet = ctx.createGain();
    const modulationPhaserWet = ctx.createGain();
    const modulationDepth = ctx.createGain();
    const modulationOscillator = ctx.createOscillator();
    modulationOscillator.frequency.value = 0.8;
    modulationOscillator.connect(modulationDepth);
    modulationDepth.connect(modulationDelay.delayTime);
    const phaserFilters = Array.from({ length: 4 }, (_, index) => {
      const filter = ctx.createBiquadFilter();
      filter.type = 'allpass';
      filter.frequency.value = [350, 700, 1400, 2800][index];
      filter.Q.value = 0.7;
      modulationDepth.connect(filter.frequency);
      return filter;
    });
    modulationOscillator.start();
    const modulationSum = ctx.createGain();

    const stereoSplitter = ctx.createChannelSplitter(2);
    const stereoMerger = ctx.createChannelMerger(2);
    const stereoGainLL = ctx.createGain();
    const stereoGainLR = ctx.createGain();
    const stereoGainRL = ctx.createGain();
    const stereoGainRR = ctx.createGain();

    const reverbPreDelay = ctx.createDelay(0.25);
    const reverbConvolver = ctx.createConvolver();
    reverbConvolver.buffer = createImpulseResponse(ctx, track.fx.spatial.reverbDecaySec);
    const reverbReturn = ctx.createGain();
    const delayEffect = ctx.createDelay(2.0);
    const delayFeedbackGain = ctx.createGain();
    const delayReturn = ctx.createGain();
    const fader = ctx.createGain();
    const panner = ctx.createStereoPanner();
    const spatialPanner = ctx.createPanner();
    spatialPanner.panningModel = 'HRTF';
    spatialPanner.distanceModel = 'inverse';
    spatialPanner.refDistance = 1;
    spatialPanner.maxDistance = 25;
    spatialPanner.rolloffFactor = 1;

    const reverbSend = ctx.createGain();
    const delaySend = ctx.createGain();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;

    inputGain.connect(phaseNode);
    phaseNode.connect(phaseDelay);
    let prev: AudioNode = phaseDelay;
    for (const f of eqFilters) {
      prev.connect(f);
      prev = f;
    }

    // Split-band de-esser: low band stays intact while only the sibilance band is compressed.
    prev.connect(deEsserDry);
    prev.connect(deEsserLowPass);
    prev.connect(deEsserHighPass);
    deEsserLowPass.connect(deEsserWet);
    deEsserHighPass.connect(deEsserCompressor);
    deEsserCompressor.connect(deEsserWet);
    deEsserWet.connect(deEsserSum);
    deEsserDry.connect(deEsserSum);
    deEsserSum.connect(compressor);
    compressor.connect(compressorMakeup);

    // Three independent crossover bands; the dry path remains active while bypassed.
    compressorMakeup.connect(multibandDry);
    compressorMakeup.connect(multibandLowPass);
    compressorMakeup.connect(multibandMidHighPass);
    compressorMakeup.connect(multibandHighPass);
    multibandLowPass.connect(multibandLowCompressor);
    multibandLowCompressor.connect(multibandLowGain);
    multibandLowGain.connect(multibandSum);
    multibandMidHighPass.connect(multibandMidLowPass);
    multibandMidLowPass.connect(multibandMidCompressor);
    multibandMidCompressor.connect(multibandMidGain);
    multibandMidGain.connect(multibandSum);
    multibandHighPass.connect(multibandHighCompressor);
    multibandHighCompressor.connect(multibandHighGain);
    multibandHighGain.connect(multibandSum);
    multibandDry.connect(multibandSum);
    multibandSum.connect(saturator);

    saturator.connect(trackLimiter);
    trackLimiter.connect(exciterDry);
    trackLimiter.connect(exciterHighPass);
    exciterHighPass.connect(exciterShaper);
    exciterShaper.connect(exciterWet);
    exciterDry.connect(exciterSum);
    exciterWet.connect(exciterSum);

    exciterSum.connect(modulationDry);
    exciterSum.connect(modulationDelay);
    modulationDelay.connect(modulationDelayWet);
    modulationDelayWet.connect(modulationSum);
    let phaserPrev: AudioNode = exciterSum;
    for (const filter of phaserFilters) {
      phaserPrev.connect(filter);
      phaserPrev = filter;
    }
    phaserPrev.connect(modulationPhaserWet);
    modulationPhaserWet.connect(modulationSum);
    modulationDry.connect(modulationSum);

    modulationSum.connect(stereoSplitter);
    stereoSplitter.connect(stereoGainLL, 0);
    stereoSplitter.connect(stereoGainLR, 1);
    stereoSplitter.connect(stereoGainRL, 0);
    stereoSplitter.connect(stereoGainRR, 1);
    stereoGainLL.connect(stereoMerger, 0, 0);
    stereoGainLR.connect(stereoMerger, 0, 0);
    stereoGainRL.connect(stereoMerger, 0, 1);
    stereoGainRR.connect(stereoMerger, 0, 1);
    stereoMerger.connect(fader);
    fader.connect(panner);
    panner.connect(spatialPanner);
    spatialPanner.connect(analyser);
    analyser.connect(this.masterGain!);

    // Independent per-track time-based sends keep each channel's room and tempo settings.
    fader.connect(reverbSend);
    reverbSend.connect(reverbPreDelay);
    reverbPreDelay.connect(reverbConvolver);
    reverbConvolver.connect(reverbReturn);
    reverbReturn.connect(this.masterGain!);

    fader.connect(delaySend);
    delaySend.connect(delayEffect);
    delayEffect.connect(delayFeedbackGain);
    delayFeedbackGain.connect(delayEffect);
    delayEffect.connect(delayReturn);
    delayReturn.connect(this.masterGain!);

    const nodes: TrackAudioNodes = {
      inputGain,
      phaseNode,
      phaseDelay,
      eqFilters,
      compressor,
      compressorMakeup,
      deEsserDry,
      deEsserLowPass,
      deEsserHighPass,
      deEsserCompressor,
      deEsserWet,
      deEsserSum,
      multibandDry,
      multibandSum,
      multibandLowPass,
      multibandMidHighPass,
      multibandMidLowPass,
      multibandHighPass,
      multibandLowCompressor,
      multibandMidCompressor,
      multibandHighCompressor,
      multibandLowGain,
      multibandMidGain,
      multibandHighGain,
      saturator,
      trackLimiter,
      exciterDry,
      exciterHighPass,
      exciterShaper,
      exciterWet,
      exciterSum,
      modulationDry,
      modulationDelay,
      modulationDelayWet,
      modulationPhaserWet,
      modulationDepth,
      modulationOscillator,
      phaserFilters,
      modulationSum,
      stereoSplitter,
      stereoMerger,
      stereoGainLL,
      stereoGainLR,
      stereoGainRL,
      stereoGainRR,
      reverbPreDelay,
      reverbConvolver,
      reverbReturn,
      reverbDecaySec: track.fx.spatial.reverbDecaySec,
      delayEffect,
      delayFeedbackGain,
      delayReturn,
      fader,
      panner,
      spatialPanner,
      reverbSend,
      delaySend,
      analyser,
      advancedFxNode: null,
    };
    this.trackNodes.set(track.id, nodes);
    return nodes;
  }

  public syncParameters(project: DawProject): void {
    this.lastProject = project;
    this.metronomeEnabled = Boolean(project.metronomeEnabled);
    this.metronomeBpm = project.bpm;
    this.metronomeTimeSig = project.timeSignatureNum || 4;
    this.metronomeVolume = project.metronomeVolume ?? 0.45;
    if (!this.ctx || !this.masterGain || !this.masterLimiter) return;
    const now = this.ctx.currentTime;
    const anySolo = project.tracks.some((t) => t.solo);

    this.masterGain.gain.setTargetAtTime(dbToLinear(project.master.volumeDb), now, 0.015);
    this.masterLimiter.threshold.setTargetAtTime(
      project.master.limiterEnabled ? project.master.limiterCeilingDb : 0,
      now,
      0.015
    );

    if (this.monoLL && this.monoRL && this.monoLR && this.monoRR) {
      const isMono = Boolean(project.master.monoCheck);
      const ll = isMono ? 0.5 : 1;
      const cross = isMono ? 0.5 : 0;
      this.monoLL.gain.setTargetAtTime(ll, now, 0.01);
      this.monoRL.gain.setTargetAtTime(cross, now, 0.01);
      this.monoLR.gain.setTargetAtTime(cross, now, 0.01);
      this.monoRR.gain.setTargetAtTime(ll, now, 0.01);
    }

    if (this.dimGain) {
      this.dimGain.gain.setTargetAtTime(project.master.dimEnabled ? 0.251 : 1, now, 0.015);
    }

    this.metronomeEnabled = Boolean(project.metronomeEnabled);
    this.metronomeBpm = project.bpm;
    this.metronomeTimeSig = project.timeSignatureNum || 4;
    this.metronomeVolume = project.metronomeVolume ?? 0.45;

    if (this.delayBus) {
      this.delayBus.delayTime.setTargetAtTime((60 / project.bpm) * 0.75, now, 0.02);
    }

    for (const track of project.tracks) {
      const nodes = this.getOrCreateTrackNodes(track);
      const vca = project.vcaGroups?.find((v) => v.id === track.vcaGroupId);
      const vcaMuted = vca?.mute ?? false;
      const vcaGainDb = vca?.gainDb ?? 0;
      const isAudible = !vcaMuted && (anySolo ? track.solo : !track.mute);

      nodes.inputGain.gain.setTargetAtTime(dbToLinear(track.inputGainDb), now, 0.015);
      nodes.phaseNode.gain.setTargetAtTime(track.phaseInvert ? -1 : 1, now, 0.01);
      const delaySec = Math.max(0, (track.fx.phaseAlign?.delaySamples ?? 0) / this.ctx.sampleRate);
      nodes.phaseDelay.delayTime.setTargetAtTime(Math.min(0.09, delaySec), now, 0.01);

      track.fx.eqBands.forEach((band, idx) => {
        const bq = nodes.eqFilters[idx];
        if (!bq) return;
        bq.type = band.type;
        bq.frequency.setTargetAtTime(band.freq, now, 0.015);
        bq.Q.setTargetAtTime(band.q, now, 0.015);
        bq.gain.setTargetAtTime(
          track.fx.eqEnabled && band.enabled ? band.gainDb : 0,
          now,
          0.015
        );
      });

      const vocal = track.fx.vocal;
      nodes.deEsserDry.gain.setTargetAtTime(vocal.deEsserEnabled ? 0 : 1, now, 0.015);
      nodes.deEsserWet.gain.setTargetAtTime(vocal.deEsserEnabled ? 1 : 0, now, 0.015);
      nodes.deEsserLowPass.frequency.setTargetAtTime(vocal.deEsserFreqHz, now, 0.015);
      nodes.deEsserHighPass.frequency.setTargetAtTime(vocal.deEsserFreqHz, now, 0.015);
      nodes.deEsserCompressor.threshold.setTargetAtTime(vocal.deEsserThresholdDb, now, 0.015);
      nodes.deEsserCompressor.ratio.setTargetAtTime(vocal.deEsserEnabled ? 5.5 : 1, now, 0.015);

      const comp = track.fx.compressor;
      nodes.compressor.threshold.setTargetAtTime(comp.enabled ? comp.thresholdDb : 0, now, 0.015);
      nodes.compressor.ratio.setTargetAtTime(comp.enabled ? comp.ratio : 1, now, 0.015);
      nodes.compressor.attack.setTargetAtTime(comp.attackMs / 1000, now, 0.015);
      nodes.compressor.release.setTargetAtTime(comp.releaseMs / 1000, now, 0.015);
      nodes.compressor.knee.setTargetAtTime(comp.kneeDb, now, 0.015);
      nodes.compressorMakeup.gain.setTargetAtTime(dbToLinear(comp.enabled ? comp.makeupDb : 0), now, 0.015);

      const multi = track.fx.multiband;
      const multiEnabled = Boolean(multi.enabled);
      nodes.multibandDry.gain.setTargetAtTime(multiEnabled ? 0 : 1, now, 0.015);
      nodes.multibandLowPass.frequency.setTargetAtTime(multi.lowCrossoverHz, now, 0.015);
      nodes.multibandMidHighPass.frequency.setTargetAtTime(multi.lowCrossoverHz, now, 0.015);
      nodes.multibandMidLowPass.frequency.setTargetAtTime(multi.highCrossoverHz, now, 0.015);
      nodes.multibandHighPass.frequency.setTargetAtTime(multi.highCrossoverHz, now, 0.015);
      for (const [bandComp, threshold] of [
        [nodes.multibandLowCompressor, multi.lowThresholdDb],
        [nodes.multibandMidCompressor, multi.midThresholdDb],
        [nodes.multibandHighCompressor, multi.highThresholdDb],
      ] as const) {
        bandComp.threshold.setTargetAtTime(multiEnabled ? threshold : 0, now, 0.015);
        bandComp.ratio.setTargetAtTime(multiEnabled ? 2.6 : 1, now, 0.015);
        bandComp.knee.setTargetAtTime(4, now, 0.015);
        bandComp.attack.setTargetAtTime(0.012, now, 0.015);
        bandComp.release.setTargetAtTime(0.12, now, 0.015);
      }
      nodes.multibandLowGain.gain.setTargetAtTime(multiEnabled ? dbToLinear(multi.lowGainDb) : 0, now, 0.015);
      nodes.multibandMidGain.gain.setTargetAtTime(multiEnabled ? dbToLinear(multi.midGainDb) : 0, now, 0.015);
      nodes.multibandHighGain.gain.setTargetAtTime(multiEnabled ? dbToLinear(multi.highGainDb) : 0, now, 0.015);

      const limiter = track.fx.gateLimiter;
      nodes.trackLimiter.threshold.setTargetAtTime(limiter.limiterEnabled ? limiter.limiterCeilingDb : 0, now, 0.015);
      nodes.trackLimiter.ratio.setTargetAtTime(limiter.limiterEnabled ? 20 : 1, now, 0.015);
      nodes.trackLimiter.attack.setTargetAtTime(0.001, now, 0.015);
      nodes.trackLimiter.release.setTargetAtTime(Math.max(0.02, limiter.gateReleaseMs / 1000), now, 0.015);

      const analog = track.fx.analog;
      if (track.fx.analog.saturationEnabled) {
        nodes.saturator.oversample = (track.fx.analog.oversampleFactor ?? 4) >= 4 ? '4x' : 'none';
        nodes.saturator.curve = makeWdfSaturationCurve(
          track.fx.analog.saturationDrive,
          track.fx.analog.bias ?? 0.08,
          track.fx.analog.circuitModel ?? 'tape-hysteresis'
        );
      } else {
        nodes.saturator.oversample = 'none';
        nodes.saturator.curve = null;
      }

      nodes.exciterDry.gain.setTargetAtTime(analog.exciterEnabled ? 1 : 1, now, 0.015);
      nodes.exciterHighPass.frequency.setTargetAtTime(analog.exciterFreqHz, now, 0.015);
      nodes.exciterShaper.curve = analog.exciterEnabled
        ? makeWdfSaturationCurve(Math.max(0.08, analog.exciterDrive * 1.8), analog.bias ?? 0.08, analog.circuitModel ?? 'tape-hysteresis')
        : null;
      nodes.exciterWet.gain.setTargetAtTime(analog.exciterEnabled ? analog.exciterDrive * 0.38 : 0, now, 0.015);

      const spatialFx = track.fx.spatial;
      const modulationEnabled = Boolean(spatialFx.modulationEnabled);
      const isFlanger = spatialFx.modulationType === 'flanger';
      const isPhaser = spatialFx.modulationType === 'phaser';
      nodes.modulationOscillator.frequency.setTargetAtTime(
        Math.max(0.05, spatialFx.modulationRateHz),
        now,
        0.02
      );
      nodes.modulationDepth.gain.setTargetAtTime(
        modulationEnabled ? (isFlanger ? 0.0022 : isPhaser ? 420 : 0.008) * spatialFx.modulationDepth : 0,
        now,
        0.02
      );
      nodes.modulationDelay.delayTime.setTargetAtTime(isFlanger ? 0.004 : 0.018, now, 0.02);
      nodes.modulationDry.gain.setTargetAtTime(modulationEnabled ? 0.72 : 1, now, 0.02);
      nodes.modulationDelayWet.gain.setTargetAtTime(
        modulationEnabled && !isPhaser ? 0.34 : 0,
        now,
        0.02
      );
      nodes.modulationPhaserWet.gain.setTargetAtTime(
        modulationEnabled && isPhaser ? 0.34 : 0,
        now,
        0.02
      );
      nodes.stereoSplitter.channelCount = 2;
      const width = analog.imagerEnabled ? Math.max(0, Math.min(2, analog.stereoWidth)) : 1;
      const midGain = dbToLinear(analog.midSideBalanceDb ?? 0);
      nodes.stereoGainLL.gain.setTargetAtTime(0.5 * (midGain + width), now, 0.02);
      nodes.stereoGainLR.gain.setTargetAtTime(0.5 * (midGain - width), now, 0.02);
      nodes.stereoGainRL.gain.setTargetAtTime(0.5 * (midGain - width), now, 0.02);
      nodes.stereoGainRR.gain.setTargetAtTime(0.5 * (midGain + width), now, 0.02);

      if (nodes.reverbDecaySec !== spatialFx.reverbDecaySec) {
        nodes.reverbConvolver.buffer = createImpulseResponse(this.ctx, spatialFx.reverbDecaySec);
        nodes.reverbDecaySec = spatialFx.reverbDecaySec;
      }
      nodes.reverbPreDelay.delayTime.setTargetAtTime(
        Math.max(0, Math.min(0.24, spatialFx.reverbPreDelayMs / 1000)),
        now,
        0.02
      );
      nodes.reverbSend.gain.setTargetAtTime(
        isAudible ? Math.max(0, Math.min(1, track.sendReverb + (spatialFx.reverbEnabled ? spatialFx.reverbMix : 0))) : 0,
        now,
        0.015
      );
      const delayBeats = ({ '1/4': 1, '1/8': 0.5, '1/8D': 0.75, '1/16': 0.25 } as const)[spatialFx.delaySyncDivision] ?? 0.5;
      nodes.delayEffect.delayTime.setTargetAtTime(
        Math.max(0.001, Math.min(1.95, (60 / project.bpm) * delayBeats)),
        now,
        0.02
      );
      nodes.delayFeedbackGain.gain.setTargetAtTime(
        Math.max(0, Math.min(0.85, spatialFx.delayFeedback)),
        now,
        0.02
      );
      nodes.delaySend.gain.setTargetAtTime(
        isAudible ? Math.max(0, Math.min(1, track.sendDelay + (spatialFx.delayEnabled ? spatialFx.delayMix : 0))) : 0,
        now,
        0.015
      );

      nodes.fader.gain.setTargetAtTime(
        isAudible ? dbToLinear(track.volumeDb + vcaGainDb) : 0,
        now,
        0.015
      );
      nodes.panner.pan.setTargetAtTime(track.pan, now, 0.015);
      if (track.fx.spatial3D?.enabled) {
        const pos = sphericalToCartesian(
          track.fx.spatial3D.azimuthDeg,
          track.fx.spatial3D.elevationDeg,
          track.fx.spatial3D.distanceM
        );
        nodes.spatialPanner.positionX.setTargetAtTime(pos.x, now, 0.02);
        nodes.spatialPanner.positionY.setTargetAtTime(pos.y, now, 0.02);
        nodes.spatialPanner.positionZ.setTargetAtTime(pos.z, now, 0.02);
      } else {
        nodes.spatialPanner.positionX.setTargetAtTime(0, now, 0.02);
        nodes.spatialPanner.positionY.setTargetAtTime(0, now, 0.02);
        nodes.spatialPanner.positionZ.setTargetAtTime(-1, now, 0.02);
      }
      nodes.reverbSend.gain.setTargetAtTime(
        isAudible ? track.sendReverb + (track.fx.spatial.reverbEnabled ? track.fx.spatial.reverbMix * 0.5 : 0) : 0,
        now,
        0.015
      );
      nodes.delaySend.gain.setTargetAtTime(
        isAudible ? track.sendDelay + (track.fx.spatial.delayEnabled ? track.fx.spatial.delayMix * 0.5 : 0) : 0,
        now,
        0.015
      );
      if (nodes.advancedFxNode) {
        nodes.advancedFxNode.port.postMessage({
          type: 'config',
          fx: track.fx.advanced,
          automation: track.fxAutomation ?? {},
          clipWindows: track.clips.map((clip) => ({ startTimeSec: clip.startTimeSec, durationSec: clip.durationSec })),
          bpm: project.bpm,
        });
      }
    }
    void this.ensureAdvancedFxWorklets(project);
  }

  public getAdvancedFxRealtimeReady(): boolean {
    return this.advancedFxRealtimeReady;
  }

  private async ensureAdvancedFxWorklets(project: DawProject): Promise<boolean> {
    const ctx = this.ctx;
    if (!ctx || !ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') return false;
    if (!this.advancedFxModulePromise) {
      const moduleUrl = new URL('./cadence-advanced-fx-worklet.js', window.location.href).toString();
      this.advancedFxModulePromise = ctx.audioWorklet.addModule(moduleUrl)
        .then(() => true)
        .catch((error) => {
          console.warn('Cadence Advanced FX realtime worklet unavailable; clip rendering remains available.', error);
          return false;
        });
    }
    const loaded = await this.advancedFxModulePromise;
    if (!loaded || this.ctx !== ctx) return false;
    for (const track of project.tracks) {
      const nodes = this.getOrCreateTrackNodes(track);
      if (!nodes.advancedFxNode) {
        try {
          const worklet = new AudioWorkletNode(ctx, 'cadence-advanced-fx', {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [2],
            channelCount: 2,
            channelCountMode: 'explicit',
            channelInterpretation: 'speakers',
          });
          nodes.stereoMerger.disconnect(nodes.fader);
          nodes.stereoMerger.connect(worklet);
          worklet.connect(nodes.fader);
          nodes.advancedFxNode = worklet;
          worklet.onprocessorerror = () => {
            this.advancedFxRealtimeReady = false;
          };
          if (this.isPlaying) {
            worklet.port.postMessage({
              type: 'transport',
              playing: true,
              startTimeSec: this.getCurrentTimeSec(),
            });
          }
        } catch (error) {
          console.warn('Could not create Advanced FX worklet for track:', track.id, error);
          continue;
        }
      }
      nodes.advancedFxNode.port.postMessage({
        type: 'config',
        fx: track.fx.advanced,
        automation: track.fxAutomation ?? {},
        clipWindows: track.clips.map((clip) => ({ startTimeSec: clip.startTimeSec, durationSec: clip.durationSec })),
        bpm: project.bpm,
      });
    }
    this.advancedFxRealtimeReady = true;
    return true;
  }

  public async play(project: DawProject, startTimeSec: number): Promise<void> {
    const ctx = this.ensureInitialized(project);
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    await this.ensureAdvancedFxWorklets(project);
    this.stopSources();
    this.syncParameters(project);

    this.playheadBaseSec = Math.max(0, startTimeSec);
    this.ctxStartSec = ctx.currentTime;
    this.isPlaying = true;
    this.loudnessMeter = new BS1770LoudnessMeter(ctx.sampleRate);
    this.lastMeterCaptureSec = ctx.currentTime;
    for (const track of project.tracks) {
      const worklet = this.trackNodes.get(track.id)?.advancedFxNode;
      worklet?.port.postMessage({ type: 'transport', playing: true, startTimeSec: this.playheadBaseSec });
    }

    this.startMetronomeLoop(project, startTimeSec);

    for (const track of project.tracks) {
      const nodes = this.getOrCreateTrackNodes(track);
      for (const clip of track.clips) {
        const buffer = this.sources[clip.sourceId];
        if (!buffer) continue;

        const clipEnd = clip.startTimeSec + clip.durationSec;
        if (clipEnd <= startTimeSec) continue;

        const offsetIntoClip = Math.max(0, startTimeSec - clip.startTimeSec);
        const whenToStart = ctx.currentTime + Math.max(0, clip.startTimeSec - startTimeSec);
        const sourceOffset = clip.sourceOffsetSec + offsetIntoClip * clip.timeStretchRate;
        const playDuration = Math.max(0.01, clip.durationSec - offsetIntoClip);

        if (sourceOffset >= buffer.duration) continue;

        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.playbackRate.value = clip.timeStretchRate;
        source.detune.value = clip.pitchShiftSemitones * 100;

        const clipGain = ctx.createGain();
        const baseClipGain = dbToLinear(clip.gainDb);
        clipGain.gain.setValueAtTime(baseClipGain, whenToStart);

        // Apply fade-in envelope if inside fade-in region
        if (clip.fadeInSec > 0.005 && offsetIntoClip < clip.fadeInSec) {
          const steps = 12;
          for (let s = 0; s <= steps; s++) {
            const p = s / steps;
            const timeAtStep = clip.fadeInSec * p;
            if (timeAtStep >= offsetIntoClip) {
              const g = computeFadeGain(p, clip.fadeInCurve, false) * baseClipGain;
              clipGain.gain.linearRampToValueAtTime(
                g,
                whenToStart + (timeAtStep - offsetIntoClip)
              );
            }
          }
        }

        // Apply fade-out envelope
        if (clip.fadeOutSec > 0.005) {
          const fadeOutStart = clip.durationSec - clip.fadeOutSec;
          const steps = 12;
          for (let s = 0; s <= steps; s++) {
            const p = s / steps;
            const timeAtStep = fadeOutStart + clip.fadeOutSec * p;
            if (timeAtStep >= offsetIntoClip) {
              const g = computeFadeGain(p, clip.fadeOutCurve, true) * baseClipGain;
              clipGain.gain.linearRampToValueAtTime(
                g,
                whenToStart + (timeAtStep - offsetIntoClip)
              );
            }
          }
        }

        source.connect(clipGain);
        clipGain.connect(nodes.inputGain);
        source.start(whenToStart, sourceOffset, playDuration * clip.timeStretchRate);

        this.activeNodes.push({ source, clipGain, trackId: track.id });
      }
      for(const midiClip of track.midiClips??[])for(const note of midiClip.notes){
        const noteStart=((midiClip.startBeat+note.startBeat)*60)/project.bpm;
        const noteDuration=(note.durationBeats*60)/project.bpm;
        if(noteStart+noteDuration<=startTimeSec)continue;
        const elapsed=Math.max(0,startTimeSec-noteStart);
        const when=ctx.currentTime+Math.max(0,noteStart-startTimeSec);
        const instrument=track.instrument??DEFAULT_MIDI_INSTRUMENT;
        const resolved=resolveMidiSample(instrument,note.pitch,this.sources,note.velocity,this.midiSampleRoundRobin,track.id);
        this.activeMidiVoices.push(resolved.buffer
          ? scheduleMidiSampleVoice(ctx,nodes.inputGain,resolved.buffer,note.pitch,when,noteDuration,note.velocity,resolved.instrument)
          : scheduleMidiVoice(ctx,nodes.inputGain,note.pitch,when,noteDuration,note.velocity,instrument,elapsed));
      }
    }
  }

  private stopSources(): void {
    for (const item of this.activeNodes) {
      try {
        item.source.stop();
        item.source.disconnect();
        item.clipGain.disconnect();
      } catch {
        // Already stopped
      }
    }
    this.activeNodes = [];
    for(const voice of this.activeMidiVoices){
      for(const source of voice.sources){try{source.stop();}catch{/* already ended */}}
      for(const node of voice.nodes){try{node.disconnect();}catch{/* disconnected */}}
    }
    this.activeMidiVoices=[];
  }

  public stop(): void {
    this.isPlaying = false;
    for (const nodes of this.trackNodes.values()) {
      nodes.advancedFxNode?.port.postMessage({ type: 'transport', playing: false, startTimeSec: this.playheadBaseSec });
    }
    this.stopMetronomeLoop();
    this.stopSources();
  }

  private scheduleMetronomeClickAt(whenSec: number, accent: boolean, volume: number): void {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(accent ? 1200 : 850, whenSec);
    const amp = Math.max(0.05, Math.min(0.9, volume)) * (accent ? 0.55 : 0.35);
    gain.gain.setValueAtTime(0.001, whenSec);
    gain.gain.exponentialRampToValueAtTime(amp, whenSec + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, whenSec + 0.045);
    osc.connect(gain);
    gain.connect(this.dimGain ?? this.ctx.destination);
    osc.start(whenSec);
    osc.stop(whenSec + 0.05);
  }

  public async previewMetronomeClick(accent = true, volume = 0.45): Promise<void> {
    if (!this.ctx && this.lastProject) this.ensureInitialized(this.lastProject);
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    this.scheduleMetronomeClickAt(this.ctx.currentTime + 0.005, accent, volume);
  }

  public async previewSynthNote(midiNote: number, waveform: 'sawtooth' | 'square' | 'triangle' | 'fm-bell' = 'sawtooth'): Promise<void> {
    if (!this.ctx && this.lastProject) this.ensureInitialized(this.lastProject);
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = waveform === 'fm-bell' ? 'sine' : waveform;
    osc.frequency.setValueAtTime(440 * Math.pow(2, (midiNote - 69) / 12), now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.22, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);
    osc.connect(gain);
    gain.connect(this.dimGain ?? this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.38);
  }

  public async previewMidiNote(project:DawProject,trackId:string,pitch:number):Promise<void>{
    const ctx=this.ensureInitialized(project);if(ctx.state==='suspended')await ctx.resume();
    const track=project.tracks.find(t=>t.id===trackId);if(!track)return;
    const nodes=this.getOrCreateTrackNodes(track);
    const instrument=track.instrument??DEFAULT_MIDI_INSTRUMENT;
    const resolved=resolveMidiSample(instrument,pitch,this.sources,.82,this.midiSampleRoundRobin,track.id);
    this.activeMidiVoices.push(resolved.buffer
      ? scheduleMidiSampleVoice(ctx,nodes.inputGain,resolved.buffer,pitch,ctx.currentTime+.006,.48,.82,resolved.instrument)
      : scheduleMidiVoice(ctx,nodes.inputGain,pitch,ctx.currentTime+.006,.48,.82,instrument));
  }

  public async setReferenceTone(freqHz: number | null): Promise<void> {
    if (this.refToneOsc) {
      try {
        this.refToneOsc.stop();
        this.refToneOsc.disconnect();
      } catch {
        // ignore
      }
      this.refToneOsc = null;
    }
    if (this.refToneGain) {
      this.refToneGain.disconnect();
      this.refToneGain = null;
    }
    if (freqHz === null) return;
    if (!this.ctx && this.lastProject) this.ensureInitialized(this.lastProject);
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freqHz;
    gain.gain.value = 0.14;
    osc.connect(gain);
    gain.connect(this.dimGain ?? this.ctx.destination);
    osc.start();
    this.refToneOsc = osc;
    this.refToneGain = gain;
  }

  private startMetronomeLoop(project: DawProject, startTimeSec: number): void {
    this.stopMetronomeLoop();
    if (!this.ctx) return;
    const beatDur = 60 / Math.max(40, project.bpm);
    const firstBeatIdx = Math.ceil(startTimeSec / beatDur);
    this.beatCounter = firstBeatIdx;
    this.nextBeatSec = this.ctx.currentTime + (firstBeatIdx * beatDur - startTimeSec);

    this.metronomeTimer = window.setInterval(() => {
      if (!this.ctx || !this.isPlaying) return;
      const curBeatDur = 60 / Math.max(40, this.metronomeBpm);
      while (this.nextBeatSec < this.ctx.currentTime + 0.12) {
        if (this.metronomeEnabled) {
          const isDownbeat = this.beatCounter % Math.max(1, this.metronomeTimeSig) === 0;
          this.scheduleMetronomeClickAt(this.nextBeatSec, isDownbeat, this.metronomeVolume);
        }
        this.nextBeatSec += curBeatDur;
        this.beatCounter += 1;
      }
    }, 25);
  }

  private stopMetronomeLoop(): void {
    if (this.metronomeTimer !== null) {
      window.clearInterval(this.metronomeTimer);
      this.metronomeTimer = null;
    }
  }

  public getCurrentTimeSec(): number {
    if (!this.isPlaying || !this.ctx) return this.playheadBaseSec;
    return this.playheadBaseSec + (this.ctx.currentTime - this.ctxStartSec);
  }

  public getFftData(target: Uint8Array<ArrayBuffer>): boolean {
    if (!this.fftAnalyser || !this.isPlaying) {
      target.fill(0);
      return false;
    }
    this.fftAnalyser.getByteFrequencyData(target);
    return true;
  }

  public getMasterTimeDomainStereo(
    left: Float32Array<ArrayBuffer>,
    right: Float32Array<ArrayBuffer>
  ): boolean {
    if (!this.analyserL || !this.analyserR || !this.isPlaying) {
      left.fill(0);
      right.fill(0);
      return false;
    }
    this.analyserL.getFloatTimeDomainData(left);
    this.analyserR.getFloatTimeDomainData(right);
    return true;
  }

  public sampleMeters(project: DawProject): MeterSnapshot {
    const emptyPeaks: Record<string, number> = {};
    const emptyGr: Record<string, number> = {};
    for (const t of project.tracks) {
      emptyPeaks[t.id] = 0;
      emptyGr[t.id] = 0;
    }

    if (!this.isPlaying || !this.analyserL || !this.analyserR) {
      return {
        masterPeakL: 0,
        masterPeakR: 0,
        masterTruePeakDb: -96,
        lufsMomentary: -70,
        lufsShortTerm: -70,
        lufsIntegrated: -70,
        phaseCorrelation: 1,
        trackPeaks: emptyPeaks,
        trackGainReductionDb: emptyGr,
      };
    }

    const bufL = new Float32Array(this.analyserL.fftSize);
    const bufR = new Float32Array(this.analyserR.fftSize);
    this.analyserL.getFloatTimeDomainData(bufL);
    this.analyserR.getFloatTimeDomainData(bufR);

    let peakL = 0;
    let peakR = 0;
    for (let i = 0; i < bufL.length; i++) {
      const aL = Math.abs(bufL[i]);
      const aR = Math.abs(bufR[i]);
      if (aL > peakL) peakL = aL;
      if (aR > peakR) peakR = aR;
    }

    const truePeakDb=measureTruePeakDb(bufL,bufR);
    const now=this.ctx?.currentTime??this.lastMeterCaptureSec;
    const freshFrames=Math.max(0,Math.min(bufL.length,Math.round((now-this.lastMeterCaptureSec)*(this.ctx?.sampleRate??48000))));
    if(freshFrames>0){
      this.loudnessMeter.push(bufL.subarray(bufL.length-freshFrames),bufR.subarray(bufR.length-freshFrames));
      this.lastMeterCaptureSec=now;
    }
    const loudness=this.loudnessMeter.getMetrics();
    const lufsMom=loudness.momentary,lufsShort=loudness.shortTerm,lufsInt=loudness.integrated;

    const correlation = calculatePhaseCorrelation(bufL, bufR);

    for (const t of project.tracks) {
      const nodes = this.trackNodes.get(t.id);
      if (!nodes) continue;
      const tBuf = new Float32Array(nodes.analyser.fftSize);
      nodes.analyser.getFloatTimeDomainData(tBuf);
      let tPeak = 0;
      for (let i = 0; i < tBuf.length; i++) {
        const v = Math.abs(tBuf[i]);
        if (v > tPeak) tPeak = v;
      }
      emptyPeaks[t.id] = Math.min(1, tPeak);
      emptyGr[t.id] = Math.abs(nodes.compressor.reduction || 0);
    }

    return {
      masterPeakL: Math.min(1, peakL),
      masterPeakR: Math.min(1, peakR),
      masterTruePeakDb: truePeakDb,
      lufsMomentary: lufsMom,
      lufsShortTerm: lufsShort,
      lufsIntegrated: lufsInt,
      phaseCorrelation: correlation,
      trackPeaks: emptyPeaks,
      trackGainReductionDb: emptyGr,
    };
  }

  public async enumerateAudioInputs(): Promise<MediaDeviceInfo[]> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
      return [];
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices.filter((d) => d.kind === 'audioinput');
    } catch {
      return [];
    }
  }

  public async startInputMonitor(
    project: DawProject,
    config: RecordingConfig
  ): Promise<void> {
    this.stopInputMonitor();
    const ctx = this.ensureInitialized(project);
    if (ctx.state === 'suspended') await ctx.resume();

    this.activeInputMode = config.inputMode;
    let sourceNode: AudioNode | null = null;

    if (config.inputMode === 'internal-bus') {
      sourceNode = this.masterLimiter ?? this.masterGain;
    } else {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Microphone API unavailable in this browser.');
      }
      const audioConstraints: MediaTrackConstraints = {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        ...(config.deviceId ? { deviceId: { exact: config.deviceId } } : {}),
      };
      this.mediaStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      sourceNode = ctx.createMediaStreamSource(this.mediaStream);
    }

    if (!sourceNode) return;
    this.recorderSource = sourceNode;

    this.inputHpfNode = ctx.createBiquadFilter();
    this.inputHpfNode.type = 'highpass';
    this.inputHpfNode.frequency.value = config.hpfHz > 0 ? config.hpfHz : 10;

    this.inputPreampNode = ctx.createGain();
    this.inputPreampNode.gain.value =
      config.inputMode === 'internal-bus' ? 1 : dbToLinear(config.inputGainDb);

    this.inputAnalyser = ctx.createAnalyser();
    this.inputAnalyser.fftSize = 1024;
    this.inputAnalyser.smoothingTimeConstant = 0.72;

    this.inputMonitorGain = ctx.createGain();
    const allowMonitorOut =
      config.inputMode === 'microphone' && config.monitorEnabled;
    this.inputMonitorGain.gain.value = allowMonitorOut ? 0.85 : 0;

    sourceNode.connect(this.inputHpfNode);
    this.inputHpfNode.connect(this.inputPreampNode);
    this.inputPreampNode.connect(this.inputAnalyser);
    this.inputPreampNode.connect(this.inputMonitorGain);
    this.inputMonitorGain.connect(this.dimGain ?? ctx.destination);
    this.isInputMonitorActive = true;
  }

  public updateInputMonitorSettings(config: RecordingConfig): void {
    if (!this.ctx || !this.isInputMonitorActive) return;
    const now = this.ctx.currentTime;
    if (this.inputHpfNode) {
      this.inputHpfNode.frequency.setTargetAtTime(
        config.hpfHz > 0 ? config.hpfHz : 10,
        now,
        0.015
      );
    }
    if (this.inputPreampNode) {
      this.inputPreampNode.gain.setTargetAtTime(
        this.activeInputMode === 'internal-bus' ? 1 : dbToLinear(config.inputGainDb),
        now,
        0.015
      );
    }
    if (this.inputMonitorGain) {
      const allowMonitorOut =
        this.activeInputMode === 'microphone' && config.monitorEnabled;
      this.inputMonitorGain.gain.setTargetAtTime(allowMonitorOut ? 0.85 : 0, now, 0.015);
    }
  }

  public stopInputMonitor(): void {
    if (this.recorderProcessor) {
      try {
        this.recorderProcessor.disconnect();
      } catch {
        // ignore
      }
      this.recorderProcessor = null;
    }
    if (this.recorderSilentGain) {
      try {
        this.recorderSilentGain.disconnect();
      } catch {
        // ignore
      }
      this.recorderSilentGain = null;
    }
    if (this.inputMonitorGain) {
      try {
        this.inputMonitorGain.disconnect();
      } catch {
        // ignore
      }
      this.inputMonitorGain = null;
    }
    if (this.inputAnalyser) {
      try {
        this.inputAnalyser.disconnect();
      } catch {
        // ignore
      }
      this.inputAnalyser = null;
    }
    if (this.inputPreampNode) {
      try {
        this.inputPreampNode.disconnect();
      } catch {
        // ignore
      }
      this.inputPreampNode = null;
    }
    if (this.inputHpfNode) {
      try {
        this.inputHpfNode.disconnect();
      } catch {
        // ignore
      }
      this.inputHpfNode = null;
    }
    if (this.recorderSource && this.activeInputMode === 'microphone') {
      try {
        this.recorderSource.disconnect();
      } catch {
        // ignore
      }
    }
    this.recorderSource = null;
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((t) => t.stop());
      this.mediaStream = null;
    }
    this.isInputMonitorActive = false;
  }

  public getInputMonitorTelemetry(
    waveformOut?: Float32Array<ArrayBuffer>
  ): InputMeterTelemetry {
    if (!this.inputAnalyser || !this.isInputMonitorActive) {
      if (waveformOut) waveformOut.fill(0);
      return { peakLinear: 0, peakDbfs: -96, rmsDbfs: -96, clipped: false };
    }
    const buf =
      waveformOut ?? new Float32Array(this.inputAnalyser.fftSize);
    this.inputAnalyser.getFloatTimeDomainData(buf);
    return computeInputMeterTelemetry(buf);
  }

  public async startMicrophoneRecording(
    project: DawProject,
    startTimeSec: number,
    config?: RecordingConfig
  ): Promise<void> {
    const activeConfig: RecordingConfig = config ?? {
      inputMode: 'microphone',
      deviceId: '',
      channelMode: 'stereo',
      inputGainDb: 0,
      hpfHz: 0,
      monitorEnabled: false,
      countInBars: 0,
      punchEnabled: false,
      punchInSec: 0,
      punchOutSec: 8,
      latencyCompMs: 0,
    };

    if (!this.isInputMonitorActive || this.activeInputMode !== activeConfig.inputMode) {
      await this.startInputMonitor(project, activeConfig);
    }

    const ctx = this.ensureInitialized(project);
    if (ctx.state === 'suspended') await ctx.resume();

    this.recordedChunksL = [];
    this.recordedChunksR = [];
    this.recordingStartTimeSec = startTimeSec;

    this.recorderProcessor = ctx.createScriptProcessor(2048, 2, 2);
    this.recorderProcessor.onaudioprocess = (e) => {
      const ch0 = e.inputBuffer.getChannelData(0);
      const ch1 =
        e.inputBuffer.numberOfChannels > 1 ? e.inputBuffer.getChannelData(1) : ch0;
      this.recordedChunksL.push(new Float32Array(ch0));
      this.recordedChunksR.push(new Float32Array(ch1));
    };

    this.recorderSilentGain = ctx.createGain();
    this.recorderSilentGain.gain.value = 0;

    const tapSource = this.recorderSource ?? this.masterLimiter ?? this.masterGain;
    if (tapSource) {
      tapSource.connect(this.recorderProcessor);
      this.recorderProcessor.connect(this.recorderSilentGain);
      this.recorderSilentGain.connect(ctx.destination);
    }
  }

  public stopMicrophoneRecording(
    config?: RecordingConfig,
    keepMonitorAlive = false
  ): {
    buffer: AudioBuffer;
    startTimeSec: number;
    durationSec: number;
    peakDbfs: number;
  } | null {
    if (this.recorderProcessor) {
      try {
        this.recorderProcessor.disconnect();
      } catch {
        // ignore
      }
      this.recorderProcessor = null;
    }
    if (this.recorderSilentGain) {
      try {
        this.recorderSilentGain.disconnect();
      } catch {
        // ignore
      }
      this.recorderSilentGain = null;
    }

    if (!keepMonitorAlive) {
      this.stopInputMonitor();
    }

    if (!this.ctx || this.recordedChunksL.length === 0) return null;

    const totalFrames = this.recordedChunksL.reduce((sum, c) => sum + c.length, 0);
    if (totalFrames === 0) return null;

    const rawL = new Float32Array(totalFrames);
    const rawR = new Float32Array(totalFrames);

    let offset = 0;
    for (let i = 0; i < this.recordedChunksL.length; i++) {
      rawL.set(this.recordedChunksL[i], offset);
      rawR.set(this.recordedChunksR[i], offset);
      offset += this.recordedChunksL[i].length;
    }

    const sr = this.ctx.sampleRate;
    const activeCfg = config;
    const processed = activeCfg
      ? applyInputChannelAndPreamp(rawL, rawR, {
          channelMode: activeCfg.channelMode,
          inputGainDb:
            activeCfg.inputMode === 'internal-bus' ? 0 : activeCfg.inputGainDb,
          hpfHz: activeCfg.inputMode === 'internal-bus' ? 0 : activeCfg.hpfHz,
          sampleRate: sr,
        })
      : { left: rawL, right: rawR };

    const compensated =
      activeCfg && activeCfg.latencyCompMs > 0 && activeCfg.inputMode === 'microphone'
        ? applyLatencyCompensationTrim(
            processed.left,
            processed.right,
            activeCfg.latencyCompMs,
            sr
          )
        : processed;

    const outFrames = Math.max(1, compensated.left.length);
    const buffer = this.ctx.createBuffer(2, outFrames, sr);
    buffer.getChannelData(0).set(compensated.left);
    buffer.getChannelData(1).set(compensated.right);

    const telemetry = computeInputMeterTelemetry(compensated.left);

    return {
      buffer,
      startTimeSec: this.recordingStartTimeSec,
      durationSec: buffer.duration,
      peakDbfs: telemetry.peakDbfs,
    };
  }

  public async auditionSourceBuffer(sourceId: string, project: DawProject): Promise<void> {
    if (this.auditionSource) {
      try {
        this.auditionSource.stop();
        this.auditionSource.disconnect();
      } catch {
        // ignore
      }
      this.auditionSource = null;
    }
    const buf = this.sources[sourceId];
    if (!buf) return;
    const ctx = this.ensureInitialized(project);
    if (ctx.state === 'suspended') await ctx.resume();
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.dimGain ?? ctx.destination);
    src.onended = () => {
      if (this.auditionSource === src) this.auditionSource = null;
    };
    src.start();
    this.auditionSource = src;
  }

  public async decodeAudioFile(file: File, project: DawProject): Promise<AudioBuffer> {
    const ctx = this.ensureInitialized(project);
    const arrayBuffer = await file.arrayBuffer();
    return await ctx.decodeAudioData(arrayBuffer);
  }

  public async renderOfflineMasterAnalysis(
    project: DawProject,
    trackIdsToRender?: string[]
  ): Promise<{
    wavBuffer: ArrayBuffer;
    integratedLufs: number;
    truePeakDb: number;
    durationSec: number;
    gainAppliedDb: number;
  }> {
    this.midiSampleRoundRobin.reset();
    const sampleRate = project.master.sampleRate;
    const tailSec = project.master.exportTailSec ?? 1;
    let maxEndSec = 16;
    for (const t of project.tracks) {
      for (const c of t.clips) maxEndSec=Math.max(maxEndSec,c.startTimeSec+c.durationSec);
      for(const clip of t.midiClips??[])maxEndSec=Math.max(maxEndSec,((clip.startBeat+clip.lengthBeats)*60)/project.bpm);
    }
    maxEndSec += tailSec;

    const totalFrames = Math.ceil(maxEndSec * sampleRate);
    const offline = new OfflineAudioContext(2, totalFrames, sampleRate);
    const masterGain = offline.createGain();
    masterGain.gain.value = dbToLinear(project.master.volumeDb);

    const limiter = offline.createDynamicsCompressor();
    limiter.threshold.value = project.master.limiterEnabled
      ? project.master.limiterCeilingDb
      : 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.08;
    masterGain.connect(limiter);
    limiter.connect(offline.destination);

    const anySolo = project.tracks.some((t) => t.solo);

    for (const track of project.tracks) {
      if (trackIdsToRender && !trackIdsToRender.includes(track.id)) continue;
      const isAudible = trackIdsToRender ? true : anySolo ? track.solo : !track.mute;
      if (!isAudible) continue;

      const trkGain = offline.createGain();
      trkGain.gain.value = dbToLinear(track.volumeDb + track.inputGainDb) * (track.phaseInvert ? -1 : 1);
      const panner = offline.createStereoPanner();
      panner.pan.value = track.pan;

      let prev: AudioNode = trkGain;
      for (const band of track.fx.eqBands) {
        if (track.fx.eqEnabled && band.enabled) {
          const bq = offline.createBiquadFilter();
          bq.type = band.type;
          bq.frequency.value = band.freq;
          bq.Q.value = band.q;
          bq.gain.value = band.gainDb;
          prev.connect(bq);
          prev = bq;
        }
      }

      if (track.fx.vocal.deEsserEnabled) {
        const low = offline.createBiquadFilter();
        low.type = 'lowpass';
        low.frequency.value = track.fx.vocal.deEsserFreqHz;
        low.Q.value = Math.SQRT1_2;
        const high = offline.createBiquadFilter();
        high.type = 'highpass';
        high.frequency.value = track.fx.vocal.deEsserFreqHz;
        high.Q.value = Math.SQRT1_2;
        const sibilanceComp = offline.createDynamicsCompressor();
        sibilanceComp.threshold.value = track.fx.vocal.deEsserThresholdDb;
        sibilanceComp.ratio.value = 5.5;
        sibilanceComp.attack.value = 0.002;
        sibilanceComp.release.value = 0.065;
        const sum = offline.createGain();
        prev.connect(low);
        prev.connect(high);
        low.connect(sum);
        high.connect(sibilanceComp);
        sibilanceComp.connect(sum);
        prev = sum;
      }

      if (track.fx.compressor.enabled) {
        const comp = offline.createDynamicsCompressor();
        comp.threshold.value = track.fx.compressor.thresholdDb;
        comp.ratio.value = track.fx.compressor.ratio;
        comp.attack.value = track.fx.compressor.attackMs / 1000;
        comp.release.value = track.fx.compressor.releaseMs / 1000;
        prev.connect(comp);
        prev = comp;
        const makeup = offline.createGain();
        makeup.gain.value = dbToLinear(track.fx.compressor.makeupDb);
        prev.connect(makeup);
        prev = makeup;
      }

      if (track.fx.multiband.enabled) {
        const multi = track.fx.multiband;
        const low = offline.createBiquadFilter();
        low.type = 'lowpass';
        low.frequency.value = multi.lowCrossoverHz;
        low.Q.value = Math.SQRT1_2;
        const midHigh = offline.createBiquadFilter();
        midHigh.type = 'highpass';
        midHigh.frequency.value = multi.lowCrossoverHz;
        midHigh.Q.value = Math.SQRT1_2;
        const midLow = offline.createBiquadFilter();
        midLow.type = 'lowpass';
        midLow.frequency.value = multi.highCrossoverHz;
        midLow.Q.value = Math.SQRT1_2;
        const high = offline.createBiquadFilter();
        high.type = 'highpass';
        high.frequency.value = multi.highCrossoverHz;
        high.Q.value = Math.SQRT1_2;
        const bandSum = offline.createGain();
        const lowComp = offline.createDynamicsCompressor();
        const midComp = offline.createDynamicsCompressor();
        const highComp = offline.createDynamicsCompressor();
        for (const [bandComp, threshold] of [
          [lowComp, multi.lowThresholdDb],
          [midComp, multi.midThresholdDb],
          [highComp, multi.highThresholdDb],
        ] as const) {
          bandComp.threshold.value = threshold;
          bandComp.ratio.value = 2.6;
          bandComp.knee.value = 4;
          bandComp.attack.value = 0.012;
          bandComp.release.value = 0.12;
        }
        const lowGain = offline.createGain();
        const midGain = offline.createGain();
        const highGain = offline.createGain();
        lowGain.gain.value = dbToLinear(multi.lowGainDb);
        midGain.gain.value = dbToLinear(multi.midGainDb);
        highGain.gain.value = dbToLinear(multi.highGainDb);
        prev.connect(low);
        prev.connect(midHigh);
        prev.connect(high);
        low.connect(lowComp);
        lowComp.connect(lowGain);
        lowGain.connect(bandSum);
        midHigh.connect(midLow);
        midLow.connect(midComp);
        midComp.connect(midGain);
        midGain.connect(bandSum);
        high.connect(highComp);
        highComp.connect(highGain);
        highGain.connect(bandSum);
        prev = bandSum;
      }

      if (track.fx.analog.saturationEnabled) {
        const sat = offline.createWaveShaper();
        sat.oversample = (track.fx.analog.oversampleFactor ?? 4) >= 4 ? '4x' : 'none';
        sat.curve = makeWdfSaturationCurve(
          track.fx.analog.saturationDrive,
          track.fx.analog.bias ?? 0.08,
          track.fx.analog.circuitModel ?? 'tape-hysteresis'
        );
        prev.connect(sat);
        prev = sat;
      }

      if (track.fx.gateLimiter.limiterEnabled) {
        const trackLimiter = offline.createDynamicsCompressor();
        trackLimiter.threshold.value = track.fx.gateLimiter.limiterCeilingDb;
        trackLimiter.knee.value = 0;
        trackLimiter.ratio.value = 20;
        trackLimiter.attack.value = 0.001;
        trackLimiter.release.value = 0.06;
        prev.connect(trackLimiter);
        prev = trackLimiter;
      }

      if (track.fx.analog.exciterEnabled) {
        const dry = offline.createGain();
        const highPass = offline.createBiquadFilter();
        highPass.type = 'highpass';
        highPass.frequency.value = track.fx.analog.exciterFreqHz;
        const shaper = offline.createWaveShaper();
        shaper.oversample = '4x';
        shaper.curve = makeWdfSaturationCurve(
          Math.max(0.08, track.fx.analog.exciterDrive * 1.8),
          track.fx.analog.bias ?? 0.08,
          track.fx.analog.circuitModel ?? 'tape-hysteresis'
        );
        const wet = offline.createGain();
        wet.gain.value = track.fx.analog.exciterDrive * 0.38;
        const sum = offline.createGain();
        prev.connect(dry);
        dry.connect(sum);
        prev.connect(highPass);
        highPass.connect(shaper);
        shaper.connect(wet);
        wet.connect(sum);
        prev = sum;
      }

      if (track.fx.spatial.modulationEnabled) {
        const spatialFx = track.fx.spatial;
        const dry = offline.createGain();
        dry.gain.value = 0.72;
        const modSum = offline.createGain();
        prev.connect(dry);
        dry.connect(modSum);
        const oscillator = offline.createOscillator();
        oscillator.frequency.value = spatialFx.modulationRateHz;
        const depth = offline.createGain();
        const isPhaser = spatialFx.modulationType === 'phaser';
        const isFlanger = spatialFx.modulationType === 'flanger';
        depth.gain.value = (isPhaser ? 420 : isFlanger ? 0.0022 : 0.008) * spatialFx.modulationDepth;
        oscillator.connect(depth);
        if (isPhaser) {
          let phaserPrev: AudioNode = prev;
          for (const [index, frequency] of [350, 700, 1400, 2800].entries()) {
            const allpass = offline.createBiquadFilter();
            allpass.type = 'allpass';
            allpass.frequency.value = frequency;
            allpass.Q.value = 0.7;
            depth.connect(allpass.frequency);
            phaserPrev.connect(allpass);
            phaserPrev = allpass;
          }
          const wet = offline.createGain();
          wet.gain.value = 0.34;
          phaserPrev.connect(wet);
          wet.connect(modSum);
        } else {
          const delay = offline.createDelay(0.1);
          delay.delayTime.value = isFlanger ? 0.004 : 0.018;
          depth.connect(delay.delayTime);
          prev.connect(delay);
          const wet = offline.createGain();
          wet.gain.value = 0.34;
          delay.connect(wet);
          wet.connect(modSum);
        }
        oscillator.start(0);
        prev = modSum;
      }

      const analogFx = track.fx.analog;
      const width = analogFx.imagerEnabled ? Math.max(0, Math.min(2, analogFx.stereoWidth)) : 1;
      const midGain = dbToLinear(analogFx.midSideBalanceDb ?? 0);
      const splitter = offline.createChannelSplitter(2);
      const merger = offline.createChannelMerger(2);
      const matrix = [
        offline.createGain(),
        offline.createGain(),
        offline.createGain(),
        offline.createGain(),
      ];
      matrix[0].gain.value = 0.5 * (midGain + width);
      matrix[1].gain.value = 0.5 * (midGain - width);
      matrix[2].gain.value = 0.5 * (midGain - width);
      matrix[3].gain.value = 0.5 * (midGain + width);
      prev.connect(splitter);
      splitter.connect(matrix[0], 0);
      splitter.connect(matrix[1], 1);
      splitter.connect(matrix[2], 0);
      splitter.connect(matrix[3], 1);
      matrix[0].connect(merger, 0, 0);
      matrix[1].connect(merger, 0, 0);
      matrix[2].connect(merger, 0, 1);
      matrix[3].connect(merger, 0, 1);
      merger.connect(panner);

      panner.connect(masterGain);

      const spatial = track.fx.spatial;
      const reverbAmount = Math.max(0, Math.min(1, track.sendReverb + (spatial.reverbEnabled ? spatial.reverbMix : 0)));
      if (reverbAmount > 0) {
        const send = offline.createGain();
        send.gain.value = reverbAmount;
        const predelay = offline.createDelay(0.25);
        predelay.delayTime.value = Math.max(0, Math.min(0.24, spatial.reverbPreDelayMs / 1000));
        const convolver = offline.createConvolver();
        convolver.buffer = createImpulseResponse(offline, spatial.reverbDecaySec);
        const ret = offline.createGain();
        ret.gain.value = 1;
        panner.connect(send);
        send.connect(predelay);
        predelay.connect(convolver);
        convolver.connect(ret);
        ret.connect(masterGain);
      }

      const delayAmount = Math.max(0, Math.min(1, track.sendDelay + (spatial.delayEnabled ? spatial.delayMix : 0)));
      if (delayAmount > 0) {
        const send = offline.createGain();
        send.gain.value = delayAmount;
        const delay = offline.createDelay(2.0);
        const feedback = offline.createGain();
        const ret = offline.createGain();
        const beats = ({ '1/4': 1, '1/8': 0.5, '1/8D': 0.75, '1/16': 0.25 } as const)[spatial.delaySyncDivision] ?? 0.5;
        delay.delayTime.value = Math.max(0.001, Math.min(1.95, (60 / project.bpm) * beats));
        feedback.gain.value = Math.max(0, Math.min(0.85, spatial.delayFeedback));
        ret.gain.value = 0.8;
        panner.connect(send);
        send.connect(delay);
        delay.connect(feedback);
        feedback.connect(delay);
        delay.connect(ret);
        ret.connect(masterGain);
      }

      for (const clip of track.clips) {
        const srcBuf = this.sources[clip.sourceId];
        if (!srcBuf) continue;
        const src = offline.createBufferSource();
        src.buffer = srcBuf;
        src.playbackRate.value = clip.timeStretchRate;
        src.detune.value = clip.pitchShiftSemitones * 100;

        const cGain = offline.createGain();
        const baseClipGain = dbToLinear(clip.gainDb);
        cGain.gain.setValueAtTime(baseClipGain, clip.startTimeSec);

        if (clip.fadeInSec > 0.005) {
          const steps = 12;
          for (let s = 0; s <= steps; s++) {
            const p = s / steps;
            const g = computeFadeGain(p, clip.fadeInCurve, false) * baseClipGain;
            cGain.gain.linearRampToValueAtTime(g, clip.startTimeSec + clip.fadeInSec * p);
          }
        }
        if (clip.fadeOutSec > 0.005) {
          const fadeOutStart = clip.startTimeSec + Math.max(0, clip.durationSec - clip.fadeOutSec);
          const steps = 12;
          for (let s = 0; s <= steps; s++) {
            const p = s / steps;
            const g = computeFadeGain(p, clip.fadeOutCurve, true) * baseClipGain;
            cGain.gain.linearRampToValueAtTime(g, fadeOutStart + clip.fadeOutSec * p);
          }
        }

        src.connect(cGain);
        cGain.connect(trkGain);
        src.start(clip.startTimeSec, clip.sourceOffsetSec, clip.durationSec * clip.timeStretchRate);
      }
      for(const midiClip of track.midiClips??[])for(const note of midiClip.notes){
        const start=((midiClip.startBeat+note.startBeat)*60)/project.bpm;
        const duration=(note.durationBeats*60)/project.bpm;
        const instrument=track.instrument??DEFAULT_MIDI_INSTRUMENT;
        const resolved=resolveMidiSample(instrument,note.pitch,this.sources,note.velocity,this.midiSampleRoundRobin);
        if(resolved.buffer)scheduleMidiSampleVoice(offline,trkGain,resolved.buffer,note.pitch,start,duration,note.velocity,resolved.instrument);
        else scheduleMidiVoice(offline,trkGain,note.pitch,start,duration,note.velocity,instrument);
      }
    }

    const rendered = await offline.startRendering();
    const ch0 = rendered.getChannelData(0);
    const ch1 = rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : ch0;

    const normalizeToLufs =
      !trackIdsToRender && project.master.exportNormalizeToTarget
        ? project.master.loudnessTargetLufs ?? -14
        : null;
    const truePeakCeilingDb = project.master.exportTruePeakCeilingDb ?? -1.0;

    const mastered = applyHighQualityMasterPass(ch0,ch1,{normalizeToLufs,truePeakCeilingDb},sampleRate);

    const wavBuffer = encodeWavBuffer(
      [mastered.left, mastered.right],
      sampleRate,
      project.master.bitDepth,
      project.master.dither,
      Boolean(project.master.ditherNoiseShaping)
    );

    return {
      wavBuffer,
      integratedLufs: mastered.integratedLufs,
      truePeakDb: mastered.truePeakDb,
      durationSec: rendered.duration,
      gainAppliedDb: mastered.gainAppliedDb,
    };
  }

  public async renderOfflineWav(
    project: DawProject,
    trackIdsToRender?: string[]
  ): Promise<ArrayBuffer> {
    const res = await this.renderOfflineMasterAnalysis(project, trackIdsToRender);
    return res.wavBuffer;
  }
}

export const audioEngine = new StudioAudioEngine();
