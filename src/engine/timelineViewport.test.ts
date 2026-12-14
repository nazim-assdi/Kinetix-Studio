import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getVisibleTimelineItems,
  resolveTimelineClipWidth,
  resolveTimelineFitScale,
  resolveTimelineVisibleRange,
  sampleTimelineWaveform,
  timelineZoomFromSliderValue,
  timelineZoomSliderValue,
  TIMELINE_BASE_PX_PER_SECOND,
  TIMELINE_MAX_PX_PER_SECOND,
  TIMELINE_MIN_PX_PER_SECOND,
} from './timelineViewport';

test('horizontal zoom slider maps logarithmically and round-trips the scale', () => {
  for (const scale of [TIMELINE_MIN_PX_PER_SECOND, TIMELINE_BASE_PX_PER_SECOND, 360, TIMELINE_MAX_PX_PER_SECOND]) {
    const slider = timelineZoomSliderValue(scale);
    assert.ok(Math.abs(timelineZoomFromSliderValue(slider) - scale) / scale < 0.01);
  }
});

test('horizontal zoom never exceeds the browser-safe frame-accurate maximum', () => {
  assert.equal(timelineZoomFromSliderValue(1000), TIMELINE_MAX_PX_PER_SECOND);
  assert.equal(timelineZoomSliderValue(60000), 1000);
});

test('fit scale uses available viewport width and sequence duration', () => {
  assert.equal(resolveTimelineFitScale(1032, 10), 100);
  assert.equal(resolveTimelineFitScale(20, 100), TIMELINE_MIN_PX_PER_SECOND);
  assert.equal(resolveTimelineFitScale(100000, 1), TIMELINE_MAX_PX_PER_SECOND);
});

test('visible range includes a modest overscan around the viewport', () => {
  assert.deepEqual(resolveTimelineVisibleRange(360, 720, 72, 100), { start: 0, end: 22.5 });
  assert.deepEqual(resolveTimelineVisibleRange(7200, 720, 72, 200), { start: 92.5, end: 117.5 });
});

test('visible clip selection keeps overlapping long clips and excludes off-screen clips', () => {
  const clips = [
    { id: 'before', start: 0, duration: 2 },
    { id: 'overlap', start: 5, duration: 20 },
    { id: 'inside', start: 18, duration: 3 },
    { id: 'after', start: 40, duration: 4 },
  ];
  assert.deepEqual(getVisibleTimelineItems(clips, 20, 24).map((clip) => clip.id), ['overlap', 'inside']);
});

test('clip layer width follows the horizontal zoom scale instead of a fixed 18px minimum', () => {
  assert.equal(resolveTimelineClipWidth(0.1, 4), 0.75);
  assert.equal(resolveTimelineClipWidth(0.1, 72), 7.2);
  assert.equal(resolveTimelineClipWidth(0.1, 2400), 240);
});

test('waveform sampling keeps peaks from the entire source instead of only its beginning', () => {
  const samples = new Array(2000).fill(0);
  samples[1750] = 0.95;
  assert.deepEqual(sampleTimelineWaveform(samples, 4), [0, 0, 0, 0.95]);
});

test('waveform output never exceeds the requested bar budget', () => {
  assert.equal(sampleTimelineWaveform(new Array(9000).fill(0.5), 512).length, 512);
  assert.deepEqual(sampleTimelineWaveform([], 16), []);
});
