import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldIncludeLayerRenderClip } from './layerRender';

test('full sequence includes every clip', () => {
  assert.equal(shouldIncludeLayerRenderClip('a', null, null, null), true);
  assert.equal(shouldIncludeLayerRenderClip('b', null, 'transition-b', null), true);
});

test('selected layer excludes unrelated clips', () => {
  assert.equal(shouldIncludeLayerRenderClip('selected', 'selected', null, null), true);
  assert.equal(shouldIncludeLayerRenderClip('other', 'selected', null, null), false);
  assert.equal(shouldIncludeLayerRenderClip('other', 'selected', 'other-transition', null), false);
});

test('selected layer keeps only its own edit-point transition partner', () => {
  assert.equal(shouldIncludeLayerRenderClip('selected', 'selected', 'fade-1', 'fade-1'), true);
  assert.equal(shouldIncludeLayerRenderClip('transition-peer', 'selected', 'fade-1', 'fade-1'), true);
  assert.equal(shouldIncludeLayerRenderClip('unrelated-peer', 'selected', 'fade-2', 'fade-1'), false);
});
