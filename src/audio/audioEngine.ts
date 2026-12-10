import { SfxPresetName, SynthPreset, TimelineClip, TimelineTrack } from '../types/editor';
import { evaluateClipTransform, getClipLocalTime, getClipSpeedAtLocalTime } from '../engine/keyframes';
import { shouldPlayAudioLayer } from '../engine/layerSwitches';

/** Returns cached audio IDs whose source clips were removed or no longer contain playable media. */
export function findStaleAudioClipIds(existingClipIds: Iterable<string>, clips: TimelineClip[]): string[] {
  const liveIds = new Set(
    clips
      .filter((clip) => (clip.kind === 'audio' || clip.kind === 'video') && Boolean(clip.src))
      .map((clip) => clip.id)
  );
  return Array.from(new Set(existingClipIds)).filter((id) => !liveIds.has(id));
}

export function dbToGain(db: number): number {
  if (db <= -36) return 0;
  return Math.pow(10, db / 20);
}

/** Returns a sample-reversed copy, leaving the decoded source buffer untouched. */
export function reverseAudioSamples(samples: ArrayLike<number>): Float32Array<ArrayBuffer> {
  const buffer = new ArrayBuffer(samples.length * Float32Array.BYTES_PER_ELEMENT);
  const reversed = new Float32Array(buffer);
  for (let i = 0; i < samples.length; i++) reversed[i] = samples[samples.length - 1 - i];
  return reversed;
}

/**
 * Fairlight-grade Web Audio engine with per-track 3-Band EQ, Stereo Panning,
 * Dynamics Compressor, HTMLAudio sync, and Transition SFX synthesis.
 */
class StudioAudioEngine {
  private ctx: AudioContext | null = null;
  private isPlaying = false;
  private pulseInterval: number | null = null;
  private audioElements = new Map<string, HTMLAudioElement>();
  private mediaSources = new Map<
    string,
    {
      source: MediaElementAudioSourceNode;
      low: BiquadFilterNode;
      mid: BiquadFilterNode;
      high: BiquadFilterNode;
      rumbleCut: BiquadFilterNode;
      noiseAnalyser: AnalyserNode;
      noiseGate: GainNode;
      compressor: DynamicsCompressorNode;
      highPass: BiquadFilterNode;
      lowPass: BiquadFilterNode;
      fxInput: GainNode;
      fxDry: GainNode;
      fxSum: GainNode;
      delayNode: DelayNode;
      delayWet: GainNode;
      delayFeedback: GainNode;
      flangeDelay: DelayNode;
      flangeWet: GainNode;
      flangeLfo: OscillatorNode;
      flangeDepth: GainNode;
      modulatorGain: GainNode;
      modulatorWet: GainNode;
      modulatorLfo: OscillatorNode;
      modulatorDepth: GainNode;
      convolver: ConvolverNode;
      reverbWet: GainNode;
      oscillators: OscillatorNode[];
      pan: StereoPannerNode;
      gain: GainNode;
    }
  >();
  private triggeredSfxClips = new Set<string>();
  private reverseBuffers = new Map<string, AudioBuffer>();
  private reverseLoads = new Map<string, Promise<AudioBuffer | null>>();
  private reverseSources = new Map<string, { source: AudioBufferSourceNode; offset: number; startedAt: number; rate: number }>();
  private failedReverseSources = new Set<string>();

  private stopReverseSource(clipId: string): void {
    const active = this.reverseSources.get(clipId);
    if (!active) return;
    this.reverseSources.delete(clipId);
    try { active.source.stop(); } catch { /* Already ended. */ }
    try { active.source.disconnect(); } catch { /* Already disconnected. */ }
  }

