import test from 'node:test';
import assert from 'node:assert/strict';
import type { MotionPresetItem, TimelineTransitionDirection, TimelineTransitionStyle } from '../types/editor';
import { MEGA_CATALOG } from '../data/megaCatalog';
import { EFFECT_LIBRARY } from './timelineOps';
import { createTimelineTransition } from './transitions';

function preset(overrides: Partial<MotionPresetItem> = {}): MotionPresetItem {
  return {
    id: 'test-transition',
    name: 'Test Transition',
    vendor: 'FX',
    category: 'Transition',
    description: 'A transition for deterministic engine tests.',
    accentColor: '#A78BFA',
    ...overrides,
  };
}

test('all native edit-point transition styles can be selected explicitly', () => {
  const styles: TimelineTransitionStyle[] = [
    'cross-dissolve', 'dip-black', 'dip-white', 'wipe', 'push', 'zoom',
    'whip', 'spin', 'glitch', 'flash', 'film-burn', 'blur-dissolve',
    'iris', 'radial', 'tile-shatter',
  ];
  for (const style of styles) {
    assert.equal(createTimelineTransition(preset({ transitionStyle: style }), 30).style, style, style);
  }
});

test('all nine transition directions are preserved instead of collapsed to cardinal directions', () => {
  const directions: TimelineTransitionDirection[] = [
    'left', 'right', 'up', 'down', 'top-left', 'top-right',
    'bottom-left', 'bottom-right', 'center',
  ];
  for (const direction of directions) {
    const transition = createTimelineTransition(preset({
      motionVariant: { direction, duration: 0.6, intensity: 1 },
    }), 30);
    assert.equal(transition.direction, direction, direction);
  }
});

test('legacy After Effects / motion preset IDs map to their intended transition renderers', () => {
  const cases: Array<[string, TimelineTransitionStyle]> = [
    ['whip_pan_transition', 'whip'],
    ['zoom_punch_transition', 'zoom'],
    ['glitch_flicker_in', 'glitch'],
    ['film_burn_flash', 'flash'],
    ['flip_3d_in', 'card-flip-3d'],
    ['kinetic_scale_drop', 'push'],
  ];
  for (const [basePresetId, style] of cases) {
    assert.equal(createTimelineTransition(preset({ basePresetId }), 24).style, style, basePresetId);
  }
});

test('legacy 3D card preset now maps to perspective card-flip rather than planar spin', () => {
  const transition = createTimelineTransition(preset({ basePresetId: 'flip_3d_in' }), 30);
  assert.equal(transition.style, 'card-flip-3d');
});

test('transition timing and intensity are bounded for safe edit-point rendering', () => {
  const minimum = createTimelineTransition(preset({
    motionVariant: { duration: 0, intensity: 0, direction: 'left' },
  }), 25);
  assert.equal(minimum.duration, 2 / 25);
  assert.equal(minimum.intensity, 0.5);

  const maximum = createTimelineTransition(preset({
    motionVariant: { duration: 900, intensity: 9, direction: 'right' },
  }), 25);
  assert.equal(maximum.duration, 3.5);
  assert.equal(maximum.intensity, 1.8);

  const invalid = createTimelineTransition(preset({
    motionVariant: { duration: Number.NaN, intensity: Number.NaN, direction: 'left' },
  }), Number.NaN);
  assert.equal(invalid.duration, 0.75);
  assert.equal(invalid.intensity, 1);
});

test('transition library contains 468 generated direction/timing/style variants', () => {
  const items = MEGA_CATALOG.filter((item) => item.id.startsWith('mega_tr_'));
  assert.equal(items.length, 468);
  assert.ok(items.every((item) => item.category === 'Transition' && item.transitionStyle));
  assert.equal(new Set(items.map((item) => item.transitionStyle)).size, 13);
  assert.equal(new Set(items.map((item) => item.motionVariant?.direction)).size, 9);
  assert.ok(MEGA_CATALOG.filter((item) => item.category === 'Transition').length >= items.length);
});

test('every shader-look preset points to a registered effect and uses real numeric parameters', () => {
  const definitions = new Map(EFFECT_LIBRARY.map((effect) => [effect.type, effect]));
  const items = MEGA_CATALOG.filter((item) => item.category === 'Effects');
  assert.ok(items.length > 0);
  for (const item of items) {
    assert.ok(item.effectType, item.name + ' has an effect type');
    const definition = definitions.get(item.effectType!);
    assert.ok(definition, item.name + ' references a registered effect');
    for (const [key, value] of Object.entries(item.effectParams ?? {})) {
      assert.ok(key in definition!.defaultParams, item.name + ' has known parameter ' + key);
      assert.ok(Number.isFinite(value), item.name + ' has finite parameter ' + key);
    }
  }
});
