import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { formatTimecode, snapToFrame, findSnapTime } from './timecode';
import { resolveGeminiApiKey } from './aiConfig';
import { evaluateReusableMediaLicense } from './mediaLicensing';
import { groupGeminiWordAnnotations } from './transcription';
import { applyCubeLutToCanvas, parseCubeLut, sampleCubeLut } from './lut';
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
import {
  interpolateKeyframes,
  evaluateAnimatableValue,
  evaluateClipMask,
  evaluateClipTransform,
  moveKeyframe,
  upsertKeyframe,
  upsertAutoKeyframe,
  togglePropertyKeyframing,
  solveCubicBezier,
  getClipLocalTime,
  getClipSpeedAtLocalTime,
  getClipSourceElapsedTime,
  updateMaskAtTime,
} from './keyframes';
import {
  splitClipAtTime,
  splitClipsAtTime,
  createCompanionAudioClip,
  trimClipEdge,
  createEffectInstance,
  dedupeEffectStack,
  EFFECT_LIBRARY,
  rippleDeleteClip,
  duplicateClip,
  freezeFrameClip,
} from './timelineOps';
import { reparentClipKeepWorld, wouldCreateParentCycle, wouldCreatePropertyLinkCycle } from './parenting';
import {
  resolveWorldTransform,
  projectLayerThroughCamera,
  projectLayerPointThroughCamera,
  resolveCameraViewState,
  computeLightShading,
  computeAnchorScreenCenter,
  applyLumaMatteToPixels,
  quaternionFromEuler,
  rotateVector3,
} from './math3d';
import { applyMotionPresetToClip } from '../data/motionPresets';
import { findStaleAudioClipIds } from '../audio/audioEngine';
import { applyCatalogMotionVariant, buildCatalogColorGrade } from './catalogVariants';
import { MEGA_CATALOG, DAVINCI_LUTS } from '../data/megaCatalog';
import { SFX_LIBRARY } from '../data/sfxLibrary';
import { evaluateEffectParamValue, evaluateEffectStackAtTime, toggleEffectParamKeyframe, toggleEffectParamKeyframing, upsertEffectParamKeyframe } from './effectKeyframes';
import { BUILT_IN_EFFECT_TEMPLATES, createEffectStackTemplate, instantiateEffectStack, parseEffectStackTemplate } from './effectTemplates';
import {
  parsePsdLayersFromBuffer,
  parseIllustratorLayersFromText,
} from './layerImporter';
import { analyzeMotionTrack, applyTrackPointsToTargetClip } from './motionTracker';
import { evaluateExpression, evaluateExpressionValue, evaluateExpressionAsync, validateExpressionSyntax, validateAsyncExpressionSyntax } from './expressions';
import { createExpressionSampleRuntime, enterExpressionSample } from './expressionSampleRuntime';
import { identityMatrix4, invertMatrix4, matrix4FromTransform, multiplyMatrix4 } from './matrix4';
import { KINETIX_EFFECT_SDK_VERSION, listRegisteredEffectPlugins, registerEffectPlugin, renderRegisteredPluginEffect } from './effectPlugins';
import { computeVideoScopes, generateSrtSubtitles } from './scopes';
import { parseSrtSubtitles } from './srt';
import { muxWebMVideo } from './webmMuxer';
import { TimelineClip, TimelineTrack } from '../types/editor';
import { resolveActiveTimelineContentRange } from './timelineRenderRange';
import { TEXT_ANIMATORS, getTextAnimatorDefinition } from '../data/textAnimators';
import { COLOR_PALETTES } from '../data/colorPalettes';
import { addFusionConnection, createDefaultFusionGraph, mergeFusionGraphWithClip, orderFusionEffectIds, wouldCreateFusionCycle } from './fusionGraph';
import { createVectorMaskGraph, evaluateVectorMaskGraph, evaluateVectorMaskTile, parseVectorMaskGraph } from './vectorMasks';
import { encodeSparsePyroCache, decodeSparsePyroCache } from './volumeCache';
import { SparsePyroVolumeGrid, stepSparsePyroVolumeSimulation, copyDenseMaskToSparseGrid } from './volumeSparseGrid';
import { createPyroVolumeGrid, stepPyroVolumeSimulation, encodePyroVolumeToRgba } from './volumePyro';
import { createSparseVolumeRaymarchVisual, updateSparseVolumeRaymarchVisual, disposeVolumeRaymarchVisual } from './volumeRaymarch';
import { createFlipParticleState, stepFlipParticleSimulation, stepMacApicParticleSimulation } from './volumeFlip';
import { applyCinema4DBakeToVertices, applyCinema4DBakeToVolume, parseCinema4DFieldBake, sampleCinema4DFieldBake } from './fieldBake';
import {
  applyFieldStackToParticles,
  applyFieldStackToVertexBuffer,
  applyFieldStackToVolume,
  createDefaultFieldStack,
  createFieldLayer,
  createParticleSimulation,
  createVolumeMaskGrid,
  parseFieldStackPreset,
  evaluateFieldStackAtPosition,
  stepParticleSimulation,
  stepVolumeSimulation,
  type FieldStack,
} from './fieldStack';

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

function makeTrack(overrides: Partial<TimelineTrack> = {}): TimelineTrack {
  return {
    id: 'track_v1',
    name: 'V1',
    kind: 'video',
    muted: false,
    solo: false,
    locked: false,
    visible: true,
    height: 64,
    ...overrides,
  };
}

test('timeline MP4 range stops at active visible video and audible unmuted audio content', () => {
  const clips = [
    makeClip({ id: 'visible-video', trackId: 'video-visible', start: 2, duration: 4 }),
    makeClip({ id: 'hidden-video', trackId: 'video-hidden', start: 30, duration: 50 }),
    makeClip({ id: 'active-audio', trackId: 'audio-active', kind: 'audio', src: 'audio.wav', start: 9, duration: 3 }),
    makeClip({ id: 'muted-audio', trackId: 'audio-muted', kind: 'audio', src: 'muted.wav', start: 80, duration: 20 }),
    makeClip({ id: 'stale-clip', trackId: 'missing-track', start: 100, duration: 10 }),
  ];
  const tracks = [
    makeTrack({ id: 'video-visible' }),
    makeTrack({ id: 'video-hidden', visible: false }),
    makeTrack({ id: 'audio-active', kind: 'audio' }),
    makeTrack({ id: 'audio-muted', kind: 'audio', muted: true }),
  ];
  const range = resolveActiveTimelineContentRange(clips, tracks);

  assert.deepEqual(range.clips.map((clip) => clip.id), ['visible-video', 'active-audio']);
  assert.equal(range.hasContent, true);
  assert.equal(range.startSec, 2);
  assert.equal(range.endSec, 12);
  assert.equal(range.duration, 10);
});

test('timeline render range respects solo tracks and excludes other tracks from extending the output', () => {
  const clips = [
    makeClip({ id: 'solo-video', trackId: 'video-solo', kind: 'video', src: 'solo.mp4', start: 1, duration: 4 }),
    makeClip({ id: 'other-video', trackId: 'video-other', kind: 'video', src: 'other.mp4', start: 10, duration: 20 }),
    makeClip({ id: 'other-audio', trackId: 'audio-other', kind: 'audio', src: 'other.wav', start: 40, duration: 30 }),
  ];
  const tracks = [
    makeTrack({ id: 'video-solo', solo: true }),
    makeTrack({ id: 'video-other' }),
    makeTrack({ id: 'audio-other', kind: 'audio' }),
  ];
  const range = resolveActiveTimelineContentRange(clips, tracks);

  assert.deepEqual(range.clips.map((clip) => clip.id), ['solo-video']);
  assert.equal(range.startSec, 1);
  assert.equal(range.endSec, 5);
});

test('hidden video may still extend the range only when its embedded source audio is audible', () => {
  const clips = [
    makeClip({ id: 'hidden-but-audible', trackId: 'video-hidden-audio', kind: 'video', src: 'camera.mp4', start: 6, duration: 8 }),
    makeClip({ id: 'hidden-silent-shape', trackId: 'video-hidden-audio', kind: 'shape', src: undefined, start: 40, duration: 30 }),
  ];
  const tracks = [
    makeTrack({ id: 'video-hidden-audio', visible: false }),
  ];
  const range = resolveActiveTimelineContentRange(clips, tracks);

  assert.deepEqual(range.clips.map((clip) => clip.id), ['hidden-but-audible']);
  assert.equal(range.startSec, 6);
  assert.equal(range.endSec, 14);
});

test('timeline render range is empty when all content is hidden, muted or invalid', () => {
  const clips = [
    makeClip({ id: 'hidden', trackId: 'hidden', start: 0, duration: 10 }),
    makeClip({ id: 'muted', trackId: 'muted', kind: 'audio', src: 'muted.wav', start: 20, duration: 10 }),
    makeClip({ id: 'zero-length', trackId: 'visible', start: 30, duration: 0 }),
  ];
  const tracks = [
    makeTrack({ id: 'hidden', visible: false }),
    makeTrack({ id: 'muted', kind: 'audio', muted: true }),
    makeTrack({ id: 'visible' }),
  ];
  const range = resolveActiveTimelineContentRange(clips, tracks);

  assert.equal(range.hasContent, false);
  assert.deepEqual(range.clips, []);
  assert.equal(range.startSec, 0);
  assert.equal(range.endSec, 0);
  assert.equal(range.duration, 0);
});

test('timeline render range ignores clips entirely before zero and trims clips crossing zero', () => {
  const clips = [
    makeClip({ id: 'before-zero', trackId: 'video', start: -4, duration: 2 }),
    makeClip({ id: 'crosses-zero', trackId: 'video', start: -2, duration: 5 }),
  ];
  const range = resolveActiveTimelineContentRange(clips, [makeTrack({ id: 'video' })]);

  assert.deepEqual(range.clips.map((clip) => clip.id), ['crosses-zero']);
  assert.equal(range.startSec, 0);
  assert.equal(range.endSec, 3);
  assert.equal(range.duration, 3);
});



