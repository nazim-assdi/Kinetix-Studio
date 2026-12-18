import test from 'node:test';
import { findAudioAlignment } from './audioSync';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { formatTimecode, snapToFrame, findSnapTime } from './timecode';
import { resolveGeminiApiKey } from './aiConfig';
import { applyCubeLutToCanvas, parseCubeLut, sampleCubeLut } from './lut';
import { applyKeyingToPixels, applySpillSuppressToPixels } from './keying';
import { decodeRotoAlpha, encodeRotoAlpha, processRotoAlpha, segmentRotoSubject } from './rotoBrush';
import { propagateRotoMatteFrame } from './rotoTracking';
import {
  applyHslSecondaryToPixels,
  applyLumetriBuiltInLookToPixels,
  applyLumetriCreativeToPixels,
  applyLumetriRgbCurvesToPixels,
  applyLumetriSecondaryCurvesToPixels,
  applyLumetriSharpenToPixels,
  resolveActiveColorGrade,
} from './lumetri';
import { DEFAULT_TIMELINE_TRANSITION, createTimelineTransition, findAdjacentOutgoingClip, findNearestTransitionPair, resolveTransitionPairForClip, getTransitionProgress } from './transitions';
import { resolveExportRange } from './exportRange';
import {
  interpolateKeyframes,
  sampleMotionPath,
  evaluateAnimatableValue,
  evaluateClipMask,
  evaluateClipTransform,
  moveKeyframe,
  upsertKeyframe,
  togglePropertyKeyframing,
  solveCubicBezier,
  getClipLocalTime,
  getClipSpeedAtLocalTime,
  getClipSourceElapsedTime,
  speedDurationPercentToPlaybackRate,
  playbackRateToSpeedDurationPercent,
  updateMaskAtTime,
} from './keyframes';
import {
  splitClipAtTime,
  splitClipsAtTime,
  createCompanionAudioClip,
  trimClipEdge,
  createEffectInstance,
  dedupeEffectStack,
  findAvailableTrackForInsertion,
  EFFECT_LIBRARY,
  EFFECT_CATEGORY_ORDER,
  rippleDeleteClip,
  rippleDeleteGap,
  duplicateClip,
  freezeFrameClip,
} from './timelineOps';
import {
  resolveWorldTransform,
  projectLayerThroughCamera,
  projectLayerPointThroughCamera,
  resolveCameraViewState,
  computeLightShading,
  computeAnchorScreenCenter,
  applyLumaMatteToPixels,
  applyAlphaMatteToPixels,
  reparentClipPreservingWorldTransform,
  quaternionFromEuler,
  rotateVector3,
  createPolygonalApertureKernel,
  sampleGoboImageMask,
} from './math3d';
import { applyMotionPresetToClip } from '../data/motionPresets';
import { findStaleAudioClipIds, reverseAudioSamples } from '../audio/audioEngine';
import { applyCatalogMotionVariant, buildCatalogColorGrade } from './catalogVariants';
import { MEGA_CATALOG, DAVINCI_LUTS } from '../data/megaCatalog';
import { PROCEDURAL_TEXTURE_CATALOG, PROCEDURAL_TEXTURE_PRESETS } from '../data/textureLibrary';
import { GRAPHIC_ICON_CATALOG, GRAPHIC_ICON_PRESETS, GRADIENT_ARTWORK_CATALOG, GRADIENT_ARTWORK_PRESETS, renderGraphicSvgMarkup } from '../data/graphicAssetLibrary';
import { SFX_LIBRARY } from '../data/sfxLibrary';
import { evaluateEffectParamValue, evaluateEffectStackAtTime, isEffectActiveAtTime, toggleEffectParamKeyframe, toggleEffectParamKeyframing, upsertEffectParamKeyframe } from './effectKeyframes';
import { BUILT_IN_EFFECT_TEMPLATES, createEffectStackTemplate, instantiateEffectStack, parseEffectStackTemplate } from './effectTemplates';
import {
  parsePsdLayersFromBuffer,
  parseIllustratorLayersFromText,
  parseSvgPathData,
} from './layerImporter';
import { analyzeMotionTrack, applyTrackPointsToTargetClip } from './motionTracker';
import { evaluateExpression, validateExpressionSyntax } from './expressions';
import { evaluateTextAnimatorColor, evaluateTextAnimatorProperty, evaluateTextAnimatorWeights, evaluateTextContentAtTime, interpolateTextContent, evaluateTextTrimPathValue, mixTextColor } from './textAnimator';
import { KINETIX_EFFECT_SDK_VERSION, listRegisteredEffectPlugins, registerEffectPlugin, renderRegisteredPluginEffect } from './effectPlugins';
import { computeVideoScopes, generateSrtSubtitles } from './scopes';
import { parseSrtSubtitles } from './srt';
import { muxWebMVideo } from './webmMuxer';
import { TimelineClip } from '../types/editor';
import { TEXT_ANIMATORS, getTextAnimatorDefinition } from '../data/textAnimators';
import { TEXT_DESIGNS } from '../data/textDesigns';
import { normalizeTrimIntervals, traceAlphaContours } from './textOutline';
import { COLOR_PALETTES } from '../data/colorPalettes';
import { addFusionConnection, createDefaultFusionGraph, mergeFusionGraphWithClip, orderFusionEffectIds, wouldCreateFusionCycle } from './fusionGraph';
import { createClothRig, createSoftBodyRig, createFEMSoftBody, createFluidRig, createHairRig, SPHFluidSimulation, VerletSpringSystem, type HairGroomController } from './sceneSimulations3d';
import { StableFluidVolumeSimulation, PhysicsParticleEmitter, type VolumeEmitterSettings } from './volumetricFluid3d';
import { createFEMSoftBodyRig, sweepPointAgainstAabb } from './femTetrahedral3d';
import { TriangleSurfaceBvh, TriangleColliderBroadPhase, resolveTriangleMeshCollisions, TriangleSelfCollisionSolver, collectTriangleColliderMeshes } from './triangleCollision3d';
import { getText3DPreviewAspect, resolveText3DMode } from './text3dAnimatorRenderer';
import { WebGpuFluidComputeBackend } from './webgpuFluidCompute';
import { inpaintRgba } from './contentAwareFill';
import { connectColorNodes, createDefaultColorNodeGraph, disconnectColorNodeConnection, evaluateColorNodeGraph, updateColorNode } from './colorGraph';
import { DEFAULT_COLOR_GRADE } from '../data/megaCatalog';
import { applyCelShading, applyLowPolyShading, applyMorphShape, applyProceduralSurfaceRelief, voxelizeMesh } from './scenePostEffects3d';

test('automatic audio sync aligns delayed clap transients with a bounded timeline offset', () => {
  const reference = Array.from({ length: 600 }, () => 0);
  const candidate = Array.from({ length: 600 }, () => 0);
  const delaySamples = 14;
  for (const index of [70, 180, 305, 470]) {
    reference[index] = 0.8;
    reference[index + 1] = 0.8;
    candidate[index + delaySamples] = 0.8;
    candidate[index + delaySamples + 1] = 0.8;
  }
  const match = findAudioAlignment(reference, candidate, 0.05);
  assert.ok(Math.abs(match.offset + delaySamples * 0.05) <= 0.05);
  assert.ok(match.confidence > 0.8);
  assert.ok(match.separation > 0.1);

  const silent = findAudioAlignment(new Array(100).fill(0), new Array(100).fill(0), 0.05);
  assert.equal(silent.confidence, -1);
  assert.equal(silent.separation, 0);
});

function makeClip(overrides: Partial<TimelineClip> = {}): TimelineClip {
  return {
    id: 'clip_test',
    assetId: 'asset_1',
    trackId: 'track_v1',
    name: 'Test Clip',
    kind: 'image',
    start: 2,
    duration: 4,
    sourceIn: 0,
    is3D: false,
    blendMode: 'normal',
    transform: {
      x: 0,
      y: 0,
      z: 0,
      scale: 100,
      rotation: 0,
      rotationX: 0,
      rotationY: 0,
      opacity: 100,
    },
    keyframes: {},
    effects: [],
    volume: 100,
    fadeIn: 0,
    fadeOut: 0,
    colorLabel: '#3B82F6',
    ...overrides,
  };
}



test('export automatically ends at the furthest layer end, ignoring sequence length and work area', () => {
  const range = resolveExportRange([
    { start: 0, duration: 12 },
    { start: 18, duration: 9 },
  ]);
  assert.equal(range.startSec, 0);
  assert.equal(range.lastLayerEndTime, 27);
  assert.equal(range.endSec, 27);
  assert.equal(range.exportDuration, 27);
});

test('export duration follows the largest layer end', () => {
  const range = resolveExportRange([{ start: 0, duration: 16 }, { start: 32, duration: 3 }]);
  assert.equal(range.endSec, 35);
  assert.equal(range.exportDuration, 35);
});

test('empty timelines retain a minimal valid render duration', () => {
  const range = resolveExportRange([]);
  assert.equal(range.endSec, 0.2);
  assert.equal(range.exportDuration, 0.2);
});

test('new clips move off an occupied target lane and use only a time-available unlocked lane', () => {
  const makeTrack = (id: string, locked = false) => ({
    id,
    name: id,
    kind: 'video' as const,
    muted: false,
    solo: false,
    locked,
    visible: true,
    targeted: true,
    syncLocked: true,
    height: 48,
  });
  const top = makeTrack('track_v2');
  const lower = makeTrack('track_v1');
  const occupyingTop = makeClip({ id: 'top-occupant', trackId: top.id, start: 1, duration: 5 });

  assert.equal(
    findAvailableTrackForInsertion([top, lower], [occupyingTop], 'video', 2, 3, top.id),
    lower.id,
    'an occupied explicit target must fall back to another empty video lane'
  );
  assert.equal(
    findAvailableTrackForInsertion([top, lower], [occupyingTop], 'video', 8, 2, top.id),
    top.id,
    'a different non-overlapping time range may reuse the preferred lane'
  );
  const occupyingLower = makeClip({ id: 'lower-occupant', trackId: lower.id, start: 2, duration: 3 });
  assert.equal(
    findAvailableTrackForInsertion([top, lower], [occupyingTop, occupyingLower], 'video', 2, 3, top.id),
    null,
    'when every video lane is occupied, the caller must create a new track'
  );
  assert.equal(
    findAvailableTrackForInsertion([makeTrack('locked', true), lower], [occupyingLower], 'video', 2, 3, 'locked'),
    null,
    'locked lanes are never selected for new clips'
  );
});

test('all 200 named text animation presets have distinct identities and per-preset timing', () => {
  assert.equal(TEXT_ANIMATORS.length, 200);
  assert.equal(new Set(TEXT_ANIMATORS.map((animator) => animator.id)).size, 200);
  assert.equal(new Set(TEXT_ANIMATORS.map((animator) => animator.duration)).size, 200);
  for (const animator of TEXT_ANIMATORS) {
    const resolved = getTextAnimatorDefinition(animator.id);
    assert.equal(resolved?.family, animator.family);
    assert.equal(resolved?.variant, animator.variant);
    assert.ok(animator.duration >= 0.42 && animator.duration <= 1.22);
    assert.ok(animator.intensity >= 0.82 && animator.intensity <= 1.18);
  }
});

test('Pen motion paths drive position by path length and support auto-orientation', () => {
  const path = {
    points: [{ x: -120, y: 0 }, { x: 120, y: 0 }],
    closed: false,
    autoOrient: true,
  };
  const sample = sampleMotionPath(path, 0.5);
  assert.ok(sample);
  assert.ok(Math.abs((sample?.x ?? 0)) < 1);
  assert.ok(Math.abs((sample?.y ?? 0)) < 1);
  assert.ok(Math.abs((sample?.rotation ?? 999)) < 0.01);

  const clip = makeClip({
    motionPath: path,
    transform: { x: 10, y: 20, z: 0, scale: 100, rotation: 12, rotationX: 0, rotationY: 0, opacity: 100 },
  });
  const middle = evaluateClipTransform(clip, clip.start + clip.duration / 2);
  assert.ok(Math.abs(middle.x) < 1);
  assert.ok(Math.abs(middle.y) < 1);
  assert.ok(Math.abs(middle.rotation - 12) < 0.01);
  const finish = evaluateClipTransform(clip, clip.start + clip.duration);
  assert.ok(Math.abs(finish.x - 120) < 0.01);
});

test('SVG cubic path import retains outgoing and incoming Bézier tangent handles', () => {
  const points = parseSvgPathData('M 0 0 C 20 0 80 100 100 100', 50, 50);
  assert.equal(points.length, 2);
  assert.equal(points[0].handleOutX, -30);
  assert.equal(points[0].handleOutY, -50);
  assert.equal(points[1].handleInX, 30);
  assert.equal(points[1].handleInY, 50);
});

test('built-in effect templates use supported, unique and editable effect stacks', () => {
  assert.ok(BUILT_IN_EFFECT_TEMPLATES.length >= 6);
  for (const template of BUILT_IN_EFFECT_TEMPLATES) {
    assert.ok(template.name.length > 0);
    assert.ok(template.effects.length > 0);
    assert.equal(new Set(template.effects.map((effect) => effect.type)).size, template.effects.length);
    for (const effect of template.effects) {
      assert.ok(EFFECT_LIBRARY.some((definition) => definition.type === effect.type));
      assert.ok(Object.keys(effect.params).length > 0);
    }
  }
});

test('plug-in effect stack presets preserve extension ids through save, import and apply', () => {
  const preset = BUILT_IN_EFFECT_TEMPLATES.find((template) => template.id === 'anamorphic-cinema');
  assert.ok(preset);
  const pluginEffect = preset?.effects.find((effect) => effect.pluginId === 'kinetix-optics');
  assert.ok(pluginEffect);
  assert.equal(pluginEffect?.pluginEffectId, 'anamorphic-bloom');
  const saved = createEffectStackTemplate('Optics Stack', preset?.effects ?? []);
  const imported = parseEffectStackTemplate(JSON.stringify(saved));
  const restored = imported.effects.find((effect) => effect.pluginId === 'kinetix-optics');
  assert.equal(restored?.pluginEffectId, 'anamorphic-bloom');
  const applied = instantiateEffectStack(imported.effects);
  assert.equal(applied[0].pluginId, imported.effects[0].pluginId);
  assert.notEqual(applied[0].id, imported.effects[0].id);
});

test('custom effect templates round-trip settings and create independent effect identities', () => {
  const glow = createEffectInstance('glow');
  glow.params.intensity = 82;
  glow.keyframes = {
    intensity: [{ id: 'source-kf', time: 0.5, value: 82, easing: 'ease-in-out' }],
  };
  const saved = createEffectStackTemplate('My Cinema Look', [glow], 'My custom colour and glow setup');
  const imported = parseEffectStackTemplate(JSON.stringify(saved));
  assert.equal(imported.name, 'My Cinema Look');
  assert.equal(imported.effects[0].params.intensity, 82);
  assert.equal(imported.effects[0].keyframes?.intensity?.[0].time, 0.5);

  const firstUse = instantiateEffectStack(imported.effects);
  const secondUse = instantiateEffectStack(imported.effects);
  assert.notEqual(firstUse[0].id, secondUse[0].id);
  assert.notEqual(firstUse[0].keyframes?.intensity?.[0].id, secondUse[0].keyframes?.intensity?.[0].id);
  assert.equal(firstUse[0].params.intensity, secondUse[0].params.intensity);
});

test('effect template importer rejects foreign formats and ignores unknown effects', () => {
  assert.throws(() => parseEffectStackTemplate({ format: 'premiere-project', version: 1, effects: [] }), /Unsupported template format/);
  const parsed = parseEffectStackTemplate({
    format: 'kinetix-effect-stack-template',
    version: 1,
    name: 'Mixed Template',
    effects: [
      { type: 'unknown-effect', params: {} },
      { type: 'sharpen', params: { amount: 55, unsafeParam: 999 } },
    ],
  });
  assert.equal(parsed.effects.length, 1);
  assert.deepEqual(parsed.effects[0].params, { amount: 55 });
});

test('edit-point transitions resolve only adjacent clips on the same track', () => {
  const outgoing = makeClip({ id: 'outgoing', trackId: 'track_v1', start: 0, duration: 3 });
  const incoming = makeClip({ id: 'incoming', trackId: 'track_v1', start: 3, duration: 4 });
  const wrongTrack = makeClip({ id: 'wrong-track', trackId: 'track_v2', start: 3, duration: 2 });
  assert.equal(findAdjacentOutgoingClip([outgoing, incoming, wrongTrack], incoming, 30)?.id, 'outgoing');
  assert.equal(resolveTransitionPairForClip([outgoing, incoming], outgoing, 30)?.incoming.id, 'incoming');
  const separatedIncoming = { ...incoming, start: 3.2 };
  assert.equal(findAdjacentOutgoingClip([outgoing, separatedIncoming], separatedIncoming, 30), null);
});

test('default transition is a usable Cross Dissolve and forgiving drop finds the nearest cut', () => {
  const outgoing = makeClip({ id: 'outgoing-near', trackId: 'track_v1', start: 0, duration: 3 });
  const incoming = makeClip({ id: 'incoming-near', trackId: 'track_v1', start: 3, duration: 4 });
  const wrongTrackIncoming = makeClip({ id: 'wrong-track-incoming', trackId: 'track_v2', start: 3, duration: 4 });

  assert.equal(DEFAULT_TIMELINE_TRANSITION.category, 'Transition');
  assert.equal(createTimelineTransition(DEFAULT_TIMELINE_TRANSITION, 30).style, 'cross-dissolve');
  assert.equal(
    findNearestTransitionPair([outgoing, incoming, wrongTrackIncoming], 'track_v1', 3.25, 30, 0.3)?.incoming.id,
    'incoming-near'
  );
  assert.equal(
    findNearestTransitionPair([outgoing, incoming], 'track_v1', 3.5, 30, 0.2),
    null
  );
});

test('transition preset maps to a real edit-point style and computes centered progress', () => {
  const transition = createTimelineTransition({
    id: 'mega_tr_test',
    name: 'Cyber Glitch Cut · From Left · Medium',
    vendor: 'FX',
    category: 'Transition',
    description: 'test transition',
    accentColor: '#F43F5E',
    motionVariant: { direction: 'left', duration: 0.6, intensity: 1 },
  }, 30);
  assert.equal(transition.style, 'glitch');
  assert.equal(transition.duration, 0.6);
  assert.equal(getTransitionProgress(transition, 5, 4.7), 0);
  assert.ok(Math.abs(getTransitionProgress(transition, 5, 5) - 0.5) < 1e-9);
  assert.equal(getTransitionProgress(transition, 5, 5.3), 1);
});

test('Gemini AI key resolver prefers server configuration and supports per-user fallback', () => {
  assert.equal(resolveGeminiApiKey('server-secret', 'browser-secret'), 'server-secret');
  assert.equal(resolveGeminiApiKey('   ', 'browser-secret'), 'browser-secret');
  assert.equal(resolveGeminiApiKey(undefined, '  browser-secret  '), 'browser-secret');
  assert.equal(resolveGeminiApiKey(null, '  '), null);
});

test('CUBE LUT parser validates sample count and trilinear sampler preserves identity', () => {
  const identityCube = [
    'TITLE "Identity"',
    'LUT_3D_SIZE 2',
    'DOMAIN_MIN 0 0 0',
    'DOMAIN_MAX 1 1 1',
    '0 0 0',
    '1 0 0',
    '0 1 0',
    '1 1 0',
    '0 0 1',
    '1 0 1',
    '0 1 1',
    '1 1 1',
  ].join('\n');
  const lut = parseCubeLut(identityCube, 'identity.cube');
  assert.equal(lut.name, 'Identity');
  assert.equal(lut.size, 2);
  const midpoint = sampleCubeLut(lut, 0.25, 0.5, 0.75);
  assert.ok(Math.abs(midpoint[0] - 0.25) < 1e-9);
  assert.ok(Math.abs(midpoint[1] - 0.5) < 1e-9);
  assert.ok(Math.abs(midpoint[2] - 0.75) < 1e-9);
  assert.throws(() => parseCubeLut('LUT_3D_SIZE 3\n0 0 0'), /Expected 27 LUT samples/);
});

test('video audio companion stays independently editable on a dedicated audio track', () => {
  const video = makeClip({ kind: 'video', id: 'clip_camera_take', assetId: 'asset_camera_take', volume: 0 });
  const audio = createCompanionAudioClip(video, 'track_audio_1', [0.2, 0.8, 0.4]);
  assert.equal(audio.kind, 'audio');
  assert.equal(audio.trackId, 'track_audio_1');
  assert.equal(audio.src, video.src);
  assert.equal(audio.start, video.start);
  assert.equal(audio.duration, video.duration);
  assert.equal(audio.volume, 100);
  assert.deepEqual(audio.waveform, [0.2, 0.8, 0.4]);
  assert.equal(audio.id, 'clip_camera_take_audio');
  assert.deepEqual(audio.effects, []);
  const split = splitClipAtTime(audio, audio.start + audio.duration / 2);
  assert.ok(split);
  assert.equal(split[0].kind, 'audio');
  assert.equal(split[1].kind, 'audio');
  assert.equal(split[0].trackId, 'track_audio_1');
  assert.equal(split[1].trackId, 'track_audio_1');
});

test('removed audio clips are identified for playback-node cleanup', () => {
  const audio = makeClip({ id: 'old-audio', kind: 'audio', src: 'blob:old-audio' });
  const video = makeClip({ id: 'kept-video', kind: 'video', src: 'blob:kept-video' });
  assert.deepEqual(
    findStaleAudioClipIds(['old-audio', 'kept-video', 'already-gone'], [video]),
    ['old-audio', 'already-gone']
  );
  assert.deepEqual(findStaleAudioClipIds(['still-live'], [makeClip({ id: 'still-live', kind: 'audio', src: 'blob:audio' })]), []);
});

test('Lumetri master switch bypasses the entire grade stack when disabled', () => {
  const enabled = { enabled: true } as import('../types/editor').ColorWheelGrade;
  const disabled = { ...enabled, enabled: false };
  assert.equal(resolveActiveColorGrade(enabled), enabled);
  assert.equal(resolveActiveColorGrade(disabled), null);
  assert.equal(resolveActiveColorGrade(undefined), null);
  assert.equal(resolveActiveColorGrade(null), null);
});

