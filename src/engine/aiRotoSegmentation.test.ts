import test from 'node:test';
import assert from 'node:assert/strict';
import { resizeRotoAlphaMask } from './aiRotoSegmentation';

test('AI Roto Brush alpha resize preserves bounds and creates a soft midpoint', () => {
  const source = new Uint8Array([0, 255, 0, 255]);
  const resized = resizeRotoAlphaMask(source, 2, 2, 1, 1);
  assert.equal(resized.length, 1);
  assert.ok(resized[0] >= 120 && resized[0] <= 135);
});

test('AI Roto Brush alpha resize preserves identity dimensions', () => {
  const source = new Uint8Array([0, 32, 200, 255]);
  assert.deepEqual(resizeRotoAlphaMask(source, 2, 2, 2, 2), source);
});