test('Gemini word annotations become measured readable subtitle cues', () => {
  const cues = groupGeminiWordAnnotations([
    { type: 'word_info', text: 'Hello', start_offset: '0.100s', end_offset: '0.350s', speaker: 'spk_1' },
    { type: 'word_info', text: 'world.', start_offset: '0.400s', end_offset: '0.900s', speaker: 'spk_1' },
    { type: 'text', text: 'not a timestamp annotation' },
    { type: 'word_info', text: 'Next', start_offset: '2.000s', end_offset: '2.250s', speaker: 'spk_2' },
    { type: 'word_info', text: 'sentence.', start_offset: '2.300s', end_offset: '2.800s', speaker: 'spk_2' },
    { type: 'word_info', text: 'invalid', start_offset: 'NaN', end_offset: '3.000s' },
  ], 'test_caption');
  assert.equal(cues.length, 2);
  assert.equal(cues[0].id, 'test_caption_0');
  assert.equal(cues[0].start, 0.1);
  assert.equal(cues[0].end, 0.9);
  assert.equal(cues[0].text, 'Hello world.');
  assert.equal(cues[0].speaker, 'spk_1');
  assert.equal(cues[1].text, 'Next sentence.');
  assert.equal(cues[1].speaker, 'spk_2');
  assert.deepEqual(groupGeminiWordAnnotations([{ type: 'word_info', text: 'untimed' }]), []);
});