  private loadReverseBuffer(clipId: string, src: string, context: AudioContext): Promise<AudioBuffer | null> {
    const cached = this.reverseBuffers.get(clipId);
    if (cached) return Promise.resolve(cached);
    if (this.failedReverseSources.has(clipId)) return Promise.resolve(null);
    const pending = this.reverseLoads.get(clipId);
    if (pending) return pending;
    const task = fetch(src)
      .then((response) => {
        if (!response.ok) throw new Error('Audio source could not be fetched for reverse playback.');
        return response.arrayBuffer();
      })
      .then((data) => context.decodeAudioData(data))
      .then((decoded) => {
        const reversed = context.createBuffer(decoded.numberOfChannels, decoded.length, decoded.sampleRate);
        for (let channel = 0; channel < decoded.numberOfChannels; channel++) {
          reversed.copyToChannel(reverseAudioSamples(decoded.getChannelData(channel)), channel);
        }
        if (this.audioElements.has(clipId)) this.reverseBuffers.set(clipId, reversed);
        return reversed;
      })
      .catch(() => {
        this.failedReverseSources.add(clipId);
        return null;
      })
      .finally(() => this.reverseLoads.delete(clipId));
    this.reverseLoads.set(clipId, task);
    return task;
  }

  private scheduleReverseAudio(
    clip: TimelineClip,
    playhead: number,
    context: AudioContext,
    chain: { rumbleCut: BiquadFilterNode }
  ): void {
    const cached = this.reverseBuffers.get(clip.id);
    if (!cached) {
      void this.loadReverseBuffer(clip.id, clip.src ?? '', context);
      return;
    }
    const localTime = Math.max(0, Math.min(clip.duration, playhead - clip.start));
    const elapsedSource = Math.max(0, getClipLocalTime(clip, playhead));
    const totalSource = Math.max(0.01, getClipLocalTime(clip, clip.start + clip.duration));
    const speed = Math.max(0.1, Math.min(8, getClipSpeedAtLocalTime(clip, localTime)));
    const reverseStart = Math.max(0, cached.duration - clip.sourceIn - totalSource);
    const offset = Math.max(0, Math.min(cached.duration - 0.002, reverseStart + elapsedSource));
    const active = this.reverseSources.get(clip.id);
    const currentOffset = active ? active.offset + (context.currentTime - active.startedAt) * active.rate : -1;
    if (active && Math.abs(currentOffset - offset) < 0.32 && Math.abs(active.rate - speed) < 0.02) return;
    this.stopReverseSource(clip.id);
    const source = context.createBufferSource();
    source.buffer = cached;
    source.playbackRate.value = speed;
    source.connect(chain.rumbleCut);
    const remaining = Math.max(0.005, Math.min(totalSource - elapsedSource, cached.duration - offset));
    source.onended = () => {
      if (this.reverseSources.get(clip.id)?.source === source) this.reverseSources.delete(clip.id);
      try { source.disconnect(); } catch { /* Already disconnected. */ }
    };
    source.start(0, offset, remaining);
    this.reverseSources.set(clip.id, { source, offset, startedAt: context.currentTime, rate: speed });
  }

  private disposeClipAudio(clipId: string) {
    this.stopReverseSource(clipId);
    this.reverseBuffers.delete(clipId);
    this.reverseLoads.delete(clipId);
    this.failedReverseSources.delete(clipId);
    const element = this.audioElements.get(clipId);
    if (element) {
      try {
        element.pause();
        element.removeAttribute('src');
        element.load();
      } catch {
        // The media element may already be detached or in an error state.
      }
      this.audioElements.delete(clipId);
    }

    const chain = this.mediaSources.get(clipId);
    if (chain) {
      const nodes: AudioNode[] = [
        chain.source, chain.rumbleCut, chain.noiseAnalyser, chain.noiseGate,
        chain.low, chain.mid, chain.high, chain.compressor, chain.highPass, chain.lowPass,
        chain.fxInput, chain.fxDry, chain.fxSum, chain.delayNode, chain.delayWet, chain.delayFeedback,
        chain.flangeDelay, chain.flangeWet, chain.flangeDepth, chain.modulatorGain, chain.modulatorWet,
        chain.modulatorDepth, chain.convolver, chain.reverbWet, ...chain.oscillators, chain.pan, chain.gain,
      ];
      chain.oscillators.forEach((oscillator) => { try { oscillator.stop(); } catch { /* Already stopped. */ } });
      nodes.forEach((node) => {
        try { node.disconnect(); } catch { /* Already disconnected. */ }
      });
      this.mediaSources.delete(clipId);
    }
  }

