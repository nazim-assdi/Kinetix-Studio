import type {
  CompositionSettings,
  EffectItem,
  TimelineClip,
  TimelineTrack,
} from '../types/editor';
import {
  awaitMediaReadyForFrame,
  MediaCache,
  prepareOfxTimelineTransitionsForFrame,
  renderCompositionFrame,
} from './canvasRenderer';
import type { GpuRenderSource, WebGpuRenderExecutor } from './gpuRenderExecutor';
import type { GpuRenderNode, GpuTextureFormat } from './gpuRenderGraph';
import { findAdjacentOutgoingClip, getTransitionProgress } from '../engine/transitions';
import { getClipTimelineTime } from '../engine/keyframes';
import { evaluateEffectStackAtTime } from '../engine/effectKeyframes';
import { resolveWorldTransform } from '../engine/math3d';

export interface GpuTimelineFrame {
  image: ImageData;
  width: number;
  height: number;
  layerCount: number;
  passCount: number;
  workingFormat: 'rgba16float';
  outputFormat: 'rgba8unorm';
}

export class GpuTimelineUnsupportedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GpuTimelineUnsupportedError';
  }
}

interface TransitionPair {
  id: string;
  outgoing: TimelineClip;
  incoming: TimelineClip;
  progress: number;
}

interface TimelinePassPlan {
  nodes: GpuRenderNode[];
  sources: Map<string, GpuRenderSource>;
  width: number;
  height: number;
  layerCount: number;
}

function resolveBackingSize(
  width: number,
  height: number,
  renderScale: number
): { width: number; height: number; scale: number } {
  const requestedScale = Math.max(0.35, Math.min(1.5, renderScale));
  const maxBackingPixels = 16_777_216;
  const safeScale = Math.min(
    requestedScale,
    Math.sqrt(maxBackingPixels / Math.max(1, width * height)),
    8192 / Math.max(1, width),
    8192 / Math.max(1, height)
  );
  return {
    width: Math.max(1, Math.round(width * safeScale)),
    height: Math.max(1, Math.round(height * safeScale)),
    scale: safeScale,
  };
}

function resource(
  id: string,
  width: number,
  height: number,
  format: GpuTextureFormat
) {
  return { id, width, height, format };
}

function addRasterSource(
  nodes: GpuRenderNode[],
  sources: Map<string, GpuRenderSource>,
  id: string,
  canvas: GpuRenderSource,
  width: number,
  height: number,
  persistent = false
): string {
  const sourceId = id + ':upload';
  const linearId = id + ':linear';
  nodes.push({
    id: id + ':source',
    kind: 'source',
    inputs: [],
    output: resource(sourceId, width, height, 'rgba8unorm'),
    label: id + ' RGBA8 source upload',
  });
  nodes.push({
    id: id + ':linearize',
    kind: 'transform',
    inputs: [sourceId],
    output: { ...resource(linearId, width, height, 'rgba16float'), persistent },
    label: id + ' linear RGBA16F working layer',
    parameters: { decodeSrgb: true },
  });
  sources.set(sourceId, canvas);
  return linearId;
}


function scaleCanvasSource(
  source: HTMLCanvasElement,
  width: number,
  height: number
): HTMLCanvasElement {
  if (source.width === width && source.height === height) return source;
  const scaled = document.createElement('canvas');
  scaled.width = width;
  scaled.height = height;
  const context = scaled.getContext('2d');
  if (!context) throw new Error('Could not resize the native OpenFX transition layer for GPU composition.');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, 0, 0, width, height);
  return scaled;
}

function renderIsolatedClip(
  clip: TimelineClip,
  composition: CompositionSettings,
  tracks: TimelineTrack[],
  clips: TimelineClip[],
  playheadTime: number,
  mediaCache: MediaCache,
  renderScale: number,
  isPlaying: boolean,
  previewOverflow: number
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  renderCompositionFrame({
    canvas,
    composition,
    tracks,
    clips,
    playheadTime,
    selectedClipId: null,
    showSafeMargins: false,
    showTransparencyGrid: true,
    showWireframes: false,
    cameraAngle: 'active',
    penDraftPoints: [],
    isPlaying,
    mediaCache,
    drawGizmo: false,
    activeTool: 'select',
    renderScale,
    previewOverflow,
    renderOnlyClipIds: [clip.id],
    ignoreTransitions: true,
    ignoreClipBlendModes: true,
    showSequenceBoundary: false,
  });
  return canvas;
}

