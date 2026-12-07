import test from 'node:test';
import assert from 'node:assert/strict';
import { compositeHdrCpu } from './hdrTimelineCompositor';

test('float32 scene-linear identity preserves values above display white', () => {
  const base = new Float32Array([0.2, 0.4, 1.8, 1, 4.5, 2.2, 1.1, 1]);
  const transparent = new Float32Array(8);
  assert.deepEqual(compositeHdrCpu(base, transparent, 2, 1), base);
});

test('HDR over-composite retains highlight headroom and alpha', () => {
  const base = new Float32Array([0.2, 0.2, 0.2, 1]);
  const overlay = new Float32Array([5, 3, 2, 0.5]);
  const output = compositeHdrCpu(base, overlay, 1, 1);
  assert.ok(output[0] > 2.5);
  assert.equal(output[3], 1);
});

test('exposure is applied in scene-linear space without clipping', () => {
  const base = new Float32Array([1.25, 0.7, 0.3, 1]);
  const transparent = new Float32Array(4);
  const output = compositeHdrCpu(base, transparent, 1, 1, { exposureStops: 1 });
  assert.ok(Math.abs(output[0] - 2.5) < 1e-6);
  assert.ok(output[0] > 1);
});

test('multiply, screen and add HDR blend modes differ', () => {
  const base = new Float32Array([0.8, 0.8, 0.8, 1]);
  const overlay = new Float32Array([0.8, 0.8, 0.8, 1]);
  const multiply = compositeHdrCpu(base, overlay, 1, 1, { blendMode: 'multiply' });
  const screen = compositeHdrCpu(base, overlay, 1, 1, { blendMode: 'screen' });
  const add = compositeHdrCpu(base, overlay, 1, 1, { blendMode: 'add' });
  assert.ok(multiply[0] < screen[0]);
  assert.ok(screen[0] < add[0]);
});

test('Rec.2020 primaries and saturation controls are accepted', () => {
  const base = new Float32Array([0.2, 0.4, 0.8, 1]);
  const output = compositeHdrCpu(base, new Float32Array(4), 1, 1, { primaries: 'rec2020', saturation: 1.4 });
  assert.equal(output.length, 4);
  assert.ok(output.every(Number.isFinite));
});

test('dimensions, lengths and NaN input are rejected', () => {
  assert.throws(() => compositeHdrCpu(new Float32Array(3), new Float32Array(4), 1, 1), /Float32/);
  assert.throws(() => compositeHdrCpu(new Float32Array(4), new Float32Array(4), 0, 1), /dimensions/);
  assert.throws(() => compositeHdrCpu(new Float32Array([NaN, 0, 0, 1]), new Float32Array(4), 1, 1), /non-finite/);
});
