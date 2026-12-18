import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MEGA_CATALOG } from './megaCatalog';
import { applyMotionPresetToClip, MOTION_PRESET_PACKS } from './motionPresets';
import { createKinetixPresetPack, parseKinetixPresetPack } from '../engine/presetPacks';
import type { TimelineClip } from '../types/editor';

const NEW_MOTION_IDS = [
  'fade_lift_in',
  'zoom_reveal',
  'spin_reveal',
  'flip_x_reveal',
  'rubber_pop',
  'tilt_settle',
] as const;

function makeClip(): TimelineClip {
  return {
    id: 'test-clip',
    name: 'Test clip',
    kind: 'image',
    trackId: 'video-1',
    assetId: 'asset-1',
    start: 0,
    duration: 2,
    transform: {
      x: 24,
      y: -12,
      z: 0,
      scale: 100,
      rotation: 7,
      rotationX: 4,
      rotationY: 0,
      opacity: 80,
    },
    keyframes: {},
    effects: [],
  } as unknown as TimelineClip;
}

test('Kinu FX includes six new original entrance animation presets', () => {
  for (const id of NEW_MOTION_IDS) {
    const preset = MOTION_PRESET_PACKS.find((item) => item.id === id);
    assert.ok(preset, 'Missing motion preset: ' + id);
    assert.equal(preset.category, 'Animation');
  }
});

test('each new entrance preset creates valid keyframes within the clip duration', () => {
  for (const id of NEW_MOTION_IDS) {
    const clip = makeClip();
    const result = applyMotionPresetToClip(clip, id);
    const keyframeGroups = Object.values(result.keyframes).filter((frames) => Array.isArray(frames));
    assert.ok(keyframeGroups.some((frames) => (frames?.length ?? 0) >= 2), id + ' should create keyframes');
    for (const frames of keyframeGroups) {
      const times = (frames ?? []).map((frame) => frame.time);
      assert.deepEqual(times, [...times].sort((a, b) => a - b), id + ' keyframes must be chronological');
      assert.ok(times.every((time) => Number.isFinite(time) && time >= 0 && time <= clip.duration), id + ' keyframes must stay inside the clip');
    }
    if (id === 'flip_x_reveal') assert.equal(result.is3D, true);
  }
});

test('the expanded Kinu FX catalog exposes directional, duration and easing variants', () => {
  const generated = MEGA_CATALOG.filter((item) => NEW_MOTION_IDS.includes(item.basePresetId as typeof NEW_MOTION_IDS[number]));
  assert.equal(generated.length, NEW_MOTION_IDS.length * 5 * 7 * 8);
  assert.equal(new Set(generated.map((item) => item.id)).size, generated.length);
  assert.ok(generated.some((item) => item.motionVariant?.direction === 'top-left'));
  assert.ok(generated.some((item) => item.motionVariant?.easing === 'bezier'));
});

test('native Kinetix packs can export and re-import the new Kinu FX motion families', () => {
  const presets = NEW_MOTION_IDS.map((id) => ({
    id,
    name: MOTION_PRESET_PACKS.find((item) => item.id === id)!.name,
    vendor: 'FX' as const,
    category: 'Animation' as const,
    description: 'Kinu FX original motion preset.',
    accentColor: '#60A5FA',
    basePresetId: id,
    motionVariant: { direction: 'left' as const, duration: 0.8, intensity: 1, easing: 'ease-out' as const },
  }));
  const exported = createKinetixPresetPack('Kinu FX Motion Set', presets);
  const imported = parseKinetixPresetPack(JSON.stringify(exported));
  assert.equal(imported.presets.length, NEW_MOTION_IDS.length);
  assert.deepEqual(imported.presets.map((item) => item.basePresetId), [...NEW_MOTION_IDS]);
});