test('Lumetri HSL secondary shifts only the selected feathered hue range', () => {
  const pixels = new Uint8ClampedArray([
    255, 0, 0, 255,     // red: selected
    0, 255, 0, 255,     // green: outside the red range
  ]);
  applyHslSecondaryToPixels(pixels, {
    enabled: true,
    hueCenter: 0,
    hueWidth: 40,
    hueShift: 180,
    saturation: 0,
    luminance: 0,
    softness: 15,
  });
  assert.ok(pixels[0] < 20, 'red channel should fall after red rotates toward cyan');
  assert.ok(pixels[2] > 220, 'blue channel should rise after red rotates toward cyan');
  assert.ok(pixels[4] < 10 && pixels[5] > 245 && pixels[6] < 10, 'green pixels outside the selected hue should remain unchanged');
});

test('Lumetri Master and RGB curves alter only enabled tonal channels', () => {
  const pixels = new Uint8ClampedArray([120, 120, 120, 255]);
  applyLumetriRgbCurvesToPixels(pixels, {
    master: { shadows: 0, midtones: 0, highlights: 0 },
    red: { shadows: 0, midtones: 90, highlights: 0 },
    green: { shadows: 0, midtones: 0, highlights: 0 },
    blue: { shadows: 0, midtones: 0, highlights: 0 },
  });
  assert.ok(pixels[0] > 120, 'red midtone curve should lift the red channel');
  assert.equal(pixels[1], 120, 'green channel should remain unchanged');
  assert.equal(pixels[2], 120, 'blue channel should remain unchanged');
});

test('Lumetri sharpen increases local edge contrast while retaining image boundaries', () => {
  const width = 3, height = 3;
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = 100; pixels[i + 1] = 100; pixels[i + 2] = 100; pixels[i + 3] = 255;
  }
  const center = (width + 1) * 4;
  pixels[center] = 180;
  pixels[center + 1] = 180;
  pixels[center + 2] = 180;
  applyLumetriSharpenToPixels(pixels, width, height, 100);
  assert.ok(pixels[center] > 180);
  assert.equal(pixels[0], 100, 'outer border remains unchanged');
});

test('SMPTE timecode formats 30fps accurately', () => {
  assert.equal(formatTimecode(0, 30), '00:00:00:00');
  assert.equal(formatTimecode(1.5, 30), '00:00:01:15');
  assert.equal(formatTimecode(65.1, 30), '00:01:05:03');
});

test('snapToFrame rounds to nearest frame boundary', () => {
  assert.equal(snapToFrame(1.01, 30), 1);
  assert.equal(Math.abs(snapToFrame(0.5, 30) - 0.5) < 1e-6, true);
});

test('findSnapTime snaps to playhead and adjacent clip edges', () => {
  const other = makeClip({ id: 'other', start: 5, duration: 3 });
  assert.equal(findSnapTime(4.92, [other], 'moving', 10, 0.15), 5);
  assert.equal(findSnapTime(7.9, [other], 'moving', 10, 0.15), 8);
  assert.equal(findSnapTime(2.92, [other], 'moving', 10, 0.15, 2), 3);
});

test('interpolateKeyframes and solveCubicBezier compute linear and custom curves', () => {
  const kfs = [
    { id: 'k1', time: 0, value: 0, easing: 'linear' as const },
    { id: 'k2', time: 2, value: 100, easing: 'linear' as const },
  ];
  assert.equal(interpolateKeyframes(kfs, 1, 50), 50);

  const bez = solveCubicBezier(0.5, 0.16, 1, 0.3, 1);
  assert.ok(bez > 0.8 && bez <= 1);
});

test('moveKeyframe updates one keyframe repeatedly and keeps the list ordered', () => {
  let clip = makeClip({
    keyframes: {
      x: [
        { id: 'left', time: 0, value: 0, easing: 'linear' },
        { id: 'middle', time: 1, value: 100, easing: 'bezier', bezier: [0.16, 1, 0.3, 1] },
        { id: 'right', time: 2, value: 200, easing: 'linear' },
      ],
    },
  });

  clip = moveKeyframe(clip, 'x', 'middle', 1.5, 140);
  assert.deepEqual(clip.keyframes.x?.map((keyframe) => [keyframe.id, keyframe.time, keyframe.value]), [
    ['left', 0, 0],
    ['right', 2, 200],
    ['middle', 1.5, 140],
  ].sort((a, b) => Number(a[1]) - Number(b[1])));

  clip = moveKeyframe(clip, 'x', 'middle', 0.5, 60);
  assert.deepEqual(clip.keyframes.x?.map((keyframe) => [keyframe.id, keyframe.time, keyframe.value]), [
    ['left', 0, 0],
    ['middle', 0.5, 60],
    ['right', 2, 200],
  ]);
  assert.deepEqual(clip.keyframes.x?.[1].bezier, [0.16, 1, 0.3, 1]);
  assert.equal(moveKeyframe(clip, 'x', 'missing', 1, 50), clip);
});

test('togglePropertyKeyframing seeds and freezes keyframes cleanly', () => {
  let clip = makeClip({
    transform: { x: 120, y: 0, z: 0, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100 },
  });
  clip = togglePropertyKeyframing(clip, 'x', 1.0);
  assert.equal(clip.keyframes.x?.length, 1);
  clip = upsertKeyframe(clip, 'x', 3.0, 240);
  assert.equal(evaluateClipTransform(clip, 4.0).x, 180);
  clip = togglePropertyKeyframing(clip, 'x', 2.0);
  assert.equal(clip.keyframes.x, undefined);
  assert.equal(clip.transform.x, 180);
});

test('uniform Scale keyframes animate inherited X/Y/Z scale channels', () => {
  let clip = makeClip();
  clip = upsertKeyframe(clip, 'scale', 0, 100, 'linear');
  clip = upsertKeyframe(clip, 'scale', 4, 200, 'linear');

  const middle = evaluateClipTransform(clip, clip.start + 2);
  assert.equal(middle.scale, 150);
  assert.equal(middle.scaleX, 150);
  assert.equal(middle.scaleY, 150);
  assert.equal(middle.scaleZ, 150);
});

test('first 3D axis scale keyframe captures inherited uniform Scale instead of zero', () => {
  const clip = makeClip({
    is3D: true,
    transform: {
      x: 0, y: 0, z: 0, scale: 125,
      rotation: 0, rotationX: 0, rotationY: 0, opacity: 100,
    },
  });

  const animated = togglePropertyKeyframing(clip, 'scaleX', 1);
  assert.equal(animated.keyframes.scaleX?.[0]?.value, 125);
  assert.equal(evaluateClipTransform(animated, clip.start + 1).scaleX, 125);
});

test('explicit axis scale keyframes remain independent of uniform Scale animation', () => {
  let clip = makeClip();
  clip = upsertKeyframe(clip, 'scale', 0, 100, 'linear');
  clip = upsertKeyframe(clip, 'scale', 4, 200, 'linear');
  clip = upsertKeyframe(clip, 'scaleX', 0, 300, 'linear');
  clip = upsertKeyframe(clip, 'scaleX', 4, 400, 'linear');

  const middle = evaluateClipTransform(clip, clip.start + 2);
  assert.equal(middle.scale, 150);
  assert.equal(middle.scaleX, 350);
  assert.equal(middle.scaleY, 150);
  assert.equal(middle.scaleZ, 150);
});

test('2D uniform Scale ignores stale static 3D axis scale values', () => {
  const clip = makeClip({
    is3D: false,
    transform: {
      x: 0, y: 0, z: 0, scale: 125, scaleX: 350, scaleY: 225, scaleZ: 175,
      rotation: 0, rotationX: 0, rotationY: 0, opacity: 100,
    },
  });
  const transform = evaluateClipTransform(clip, clip.start + 1);
  assert.equal(transform.scale, 125);
  assert.equal(transform.scaleX, 125);
  assert.equal(transform.scaleY, 125);
  assert.equal(transform.scaleZ, 125);
});

test('3D axis scale values remain independent from uniform Scale', () => {
  const clip = makeClip({
    is3D: true,
    transform: {
      x: 0, y: 0, z: 0, scale: 125, scaleX: 350, scaleY: 225, scaleZ: 175,
      rotation: 0, rotationX: 0, rotationY: 0, opacity: 100,
    },
  });
  const transform = evaluateClipTransform(clip, clip.start + 1);
  assert.equal(transform.scale, 125);
  assert.equal(transform.scaleX, 350);
  assert.equal(transform.scaleY, 225);
  assert.equal(transform.scaleZ, 175);
});

test('adjacent-frame keyframes are preserved and shape dimensions can be animated', () => {
  const shape = makeClip({
    kind: 'shape',
    shapeProps: {
      shapeType: 'rect',
      width: 200,
      height: 120,
      fillColor: '#FFFFFF',
      strokeColor: '#000000',
      strokeWidth: 0,
      cornerRadius: 0,
    },
  });
  let clip = upsertKeyframe(shape, 'x', 1, 10, 'linear');
  clip = upsertKeyframe(clip, 'x', 1 + 1 / 60, 20, 'linear');
  assert.equal(clip.keyframes.x?.length, 2, 'a 60fps neighbouring frame must not overwrite the prior key');

  clip = upsertKeyframe(clip, 'shapeWidth', 0, 100, 'linear');
  clip = upsertKeyframe(clip, 'shapeWidth', 2, 300, 'linear');
  assert.equal(evaluateClipTransform(clip, 3).shapeWidth, 200);
  clip = togglePropertyKeyframing(clip, 'shapeWidth', 1);
  assert.equal(clip.keyframes.shapeWidth, undefined);
  assert.ok(Math.abs((clip.shapeProps?.width ?? 0) - 200) < 0.01, 'stopping size keyframing must freeze the evaluated width into the shape');
});

test('mask geometry, feather and opacity can be keyframed, edited and evaluated at playhead', () => {
  const initialMask = {
    enabled: true,
    shape: 'rect' as const,
    x: 0,
    y: 10,
    width: 60,
    height: 50,
    feather: 4,
    inverted: false,
    opacity: 100,
  };
  let clip = makeClip({ mask: initialMask });

  clip = togglePropertyKeyframing(clip, 'maskX', 0);
  clip = togglePropertyKeyframing(clip, 'maskWidth', 0);
  clip = togglePropertyKeyframing(clip, 'maskFeather', 0);
  clip = togglePropertyKeyframing(clip, 'maskOpacity', 0);
  assert.equal(clip.keyframes.maskX?.[0].value, 0);
  assert.equal(clip.keyframes.maskWidth?.[0].value, 60);
  assert.equal(clip.keyframes.maskFeather?.[0].value, 4);
  assert.equal(clip.keyframes.maskOpacity?.[0].value, 100);

  clip = upsertKeyframe(clip, 'maskX', 4, 80, 'linear');
  clip = upsertKeyframe(clip, 'maskWidth', 4, 100, 'linear');
  clip = upsertKeyframe(clip, 'maskFeather', 4, 20, 'linear');
  clip = upsertKeyframe(clip, 'maskOpacity', 4, 40, 'linear');

  const middle = evaluateClipMask(clip, clip.start + 2);
  assert.ok(middle);
  assert.equal(middle.x, 40);
  assert.equal(middle.width, 80);
  assert.equal(middle.feather, 12);
  assert.equal(middle.opacity, 70);
  assert.equal(evaluateAnimatableValue(clip, 'maskWidth', clip.start + 2), 80);

  clip = updateMaskAtTime(clip, { ...middle, x: 120, width: 130, feather: 30, opacity: 25 }, clip.start + 3);
  assert.equal(clip.mask?.x, 0, 'editing an animated mask must not overwrite its base value');
  assert.equal(clip.mask?.width, 60);
  assert.equal(clip.keyframes.maskX?.find((key) => key.time === 3)?.value, 120);
  assert.equal(clip.keyframes.maskWidth?.find((key) => key.time === 3)?.value, 130);
  assert.equal(clip.keyframes.maskFeather?.find((key) => key.time === 3)?.value, 30);
  assert.equal(clip.keyframes.maskOpacity?.find((key) => key.time === 3)?.value, 25);

  clip = togglePropertyKeyframing(clip, 'maskWidth', 3);
  assert.equal(clip.keyframes.maskWidth, undefined);
  assert.equal(clip.mask?.width, 130, 'stopping mask keyframing freezes the evaluated value');
});

test('mask edits without an enabled stopwatch remain static', () => {
  const clip = makeClip({
    mask: {
      enabled: true, shape: 'ellipse', x: 0, y: 0, width: 50, height: 50,
      feather: 0, inverted: false, opacity: 100,
    },
  });
  const updated = updateMaskAtTime(clip, { ...clip.mask!, x: 35, width: 75 }, clip.start + 2);
  assert.equal(updated.mask?.x, 35);
  assert.equal(updated.mask?.width, 75);
  assert.equal(updated.keyframes.maskX, undefined);
  assert.equal(updated.keyframes.maskWidth, undefined);
});

test('changing mask shape does not create unrelated numeric keyframes', () => {
  const mask = {
    enabled: true, shape: 'rect' as const, x: 0, y: 0, width: 60, height: 60,
    feather: 0, inverted: false, opacity: 100,
  };
  let clip = makeClip({ mask });
  clip = togglePropertyKeyframing(clip, 'maskX', 0);
  const moved = updateMaskAtTime(clip, { ...mask, shape: 'ellipse' }, clip.start + 2);
  assert.equal(moved.mask?.shape, 'ellipse');
  assert.equal(moved.keyframes.maskX?.length, 1, 'changing mask type must not insert an accidental position key');
  assert.equal(moved.keyframes.maskX?.[0].time, 0);
});

test('splitClipAtTime splits clip and preserves 3D keyframes', () => {
  let clip = makeClip({ start: 1, duration: 4, is3D: true });
  clip = upsertKeyframe(clip, 'rotationY', 0, 0, 'linear');
  clip = upsertKeyframe(clip, 'rotationY', 4, 90, 'linear');

  const result = splitClipAtTime(clip, 3);
  assert.ok(result);
  const [left, right] = result;
  assert.equal(evaluateClipTransform(left, 3).rotationY, 45);
  assert.equal(evaluateClipTransform(right, 3).rotationY, 45);
});

test('splitClipsAtTime splits multiple selected video and audio clips at one playhead and leaves invalid selections untouched', () => {
  const video = makeClip({ id: 'linked-video', kind: 'video', trackId: 'track_v1', start: 0, duration: 6 });
  const audio = createCompanionAudioClip(video, 'track_a1');
  const outside = makeClip({ id: 'outside', kind: 'video', trackId: 'track_v1', start: 8, duration: 2 });
  const result = splitClipsAtTime([video, audio, outside], [video.id, audio.id, outside.id], 3);

  assert.equal(result.splitCount, 2);
  assert.equal(result.clips.length, 5);
  assert.equal(result.rightClipIds.length, 2);
  assert.deepEqual(result.clips.map((clip) => clip.id).filter((id) => id.startsWith('outside')), ['outside']);
  const rightSegments = result.clips.filter((clip) => result.rightClipIds.includes(clip.id));
  assert.deepEqual(rightSegments.map((clip) => clip.kind).sort(), ['audio', 'video']);
  assert.ok(rightSegments.every((clip) => clip.start === 3 && clip.duration === 3));
});

test('splitting a clip keeps its incoming transition only on the original left segment', () => {
  const incomingTransition = {
    id: 'transition_existing',
    presetId: 'crossfade',
    name: 'Cross Dissolve',
    style: 'cross-dissolve' as const,
    direction: 'left' as const,
    duration: 0.6,
    intensity: 1,
  };
  const clip = makeClip({
    start: 2,
    duration: 6,
    transitionIn: incomingTransition,
  });
  const result = splitClipAtTime(clip, 5);
  assert.ok(result);
  const [left, right] = result;
  assert.equal(left.transitionIn?.id, 'transition_existing');
  assert.equal(right.transitionIn, undefined);
});

test('trimClipEdge adjusts right and left edges while shifting keyframes', () => {
  let clip = makeClip({ start: 2, duration: 6, sourceIn: 1 });
  clip = upsertKeyframe(clip, 'scale', 2, 120, 'linear');
  const trimmedLeft = trimClipEdge(clip, 'left', 3);
  assert.equal(trimmedLeft.start, 3);
  assert.equal(trimmedLeft.keyframes.scale?.[0].time, 1);
});

test('resolveWorldTransform inherits Null parent position and scale', () => {
  const nullParent = makeClip({
    id: 'null_1',
    kind: 'null',
    transform: { x: 100, y: -50, z: 20, scale: 150, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100 },
  });
  const child = makeClip({
    id: 'child_1',
    parentId: 'null_1',
    transform: { x: 40, y: 0, z: 0, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 80 },
  });
  const world = resolveWorldTransform(child, [nullParent, child], 3);
  assert.equal(world.x, 160); // 100 + 40 * 1.5
  assert.equal(world.y, -50);
  assert.equal(world.scale, 150);
  assert.equal(world.opacity, 80);
});

test('animated parent transforms are inherited by children on every frame', () => {
  const parent = makeClip({
    id: 'animated_null_parent',
    kind: 'null',
    start: 2,
    duration: 4,
    keyframes: {
      x: [
        { id: 'parent_x_a', time: 0, value: 10, easing: 'linear' },
        { id: 'parent_x_b', time: 4, value: 110, easing: 'linear' },
      ],
      rotation: [
        { id: 'parent_rot_a', time: 0, value: 0, easing: 'linear' },
        { id: 'parent_rot_b', time: 4, value: 90, easing: 'linear' },
      ],
    },
  });
  const child = makeClip({
    id: 'animated_child',
    parentId: parent.id,
    transform: { x: 40, y: 0, z: 0, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100 },
  });

  const atStart = resolveWorldTransform(child, [parent, child], 2);
  const atHalf = resolveWorldTransform(child, [parent, child], 4);
  const atEnd = resolveWorldTransform(child, [parent, child], 6);
  assert.ok(Math.abs(atStart.x - 50) < 0.001);
  assert.ok(Math.abs(atHalf.x - (60 + Math.cos(Math.PI / 4) * 40)) < 0.001);
  assert.ok(Math.abs(atHalf.y - Math.sin(Math.PI / 4) * 40) < 0.001);
  assert.ok(Math.abs(atEnd.x - 110) < 0.001);
  assert.ok(Math.abs(atEnd.y - 40) < 0.001, 'parent rotation must orbit the child offset');
});

test('reparenting preserves the child world pose and then inherits parent motion', () => {
  
  const parent = makeClip({
    id: 'preserve_parent',
    kind: 'null',
    transform: { x: 80, y: 30, z: 0, scale: 125, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100 },
    keyframes: {
      x: [
        { id: 'preserve_parent_x_a', time: 0, value: 80, easing: 'linear' },
        { id: 'preserve_parent_x_b', time: 4, value: 140, easing: 'linear' },
      ],
    },
  });
  const child = makeClip({
    id: 'preserve_child',
    transform: { x: 210, y: -25, z: 0, scale: 90, rotation: 12, rotationX: 0, rotationY: 0, opacity: 85 },
  });
  const before = resolveWorldTransform(child, [parent, child], 2);
  const linked = reparentClipPreservingWorldTransform(child, parent.id, [parent, child], 2);
  const after = resolveWorldTransform(linked, [parent, linked], 2);
  assert.ok(Math.abs(before.x - after.x) < 0.001);
  assert.ok(Math.abs(before.y - after.y) < 0.001);
  assert.ok(Math.abs(before.scale - after.scale) < 0.001);
  assert.ok(Math.abs(before.rotation - after.rotation) < 0.001);

  const movedParent = {
    ...parent,
    transform: { ...parent.transform, x: parent.transform.x + 40 },
    keyframes: {},
  };
  const moved = resolveWorldTransform(linked, [movedParent, linked], 2);
  assert.ok(Math.abs((moved.x - after.x) - 40) < 0.001, 'child should follow subsequent parent position changes');
});

test('alpha matte multiplies layer alpha and supports inverted coverage', () => {
  
  const target = new Uint8ClampedArray([200, 100, 50, 255, 20, 40, 60, 128]);
  const matte = new Uint8ClampedArray([255, 0, 0, 128, 0, 255, 0, 64]);
  applyAlphaMatteToPixels(target, matte, false);
  assert.equal(target[3], 128);
  assert.equal(target[7], 32);
  assert.deepEqual([...target.slice(0, 3)], [200, 100, 50]);

  const invertedTarget = new Uint8ClampedArray([1, 2, 3, 255]);
  applyAlphaMatteToPixels(invertedTarget, new Uint8ClampedArray([0, 0, 0, 64]), true);
  assert.equal(invertedTarget[3], 191);
});

test('3D parent hierarchy composes pitch, yaw and roll in world space', () => {
  const parent = makeClip({
    id: 'parent_3d',
    kind: 'null',
    transform: { x: 10, y: 20, z: 30, scale: 150, rotation: 0, rotationX: 0, rotationY: 90, opacity: 100 },
  });
  const child = makeClip({
    id: 'child_3d',
    parentId: 'parent_3d',
    is3D: true,
    transform: { x: 100, y: 0, z: 0, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100 },
  });
  const world = resolveWorldTransform(child, [parent, child], 2);
  assert.ok(Math.abs(world.x - 10) < 0.001);
  assert.ok(Math.abs(world.y - 20) < 0.001);
  assert.ok(Math.abs(world.z + 120) < 0.001, 'parent yaw must rotate child X offset into world depth');
  assert.ok(Math.abs(world.rotationY - 90) < 0.001);

  const rotated = rotateVector3({ x: 0, y: 1, z: 0 }, quaternionFromEuler(90, 0, 0));
  assert.ok(Math.abs(rotated.y) < 0.001);
  assert.ok(Math.abs(rotated.z - 1) < 0.001);
});