function resolveAdjustmentParameters(effects: EffectItem[]): {
  brightness: number;
  contrast: number;
  saturation: number;
} {
  const enabledEffects = effects.filter((item) => item.enabled);
  if (enabledEffects.length > 1) {
    throw new GpuTimelineUnsupportedError(
      'Stacked adjustment effects still use the Canvas2D reference renderer to preserve effect ordering and exact appearance.'
    );
  }
  let brightness = 1;
  let contrast = 1;
  let saturation = 1;
  for (const effect of effects.filter((item) => item.enabled)) {
    if (effect.type === 'color') {
      brightness *= Math.max(0, (effect.params.exposure ?? 100) / 100);
      contrast *= Math.max(0, (effect.params.contrast ?? 100) / 100);
      saturation *= Math.max(0, (effect.params.saturation ?? 100) / 100);
      if (Math.abs(effect.params.hue ?? 0) > 0.001) {
        throw new GpuTimelineUnsupportedError('Hue rotation on adjustment layers is still routed through the Canvas2D reference renderer.');
      }
    } else if (effect.type === 'exposure') {
      brightness *= Math.pow(2, Math.max(-8, Math.min(8, effect.params.stops ?? 0)));
    } else if (effect.type === 'blackwhite') {
      saturation = 0;
    } else if (effect.type === 'hue_sat') {
      if (Math.abs(effect.params.hue ?? 0) > 0.001 || Math.abs((effect.params.lightness ?? 100) - 100) > 0.001) {
        throw new GpuTimelineUnsupportedError('Hue/saturation adjustment-layer controls beyond saturation require the Canvas2D reference path.');
      }
      saturation *= Math.max(0, (effect.params.saturation ?? 100) / 100);
    } else {
      throw new GpuTimelineUnsupportedError(
        'The "' + effect.name + '" adjustment effect does not yet have a GPU kernel; use the CPU fallback for this frame.'
      );
    }
  }
  return {
    brightness: Math.max(0, Math.min(8, brightness)),
    contrast: Math.max(0, Math.min(8, contrast)),
    saturation: Math.max(0, Math.min(8, saturation)),
  };
}

function buildTransitionPairs(
  clips: TimelineClip[],
  visibleTrackIds: Set<string>,
  playheadTime: number,
  fps: number
): { pairs: TransitionPair[]; byClipId: Map<string, TransitionPair>; ids: Set<string> } {
  const pairs: TransitionPair[] = [];
  const byClipId = new Map<string, TransitionPair>();
  const ids = new Set<string>();
  for (const incoming of clips) {
    const transition = incoming.transitionIn;
    if (!transition || !visibleTrackIds.has(incoming.trackId)) continue;
    const outgoing = findAdjacentOutgoingClip(clips, incoming, fps);
    if (!outgoing) continue;
    const half = transition.duration / 2;
    if (playheadTime < incoming.start - half || playheadTime > incoming.start + half) continue;
    const pair = {
      id: incoming.id,
      outgoing,
      incoming,
      progress: getTransitionProgress(transition, incoming.start, playheadTime),
    };
    pairs.push(pair);
    byClipId.set(outgoing.id, pair);
    byClipId.set(incoming.id, pair);
    ids.add(outgoing.id);
    ids.add(incoming.id);
  }
  return { pairs, byClipId, ids };
}

function buildConsumedMatteIds(
  tracks: TimelineTrack[],
  clips: TimelineClip[],
  visibleTrackIds: Set<string>,
  playheadTime: number
): Set<string> {
  const consumed = new Set<string>();
  const order = tracks.filter((track) => track.kind === 'video');
  for (let index = 0; index < order.length; index++) {
    const track = order[index];
    if (!visibleTrackIds.has(track.id)) continue;
    const targetClips = clips.filter((clip) =>
      clip.trackId === track.id &&
      clip.trackMatte && clip.trackMatte !== 'none' &&
      playheadTime >= clip.start && playheadTime <= clip.start + clip.duration
    );
    if (!targetClips.length || index === 0) continue;
    const matteTrack = order[index - 1];
    for (const target of targetClips) {
      // Match the Canvas2D reference renderer: each target resolves the first
      // active matte clip on the immediately adjacent track above it.
      const matteClip = clips.find((clip) =>
        clip.trackId === matteTrack.id &&
        clip.kind !== 'camera' && clip.kind !== 'light' && clip.kind !== 'adjustment' &&
        playheadTime >= clip.start && playheadTime <= clip.start + clip.duration
      );
      if (matteClip && target.trackMatte && target.trackMatte !== 'none') {
        consumed.add(matteClip.id);
      }
    }
  }
  return consumed;
}