test('free media licence allow-list permits PD/CC BY/CC BY-SA/GFDL with attribution and rejects NC/ND/unknown licences', () => {
  const publicDomain = evaluateReusableMediaLicense({ licenseName: 'Public domain', creator: '' });
  assert.equal(publicDomain.allowed, true);
  assert.equal(publicDomain.attributionRequired, false);

  const cc0 = evaluateReusableMediaLicense({ licenseName: 'CC0 1.0', licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/' });
  assert.equal(cc0.allowed, true);

  const ccBy = evaluateReusableMediaLicense({
    licenseName: 'CC BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    creator: 'Artist',
  });
  assert.equal(ccBy.allowed, true);
  assert.equal(ccBy.attributionRequired, true);
  assert.match(ccBy.attribution, /Artist/);

  const ccBySa = evaluateReusableMediaLicense({
    licenseName: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    creator: 'Artist',
  });
  assert.equal(ccBySa.allowed, true);

  const nonCommercial = evaluateReusableMediaLicense({
    licenseName: 'CC BY-NC 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-nc/4.0/',
    creator: 'Artist',
  });
  assert.equal(nonCommercial.allowed, false);

  const noDerivatives = evaluateReusableMediaLicense({
    licenseName: 'CC BY-ND 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-nd/4.0/',
    creator: 'Artist',
  });
  assert.equal(noDerivatives.allowed, false);

  const unknown = evaluateReusableMediaLicense({ licenseName: 'All rights reserved', creator: 'Artist' });
  assert.equal(unknown.allowed, false);

  const missingCreator = evaluateReusableMediaLicense({
    licenseName: 'CC BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  });
  assert.equal(missingCreator.allowed, false);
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
  assert.equal(transition.style, 'wipe');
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

test('auto-keyframing preserves the base value and interpolates monitor edits', () => {
  const original = makeClip({
    transform: { x: 20, y: 0, z: 0, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100 },
  });
  let clip = upsertAutoKeyframe(original, 'x', 2, 80);
  assert.equal(clip.keyframes.x?.length, 2);
  assert.equal(clip.keyframes.x?.[0].time, 0);
  assert.equal(clip.keyframes.x?.[0].value, 20);
  assert.equal(clip.keyframes.x?.[1].time, 2);
  assert.equal(clip.keyframes.x?.[1].value, 80);
  assert.equal(evaluateClipTransform(clip, clip.start + 1).x, 50);
  clip = upsertAutoKeyframe(clip, 'x', 3, 110);
  assert.equal(clip.keyframes.x?.length, 3);
  assert.equal(evaluateClipTransform(clip, clip.start + 2.5).x, 95);
});

test('mask edits start auto-keyframing and keep the original mask as the baseline', () => {
  const initialMask = {
    enabled: true, shape: 'rect' as const, x: 10, y: 20,
    width: 60, height: 50, feather: 4, inverted: false, opacity: 100,
  };
  const original = makeClip({ mask: initialMask });
  const edited = updateMaskAtTime(original, { ...initialMask, x: 70 }, original.start + 2);
  assert.equal(edited.keyframes.maskX?.length, 2);
  assert.equal(edited.keyframes.maskX?.[0].value, 10);
  assert.equal(edited.keyframes.maskX?.[1].value, 70);
  assert.equal(evaluateClipMask(edited, original.start + 1)?.x, 40);
  assert.equal(edited.mask?.x, 10);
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
    points: [{ x: -20, y: -10 }, { x: 20, y: -10 }, { x: 0, y: 20 }],
    paths: [[{ x: -30, y: 0 }, { x: 30, y: 0 }], [{ x: -10, y: 10 }, { x: 10, y: 10 }]],
    strokeWidth: 18,
    generator: 'noise' as const,
    generatorAmount: 45,
    grow: 2,
    sharpen: 12,
    smooth: 3,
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
  assert.equal(middle.points?.length, 3);
  assert.equal(middle.paths?.length, 2);
  assert.equal(middle.paths?.[0].length, 2);
  assert.equal(middle.strokeWidth, 18);
  assert.equal(middle.generator, 'noise');
  assert.equal(middle.generatorAmount, 45);
  assert.equal(middle.grow, 2);
  assert.equal(middle.sharpen, 12);
  assert.equal(middle.smooth, 3);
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

test('mask edits automatically seed and animate numeric mask properties', () => {
  const clip = makeClip({
    mask: {
      enabled: true, shape: 'ellipse', x: 0, y: 0, width: 50, height: 50,
      feather: 0, inverted: false, opacity: 100,
    },
  });
  const updated = updateMaskAtTime(clip, { ...clip.mask!, x: 35, width: 75 }, clip.start + 2);
  assert.equal(updated.mask?.x, 0, 'the original mask remains the baseline value');
  assert.equal(updated.mask?.width, 50, 'the original dimensions remain the baseline value');
  assert.equal(updated.keyframes.maskX?.length, 2);
  assert.equal(updated.keyframes.maskX?.[0].value, 0);
  assert.equal(updated.keyframes.maskX?.[1].value, 35);
  assert.equal(updated.keyframes.maskWidth?.length, 2);
  assert.equal(updated.keyframes.maskWidth?.[0].value, 50);
  assert.equal(updated.keyframes.maskWidth?.[1].value, 75);
  assert.equal(evaluateClipMask(updated, clip.start + 1)?.x, 17.5);
  assert.equal(evaluateClipMask(updated, clip.start + 1)?.width, 62.5);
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
  const clip = makeClip({ start: 2, duration: 6, transitionIn: incomingTransition });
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
  const layerWorld = resolveWorldTransform(makeClip({
    transform: { x: 0, y: 0, z: 100, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100 },
  }), [], 3);
  const proj = projectLayerThroughCamera(layerWorld, cam, [cam], 3, 1280, 720);
  assert.equal(proj.visible, true);
  assert.ok(proj.screenX === 640 && proj.screenY === 360);

  const shade = computeLightShading(layerWorld, [light], [light], 3);
  assert.ok(shade.brightnessFactor > 0.5);
  assert.equal(shade.tintColor, '#60A5FA');
});

test('EFFECT_LIBRARY exposes 57 native effects and 99 bundled plug-in effects', () => {
  assert.equal(EFFECT_LIBRARY.length, 156);
  assert.equal(EFFECT_LIBRARY.filter((effect) => !effect.pluginId).length, 57);
  assert.equal(EFFECT_LIBRARY.filter((effect) => Boolean(effect.pluginId)).length, 99);
  const categoryEffects = EFFECT_LIBRARY.filter((effect) =>
    ['kinetix-time-studio', 'kinetix-transition-lab', 'kinetix-depth-studio', 'kinetix-immersive-360', 'kinetix-utility-pack', 'kinetix-text-motion'].includes(effect.pluginId ?? '')
  );
  assert.equal(categoryEffects.length, 39);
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


test('Kinetix plug-in SDK registers bundled suites and exposes animatable effect definitions', () => {
  assert.equal(KINETIX_EFFECT_SDK_VERSION, '1.0.0');
  const plugins = listRegisteredEffectPlugins();
  assert.equal(plugins.length, 15);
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

test('creative library exposes thousands of unique catalog entries with expanded asset categories', () => {
  assert.ok(MEGA_CATALOG.length > 8000 && MEGA_CATALOG.length <= 8474, `Expected duplicate-free catalog, got ${MEGA_CATALOG.length}`);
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
  assert.equal(MEGA_CATALOG.filter((item) => item.category === 'Textures').length, 192);
  assert.ok(MEGA_CATALOG.filter((item) => item.category === 'Icons').every((item) => item.assetTemplates?.some((layer) => layer.kind === 'path')));
  assert.ok(MEGA_CATALOG.filter((item) => item.category === 'Captions').every((item) => item.assetTemplates?.some((layer) => layer.kind === 'caption')));
  assert.ok(MEGA_CATALOG.filter((item) => item.assetTemplates && item.assetTemplates.length > 1).length > 2500);
  assert.equal(MEGA_CATALOG.filter((item) => item.category === 'Animation' && item.motionVariant).length, 1400);
  assert.equal(MEGA_CATALOG.filter((item) => item.category === 'Transition' && item.motionVariant).length, 240);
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

test('motion tracking never fabricates points without decoded video frames; measured points bake to overlay keyframes', () => {
  const source = makeClip({ start: 0, duration: 4 });
  const noDecodedVideo = analyzeMotionTrack(source, 50, -30, 30);
  assert.equal(noDecodedVideo.length, 0, 'the legacy synchronous entry point must not synthesize camera drift');

  const measuredPoints = [
    { time: 0, x: 120, y: 90, confidence: 0.98 },
    { time: 1, x: 145, y: 101, confidence: 0.91 },
    { time: 2, x: 174, y: 116, confidence: 0.87 },
    { time: 3, x: 201, y: 130, confidence: 0.89 },
  ];
  const overlay = makeClip({ id: 'overlay_txt', kind: 'text', duration: 4 });
  const tracked = applyTrackPointsToTargetClip(overlay, measuredPoints);
  assert.equal(tracked.keyframes.x?.length, measuredPoints.length);
  assert.equal(tracked.keyframes.y?.length, measuredPoints.length);
  assert.equal(tracked.keyframes.x?.[2].value, 174);
  assert.equal(tracked.keyframes.y?.[3].value, 130);
});

test('AE expression engine evaluates wiggle, loopOut, math, and rejects unsafe syntax', () => {
  const expressionErrors: string[] = [];
  const ctx = { time: 1.5, localTime: 1.5, duration: 4, value: 100, onError: (error: unknown) => expressionErrors.push(String(error)) };
  const wig = evaluateExpression('value + wiggle(3, 25)', ctx);
  assert.deepEqual(expressionErrors, [], 'wiggle expression should not enter the safe fallback path');
  assert.ok(Number.isFinite(wig) && wig >= 75 && wig <= 125 && wig !== 100, `wiggle result=${wig}; errors=${expressionErrors.join('; ')}`);

  const looped = evaluateExpression('loopOut(2) * 10', { ...ctx, localTime: 3.0 });
  assert.equal(looped, 1250);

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
  assert.ok(Math.abs(getClipLocalTime(reversed, 12) - 1) < 0.0001);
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

test('text animator catalogue has 100 distinct usable animation presets', () => {
  assert.equal(TEXT_ANIMATORS.length, 100);
  assert.equal(new Set(TEXT_ANIMATORS.map((item) => item.id)).size, 100);
  assert.ok(TEXT_ANIMATORS.every((item) => item.duration > 0 && item.intensity > 0));
  assert.equal(getTextAnimatorDefinition('animator-100')?.variant, 10);
  assert.equal(getTextAnimatorDefinition('none'), undefined);
});

test('color palette library provides named five-color palettes', () => {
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

test('procedural geometry masks can be generated from curvature, topology, normal, noise and fields', () => {
  const geometry = new THREE.SphereGeometry(1, 18, 12);
  for (const mode of ['cavity', 'curvature', 'topology', 'normal', 'noise', 'attribute', 'field', 'radial-field', 'linear-field'] as const) {
    processSculptMask(geometry, 'clear');
    const changed = generateProceduralSculptMask(geometry, mode, { threshold: 0.2, strength: 1 });
    assert.ok(changed > 0, mode + ' should change mask weights');
  }
  geometry.dispose();
});

test('geometry Ambient Occlusion uses BVH hemisphere visibility on concave mesh surfaces', () => {
  const geometry = new THREE.TorusGeometry(0.85, 0.36, 24, 48);
  const changed = generateProceduralSculptMask(geometry, 'ambient-occlusion', {
    threshold: 0.01,
    strength: 1,
    scale: 3,
    aoSamples: 32,
  });
  const mask = ensureSculptMask(geometry);
  assert.ok(changed > 0, 'concave torus surfaces should produce occlusion weights');
  assert.ok(Array.from(mask.array as ArrayLike<number>).some((value) => value > 0.01));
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

test('curved projected masks split one side of an open curve and line masks split a half-plane', () => {
  const geometry = new THREE.PlaneGeometry(2, 2, 16, 16);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  camera.position.set(0, 0, 5);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
  mesh.updateMatrixWorld(true);
  const viewport = { left: 0, top: 0, width: 100, height: 100 };
  const curve = [
    { x: 12, y: 50 },
    { x: 30, y: 44 },
    { x: 50, y: 42 },
    { x: 70, y: 44 },
    { x: 88, y: 50 },
  ];
  const curveTouched = applyProjectedMaskShape(
    geometry, mesh.matrixWorld, camera, viewport, curve, { curveHalfPlane: true }
  );
  assert.ok(curveTouched > 0, 'curved split should mask vertices on one side of the curve');
  assert.ok(curveTouched < geometry.getAttribute('position').count, 'curved split should not select both sides');
  processSculptMask(geometry, 'clear');
  const lineTouched = applyProjectedMaskShape(
    geometry, mesh.matrixWorld, camera, viewport,
    [{ x: 20, y: 50 }, { x: 80, y: 50 }],
    { lineHalfPlane: true }
  );
  assert.ok(lineTouched > 0, 'line split should mask vertices on one side');
  assert.ok(lineTouched < geometry.getAttribute('position').count, 'line split should leave the opposite side unmasked');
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

test('Field Stack evaluates spatial primitives, falloff, transforms and layered blend modes', () => {
  const sphere = createFieldLayer('sphere', 1);
  const stack: FieldStack = { layers: [sphere], defaultValue: 0, clampOutput: true };
  assert.equal(evaluateFieldStackAtPosition(stack, [0, 0, 0]), 1);
  assert.equal(evaluateFieldStackAtPosition(stack, [2, 0, 0]), 0);

  const linear = createFieldLayer('linear', 2);
  assert.equal(evaluateFieldStackAtPosition({ ...stack, layers: [linear] }, [-0.5, 0, 0]), 1);
  assert.equal(evaluateFieldStackAtPosition({ ...stack, layers: [linear] }, [0.5, 0, 0]), 0);

  const moved = { ...sphere, position: [1, 0, 0] as [number, number, number] };
  assert.equal(evaluateFieldStackAtPosition({ ...stack, layers: [moved] }, [1, 0, 0]), 1);
  const scaled = { ...sphere, scale: [2, 1, 1] as [number, number, number] };
  assert.equal(evaluateFieldStackAtPosition({ ...stack, layers: [scaled] }, [0.7, 0, 0]), 1);

  const additive = [
    { ...sphere, strength: 0.5 },
    { ...sphere, id: 'field-add', blend: 'add' as const, strength: 0.5 },
  ];
  assert.equal(evaluateFieldStackAtPosition({ ...stack, layers: additive }, [0, 0, 0]), 1);
  const attribute = createFieldLayer('attribute', 3);
  attribute.sourceAttribute = 'density';
  assert.equal(evaluateFieldStackAtPosition({ ...stack, layers: [attribute] }, [0, 0, 0], { density: 0.73 }), 0.73);
  const noise = createFieldLayer('noise', 4);
  assert.equal(
    evaluateFieldStackAtPosition({ ...stack, layers: [noise] }, [0.123, 0.456, 0.789]),
    evaluateFieldStackAtPosition({ ...stack, layers: [noise] }, [0.123, 0.456, 0.789]),
    'seeded noise must be deterministic'
  );
});

test('Field Stack writes vertex masks and preserves selectable combine modes', () => {
  const stack: FieldStack = {
    layers: [{ ...createFieldLayer('sphere'), strength: 1 }],
    defaultValue: 0,
    clampOutput: true,
  };
  const positions = new Float32Array([0, 0, 0, 0.45, 0, 0, 2, 0, 0]);
  const initial = new Float32Array([0.1, 0.1, 0.8]);
  const result = applyFieldStackToVertexBuffer(positions, stack, initial, undefined, 'replace');
  assert.equal(result.changed, 3);
  assert.equal(result.mask[0], 1);
  assert.ok(result.mask[1] > 0 && result.mask[1] < 1);
  assert.equal(result.mask[2], 0);

  const additive = applyFieldStackToVertexBuffer(positions, stack, new Float32Array([0.2, 0.2, 0.2]), undefined, 'add');
  assert.equal(additive.mask[0], 1);
});

test('Particle attribute masks evaluate and affect the live particle simulation deterministically', () => {
  const particles = createParticleSimulation(64, 901);
  const field = createFieldLayer('box');
  const stack: FieldStack = { layers: [field], defaultValue: 0, clampOutput: true };
  const changed = applyFieldStackToParticles(particles, stack);
  assert.ok(changed > 0);
  assert.ok(Array.from(particles.mask).some((value) => value > 0.5));
  const frozenMask = particles.mask.slice();
  const before = particles.positions.slice();
  stepParticleSimulation(particles, 0.04, { maskInfluence: 0.9 });
  assert.ok(particles.elapsed > 0);
  assert.ok(particles.positions.some((value, index) => Math.abs(value - before[index]) > 1e-8));
  assert.deepEqual(Array.from(particles.mask), Array.from(frozenMask), 'simulation preserves the field mask weights until they are recalculated');
  assert.ok(particles.ages.every((age, index) => age >= 0 && age < particles.lifetimes[index]));
});

test('Particle attribute masks measurably damp the motion of masked particles', () => {
  const free = createParticleSimulation(16, 778);
  const protectedParticles = createParticleSimulation(16, 778);
  protectedParticles.mask.fill(1);
  const beforeFree = free.velocities.slice();
  const beforeMasked = protectedParticles.velocities.slice();
  stepParticleSimulation(free, 0.05, { gravity: -0.24, maskInfluence: 1, turbulence: 0 });
  stepParticleSimulation(protectedParticles, 0.05, { gravity: -0.24, maskInfluence: 1, turbulence: 0 });
  let totalDifference = 0;
  for (let index = 0; index < protectedParticles.velocities.length; index++) {
    totalDifference += Math.abs(free.velocities[index] - protectedParticles.velocities[index]);
  }
  assert.ok(totalDifference > 0.1, 'fully masked particles should respond differently from unmasked particles');
  assert.ok(protectedParticles.velocities.some((value, index) => Math.abs(value - beforeMasked[index]) > 1e-6));
  assert.ok(free.velocities.some((value, index) => Math.abs(value - beforeFree[index]) > 1e-6));
});

test('Volume Field Stack writes bounded voxel mask weights and validates grid dimensions', () => {
  const volume = createVolumeMaskGrid([8, 8, 8], 1.6);
  const stack: FieldStack = {
    layers: [{ ...createFieldLayer('sphere'), scale: [1.8, 1.8, 1.8] }],
    defaultValue: 0,
    clampOutput: true,
  };
  const changed = applyFieldStackToVolume(volume, stack);
  assert.ok(changed > 0);
  assert.ok(volume.mask.some((value) => value > 0.9));
  assert.ok(volume.mask.some((value) => value === 0));
  assert.ok(Array.from(volume.mask).every((value) => value >= 0 && value <= 1));
  assert.throws(() => applyFieldStackToVolume({ ...volume, mask: new Float32Array(1) }, stack), /dimensions/);
});

test('Voxel volume simulation advects, diffuses and decays density while retaining mask data', () => {
  const volume = createVolumeMaskGrid([7, 7, 7], 1.4);
  const initial = volume.density.slice();
  volume.mask[0] = 0.75;
  const protectedIndex = (3 * 7 + 3) * 7 + 3;
  volume.density[protectedIndex] = 0.62;
  volume.mask[protectedIndex] = 1;
  stepVolumeSimulation(volume, 0.04, { buoyancy: 1.2, diffusion: 0.2, decay: 0.1, maskInfluence: 1 });
  assert.ok(volume.density.some((value, index) => Math.abs(value - initial[index]) > 1e-7));
  assert.ok(Math.abs(volume.density[protectedIndex] - 0.62) < 1e-6, 'a fully masked voxel is protected from simulation updates');
  assert.equal(volume.mask[0], 0.75);
  assert.ok(Array.from(volume.density).every((value) => value >= 0 && value <= 1));
  assert.throws(() => stepVolumeSimulation({ ...volume, density: new Float32Array(2) }, 0.03), /dimensions/);
});

test('Default Field Stack contains editable ordered spherical and linear layers', () => {
  const stack = createDefaultFieldStack();
  assert.equal(stack.layers.length, 2);
  assert.equal(stack.layers[0].shape, 'sphere');
  assert.equal(stack.layers[1].shape, 'linear');
  assert.notEqual(stack.layers[0].id, stack.layers[1].id);
});

test('Field Stack preset JSON round-trips and rejects malformed untrusted data', () => {
  const original = createDefaultFieldStack();
  original.layers[0].position = [1.25, -0.5, 0.75];
  original.layers[0].blend = 'multiply';
  original.layers[1].sourceAttribute = 'normalY';
  const roundTrip = parseFieldStackPreset(JSON.parse(JSON.stringify(original)));
  assert.deepEqual(roundTrip, original);
  assert.throws(() => parseFieldStackPreset(null), /JSON object/);
  assert.throws(() => parseFieldStackPreset({ layers: [{ shape: 'unknown' }] }), /Unsupported Field Stack shape/);
  assert.throws(() => parseFieldStackPreset({ layers: [{ ...original.layers[0], scale: [1, 2] }] }), /finite XYZ vector/);
  const clamped = parseFieldStackPreset({
    layers: [{ ...original.layers[0], strength: 50, contrast: 100, scale: [0, -1, 2] }],
    defaultValue: 4,
  });
  assert.equal(clamped.layers[0].strength, 1);
  assert.equal(clamped.layers[0].contrast, 8);
  assert.deepEqual(clamped.layers[0].scale, [0.01, 1, 2]);
  assert.equal(clamped.defaultValue, 1);
});


test('Vector mask graphs evaluate analytic shapes, combine operations and parse safely', () => {
  const graph = createVectorMaskGraph();
  assert.equal(evaluateVectorMaskGraph(graph, 0.5, 0.5), 1);
  assert.equal(evaluateVectorMaskGraph(graph, 0.02, 0.02), 0);
  const unionNode = { ...graph.nodes[0], id: 'second', primitive: 'rectangle' as const, operation: 'union' as const, center: [0.1, 0.1] as [number, number], size: [0.12, 0.12] as [number, number] };
  const unionGraph = { ...graph, nodes: [...graph.nodes, unionNode], selectedNodeId: 'second' };
  assert.ok(evaluateVectorMaskGraph(unionGraph, 0.1, 0.1) > 0.9);
  const tile = evaluateVectorMaskTile(graph, 12, 12);
  assert.equal(tile.length, 144);
  assert.ok(tile.some((value) => value > 0.9));
  assert.deepEqual(parseVectorMaskGraph(JSON.parse(JSON.stringify(unionGraph))), unionGraph);
  assert.throws(() => parseVectorMaskGraph({ nodes: [{ primitive: 'unknown' }] }), /unsupported primitive/);
});

test('Vector mask subtract and intersect operations preserve source coverage semantics', () => {
  const base = createVectorMaskGraph();
  const source = { ...base.nodes[0], id: 'source', primitive: 'rectangle' as const, center: [0.5, 0.5] as [number, number], size: [0.8, 0.8] as [number, number], feather: 0 };
  const cut = { ...source, id: 'cut', primitive: 'ellipse' as const, operation: 'subtract' as const, size: [0.3, 0.3] as [number, number] };
  const cutGraph = { ...base, nodes: [source, cut] };
  assert.equal(evaluateVectorMaskGraph(cutGraph, 0.5, 0.5), 0);
  assert.equal(evaluateVectorMaskGraph(cutGraph, 0.15, 0.5), 1);
  const intersect = { ...cut, operation: 'intersect' as const };
  const intersectGraph = { ...base, nodes: [source, intersect] };
  assert.equal(evaluateVectorMaskGraph(intersectGraph, 0.5, 0.5), 1);
  assert.equal(evaluateVectorMaskGraph(intersectGraph, 0.15, 0.5), 0);
});

test('Vector polygon and stroke nodes use normalized canvas coordinates and feathered edges', () => {
  const base = createVectorMaskGraph();
  const polygon = {
    ...base.nodes[0],
    id: 'polygon',
    primitive: 'polygon' as const,
    center: [0.5, 0.5] as [number, number],
    size: [0.6, 0.6] as [number, number],
    points: [[0.2, 0.2], [0.8, 0.2], [0.8, 0.8], [0.2, 0.8]] as Array<[number, number]>,
    feather: 0,
  };
  const polygonGraph = { ...base, nodes: [polygon] };
  assert.equal(evaluateVectorMaskGraph(polygonGraph, 0.5, 0.5), 1);
  assert.equal(evaluateVectorMaskGraph(polygonGraph, 0.05, 0.05), 0);

  const stroke = {
    ...polygon,
    id: 'stroke',
    primitive: 'stroke' as const,
    points: [[0.2, 0.5], [0.8, 0.5]] as Array<[number, number]>,
    strokeWidth: 0.08,
  };
  const strokeGraph = { ...base, nodes: [stroke] };
  assert.equal(evaluateVectorMaskGraph(strokeGraph, 0.5, 0.5), 1);
  assert.equal(evaluateVectorMaskGraph(strokeGraph, 0.5, 0.8), 0);
});

test('Sparse Pyro cache round-trips all volume channels, masks, dimensions and elapsed time', () => {
  const source = createPyroVolumeGrid([9, 10, 11], 2.4);
  const index = (9 * 10 + 5) * 9 + 3;
  source.density[index] = 0.75;
  source.temperature[index] = 0.6;
  source.fuel[index] = 0.45;
  source.flame[index] = 0.25;
  source.velocityX[index] = 1.2;
  source.velocityY[index] = -0.7;
  source.velocityZ[index] = 0.3;
  source.mask[index] = 0.8;
  source.elapsed = 3.25;
  const bytes = encodeSparsePyroCache(source);
  const restored = decodeSparsePyroCache(bytes);
  assert.deepEqual(restored.dimensions, source.dimensions);
  assert.deepEqual(restored.origin, source.origin);
  assert.deepEqual(restored.voxelSize, source.voxelSize);
  assert.equal(restored.elapsed, 3.25);
  for (const key of ['density','temperature','fuel','flame','velocityX','velocityY','velocityZ','mask'] as const) {
    assert.ok(Math.abs(restored[key][index] - source[key][index]) < 1e-6, key + ' must survive the sparse cache');
  }
  assert.equal(restored.active[index], 1);
  assert.throws(() => decodeSparsePyroCache(new Uint8Array([1,2,3])), /not a Kinetix Pyro cache/);
  assert.throws(() => decodeSparsePyroCache(bytes.slice(0, bytes.length - 1)), /header or brick table/);
});

test('Pyro volume advects smoke and fuel into heat and flame channels', () => {
  const grid = createPyroVolumeGrid([8, 10, 8], 1.6);
  assert.equal(grid.temperature.length, 8 * 10 * 8);
  assert.ok(grid.fuel.some((value) => value > 0));
  stepPyroVolumeSimulation(grid, 1 / 60, { pressureIterations: 4, vorticity: 0.1 });
  assert.ok(grid.flame.some((value) => value > 0), 'fuel above ignition temperature produces flame');
  assert.ok(grid.density.some((value) => value > 0), 'burning fuel contributes soot density');
  assert.ok(grid.velocityY.some((value) => value > 0), 'hot gas rises under buoyancy');
  assert.ok(Array.from(grid.temperature).every((value) => Number.isFinite(value) && value >= 0 && value <= 1));
  const packed = encodePyroVolumeToRgba(grid);
  assert.equal(packed.length, grid.density.length * 4);
  assert.ok(packed.some((value) => value > 0));
  assert.throws(() => stepPyroVolumeSimulation({ ...grid, flame: new Float32Array(1) }, 0.016), /buffers/);
});

test('CPU FLIP/PIC hybrid transfers particle velocity and combustion through the pressure-projected grid', () => {
  const grid = createPyroVolumeGrid([8, 10, 8], 1.6);
  const particles = createFlipParticleState(grid, 512, 0.92);
  assert.equal(particles.count, 512);
  assert.equal(particles.positions.length, 512 * 3);
  particles.velocities[1] = 0.6;
  stepFlipParticleSimulation(particles, grid, 1 / 60, {
    pressureIterations: 4, vorticity: 0.1,
  });
  assert.equal(particles.elapsed > 0, true);
  assert.ok(Array.from(particles.positions).every(Number.isFinite), 'particle positions must remain finite');
  assert.ok(Array.from(particles.velocities).every(Number.isFinite), 'particle velocities must remain finite');
  assert.ok(grid.temperature.some((value) => value > 0), 'particle temperature must reach the volume grid');
  assert.ok(grid.fuel.some((value) => value > 0), 'particle fuel must reach the volume grid');
  assert.ok(grid.active.some((value) => value === 1), 'deposited particles must activate renderable voxels');
  assert.ok(grid.velocityY.some((value) => Number.isFinite(value) && value !== 0), 'grid velocity must be updated');
  const lowFlip = createFlipParticleState(grid, 128, 0);
  const highFlip = createFlipParticleState(grid, 128, 1);
  lowFlip.velocities[0] = 0.8;
  highFlip.velocities[0] = 0.8;
  stepFlipParticleSimulation(lowFlip, grid, 1 / 60, { pressureIterations: 2, vorticity: 0 });
  stepFlipParticleSimulation(highFlip, grid, 1 / 60, { pressureIterations: 2, vorticity: 0 });
  assert.equal(lowFlip.flipRatio, 0);
  assert.equal(highFlip.flipRatio, 1);
});

test('Pyro volume mask protects density, heat, fuel and flame from solver and source changes', () => {
  const grid = createPyroVolumeGrid([8, 10, 8], 1.6);
  const index = (5 * 8 + 4) * 8 + 4;
  grid.density[index] = 0.42;
  grid.temperature[index] = 0.9;
  grid.fuel[index] = 0.65;
  grid.flame[index] = 0.3;
  grid.mask[index] = 1;
  stepPyroVolumeSimulation(grid, 1 / 60, { pressureIterations: 4, vorticity: 0, maskInfluence: 1 });
  assert.ok(Math.abs(grid.density[index] - 0.42) < 1e-6);
  assert.ok(Math.abs(grid.temperature[index] - 0.9) < 1e-6);
  assert.ok(Math.abs(grid.fuel[index] - 0.65) < 1e-6);
  assert.ok(Math.abs(grid.flame[index] - 0.3) < 1e-6);
});

test('Sparse Pyro cache keeps empty and masked bricks deterministic', () => {
  const empty = createPyroVolumeGrid([8, 8, 8], 1.8);
  const emptyBytes = encodeSparsePyroCache(empty);
  const restoredEmpty = decodeSparsePyroCache(emptyBytes);
  assert.equal(restoredEmpty.density.every((value) => value === 0), true);
  assert.equal(restoredEmpty.mask.every((value) => value === 0), true);
  const masked = createPyroVolumeGrid([8, 8, 8], 1.8);
  masked.mask[0] = 1;
  const maskedBytes = encodeSparsePyroCache(masked);
  const roundTrip = decodeSparsePyroCache(maskedBytes);
  assert.equal(roundTrip.mask[0], 1);
  assert.ok(maskedBytes.length < emptyBytes.length + 17000);
});

test('Cinema 4D Field Bake validates, samples and applies to volume and mesh masks', () => {
  const bake = parseCinema4DFieldBake({
    format: 'kinetix-cinema4d-field-bake', version: 1,
    source: 'Cinema 4D FieldList.SampleListSimple', objectName: 'Plain Effector', fieldListName: 'Fields',
    dimensions: [2, 2, 2], bounds: { min: [-1, -1, -1], max: [1, 1, 1] },
    values: [0, 1, 0, 1, 0, 1, 0, 1],
  });
  assert.equal(sampleCinema4DFieldBake(bake, [-1, -1, -1]), 0);
  assert.equal(sampleCinema4DFieldBake(bake, [1, -1, -1]), 1);
  const volume = createVolumeMaskGrid([4, 4, 4], 2);
  assert.ok(applyCinema4DBakeToVolume(bake, volume) > 0);
  const vertices = applyCinema4DBakeToVertices(bake, new Float32Array([-1, -1, -1, 1, -1, -1]));
  assert.equal(vertices.mask[0], 0);
  assert.equal(vertices.mask[1], 1);
  assert.throws(() => parseCinema4DFieldBake({ format: 'wrong', version: 1 }), /format/);
});


test('Sparse Pyro brick grid round-trips every solver channel and spatial metadata', () => {
  const dense = createPyroVolumeGrid([13, 10, 9], 2.2);
  for (const channel of [dense.density, dense.temperature, dense.fuel, dense.flame, dense.velocityX, dense.velocityY, dense.velocityZ, dense.pressure, dense.divergence, dense.mask]) channel.fill(0);
  dense.active.fill(0);
  const index = (7 * 10 + 5) * 13 + 11;
  dense.density[index] = 0.72;
  dense.temperature[index] = 0.64;
  dense.fuel[index] = 0.38;
  dense.flame[index] = 0.22;
  dense.velocityX[index] = 1.25;
  dense.velocityY[index] = -0.8;
  dense.velocityZ[index] = 0.45;
  dense.pressure[index] = 0.18;
  dense.divergence[index] = -0.12;
  dense.active[index] = 1;
  dense.mask[index] = 0.9;
  dense.elapsed = 4.5;
  const sparse = SparsePyroVolumeGrid.fromDense(dense, { brickSize: 4 });
  const restored = sparse.toDense();
  for (const channel of ['density', 'temperature', 'fuel', 'flame', 'velocityX', 'velocityY', 'velocityZ', 'pressure', 'divergence', 'mask'] as const) {
    assert.ok(Math.abs(restored[channel][index] - dense[channel][index]) < 1e-6, channel);
  }
  assert.equal(restored.active[index], 1);
  assert.deepEqual(restored.dimensions, dense.dimensions);
  assert.deepEqual(restored.origin, dense.origin);
  assert.deepEqual(restored.voxelSize, dense.voxelSize);
  assert.equal(restored.elapsed, dense.elapsed);
  assert.equal(sparse.getStats().activeVoxels, 1);
});

test('Sparse Pyro storage allocates bricks lazily, prunes empty bricks and rejects invalid input', () => {
  const dense = createPyroVolumeGrid([16, 16, 16], 1.8);
  for (const channel of [dense.density, dense.temperature, dense.fuel, dense.flame, dense.velocityX, dense.velocityY, dense.velocityZ, dense.pressure, dense.divergence, dense.mask]) channel.fill(0);
  dense.active.fill(0);
  const sparse = SparsePyroVolumeGrid.fromDense(dense, { brickSize: 8 });
  assert.equal(sparse.getStats().brickCount, 0);
  assert.equal(sparse.getVoxel('density', 3, 3, 3), 0);
  sparse.setVoxel('density', 3, 3, 3, 0.7);
  sparse.setVoxel('velocityY', 3, 3, 3, 1.2);
  assert.equal(sparse.getStats().brickCount, 1);
  assert.ok(Math.abs(sparse.getVoxel('density', 3, 3, 3) - 0.7) < 1e-6);
  sparse.setVoxel('density', 3, 3, 3, 0);
  sparse.setVoxel('velocityY', 3, 3, 3, 0);
  assert.equal(sparse.pruneEmptyBricks(), 1);
  assert.equal(sparse.getStats().allocatedBytes, 0);
  assert.throws(() => sparse.getVoxel('density', 16, 0, 0), /outside the grid/);
  assert.throws(() => sparse.setVoxel('fuel', 0, 0, 0, Number.NaN), /finite/);
  assert.throws(() => SparsePyroVolumeGrid.fromDense({ ...dense, density: new Float32Array(2) }), /buffers/);
});

test('Sparse Pyro memory statistics report brick allocation and occupancy', () => {
  const dense = createPyroVolumeGrid([16, 16, 16], 1.8);
  for (const channel of [dense.density, dense.temperature, dense.fuel, dense.flame, dense.velocityX, dense.velocityY, dense.velocityZ, dense.pressure, dense.divergence, dense.mask]) channel.fill(0);
  dense.active.fill(0);
  const sparse = SparsePyroVolumeGrid.fromDense(dense, { brickSize: 8 });
  sparse.setVoxel('density', 1, 1, 1, 1);
  const stats = sparse.getStats();
  assert.equal(stats.brickCount, 1);
  assert.equal(stats.activeVoxels, 1);
  assert.ok(stats.allocatedBytes > 0);
  assert.ok(stats.denseBytes > stats.allocatedBytes);
  assert.ok(stats.occupancy > 0 && stats.occupancy < 1);
});


test('Staggered MAC/APIC solver allocates face grids, transfers affine velocity and preserves finite state', () => {
  const grid = createPyroVolumeGrid([10, 12, 10], 1.8);
  const particles = createFlipParticleState(grid, 384, 0.82);
  assert.equal(particles.affine?.length, particles.capacity * 9);
  assert.equal(particles.macVelocityX?.length, 11 * 12 * 10);
  assert.equal(particles.macVelocityY?.length, 10 * 13 * 10);
  assert.equal(particles.macVelocityZ?.length, 10 * 12 * 11);
  for (let particle = 0; particle < particles.count; particle++) {
    const offset = particle * 3;
    particles.velocities[offset] = Math.sin(particle * 0.19) * 0.6;
    particles.velocities[offset + 1] = 0.35 + Math.cos(particle * 0.11) * 0.2;
    particles.velocities[offset + 2] = Math.cos(particle * 0.17) * 0.5;
  }
  stepMacApicParticleSimulation(particles, grid, 1 / 60, {
    pressureIterations: 12, vorticity: 0.08, maskInfluence: 0.7,
  });
  assert.ok(particles.elapsed > 0);
  assert.ok(Array.from(particles.positions).every(Number.isFinite));
  assert.ok(Array.from(particles.velocities).every(Number.isFinite));
  assert.ok(Array.from(particles.affine ?? []).every(Number.isFinite));
  assert.ok(Array.from(particles.macVelocityX ?? []).every(Number.isFinite));
  assert.ok(Array.from(particles.macVelocityY ?? []).every(Number.isFinite));
  assert.ok(Array.from(particles.macVelocityZ ?? []).every(Number.isFinite));
  assert.ok(Array.from(grid.pressure).every(Number.isFinite));
  assert.ok(grid.pressure.some((value) => Math.abs(value) > 1e-8), 'the pressure projection should solve a non-zero field for a divergent particle transfer');
  assert.ok(Array.from(grid.divergence).every(Number.isFinite));
  assert.ok(grid.density.some((value) => value > 0));
  assert.ok(grid.temperature.some((value) => value > 0));
});

test('Staggered MAC pressure projection enforces solid domain face velocities', () => {
  const grid = createPyroVolumeGrid([8, 9, 7], 1.5);
  const particles = createFlipParticleState(grid, 256, 0.9);
  stepMacApicParticleSimulation(particles, grid, 1 / 60, { pressureIterations: 8, vorticity: 0.1 });
  const nx = grid.dimensions[0], ny = grid.dimensions[1], nz = grid.dimensions[2];
  const u = particles.macVelocityX!;
  const v = particles.macVelocityY!;
  const w = particles.macVelocityZ!;
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) {
    assert.equal(u[(z * ny + y) * (nx + 1)], 0);
    assert.equal(u[(z * ny + y) * (nx + 1) + nx], 0);
  }
  for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
    assert.equal(v[(z * (ny + 1)) * nx + x], 0);
    assert.equal(v[(z * (ny + 1) + ny) * nx + x], 0);
  }
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    assert.equal(w[y * nx + x], 0);
    assert.equal(w[(nz * ny + y) * nx + x], 0);
  }
});


test('Sparse Pyro live solver advances combustion, buoyancy and pressure only in allocated brick regions', () => {
  const dense = createPyroVolumeGrid([24, 24, 24], 1.8);
  // Remove the default starter source to make allocation and mask assertions deterministic.
  dense.fuel.fill(0);
  dense.temperature.fill(0);
  dense.active.fill(0);
  dense.density.fill(0);
  dense.flame.fill(0);
  const seed = (12 * 24 + 12) * 24 + 12;
  dense.fuel[seed] = 0.95;
  dense.temperature[seed] = 0.95;
  dense.active[seed] = 1;
  const sparse = SparsePyroVolumeGrid.fromDense(dense, { brickSize: 8, activationThreshold: 1e-6 });
  const before = sparse.getStats();
  const stepped = stepSparsePyroVolumeSimulation(sparse, 1 / 60, {
    pressureIterations: 6, vorticity: 0.12, sourceRate: 0,
  });
  assert.ok(stepped.elapsed > 0);
  assert.ok(stepped.getStats().brickCount >= before.brickCount);
  assert.ok(stepped.getStats().activeVoxels > 0);
  assert.ok(stepped.getVoxel('flame', 12, 12, 12) > 0);
  const denseResult = stepped.toDense();
  assert.ok(denseResult.density.some((value) => value > 0));
  assert.ok(Array.from(denseResult.pressure).every(Number.isFinite));
  assert.ok(Array.from(denseResult.velocityY).every(Number.isFinite));
  assert.ok(denseResult.velocityY.some((value) => value > 0));
});

test('Sparse Pyro live solver preserves fully masked voxels and never visits empty distant regions', () => {
  const dense = createPyroVolumeGrid([32, 32, 32], 2);
  for (const channel of [dense.density, dense.temperature, dense.fuel, dense.flame, dense.velocityX, dense.velocityY, dense.velocityZ, dense.pressure, dense.divergence, dense.mask]) channel.fill(0);
  dense.active.fill(0);
  const index = (16 * 32 + 16) * 32 + 16;
  dense.density[index] = 0.4;
  dense.temperature[index] = 0.95;
  dense.fuel[index] = 0.7;
  dense.flame[index] = 0.2;
  dense.mask[index] = 1;
  const sparse = SparsePyroVolumeGrid.fromDense(dense, { brickSize: 8 });
  const result = stepSparsePyroVolumeSimulation(sparse, 1 / 60, { maskInfluence: 1, pressureIterations: 4, vorticity: 0, sourceRate: 0 });
  assert.ok(Math.abs(result.getVoxel('density', 16, 16, 16) - 0.4) < 1e-6);
  assert.ok(Math.abs(result.getVoxel('temperature', 16, 16, 16) - 0.95) < 1e-6);
  assert.ok(Math.abs(result.getVoxel('fuel', 16, 16, 16) - 0.7) < 1e-6);
  assert.ok(Math.abs(result.getVoxel('flame', 16, 16, 16) - 0.2) < 1e-6);
  assert.ok(result.getStats().brickCount < 32);
  assert.equal(result.getVoxel('density', 0, 0, 0), 0);
});

test('Sparse Pyro volume masks copy into allocated simulation bricks without densifying the solver state', () => {
  const dense = createPyroVolumeGrid([16, 16, 16], 1.8);
  for (const channel of [dense.density, dense.temperature, dense.fuel, dense.flame, dense.velocityX, dense.velocityY, dense.velocityZ, dense.pressure, dense.divergence, dense.mask]) channel.fill(0);
  dense.active.fill(0);
  dense.density[(8 * 16 + 8) * 16 + 8] = 0.5;
  const sparse = SparsePyroVolumeGrid.fromDense(dense, { brickSize: 8 });
  const mask = new Float32Array(16 * 16 * 16);
  mask[(8 * 16 + 8) * 16 + 8] = 1;
  copyDenseMaskToSparseGrid(sparse, mask);
  assert.equal(sparse.getVoxel('mask', 8, 8, 8), 1);
  assert.equal(sparse.getStats().brickCount, 1);
});

test('Sparse-atlas raymarch renders allocated bricks and refreshes the same texture backing storage', () => {
  const metadata = createPyroVolumeGrid([32, 32, 32], 2.4);
  for (const channel of [metadata.density, metadata.temperature, metadata.fuel, metadata.flame, metadata.velocityX, metadata.velocityY, metadata.velocityZ, metadata.pressure, metadata.divergence, metadata.mask]) channel.fill(0);
  metadata.active.fill(0);
  const sparse = new SparsePyroVolumeGrid(metadata, { brickSize: 8 });
  sparse.setVoxel('density', 12, 12, 12, 0.8);
  sparse.setVoxel('temperature', 12, 12, 12, 0.7);
  const visual = createSparseVolumeRaymarchVisual(sparse, 2.4);
  assert.ok(visual.pageTableTexture);
  assert.ok(visual.pageData);
  assert.ok(visual.atlasDimensions);
  assert.ok(visual.data.length < 32 * 32 * 32 * 4);
  const textureData = visual.texture.image.data as Uint8Array;
  const textureVersion = visual.texture.version;
  sparse.setVoxel('density', 12, 12, 12, 0.25);
  updateSparseVolumeRaymarchVisual(visual, sparse);
  assert.equal(visual.texture.image.data, textureData);
  assert.equal(visual.data, textureData);
  assert.ok(visual.texture.version > textureVersion);
  disposeVolumeRaymarchVisual(visual);
});


test('Sparse Pyro keeps the default source emitter alive when a cache contains no active bricks', () => {
  const sparse = new SparsePyroVolumeGrid({
    dimensions: [24, 24, 24],
    origin: [-0.9, -0.9, -0.9],
    voxelSize: [0.078, 0.078, 0.078],
    elapsed: 0,
  }, { brickSize: 8 });
  const stepped = stepSparsePyroVolumeSimulation(sparse, 1 / 60, {
    pressureIterations: 4, sourceRate: 0.45, vorticity: 0,
  });
  assert.ok(stepped.getVoxel('fuel', 12, 0, 12) > 0);
  assert.ok(stepped.getVoxel('temperature', 12, 0, 12) > 0);
  assert.ok(stepped.getStats().brickCount > 0);
});


test('Sparse mask updates can allocate a previously empty brick far from existing smoke', () => {
  const dense = createPyroVolumeGrid([32, 32, 32], 2);
  for (const channel of [dense.density, dense.temperature, dense.fuel, dense.flame, dense.velocityX, dense.velocityY, dense.velocityZ, dense.pressure, dense.divergence, dense.mask]) channel.fill(0);
  dense.active.fill(0);
  dense.density[0] = 0.5;
  const sparse = SparsePyroVolumeGrid.fromDense(dense, { brickSize: 8 });
  const mask = new Float32Array(32 * 32 * 32);
  const farIndex = (24 * 32 + 24) * 32 + 24;
  mask[farIndex] = 1;
  copyDenseMaskToSparseGrid(sparse, mask);
  assert.equal(sparse.getVoxel('mask', 24, 24, 24), 1);
  assert.ok(sparse.getStats().brickCount > 1);
});


test('Sparse Eulerian CPU mask blending matches the dense reference for partial mask weights', () => {
  const dense = createPyroVolumeGrid([16, 16, 16], 1.8);
  for (const channel of [dense.temperature, dense.fuel, dense.flame, dense.velocityX, dense.velocityY, dense.velocityZ, dense.pressure, dense.divergence]) channel.fill(0);
  dense.active.fill(0);
  const index = (8 * 16 + 8) * 16 + 8;
  dense.density[index] = 0.42;
  dense.mask[index] = 0.5;
  const denseReference = {
    ...dense,
    density: dense.density.slice(),
    temperature: dense.temperature.slice(),
    fuel: dense.fuel.slice(),
    flame: dense.flame.slice(),
    velocityX: dense.velocityX.slice(),
    velocityY: dense.velocityY.slice(),
    velocityZ: dense.velocityZ.slice(),
    pressure: dense.pressure.slice(),
    divergence: dense.divergence.slice(),
    active: dense.active.slice(),
    mask: dense.mask.slice(),
  };
  stepPyroVolumeSimulation(denseReference, 1 / 60, {
    pressureIterations: 4, vorticity: 0, sourceRate: 0, maskInfluence: 1,
  });
  const sparse = SparsePyroVolumeGrid.fromDense(dense, { brickSize: 8, activationThreshold: 1e-7 });
  const result = stepSparsePyroVolumeSimulation(sparse, 1 / 60, {
    pressureIterations: 4, vorticity: 0, sourceRate: 0, maskInfluence: 1,
  });
  assert.ok(Math.abs(result.getVoxel('density', 8, 8, 8) - denseReference.density[index]) < 1e-5);
});

test('parent hierarchy rejects self-parenting and ancestor cycles', () => {
  const root = makeClip({ id: 'rig-root', kind: 'null' });
  const middle = makeClip({ id: 'rig-middle', parentId: root.id });
  const leaf = makeClip({ id: 'rig-leaf', parentId: middle.id });
  const clips = [root, middle, leaf];
  assert.equal(wouldCreateParentCycle(clips, root.id, root.id), true);
  assert.equal(wouldCreateParentCycle(clips, root.id, leaf.id), true);
  assert.equal(wouldCreateParentCycle(clips, leaf.id, root.id), false);
});

test('reparent and unparent keep world transform stable and preserve parent following', () => {
  const parent = makeClip({ id: 'rig-parent', kind: 'null', is3D: true, transform: { x: 180, y: -65, z: 22, scale: 135, rotation: 28, rotationX: 11, rotationY: -17, opacity: 80 } });
  const child = makeClip({ id: 'rig-child', is3D: true, start: 0, duration: 10, transform: { x: 42, y: 31, z: 18, scale: 112, rotation: 16, rotationX: -8, rotationY: 13, opacity: 75 } });
  const clips = [parent, child];
  const before = resolveWorldTransform(child, clips, 3.25);
  const linked = reparentClipKeepWorld(clips, child.id, parent.id, 3.25);
  assert.ok(linked);
  const after = resolveWorldTransform(linked!.find((item) => item.id === child.id)!, linked!, 3.25);
  for (const key of ['x','y','z','scale','rotation','rotationX','rotationY','opacity'] as const) assert.ok(Math.abs(before[key] - after[key]) < 0.001, `world ${key}`);
  const moved = linked!.map((item) => item.id === parent.id ? { ...item, transform: { ...item.transform, x: item.transform.x + 20 } } : item);
  const movedWorld = resolveWorldTransform(moved.find((item) => item.id === child.id)!, moved, 3.25);
  assert.notEqual(movedWorld.x, after.x);
  const unparented = reparentClipKeepWorld(moved, child.id, null, 3.25);
  assert.ok(unparented);
  const unparentedWorld = resolveWorldTransform(unparented!.find((item) => item.id === child.id)!, unparented!, 3.25);
  for (const key of ['x','y','z','scale','rotation','rotationX','rotationY','opacity'] as const) assert.ok(Math.abs(movedWorld[key] - unparentedWorld[key]) < 0.001, `unparent ${key}`);
});

test('Pick Whip rejects circular property dependencies', () => {
  const source = makeClip({ id: 'whip-source', propertyLinks: { rotation: { sourceClipId: 'whip-target', sourceProperty: 'opacity' } } });
  const target = makeClip({ id: 'whip-target' });
  const clips = [source, target];
  assert.equal(wouldCreatePropertyLinkCycle(clips, target.id, 'opacity', { sourceClipId: source.id, sourceProperty: 'rotation', expression: 'source' }), true);
  assert.equal(wouldCreatePropertyLinkCycle(clips, target.id, 'x', { sourceClipId: source.id, sourceProperty: 'rotation', expression: 'source' }), false);
});

test('Pick Whip evaluates linked properties and Null master slider arithmetic', () => {
  const source = makeClip({ id: 'whip-source', transform: { x: 0, y: 0, z: 0, scale: 100, rotation: 36, rotationX: 0, rotationY: 0, opacity: 100 }, controllerSliders: [{ id: 'master-1', name: 'Master Amount', value: 25, min: 0, max: 100 }] });
  const target = makeClip({ id: 'whip-target', transform: { x: 8, y: 0, z: 0, scale: 100, rotation: 4, rotationX: 0, rotationY: 0, opacity: 100 }, propertyLinks: {
    rotation: { sourceClipId: source.id, sourceProperty: 'rotation', expression: 'source * 2 + value' },
    x: { sourceClipId: source.id, sourceProperty: 'controller:master-1', expression: 'source * 3' },
  } });
  const evaluated = evaluateClipTransform(target, 3, [source, target]);
  assert.equal(evaluated.rotation, 76);
  assert.equal(evaluated.x, 75);
});

test('affine Matrix4 composes independent axis scales and retains shear without lossy decomposition', () => {
  const parentMatrix = matrix4FromTransform({
    x: 25, y: -10, z: 40, scale: 100, scaleX: 220, scaleY: 65, scaleZ: 140,
    rotation: 0, rotationX: 0, rotationY: 0, opacity: 100,
  });
  const childMatrix = matrix4FromTransform({
    x: 0, y: 0, z: 0, scale: 100, rotation: 37, rotationX: 0, rotationY: 0, opacity: 100,
  });
  const combined = multiplyMatrix4(parentMatrix, childMatrix);
  const inverse = invertMatrix4(combined);
  assert.ok(inverse);
  const identity = multiplyMatrix4(combined, inverse!);
  identityMatrix4().forEach((value, index) => assert.ok(Math.abs(value - identity[index]) < 1e-8));
  // A rotated non-uniform child basis under non-uniform parent scaling contains an off-diagonal shear term.
  const xAxis = { x: combined[0], y: combined[1] };
  const yAxis = { x: combined[4], y: combined[5] };
  const normalizedDot = (xAxis.x * yAxis.x + xAxis.y * yAxis.y) /
    (Math.hypot(xAxis.x, xAxis.y) * Math.hypot(yAxis.x, yAxis.y));
  assert.ok(Math.abs(normalizedDot) > 0.01);
});

test('affine reparenting preserves all 16 world-matrix elements, shear and axis scale', () => {
  const parent = makeClip({
    id: 'affine-parent', kind: 'null',
    transform: { x: 80, y: -40, z: 20, scale: 100, scaleX: 220, scaleY: 70, scaleZ: 140, rotation: 15, rotationX: 0, rotationY: 0, opacity: 65 },
  });
  const child = makeClip({
    id: 'affine-child', start: 0, duration: 8,
    transform: { x: 45, y: 30, z: 5, scale: 100, scaleX: 120, scaleY: 85, scaleZ: 110, rotation: 43, rotationX: 0, rotationY: 0, opacity: 75 },
  });
  const before = resolveWorldTransform(child, [parent, child], 2);
  const linked = reparentClipKeepWorld([parent, child], child.id, parent.id, 2);
  assert.ok(linked);
  const after = resolveWorldTransform(linked!.find((clip) => clip.id === child.id)!, linked!, 2);
  assert.equal(after.matrix.length, 16);
  before.matrix.forEach((value, index) => assert.ok(Math.abs(value - after.matrix[index]) < 1e-6, 'matrix element ' + index));
  assert.ok(Math.abs(after.opacity - before.opacity) < 1e-6);
  assert.ok(Math.abs(after.scaleX - before.scaleX) < 1e-6);
  assert.ok(Math.abs(after.scaleY - before.scaleY) < 1e-6);
  assert.ok(Math.abs(after.shearXY - before.shearXY) < 1e-6);
});

test('AE-style expression interpreter evaluates JavaScript statements, functions and loop control', () => {
  const result = evaluateExpression(
    'var sum = 0; for (var i = 0; i < 5; i++) { if (i === 3) continue; sum += i; } return sum;',
    { time: 1, localTime: 1, duration: 4, value: 0 }
  );
  assert.equal(result, 7);
  assert.equal(evaluateExpression('function twice(n) { return n * 2; } return twice(21);', {
    time: 1, localTime: 1, duration: 4, value: 0,
  }), 42);
});

test('AE expression property API exposes thisComp layers and thisLayer transform values', () => {
  const target = makeClip({
    id: 'expression-target', name: 'Expression Target',
    transform: { x: 37, y: 19, z: 0, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100 },
  });
  const result = evaluateExpression(
    'return thisComp.layer("Expression Target").transform.position[0] + thisLayer.transform.position[1];',
    { time: 1, localTime: 1, duration: 4, value: 0, clip: target, allClips: [target] }
  );
  assert.equal(result, 56);
});

test('expression layer proxies read renderer-sampled animated transforms and effect values', () => {
  const target = makeClip({ id: 'expression-host-target', name: 'Target' });
  const source = makeClip({
    id: 'expression-host-source',
    name: 'Animated Source',
    effects: [{
      id: 'fx-host-sample', type: 'blur', name: 'Glow', enabled: true,
      params: { radius: 4 },
      keyframes: { radius: [
        { id: 'fx-host-a', time: 0, value: 0, easing: 'linear' },
        { id: 'fx-host-b', time: 2, value: 40, easing: 'linear' },
      ] },
    } as any],
  });
  const result = evaluateExpression(
    'var source = thisComp.layer("Animated Source"); return source.transform.position[0] + source.effect("Glow")("radius").value + source.effect("Glow")("radius").valueAtTime(0.5);',
    {
      time: 1, localTime: 1, duration: 4, value: 0,
      clip: target, allClips: [target, source],
      host: {
        sampleLayerProperty: (clipId, property, sampleTime) =>
          clipId === source.id && property === 'x' ? 28 + sampleTime : undefined,
        sampleEffectProperty: (clipId, effectId, parameter, sampleTime) =>
          clipId === source.id && effectId === 'fx-host-sample' && parameter === 'radius'
            ? sampleTime * 20
            : undefined,
      },
    }
  );
  assert.equal(result, 59);
});

test('Pick Whip expressions inherit layer, spatial and composition runtime APIs', () => {
  const driver = makeClip({
    id: 'pickwhip-driver', name: 'Driver',
    transform: { x: 7, y: 3, z: 0, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100 },
  });
  const follower = makeClip({
    id: 'pickwhip-follower',
    propertyLinks: {
      x: {
        sourceClipId: driver.id,
        sourceProperty: 'x',
        expression: 'source + thisComp.layer("Driver").transform.position[0] + thisLayer.toComp([0, 0, 0])[0]',
        enabled: true,
      },
    } as any,
  });
  const transform = evaluateClipTransform(follower, 1, [follower, driver], new Set(), undefined, {
    toComp: (_clipId, _point) => [100, 0, 0],
  });
  assert.equal(transform.x, 114);
});

test('AE-style spatial helpers round-trip a 3D point and unsafe object escape hatches are blocked', () => {
  const result = evaluateExpression(
    'var p = thisLayer.toWorld([10, 20, 30]); var q = thisLayer.fromWorld(p); return q[0] + q[1] + q[2];',
    {
      time: 1, localTime: 1, duration: 4, value: 0,
      clip: makeClip({ id: 'spatial-expression' }),
      toWorld: (_id, point) => [point[0] + 100, point[1] - 40, point[2] + 5],
      fromWorld: (_id, point) => [point[0] - 100, point[1] + 40, point[2] - 5],
    }
  );
  assert.equal(result, 60);
  assert.equal(evaluateExpression('return thisLayer.constructor.constructor("return process")();', {
    time: 1, localTime: 1, duration: 4, value: 23, clip: makeClip(),
  }), 23);
});

test('local shear XY/XZ/YZ values survive affine matrix round-trip and compose in hierarchy', () => {
  const clip = makeClip({
    id: 'shear-layer',
    is3D: true,
    transform: {
      x: 0, y: 0, z: 0, scale: 100, scaleX: 180, scaleY: 85, scaleZ: 120,
      shearXY: 0.35, shearXZ: -0.12, shearYZ: 0.22,
      rotation: 11, rotationX: 7, rotationY: -13, opacity: 100,
    },
  });
  const world = resolveWorldTransform(clip, [clip], 1);
  assert.ok(Math.abs(world.shearXY - 0.35) < 1e-6);
  assert.ok(Math.abs(world.shearXZ + 0.12) < 1e-6);
  assert.ok(Math.abs(world.shearYZ - 0.22) < 1e-6);
  const reparented = reparentClipKeepWorld([clip], clip.id, null, 1);
  assert.ok(reparented);
});

test('AE effect group/property API reads named effect controls and samples keyed parameters', () => {
  const clip = makeClip({
    id: 'expression-effects',
    effects: [{
      id: 'fx-1', type: 'plugin:kinetix-optics/glow', name: 'Glow', enabled: true,
      params: { intensity: 45, threshold: 60 },
      keyframes: {
        intensity: [
          { id: 'fx-k1', time: 0, value: 20, easing: 'linear' },
          { id: 'fx-k2', time: 2, value: 80, easing: 'linear' },
        ],
      },
    } as any],
  });
  const value = evaluateExpression(
    'return thisLayer.effect("Glow")("intensity").value + thisLayer.effect("Glow").numProperties;',
    {
      time: 1, localTime: 1, duration: 4, value: 0, clip, allClips: [clip],
      sampleEffectProperty: (_clipId, _effectId, parameter, time) =>
        parameter === 'intensity' ? 20 + time * 30 : 60,
    }
  );
  assert.equal(value, 52);
});


test('Footage source object exposes source dimensions, timing and media flags to expressions', () => {
  const image = makeClip({
    id: 'source-image', kind: 'image',
    sourceInfo: {
      name: 'Reference Plate', width: 2048, height: 1024, duration: 1,
      frameRate: 24, pixelAspect: 1, displayStartTime: 0,
      hasVideo: true, hasAudio: false, sourceType: 'still',
    },
  });
  const result = evaluateExpression(
    'return thisLayer.source.width + thisLayer.source.height + thisLayer.source.frameRate;',
    { time: 0, localTime: 0, duration: 1, value: 0, clip: image, allClips: [image] }
  );
  assert.equal(result, 3096);
});

test('renderer-backed expression sample runtime supports nested layers and releases budgets safely', () => {
  const runtime = createExpressionSampleRuntime(4, 8);
  const releaseA = enterExpressionSample(runtime, 'Layer A');
  assert.ok(releaseA);
  const releaseB = enterExpressionSample(runtime, 'Layer B');
  assert.ok(releaseB);
  const releaseC = enterExpressionSample(runtime, 'Layer C');
  assert.ok(releaseC);
  assert.equal(runtime.depth, 3);
  assert.deepEqual([...runtime.active], ['Layer A', 'Layer B', 'Layer C']);
  releaseC();
  releaseB();
  releaseA();
  assert.equal(runtime.depth, 0);
  assert.equal(runtime.active.size, 0);
});

test('renderer-backed expression sample runtime detects recursive layer cycles', () => {
  const runtime = createExpressionSampleRuntime(8, 64);
  const releaseA = enterExpressionSample(runtime, 'Layer A');
  const releaseB = enterExpressionSample(runtime, 'Layer B');
  const releaseC = enterExpressionSample(runtime, 'Layer C');
  assert.ok(releaseA && releaseB && releaseC);
  assert.equal(enterExpressionSample(runtime, 'Layer A'), null, 'A -> B -> C -> A must be blocked');
  assert.equal(enterExpressionSample(runtime, 'Layer C'), null, 'self sampling must be blocked');
  releaseC();
  releaseB();
  releaseA();
  assert.equal(runtime.depth, 0);
});

test('renderer-backed expression sample runtime enforces depth and total-request budgets', () => {
  const runtime = createExpressionSampleRuntime(2, 3);
  const releaseA = enterExpressionSample(runtime, 'Layer A');
  const releaseB = enterExpressionSample(runtime, 'Layer B');
  assert.ok(releaseA && releaseB);
  assert.equal(enterExpressionSample(runtime, 'Layer C'), null, 'maximum recursion depth must be bounded');
  releaseB();
  const releaseC = enterExpressionSample(runtime, 'Layer C');
  assert.ok(releaseC);
  releaseC();
  releaseA();
  assert.equal(enterExpressionSample(runtime, 'Layer D'), null, 'total requests must be bounded per composition render');
});

test('sampleImage expression returns normalized pixel averages from the registered media sampler', () => {
  const image = makeClip({ id: 'sample-image', kind: 'image', src: 'plate.png' });
  const result = evaluateExpressionValue(
    'return thisLayer.sampleImage([120, 45], [2, 2], false);',
    {
      time: 0.5, localTime: 0.5, duration: 1, value: 0, clip: image, allClips: [image],
      host: {
        sampleImage: (clipId, point, radius, postEffect, time) => {
          assert.equal(clipId, image.id);
          assert.deepEqual(point, [120, 45]);
          assert.deepEqual(radius, [2, 2]);
          assert.equal(postEffect, false);
          assert.equal(time, 0.5);
          return [0.25, 0.5, 0.75, 1];
        },
      },
    }
  );
  assert.deepEqual(result, [0.25, 0.5, 0.75, 1]);
});

test('sampleImage delegates to the full renderer-backed layer sampler before source fallback', () => {
  const caller = makeClip({ id: 'sample-render-caller', name: 'Caller' });
  const target = makeClip({ id: 'sample-render-target', name: 'Rendered Target', kind: 'shape' });
  const result = evaluateExpression(
    'return thisComp.layer("Rendered Target").sampleImage([18, 26], [3, 4], true, 1.25);',
    {
      time: 1, localTime: 1, duration: 4, value: 0,
      clip: caller, allClips: [caller, target],
      host: {
        sampleRenderedLayerImage: (clipId, point, radius, postEffect, sampleTime) => {
          assert.equal(clipId, target.id);
          assert.deepEqual(point, [18, 26]);
          assert.deepEqual(radius, [3, 4]);
          assert.equal(postEffect, true);
          assert.equal(sampleTime, 1.25);
          return [0.1, 0.2, 0.3, 0.4];
        },
        sampleImage: () => { throw new Error('Source-only fallback must not run when the rendered sampler exists.'); },
      },
    }
  );
  assert.deepEqual(result, [0.1, 0.2, 0.3, 0.4]);
});

test('sampleImageAsync awaits the full renderer-backed sample frame', async () => {
  const caller = makeClip({ id: 'async-sample-caller', name: 'Async Caller' });
  const target = makeClip({ id: 'async-sample-target', name: 'Async Target', kind: 'text' });
  const result = await evaluateExpressionAsync(
    'return await thisComp.layer("Async Target").sampleImageAsync([8, 12], [1, 2], true, 2);',
    {
      time: 1, localTime: 1, duration: 4, value: 0,
      clip: caller, allClips: [caller, target],
      host: {
        sampleRenderedLayerImageAsync: async (clipId, point, radius, postEffect, sampleTime) => {
          assert.equal(clipId, target.id);
          assert.deepEqual(point, [8, 12]);
          assert.deepEqual(radius, [1, 2]);
          assert.equal(postEffect, true);
          assert.equal(sampleTime, 2);
          return [0.4, 0.3, 0.2, 1];
        },
        sampleImageAsync: async () => { throw new Error('Source-only async fallback must not run.'); },
      },
    }
  );
  assert.deepEqual(result, [0.4, 0.3, 0.2, 1]);
});

test('TextDocument expressions can create, edit and return a complete source-text document', () => {
  const clip = makeClip({ id: 'text-document', kind: 'text' });
  const result = evaluateExpressionValue(
    'var doc = createTextDocument("Kinetix Studio"); doc.fontSize = 84; doc.tracking = 2; return doc;',
    { time: 0, localTime: 0, duration: 4, value: 0, clip, textDocument: undefined }
  );
  assert.equal(result.text, 'Kinetix Studio');
  assert.equal(result.fontSize, 84);
  assert.equal(result.tracking, 2);
  assert.ok(Array.isArray(result.characterStyles));
  assert.ok(Array.isArray(result.paragraphStyles));
});

test('Text Source Text API exposes the document and character/paragraph ranges', () => {
  const clip = makeClip({
    id: 'text-source-api',
    kind: 'text',
    textProps: {
      text: 'TEXT', fontSize: 48, color: '#FFFFFF', fontWeight: 700,
      letterSpacing: 0, align: 'left',
    },
  });
  const result = evaluateExpression(
    'return thisLayer.text.sourceText.text.length + thisLayer.text.characterRange(0, 4).length;',
    { time: 0, localTime: 0, duration: 4, value: 0, clip }
  );
  assert.equal(result, 8);
});

test('TextDocument expression accessors expose character and paragraph style ranges safely', () => {
  const clip = makeClip({
    id: 'text-style-accessors',
    kind: 'text',
    textProps: {
      text: 'Kinetix Editor', fontSize: 48, color: '#FFFFFF', fontWeight: 700,
      letterSpacing: 0, align: 'left',
      document: {
        text: 'Kinetix Editor', fontFamily: 'Inter', fontSize: 48, fontWeight: 700,
        fillColor: '#FFFFFF', strokeColor: '#000000', strokeWidth: 0, tracking: 0,
        leading: 58, justification: 'left', baselineShift: 0, fauxBold: false,
        fauxItalic: false, applyFill: true, applyStroke: false, boxText: false,
        boxWidth: 0, boxHeight: 0,
        characterStyles: [{ start: 0, end: 7, style: { fontSize: 72, fauxBold: true } }],
        paragraphStyles: [{ start: 0, end: 14, justification: 'center', leading: 64 }],
      },
    },
  });
  const result = evaluateExpression(
    'var sourceText = thisLayer.text.sourceText; return sourceText.getStyleAt(2).fontSize + sourceText.getParagraphStyleAt(2).leading + sourceText.toString().length;',
    { time: 0, localTime: 0, duration: 4, value: 0, clip }
  );
  assert.equal(result, 150);
});

test('async expressions await media sampling and declared async functions inside the sandbox', async () => {
  const clip = makeClip({ id: 'async-expression-source', kind: 'video', src: 'clip.mp4' });
  const result = await evaluateExpressionAsync(
    'async function readPixel() { const rgba = await thisLayer.sampleImageAsync([24, 10], [1, 1], false); return rgba[0] * 200; } return await readPixel();',
    {
      time: 1, localTime: 1, duration: 4, value: 0, clip,
      host: {
        sampleImageAsync: async () => [0.5, 0.25, 0.1, 1],
      },
    }
  );
  assert.equal(result, 100);
  assert.equal(validateAsyncExpressionSyntax('const pixel = await sampleImageAsync([0, 0]); return pixel[0];'), true);
  assert.equal(validateExpressionSyntax('await sampleImageAsync([0, 0])'), false);
});

test('perspective toComp/fromComp expression host round-trips 3D layer plane coordinates', () => {
  const clip = makeClip({ id: 'perspective-expression', is3D: true });
  const matrix = identityMatrix4();
  const result = evaluateExpression(
    'var compPoint = thisLayer.toComp([32, 48, 0]); var localPoint = thisLayer.fromComp(compPoint); return localPoint[0] + localPoint[1];',
    {
      time: 1, localTime: 1, duration: 4, value: 0, clip,
      host: {
        toComp: (_id, point) => [point[0] * 2 + 640, point[1] * 2 + 360, 900],
        fromComp: (_id, point) => [(point[0] - 640) / 2, (point[1] - 360) / 2, 0],
      },
    }
  );
  assert.equal(result, 80);
  assert.equal(matrix.length, 16);
});

test('nested AE effect-property values and valueAtTime sample animated renderer values', () => {
  const clip = makeClip({
    id: 'nested-effect-animated',
    effects: [{
      id: 'nested-animated-fx', type: 'plugin:kinetix-optics/glow', name: 'Glow', enabled: true,
      params: {},
      propertyGroups: [{
        id: 'nested-settings', name: 'Glow Settings', enabled: true,
        properties: [{
          id: 'nested-radius', name: 'Radius', value: 4, enabled: true,
          keyframes: [
            { id: 'nested-k1', time: 0, value: 10, easing: 'linear' },
            { id: 'nested-k2', time: 2, value: 50, easing: 'linear' },
          ],
        }],
        groups: [],
      }],
    }],
  });
  const result = evaluateExpression(
    'var radius = thisLayer.effect("Glow")("Glow Settings")("Radius"); return radius.value + radius.valueAtTime(0.5);',
    {
      time: 1, localTime: 1, duration: 4, value: 0, clip,
      host: {
        sampleNestedEffectProperty: (clipId, effectId, propertyId, time) =>
          clipId === clip.id && effectId === 'nested-animated-fx' && propertyId === 'nested-radius'
            ? 10 + time * 20
            : undefined,
      },
    }
  );
  assert.equal(result, 50);
});

test('nested AE-style effect property groups can be addressed by name and index', () => {
  const clip = makeClip({
    id: 'nested-effect-properties',
    effects: [{
      id: 'nested-fx', type: 'plugin:kinetix-optics/glow', name: 'Glow', enabled: true,
      params: {},
      propertyGroups: [{
        id: 'glow-settings', name: 'Glow Settings', matchName: 'ADBE Glow-0001', enabled: true,
        properties: [
          { id: 'threshold', name: 'Threshold', matchName: 'ADBE Glow-0002', value: 38, enabled: true },
          { id: 'radius', name: 'Radius', matchName: 'ADBE Glow-0003', value: 62, enabled: true },
        ],
        groups: [],
      }],
    }],
  });
  const result = evaluateExpression(
    'return thisLayer.effect("Glow")("Glow Settings")("Radius").value;',
    { time: 0, localTime: 0, duration: 4, value: 0, clip }
  );
  assert.equal(result, 62);
});