test('physical camera lens, near/far clipping, roll and target aim affect projection', () => {
  const makeCamera = (overrides: Partial<NonNullable<TimelineClip['cameraProps']>> = {}) =>
    makeClip({
      id: 'physical_camera',
      kind: 'camera',
      is3D: true,
      cameraProps: {
        fov: 60,
        focalLength: 36,
        sensorWidth: 36,
        lookAtX: 0,
        lookAtY: 0,
        lookAtZ: 0,
        depthOfField: false,
        aperture: 2.8,
        ...overrides,
      },
    });
  const world = resolveWorldTransform(makeClip({ is3D: true }), [], 2);
  const normalCamera = makeCamera();
  const base = projectLayerThroughCamera(world, normalCamera, [normalCamera], 2, 1280, 720);
  assert.equal(base.visible, true);
  assert.ok(Math.abs(base.screenX - 640) < 0.001);
  assert.ok(Math.abs(base.screenY - 360) < 0.001);

  const shiftedCamera = makeCamera({ lensShiftX: 10, lensShiftY: -5 });
  const shifted = projectLayerThroughCamera(world, shiftedCamera, [shiftedCamera], 2, 1280, 720);
  assert.ok(Math.abs(shifted.screenX - 768) < 0.001, '10% horizontal lens shift should offset the optical center by 128px');
  assert.ok(Math.abs(shifted.screenY - 324) < 0.001, '-5% vertical lens shift should offset the optical center by -36px');

  const telephoto = makeCamera({ focalLength: 100 });
  const tele = projectLayerThroughCamera(world, telephoto, [telephoto], 2, 1280, 720);
  assert.ok(tele.perspectiveScale > base.perspectiveScale, 'longer focal length must magnify');

  const clipped = makeCamera({ nearClip: 950, farClip: 1200 });
  assert.equal(projectLayerThroughCamera(world, clipped, [clipped], 2, 1280, 720).visible, false);
  const beyondFar = makeCamera({ nearClip: 10, farClip: 800 });
  assert.equal(projectLayerThroughCamera(world, beyondFar, [beyondFar], 2, 1280, 720).visible, false);

  const rollCamera = makeCamera();
  rollCamera.transform.rotation = 90;
  const rolled = projectLayerThroughCamera(
    world,
    rollCamera,
    [rollCamera],
    2,
    1280,
    720
  );
  const rightOfCenter = resolveWorldTransform(makeClip({
    transform: { x: 100, y: 0, z: 0, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100 },
    is3D: true,
  }), [], 2);
  const rollProbe = projectLayerThroughCamera(rightOfCenter, rollCamera, [rollCamera], 2, 1280, 720);
  assert.ok(rollProbe.screenY < 360, 'camera roll rotates horizontal world motion into screen vertical motion');

  const targetCamera = makeCamera({
    useTarget: true,
    lookAtX: 500,
    lookAtY: 0,
    lookAtZ: 0,
  });
  const targetWorld = resolveWorldTransform(makeClip({
    transform: { x: 500, y: 0, z: 0, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100 },
    is3D: true,
  }), [], 2);
  const targetProjection = projectLayerThroughCamera(targetWorld, targetCamera, [targetCamera], 2, 1280, 720);
  assert.ok(Math.abs(targetProjection.screenX - 640) < 0.01, 'look-at target should sit on the optical axis');
});

test('3D plane vertices project with local depth and shared physical camera state', () => {
  const camera = makeClip({
    id: 'mesh_camera',
    kind: 'camera',
    is3D: true,
    cameraProps: {
      fov: 60,
      focalLength: 36,
      sensorWidth: 36,
      lookAtX: 0,
      lookAtY: 0,
      lookAtZ: 0,
      depthOfField: false,
      aperture: 2.8,
    },
  });
  const layer = resolveWorldTransform(makeClip({ is3D: true }), [], 0);
  const cameraState = resolveCameraViewState(camera, [camera], 0, 1280);
  const flat = projectLayerPointThroughCamera(
    layer, camera, [camera], 0, 1280, 720, 120, 0, 0, cameraState
  );
  const extrudedFront = projectLayerPointThroughCamera(
    layer, camera, [camera], 0, 1280, 720, 120, 0, 100, cameraState
  );
  assert.equal(flat.visible, true);
  assert.equal(extrudedFront.visible, true);
  assert.ok(extrudedFront.depth > flat.depth, 'positive local Z moves vertices away from the camera');
  assert.ok(extrudedFront.x < flat.x, 'greater depth reduces the apparent offset of off-center vertices');
  assert.ok(extrudedFront.y === 360);
});

test('projectLayerThroughCamera and computeLightShading compute 3D depth and light', () => {
  const cam = makeClip({
    id: 'cam_1',
    kind: 'camera',
    is3D: true,
    cameraProps: { fov: 60, focalLength: 35, lookAtX: 0, lookAtY: 0, lookAtZ: 0, depthOfField: false, aperture: 2.8 },
  });
  const light = makeClip({
    id: 'light_1',
    kind: 'light',
    is3D: true,
    lightProps: { lightType: 'spot', color: '#60A5FA', intensity: 120, coneAngle: 70, falloff: 40, castShadows: true },
  });
  const layerWorld = { x: 0, y: 0, z: 100, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100 };
  const proj = projectLayerThroughCamera(layerWorld, cam, [cam], 3, 1280, 720);
  assert.equal(proj.visible, true);
  assert.ok(proj.screenX === 640 && proj.screenY === 360);

  const shade = computeLightShading(layerWorld, [light], [light], 3);
  assert.ok(shade.brightnessFactor > 0.5);
  assert.equal(shade.tintColor, '#60A5FA');
});


test('audio backwards helper reverses decoded samples without mutating the source', () => {
  const source = new Float32Array([0.1, -0.2, 0.4, -0.8]);
  const reversed = reverseAudioSamples(source);
  const expectedReverse = [-0.8, 0.4, -0.2, 0.1];
  const expectedSource = [0.1, -0.2, 0.4, -0.8];
  reversed.forEach((value, index) => assert.ok(Math.abs(value - expectedReverse[index]) < 1e-6));
  source.forEach((value, index) => assert.ok(Math.abs(value - expectedSource[index]) < 1e-6));
});
test('EFFECT_LIBRARY exposes 59 native effects and 203 bundled plug-in effects', () => {
  assert.equal(EFFECT_LIBRARY.length, 262);
  assert.equal(EFFECT_LIBRARY.filter((effect) => !effect.pluginId).length, 59);
  assert.equal(EFFECT_LIBRARY.filter((effect) => Boolean(effect.pluginId)).length, 203);
  const categoryEffects = EFFECT_LIBRARY.filter((effect) =>
    ['kinetix-time-studio', 'kinetix-transition-lab', 'kinetix-depth-studio', 'kinetix-immersive-360', 'kinetix-utility-pack', 'kinetix-text-motion', 'kinetix-stereo-depth'].includes(effect.pluginId ?? '')
  );
  assert.equal(categoryEffects.length, 40);
  assert.ok(categoryEffects.some((effect) => effect.category === '3D Channel'));
  assert.ok(categoryEffects.some((effect) => effect.category === 'Immersive Video'));
  assert.ok(categoryEffects.some((effect) => effect.category === 'Time'));
  assert.ok(categoryEffects.some((effect) => effect.category === 'Transition'));
  assert.ok(categoryEffects.some((effect) => effect.category === 'Text'));
  assert.ok(categoryEffects.every((effect) => Object.keys(effect.parameterRanges ?? {}).length === Object.keys(effect.defaultParams).length));

  const addedEffects = EFFECT_LIBRARY.filter((effect) =>
    ['kinetix-optics-pro', 'kinetix-camera-fx', 'kinetix-film-lab', 'kinetix-glitch-lab', 'kinetix-particle-studio', 'kinetix-matte-color'].includes(effect.pluginId ?? '')
  );
  assert.equal(addedEffects.length, 48);
  assert.ok(addedEffects.every((effect) =>
    effect.pluginEffectId && Object.keys(effect.defaultParams).length > 0 &&
    Object.keys(effect.parameterRanges ?? {}).length === Object.keys(effect.defaultParams).length
  ));
  for (const type of ['lensflare', 'chromakey', 'halation', 'invert', 'threshold', 'solarize', 'emboss', 'edges', 'mirror', 'radialblur', 'fastboxblur', 'directionalblur', 'channelblur', 'unsharpmask', 'crossblur', 'blackwhite', 'exposure', 'vibrance', 'duotone', 'channelmixer', 'bulge', 'spherize', 'twirl', 'ripple', 'offset', 'kaleidoscope', 'turbulentdisplace', 'fourcolorgradient', 'checkerboard', 'grid', 'lightsweep', 'edgeglow', 'noise', 'fractalnoise', 'scanlines', 'halftone', 'filmdamage', 'vhs', 'lensdistortion', 'bevelalpha', 'channelshift', 'mattechoker'] as const) {
    assert.equal(createEffectInstance(type).type, type);
  }
  const clip = makeClip({ duration: 4 });
  const flipped = applyMotionPresetToClip(clip, 'flip_3d_in');
  assert.equal(flipped.is3D, true);
  assert.ok((flipped.keyframes.rotationY?.length ?? 0) >= 2);
});


test('motion presets preserve the layer scale, opacity and editable text font size', () => {
  const textProps = {
    text: 'Large title',
    fontSize: 200,
    color: '#FFFFFF',
    fontWeight: 700,
    letterSpacing: 0,
    align: 'center' as const,
  };
  const sourceClip = makeClip({
    kind: 'text',
    duration: 4,
    transform: { ...makeClip().transform, scale: 240, opacity: 68 },
    textProps,
  });

  for (const presetId of [
    'elastic_pop_in',
    'smooth_slide_in',
    'flip_3d_in',
    'kinetic_scale_drop',
    'zoom_punch_transition',
    'glitch_flicker_in',
    'cyber_neon_title',
  ]) {
    const animated = applyMotionPresetToClip(sourceClip, presetId);
    assert.equal(animated.textProps?.fontSize, 200, presetId + ' must not rewrite text font size');
    const scaleFrames = animated.keyframes.scale ?? [];
    if (scaleFrames.length) {
      assert.equal(scaleFrames[scaleFrames.length - 1].value, 240, presetId + " must return to the user scale");
    }
    const opacityFrames = animated.keyframes.opacity ?? [];
    if (opacityFrames.length) {
      assert.equal(opacityFrames[opacityFrames.length - 1].value, 68, presetId + " must return to the user opacity");
      assert.ok(opacityFrames.every((frame) => frame.value >= 0 && frame.value <= 68),
        presetId + ' opacity animation must respect the layer opacity baseline');
    }
  }
});

test('catalogue motion variants keep a custom scale baseline rather than normalizing to 100', () => {
  const sourceClip = makeClip({
    duration: 4,
    transform: { ...makeClip().transform, scale: 250 },
    keyframes: {
      scale: [
        { id: 'scale-in', time: 0, value: 37.5, easing: 'linear' },
        { id: 'scale-rest', time: 0.8, value: 250, easing: 'linear' },
      ],
    },
  });
  const variant = applyCatalogMotionVariant(sourceClip, {
    direction: 'left',
    duration: 0.8,
    intensity: 1.4,
    easing: 'ease-out',
  });
  assert.equal(variant.keyframes.scale?.at(-1)?.value, 250);
});

test('Kinetix plug-in SDK registers bundled suites and exposes animatable effect definitions', () => {
  assert.equal(KINETIX_EFFECT_SDK_VERSION, '1.0.0');
  const plugins = listRegisteredEffectPlugins();
  assert.equal(plugins.length, 29);
  for (const id of ['kinetix-optics', 'kinetix-analogue', 'kinetix-design', 'kinetix-optics-pro', 'kinetix-camera-fx', 'kinetix-film-lab', 'kinetix-glitch-lab', 'kinetix-particle-studio', 'kinetix-matte-color', 'kinetix-time-studio', 'kinetix-transition-lab', 'kinetix-depth-studio', 'kinetix-immersive-360', 'kinetix-utility-pack', 'kinetix-text-motion']) {
    assert.ok(plugins.some((plugin) => plugin.id === id), 'Missing bundled suite: ' + id);
  }
  assert.ok(plugins.some((plugin) => plugin.id === 'kinetix-optics'));
  const bloom = EFFECT_LIBRARY.find((effect) => effect.type === 'plugin:kinetix-optics/anamorphic-bloom');
  assert.ok(bloom);
  assert.deepEqual(bloom?.defaultParams, { intensity: 65, radius: 18, streak: 75 });
  assert.equal(bloom?.pluginId, 'kinetix-optics');
  const fx = createEffectInstance('plugin:kinetix-optics/anamorphic-bloom');
  assert.equal(fx.pluginId, 'kinetix-optics');
  assert.equal(fx.pluginEffectId, 'anamorphic-bloom');
  assert.equal(fx.params.intensity, 65);
});

test('Kinetix plug-in renderer clamps input parameters and supports effect lifecycle', () => {
  let receivedAmount = -1;
  const unregister = registerEffectPlugin({
    id: 'test-render-pack',
    name: 'Test Render Pack',
    version: '1.0.0',
    author: 'NTech',
    description: 'Test-only extension',
    effects: [{
      id: 'bounded-glow',
      name: 'Bounded Glow',
      category: 'Stylize',
      description: 'Verifies safe parameter clamping.',
      parameters: [{ id: 'amount', label: 'Amount', min: 0, max: 100, step: 1, defaultValue: 50 }],
      render: (_input, _output, _frame, params) => { receivedAmount = params.amount; },
    }],
  });
  const fx = createEffectInstance('plugin:test-render-pack/bounded-glow');
  fx.params.amount = 999;
  const rendered = renderRegisteredPluginEffect(
    fx,
    {} as HTMLCanvasElement,
    {} as CanvasRenderingContext2D,
    { width: 1280, height: 720, time: 1, quality: 'preview' }
  );
  assert.equal(rendered, true);
  assert.equal(receivedAmount, 100);
  unregister();
  assert.equal(renderRegisteredPluginEffect(
    fx,
    {} as HTMLCanvasElement,
    {} as CanvasRenderingContext2D,
    { width: 1280, height: 720, time: 1, quality: 'preview' }
  ), false);
});

test('Kinetix plug-in SDK rejects duplicate ids and invalid parameter definitions', () => {
  const invalid = {
    id: 'bad-plugin',
    name: 'Bad plugin',
    version: '1.0',
    author: 'NTech',
    description: 'Invalid definition',
    effects: [{
      id: 'bad-effect',
      name: 'Bad Effect',
      category: 'Stylize' as const,
      description: 'Bad default range',
      parameters: [{ id: 'amount', label: 'Amount', min: 0, max: 1, step: 0, defaultValue: 2 }],
      render: () => undefined,
    }],
  };
  assert.throws(() => registerEffectPlugin(invalid), /Invalid numeric parameter range/);
  assert.throws(() => registerEffectPlugin({
    id: 'kinetix-optics', name: 'Duplicate', version: '1.0', author: 'NTech',
    description: 'Duplicate plugin id', effects: [{ ...invalid.effects[0], parameters: [] }],
  }), /already registered/);
});

test('duplicate effect instances are removed by shader type while different effects remain', () => {
  const firstBlur = createEffectInstance('blur');
  const secondBlur = { ...createEffectInstance('blur'), name: 'Duplicate Blur' };
  const glow = createEffectInstance('glow');
  const unique = dedupeEffectStack([firstBlur, secondBlur, glow]);
  assert.deepEqual(unique.map((effect) => effect.type), ['blur', 'glow']);
  assert.equal(unique[0].id, firstBlur.id);
});

test('MEGA_CATALOG contains 1000+ presets, transitions with SFX, and DaVinci LUTs', () => {
  assert.ok(MEGA_CATALOG.length >= 1000, `Expected >=1000 items, got ${MEGA_CATALOG.length}`);
  const sfxTransitions = MEGA_CATALOG.filter(
    (item) => item.category === 'Transition' && Boolean(item.sfxPreset)
  );
  assert.ok(sfxTransitions.length >= 100);
  assert.ok(DAVINCI_LUTS.length >= 6);
  assert.ok(MEGA_CATALOG.every((item) => item.vendor === 'FX'));
});

test('creative library exposes a large unique catalog with editable graphic variants', () => {
  assert.ok(MEGA_CATALOG.length > 12000 && MEGA_CATALOG.length <= 14000, `Expected expanded duplicate-free catalog with 1000 icon and PNG variants plus expanded materials, got ${MEGA_CATALOG.length}`);
  const effectSignatures = MEGA_CATALOG
    .filter((item) => item.category === 'Effects' && item.effectType)
    .map((item) => `${item.effectType}:${JSON.stringify(Object.entries(item.effectParams ?? {}).sort(([a], [b]) => a.localeCompare(b)))}`);
  assert.equal(new Set(effectSignatures).size, effectSignatures.length, 'Effect presets must not repeat identical shader settings');
  assert.equal(new Set(MEGA_CATALOG.map((item) => item.id)).size, MEGA_CATALOG.length);
  assert.equal(MEGA_CATALOG.filter((item) => item.category === 'Shapes').length, 1680);
  assert.equal(MEGA_CATALOG.filter((item) => item.category === 'Titles').length, 100);
  assert.equal(MEGA_CATALOG.filter((item) => item.category === 'Particles').length, 300);
  assert.equal(MEGA_CATALOG.filter((item) => item.category === 'Visualizers').length, 120);
  assert.equal(MEGA_CATALOG.filter((item) => item.category === 'Backgrounds').length, 340);
  assert.equal(MEGA_CATALOG.filter((item) => item.assetTemplate || item.assetTemplates?.length).length, 6220);
  assert.equal(MEGA_CATALOG.filter((item) => item.assetTemplates?.length).length, 3920);
  assert.equal(MEGA_CATALOG.filter((item) => item.category === 'Icons').length, 640);
  assert.equal(MEGA_CATALOG.filter((item) => item.category === 'Frames').length, 480);
  assert.equal(MEGA_CATALOG.filter((item) => item.category === 'Callouts').length, 560);
  assert.equal(MEGA_CATALOG.filter((item) => item.category === 'Dividers').length, 640);
  assert.equal(MEGA_CATALOG.filter((item) => item.category === 'Captions').length, 160);
  assert.equal(MEGA_CATALOG.filter((item) => item.category === 'Infographics').length, 240);
  assert.equal(MEGA_CATALOG.filter((item) => item.category === 'Social Kits').length, 240);
  assert.equal(MEGA_CATALOG.filter((item) => item.category === 'UI Elements').length, 240);
  assert.equal(MEGA_CATALOG.filter((item) => item.category === 'Decorative').length, 480);
  assert.equal(MEGA_CATALOG.filter((item) => item.category === 'Backgrounds').length, 340);
  assert.equal(MEGA_CATALOG.filter((item) => item.category === 'Textures').length, 1672);
  assert.ok(MEGA_CATALOG.filter((item) => item.category === 'Icons').every((item) => item.assetTemplates?.some((layer) => layer.kind === 'path')));
  assert.ok(MEGA_CATALOG.filter((item) => item.category === 'Captions').every((item) => item.assetTemplates?.some((layer) => layer.kind === 'caption')));
  assert.ok(MEGA_CATALOG.filter((item) => item.assetTemplates && item.assetTemplates.length > 1).length > 2500);
  assert.equal(MEGA_CATALOG.filter((item) => item.category === 'Animation' && item.motionVariant).length, 3080);
  assert.equal(MEGA_CATALOG.filter((item) => item.category === 'Transition' && item.motionVariant).length, 468);
});

test('graphic assets resolve old project IDs and export scalable, subject-specific SVG vectors', () => {
  const icon = renderGraphicSvgMarkup('iconset_0001', 'icon');
  const artwork = renderGraphicSvgMarkup('pngasset_0001', 'png');
  assert.ok(icon?.startsWith("<svg "));
  assert.ok(artwork?.startsWith("<svg "));
  assert.ok(icon?.includes("viewBox='0 0 512 512'"));
  assert.ok(artwork?.includes("aria-label='Laptop'"));
  assert.ok(!icon?.includes("<image"), 'icon SVG must contain editable vector paths');
  assert.ok(!artwork?.includes("<image"), 'gradient artwork must contain vector paths, not raster images');
  assert.ok(artwork?.includes("width='100%' height='100%'"), 'artwork background fills the scalable SVG viewport');
  const recoloured = renderGraphicSvgMarkup('pngasset_faceless-men_40', 'png', '#FF00AA');
  assert.ok(recoloured?.includes('#FF00AA'), 'legacy asset IDs remain resolvable');
  assert.notEqual(recoloured, artwork, 'legacy IDs resolve to an individual subject artwork');
  assert.ok(renderGraphicSvgMarkup('iconset_laptops_01', 'icon'), 'older icon IDs remain resolvable');
  assert.equal(renderGraphicSvgMarkup('missing-preset', 'icon'), null);
});

test('catalog motion variants change direction, strength, timing and LUT grade', () => {
  const leftPreset = MEGA_CATALOG.find((item) =>
    item.category === 'Animation' && item.motionVariant?.direction === 'left'
  );
  assert.ok(leftPreset?.basePresetId && leftPreset.motionVariant);
  const source = makeClip({ duration: 4, transform: { ...makeClip().transform, x: 30, y: -20 } });
  const animated = applyCatalogMotionVariant(
    applyMotionPresetToClip(source, leftPreset.basePresetId),
    leftPreset.motionVariant
  );
  assert.equal(animated.keyframes.x?.length, 2);
  assert.ok((animated.keyframes.x?.[0].value ?? 0) < source.transform.x);
  assert.equal(animated.keyframes.x?.[1].value, source.transform.x);
  assert.equal(animated.keyframes.x?.[1].time, leftPreset.motionVariant.duration);

  const lutPreset = MEGA_CATALOG.find((item) =>
    item.category === 'Color LUT' && item.lutStrength === 0.5 && item.lutMood === 'sci-fi'
  );
  assert.ok(lutPreset?.lutName);
  const lut = DAVINCI_LUTS.find((item) => item.name === lutPreset.lutName);
  assert.ok(lut);
  const grade = buildCatalogColorGrade(lutPreset, lut.grade);
  assert.equal(grade.enabled, true);
  assert.ok(grade.lut.includes('sci-fi'));
  assert.ok(grade.lut.includes('50%'));
  assert.notEqual(grade.contrast, lut.grade.contrast);
});

test('SFX library contains 100 unique draggable presets', () => {
  assert.equal(SFX_LIBRARY.length, 100);
  assert.equal(new Set(SFX_LIBRARY.map((item) => item.id)).size, 100);
  assert.equal(new Set(SFX_LIBRARY.map((item) => item.name)).size, 100);
  assert.ok(SFX_LIBRARY.every((item) => item.sfxPreset?.startsWith('sfx-pack-')));
});