function addCompositePass(
  nodes: GpuRenderNode[],
  id: string,
  backdrop: string,
  foreground: string,
  width: number,
  height: number,
  blendMode: TimelineClip['blendMode']
): string {
  const output = id + ':composited';
  nodes.push({
    id,
    kind: 'composite',
    inputs: [backdrop, foreground],
    output: resource(output, width, height, 'rgba16float'),
    label: id,
    parameters: { opacity: 1, blendMode },
  });
  return output;
}

async function buildTimelinePassPlan(options: {
  composition: CompositionSettings;
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  playheadTime: number;
  mediaCache: MediaCache;
  renderScale: number;
  isPlaying: boolean;
  previewOverflow: number;
}): Promise<TimelinePassPlan> {
  const { composition, tracks, clips, playheadTime, mediaCache, renderScale, isPlaying } = options;
  const overflow = Math.max(0, Math.min(640, Math.round(options.previewOverflow)));
  const stageWidth = composition.width + overflow * 2;
  const stageHeight = composition.height + overflow * 2;
  const backing = resolveBackingSize(stageWidth, stageHeight, renderScale);
  const workingComposition = { ...composition };
  const nodes: GpuRenderNode[] = [];
  const sources = new Map<string, GpuRenderSource>();
  const background = document.createElement('canvas');
  background.width = backing.width;
  background.height = backing.height;
  const backgroundContext = background.getContext('2d');
  if (!backgroundContext) throw new Error('Could not create the GPU sequence background texture.');
  backgroundContext.fillStyle = composition.backgroundColor || '#090A0D';
  backgroundContext.fillRect(
    Math.round(overflow * backing.scale),
    Math.round(overflow * backing.scale),
    Math.round(composition.width * backing.scale),
    Math.round(composition.height * backing.scale)
  );
  let accumulator = addRasterSource(
    nodes, sources, 'sequence-background', background, backing.width, backing.height
  );
  let passIndex = 0;
  let layerCount = 0;

  const videoTracks = [...tracks].filter((track) => track.kind === 'video').reverse();
  const hasSoloTrack = videoTracks.some((track) => track.solo);
  const visibleTrackIds = new Set(
    videoTracks
      .filter((track) => track.visible && (!hasSoloTrack || track.solo))
      .map((track) => track.id)
  );
  const transitions = buildTransitionPairs(clips, visibleTrackIds, playheadTime, composition.fps);
  const consumedMatteIds = buildConsumedMatteIds(tracks, clips, visibleTrackIds, playheadTime);

  const addClipLayer = (clip: TimelineClip, key: string): string => {
    const id = addRasterSource(
      nodes,
      sources,
      key,
      () => renderIsolatedClip(
        clip, workingComposition, tracks, clips, playheadTime,
        mediaCache, backing.scale, isPlaying, overflow
      ),
      backing.width,
      backing.height
    );
    layerCount += 1;
    return id;
  };

  for (const track of videoTracks) {
    if (!visibleTrackIds.has(track.id)) continue;
    const activeClips = clips.filter((clip) =>
      clip.trackId === track.id &&
      clip.kind !== 'camera' && clip.kind !== 'light' && clip.kind !== 'audio' &&
      !consumedMatteIds.has(clip.id) &&
      ((playheadTime >= clip.start && playheadTime <= clip.start + clip.duration) ||
        transitions.ids.has(clip.id))
    );
    activeClips.sort((a, b) => {
      if (!a.is3D && !b.is3D) return 0;
      const wa = resolveWorldTransform(a, clips, playheadTime);
      const wb = resolveWorldTransform(b, clips, playheadTime);
      return wb.z - wa.z;
    });

    const handledTransitions = new Set<string>();
    for (const clip of activeClips) {
      const pair = transitions.byClipId.get(clip.id);
      if (pair) {
        if (handledTransitions.has(pair.id)) continue;
        handledTransitions.add(pair.id);
        const transition = pair.incoming.transitionIn;
        if (!transition) continue;

        let transitionLayer: string;
        if (transition.style === 'ofx') {
          const cached = mediaCache.ofxTransitionFrames.get(transition.id);
          const expectedFrame = Math.round(playheadTime * Math.max(1, composition.fps));
          if (!cached || cached.frameIndex !== expectedFrame) {
            throw new GpuTimelineUnsupportedError('The native OpenFX transition frame is not ready for this GPU render.');
          }
          transitionLayer = addRasterSource(
            nodes, sources, 'ofx-transition-' + pair.id,
            () => scaleCanvasSource(cached.canvas, backing.width, backing.height),
            backing.width, backing.height
          );
        } else {
          const outgoing = addClipLayer(pair.outgoing, 'transition-from-' + pair.id);
          const incoming = addClipLayer(pair.incoming, 'transition-to-' + pair.id);
          const transitionOutput = 'transition-' + pair.id + ':output';
          nodes.push({
            id: 'transition-' + pair.id,
            kind: 'transition',
            inputs: [outgoing, incoming],
            output: resource(transitionOutput, backing.width, backing.height, 'rgba16float'),
            label: transition.name,
            parameters: {
              mixAmount: pair.progress,
              intensity: transition.intensity,
              transitionStyle: transition.style === 'dip-black' ? 'dip-black'
                : transition.style === 'dip-white' ? 'dip-white'
                  : transition.style === 'wipe' ? 'wipe'
                    : transition.style === 'push' ? 'push'
                      : transition.style === 'zoom' ? 'zoom' : 'cross-dissolve',
              direction: transition.direction,
            },
          });
          transitionLayer = transitionOutput;
        }
        accumulator = addCompositePass(
          nodes, 'composite-transition-' + pair.id, accumulator,
          transitionLayer, backing.width, backing.height, pair.incoming.blendMode
        );
        passIndex += 1;
        continue;
      }

      if (clip.kind === 'adjustment') {
        const evaluatedEffects = evaluateEffectStackAtTime(clip.effects, getClipTimelineTime(clip, playheadTime));
        const parameters = resolveAdjustmentParameters(evaluatedEffects);
        if (!clip.effects.some((effect) => effect.enabled)) continue;
        const output = 'adjustment-' + clip.id + ':' + (++passIndex);
        nodes.push({
          id: 'adjustment-' + clip.id + '-' + passIndex,
          kind: 'effect',
          inputs: [accumulator],
          output: resource(output, backing.width, backing.height, 'rgba16float'),
          label: clip.name,
          parameters,
        });
        accumulator = output;
        continue;
      }

      const layer = addClipLayer(clip, 'layer-' + clip.id);
      accumulator = addCompositePass(
        nodes, 'composite-layer-' + clip.id, accumulator,
        layer, backing.width, backing.height, clip.blendMode
      );
      passIndex += 1;
    }
  }

  nodes.push({
    id: 'tone-map-output',
    kind: 'output',
    inputs: [accumulator],
    output: resource('sequence-output', backing.width, backing.height, 'rgba8unorm'),
    label: 'Linear-to-sRGB display output',
    parameters: { toneMap: 'none' },
  });

  return { nodes, sources, width: backing.width, height: backing.height, layerCount };
}

