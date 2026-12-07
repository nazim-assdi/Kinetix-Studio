import assert from 'node:assert/strict';
import test from 'node:test';
import type { TimelineClip } from '../types/editor';
import {
  isLayerEnabled,
  isLayerLocked,
  shouldPlayAudioLayer,
  shouldRenderVisualLayer,
  shouldUseCameraLayer,
  shouldUseLightLayer,
} from './layerSwitches';

function layer(id: string, kind: TimelineClip['kind'], patch: Partial<TimelineClip> = {}): TimelineClip {
  return {
    id, assetId: id, trackId: 'V1', name: id, kind,
    start: 0, duration: 4, sourceIn: 0, src: kind === 'audio' || kind === 'video' ? `file:///${id}` : undefined,
    is3D: false, blendMode: 'normal',
    transform: { x: 0, y: 0, z: 0, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100 },
    keyframes: {}, effects: [], volume: 100, fadeIn: 0, fadeOut: 0, colorLabel: '#fff',
    ...patch,
  };
}

test('layer switches preserve legacy defaults and lock state', () => {
  const clip = layer('title', 'text');
  assert.equal(isLayerEnabled(clip), true);
  assert.equal(isLayerLocked(clip), false);
  assert.equal(isLayerEnabled({ ...clip, enabled: false }), false);
  assert.equal(isLayerLocked({ ...clip, locked: true }), true);
});

test('visual solo isolates renderable layers without hiding camera and light controllers', () => {
  const title = layer('title', 'text');
  const shape = layer('shape', 'shape', { solo: true });
  const camera = layer('camera', 'camera');
  const light = layer('light', 'light');
  const clips = [title, shape, camera, light];
  assert.equal(shouldRenderVisualLayer(title, clips), false);
  assert.equal(shouldRenderVisualLayer(shape, clips), true);
  assert.equal(shouldPlayAudioLayer(layer('music', 'audio'), clips), false);
  assert.equal(shouldRenderVisualLayer(camera, clips), false);
  assert.equal(shouldUseCameraLayer(camera, clips), true);
  assert.equal(shouldUseLightLayer(light, clips), true);
});

test('audio solo is independent of visual solo and excludes disabled layers', () => {
  const music = layer('music', 'audio');
  const voice = layer('voice', 'audio', { solo: true });
  const video = layer('video', 'video');
  const mutedLayer = layer('muted', 'audio', { enabled: false });
  const clips = [music, voice, video, mutedLayer];
  assert.equal(shouldPlayAudioLayer(music, clips), false);
  assert.equal(shouldPlayAudioLayer(voice, clips), true);
  assert.equal(shouldPlayAudioLayer(video, clips), false);
  assert.equal(shouldPlayAudioLayer(mutedLayer, clips), false);
});

test('camera and light solo switches isolate only their own controller family', () => {
  const firstCamera = layer('cameraA', 'camera');
  const secondCamera = layer('cameraB', 'camera', { solo: true });
  const firstLight = layer('lightA', 'light');
  const secondLight = layer('lightB', 'light');
  const clips = [firstCamera, secondCamera, firstLight, secondLight];
  assert.equal(shouldUseCameraLayer(firstCamera, clips), false);
  assert.equal(shouldUseCameraLayer(secondCamera, clips), true);
  assert.equal(shouldUseLightLayer(firstLight, clips), true);
  assert.equal(shouldUseLightLayer(secondLight, clips), true);
});

test('solo isolates across visual and audio content layers like a compositing timeline', () => {
  const title = layer('title', 'text', { solo: true });
  const music = layer('music', 'audio');
  const video = layer('video', 'video');
  const clips = [title, music, video];
  assert.equal(shouldRenderVisualLayer(title, clips), true);
  assert.equal(shouldRenderVisualLayer(video, clips), false);
  assert.equal(shouldPlayAudioLayer(music, clips), false);
});

test('audio layer solo also recognises built-in synth clips without source files', () => {
  const synth = layer('synth', 'audio', { src: undefined, synthPreset: 'ambient-pulse' });
  const otherSynth = layer('other-synth', 'audio', { src: undefined, synthPreset: 'percussion-drive', solo: true });
  const clips = [synth, otherSynth];
  assert.equal(shouldPlayAudioLayer(synth, clips), false);
  assert.equal(shouldPlayAudioLayer(otherSynth, clips), true);
});
