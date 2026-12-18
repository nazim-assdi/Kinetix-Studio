import assert from 'node:assert/strict';
import { test } from 'node:test';
import { updateEffectParamValue } from './effectKeyframes';
import type { EffectItem } from '../types/editor';

function createEffect(): EffectItem {
  return {
    id: 'fx_test_blur',
    type: 'blur',
    name: 'Gaussian Blur',
    enabled: true,
    params: { radius: 8, quality: 2 },
  };
}

test('effect inspector edits update a base parameter without mutating the source effect', () => {
  const source = createEffect();
  const updated = updateEffectParamValue(source, 'radius', 0, 24);

  assert.notEqual(updated, source);
  assert.equal(updated.params.radius, 24);
  assert.equal(updated.params.quality, 2);
  assert.equal(source.params.radius, 8);
});

test('effect inspector edits write a keyframe at the current clip-local time when animated', () => {
  const source: EffectItem = {
    ...createEffect(),
    keyframes: {
      radius: [
        { id: 'kf-start', time: 0, value: 4, easing: 'linear' },
        { id: 'kf-end', time: 2, value: 20, easing: 'linear' },
      ],
    },
  };

  const updated = updateEffectParamValue(source, 'radius', 1, 36);
  assert.notEqual(updated, source);
  assert.equal(updated.params.radius, 8);
  assert.equal(updated.keyframes?.radius?.find((frame) => Math.abs(frame.time - 1) < 0.0005)?.value, 36);
  assert.equal(source.keyframes?.radius?.some((frame) => frame.time === 1), false);
});

test('effect inspector updates a nearby frame instead of creating a duplicate keyframe', () => {
  const source: EffectItem = {
    ...createEffect(),
    keyframes: {
      radius: [
        { id: 'kf-near', time: 1.0003, value: 12, easing: 'linear' },
      ],
    },
  };

  const updated = updateEffectParamValue(source, 'radius', 1, 24);
  assert.equal(updated.keyframes?.radius?.length, 1);
  assert.equal(updated.keyframes?.radius?.[0].id, 'kf-near');
  assert.equal(updated.keyframes?.radius?.[0].value, 24);
  assert.equal(source.keyframes?.radius?.[0].value, 12);
});

test('effect inspector ignores non-finite and unknown parameter edits', () => {
  const source = createEffect();
  assert.equal(updateEffectParamValue(source, 'radius', 0, Number.NaN), source);
  assert.equal(updateEffectParamValue(source, 'notAParameter', 0, 10), source);
});
