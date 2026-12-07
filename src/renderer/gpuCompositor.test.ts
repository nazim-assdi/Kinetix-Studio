import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compositeFramesCpu,
  linearChannelToSrgb,
  processFrameCpu,
  srgbChannelToLinear,
} from './gpuCompositor';

test('sRGB transfer functions round-trip display code values', () => {
  for (const value of [0, 0.01, 0.04045, 0.18, 0.5, 0.75, 1]) {
    const restored = linearChannelToSrgb(srgbChannelToLinear(value));
    assert.ok(Math.abs(restored - value) < 1e-7, String(value));
  }
});

test('linear-light neutral pass preserves the RGBA frame exactly', () => {
  const input = new Uint8Array([0, 0, 0, 255, 32, 64, 128, 255, 250, 210, 90, 200, 1, 2, 3, 0]);
  assert.deepEqual(processFrameCpu(input, 2, 2), input);
});

test('linear-light exposure brightens while retaining source alpha', () => {
  const input = new Uint8Array([64, 96, 128, 77]);
  const output = processFrameCpu(input, 1, 1, { exposureStops: 1 });
  assert.ok(output[0] > input[0]);
  assert.ok(output[1] > input[1]);
  assert.ok(output[2] > input[2]);
  assert.equal(output[3], 77);
});

test('zero-alpha pixels remain transparent and do not create hidden colour', () => {
  const output = processFrameCpu(new Uint8Array([200, 100, 50, 0]), 1, 1, { exposureStops: 2 });
  assert.deepEqual([...output], [0, 0, 0, 0]);
});

test('linear-light composite uses overlay alpha and preserves transparent overlay', () => {
  const base = new Uint8Array([20, 80, 140, 255]);
  const transparent = new Uint8Array([255, 0, 0, 0]);
  assert.deepEqual(compositeFramesCpu(base, transparent, 1, 1), base);
  const opaque = compositeFramesCpu(base, new Uint8Array([240, 20, 10, 255]), 1, 1);
  assert.deepEqual([...opaque], [240, 20, 10, 255]);
});

test('multiply, screen and add blend operations have distinct results', () => {
  const base = new Uint8Array([128, 128, 128, 255]);
  const overlay = new Uint8Array([128, 128, 128, 255]);
  const normal = compositeFramesCpu(base, overlay, 1, 1);
  const multiply = compositeFramesCpu(base, overlay, 1, 1, { blendMode: 'multiply' });
  const screen = compositeFramesCpu(base, overlay, 1, 1, { blendMode: 'screen' });
  const add = compositeFramesCpu(base, overlay, 1, 1, { blendMode: 'add' });
  assert.ok(multiply[0] < normal[0]);
  assert.ok(screen[0] > normal[0]);
  assert.ok(add[0] >= screen[0]);
});

test('frame dimensions and byte counts are checked before processing', () => {
  assert.throws(() => processFrameCpu(new Uint8Array(3), 1, 1), /byte count/);
  assert.throws(() => processFrameCpu(new Uint8Array(4), 0, 1), /dimensions/);
});