  private pruneRemovedAudio(clips: TimelineClip[]) {
    const knownIds = new Set([...this.audioElements.keys(), ...this.mediaSources.keys()]);
    findStaleAudioClipIds(knownIds, clips).forEach((clipId) => this.disposeClipAudio(clipId));
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public previewSfx(preset: SfxPresetName) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.playSfxPreset(ctx, preset, 0.22);
  }

  /** One-shot reference tone generator for the Fairlight Tone tool. */
  public previewTone(frequency = 440): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(Math.max(40, Math.min(12000, frequency)), now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.14, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.9);
    oscillator.connect(gain);
    gain.connect(ctx.destination);
    oscillator.start(now);
    oscillator.stop(now + 0.92);
  }

  public startPlayback(
    getPlayhead: () => number,
    getClips: () => TimelineClip[],
    getTracks: () => TimelineTrack[]
  ) {
    this.stopPlayback();
    this.isPlaying = true;
    this.triggeredSfxClips.clear();
    const ctx = this.ensureContext();

    let lastStepIndex = -1;

    this.pulseInterval = window.setInterval(() => {
      if (!this.isPlaying) return;
      const t = getPlayhead();
      const clips = getClips();
      const tracks = getTracks();
      this.pruneRemovedAudio(clips);

      const hasSoloTrack = tracks.some((tr) => tr.solo);
      const activeVoiceovers = clips.filter((voice) =>
        voice.isVoiceover &&
        shouldPlayAudioLayer(voice, clips) &&
        voice.duckingEnabled !== false &&
        t >= voice.start &&
        t <= voice.start + voice.duration &&
        tracks.some((track) => track.id === voice.trackId && !track.muted && (!hasSoloTrack || track.solo))
      );
      const duckDb = activeVoiceovers.reduce(
        (maximum, voice) => Math.max(maximum, voice.duckingAmount ?? 12),
        0
      );

      // Sync real audio & video embedded audio + Fairlight 3-Band EQ / Comp / Pan / dB gain
      for (const clip of clips) {
        if (clip.kind !== 'audio' && clip.kind !== 'video') continue;
        if (!clip.src) continue;

        const track = tracks.find((tr) => tr.id === clip.trackId);
        const active =
          track &&
          !track.muted &&
          (!hasSoloTrack || track.solo) &&
          shouldPlayAudioLayer(clip, clips) &&
          t >= clip.start &&
          t <= clip.start + clip.duration;

        let el = this.audioElements.get(clip.id);
        if (!el) {
          el = new Audio(clip.src);
          el.crossOrigin = 'anonymous';
          this.audioElements.set(clip.id, el);
        }

        if (ctx && !this.mediaSources.has(clip.id)) {
          try {
            const source = ctx.createMediaElementSource(el);
            const low = ctx.createBiquadFilter();
            low.type = 'lowshelf';
            low.frequency.value = 120;

            const mid = ctx.createBiquadFilter();
            mid.type = 'peaking';
            mid.frequency.value = 1000;
            mid.Q.value = 1.0;

            const high = ctx.createBiquadFilter();
            high.type = 'highshelf';
            high.frequency.value = 6000;

            const rumbleCut = ctx.createBiquadFilter();
            rumbleCut.type = 'highpass';
            rumbleCut.frequency.value = 30;
            rumbleCut.Q.value = 0.7;

            const noiseAnalyser = ctx.createAnalyser();
            noiseAnalyser.fftSize = 512;
            noiseAnalyser.smoothingTimeConstant = 0.35;
            const noiseGate = ctx.createGain();
            noiseGate.gain.value = 1;

            const compressor = ctx.createDynamicsCompressor();
            compressor.threshold.value = -18;
            compressor.ratio.value = 1;
            const highPass = ctx.createBiquadFilter(); highPass.type = 'highpass'; highPass.frequency.value = 30;
            const lowPass = ctx.createBiquadFilter(); lowPass.type = 'lowpass'; lowPass.frequency.value = 20000;
            const fxInput = ctx.createGain();
            const fxDry = ctx.createGain(); fxDry.gain.value = 1;
            const fxSum = ctx.createGain();
            const delayNode = ctx.createDelay(1.5), delayWet = ctx.createGain(), delayFeedback = ctx.createGain();
            delayWet.gain.value = 0; delayFeedback.gain.value = 0;
            const flangeDelay = ctx.createDelay(0.05), flangeWet = ctx.createGain(), flangeLfo = ctx.createOscillator(), flangeDepth = ctx.createGain();
            flangeDelay.delayTime.value = 0.004; flangeWet.gain.value = 0; flangeLfo.frequency.value = 0.35; flangeDepth.gain.value = 0.0015;
            const modulatorGain = ctx.createGain(), modulatorWet = ctx.createGain(), modulatorLfo = ctx.createOscillator(), modulatorDepth = ctx.createGain();
            modulatorGain.gain.value = 0.5; modulatorWet.gain.value = 0; modulatorLfo.frequency.value = 42; modulatorDepth.gain.value = 0;
            const convolver = ctx.createConvolver(), reverbWet = ctx.createGain();
            const impulseLength = Math.floor(ctx.sampleRate * 1.35), impulse = ctx.createBuffer(2, impulseLength, ctx.sampleRate);
            for (let channel = 0; channel < 2; channel++) {
              const impulseData = impulse.getChannelData(channel);
              for (let i = 0; i < impulseLength; i++) impulseData[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / impulseLength, 2.8);
            }
            convolver.buffer = impulse; reverbWet.gain.value = 0;
            const pan = ctx.createStereoPanner();
            const gain = ctx.createGain();

            source.connect(rumbleCut);
            rumbleCut.connect(noiseAnalyser);
            noiseAnalyser.connect(noiseGate);
            noiseGate.connect(low);
            low.connect(mid);
            mid.connect(high);
            high.connect(highPass);
            highPass.connect(lowPass);
            lowPass.connect(compressor);
            compressor.connect(fxInput);
            fxInput.connect(fxDry); fxDry.connect(fxSum);
            fxInput.connect(delayNode); delayNode.connect(delayWet); delayWet.connect(fxSum); delayNode.connect(delayFeedback); delayFeedback.connect(delayNode);
            fxInput.connect(flangeDelay); flangeDelay.connect(flangeWet); flangeWet.connect(fxSum); flangeLfo.connect(flangeDepth); flangeDepth.connect(flangeDelay.delayTime);
            fxInput.connect(modulatorGain); modulatorGain.connect(modulatorWet); modulatorWet.connect(fxSum); modulatorLfo.connect(modulatorDepth); modulatorDepth.connect(modulatorGain.gain);
            fxInput.connect(convolver); convolver.connect(reverbWet); reverbWet.connect(fxSum);
            fxSum.connect(pan); pan.connect(gain); gain.connect(ctx.destination);
            flangeLfo.start(); modulatorLfo.start();

            this.mediaSources.set(clip.id, {
              source, low, mid, high, rumbleCut, noiseAnalyser, noiseGate, compressor,
              highPass, lowPass, fxInput, fxDry, fxSum, delayNode, delayWet, delayFeedback,
              flangeDelay, flangeWet, flangeLfo, flangeDepth, modulatorGain, modulatorWet,
              modulatorLfo, modulatorDepth, convolver, reverbWet, oscillators: [flangeLfo, modulatorLfo],
              pan, gain,
            });
          } catch {
            // Ignore CORS/element reuse fallback
          }
        }

        const chain = this.mediaSources.get(clip.id);
        if (chain && track) {
          const fx = track.audioFx ?? {};
          chain.low.gain.value = fx.bass ?? track.eqLow ?? 0;
          chain.mid.gain.value = fx.parametricEq ?? track.eqMid ?? 0;
          chain.mid.frequency.value = Math.max(80, Math.min(12000, fx.eqFrequency ?? 1000));
          chain.mid.Q.value = 1.15;
          chain.high.gain.value = fx.treble ?? track.eqHigh ?? 0;
          chain.highPass.frequency.value = Math.max(20, Math.min(12000, fx.highPass ?? 30));
          chain.lowPass.frequency.value = Math.max(500, Math.min(20000, fx.lowPass ?? 20000));
          const delay = Math.max(0, Math.min(100, fx.delay ?? 0)) / 100;
          chain.delayNode.delayTime.value = 0.035 + delay * 0.42;
          chain.delayWet.gain.value = delay * 0.58;
          chain.delayFeedback.gain.value = delay * 0.42;
          const flange = Math.max(0, Math.min(100, fx.flange ?? 0)) / 100;
          chain.flangeWet.gain.value = flange * 0.42;
          chain.flangeLfo.frequency.value = 0.12 + flange * 4.8;
          chain.flangeDepth.gain.value = flange * 0.0035;
          const mod = Math.max(0, Math.min(100, fx.modulator ?? 0)) / 100;
          chain.modulatorWet.gain.value = mod * 0.5;
          chain.modulatorLfo.frequency.value = 18 + mod * 360;
          chain.modulatorDepth.gain.value = mod * 0.42;
          chain.reverbWet.gain.value = Math.max(0, Math.min(100, fx.reverb ?? 0)) / 100 * 0.62;
          const reduction = Math.max(0, Math.min(100, clip.noiseReduction ?? 0));
          chain.rumbleCut.frequency.value = reduction > 0 ? 80 + reduction * 1.25 : 30;
          if (reduction <= 0) {
            chain.noiseGate.gain.setTargetAtTime(1, ctx?.currentTime ?? 0, 0.04);
          } else {
            const samples = new Uint8Array(chain.noiseAnalyser.fftSize);
            chain.noiseAnalyser.getByteTimeDomainData(samples);
            let sumSquares = 0;
            for (const sample of samples) {
              const normalized = (sample - 128) / 128;
              sumSquares += normalized * normalized;
            }
            const rms = Math.sqrt(sumSquares / samples.length);
            const thresholdDb = -72 + reduction * 0.32;
            const threshold = Math.pow(10, thresholdDb / 20);
            const targetGate = rms >= threshold ? 1 : 0.035;
            chain.noiseGate.gain.setTargetAtTime(
              targetGate,
              ctx?.currentTime ?? 0,
              targetGate > 0.5 ? 0.012 : 0.09
            );
          }
          chain.compressor.ratio.value = track.compressor ? 4 : 1;
          chain.compressor.threshold.value = track.compressor ? -20 : 0;
          chain.pan.pan.value = track.pan ?? 0;
          const dbGain = dbToGain(track.volumeDb ?? 0);
          const animatedVolume = (clip.keyframes.volume?.length ?? 0) > 0
            ? evaluateClipTransform(clip, t).volume ?? clip.volume
            : clip.volume;
          const localTime = Math.max(0, t - clip.start);
          let fadeGain = 1;
          if (clip.fadeIn > 0) fadeGain *= Math.min(1, localTime / clip.fadeIn);
          if (clip.fadeOut > 0) fadeGain *= Math.min(1, (clip.duration - localTime) / clip.fadeOut);
          const duckGain = activeVoiceovers.length > 0 && !clip.isVoiceover
            ? dbToGain(-duckDb)
            : 1;
          chain.gain.gain.setTargetAtTime(
            Math.min(1.6, Math.max(0, (animatedVolume / 100) * dbGain * fadeGain * duckGain)),
            ctx?.currentTime ?? 0,
            0.035
          );
        }

        const reverseEnabled = Number(track?.audioFx?.backwards ?? 0) >= 0.5;
        if (active && reverseEnabled && ctx && chain && !this.failedReverseSources.has(clip.id)) {
          el.pause();
          this.scheduleReverseAudio(clip, t, ctx, chain);
        } else {
          this.stopReverseSource(clip.id);
          if (active) {
            const timelineLocal = Math.max(0, Math.min(clip.duration, t - clip.start));
            const speed = getClipSpeedAtLocalTime(clip, timelineLocal);
            el.playbackRate = Math.max(0.1, Math.min(8, speed));
            if ('preservesPitch' in el) el.preservesPitch = Boolean(clip.maintainAudioPitch);
            const targetTime = clip.sourceIn + getClipLocalTime(clip, t);
            if (Math.abs(el.currentTime - targetTime) > 0.25) el.currentTime = targetTime;
            const animatedVolume = (clip.keyframes.volume?.length ?? 0) > 0
              ? evaluateClipTransform(clip, t).volume ?? clip.volume
              : clip.volume;
            const localTime = Math.max(0, t - clip.start);
            let fadeGain = 1;
            if (clip.fadeIn > 0) fadeGain *= Math.min(1, localTime / clip.fadeIn);
            if (clip.fadeOut > 0) fadeGain *= Math.min(1, (clip.duration - localTime) / clip.fadeOut);
            const duckGain = activeVoiceovers.length > 0 && !clip.isVoiceover ? dbToGain(-duckDb) : 1;
            const dbGain = dbToGain(track?.volumeDb ?? 0);
            el.volume = chain ? 1 : Math.min(1, Math.max(0, (animatedVolume / 100) * fadeGain * duckGain * dbGain * 0.8));
            if (el.paused) el.play().catch(() => {});
          } else if (!el.paused) el.pause();
        }
      }

      // Trigger one-shot transition SFX when playhead enters an SFX clip
      if (ctx) {
        for (const clip of clips) {
          if (
            clip.kind !== 'audio' ||
            !clip.synthPreset ||
            !clip.synthPreset.startsWith('sfx-')
          ) {
            continue;
          }
          const inWindow =
            t >= clip.start &&
            t <= Math.min(clip.start + 0.18, clip.start + clip.duration);
          if (!inWindow) {
            if (t < clip.start || t > clip.start + clip.duration) {
              this.triggeredSfxClips.delete(clip.id);
            }
            continue;
          }
          if (this.triggeredSfxClips.has(clip.id)) continue;
          const track = tracks.find((tr) => tr.id === clip.trackId);
          if (!track || track.muted || (hasSoloTrack && !track.solo) || !shouldPlayAudioLayer(clip, clips)) continue;

          this.triggeredSfxClips.add(clip.id);
          const dbMult = dbToGain(track.volumeDb ?? 0);
          const gainVal = Math.max(
            0.03,
            Math.min(0.5, (clip.volume / 100) * dbMult * 0.24)
          );
          this.playSfxPreset(ctx, clip.synthPreset as SfxPresetName, gainVal, track);
        }
      }

      // Trigger procedural cinema synth notes on 250ms grid for built-in stems
      const stepIndex = Math.floor(t * 4);
      if (stepIndex === lastStepIndex || !ctx) return;
      lastStepIndex = stepIndex;

      for (const clip of clips) {
        if (
          clip.kind !== 'audio' ||
          !clip.synthPreset ||
          clip.synthPreset.startsWith('sfx-')
        ) {
          continue;
        }
        if (t < clip.start || t > clip.start + clip.duration) continue;
        const track = tracks.find((tr) => tr.id === clip.trackId);
        if (!track || track.muted || (hasSoloTrack && !track.solo) || !shouldPlayAudioLayer(clip, clips)) continue;

        const localT = t - clip.start;
        let fadeGain = 1;
        if (clip.fadeIn > 0 && localT < clip.fadeIn) {
          fadeGain = localT / clip.fadeIn;
        }
        if (clip.fadeOut > 0 && clip.duration - localT < clip.fadeOut) {
          fadeGain = Math.min(
            fadeGain,
            (clip.duration - localT) / clip.fadeOut
          );
        }
        const dbMult = dbToGain(track.volumeDb ?? 0);
        const gainVal = Math.max(
          0,
          Math.min(1, (clip.volume / 100) * fadeGain * dbMult * 0.08)
        );
        if (gainVal <= 0.002) continue;

        this.triggerSynthStep(
          ctx,
          clip.synthPreset as 'ambient-pulse' | 'percussion-drive',
          stepIndex,
          gainVal,
          track
        );
      }
    }, 50);
  }

  private connectWithTrackFx(
    ctx: AudioContext,
    sourceNode: AudioNode,
    track?: TimelineTrack
  ) {
    if (!track) {
      sourceNode.connect(ctx.destination);
      return;
    }
    const low = ctx.createBiquadFilter();
    low.type = 'lowshelf';
    low.frequency.value = 120;
    low.gain.value = track.eqLow ?? 0;

    const mid = ctx.createBiquadFilter();
    mid.type = 'peaking';
    mid.frequency.value = 1000;
    mid.Q.value = 1.0;
    mid.gain.value = track.eqMid ?? 0;

    const high = ctx.createBiquadFilter();
    high.type = 'highshelf';
    high.frequency.value = 6000;
    high.gain.value = track.eqHigh ?? 0;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = track.compressor ? -20 : 0;
    comp.ratio.value = track.compressor ? 4 : 1;

    const pan = ctx.createStereoPanner();
    pan.pan.value = track.pan ?? 0;

    sourceNode.connect(low);
    low.connect(mid);
    mid.connect(high);
    high.connect(comp);
    comp.connect(pan);
    pan.connect(ctx.destination);
  }

  private playSfxPreset(
    ctx: AudioContext,
    preset: SfxPresetName,
    gainVal: number,
    track?: TimelineTrack
  ) {
    const match = /^sfx-pack-(\d+)$/.exec(preset);
    const variant = match ? Number(match[1]) : 0;
    const families = ['sfx-whoosh', 'sfx-glitch', 'sfx-boom', 'sfx-shimmer'] as const;
    const family = match
      ? families[(Math.max(1, variant) - 1) % families.length]
      : preset as typeof families[number];
    this.triggerTransitionSfx(ctx, family, gainVal, track, variant);
  }

  private triggerTransitionSfx(
    ctx: AudioContext,
    preset: 'sfx-whoosh' | 'sfx-glitch' | 'sfx-boom' | 'sfx-shimmer',
    gainVal: number,
    track?: TimelineTrack,
    variant = 0
  ) {
    try {
      const now = ctx.currentTime;
      const pitch = variant > 0 ? 0.65 + ((variant * 37) % 70) / 100 : 1;
      if (preset === 'sfx-whoosh') {
        const bufferSize = Math.floor(ctx.sampleRate * 0.45);
        const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) {
          data[i] = Math.random() * 2 - 1;
        }
        const noise = ctx.createBufferSource();
        noise.buffer = buffer;

        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.Q.setValueAtTime(2.5, now);
        filter.frequency.setValueAtTime(180 * pitch, now);
        filter.frequency.exponentialRampToValueAtTime(2400 * pitch, now + 0.18);
        filter.frequency.exponentialRampToValueAtTime(260 * pitch, now + 0.44);

        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.14);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.44);

        noise.connect(filter);
        filter.connect(gain);
        this.connectWithTrackFx(ctx, gain, track);
        noise.start(now);
        noise.stop(now + 0.45);
      } else if (preset === 'sfx-glitch') {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(840 * pitch, now);
        osc.frequency.setValueAtTime(210 * pitch, now + 0.05);
        osc.frequency.setValueAtTime(1240 * pitch, now + 0.1);
        osc.frequency.setValueAtTime(140 * pitch, now + 0.15);
        gain.gain.setValueAtTime(gainVal * 0.7, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
        osc.connect(gain);
        this.connectWithTrackFx(ctx, gain, track);
        osc.start(now);
        osc.stop(now + 0.25);
      } else if (preset === 'sfx-boom') {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(145 * pitch, now);
        osc.frequency.exponentialRampToValueAtTime(34 * pitch, now + 0.45);
        gain.gain.setValueAtTime(gainVal * 1.4, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);
        osc.connect(gain);
        this.connectWithTrackFx(ctx, gain, track);
        osc.start(now);
        osc.stop(now + 0.56);
      } else {
        const freqs = [523.25, 659.25, 783.99, 1046.5].map((frequency) => frequency * pitch);
        freqs.forEach((f, idx) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(f, now + idx * 0.03);
          gain.gain.setValueAtTime(0.0001, now + idx * 0.03);
          gain.gain.exponentialRampToValueAtTime(
            gainVal * 0.35,
            now + idx * 0.03 + 0.06
          );
          gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);
          osc.connect(gain);
          this.connectWithTrackFx(ctx, gain, track);
          osc.start(now + idx * 0.03);
          osc.stop(now + 0.56);
        });
      }
    } catch {
      // Ignore audio errors
    }
  }

  private triggerSynthStep(
    ctx: AudioContext,
    preset: 'ambient-pulse' | 'percussion-drive',
    stepIndex: number,
    gainVal: number,
    track?: TimelineTrack
  ) {
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      if (preset === 'ambient-pulse') {
        const scale = [110, 130.81, 164.81, 196, 220, 164.81, 146.83, 130.81];
        const freq = scale[stepIndex % scale.length];
        osc.type = stepIndex % 4 === 0 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq, now);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
        osc.connect(gain);
        this.connectWithTrackFx(ctx, gain, track);
        osc.start(now);
        osc.stop(now + 0.3);
      } else {
        osc.type = 'sine';
        const isHit = stepIndex % 2 === 0;
        osc.frequency.setValueAtTime(isHit ? 95 : 150, now);
        osc.frequency.exponentialRampToValueAtTime(36, now + 0.14);
        gain.gain.setValueAtTime(gainVal * 1.4, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
        osc.connect(gain);
        this.connectWithTrackFx(ctx, gain, track);
        osc.start(now);
        osc.stop(now + 0.18);
      }
    } catch {
      // Ignore audio errors
    }
  }

  public stopPlayback() {
    this.isPlaying = false;
    this.triggeredSfxClips.clear();
    if (this.pulseInterval !== null) {
      window.clearInterval(this.pulseInterval);
      this.pulseInterval = null;
    }
    this.audioElements.forEach((el) => {
      if (!el.paused) el.pause();
    });
    for (const clipId of this.reverseSources.keys()) this.stopReverseSource(clipId);
  }
}

