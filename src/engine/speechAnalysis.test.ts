import assert from 'node:assert/strict';
import test from 'node:test';
import { INITIAL_CLIPS } from '../data/demoProject';
import { createSpeechCutPieces, detectSpeechIntervals } from './speechAnalysis';
import { readPlaybackOrderedAudioSegment, WHISPER_LANGUAGES, type LocalAudioReader } from './localWhisper';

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


test('reverse playback reads the correct source interval and reverses PCM to timeline order', async () => {
  let requestedStart = -1;
  let requestedDuration = -1;
  const reader: LocalAudioReader = {
    sampleRate: 16000,
    read: async (start, duration) => {
      requestedStart = start;
      requestedDuration = duration;
      return new Float32Array([6, 7, 8]);
    },
    close: async () => undefined,
  };
  const result = await readPlaybackOrderedAudioSegment(
    reader,
    { reversed: true },
    2,
    8,
    1,
    3,
  );
  assert.equal(requestedStart, 6);
  assert.equal(requestedDuration, 3);
  assert.deepEqual(Array.from(result), [8, 7, 6]);
});

test('forward playback keeps source order and advances from sourceIn', async () => {
  let requestedStart = -1;
  const reader: LocalAudioReader = {
    sampleRate: 16000,
    read: async (start) => {
      requestedStart = start;
      return new Float32Array([3, 4, 5]);
    },
    close: async () => undefined,
  };
  const result = await readPlaybackOrderedAudioSegment(
    reader,
    { reversed: false },
    2,
    8,
    1,
    3,
  );
  assert.equal(requestedStart, 3);
  assert.deepEqual(Array.from(result), [3, 4, 5]);
});

test('speech-based cuts preserve reverse playback and its source ranges', () => {
  const source = INITIAL_CLIPS.find((clip) => clip.kind === 'image');
  assert.ok(source);
  const clip = { ...source, kind: 'video' as const, start: 0, duration: 10, sourceIn: 2, reversed: true };
  const result = createSpeechCutPieces(clip, [
    { start: 0, end: 2 },
    { start: 4, end: 6 },
    { start: 8, end: 10 },
  ], 30);
  assert.equal(result.clips.length, 3);
  assert.ok(result.clips.every((item) => item.reversed === true));
  assert.deepEqual(result.clips.map((item) => item.sourceIn), [10, 6, 2]);
});


test('local Whisper exposes the complete multilingual language selector without duplicates', () => {
  const values = WHISPER_LANGUAGES.map((language) => language.value);
  assert.ok(values.length >= 99);
  assert.equal(new Set(values).size, values.length);
  assert.ok(values.includes('bengali'));
  assert.ok(values.includes('arabic'));
  assert.ok(values.includes('urdu'));
  assert.ok(values.includes('pashto'));
  assert.ok(values.includes('persian'));
  assert.ok(values.includes('cantonese'));
});