/**
 * Shared GPU frame entry point used by the Program Monitor and offline export.
 *
 * Existing clip geometry/media/effect generation remains the Canvas2D reference
 * rasterizer so text, vectors, temporal media, person mattes and 3D projection
 * retain their existing behavior. The complete layer assembly stage—track order,
 * transitions, adjustment passes, blend modes, linear RGBA16F compositing and
 * final tone mapping—runs through WebGPU. This is a hybrid render pipeline, not
 * a claim that every individual legacy effect has been ported to WGSL.
 */
export async function renderTimelineFrameGpu(options: {
  executor: WebGpuRenderExecutor;
  composition: CompositionSettings;
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  playheadTime: number;
  mediaCache: MediaCache;
  isPlaying?: boolean;
  renderScale?: number;
  previewOverflow?: number;
}): Promise<GpuTimelineFrame> {
  const {
    executor,
    composition,
    tracks,
    clips,
    playheadTime,
    mediaCache,
    isPlaying = false,
    renderScale = 1,
    previewOverflow = 0,
  } = options;
  if (!isPlaying) {
    await awaitMediaReadyForFrame(mediaCache, clips, playheadTime, composition.fps);
  }
  await prepareOfxTimelineTransitionsForFrame(mediaCache, composition, clips, playheadTime);
  const plan = await buildTimelinePassPlan({
    composition,
    tracks,
    clips,
    playheadTime,
    mediaCache,
    renderScale,
    isPlaying,
    previewOverflow,
  });
  const result = await executor.render(plan.nodes, 'tone-map-output', plan.sources);
  try {
    const image = await result.readback();
    return {
      image,
      width: plan.width,
      height: plan.height,
      layerCount: plan.layerCount,
      passCount: plan.nodes.length,
      workingFormat: 'rgba16float',
      outputFormat: 'rgba8unorm',
    };
  } finally {
    result.destroy();
  }
}