export const audioEngine = new StudioAudioEngine();

export function computeTrackVuLevels(
  track: TimelineTrack,
  clips: TimelineClip[],
  playheadTime: number,
  hasSolo: boolean
): { left: number; right: number } {
  if (track.muted || (hasSolo && !track.solo)) {
    return { left: 0, right: 0 };
  }
  const active = clips.filter(
    (c) =>
      c.trackId === track.id &&
      shouldPlayAudioLayer(c, clips) &&
      playheadTime >= c.start &&
      playheadTime <= c.start + c.duration
  );
  if (active.length === 0) return { left: 0, right: 0 };

  let level = 0;
  for (const c of active) {
    const wf = c.waveform;
    const progress = (playheadTime - c.start) / Math.max(0.1, c.duration);
    const peak = wf && wf.length > 0
      ? wf[Math.min(wf.length - 1, Math.floor(progress * wf.length))]
      : 0.45 + 0.35 * Math.abs(Math.sin(playheadTime * 6));
    level = Math.max(level, peak * (c.volume / 100));
  }
  const dbFactor = dbToGain(track.volumeDb ?? 0);
  const compFactor = track.compressor ? 1.15 : 1.0;
  const master = Math.min(1, level * dbFactor * compFactor);
  const pan = track.pan ?? 0;
  const left = Math.min(1, master * (pan <= 0 ? 1 : 1 - pan * 0.75));
  const right = Math.min(1, master * (pan >= 0 ? 1 : 1 + pan * 0.75));
  return { left, right };
}
