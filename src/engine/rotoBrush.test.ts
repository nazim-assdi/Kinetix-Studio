import test from 'node:test';
import assert from 'node:assert/strict';
import { combineRotoAiMattes, decodeRotoAlpha, encodeRotoAlpha, processRotoAlpha, segmentRotoSubject } from './rotoBrush';

function makeSyntheticFrame(width: number, height: number): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      const foreground = x >= 14 && x <= 33 && y >= 10 && y <= 37;
      rgba[offset] = foreground ? 220 : 22;
      rgba[offset + 1] = foreground ? 45 : 65;
      rgba[offset + 2] = foreground ? 35 : 210;
      rgba[offset + 3] = 255;
    }
  }
  return rgba;
}

test('Roto Brush combines foreground and background stroke seeds into a subject matte', () => {
  const width = 48, height = 48;
  const matte = segmentRotoSubject(makeSyntheticFrame(width, height), width, height, {
    foregroundSeeds: [
      { x: 0.34, y: 0.35, radius: 0.06 },
      { x: 0.48, y: 0.50, radius: 0.06 },
      { x: 0.62, y: 0.65, radius: 0.06 },
    ],
    backgroundSeeds: [{ x: 0.08, y: 0.08, radius: 0.04 }],
    maxDimension: 96,
    maxPixels: 8000,
    iterations: 2,
  });

  assert.equal(matte.length, width * height);
  assert.ok(matte[24 * width + 24] > 220, 'subject centre should remain foreground');
  assert.ok(matte[4 * width + 4] < 32, 'marked background should remain transparent');
});

test('Roto matte encoding round-trips mixed runs and soft edge values', () => {
  const source = new Uint8Array([0, 0, 0, 0, 64, 96, 128, 255, 255, 255, 255, 17, 18, 19, 20]);
  assert.deepEqual(decodeRotoAlpha(encodeRotoAlpha(source)), source);
});

test('Roto matte edge processing keeps soft alpha values and output bounds', () => {
  const width = 7, height = 7;
  const matte = new Uint8Array(width * height);
  for (let y = 1; y < 6; y++) for (let x = 1; x < 6; x++) matte[y * width + x] = 255;
  const softened = processRotoAlpha(matte, width, height, { feather: 4, choke: 0, edgeContrast: 1 });
  assert.equal(softened.length, matte.length);
  assert.ok(softened.some((value) => value > 0 && value < 255), 'feather should create antialiased edge pixels');
  assert.ok([...softened].every((value) => value >= 0 && value <= 255));
});

test('AI matte blend keeps soft pixels and applies positive/negative brush corrections', () => {
  const width = 12, height = 12;
  const ai = new Uint8Array(width * height).fill(128);
  const guided = new Uint8Array(width * height).fill(128);
  const combined = combineRotoAiMattes(
    ai, guided, width, height,
    [{ x: 0.25, y: 0.25, radius: 0.25 }],
    [{ x: 0.75, y: 0.75, radius: 0.25 }],
  );
  assert.ok(combined[3 * width + 3] > 240, 'foreground stroke core should be opaque');
  assert.ok(combined[9 * width + 9] < 15, 'background stroke core should be transparent');
  assert.ok(combined[0] > 80 && combined[0] < 180, 'unpainted soft alpha should remain blended');
});

test('AI matte blend retains soft alpha and honours foreground/background stroke corrections', () => {
  const width = 12, height = 12;
  const ai = new Uint8Array(width * height).fill(128);
  const guided = new Uint8Array(width * height).fill(128);
  const combined = combineRotoAiMattes(
    ai, guided, width, height,
    [{ x: 0.25, y: 0.25, radius: 0.25 }],
    [{ x: 0.75, y: 0.75, radius: 0.25 }],
  );
  assert.ok(combined[3 * width + 3] > 240);
  assert.ok(combined[9 * width + 9] < 15);
  assert.ok(combined[0] > 80 && combined[0] < 180);
});
