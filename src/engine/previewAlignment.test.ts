import assert from 'node:assert/strict';
import test from 'node:test';
import { computePreviewLayerAlignment } from './previewAlignment';

test('single visual layer aligns to each composition edge and center', () => {
  const item = [{ id: 'image', x: 120, y: -60, width: 400, height: 200 }];
  assert.deepEqual(computePreviewLayerAlignment(item, 'left', 1920, 1080), [{ id: 'image', x: -760, y: -60 }]);
  assert.deepEqual(computePreviewLayerAlignment(item, 'center-x', 1920, 1080), [{ id: 'image', x: 0, y: -60 }]);
  assert.deepEqual(computePreviewLayerAlignment(item, 'right', 1920, 1080), [{ id: 'image', x: 760, y: -60 }]);
  assert.deepEqual(computePreviewLayerAlignment(item, 'top', 1920, 1080), [{ id: 'image', x: 120, y: -440 }]);
  assert.deepEqual(computePreviewLayerAlignment(item, 'center-y', 1920, 1080), [{ id: 'image', x: 120, y: 0 }]);
  assert.deepEqual(computePreviewLayerAlignment(item, 'bottom', 1920, 1080), [{ id: 'image', x: 120, y: 440 }]);
});

test('multiple visual layers align to the combined selection bounds', () => {
  const items = [
    { id: 'video', x: -200, y: 20, width: 300, height: 200 },
    { id: 'text', x: 240, y: -40, width: 180, height: 80 },
  ];
  assert.deepEqual(computePreviewLayerAlignment(items, 'left', 1920, 1080), [
    { id: 'video', x: -200, y: 20 }, { id: 'text', x: -260, y: -40 },
  ]);
  assert.deepEqual(computePreviewLayerAlignment(items, 'center-x', 1920, 1080), [
    { id: 'video', x: -10, y: 20 }, { id: 'text', x: -10, y: -40 },
  ]);
  assert.deepEqual(computePreviewLayerAlignment(items, 'bottom', 1920, 1080), [
    { id: 'video', x: -200, y: 20 }, { id: 'text', x: 240, y: 80 },
  ]);
});

test('invalid bounds are ignored safely', () => {
  assert.deepEqual(computePreviewLayerAlignment([{ id: 'bad', x: Number.NaN, y: 0, width: 20, height: 20 }], 'left', 1920, 1080), []);
});

import { getPreviewHitTestOrder } from './previewInteraction';

test('preview hit testing checks the topmost drawn layer first without mutating render order', () => {
  const drawOrder = ['back', 'middle', 'front'];
  assert.deepEqual(getPreviewHitTestOrder(drawOrder), ['front', 'middle', 'back']);
  assert.deepEqual(drawOrder, ['back', 'middle', 'front']);
});
