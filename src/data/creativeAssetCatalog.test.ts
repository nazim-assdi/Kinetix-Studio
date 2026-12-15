import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SURFACE_CONCEPTS } from './surfaceConceptCatalog';
import { LEATHER_TEXTURE_PRESETS, PROCEDURAL_TEXTURE_PRESETS } from './textureLibrary';
import { GRADIENT_ARTWORK_PRESETS, renderGraphicSvgMarkup } from './graphicAssetLibrary';

test('Kinetix materials have 1,480 unique subjects and 500 leather designs in 25 categories', () => {
  assert.equal(PROCEDURAL_TEXTURE_PRESETS.length, 1480);
  assert.equal(new Set(PROCEDURAL_TEXTURE_PRESETS.map((preset) => preset.id)).size, 1480);
  assert.equal(new Set(PROCEDURAL_TEXTURE_PRESETS.map((preset) => preset.seed)).size, 1480);
  assert.equal(LEATHER_TEXTURE_PRESETS.length, 500);
  const byCategory = new Map<string, number>();
  for (const preset of LEATHER_TEXTURE_PRESETS) {
    byCategory.set(preset.categoryId, (byCategory.get(preset.categoryId) ?? 0) + 1);
    assert.equal(preset.pattern, 'leather');
  }
  assert.equal(byCategory.size, 25);
  assert.ok([...byCategory.values()].every((count) => count === 20));
  assert.equal(SURFACE_CONCEPTS.filter((item) => item.pattern === 'leather').length, 500);
});

test('gradient artwork retains 1,000 individually seeded opaque SVG designs', () => {
  assert.equal(GRADIENT_ARTWORK_PRESETS.length, 1000);
  assert.equal(new Set(GRADIENT_ARTWORK_PRESETS.map((preset) => preset.id)).size, 1000);
  assert.equal(new Set(GRADIENT_ARTWORK_PRESETS.map((preset) => preset.seed)).size, 1000);
  for (const preset of [GRADIENT_ARTWORK_PRESETS[0], GRADIENT_ARTWORK_PRESETS[137], GRADIENT_ARTWORK_PRESETS[999]]) {
    const svg = renderGraphicSvgMarkup(preset.id, 'png');
    assert.ok(svg?.includes("width='100%' height='100%' fill='url(#graphic-backdrop)'"));
    assert.ok(svg?.includes('graphic-zigzag'));
    assert.ok(svg?.includes('graphic-texture'));
  }
});
