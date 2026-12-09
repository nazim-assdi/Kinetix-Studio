import test from 'node:test';
import assert from 'node:assert/strict';
import type { TimelineClip } from '../types/editor';
import { splitClipAtTime, trimClipEdge } from './timelineOps';
import { getClipLocalTime, getClipSourceElapsedTime, getClipSpeedAtLocalTime } from './keyframes';
import { getClipAudioSourceWindow } from '../renderer/offlineAudioRenderer';

function makeClip(overrides: Partial<TimelineClip> = {}): TimelineClip {
  return {
    id: 'reverse-test',
    name: 'Reverse test',
    kind: 'video',
    trackId: 'video-1',
    src: 'test-video.mp4',
    start: 0,
    duration: 4,
    sourceIn: 0,
    speed: 1,
    reversed: false,
    speedRamp: [],
    transform: {
      x: 0, y: 0, z: 0, scale: 100, rotation: 0,
      rotationX: 0, rotationY: 0, opacity: 100,
    },
    keyframes: {},
    effects: [],
    fadeIn: 0,
    fadeOut: 0,
    volume: 100,
    waveform: [],
    ...overrides,
  } as TimelineClip;
}

test('splitting a reversed clip keeps the high-source half on the left and low-source half on the right', () => {
  const clip = makeClip({ reversed: true, sourceIn: 1 });
  const split = splitClipAtTime(clip, 2);
  assert.ok(split);
  const [left, right] = split;

  assert.equal(left.sourceIn, 3);
  assert.equal(right.sourceIn, 1);
  assert.equal(left.duration, 2);
  assert.equal(right.duration, 2);
  assert.equal(left.sourceIn + getClipLocalTime(left, left.start), 5);
  assert.equal(left.sourceIn + getClipLocalTime(left, left.start + left.duration), 3);
  assert.equal(right.sourceIn + getClipLocalTime(right, right.start), 3);
  assert.equal(right.sourceIn + getClipLocalTime(right, right.start + right.duration), 1);
});

test('trimming either edge of a reversed clip preserves the opposite source boundary', () => {
  const original = makeClip({ reversed: true, sourceIn: 1 });

  const trimmedLeft = trimClipEdge(original, 'left', 1);
  assert.equal(trimmedLeft.start, 1);
  assert.equal(trimmedLeft.duration, 3);
  assert.equal(trimmedLeft.sourceIn, 1);
  assert.equal(trimmedLeft.sourceIn + getClipLocalTime(trimmedLeft, trimmedLeft.start), 4);
  assert.equal(trimmedLeft.sourceIn + getClipLocalTime(trimmedLeft, trimmedLeft.start + trimmedLeft.duration), 1);

  const trimmedRight = trimClipEdge(original, 'right', 3);
  assert.equal(trimmedRight.start, 0);
  assert.equal(trimmedRight.duration, 3);
  assert.equal(trimmedRight.sourceIn, 2);
  assert.equal(trimmedRight.sourceIn + getClipLocalTime(trimmedRight, trimmedRight.start), 5);
  assert.equal(trimmedRight.sourceIn + getClipLocalTime(trimmedRight, trimmedRight.start + trimmedRight.duration), 2);
});

test('offline audio export maps a reversed clip to its full source interval, not a 1 ms tail', () => {
  const clip = makeClip({ kind: 'audio', sourceIn: 2, duration: 3, reversed: true });
  const full = getClipAudioSourceWindow(clip, 10, 0, 3);
  assert.deepEqual(full, { sourceOffset: 5, sourceDuration: 3 });

  const partial = getClipAudioSourceWindow(clip, 10, 1, 2.5);
  assert.deepEqual(partial, { sourceOffset: 5.5, sourceDuration: 1.5 });
});

test('offline audio source windows clamp against media bounds for forward and reversed clips', () => {
  const forward = makeClip({ kind: 'audio', sourceIn: 8, duration: 3 });
  assert.deepEqual(
    getClipAudioSourceWindow(forward, 10, 0, 3),
    { sourceOffset: 8, sourceDuration: 2 },
  );

  const reversed = makeClip({ kind: 'audio', sourceIn: 8, duration: 3, reversed: true });
  assert.deepEqual(
    getClipAudioSourceWindow(reversed, 10, 0, 3),
    { sourceOffset: 0, sourceDuration: 2 },
  );
});

test('reversed speed-ramped playback starts from the integrated source-range end', () => {
  const ramped = makeClip({
    duration: 4,
    sourceIn: 1,
    reversed: true,
    speed: 1,
    speedRamp: [
      { id: 'ramp-start', time: 0, speed: 1 },
      { id: 'ramp-mid', time: 2, speed: 2 },
      { id: 'ramp-end', time: 4, speed: 1 },
    ],
  });
  assert.equal(getClipLocalTime(ramped, 0), 6);
  assert.equal(getClipLocalTime(ramped, 2), 3);
  assert.equal(getClipLocalTime(ramped, 4), 0);
});

test('split clips carry speed-ramp boundary speed and integrated source offset', () => {
  const original = makeClip({
    duration: 4,
    sourceIn: 1,
    speed: 1,
    speedRamp: [
      { id: 'ramp-start', time: 0, speed: 1 },
      { id: 'ramp-mid', time: 2, speed: 2 },
      { id: 'ramp-end', time: 4, speed: 1 },
    ],
  });
  const split = splitClipAtTime(original, 2);
  assert.ok(split);
  const [left, right] = split;
  assert.equal(left.sourceIn, 1);
  assert.equal(right.sourceIn, 4);
  assert.equal(getClipSpeedAtLocalTime(left, 2), 2);
  assert.equal(getClipSpeedAtLocalTime(right, 0), 2);
  assert.ok(Math.abs(getClipSourceElapsedTime(left, left.duration) - 3) < 0.0001);
  assert.ok(Math.abs(getClipSourceElapsedTime(right, right.duration) - 3) < 0.0001);
});
