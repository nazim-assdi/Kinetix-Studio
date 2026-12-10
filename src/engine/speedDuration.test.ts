import test from 'node:test';
import assert from 'node:assert/strict';
import type { TimelineClip } from '../types/editor';
import {
  getClipSourceElapsedTime,
  playbackRateToSpeedDurationPercent,
  speedDurationPercentToPlaybackRate,
} from './keyframes';

const clip = (speed: number, duration: number): TimelineClip => ({
  id: 'speed-test',
  assetId: 'asset-speed-test',
  trackId: 'video-1',
  name: 'Speed Test',
  kind: 'video',
  start: 0,
  duration,
  sourceIn: 0,
  speed,
  transform: { x: 0, y: 0, z: 0, scale: 100, rotation: 0, opacity: 100 },
  keyframes: {},
  effects: [],
  volume: 100,
  fadeIn: 0,
  fadeOut: 0,
  colorLabel: '#ffffff',
  is3D: false,
} as unknown as TimelineClip);

test('Adobe Speed percentage maps to a playback-rate multiplier', () => {
  assert.equal(speedDurationPercentToPlaybackRate(50), 0.5);
  assert.equal(speedDurationPercentToPlaybackRate(100), 1);
  assert.equal(speedDurationPercentToPlaybackRate(200), 2);
  assert.equal(speedDurationPercentToPlaybackRate(400), 4);
});

test('playback-rate values map back to Adobe Speed percentages', () => {
  assert.equal(playbackRateToSpeedDurationPercent(0.5), 50);
  assert.equal(playbackRateToSpeedDurationPercent(1), 100);
  assert.equal(playbackRateToSpeedDurationPercent(2), 200);
});

test('source elapsed time follows the corrected slow and fast multipliers', () => {
  assert.equal(getClipSourceElapsedTime(clip(0.5, 4), 4), 2);
  assert.equal(getClipSourceElapsedTime(clip(1, 4), 4), 4);
  assert.equal(getClipSourceElapsedTime(clip(2, 4), 4), 8);
});