test('parsePsdLayersFromBuffer extracts binary 8BPS PSD layers and parseIllustratorLayersFromText extracts AI vector paths', () => {
  // Construct minimal valid 8BPS PSD buffer with 1 layer ("HeroTitle")
  const buf = new ArrayBuffer(128);
  const view = new DataView(buf);
  // '8BPS'
  view.setUint8(0, 56);
  view.setUint8(1, 66);
  view.setUint8(2, 80);
  view.setUint8(3, 83);
  view.setUint16(4, 1, false); // version 1
  view.setUint16(12, 4, false); // channels
  view.setUint32(14, 720, false); // height
  view.setUint32(18, 1280, false); // width
  view.setUint16(22, 8, false); // depth
  view.setUint32(26, 0, false); // color mode len = 0
  view.setUint32(30, 0, false); // img resources len = 0

  // Layer & Mask Info section at offset 34
  let p = 34;
  view.setUint32(p, 64, false); p += 4; // layerMaskLen
  view.setUint32(p, 56, false); p += 4; // layerInfoLen
  view.setInt16(p, 1, false); p += 2;   // layerCount = 1
  view.setInt32(p, 10, false); p += 4;  // top
  view.setInt32(p, 20, false); p += 4;  // left
  view.setInt32(p, 210, false); p += 4; // bottom
  view.setInt32(p, 420, false); p += 4; // right
  view.setUint16(p, 0, false); p += 2;  // 0 channels for metadata test
  p += 12; // 8BIM + blend + opacity + flags
  view.setUint32(p, 20, false); p += 4; // extraLen
  view.setUint32(p, 0, false); p += 4;  // maskDataLen
  view.setUint32(p, 0, false); p += 4;  // blendRangeLen
  const name = 'HeroTitle';
  view.setUint8(p++, name.length);
  for (let i = 0; i < name.length; i++) {
    view.setUint8(p++, name.charCodeAt(i));
  }

  const psdLayers = parsePsdLayersFromBuffer(buf, 'banner.psd');
  assert.equal(psdLayers.length, 1);
  assert.ok(psdLayers[0].name.includes('HeroTitle'));

  const aiText = `%!PS-Adobe-3.0\n100 200 m\n300 200 l\n300 400 l\nf\n`;
  const aiLayers = parseIllustratorLayersFromText(aiText, 'logo.ai');
  assert.equal(aiLayers.length, 1);
  assert.equal(aiLayers[0].kind, 'path');
  assert.equal(aiLayers[0].defaultPath?.points.length, 3);
});

test('analyzeMotionTrack and applyTrackPointsToTargetClip generate tracking keyframes', () => {
  const source = makeClip({ start: 0, duration: 4 });
  const points = analyzeMotionTrack(source, 50, -30, 30);
  assert.ok(points.length >= 4);
  const overlay = makeClip({ id: 'overlay_txt', kind: 'text', duration: 4 });
  const tracked = applyTrackPointsToTargetClip(overlay, points);
  assert.equal(tracked.keyframes.x?.length, points.length);
  assert.equal(tracked.keyframes.y?.length, points.length);
});

test('AE expression engine evaluates AE wiggle, keyframe loops, Bounce recipes, and rejects unsafe syntax', () => {
  const ctx = { time: 1.5, localTime: 1.5, duration: 4, value: 100 };
  const wig = evaluateExpression('wiggle(3, 25)', ctx);
  assert.ok(Number.isFinite(wig) && wig >= 75 && wig <= 125 && wig !== 100);

  const legacyLoop = evaluateExpression('loopOut(2) * 10', { ...ctx, localTime: 3.0 });
  assert.equal(legacyLoop, 1250);

  const keys = [{ time: 0, value: 0 }, { time: 1, value: 100 }];
  const sample = (time: number) => Math.max(0, Math.min(100, time * 100));
  const velocity = (time: number) => (sample(time + 0.0001) - sample(time - 0.0001)) / 0.0002;
  const bounce = [
    'amp = 0.1;', 'freq = 2.0;', 'decay = 2.0;', 'n = 0;',
    'if (numKeys > 0) {',
    ' n = nearestKey(time).index;',
    ' if (key(n).time > time) { n--; }',
    '}',
    'if (n == 0) { value; }',
    'else {',
    ' t = time - key(n).time;',
    ' if (n > 0 && t < 1) {',
    '  v = velocityAtTime(key(n).time - thisComp.frameDuration / 10);',
    '  value + amp * v * Math.sin(freq * t * 2 * Math.PI) / Math.exp(decay * t);',
    ' } else { value; }',
    '}',
  ].join('\n');
  const bounceValue = evaluateExpression(bounce, {
    time: 1.05, localTime: 1.05, duration: 2, value: 100,
    keyframes: keys, frameDuration: 1 / 30,
    valueAtTime: sample, velocityAtTime: velocity,
  });
  assert.ok(bounceValue > 100 && Number.isFinite(bounceValue));
  assert.equal(validateExpressionSyntax(bounce), true);

  const pingPong = evaluateExpression('loopOut("pingpong")', {
    ...ctx, time: 1.5, keyframes: keys, valueAtTime: sample,
  });
  assert.equal(pingPong, 50);

  assert.equal(validateExpressionSyntax('wiggle(4, 20)'), true);
  assert.equal(validateExpressionSyntax('window.location'), false);
  assert.equal(evaluateExpression('globalThis.process', ctx), 100);
});

test('computeVideoScopes computes luma histogram/waveform/parade/vectorscope and generateSrtSubtitles formats SRT', () => {
  const rgba = new Uint8ClampedArray([
    255, 0, 0, 255,
    0, 255, 0, 255,
    0, 0, 255, 255,
    255, 255, 255, 255,
  ]);
  const scopes = computeVideoScopes(rgba, 2, 2);
  assert.equal(scopes.histogram.luma.length, 32);
  assert.equal(scopes.waveform.length, 48);
  assert.ok(scopes.peakLuma >= 90);
  assert.ok(scopes.vectorscope.length > 0);

  const srt = generateSrtSubtitles([
    { id: 'c1', start: 0.5, end: 2.25, text: 'Hello Kinetix' },
  ]);
  assert.ok(srt.includes('00:00:00,500 --> 00:00:02,250'));
  assert.ok(srt.includes('Hello Kinetix'));
});

test('parseSrtSubtitles imports numbered, multi-line and cue-settings SRT blocks', () => {
  const cues = parseSrtSubtitles(
    '\uFEFF1\r\n00:00:01,250 --> 00:00:03,500\r\n<i>Hello</i> &amp; welcome\r\nsecond line\r\n\r\n' +
    '00:01:02.5 --> 00:01:04.000 align:start position:10%\r\nGoodbye\r\n\r\n' +
    '3\r\n00:00:05,000 --> 00:00:04,000\r\nInvalid timing\r\n'
  );

  assert.equal(cues.length, 2);
  assert.equal(cues[0].start, 1.25);
  assert.equal(cues[0].end, 3.5);
  assert.equal(cues[0].text, 'Hello & welcome\nsecond line');
  assert.equal(cues[1].start, 62.5);
  assert.equal(cues[1].end, 64);
});

test('rippleDeleteGap closes only the selected track and keeps other lanes in place', () => {
  const beforeGap = makeClip({ id: 'gap_before', start: 0, duration: 2, trackId: 'track_v1' });
  const afterGap = makeClip({ id: 'gap_after', start: 5, duration: 2, trackId: 'track_v1' });
  const otherTrack = makeClip({ id: 'gap_audio', start: 5, duration: 2, trackId: 'track_a1' });
  const result = rippleDeleteGap([beforeGap, afterGap, otherTrack], 'track_v1', 2, 3);
  assert.equal(result.find((clip) => clip.id === 'gap_after')?.start, 2);
  assert.equal(result.find((clip) => clip.id === 'gap_before')?.start, 0);
  assert.equal(result.find((clip) => clip.id === 'gap_audio')?.start, 5);
  const unchanged = [beforeGap];
  assert.equal(rippleDeleteGap(unchanged, 'track_v1', 2, 0), unchanged);
});

test('duplicateClip deep-copies nested layer properties and effect controls', () => {
  const source = makeClip({
    kind: 'text',
    textProps: {
      text: 'Independent title',
      fontSize: 200,
      color: '#FFFFFF',
      fontWeight: 700,
      letterSpacing: 0,
      align: 'center',
    },
    effects: [createEffectInstance('blur')],
    keyframes: {
      opacity: [{ id: 'source-opacity', time: 0, value: 68, easing: 'linear' }],
    },
  });
  const copy = duplicateClip(source);

  assert.notEqual(copy.textProps, source.textProps);
  assert.notEqual(copy.effects, source.effects);
  assert.notEqual(copy.effects[0], source.effects[0]);
  assert.notEqual(copy.effects[0].params, source.effects[0].params);
  assert.notEqual(copy.keyframes.opacity, source.keyframes.opacity);
  assert.notEqual(copy.keyframes.opacity?.[0].id, source.keyframes.opacity?.[0].id);

  copy.textProps!.fontSize = 120;
  copy.effects[0].params.radius = 44;
  copy.keyframes.opacity![0].value = 12;
  assert.equal(source.textProps?.fontSize, 200);
  assert.equal(source.effects[0].params.radius, 8);
  assert.equal(source.keyframes.opacity?.[0].value, 68);
});

test('rippleDeleteClip, duplicateClip, and freezeFrameClip preserve NLE invariants', () => {
  const c1 = makeClip({ id: 'c1', start: 0, duration: 2, trackId: 'track_v1' });
  const c2 = makeClip({ id: 'c2', start: 3, duration: 2, trackId: 'track_v1' });
  const cOther = makeClip({ id: 'c3', start: 4, duration: 2, trackId: 'track_v2' });

  const rippled = rippleDeleteClip([c1, c2, cOther], 'c1');
  assert.equal(rippled.length, 2);
  assert.equal(rippled.find((c) => c.id === 'c2')?.start, 1);
  assert.equal(rippled.find((c) => c.id === 'c3')?.start, 4);

  const dup = duplicateClip(c1);
  assert.notEqual(dup.id, c1.id);
  assert.ok(dup.start > c1.start);

  const fz = freezeFrameClip(c1, 1.2, {
    x: 42,
    y: 0,
    z: 0,
    scale: 100,
    rotation: 0,
    rotationX: 0,
    rotationY: 0,
    opacity: 100,
  });
  assert.equal(fz.transform.x, 42);
  assert.equal(fz.speed, 0.25);
});

test('computeAnchorScreenCenter and applyLumaMatteToPixels compute accurate geometry center and luma mattes', () => {
  const noAnchor = computeAnchorScreenCenter(640, 360, 0, 0, 1, 1, 0);
  assert.equal(noAnchor.screenCx, 640);
  assert.equal(noAnchor.screenCy, 360);

  // Anchor offset (100, 0) rotated 90 deg at scale 1.5 -> (-150, 0) rotated 90 deg = (0, -150)
  const rotated = computeAnchorScreenCenter(640, 360, 100, 0, 1.5, 1.5, Math.PI / 2);
  assert.ok(Math.abs(rotated.screenCx - 640) < 1e-6);
  assert.ok(Math.abs(rotated.screenCy - 210) < 1e-6);

  const target = new Uint8ClampedArray([
    255, 255, 255, 255,
    255, 255, 255, 255,
  ]);
  const matte = new Uint8ClampedArray([
    255, 255, 255, 255, // Full white opaque -> keeps 255 alpha
    0, 0, 0, 255,       // Black opaque -> 0 alpha
  ]);
  applyLumaMatteToPixels(target, matte);
  assert.equal(target[3], 255);
  assert.equal(target[7], 0);
});

test('getClipLocalTime handles speed multiplier and reversed playback', () => {
  const fast = makeClip({ start: 2, duration: 4, speed: 2 });
  assert.equal(getClipLocalTime(fast, 3), 2);

  const rev = makeClip({ start: 2, duration: 4, reversed: true, speed: 1 });
  assert.equal(getClipLocalTime(rev, 3), 3);
});



test('smooth speed ramps integrate source time and expose varying playback rates', () => {
  const clip = makeClip({
    start: 10,
    duration: 4,
    speed: 1,
    speedRamp: [
      { id: 'ramp-start', time: 0, speed: 1 },
      { id: 'ramp-mid', time: 2, speed: 2 },
      { id: 'ramp-end', time: 4, speed: 1 },
    ],
  });

  assert.equal(getClipSpeedAtLocalTime(clip, 0), 1);
  assert.equal(getClipSpeedAtLocalTime(clip, 2), 2);
  assert.equal(getClipSpeedAtLocalTime(clip, 4), 1);
  assert.ok(Math.abs(getClipSpeedAtLocalTime(clip, 1) - 1.5) < 0.0001);
  assert.ok(Math.abs(getClipSourceElapsedTime(clip, 2) - 3) < 0.0001);
  assert.ok(Math.abs(getClipLocalTime(clip, 12) - 3) < 0.0001);
  assert.ok(Math.abs(getClipSourceElapsedTime(clip, 4) - 6) < 0.0001);

  const reversed = { ...clip, reversed: true };
  assert.ok(Math.abs(getClipLocalTime(reversed, 12) - 3) < 0.0001);
});

test('Adobe Speed percentage maps 100 to normal, lower to slow and higher to fast', () => {
  assert.equal(speedDurationPercentToPlaybackRate(100), 1);
  assert.equal(speedDurationPercentToPlaybackRate(50), 0.5);
  assert.equal(speedDurationPercentToPlaybackRate(25), 0.25);
  assert.equal(speedDurationPercentToPlaybackRate(200), 2);
  assert.equal(speedDurationPercentToPlaybackRate(400), 4);
  assert.equal(playbackRateToSpeedDurationPercent(1), 100);
  assert.equal(playbackRateToSpeedDurationPercent(2), 200);
  assert.equal(playbackRateToSpeedDurationPercent(0.5), 50);
  assert.equal(speedDurationPercentToPlaybackRate(0), 0.01);
  assert.equal(speedDurationPercentToPlaybackRate(20000), 100);
});

test('sync-locked track clips ripple together while unlocked tracks keep their timing', () => {
  const clip = (id: string, trackId: string, start: number, duration = 2) => ({
    id, trackId, start, duration, sourceIn: 0, kind: 'video' as const,
  }) as TimelineClip;
  const clips = [clip('v1-target', 'V1', 0), clip('v1-next', 'V1', 5), clip('v2-next', 'V2', 6), clip('a1-next', 'A1', 7), clip('v3-free', 'V3', 8)];
  const next = rippleDeleteClip(clips, 'v1-target', ['V2', 'A1']);
  assert.equal(next.find((item) => item.id === 'v1-next')?.start, 3);
  assert.equal(next.find((item) => item.id === 'v2-next')?.start, 4);
  assert.equal(next.find((item) => item.id === 'a1-next')?.start, 5);
  assert.equal(next.find((item) => item.id === 'v3-free')?.start, 8);
});

test('ripple-delete gap can move the same edit range on sync-locked tracks', () => {
  const clip = (id: string, trackId: string, start: number) => ({ id, trackId, start, duration: 1, sourceIn: 0, kind: 'video' as const }) as TimelineClip;
  const clips = [clip('gap-v1-before', 'V1', 0), clip('gap-v1-after', 'V1', 6), clip('gap-v2-after', 'V2', 7), clip('gap-v3-free', 'V3', 8)];
  const next = rippleDeleteGap(clips, 'V1', 3, 2, ['V2']);
  assert.equal(next.find((item) => item.id === 'gap-v1-after')?.start, 4);
  assert.equal(next.find((item) => item.id === 'gap-v2-after')?.start, 5);
  assert.equal(next.find((item) => item.id === 'gap-v3-free')?.start, 8);
});

test('playback speed is clamped to the extended 0.01x–100x range', () => {
  const slow = makeClip({ speed: 0.001 });
  const fast = makeClip({ speed: 250 });
  assert.equal(getClipSpeedAtLocalTime(slow, 0), 0.01);
  assert.equal(getClipSpeedAtLocalTime(fast, 0), 100);
  assert.equal(getClipSourceElapsedTime(slow, 2), 0.02);
  assert.equal(getClipSourceElapsedTime(fast, 2), 200);
});

test('content-aware inpainting reconstructs a masked patch from surrounding pixels', () => {
  const width = 11, height = 11;
  const pixels = new Uint8ClampedArray(width * height * 4);
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const index = (y * width + x) * 4;
    pixels[index] = 72;
    pixels[index + 1] = 128;
    pixels[index + 2] = 184;
    pixels[index + 3] = 255;
    if (x >= 4 && x <= 6 && y >= 4 && y <= 6) {
      mask[y * width + x] = 1;
      pixels[index] = 240;
      pixels[index + 1] = 16;
      pixels[index + 2] = 16;
    }
  }
  const filled = inpaintRgba(pixels, width, height, mask, 'standard');
  const center = (5 * width + 5) * 4;
  assert.ok(Math.abs(filled[center] - 72) <= 1);
  assert.ok(Math.abs(filled[center + 1] - 128) <= 1);
  assert.ok(Math.abs(filled[center + 2] - 184) <= 1);
  assert.equal(filled[center + 3], 255);
});

test('color node graph evaluates only nodes connected from Media In to Media Out', () => {
  const grade = { ...DEFAULT_COLOR_GRADE, enabled: true, contrast: 154, saturation: 132 };
  const graph = createDefaultColorNodeGraph(grade);
  const evaluated = evaluateColorNodeGraph(graph, grade);
  assert.equal(evaluated?.contrast, 154);
  assert.equal(evaluated?.saturation, 132);

  const bypassPrimary = updateColorNode(graph, 'color-primary', { enabled: false });
  const bypassed = evaluateColorNodeGraph(bypassPrimary, grade);
  assert.equal(bypassed?.contrast, 100);

  const disconnected = {
    ...graph,
    connections: graph.connections.filter((edge) => edge.from !== 'color-primary' && edge.to !== 'color-primary'),
  };
  const withoutPrimary = evaluateColorNodeGraph(disconnected, grade);
  assert.equal(withoutPrimary?.enabled, false);
});

test('color graph connections reject feedback cycles', () => {
  const graph = createDefaultColorNodeGraph(DEFAULT_COLOR_GRADE);
  assert.throws(() => connectColorNodes(graph, 'color-output', 'color-input'), /feedback loop/);
  assert.equal(connectColorNodes(graph, 'color-input', 'color-primary').connections.length, graph.connections.length);
});

test('color graph disconnect removes only the selected cable', () => {
  const graph = createDefaultColorNodeGraph(DEFAULT_COLOR_GRADE);
  const removedId = graph.connections[1].id;
  const disconnected = disconnectColorNodeConnection(graph, removedId);
  assert.equal(disconnected.connections.length, graph.connections.length - 1);
  assert.ok(disconnected.nodes.some((node) => node.id === 'color-curves'));
  assert.ok(graph.connections.some((connection) => connection.id === removedId));
});

test('volume keyframes evaluate independently from transform properties', () => {
  const clip = makeClip({ volume: 80 });
  const keyed = upsertKeyframe(clip, 'volume', 0, 20, 'linear');
  const keyed2 = upsertKeyframe(keyed, 'volume', 4, 100, 'linear');
  assert.equal(evaluateClipTransform(keyed2, 2).volume, 20);
  assert.equal(evaluateClipTransform(keyed2, 4).volume, 60);
  const frozen = togglePropertyKeyframing(keyed2, 'volume', 2);
  assert.equal(frozen.volume, 60);
  assert.equal(frozen.keyframes.volume, undefined);
});

test('text animator catalogue has 200 named presets and preserves legacy IDs', () => {
  assert.equal(TEXT_ANIMATORS.length, 200);
  assert.equal(new Set(TEXT_ANIMATORS.map((item) => item.id)).size, 200);
  assert.equal(new Set(TEXT_ANIMATORS.map((item) => item.name)).size, 200);
  assert.ok(TEXT_ANIMATORS.every((item) => item.duration > 0 && item.intensity > 0));
  assert.equal(TEXT_ANIMATORS[0].name, 'Fade In / Fade Out');
  assert.equal(TEXT_ANIMATORS[199].name, 'Clean Stinger Logo + Tagline Reveal');
  assert.equal(getTextAnimatorDefinition('animator-100')?.variant, 10);
  assert.equal(getTextAnimatorDefinition('textfx-200')?.variant, 25);
  assert.equal(getTextAnimatorDefinition('none'), undefined);
});

test('AE-style text animator selectors and property keyframes evaluate per character, word, line and color', () => {
  const rangeSelector = {
    mode: 'range' as const, basedOn: 'words' as const,
    start: 0, end: 50, offset: 0, shape: 'square' as const,
    amount: 100, frequency: 2, correlation: 75, randomSeed: 7,
  };
  const wordWeights = evaluateTextAnimatorWeights('ABC DEF', rangeSelector, 0);
  assert.equal(wordWeights.length, 7);
  assert.equal(wordWeights[0], 1, 'first word is inside the selected range');
  assert.equal(wordWeights[4], 0, 'second word is outside the selected range');

  const fullRange = evaluateTextAnimatorWeights('AB', { ...rangeSelector, basedOn: 'characters', end: 100 }, 0);
  assert.deepEqual(fullRange, [1, 1]);
  const emptyRange = evaluateTextAnimatorWeights('AB', { ...rangeSelector, basedOn: 'characters', start: 50, end: 50 }, 0);
  assert.deepEqual(emptyRange, [0, 0]);

  const wiggly = { ...rangeSelector, mode: 'wiggly' as const, basedOn: 'characters' as const };
  assert.deepEqual(
    evaluateTextAnimatorWeights('ABCD', wiggly, 0.5),
    evaluateTextAnimatorWeights('ABCD', wiggly, 0.5),
    'wiggly selector is deterministic for a fixed time and seed',
  );
  assert.notDeepEqual(
    evaluateTextAnimatorWeights('ABCD', wiggly, 0.5),
    evaluateTextAnimatorWeights('ABCD', wiggly, 0.75),
  );

  const animator = {
    id: 'animator-test',
    name: 'Position',
    enabled: true,
    properties: { positionY: 0, fillColor: '#000000' },
    keyframes: {
      positionY: [
        { id: 'a', time: 0, value: 0, easing: 'linear' as const },
        { id: 'b', time: 1, value: 100, easing: 'linear' as const },
      ],
    },
    colorKeyframes: {
      fillColor: [
        { id: 'c', time: 0, value: '#000000', easing: 'linear' as const },
        { id: 'd', time: 1, value: '#FFFFFF', easing: 'linear' as const },
      ],
    },
    selector: rangeSelector,
  };
  assert.equal(evaluateTextAnimatorProperty(animator, 'positionY', 0.5), 50);
  assert.equal(evaluateTextAnimatorColor(animator, 'fillColor', 0.5), '#808080');
  assert.equal(mixTextColor('#000000', '#FFFFFF', 0.25), '#404040');

  assert.equal(interpolateTextContent('ABCD', 'WXYZ', 0), 'ABCD');
  assert.equal(interpolateTextContent('ABCD', 'WXYZ', 0.5), 'WXCD');
  assert.equal(interpolateTextContent('ABCD', 'WXYZ', 1), 'WXYZ');
  const contentKeyframes = [
    { id: 'text-1', time: 1, value: 'WXYZ', easing: 'linear' as const },
    { id: 'text-2', time: 2, value: 'EFGH', easing: 'linear' as const },
  ];
  assert.equal(evaluateTextContentAtTime('ABCD', contentKeyframes, 0), 'ABCD');
  assert.equal(evaluateTextContentAtTime('ABCD', contentKeyframes, 0.5), 'WXCD');
  assert.equal(evaluateTextContentAtTime('ABCD', contentKeyframes, 1.5), 'EFYZ');
  assert.equal(evaluateTextContentAtTime('ABCD', contentKeyframes, 2.5), 'EFGH');

  const trimKeys = [
    { id: 's', time: 0, value: 0, easing: 'linear' as const },
    { id: 'e', time: 2, value: 100, easing: 'linear' as const },
  ];
  assert.equal(evaluateTextTrimPathValue(trimKeys, 1, 0), 50);
});

