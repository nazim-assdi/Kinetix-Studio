import test from 'node:test';
import assert from 'node:assert/strict';
import type { ColorWheelGrade } from '../types/editor';
import { applyLumetriPrimaryGradeToPixels, hasLumetriPrimaryAdjustments } from './lumetri';
import { computeVideoScopes } from './scopes';
import { parseCubeLut, sampleCubeLut } from './lut';

const neutralGrade = (): ColorWheelGrade => ({
  enabled: true,
  lift: { r: 0, g: 0, b: 0, luma: 0 },
  gamma: { r: 0, g: 0, b: 0, luma: 0 },
  gain: { r: 0, g: 0, b: 0, luma: 0 },
  offset: { r: 0, g: 0, b: 0, luma: 0 },
  temp: 0,
  tint: 0,
  contrast: 100,
  saturation: 100,
  pivot: 0.5,
  hue: 0,
  lut: 'None',
} as unknown as ColorWheelGrade);

test('neutral primary grade leaves the input pixels unchanged', () => {
  const pixels = new Uint8ClampedArray([32, 90, 180, 255, 240, 210, 80, 127]);
  applyLumetriPrimaryGradeToPixels(pixels, neutralGrade());
  assert.deepEqual([...pixels], [32, 90, 180, 255, 240, 210, 80, 127]);
  assert.equal(hasLumetriPrimaryAdjustments(neutralGrade()), false);
});

test('disabled primary grade bypasses all changes', () => {
  const pixels = new Uint8ClampedArray([30, 100, 200, 255]);
  applyLumetriPrimaryGradeToPixels(pixels, { ...neutralGrade(), enabled: false, exposureStops: 2 });
  assert.deepEqual([...pixels], [30, 100, 200, 255]);
});

test('one-stop exposure brightens RGB and preserves alpha', () => {
  const pixels = new Uint8ClampedArray([64, 96, 128, 73]);
  applyLumetriPrimaryGradeToPixels(pixels, { ...neutralGrade(), exposureStops: 1 });
  assert.ok(pixels[0] > 64 && pixels[1] > 96 && pixels[2] > 128);
  assert.equal(pixels[3], 73);
});

test('zero saturation produces grayscale', () => {
  const pixels = new Uint8ClampedArray([220, 72, 35, 255]);
  applyLumetriPrimaryGradeToPixels(pixels, { ...neutralGrade(), saturation: 0 });
  assert.ok(Math.abs(pixels[0] - pixels[1]) <= 1);
  assert.ok(Math.abs(pixels[1] - pixels[2]) <= 1);
});

test('temperature warms and positive tint moves toward magenta', () => {
  const warm = new Uint8ClampedArray([128, 128, 128, 255]);
  applyLumetriPrimaryGradeToPixels(warm, { ...neutralGrade(), temp: 100 });
  assert.ok(warm[0] > warm[2]);

  const magenta = new Uint8ClampedArray([128, 128, 128, 255]);
  applyLumetriPrimaryGradeToPixels(magenta, { ...neutralGrade(), tint: 100 });
  assert.ok(magenta[0] > magenta[1] && magenta[2] > magenta[1]);
});

test('lift raises shadow values and alpha-zero pixels remain transparent', () => {
  const pixels = new Uint8ClampedArray([24, 24, 24, 255, 200, 100, 50, 0]);
  applyLumetriPrimaryGradeToPixels(pixels, {
    ...neutralGrade(),
    lift: { r: 0.7, g: 0.7, b: 0.7, luma: 0 },
  });
  assert.ok(pixels[0] > 24);
  assert.deepEqual([...pixels.slice(4)], [0, 0, 0, 0]);
});

test('vectorscope receives evenly sampled pixels from the full frame', () => {
  const width = 8, height = 8;
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = 40;
    pixels[i + 1] = 70;
    pixels[i + 2] = 100;
    pixels[i + 3] = 255;
  }
  const last = (width * height - 1) * 4;
  pixels[last] = 255;
  pixels[last + 1] = 0;
  pixels[last + 2] = 0;
  const scopes = computeVideoScopes(pixels, width, height);
  assert.equal(scopes.vectorscope.length, width * height);
  assert.equal(scopes.vectorscope[scopes.vectorscope.length - 1].r, 255);
});

test('RGB and luma histograms use a shared normalization scale', () => {
  const pixels = new Uint8ClampedArray([
    255, 0, 0, 255,
    255, 0, 0, 255,
    255, 0, 0, 255,
    255, 128, 64, 255,
  ]);
  const scopes = computeVideoScopes(pixels, 4, 1);
  assert.equal(scopes.histogram.r[31], 1);
  assert.equal(scopes.histogram.g[16], 0.25);
  assert.equal(scopes.histogram.b[8], 0.25);
});

test('3D .cube LUT parsing and trilinear sampling preserve an identity transform', () => {
  const identity = `TITLE "Identity"
LUT_3D_SIZE 2
0 0 0
1 0 0
0 1 0
1 1 0
0 0 1
1 0 1
0 1 1
1 1 1
`;
  const lut = parseCubeLut(identity, 'identity.cube');
  assert.equal(lut.name, 'Identity');
  assert.equal(lut.size, 2);
  const sample = sampleCubeLut(lut, 0.2, 0.35, 0.8);
  assert.ok(Math.abs(sample[0] - 0.2) < 1e-6);
  assert.ok(Math.abs(sample[1] - 0.35) < 1e-6);
  assert.ok(Math.abs(sample[2] - 0.8) < 1e-6);
});

test('unsupported 1D LUTs and malformed RGB rows are rejected explicitly', () => {
  assert.throws(
    () => parseCubeLut('LUT_1D_SIZE 2\n0 0 0\n1 1 1'),
    /1D \.cube LUTs are not supported yet/
  );
  assert.throws(
    () => parseCubeLut('LUT_3D_SIZE 2\n0 0 0 1'),
    /exactly three RGB values/
  );
});
