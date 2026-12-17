import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getCatalogMotionTravelDistance } from './catalogVariants';

test('catalog motion travel adapts horizontal entrances to composition width', () => {
  const landscape = getCatalogMotionTravelDistance({ direction: 'left', intensity: 1 }, { width: 1920, height: 1080 });
  const portrait = getCatalogMotionTravelDistance({ direction: 'left', intensity: 1 }, { width: 1080, height: 1920 });
  assert.ok(landscape > portrait);
  assert.ok(Math.abs(landscape - 422.4) < 0.01);
  assert.ok(Math.abs(portrait - 237.6) < 0.01);
});

test('vertical entrances follow composition height and center motion stays neutral', () => {
  const landscape = getCatalogMotionTravelDistance({ direction: 'up' }, { width: 1920, height: 1080 });
  const portrait = getCatalogMotionTravelDistance({ direction: 'up' }, { width: 1080, height: 1920 });
  assert.ok(portrait > landscape);
  assert.equal(getCatalogMotionTravelDistance({ direction: 'center' }, { width: 1080, height: 1920 }), 0);
});

test('motion travel is bounded and falls back to 16:9 for invalid dimensions', () => {
  const fallback = getCatalogMotionTravelDistance({ direction: 'right' });
  const invalid = getCatalogMotionTravelDistance({ direction: 'right' }, { width: Number.NaN, height: -1 });
  assert.equal(invalid, fallback);
  assert.ok(getCatalogMotionTravelDistance({ direction: 'left', intensity: 3 }, { width: 100, height: 100 }) <= 120);
});