test('live text trim traces full glyph-mask contours and supports wrapped path-length intervals', () => {
  const solidMask = new Uint8Array([
    255, 255,
    255, 255,
  ]);
  const solidContours = traceAlphaContours(solidMask, 2, 2, 128);
  assert.equal(solidContours.length, 1);
  assert.equal(solidContours[0].points.length, 5);
  assert.equal(solidContours[0].length, 8);

  const ringMask = new Uint8Array([
    255, 255, 255,
    255, 0, 255,
    255, 255, 255,
  ]);
  const ringContours = traceAlphaContours(ringMask, 3, 3, 128);
  assert.equal(ringContours.length, 2, 'outside glyph boundary and enclosed counter are both preserved');
  assert.ok(ringContours[0].length > ringContours[1].length);

  assert.deepEqual(normalizeTrimIntervals(20, 80, 0), [[20, 80]]);
  assert.deepEqual(normalizeTrimIntervals(80, 20, 0), [[80, 100], [0, 20]]);
  assert.deepEqual(normalizeTrimIntervals(0, 100, 35), [[0, 100]]);
  assert.deepEqual(normalizeTrimIntervals(25, 25, 0), []);
});

test('color palette data remains available to the preset catalog', () => {
  assert.ok(COLOR_PALETTES.length >= 15);
  assert.equal(new Set(COLOR_PALETTES.map((palette) => palette.id)).size, COLOR_PALETTES.length);
  assert.ok(COLOR_PALETTES.every((palette) =>
    palette.name.length > 0 &&
    palette.colors.length === 5 &&
    palette.colors.every((color) => /^#[0-9A-F]{6}$/i.test(color))
  ));
});

test('WebM muxer writes an EBML document with VP9 video track, clusters and seek cues', () => {
  const bytes = muxWebMVideo([
    { timestamp: 0, keyFrame: true, data: new Uint8Array([1, 2, 3, 4]) },
    { timestamp: 33_333, keyFrame: false, data: new Uint8Array([5, 6, 7]) },
    { timestamp: 66_666, keyFrame: false, data: new Uint8Array([8, 9]) },
  ], 1920, 1080, 30, 'vp9');
  const text = Array.from(bytes.slice(0, 4)).map((value) => value.toString(16).padStart(2, '0')).join('');
  assert.equal(text, '1a45dfa3');
  const document = new TextDecoder('latin1').decode(bytes);
  assert.ok(document.includes('webm'));
  assert.ok(document.includes('V_VP9'));
  assert.ok(document.includes('Kinetix Studio WebCodecs Renderer'));
  const containsBytes = (needle: number[]) => bytes.some((_, offset) =>
    needle.every((value, index) => bytes[offset + index] === value)
  );
  assert.ok(containsBytes([0x1f, 0x43, 0xb6, 0x75]));
  assert.ok(containsBytes([0x1c, 0x53, 0xbb, 0x6b]));
  assert.ok(bytes.length > 100);
});

test('WebM muxer rejects empty frame lists and invalid dimensions', () => {
  assert.throws(() => muxWebMVideo([], 1920, 1080, 30, 'vp9'), /no encoded video frames/i);
  assert.throws(() => muxWebMVideo([{ timestamp: 0, keyFrame: true, data: new Uint8Array([1]) }], 0, 1080, 30, 'vp9'), /invalid webm video/i);
});

test('Fusion graph persists draggable node positions and validates cable cycles', () => {
  const clip = makeClip({ effects: [createEffectInstance('glow'), createEffectInstance('blur')] });
  const graph = createDefaultFusionGraph(clip);
  const mediaIn = graph.nodes.find((node) => node.type === 'media-in')!;
  const mediaOut = graph.nodes.find((node) => node.type === 'media-out')!;
  assert.equal(wouldCreateFusionCycle(graph, mediaOut.id, mediaIn.id), true);
  assert.throws(() => addFusionConnection(graph, mediaOut.id, mediaIn.id), /feedback loop/i);
  const withConnection = addFusionConnection(graph, mediaIn.id, mediaOut.id);
  assert.ok(withConnection.connections.some((edge) => edge.from === mediaIn.id && edge.to === mediaOut.id));
  const moved = { ...graph, nodes: graph.nodes.map((node) => node.id === mediaIn.id ? { ...node, x: 420, y: 90 } : node) };
  const restored = mergeFusionGraphWithClip(moved, clip);
  assert.equal(restored.nodes.find((node) => node.id === mediaIn.id)?.x, 420);
});

test('Fusion graph merge preserves intentionally disconnected cables', () => {
  const clip = makeClip({ effects: [createEffectInstance('glow'), createEffectInstance('blur')] });
  const graph = createDefaultFusionGraph(clip);
  const disconnected = { ...graph, connections: graph.connections.slice(1) };
  const restored = mergeFusionGraphWithClip(disconnected, clip);
  assert.deepEqual(restored.connections, disconnected.connections);
  assert.equal(restored.nodes.length, graph.nodes.length);
});

test('Fusion node cable order controls effect processing order', () => {
  const clip = makeClip({ effects: [createEffectInstance('glow'), createEffectInstance('blur')] });
  const graph = createDefaultFusionGraph(clip);
  const effectNodes = graph.nodes.filter((node) => node.type === 'effect');
  const [first, second] = effectNodes;
  const custom = {
    ...graph,
    connections: graph.connections.filter((edge) => edge.from !== first.id && edge.to !== second.id)
      .concat([{ id: 'custom-reorder', from: second.id, to: first.id }]),
  };
  const ordered = orderFusionEffectIds(custom);
  assert.equal(ordered[0], second.effectId);
  assert.equal(ordered[1], first.effectId);
});


test('effect parameters interpolate and retain multiple independent keyframes', () => {
  const effect = { id: 'fx_blur', type: 'blur' as const, name: 'Blur', enabled: true, params: { radius: 2 } };
  const first = upsertEffectParamKeyframe(effect, 'radius', 0, 2);
  const second = upsertEffectParamKeyframe(first, 'radius', 2, 18);
  const third = upsertEffectParamKeyframe(second, 'radius', 3, 30);
  assert.equal(third.keyframes?.radius?.length, 3);
  assert.equal(evaluateEffectParamValue(third, 'radius', 1), 10);
  assert.equal(evaluateEffectStackAtTime([third], 2.5)[0].params.radius, 24);
  assert.equal('keyframes' in effect, false);
});

test('effect parameter stopwatch freezes current value and diamond toggles a keyframe', () => {
  const animated = {
    id: 'fx_glow', type: 'glow' as const, name: 'Glow', enabled: true, params: { radius: 4 },
    keyframes: { radius: [
      { id: 'start', time: 0, value: 4, easing: 'linear' as const },
      { id: 'end', time: 2, value: 20, easing: 'linear' as const },
    ] },
  };
  const frozen = toggleEffectParamKeyframing(animated, 'radius', 1);
  assert.equal(frozen.params.radius, 12);
  assert.equal(frozen.keyframes?.radius, undefined);
  const oneKey = toggleEffectParamKeyframe(frozen, 'radius', 1);
  assert.equal(oneKey.keyframes?.radius?.length, 1);
  assert.equal(oneKey.keyframes?.radius?.[0].value, 12);
});


import {
  addProceduralNode,
  connectProceduralNodes,
  createDefaultProceduralGraph,
  evaluateProceduralGraph,
  topologicalOrder,
  subdivideBufferGeometry,
} from './procedural3d';

test('procedural DAG evaluates geometry through transform, subdivision and noise nodes', () => {
  let graph = createDefaultProceduralGraph();
  graph = addProceduralNode(graph, 'subdivide');
  graph = addProceduralNode(graph, 'noise');
  const result = evaluateProceduralGraph(graph);
  assert.ok(result.vertexCount > 24);
  assert.ok(result.triangleCount > 12);
  assert.equal(result.instances.length, 0);
  assert.ok(result.order.includes('output-main'));
  result.geometry.dispose();
});

test('procedural DAG creates instanced cloner matrices and validates cycles', () => {
  let graph = createDefaultProceduralGraph();
  graph = addProceduralNode(graph, 'cloner');
  const result = evaluateProceduralGraph(graph);
  assert.equal(result.instances.length, 25);
  assert.equal(result.vertexCount, 24);
  result.geometry.dispose();

  assert.throws(() => connectProceduralNodes(graph, 'output-main', 'source-box'), /cycle/i);
});

test('procedural graph can merge a second primitive into the existing output branch', () => {
  const graph = addProceduralNode(createDefaultProceduralGraph(), 'sphere');
  assert.ok(graph.nodes.some((node) => node.type === 'merge'));
  const order = topologicalOrder(graph);
  const result = evaluateProceduralGraph(graph);
  assert.equal(order.length, graph.nodes.length);
  assert.ok(result.triangleCount > 12);
  result.geometry.dispose();
});

import { applySculptBrush } from './sculpt3d';
import {
  applyBitmapSculptMask,
  applyColorIdSculptMask,
  applyFaceSetMask,
  applyProjectedMaskShape,
  ensureSculptMask,
  generateProceduralSculptMask,
  processSculptMask,
  paintSculptMaskBrush,
} from './sculptMasks3d';

test('BVH sculpt brush updates nearby mesh vertices and refits spatial bounds', () => {
  const geometry = new THREE.SphereGeometry(1, 24, 16);
  const position = geometry.getAttribute('position');
  const before = Float32Array.from(position.array as ArrayLike<number>);
  const result = applySculptBrush(geometry, {
    center: new THREE.Vector3(0, 0, 1),
    radius: 0.65,
    strength: 0.4,
    mode: 'inflate',
  });
  assert.ok(result.touchedVertices > 0);
  assert.ok(result.refitNodes > 0);
  assert.ok(Array.from(position.array as ArrayLike<number>).some((value, index) => Math.abs(value - before[index]) > 1e-6));
  assert.ok((geometry as THREE.BufferGeometry & { boundsTree?: unknown }).boundsTree);
  geometry.dispose();
});


test('procedural vertex attribute node emits per-vertex color data', () => {
  const graph = addProceduralNode(createDefaultProceduralGraph(), 'attribute');
  const result = evaluateProceduralGraph(graph);
  const color = result.geometry.getAttribute('color');
  assert.ok(color);
  assert.equal(color.count, result.vertexCount);
  result.geometry.dispose();
});


test('3D mask brush paints, erases and blocks sculpt deformation', () => {
  const geometry = new THREE.SphereGeometry(1, 24, 16);
  const position = geometry.getAttribute('position');
  const mask = ensureSculptMask(geometry);
  const painted = paintSculptMaskBrush(geometry, {
    center: new THREE.Vector3(0, 0, 1),
    radius: 0.7,
    strength: 1,
    mode: 'add',
  });
  assert.ok(painted > 0);
  assert.ok(Array.from(mask.array as ArrayLike<number>).some((value) => value > 0.9));

  const before = Float32Array.from(position.array as ArrayLike<number>);
  const sculpt = applySculptBrush(geometry, {
    center: new THREE.Vector3(0, 0, 1),
    radius: 0.7,
    strength: 1,
    mode: 'inflate',
  });
  assert.ok(sculpt.touchedVertices < painted);
  const after = Float32Array.from(position.array as ArrayLike<number>);
  for (let index = 0; index < mask.count; index++) {
    if (mask.getX(index) >= 0.999) {
      for (let axis = 0; axis < 3; axis++) assert.equal(after[index * 3 + axis], before[index * 3 + axis]);
    }
  }

  const erased = paintSculptMaskBrush(geometry, {
    center: new THREE.Vector3(0, 0, 1),
    radius: 0.7,
    strength: 1,
    mode: 'remove',
  });
  assert.ok(erased > 0);
  geometry.dispose();
});

test('3D mask operations invert, fill, clear, blur and expand/shrink mask edges', () => {
  const geometry = new THREE.BoxGeometry(1, 1, 1, 3, 3, 3);
  const mask = ensureSculptMask(geometry);
  mask.setX(0, 1);
  mask.needsUpdate = true;

  assert.ok(processSculptMask(geometry, 'grow', 1) > 0);
  assert.ok(Array.from(mask.array as ArrayLike<number>).filter((value) => value > 0).length > 1);
  assert.ok(processSculptMask(geometry, 'shrink', 1) >= 0);
  processSculptMask(geometry, 'blur', 0.5);
  processSculptMask(geometry, 'sharpen', 0.5);
  processSculptMask(geometry, 'fill');
  processSculptMask(geometry, 'invert');
  assert.ok(Array.from(mask.array as ArrayLike<number>).every((value) => value === 0));
  processSculptMask(geometry, 'invert');
  assert.ok(Array.from(mask.array as ArrayLike<number>).every((value) => value === 1));
  processSculptMask(geometry, 'clear');
  assert.ok(Array.from(mask.array as ArrayLike<number>).every((value) => value === 0));
  geometry.dispose();
});

test('procedural geometry masks can be generated from curvature, AO proxy, topology, normal and noise', () => {
  const geometry = new THREE.SphereGeometry(1, 18, 12);
  for (const mode of ['cavity', 'curvature', 'ambient-occlusion', 'topology', 'normal', 'noise', 'attribute', 'field'] as const) {
    processSculptMask(geometry, 'clear');
    const changed = generateProceduralSculptMask(geometry, mode, { threshold: 0.2, strength: 1 });
    assert.ok(changed > 0, mode + ' should change mask weights');
  }
  geometry.dispose();
});

test('projected shape, polygon group and bitmap masks target mesh vertices', () => {
  const geometry = new THREE.PlaneGeometry(2, 2, 8, 8);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  camera.position.set(0, 0, 5);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
  mesh.updateMatrixWorld(true);
  const shapeTouched = applyProjectedMaskShape(
    geometry, mesh.matrixWorld, camera,
    { left: 0, top: 0, width: 100, height: 100 },
    [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }],
    { mode: 'add' }
  );
  assert.ok(shapeTouched > 0);
  assert.ok(applyFaceSetMask(geometry, 0, false) > 0);
  processSculptMask(geometry, 'clear');

  const uv = geometry.getAttribute('uv');
  assert.ok(uv);
  const pixels = new Uint8ClampedArray(2 * 2 * 4).fill(255);
  assert.ok(applyBitmapSculptMask(geometry, 2, 2, pixels) > 0);
  geometry.dispose();
  mesh.material.dispose();
});

test('Color ID masks select vertices by their source vertex color', () => {
  const geometry = new THREE.BoxGeometry(1, 1, 1, 2, 2, 2);
  const colors = new THREE.Float32BufferAttribute(geometry.getAttribute('position').count * 3, 3);
  for (let index = 0; index < colors.count; index++) colors.setXYZ(index, index % 2 ? 1 : 0, 0, index % 2 ? 0 : 1);
  geometry.setAttribute('color', colors);
  const touched = applyColorIdSculptMask(geometry, new THREE.Color(1, 0, 0), 0.1);
  assert.ok(touched > 0);
  assert.ok(Array.from(ensureSculptMask(geometry).array as ArrayLike<number>).some((value) => value === 1));
  geometry.dispose();
});


test('mask morphology crosses duplicated vertices in non-indexed mesh geometry', () => {
  const geometry = new THREE.PlaneGeometry(1, 1, 3, 3).toNonIndexed();
  const mask = ensureSculptMask(geometry);
  mask.setX(0, 1);
  mask.needsUpdate = true;
  const changed = processSculptMask(geometry, 'grow', 1);
  assert.ok(changed > 1);
  assert.ok(Array.from(mask.array as ArrayLike<number>).filter((value) => value > 0.99).length > 1);
  geometry.dispose();
});

test('mesh subdivision preserves vertex masks, UVs and source color attributes', () => {
  const geometry = new THREE.BoxGeometry(1, 1, 1, 2, 2, 2);
  const mask = ensureSculptMask(geometry);
  mask.setX(0, 1);
  mask.setX(1, 0.4);
  mask.needsUpdate = true;
  const colors = new THREE.Float32BufferAttribute(geometry.getAttribute('position').count * 3, 3);
  for (let index = 0; index < colors.count; index++) colors.setXYZ(index, index / colors.count, 0.25, 0.75);
  geometry.setAttribute('color', colors);

  const subdivided = subdivideBufferGeometry(geometry, 1);
  assert.ok(subdivided.getAttribute('kinetixMask'));
  assert.ok(subdivided.getAttribute('uv'));
  assert.ok(subdivided.getAttribute('color'));
  assert.equal(subdivided.getAttribute('position').count, (geometry.index?.count ?? geometry.getAttribute('position').count) * 4);
  assert.ok(Array.from(subdivided.getAttribute('kinetixMask').array as ArrayLike<number>).some((value) => value > 0 && value < 1));
  geometry.dispose();
  subdivided.dispose();
});


test('Lumetri secondary hue/luma/saturation curves transform pixels', () => {
  const pixels = new Uint8ClampedArray([210, 95, 55, 255, 30, 80, 190, 255]);
  const before = [...pixels];
  applyLumetriSecondaryCurvesToPixels(pixels, {
    hueVsSat: [15, 0, 0, 0, -10],
    hueVsHue: [12, 0, 0, 0, 0],
    hueVsLuma: [10, 0, 0, 0, 0],
    lumaVsSat: [0, 5, 0, -5, 0],
    satVsSat: [0, 0, 10, 0, 0],
  });
  assert.notDeepEqual([...pixels], before);
  assert.ok(pixels.every((value) => Number.isFinite(value) && value >= 0 && value <= 255));
});

test('Lumetri HSL secondary refines key ranges and applies local correction', () => {
  const pixels = new Uint8ClampedArray([
    220, 80, 45, 255,
    220, 80, 45, 255,
    220, 80, 45, 255,
    25, 70, 205, 255,
    25, 70, 205, 255,
    25, 70, 205, 255,
  ]);
  const before = [...pixels];
  applyHslSecondaryToPixels(pixels, {
    enabled: true,
    hueCenter: 18,
    hueWidth: 70,
    hueShift: 18,
    saturation: 20,
    luminance: 8,
    softness: 30,
    saturationCenter: 75,
    saturationWidth: 70,
    luminanceCenter: 55,
    luminanceWidth: 90,
    denoise: 0,
    blur: 20,
    correctionTint: { r: 0.2, g: 0, b: -0.1, luma: 0 },
    correctionTemp: 8,
    correctionTintShift: 4,
    correctionContrast: 10,
    correctionSharpen: 30,
    correctionSaturation: 12,
  }, 3, 2);
  assert.notDeepEqual([...pixels], before);
  assert.deepEqual([...pixels.slice(12)], before.slice(12));
});

test('Lumetri creative looks, faded film and shadow/highlight tints modify pixels', () => {
  const pixels = new Uint8ClampedArray([25, 35, 48, 255, 200, 130, 65, 255]);
  const before = [...pixels];
  applyLumetriCreativeToPixels(pixels, 55,
    { r: 0.25, g: 0.05, b: -0.1, luma: 0 },
    { r: 0.1, g: 0.05, b: -0.15, luma: 0 }
  );
  assert.notDeepEqual([...pixels], before);
  const lookBefore = [...pixels];
  applyLumetriBuiltInLookToPixels(pixels, 'Teal & Orange Blockbuster', 70);
  assert.notDeepEqual([...pixels], lookBefore);
});


test('polygonal bokeh iris builds normalized six-to-twelve blade aperture kernels', () => {
  for (const blades of [6, 8, 10, 12]) {
    const kernel = createPolygonalApertureKernel(18, blades, 22);
    assert.equal(kernel.length, 1 + blades * 2);
    assert.ok(Math.abs(kernel.reduce((sum, sample) => sum + sample.weight, 0) - 1) < 1e-9);
    assert.ok(kernel.every((sample) => Number.isFinite(sample.x) && Number.isFinite(sample.y) && sample.weight > 0));
    assert.ok(kernel.some((sample) => Math.abs(Math.hypot(sample.x, sample.y) - 18) < 1e-8));
  }
  assert.deepEqual(createPolygonalApertureKernel(0, 6), [{ x: 0, y: 0, weight: 1 }]);
});

test('image-based spotlight gobo mask modulates the 2.5D light contribution', () => {
  const subject = makeClip({
    id: 'gobo-subject',
    start: 0,
    duration: 5,
    transform: { x: 0, y: 0, z: 0, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100 },
  });
  const spotlight = makeClip({
    id: 'gobo-spot',
    kind: 'light',
    start: 0,
    duration: 5,
    lightProps: {
      lightType: 'spot',
      color: '#ffffff',
      intensity: 100,
      coneAngle: 80,
      falloff: 45,
      castShadows: false,
      goboImagePixels: [0],
      goboImageWidth: 1,
      goboImageHeight: 1,
    },
  });
  const scene = [subject, spotlight];
  const world = resolveWorldTransform(subject, scene, 1);
  const blocked = computeLightShading(world, [spotlight], scene, 1);
  const unblockedSpot = {
    ...spotlight,
    lightProps: { ...spotlight.lightProps!, goboImagePixels: [255] },
  };
  const lit = computeLightShading(world, [unblockedSpot], [subject, unblockedSpot], 1);
  // The grayscale cookie is applied per output pixel in the canvas renderer,
  // so the center-point diffuse estimate must not dim an entire layer.
  assert.equal(lit.brightnessFactor, blocked.brightnessFactor);
  assert.equal(sampleGoboImageMask([0, 128, 255, 64], 2, 2, 0, 0), 0);
  assert.equal(sampleGoboImageMask([0, 128, 255, 64], 2, 2, 1, 0), 128 / 255);
  assert.equal(sampleGoboImageMask([0, 128, 255, 64], 2, 2, 0, 1), 255 / 255);
  assert.equal(sampleGoboImageMask([0, 128, 255, 64], 2, 2, 1, 1), 64 / 255);
  assert.equal(sampleGoboImageMask([255], 1, 1, -0.01, 0.5), 0);
});



