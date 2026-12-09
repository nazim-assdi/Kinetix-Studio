import test from 'node:test';
import assert from 'node:assert/strict';
import { getRealtimeEffectPreviewSize, getRealtimePlaybackScale } from './realtimePreview';

test('single-effect playback preview is capped at 960x540 without upscaling', () => {
  assert.deepEqual(getRealtimeEffectPreviewSize(1920, 1080, 1), {
    width: 960, height: 540, scale: 0.5,
  });
  assert.deepEqual(getRealtimeEffectPreviewSize(640, 360, 1), {
    width: 640, height: 360, scale: 1,
  });
});

test('stacked effects use a smaller 640x360 preview budget', () => {
  assert.deepEqual(getRealtimeEffectPreviewSize(1920, 1080, 2), {
    width: 640, height: 360, scale: 1 / 3,
  });
  assert.deepEqual(getRealtimeEffectPreviewSize(3840, 2160, 4), {
    width: 640, height: 360, scale: 1 / 6,
  });
});

test('realtime effect previews preserve portrait and non-16:9 aspect ratios', () => {
  const portrait = getRealtimeEffectPreviewSize(1080, 1920, 2);
  assert.equal(portrait.width, 203);
  assert.equal(portrait.height, 360);
  const ultrawide = getRealtimeEffectPreviewSize(2560, 1080, 1);
  assert.equal(ultrawide.width, 960);
  assert.equal(ultrawide.height, 405);
});

test('playback scale respects render scale and 960x540 backing budget', () => {
  assert.equal(getRealtimePlaybackScale(1920, 1080), 0.5);
  assert.equal(getRealtimePlaybackScale(3840, 2160), 0.25);
  assert.equal(getRealtimePlaybackScale(1280, 720, 0.4), 0.4);
  assert.equal(getRealtimePlaybackScale(640, 360), 1);
});

test('extreme dimensions keep a positive scale while respecting the height budget', () => {
  const scale = getRealtimePlaybackScale(8192, 8192);
  assert.ok(scale > 0);
  assert.ok(8192 * scale <= 540.01);
});
