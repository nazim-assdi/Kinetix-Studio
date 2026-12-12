import assert from 'node:assert/strict';
import test from 'node:test';
import { INITIAL_CLIPS } from '../data/demoProject';
import { createSpeechCutPieces, detectSpeechIntervals } from './speechAnalysis';

test('RMS speech detector separates two spoken regions across a long pause', () => {
  const sampleRate = 16000;
  const samples = new Float32Array(sampleRate * 4);
  for (let index = sampleRate; index < sampleRate * 1.8; index++) samples[index] = Math.sin(index * 2 * Math.PI * 220 / sampleRate) * 0.18;
  for (let index = sampleRate * 2.7; index < sampleRate * 3.8; index++) samples[index] = Math.sin(index * 2 * Math.PI * 170 / sampleRate) * 0.16;
  const ranges = detectSpeechIntervals(samples, sampleRate, { thresholdDb: -42, minimumSilenceSeconds: 0.45, speechPaddingSeconds: 0.08 });
  assert.equal(ranges.length, 2);
  assert.ok(ranges[0].start <= 1.02 && ranges[0].start >= 0.85);
  assert.ok(ranges[0].end >= 1.78 && ranges[0].end <= 1.95);
  assert.ok(ranges[1].start <= 2.72 && ranges[1].start >= 2.55);
  assert.ok(ranges[1].end >= 3.78 && ranges[1].end <= 3.95);
});

test('speech cutting keeps speech segments, removes long pauses, and packs them in order', () => {
  const source = INITIAL_CLIPS.find((clip) => clip.kind === 'image');
  assert.ok(source);
  const clip = { ...source, kind: 'video' as const, start: 3, duration: 10, sourceIn: 0 };
  const result = createSpeechCutPieces(clip, [{ start: 0, end: 2 }, { start: 4, end: 6 }, { start: 8, end: 10 }], 30);
  assert.equal(result.clips.length, 3);
  assert.ok(Math.abs(result.keptDuration - 6) < 0.04);
  assert.ok(Math.abs(result.removedDuration - 4) < 0.04);
  assert.deepEqual(result.clips.map((item) => Number(item.start.toFixed(2))), [3, 5, 7]);
  assert.ok(result.clips.every((item) => item.kind === 'video'));
});