test('AE-style effect library adds missing effects in all requested visual categories', () => {
  const expected = [
    '3D Channel Extract', 'Depth Matte', 'ExtractoR', 'ID Matte / IDentifier', 'Depth of Field',
    'Bilateral Blur', 'Camera Lens Blur', 'Camera Shake Blur', 'Compound Blur', 'Smart Blur',
    'Brightness & Contrast', 'Auto Color', 'Auto Contrast', 'Auto Levels', 'Change to Color',
    'Color Balance', 'Color Stabilizer', 'Colorama', 'Color Link', 'Equalize', 'Photo Filter', 'Shadow / Highlight',
    'Bezier Warp', 'Corner Pin', 'Displacement Map', 'Liquify', 'Magnify', 'Mesh Warp', 'Polar Coordinates',
    'Advanced Lightning', 'Beam', 'Cell Pattern', 'Circle / Ellipse', 'Eyedropper Fill', 'Fill', 'Paint Bucket', 'Radio Waves', 'Scribble', 'Stroke', 'Vegas / Write-on',
    '3D Glasses', 'Bevel Edges', 'CC Cylinder', 'CC Sphere', 'CC Spotlight', 'Radial Shadow',
    'CC Ball Action', 'CC Bubbles', 'CC Drizzle', 'CC Rainfall', 'CC Snow', 'CC Particle Systems II', 'CC Particle World',
    'CC Particle Spray', 'Card Dance', 'Foam', 'Particle Playground', 'Scatter', 'Shatter', 'Wave World',
    'Brush Strokes', 'Cartoon', 'Color Emboss', 'Motion Tile', 'Neon Glow', 'Oil Paint', 'Roughen Edges', 'Strobe Light', 'Texturize',
    'Color Key', 'Color Difference Key', 'Difference Matte', 'Extract', 'Inner / Outer Key', 'Keylight (1.2)', 'Luma Key',
    'Simple Choker', 'Refine Edge Matte', 'Refine Hard Matte', 'Refine Soft Matte',
    'Add Grain', 'Dust & Scratches', 'Fume Noise', 'Match Grain', 'Noise Alpha', 'Noise HLS',
    'Echo', 'Posterize Time', 'Time Difference', 'Timewarp', 'CC Wide Time',
    'Block Dissolve', 'Card Wipe', 'Center Wipe', 'Linear Wipe', 'Radial Wipe', 'Venetian Blinds',
  ];
  const available = new Set(EFFECT_LIBRARY.map((effect) => effect.name));
  for (const name of expected) assert.ok(available.has(name), name + ' should exist in the effect catalog');
  for (const name of expected) {
    const definition = EFFECT_LIBRARY.find((effect) => effect.name === name)!;
    const instance = createEffectInstance(definition.type);
    assert.equal(instance.enabled, true, name + ' should create an enabled effect instance');
    assert.ok(Object.values(instance.params).every(Number.isFinite), name + ' should have finite defaults');
  }
});

test('effect category dropdown follows the requested After Effects category sequence', () => {
  assert.deepEqual(
    EFFECT_CATEGORY_ORDER.slice(0, 14),
    ['3D Channel', 'Blur & Sharpen', 'Color Correction', 'Distort', 'Generate', 'Perspective', 'Simulation',
      'Stylize', 'Keying', 'Matte', 'Noise & Grain', 'Time', 'Transition', 'Audio']
  );
});

test('cloth simulation pins its top edge and deforms under gravity and wind', () => {
  const { root, rig } = createClothRig(2.4, 2.2, 12, 10);
  const mesh = root.children[0] as THREE.Mesh;
  const positions = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  const pinnedBefore = new THREE.Vector3().fromBufferAttribute(positions, 0);
  const freeIndex = 8 * 12 + 6;
  const freeBefore = new THREE.Vector3().fromBufferAttribute(positions, freeIndex);
  rig.step(1 / 30);
  rig.step(1 / 30);
  const pinnedAfter = new THREE.Vector3().fromBufferAttribute(positions, 0);
  const freeAfter = new THREE.Vector3().fromBufferAttribute(positions, freeIndex);
  assert.ok(pinnedBefore.distanceTo(pinnedAfter) < 1e-6, 'top cloth anchor stays pinned');
  assert.ok(freeBefore.distanceTo(freeAfter) > 1e-5, 'free fabric vertices respond to forces');
  assert.ok(Array.from(positions.array).every(Number.isFinite));
  rig.dispose();
});

test('Verlet physics is timestep-stable and supports moving pinned anchors', () => {
  const settings = { gravity: 9.81, wind: 0, stiffness: 0.9, damping: 0.988 };
  const makeSystem = () => new VerletSpringSystem(
    new Float32Array([0, 2, 0, 1, 2, 0]),
    new Float32Array([0, 1]),
    [],
  );
  const thirtyFps = makeSystem();
  const sixtyFps = makeSystem();
  const target = new THREE.Vector3(2.5, 1.4, -0.25);
  assert.equal(thirtyFps.setPinnedTarget(0, target), true);
  assert.equal(sixtyFps.setPinnedTarget(0, target), true);
  assert.equal(thirtyFps.setPinnedTarget(1, target), false, 'dynamic particles cannot be marked as fixed anchors');
  let collisionPasses = 0;
  thirtyFps.step(1 / 30, settings, 2, undefined, () => { collisionPasses += 1; });
  sixtyFps.step(1 / 60, settings);
  sixtyFps.step(1 / 60, settings);
  assert.equal(collisionPasses, 2, 'collision resolution must run after every 1/60 second solver tick');
  assert.deepEqual(Array.from(thirtyFps.positions), Array.from(sixtyFps.positions),
    'one 30 FPS update should match two 60 FPS fixed solver ticks');
  assert.ok(new THREE.Vector3().fromArray(Array.from(thirtyFps.positions.slice(0, 3))).distanceTo(target) < 1e-6,
    'pinned particle should follow its explicit anchor target');
});

test('SPH fluid advances the same amount of simulation time at 30 and 60 FPS', () => {
  const controls = { gravity: 9.81, wind: 0.35, stiffness: 0.82, damping: 0.995, foam: 0.5 };
  const thirtyFps = new SPHFluidSimulation(32, 711);
  const sixtyFps = new SPHFluidSimulation(32, 711);
  thirtyFps.step(1 / 30, controls);
  sixtyFps.step(1 / 60, controls);
  sixtyFps.step(1 / 60, controls);
  assert.deepEqual(Array.from(thirtyFps.positions), Array.from(sixtyFps.positions));
  assert.deepEqual(Array.from(thirtyFps.velocities), Array.from(sixtyFps.velocities));
  assert.deepEqual(Array.from(thirtyFps.densities), Array.from(sixtyFps.densities));
  assert.ok(thirtyFps.finite(), 'fixed-step SPH remains finite');
});

test('swept AABB collision prevents fast particles tunnelling through thin scene obstacles', () => {
  const obstacle = new THREE.Box3(
    new THREE.Vector3(-0.05, -0.5, -0.5),
    new THREE.Vector3(0.05, 0.5, 0.5),
  );
  const start = new THREE.Vector3(-1, 0, 0);
  const end = new THREE.Vector3(1, 0, 0);
  const resolved = new THREE.Vector3();
  assert.equal(sweepPointAgainstAabb(start, end, obstacle, resolved), true,
    'a segment crossing the complete obstacle must register contact');
  assert.ok(resolved.x < obstacle.min.x && resolved.x > obstacle.min.x - 0.01,
    'the particle should stop just before the first contacted face');
  assert.ok(Math.abs(resolved.y) < 1e-8 && Math.abs(resolved.z) < 1e-8,
    'the non-contact coordinates should remain on the swept segment');

  const penetrating = new THREE.Vector3(0, 0, 0);
  assert.equal(sweepPointAgainstAabb(penetrating, penetrating, obstacle, resolved), true,
    'a particle already inside an obstacle should be projected out');
  assert.ok(resolved.x < obstacle.min.x || resolved.x > obstacle.max.x ||
    resolved.y < obstacle.min.y || resolved.y > obstacle.max.y ||
    resolved.z < obstacle.min.z || resolved.z > obstacle.max.z,
  'the corrected endpoint must be outside the obstacle');

  const miss = new THREE.Vector3(1, 2, 0);
  assert.equal(sweepPointAgainstAabb(start, miss, obstacle, resolved), false,
    'a segment outside the obstacle bounds must not create a false contact');

  const radiusObstacle = new THREE.Box3(
    new THREE.Vector3(0.2, -0.5, -0.5),
    new THREE.Vector3(0.3, 0.5, 0.5),
  );
  assert.equal(sweepPointAgainstAabb(
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.15, 0, 0),
    radiusObstacle,
    resolved,
    0.001,
    0.1,
  ), true, 'particle radius must expand the collision bounds');
  assert.ok(resolved.x < 0.1, 'the radius-expanded contact should stop before the expanded face');
});

test('triangle BVH only visits mesh faces near the swept particle path', () => {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    0, -1, -1, 0, 1, -1, 0, 0, 1,
    5, -1, -1, 5, 1, -1, 5, 0, 1,
  ], 3));
  geometry.setIndex([0, 1, 2, 3, 4, 5]);
  const bvh = new TriangleSurfaceBvh(geometry);
  const hits: number[] = [];
  bvh.query(new THREE.Box3(new THREE.Vector3(-0.1, -0.2, -0.2), new THREE.Vector3(0.1, 0.2, 0.2)),
    (triangleId) => hits.push(triangleId));
  assert.deepEqual(hits, [0], 'BVH should filter triangles outside the query bounds');
  geometry.dispose();
});

test('triangle BVH refits changed vertex positions without rebuilding its topology', () => {
  const geometry = new THREE.BufferGeometry();
  const position = new THREE.Float32BufferAttribute([
    0, -1, -1, 0, 1, -1, 0, 0, 1,
    5, -1, -1, 5, 1, -1, 5, 0, 1,
  ], 3);
  geometry.setAttribute('position', position);
  geometry.setIndex([0, 1, 2, 3, 4, 5]);
  const bvh = new TriangleSurfaceBvh(geometry);
  const movedHits: number[] = [];
  for (let vertex = 0; vertex < 3; vertex++) position.setX(vertex, 4);
  position.needsUpdate = true;
  bvh.refit();
  bvh.query(new THREE.Box3(new THREE.Vector3(3.9, -0.2, -0.2), new THREE.Vector3(4.1, 0.2, 0.2)),
    (triangleId) => movedHits.push(triangleId));
  assert.deepEqual(movedHits, [0], 'refit bounds must follow deformed triangle vertices');
  geometry.dispose();
});

test('scene collider collection includes peer solid rigs and excludes helper and unsupported surfaces', () => {
  const scene = new THREE.Scene();
  const makeTriangleMesh = () => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([
      0, 0, 0, 1, 0, 0, 0, 1, 0,
    ], 3));
    geometry.setIndex([0, 1, 2]);
    return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
  };
  const staticMesh = makeTriangleMesh();
  scene.add(staticMesh);
  const clothRoot = new THREE.Group();
  clothRoot.userData.kinetixSimulation = { type: 'cloth' };
  const clothSurface = makeTriangleMesh();
  clothRoot.add(clothSurface);
  scene.add(clothRoot);
  const fluidRoot = new THREE.Group();
  fluidRoot.userData.kinetixSimulation = { type: 'fluid' };
  const fluidSurface = makeTriangleMesh();
  fluidRoot.add(fluidSurface);
  scene.add(fluidRoot);
  const hairRoot = new THREE.Group();
  hairRoot.userData.kinetixSimulation = { type: 'hair' };
  hairRoot.add(makeTriangleMesh());
  scene.add(hairRoot);
  const helper = makeTriangleMesh();
  helper.userData.kinetixStudioHelper = true;
  scene.add(helper);
  const hidden = makeTriangleMesh();
  hidden.visible = false;
  scene.add(hidden);

  const colliders = collectTriangleColliderMeshes(scene);
  assert.ok(colliders.includes(staticMesh), 'visible static triangle mesh should collide');
  assert.ok(colliders.includes(clothSurface), 'peer solid simulation surface should collide');
  assert.ok(!colliders.includes(fluidSurface), 'fluid surfaces should stay off this CPU triangle path');
  assert.ok(!colliders.includes(helper), 'editor helpers must not act as collision geometry');
  assert.ok(!colliders.includes(hidden), 'invisible surfaces must not collide');
  assert.equal(colliders.length, 2);
  scene.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.geometry.dispose();
      (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((material) => material.dispose());
    }
  });
});

test('triangle collision cache automatically refits a deforming collider mesh', () => {
  const geometry = new THREE.BufferGeometry();
  const position = new THREE.Float32BufferAttribute([
    0, -1, -1, 0, 1, -1, 0, 0, 1,
  ], 3);
  geometry.setAttribute('position', position);
  geometry.setIndex([0, 1, 2]);
  const wall = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const root = new THREE.Group();
  const inverseMass = new Float32Array([1]);

  const firstPosition = new Float32Array([1, 0, 0]);
  const firstPrevious = new Float32Array([-1, 0, 0]);
  assert.equal(resolveTriangleMeshCollisions(root, firstPosition, firstPrevious, inverseMass, [wall], 0.05), 1);
  assert.ok(Math.abs(firstPosition[0] + 0.05) < 0.002, 'initial collider surface should be detected');

  for (let vertex = 0; vertex < position.count; vertex++) position.setX(vertex, 2);
  position.needsUpdate = true;
  const movedPosition = new Float32Array([3, 0, 0]);
  const movedPrevious = new Float32Array([1, 0, 0]);
  assert.equal(resolveTriangleMeshCollisions(root, movedPosition, movedPrevious, inverseMass, [wall], 0.05), 1,
    'the cached BVH must refit when a collider position attribute version changes');
  assert.ok(Math.abs(movedPosition[0] - 1.95) < 0.002,
    'collision query must follow the deformed mesh rather than stale triangle bounds');
  geometry.dispose();
  (wall.material as THREE.Material).dispose();
});

test('PBD soft body remains finite and bounded over ten seconds of simulation', () => {
  const { root, rig } = createSoftBodyRig(0.38, 1);
  const mesh = root.children[0] as THREE.Mesh;
  const initial = Array.from(mesh.geometry.getAttribute('position').array);
  for (let frame = 0; frame < 600; frame++) rig.step(1 / 60);
  const values = Array.from(mesh.geometry.getAttribute('position').array);
  assert.ok(values.every(Number.isFinite), '10-second spring soft-body simulation must remain finite');
  assert.notDeepEqual(values, initial, 'soft body must have advanced rather than freezing');
  for (let axis = 0; axis < 3; axis++) {
    const extent = values.filter((_, index) => index % 3 === axis);
    assert.ok(Math.max(...extent.map(Math.abs)) < 3.5, 'soft body remains spatially bounded after prolonged simulation');
  }
  rig.dispose();
});

test('tetrahedral FEM remains finite and spatially bounded over ten seconds of simulation', () => {
  const { root, rig } = createFEMSoftBodyRig(0.4, 1);
  const mesh = root.children[0] as THREE.Mesh;
  const initial = Array.from(mesh.geometry.getAttribute('position').array);
  for (let frame = 0; frame < 600; frame++) rig.step(1 / 60);
  const values = Array.from(mesh.geometry.getAttribute('position').array);
  assert.ok(values.every(Number.isFinite), '10-second FEM simulation must remain finite');
  assert.notDeepEqual(values, initial, 'FEM must have advanced rather than freezing');
  for (let axis = 0; axis < 3; axis++) {
    const extent = values.filter((_, index) => index % 3 === axis);
    assert.ok(Math.max(...extent.map(Math.abs)) < 3.5, 'FEM remains spatially bounded after prolonged simulation');
  }
  rig.dispose();
});

test('triangle mesh collision stops a fast particle at a transformed scene surface', () => {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    0, -1, -1, 0, 1, -1, 0, 0, 1,
  ], 3));
  geometry.setIndex([0, 1, 2]);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
  mesh.position.x = 1;
  mesh.updateMatrixWorld(true);
  const root = new THREE.Group();
  root.updateMatrixWorld(true);
  const positions = new Float32Array([2, 0, 0]);
  const previous = new Float32Array([0, 0, 0]);
  const contacts = resolveTriangleMeshCollisions(
    root, positions, previous, new Float32Array([1]), [mesh], 0.05,
  );
  assert.equal(contacts, 1, 'the fast particle path should hit the triangle face');
  assert.ok(Math.abs(positions[0] - 0.95) < 0.002,
    'the particle centre should stop one collision radius before the transformed face');
  assert.ok(Math.abs(previous[0] - 0.95) < 0.002,
    'the inward normal velocity should be removed after impact');

  const selfRoot = new THREE.Group();
  selfRoot.add(mesh);
  selfRoot.updateMatrixWorld(true);
  const ownPositions = new Float32Array([2, 0, 0]);
  const ownPrevious = new Float32Array([0, 0, 0]);
  const selfContacts = resolveTriangleMeshCollisions(
    selfRoot, ownPositions, ownPrevious, new Float32Array([1]), [mesh], 0.05,
  );
  assert.equal(selfContacts, 0, 'a rig must not collide against its own descendant surface mesh');
  geometry.dispose();
  (mesh.material as THREE.Material).dispose();
});

test('triangle sweep prevents full face tunneling when a particle starts inside contact radius', () => {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    0, -1, -1, 0, 1, -1, 0, 0, 1,
  ], 3));
  geometry.setIndex([0, 1, 2]);
  const wall = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const root = new THREE.Group();
  const inverseMass = new Float32Array([1]);
  for (const startX of [0, 0.02]) {
    const positions = new Float32Array([startX - 1, 0, 0]);
    const previous = new Float32Array([startX, 0, 0]);
    const contacts = resolveTriangleMeshCollisions(
      root, positions, previous, inverseMass, [wall], 0.05,
    );
    assert.equal(contacts, 1, 'face crossing from an initially touching/overlapping point must be caught');
    assert.ok(Math.abs(positions[0] - 0.05) < 0.002,
      'the particle must be returned to the deterministic contact side of the triangle');
  }
  geometry.dispose();
  (wall.material as THREE.Material).dispose();
});

test('cloth rig consumes scene triangles during each fixed physics substep', () => {
  const { root, rig } = createClothRig(1.2, 1.2, 5, 4);
  const wallGeometry = new THREE.BufferGeometry();
  wallGeometry.setAttribute('position', new THREE.Float32BufferAttribute([
    0, -1, -1, 0, 4, -1, 0, 4, 1, 0, -1, 1,
  ], 3));
  wallGeometry.setIndex([0, 1, 2, 0, 2, 3]);
  const wall = new THREE.Mesh(wallGeometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const peerRigRoot = new THREE.Group();
  peerRigRoot.userData.kinetixSimulation = { type: 'fem-soft-body' };
  peerRigRoot.add(wall);
  peerRigRoot.updateMatrixWorld(true);
  const clothMesh = root.children[0] as THREE.Mesh;
  const vertices = clothMesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  const centreLowerRow = 7;
  const before = vertices.getX(centreLowerRow);
  for (let frame = 0; frame < 12; frame++) rig.step(1 / 60, undefined, [wall]);
  const after = vertices.getX(centreLowerRow);
  assert.ok(Math.abs(after) >= 0.017,
    'cloth vertex should be displaced from the real triangle wall by at least its collision radius');
  assert.ok(Math.abs(after - before) >= 0.017, 'triangle contact should change the cloth simulation state');
  rig.dispose();
  wallGeometry.dispose();
  (wall.material as THREE.Material).dispose();
});

test('cloth remains finite and bounded through ten seconds of fixed-step self-contact simulation', () => {
  const { root, rig } = createClothRig(1.2, 1.2, 8, 8);
  for (let frame = 0; frame < 600; frame++) rig.step(1 / 60);
  const positions = (root.children[0] as THREE.Mesh).geometry.getAttribute('position').array;
  assert.ok(Array.from(positions).every(Number.isFinite), 'long cloth simulation must remain finite');
  const xs = Array.from(positions).filter((_, index) => index % 3 === 0);
  const ys = Array.from(positions).filter((_, index) => index % 3 === 1);
  const zs = Array.from(positions).filter((_, index) => index % 3 === 2);
  assert.ok(Math.max(...xs.map(Math.abs)) < 2, 'cloth horizontal extent remains bounded');
  assert.ok(Math.min(...ys) > -1.2 && Math.max(...ys) < 3.2, 'cloth remains within a stable vertical range');
  assert.ok(Math.max(...zs.map(Math.abs)) < 2, 'cloth depth remains bounded');
  rig.dispose();
});

test('triangle self contact resolves crossing edges even when no triangle vertex is near the opposing face', () => {
  const positions = new Float32Array([
    -1, 0, 0, 1, 0, 0, 0, -1, 0,
    0, -0.5, -1, 0, 0.5, 1, 0, -0.5, 1,
  ]);
  const previous = positions.slice();
  const inverseMass = new Float32Array(6).fill(1);
  const solver = new TriangleSelfCollisionSolver([0, 1, 2, 3, 4, 5], 6, 0.08);
  const contacts = solver.solve(positions, inverseMass, previous);
  assert.ok(contacts > 0, 'crossing edge pair should create a triangle-triangle contact');
  assert.ok(Math.abs(positions[2]) > 1e-4 || Math.abs(positions[14]) > 1e-4,
    'edge-edge contact should distribute correction to both participating triangles');
  assert.ok(Array.from(positions).every(Number.isFinite), 'edge-edge correction must remain finite');
});

test('scene collider broad phase filters a large scene and refits moving world bounds', () => {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    -0.5, -0.5, 0, 0.5, -0.5, 0, 0, 0.5, 0,
  ], 3));
  geometry.setIndex([0, 1, 2]);
  const material = new THREE.MeshBasicMaterial();
  const makeMesh = (x: number) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.x = x;
    return mesh;
  };
  const scene = new THREE.Scene();
  const nearby = makeMesh(0);
  const distant = makeMesh(100);
  const remote = Array.from({ length: 256 }, (_, index) => makeMesh(200 + index * 5));
  const colliders = [nearby, distant, ...remote];
  scene.add(...colliders);
  scene.updateMatrixWorld(true);
  const broadPhase = new TriangleColliderBroadPhase(0);
  broadPhase.update(colliders);
  const output: THREE.Mesh[] = [];
  broadPhase.query(new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1)), output);
  assert.equal(output.length, 1, 'large scene query should prune all 257 distant collider meshes');
  assert.ok(output.includes(nearby), 'nearest collision surface should remain in the candidate set');

  distant.position.x = 0.25;
  scene.updateMatrixWorld(true);
  broadPhase.update(colliders);
  broadPhase.query(new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1)), output);
  assert.equal(output.length, 2, 'hierarchical bounds should refit after mesh transforms change');
  assert.ok(output.includes(nearby) && output.includes(distant));
  geometry.dispose();
  material.dispose();
});

