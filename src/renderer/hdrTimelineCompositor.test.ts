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

test('HDR10 RGBA64 output preserves fractional transparency for alpha-capable masters', async () => {
  const { encodeHdr10Rec2020Rgba64 } = await import('./hdrTimelineCompositor');
  const encoded = encodeHdr10Rec2020Rgba64(new Float32Array([1, 0.5, 0.25, 0.25]));
  assert.ok(Math.abs(encoded[3] - Math.round(0.25 * 65535)) <= 1);
});

test('dimensions, lengths and NaN input are rejected', () => {
  assert.throws(() => compositeHdrCpu(new Float32Array(3), new Float32Array(4), 1, 1), /Float32/);
  assert.throws(() => compositeHdrCpu(new Float32Array(4), new Float32Array(4), 0, 1), /dimensions/);
  assert.throws(() => compositeHdrCpu(new Float32Array([NaN, 0, 0, 1]), new Float32Array(4), 1, 1), /non-finite/);
});

test('sRGB byte frames convert to scene-linear Float32 and back for SDR range', async () => {
  const { srgb8ToLinearFloat32, linearFloat32ToSrgb8Display } = await import('./hdrTimelineCompositor');
  const input = new Uint8ClampedArray([0, 12, 64, 255, 128, 192, 255, 255]);
  const roundTrip = linearFloat32ToSrgb8Display(srgb8ToLinearFloat32(input));
  for (let i = 0; i < input.length; i++) assert.ok(Math.abs(roundTrip[i] - input[i]) <= 1);
});

test('display transform preserves SDR white and compresses Float32 highlights', async () => {
  const { linearFloat32ToSrgb8Display } = await import('./hdrTimelineCompositor');
  const output = linearFloat32ToSrgb8Display(new Float32Array([0.18, 1, 4, 1]));
  assert.ok(output[1] >= 240 && output[1] < 255);
  assert.equal(output[2], 255);
  assert.ok(output.every(Number.isFinite));
});

test('HDR10 exporter creates monotonic Rec.2020/PQ 16-bit RGBA with opaque alpha', async () => {
  const { encodeHdr10Rec2020Rgba64 } = await import('./hdrTimelineCompositor');
  const encoded = encodeHdr10Rec2020Rgba64(new Float32Array([
    0.1, 0.1, 0.1, 1,
    1, 1, 1, 1,
    4, 4, 4, 1,
  ]));
  assert.ok(encoded[0] < encoded[4]);
  assert.ok(encoded[4] < encoded[8]);
  assert.equal(encoded[3], 65535);
  assert.equal(encoded[7], 65535);
  assert.equal(encoded[11], 65535);
});