test('hierarchical broad phase is consumed by deformable triangle collision queries', () => {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    0, -1, -1, 0, 1, -1, 0, 0, 1,
  ], 3));
  geometry.setIndex([0, 1, 2]);
  const wall = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  wall.position.x = 1;
  const scene = new THREE.Scene();
  scene.add(wall);
  scene.updateMatrixWorld(true);
  const broadPhase = new TriangleColliderBroadPhase(0);
  broadPhase.update([wall]);
  const root = new THREE.Group();
  const positions = new Float32Array([2, 0, 0]);
  const previous = new Float32Array([0, 0, 0]);
  const contacts = resolveTriangleMeshCollisions(root, positions, previous, new Float32Array([1]), broadPhase, 0.05);
  assert.equal(contacts, 1, 'particle collision should resolve through the scene broad phase and per-mesh BVH');
  assert.ok(Math.abs(positions[0] - 0.95) < 0.002);
  geometry.dispose();
  (wall.material as THREE.Material).dispose();
});

test('peer deformable meshes resolve triangle-triangle edge contact bilaterally', () => {
  const positionsA = new Float32Array([
    -1, 0, 0, 1, 0, 0, 0, -1, 0,
  ]);
  const positionsB = new Float32Array([
    0, -0.5, -1, 0, 0.5, 1, 0, -0.5, 1,
  ]);
  const previousA = positionsA.slice();
  const previousB = positionsB.slice();
  const initialB = positionsB.slice();
  const inverseMassA = new Float32Array([1, 1, 1]);
  const inverseMassB = new Float32Array([1, 1, 1]);
  const makeSurface = (positions: Float32Array) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setIndex([0, 1, 2]);
    return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  };
  const rootA = new THREE.Group();
  const rootB = new THREE.Group();
  const meshA = makeSurface(positionsA);
  const meshB = makeSurface(positionsB);
  rootA.add(meshA);
  rootB.add(meshB);
  meshA.userData.kinetixDeformableSurface = {
    positions: positionsA, previous: previousA, inverseMass: inverseMassA, root: rootA,
  };
  meshB.userData.kinetixDeformableSurface = {
    positions: positionsB, previous: previousB, inverseMass: inverseMassB, root: rootB,
  };
  rootA.updateMatrixWorld(true);
  rootB.updateMatrixWorld(true);
  const broadPhase = new TriangleColliderBroadPhase(0);
  broadPhase.update([meshB]);
  const solver = new TriangleSelfCollisionSolver([0, 1, 2], 3, 0.08);
  const contacts = solver.solveAgainstMeshes(rootA, positionsA, inverseMassA, previousA, broadPhase);
  assert.ok(contacts > 0, 'intersecting edge features between separate deformables should register contact');
  const firstPassA = positionsA.slice();
  const firstPassB = positionsB.slice();
  const reverseBroadPhase = new TriangleColliderBroadPhase(0);
  reverseBroadPhase.update([meshA]);
  const reverseSolver = new TriangleSelfCollisionSolver([0, 1, 2], 3, 0.08);
  const reverseContacts = reverseSolver.solveAgainstMeshes(
    rootB, positionsB, inverseMassB, previousB, reverseBroadPhase,
  );
  assert.ok(reverseContacts > 0, 'the peer rig must also observe the same contact');
  assert.notDeepEqual(Array.from(positionsA), Array.from(firstPassA),
    'reverse-order solve should continue separating the first surface, not pull it back');
  assert.notDeepEqual(Array.from(positionsB), Array.from(firstPassB),
    'reverse-order solve should continue separating the second surface, not pull it back');
  assert.ok(positionsA.some((value, index) => index % 3 === 2 && Math.abs(value) > 1e-4),
    'the source deformable should receive a position correction');
  assert.notDeepEqual(Array.from(positionsB), Array.from(initialB),
    'the peer deformable surface should participate in the bilateral correction');
  assert.deepEqual(Array.from(previousA), Array.from(positionsA),
    'source contact correction should not introduce artificial Verlet velocity');
  assert.deepEqual(Array.from(previousB), Array.from(positionsB),
    'peer contact correction should not introduce artificial Verlet velocity');
  assert.ok(Array.from(positionsA).every(Number.isFinite) && Array.from(positionsB).every(Number.isFinite));
  assert.equal((meshB.geometry.getAttribute('position') as THREE.BufferAttribute).version > 0, true,
    'peer geometry must be marked dirty after contact corrections');
  meshA.geometry.dispose();
  meshB.geometry.dispose();
  (meshA.material as THREE.Material).dispose();
  (meshB.material as THREE.Material).dispose();
});

test('triangle self collision separates non-neighbour folded surface layers without moving pinned vertices', () => {
  const positions = new Float32Array([
    0, 0, 0, 1, 0, 0, 0, 1, 0,
    0, 0, 0.01, 1, 0, 0.01, 0, 1, 0.01,
  ]);
  const previous = positions.slice();
  const inverseMass = new Float32Array([0, 0, 0, 1, 0, 0]);
  const solver = new TriangleSelfCollisionSolver([0, 1, 2, 3, 4, 5], 6, 0.05);
  for (let frame = 0; frame < 120; frame++) solver.solve(positions, inverseMass, previous);
  assert.ok(positions[11] >= 0.049, 'the movable folded layer should be separated from the opposing triangle');
  assert.equal(positions[2], 0, 'pinned source vertices must remain unchanged');
  assert.equal(previous[11], positions[11], 'self-contact correction should not inject extra Verlet velocity');
  assert.ok(Array.from(positions).every(Number.isFinite), 'repeated triangle self-contact must remain finite');
});

test('FEM triangle collision keeps vertices out of a thin static scene mesh', () => {
  const { root, rig } = createFEMSoftBodyRig(0.55, 1);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    0, -2, -2, 0, 2, -2, 0, 0, 2,
  ], 3));
  geometry.setIndex([0, 1, 2]);
  const wall = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  wall.position.x = -0.25;
  wall.updateMatrixWorld(true);
  for (let frame = 0; frame < 120; frame++) rig.step(1 / 60, undefined, [wall]);
  const positions = (root.children[0] as THREE.Mesh).geometry.getAttribute('position').array;
  assert.ok(Array.from(positions).every(Number.isFinite), 'FEM remains finite under triangle contact');
  const localMinX = Math.min(...Array.from(positions).filter((_, index) => index % 3 === 0));
  assert.ok(localMinX > -2, 'the FEM surface should remain bounded after repeated wall contacts');
  rig.dispose();
  geometry.dispose();
  (wall.material as THREE.Material).dispose();
});

test('FEM soft body preserves simulation time across 30 and 60 FPS updates', () => {
  const thirtyFps = createFEMSoftBodyRig(0.65, 1);
  const sixtyFps = createFEMSoftBodyRig(0.65, 1);
  for (let frame = 0; frame < 30; frame++) thirtyFps.rig.step(1 / 30);
  for (let frame = 0; frame < 60; frame++) sixtyFps.rig.step(1 / 60);
  const a = (thirtyFps.root.children[0] as THREE.Mesh).geometry.getAttribute('position').array;
  const b = (sixtyFps.root.children[0] as THREE.Mesh).geometry.getAttribute('position').array;
  assert.equal(a.length, b.length);
  let maxDifference = 0;
  for (let index = 0; index < a.length; index++) {
    assert.ok(Number.isFinite(a[index]) && Number.isFinite(b[index]), 'FEM vertices must remain finite');
    maxDifference = Math.max(maxDifference, Math.abs(a[index] - b[index]));
  }
  assert.ok(maxDifference < 1e-5,
    'equal elapsed simulation time should produce the same FEM state at 30 and 60 FPS');
  thirtyFps.rig.dispose();
  sixtyFps.rig.dispose();
});

test('soft-body spring mesh stays finite, deforms and preserves its enclosed volume', () => {
  const { root, rig } = createSoftBodyRig(0.7, 1);
  const mesh = root.children[0] as THREE.Mesh;
  const positions = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  const index = mesh.geometry.index!.array;
  const volume = () => {
    let signed = 0;
    for (let i = 0; i < index.length; i += 3) {
      const a = index[i], b = index[i + 1], c = index[i + 2];
      const ax = positions.getX(a), ay = positions.getY(a), az = positions.getZ(a);
      const bx = positions.getX(b), by = positions.getY(b), bz = positions.getZ(b);
      const cx = positions.getX(c), cy = positions.getY(c), cz = positions.getZ(c);
      signed += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
    }
    return signed / 6;
  };
  const before = Array.from(positions.array);
  const restVolume = volume();
  for (let i = 0; i < 45; i++) rig.step(1 / 60);
  const afterVolume = volume();
  assert.ok(Array.from(positions.array).every(Number.isFinite));
  assert.notDeepEqual(Array.from(positions.array), before, 'soft body should deform under gravity');
  assert.ok(Math.abs(afterVolume - restVolume) < Math.abs(restVolume) * 0.18, 'volume projection should prevent collapse');
  rig.dispose();
});

test('SPH fluid computes finite density and pressure while particles move and reconstructs a liquid surface', () => {
  const { root, solver, rig } = createFluidRig(64);
  const before = solver.positions.slice();
  for (let i = 0; i < 90; i++) rig.step(1 / 60);
  assert.ok(solver.finite(), 'SPH fluid state remains finite');
  assert.ok(Array.from(solver.densities).every((value) => Number.isFinite(value) && value >= 0));
  assert.ok(Array.from(solver.pressures).every(Number.isFinite));
  assert.notDeepEqual(Array.from(solver.positions), Array.from(before), 'fluid particles should move');
  const surface = root.children[0] as THREE.Mesh;
  assert.ok(surface.geometry.drawRange.count > 0, 'Marching Cubes should emit liquid surface triangles');
  assert.ok(Array.from(surface.geometry.getAttribute('position').array).slice(0, surface.geometry.drawRange.count).every(Number.isFinite));
  rig.dispose();
});


test('cloth resolves spatial self-collision and visible scene-mesh bounds', () => {
  const { root, rig } = createClothRig(2.4, 2.2, 12, 10);
  const mesh = root.children[0] as THREE.Mesh;
  const box = new THREE.Box3(new THREE.Vector3(-0.42, 0.95, -0.2), new THREE.Vector3(0.42, 1.8, 0.2));
  const expanded = box.clone().expandByScalar(0.018);
  for (let frame = 0; frame < 12; frame++) rig.step(1 / 30, [box]);
  const positions = mesh.geometry.getAttribute('position');
  for (let i = 0; i < positions.count; i++) {
    const point = new THREE.Vector3().fromBufferAttribute(positions, i);
    assert.equal(expanded.containsPoint(point), false, 'cloth vertices should be projected outside obstacle bounds');
  }
  assert.ok(Array.from(positions.array).every(Number.isFinite));
  rig.dispose();
});

test('SPH fluid emits live secondary foam particles after a high-energy boundary impact', () => {
  const solver = new SPHFluidSimulation(12, 42);
  solver.positions[1] = -0.92;
  solver.velocities[1] = -18;
  solver.step(1 / 60, { gravity: 9.81, wind: 0, stiffness: 1, damping: 0.99, foam: 1 });
  assert.ok(solver.foamLifetimes.some((life) => life > 0), 'impact should emit secondary foam');
  assert.ok(Array.from(solver.foamPositions).every(Number.isFinite));
  assert.ok(Array.from(solver.foamVelocities).every(Number.isFinite));
});


test('corotational tetrahedral FEM deforms a volumetric mesh and stays finite', () => {
  const { root, rig } = createFEMSoftBody();
  const mesh = root.children[0] as THREE.Mesh;
  const positions = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  const before = Array.from(positions.array);
  for (let frame = 0; frame < 90; frame++) rig.step(1 / 60);
  assert.ok(Array.from(positions.array).every(Number.isFinite), 'FEM surface vertices remain finite');
  assert.notDeepEqual(Array.from(positions.array), before, 'FEM applies elastic and gravity forces to the solid');
  assert.ok(mesh.geometry.index && mesh.geometry.index.count > 0, 'FEM renders the closed triangulated exterior');
  rig.dispose();
});

test('hair groom brushes comb, curl and trim real physical guides', () => {
  const { root, rig } = createHairRig(48, 5);
  const groom = root.userData.kinetixHairGroom as HairGroomController;
  assert.equal(groom.guideCount, 48);
  const centre = new THREE.Vector3(0.75, 0, 0);
  const combed = groom.applyBrush(centre, new THREE.Vector3(0, 0, 1), 1.25, 0.9, 'comb');
  const curled = groom.applyBrush(centre, new THREE.Vector3(1, 0, 0), 1.25, 0.8, 'curl');
  const trimmed = groom.applyBrush(centre, new THREE.Vector3(1, 0, 0), 1.25, 1, 'cut');
  assert.ok(combed > 0 && curled > 0 && trimmed > 0, 'each groom brush modifies nearby guide points');
  assert.ok(Array.from(groom.strandLengths).some((length) => length < groom.segmentsPerGuide), 'cut brush shortens strands');
  for (let frame = 0; frame < 12; frame++) rig.step(1 / 60);
  const cards = root.children.find((child) => child.name === 'Groom Strand Cards') as THREE.Mesh;
  assert.ok(Array.from(cards.geometry.getAttribute('position').array).every(Number.isFinite));
  rig.dispose();
});

test('hair groom builds tapered ribbon cards and responds to grooming controls', () => {
  const { root, rig } = createHairRig(48, 5);
  const cards = root.children.find((child) => child.name === 'Groom Strand Cards') as THREE.Mesh;
  assert.ok(cards?.isMesh, 'groom strands render as shaded ribbon cards');
  const positions = cards.geometry.getAttribute('position') as THREE.BufferAttribute;
  assert.ok(positions.count >= 48 * 5 * 4, 'each strand segment has a tapered quad');
  const before = Array.from(positions.array);
  rig.settings.comb = 0.8;
  rig.settings.curl = 0.9;
  rig.settings.clump = 0.75;
  for (let i = 0; i < 24; i++) rig.step(1 / 60);
  assert.ok(Array.from(positions.array).every(Number.isFinite));
  assert.notDeepEqual(Array.from(positions.array), before, 'groom controls should alter strand geometry');
  rig.dispose();
});


test('3D fire volume runs an advected temperature and fuel field with projected velocity', () => {
  const solver = new StableFluidVolumeSimulation(14, 20, 14);
  const settings: VolumeEmitterSettings = {
    mode: 'fire', rise: 2.1, spread: 0.9, turbulence: 0.48,
    size: 1.25, density: 0.9, buoyancy: 3.4, dissipation: 1.15, vorticity: 0.85, particleCount: 520, gravity: 9.81, drag: 0.34, restitution: 0.32,
  };
  for (let frame = 0; frame < 72; frame++) solver.step(1 / 60, settings);
  assert.ok(solver.isFinite(), '3D fire state remains finite');
  assert.ok(solver.getTotalDensity() > 0.1, 'combustion creates a visible smoke/density field');
  assert.ok(solver.getMaxTemperature() > 0.05, 'fire emission adds heat to the volume');
  assert.ok(solver.soot.some((value) => value > 0.001), 'fuel oxidation produces soot');
  assert.ok(solver.oxygen.some((value) => value < 0.999), 'combustion consumes oxygen');
  assert.ok(solver.v.some((value) => value > 0), 'thermal buoyancy accelerates the plume upward');
  const texture = new Uint8Array(solver.density.length * 4);
  solver.writeTextureData(texture);
  assert.ok(Array.from(texture).every(Number.isFinite), 'RGBA 3D texture payload stays finite');
});

test('3D smoke volume advects density and remains bounded over time', () => {
  const solver = new StableFluidVolumeSimulation(14, 20, 14);
  const settings: VolumeEmitterSettings = {
    mode: 'smoke', rise: 2.9, spread: 1.25, turbulence: 0.72,
    size: 2, density: 0.78, buoyancy: 1.45, dissipation: 0.82, vorticity: 1.25, particleCount: 120, gravity: 9.81, drag: 0.72, restitution: 0.32,
  };
  for (let frame = 0; frame < 90; frame++) solver.step(1 / 60, settings);
  assert.ok(solver.isFinite(), 'smoke solver has no NaN or infinite state');
  assert.ok(solver.getTotalDensity() > 0.1, 'smoke source maintains a non-empty volume');
  assert.ok(solver.soot.some((value) => value > 0.01), 'smoke source transports soot through the grid');
  assert.ok(Math.max(...solver.density) <= 1.8, 'density clamp prevents numerical blow-up');
  assert.ok(solver.v.some((value) => value > 0), 'buoyancy moves smoke upward');
});


test('3D ember and explosion particles integrate gravity, buoyancy and ballistic motion', () => {
  const settings: VolumeEmitterSettings = {
    mode: 'explosion', rise: 2.1, spread: 1.4, turbulence: 0.48,
    size: 1.25, density: 0.9, buoyancy: 3.4, dissipation: 1.8, vorticity: 0.85, particleCount: 520, gravity: 9.81, drag: 0.34, restitution: 0.32,
  };
  const debris = new PhysicsParticleEmitter('explosion');
  const start = debris.positions.slice(0, 24);
  for (let frame = 0; frame < 24; frame++) debris.step(1 / 60, settings);
  assert.ok(debris.isFinite(), 'ballistic particle state remains finite');
  assert.ok(debris.particleCount > 0, 'explosion emits a burst of debris');
  assert.notDeepEqual(Array.from(debris.positions.slice(0, 24)), Array.from(start), 'particles move under velocity and gravity');

  const embers = new PhysicsParticleEmitter('fire');
  const fireSettings = { ...settings, mode: 'fire' as const };
  for (let frame = 0; frame < 45; frame++) embers.step(1 / 60, fireSettings);
  assert.ok(embers.isFinite(), 'fire ember state remains finite');
  assert.ok(embers.particleCount > 0, 'fire continuously emits embers');
  assert.ok(embers.positions.some((value) => value > 0.12), 'rising embers travel away from the emitter');

  const thirtyFps = new PhysicsParticleEmitter('fire');
  const sixtyFps = new PhysicsParticleEmitter('fire');
  thirtyFps.step(1 / 30, fireSettings);
  sixtyFps.step(1 / 60, fireSettings);
  sixtyFps.step(1 / 60, fireSettings);
  assert.deepEqual(Array.from(thirtyFps.positions), Array.from(sixtyFps.positions),
    'particle paths should match at 30 and 60 FPS');
  assert.deepEqual(Array.from(thirtyFps.velocityY), Array.from(sixtyFps.velocityY));
  assert.deepEqual(Array.from(thirtyFps.age), Array.from(sixtyFps.age));
});


test('text fire and smoke presets seed and project a real 3D fluid field', () => {
  const width = 40;
  const height = 20;
  const alpha = new Uint8Array(width * height);
  for (let y = 4; y < 16; y++) {
    for (let x = 7; x < 33; x++) alpha[y * width + x] = 255;
  }
  const settings: VolumeEmitterSettings = {
    mode: 'fire', rise: 2.8, spread: 1, turbulence: 0.72,
    size: 1, density: 1, buoyancy: 3.4, dissipation: 1.12,
    vorticity: 0.8, particleCount: 0, gravity: 9.81, drag: 0.5, restitution: 0.2,
  };
  const fire = new StableFluidVolumeSimulation(14, 20, 10);
  fire.seedFromTextMask(alpha, width, height, 'fire');
  assert.ok(fire.getMaxTemperature() > 0, 'text glyph mask seeds combustion heat');
  for (let frame = 0; frame < 48; frame++) fire.step(1 / 60, settings);
  assert.ok(fire.isFinite(), 'text fire remains numerically stable');
  const firePixels = new Uint8ClampedArray(width * height * 4);
  fire.writeTextProjection(firePixels, width, height, 'fire');
  assert.ok(firePixels.some((value, index) => index % 4 === 3 && value > 0), 'fire field projects visible alpha');

  const smoke = new StableFluidVolumeSimulation(14, 20, 10);
  smoke.seedFromTextMask(alpha, width, height, 'smoke');
  const smokeSettings = { ...settings, mode: 'smoke' as const, buoyancy: 1.35, dissipation: 0.72 };
  for (let frame = 0; frame < 48; frame++) smoke.step(1 / 60, smokeSettings);
  assert.ok(smoke.isFinite(), 'text smoke remains numerically stable');
  const smokePixels = new Uint8ClampedArray(width * height * 4);
  smoke.writeTextProjection(smokePixels, width, height, 'smoke');
  assert.ok(smokePixels.some((value, index) => index % 4 === 3 && value > 0), 'smoke field projects visible alpha');
});


test('ready-made text design shelf contains one editable preset per layout', () => {
  assert.equal(TEXT_DESIGNS.length, 25);
  assert.equal(new Set(TEXT_DESIGNS.map((item) => item.id)).size, 25);
  assert.equal(new Set(TEXT_DESIGNS.map((item) => item.name)).size, TEXT_DESIGNS.length);
  assert.ok(TEXT_DESIGNS.some((item) => item.category === 'Carousel & Slides'));
  assert.ok(TEXT_DESIGNS.some((item) => item.category === 'Chat & Messages'));
  assert.ok(TEXT_DESIGNS.some((item) => item.enable3D));
  assert.ok(TEXT_DESIGNS.every((item) => typeof item.props.fontSize === 'number'));
});

test('dimensional text presets resolve to real 3D mesh and camera animation modes', () => {
  assert.equal(resolveText3DMode(3), 'cube');
  assert.equal(resolveText3DMode(4), 'cylinder');
  assert.equal(resolveText3DMode(5), 'sphere-orbit');
  assert.equal(resolveText3DMode(7), 'camera-flythrough');
  assert.equal(resolveText3DMode(10), 'isometric');
  assert.equal(resolveText3DMode(15), 'shatter');
  assert.equal(resolveText3DMode(16), 'fold');
  assert.equal(resolveText3DMode(17), 'helix');
  assert.equal(resolveText3DMode(20), 'parallax');
  assert.equal(resolveText3DMode(21), 'orbit');
  assert.equal(resolveText3DMode(22), 'ribbon');
  assert.equal(resolveText3DMode(1), 'extruded');
  assert.equal(getText3DPreviewAspect(3, 600, 80), 1.55, 'cube stays visually cubic in a wide text layer');
  assert.equal(getText3DPreviewAspect(7, 600, 80), 6.2, 'camera title fits the text layer aspect without clipping');
});


test('WebGPU fluid backend can fall back cleanly when the runtime has no GPU adapter', async () => {
  const solver = new StableFluidVolumeSimulation(10, 12, 10);
  const backend = await WebGpuFluidComputeBackend.create(solver);
  if (!backend) {
    assert.ok(solver.isFinite(), 'CPU fallback solver remains valid when WebGPU is unavailable');
    return;
  }
  assert.equal(backend.isReady, true, 'WebGPU backend reports ready after successful adapter and pipeline setup');
  backend.dispose();
});


test('3D viewport mesh effects apply and restore safely', () => {
  const group = new THREE.Group();
  const originalMaterial = new THREE.MeshStandardMaterial({ color: '#9abbdc', roughness: 0.45 });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), originalMaterial);
  group.add(mesh);

  assert.equal(applyCelShading(mesh, true), 1);
  assert.ok(mesh.material instanceof THREE.MeshToonMaterial);
  assert.equal(applyCelShading(mesh, false), 1);
  assert.equal(mesh.material, originalMaterial);

  assert.equal(applyLowPolyShading(mesh, true), 1);
  assert.equal((mesh.material as THREE.MeshStandardMaterial).flatShading, true);
  assert.equal(applyLowPolyShading(mesh, false), 1);
  assert.equal((mesh.material as THREE.MeshStandardMaterial).flatShading, false);

  assert.equal(applyProceduralSurfaceRelief(mesh, 1), 1);
  const reliefMaterial = mesh.material as THREE.MeshStandardMaterial;
  assert.ok(reliefMaterial.bumpMap);
  assert.ok(reliefMaterial.displacementMap);
  assert.equal(applyProceduralSurfaceRelief(mesh, 0), 1);
  assert.equal((mesh.material as THREE.MeshStandardMaterial).bumpMap, null);
  assert.equal((mesh.material as THREE.MeshStandardMaterial).displacementMap, null);

  assert.equal(applyMorphShape(mesh, 'cube', 0.7), 1);
  assert.equal(mesh.morphTargetInfluences?.[0], 0.7);
  assert.ok(mesh.geometry.morphAttributes.position?.length === 1);
  assert.equal(applyMorphShape(mesh, 'sphere', 0), 1);
  assert.equal(mesh.morphTargetInfluences?.[0], 0);

  assert.equal(group.children.length, 1);
  assert.equal(voxelizeMesh(mesh, true, 10), true);
  assert.equal(mesh.visible, false);
  assert.equal(group.children.length, 2);
  const voxel = group.children.find((child) => child !== mesh);
  assert.ok(voxel instanceof THREE.InstancedMesh);
  assert.equal((voxel as THREE.InstancedMesh).count > 0, true);
  assert.equal(voxelizeMesh(mesh, false, 10), true);
  assert.equal(mesh.visible, true);
  assert.equal(group.children.length, 1);
});


test('effect In/Out ranges activate only inside clip-local time', () => {
  const effect = {
    id: 'timed-effect',
    type: 'blur' as const,
    name: 'Timed Blur',
    enabled: true,
    params: { radius: 12 },
    startTime: 0.75,
    endTime: 1.5,
  };
  assert.equal(isEffectActiveAtTime(effect, 0.74, 4), false);
  assert.equal(isEffectActiveAtTime(effect, 0.75, 4), true);
  assert.equal(isEffectActiveAtTime(effect, 1.1, 4), true);
  assert.equal(isEffectActiveAtTime(effect, 1.51, 4), false);
  assert.equal(isEffectActiveAtTime({ ...effect, startTime: 3, endTime: 2 }, 2.5, 4), false);
  assert.equal(isEffectActiveAtTime({ ...effect, startTime: undefined, endTime: undefined }, 3.9, 4), true);
  assert.equal(isEffectActiveAtTime(effect, 0.8, 1), true);
  assert.equal(isEffectActiveAtTime(effect, 1.1, 1), false);
});


test('splitting a clip slices timed effects and rebases effect parameter keyframes', () => {
  const clip = makeClip({
    start: 0,
    duration: 4,
    effects: [{
      id: 'timed-glow',
      type: 'glow',
      name: 'Timed Glow',
      enabled: true,
      params: { intensity: 40 },
      startTime: 1,
      endTime: 3,
      keyframes: {
        intensity: [
          { id: 'fx-kf-0', time: 0, value: 0, easing: 'linear' },
          { id: 'fx-kf-1', time: 1, value: 10, easing: 'linear' },
          { id: 'fx-kf-3', time: 3, value: 30, easing: 'linear' },
          { id: 'fx-kf-4', time: 4, value: 40, easing: 'linear' },
        ],
      },
    }],
  });
  const split = splitClipAtTime(clip, 2);
  assert.ok(split);
  const [left, right] = split!;
  assert.equal(left.effects[0].startTime, 1);
  assert.equal(left.effects[0].endTime, 2);
  assert.equal(right.effects[0].startTime, 0);
  assert.equal(right.effects[0].endTime, 1);
  assert.equal(right.effects[0].id, 'timed-glow_r');
  assert.deepEqual(left.effects[0].keyframes?.intensity?.map((frame) => frame.time), [0, 1, 2]);
  assert.deepEqual(right.effects[0].keyframes?.intensity?.map((frame) => frame.time), [0, 1, 2]);
  assert.ok(Math.abs((right.effects[0].keyframes?.intensity?.[0].value ?? 0) - 20) < 0.001);
  assert.ok(Math.abs((right.effects[0].keyframes?.intensity?.[1].value ?? 0) - 30) < 0.001);
});


test('advanced Keylight keys green screen, retains foreground and shapes a clean alpha matte', () => {
  const pixels = new Uint8ClampedArray([
    0, 255, 0, 255,
    190, 92, 58, 255,
  ]);
  applyKeyingToPixels(pixels, 2, 1, {
    hueTarget: 120, tolerance: 42, softness: 16, matteChoke: 0,
    edgeFeather: 0, blackClip: 0, whiteClip: 100, alphaContrast: 100, alphaGamma: 1,
  }, 'chroma');
  assert.ok(pixels[3] <= 8, 'pure green screen should become transparent');
  assert.ok(pixels[7] >= 245, 'foreground subject should remain opaque');
});

test('Keylight supports custom RGB color and RGB-distance matching', () => {
  const pixels = new Uint8ClampedArray([
    0, 0, 255, 255,
    210, 130, 75, 255,
  ]);
  applyKeyingToPixels(pixels, 2, 1, {
    customColor: 1, keyRed: 0, keyGreen: 0, keyBlue: 255,
    mode: 1, tolerance: 30, softness: 18, edgeFeather: 0,
  }, 'chroma');
  assert.ok(pixels[3] <= 8, 'sampled blue screen should become transparent');
  assert.ok(pixels[7] >= 245, 'non-key foreground should remain opaque');
});

test('Luma Key removes selected dark regions and keeps bright foreground', () => {
  const pixels = new Uint8ClampedArray([
    12, 12, 12, 255,
    220, 220, 220, 255,
  ]);
  applyKeyingToPixels(pixels, 2, 1, {
    threshold: 35, keySide: 0, softness: 18, edgeFeather: 0,
    blackClip: 0, whiteClip: 100, alphaContrast: 100, alphaGamma: 1,
  }, 'luma');
  assert.ok(pixels[3] <= 8, 'dark pixels should be removed');
  assert.ok(pixels[7] >= 245, 'bright pixels should remain');
});

test('spill suppression reduces green contamination without changing alpha', () => {
  const source = new Uint8ClampedArray([80, 190, 82, 177]);
  const output = new Uint8ClampedArray(source);
  applySpillSuppressToPixels(output, source, { hueTarget: 120, amount: 100, threshold: 10, edgeProtect: 0 });
  assert.ok(output[1] < source[1], 'green spill should be reduced');
  assert.equal(output[3], source[3], 'source alpha must be preserved');
});

test('Keying effects are exposed in the native Keying category', () => {
  assert.ok(EFFECT_LIBRARY.some((effect) => effect.type === 'chromakey' && effect.category === 'Keying'));
  assert.ok(EFFECT_LIBRARY.some((effect) => effect.type === 'lumakey' && effect.category === 'Keying'));
  assert.ok(EFFECT_LIBRARY.some((effect) => effect.type === 'spill_suppress' && effect.category === 'Keying'));
});


test('Keylight spill balance scales decontamination without changing matte alpha', () => {
  const source = new Uint8ClampedArray([70, 190, 72, 255]);
  const noSpill = new Uint8ClampedArray(source);
  const fullSpill = new Uint8ClampedArray(source);
  const params = {
    hueTarget: 120, tolerance: 42, softness: 16, edgeFeather: 0,
    spillSuppression: 100, edgeDecontaminate: 100, alphaContrast: 100, alphaGamma: 1,
  };
  applyKeyingToPixels(noSpill, 1, 1, { ...params, spillBalance: 0 }, 'chroma');
  applyKeyingToPixels(fullSpill, 1, 1, { ...params, spillBalance: 100 }, 'chroma');
  assert.equal(noSpill[1], source[1], 'zero spill balance should leave green unchanged');
  assert.ok(fullSpill[1] < source[1], 'full spill balance should decontaminate green');
  assert.equal(fullSpill[3], noSpill[3], 'spill balance must not change the alpha result of the keyer');
});


test('Keylight matte choke performs spatial erosion and expansion', () => {
  const makeMask = () => {
    const pixels = new Uint8ClampedArray(5 * 5 * 4);
    const center = (2 * 5 + 2) * 4;
    pixels[center] = 255; pixels[center + 1] = 255; pixels[center + 2] = 255; pixels[center + 3] = 255;
    return pixels;
  };
  const positive = makeMask();
  const negative = makeMask();
  const base = {
    hueTarget: 240, tolerance: 0, softness: 1, alphaContrast: 100, alphaGamma: 1,
    blackClip: 0, whiteClip: 100, edgeFeather: 0,
  };
  // A green-free subject remains opaque, so use the full matte array through a white hue key
  // with a key tolerance that leaves achromatic pixels in the foreground.
  applyKeyingToPixels(positive, 5, 5, { ...base, matteChoke: 40 }, 'chroma');
  applyKeyingToPixels(negative, 5, 5, { ...base, matteChoke: -10 }, 'chroma');
  const centerIndex = (2 * 5 + 2) * 4 + 3;
  const neighbourIndex = (2 * 5 + 1) * 4 + 3;
  assert.ok(positive[centerIndex] < 255, 'positive choke should erode an isolated matte feature');
  assert.ok(negative[neighbourIndex] > 0, 'negative choke should expand matte coverage to nearby pixels');
});


test('Roto Brush isolates a clicked subject from a contrastive background', () => {
  const width = 80, height = 60;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    const inside = x >= 22 && x <= 58 && y >= 11 && y <= 49;
    const innerPatch = inside && x >= 35 && x <= 45 && y >= 20 && y <= 40;
    const color = innerPatch ? [28, 78, 188] : inside ? [190, 58, 38] : [35, 205, 52];
    rgba[i] = color[0]; rgba[i + 1] = color[1]; rgba[i + 2] = color[2]; rgba[i + 3] = 255;
  }
  const matte = segmentRotoSubject(rgba, width, height, {
    foregroundSeeds: [{ x: 0.5, y: 0.5 }],
    maxDimension: 128,
    iterations: 2,
  });
  assert.equal(matte.length, width * height);
  assert.ok(matte[30 * width + 40] > 200, 'clicked foreground seed should remain opaque');
  assert.ok(matte[14 * width + 28] > 160, 'connected subject body should be included');
  assert.ok(matte[30 * width + 3] < 40, 'distant background should be removed');
  assert.ok(matte[4 * width + 4] < 40, 'image-corner background should be removed');
});

test('Roto Brush negative seeds carve unwanted background and alpha matte data round-trips', () => {
  const width = 64, height = 48;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    const inside = x >= 16 && x <= 48 && y >= 9 && y <= 39;
    const color = inside ? [175, 58, 42] : [30, 200, 58];
    rgba[i] = color[0]; rgba[i + 1] = color[1]; rgba[i + 2] = color[2]; rgba[i + 3] = 255;
  }
  const matte = segmentRotoSubject(rgba, width, height, {
    foregroundSeeds: [{ x: 0.5, y: 0.5 }],
    backgroundSeeds: [{ x: 0.5, y: 0.5 + 0.16 }],
    maxDimension: 128,
    iterations: 2,
  });
  assert.ok(matte[24 * width + 32] > 200, 'foreground seed remains selected');
  assert.ok(matte[32 * width + 32] < 20, 'negative seed is cut out');
  const encoded = encodeRotoAlpha(matte);
  assert.deepEqual(decodeRotoAlpha(encoded), matte);
});

test('Roto Brush matte compression is compact and remains backward-compatible', () => {
  const matte = new Uint8Array(4096);
  matte.fill(255, 400, 3600);
  const encoded = encodeRotoAlpha(matte);
  assert.ok(encoded.startsWith('p1:'), 'new mattes use the compressed PackBits container');
  assert.ok(encoded.length < 256, 'flat subject mattes should compress substantially');
  assert.deepEqual(decodeRotoAlpha(encoded), matte);
  const legacy = btoa(String.fromCharCode(...matte));
  assert.deepEqual(decodeRotoAlpha(legacy), matte, 'older raw-base64 project mattes remain readable');
});

test('After Effects Effects & Presets blur families are registered as separate effects', () => {
  const required = [
    'Gaussian Blur', 'Bilateral Blur', 'Box Blur', 'Camera Lens Blur',
    'CC Cross Blur', 'CC Radial Blur', 'CC Radial Fast Blur', 'CC Vector Blur',
    'Channel Blur', 'Compound Blur', 'Directional Blur', 'Radial Blur',
    'Sharpen', 'Smart Blur', 'Unsharp Mask',
  ];
  for (const name of required) {
    assert.ok(EFFECT_LIBRARY.some((effect) => effect.name === name), name + ' should be available in Effects');
  }
});

test('Roto Brush temporal propagation returns a bounded confidence score and matte dimensions', () => {
  const width = 64, height = 48;
  const makeFrame = (offset: number) => {
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const inside = x >= 18 + offset && x <= 42 + offset && y >= 10 && y <= 38;
      const noise = ((x * 17 + y * 31) % 9) * 3;
      const i = (y * width + x) * 4;
      rgba[i] = inside ? 180 + noise : 24 + noise;
      rgba[i + 1] = inside ? 62 + noise : 42 + noise;
      rgba[i + 2] = inside ? 38 + noise : 70 + noise;
      rgba[i + 3] = 255;
    }
    return rgba;
  };
  const previous = makeFrame(0), current = makeFrame(2);
  const alpha = new Uint8Array(width * height);
  for (let y = 10; y <= 38; y++) for (let x = 18; x <= 42; x++) alpha[y * width + x] = 255;
  const result = propagateRotoMatteFrame(previous, current, width, height, alpha, width, height);
  assert.equal(result.alpha.length, result.width * result.height);
  assert.ok(result.width > 0 && result.height > 0);
  assert.ok(Number.isFinite(result.confidence) && result.confidence >= 0 && result.confidence <= 1);
});

test('professional procedural texture library contains 1,480 unique material presets', () => {
  assert.equal(PROCEDURAL_TEXTURE_PRESETS.length, 1480);
  assert.equal(new Set(PROCEDURAL_TEXTURE_PRESETS.map((preset) => preset.id)).size, 1480);
  assert.equal(new Set(PROCEDURAL_TEXTURE_PRESETS.map((preset) => preset.categoryId)).size, 74);
  assert.equal(new Set(PROCEDURAL_TEXTURE_PRESETS.map((preset) => preset.categoryId + '|' + preset.name)).size, 1480);
  assert.equal(new Set(PROCEDURAL_TEXTURE_PRESETS.map((preset) => preset.seed)).size, 1480);
  assert.ok(PROCEDURAL_TEXTURE_PRESETS.every((preset) =>
    preset.name.length > 1 && preset.description.length > 30 &&
    preset.roughness >= 0.04 && preset.roughness <= 1 &&
    preset.scale > 0 && preset.palette.length === 6
  ));
  assert.equal(PROCEDURAL_TEXTURE_CATALOG.length, 1480);
  const catalogTextureIds = new Set(MEGA_CATALOG.filter((item) => item.category === 'Textures').map((item) => item.id));
  assert.ok(PROCEDURAL_TEXTURE_CATALOG.every((item) => catalogTextureIds.has(item.id)));
  assert.ok(catalogTextureIds.size >= 1480, 'The complete texture catalog also retains earlier texture presets');
});

test('surface library contains 1,480 individually named procedural materials across topic categories', () => {
  const topics = new Set(PROCEDURAL_TEXTURE_PRESETS.map((preset) => preset.category));
  assert.equal(topics.size, 74);
  assert.ok(PROCEDURAL_TEXTURE_PRESETS.every((preset) => preset.category.length > 4 && preset.categoryId.length > 4));
  assert.ok(PROCEDURAL_TEXTURE_PRESETS.every((preset) => preset.name.length > 1 && preset.description.includes('Individually named procedural surface')));
  assert.ok(PROCEDURAL_TEXTURE_PRESETS.every((preset) => preset.roughness >= 0.04 && preset.roughness <= 1 && preset.scale > 0));
  assert.ok(new Set(PROCEDURAL_TEXTURE_PRESETS.map((preset) => preset.pattern)).size >= 12);
});

test('icon library exposes 1,000 individually named vector subjects with unique silhouettes', () => {
  assert.equal(GRAPHIC_ICON_PRESETS.length, 1000);
  assert.equal(GRAPHIC_ICON_CATALOG.length, 1000);
  assert.equal(new Set(GRAPHIC_ICON_PRESETS.map((preset) => preset.id)).size, 1000);
  assert.equal(new Set(GRAPHIC_ICON_PRESETS.map((preset) => preset.category + '|' + preset.name)).size, 1000);
  assert.ok(GRAPHIC_ICON_PRESETS.every((preset) => preset.kind === 'icon' && preset.description.includes('Individual silhouette')));
  const catalog = MEGA_CATALOG.filter((item) => item.category === 'Icon Sets');
  assert.equal(catalog.length, 1000);
  assert.ok(GRAPHIC_ICON_CATALOG.every((item) => catalog.some((entry) => entry.id === item.id && entry.iconPresetId === item.iconPresetId)));
  const geometry = GRAPHIC_ICON_PRESETS.map((preset) => {
    const svg = renderGraphicSvgMarkup(preset.id, 'icon') ?? '';
    return (svg.slice(svg.indexOf('<g transform=')).replace(/#[0-9A-F]{6}/gi, '#COLOR'));
  });
  assert.equal(new Set(geometry).size, 1000, 'icon geometry must be unique independently of palette colour');
});

test('gradient artwork library exposes 1,000 individually named opaque subject designs', () => {
  assert.equal(GRADIENT_ARTWORK_PRESETS.length, 1000);
  assert.equal(GRADIENT_ARTWORK_CATALOG.length, 1000);
  assert.equal(new Set(GRADIENT_ARTWORK_PRESETS.map((preset) => preset.id)).size, 1000);
  assert.equal(new Set(GRADIENT_ARTWORK_PRESETS.map((preset) => preset.category + '|' + preset.name)).size, 1000);
  assert.ok(GRADIENT_ARTWORK_PRESETS.every((preset) => preset.kind === 'png' && preset.description.includes('not a recolour')));
  const catalog = MEGA_CATALOG.filter((item) => item.category === 'PNG Assets');
  assert.equal(catalog.length, 1000);
  assert.ok(GRADIENT_ARTWORK_CATALOG.every((item) => catalog.some((entry) => entry.id === item.id && entry.pngAssetPresetId === item.pngAssetPresetId)));
  const artwork = renderGraphicSvgMarkup(GRADIENT_ARTWORK_PRESETS[0].id, 'png');
  assert.ok(artwork);
  assert.match(artwork ?? '', /id='graphic-backdrop'/);
  assert.match(artwork ?? '', /id='graphic-zigzag'/);
  assert.match(artwork ?? '', /id='graphic-texture'/);
  assert.ok(artwork?.includes("<rect width='100%' height='100%' fill='url(#graphic-backdrop)'/>"));
  const icon = renderGraphicSvgMarkup(GRAPHIC_ICON_PRESETS[0].id, 'icon');
  assert.ok(icon);
  assert.ok(!icon?.includes("width='100%' height='100%' fill='url(#graphic-backdrop)'"));
  const geometry = GRADIENT_ARTWORK_PRESETS.map((preset) => {
    const svg = renderGraphicSvgMarkup(preset.id, 'png') ?? '';
    return (svg.slice(svg.indexOf('<g transform=')).replace(/#[0-9A-F]{6}/gi, '#COLOR'));
  });
  assert.equal(new Set(geometry).size, 1000, 'artwork geometry must be unique independently of gradient colour');
});

test('Roto Brush matte controls feather and choke without changing mask dimensions', () => {
  const width = 9, height = 9;
  const mask = new Uint8Array(width * height);
  for (let y = 2; y <= 6; y++) for (let x = 2; x <= 6; x++) mask[y * width + x] = 255;
  const choked = processRotoAlpha(mask, width, height, { choke: 3, feather: 0, edgeContrast: 1 });
  const softened = processRotoAlpha(mask, width, height, { choke: 0, feather: 4, edgeContrast: 1 });
  assert.equal(choked.length, mask.length);
  assert.equal(softened.length, mask.length);
  assert.ok(choked[4 * width + 4] > 200, 'solid subject centre remains opaque');
  assert.ok(choked[2 * width + 4] < 200, 'positive choke contracts the matte');
  assert.ok(softened[1 * width + 4] > 0, 'feather softens the silhouette boundary');
});


test('named text animator definitions expose family-local variants for all 200 presets', () => {
  assert.equal(TEXT_ANIMATORS.length, 200);
  for (const preset of TEXT_ANIMATORS) {
    assert.ok(preset.variant >= 1 && preset.variant <= 25, `${preset.id} has a family-local 1–25 variant`);
  }
  const dimensional = TEXT_ANIMATORS.filter((preset) => preset.family === 'dimensional');
  assert.equal(dimensional.length, 25);
  assert.equal(dimensional.find((preset) => preset.id === 'textfx-076')?.variant, 1);
  assert.equal(dimensional.find((preset) => preset.id === 'textfx-090')?.variant, 15);
  assert.equal(dimensional.find((preset) => preset.id === 'textfx-093')?.variant, 18);
  assert.equal(dimensional.find((preset) => preset.id === 'textfx-094')?.variant, 19);
});
