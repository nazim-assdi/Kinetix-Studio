import assert from 'node:assert/strict';
import test from 'node:test';
import type { TimelineClip } from '../types/editor';
import { resolveWorldTransform } from './math3d';

function clip(id: string, patch: Partial<TimelineClip> = {}): TimelineClip {
  return {
    id, assetId: id, trackId: 'V1', name: id, kind: 'shape',
    start: 0, duration: 10, sourceIn: 0,
    is3D: true, blendMode: 'normal',
    transform: {
      x: 0, y: 0, z: 0, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100,
    },
    keyframes: {}, effects: [], volume: 100, fadeIn: 0, fadeOut: 0, colorLabel: '#fff',
    ...patch,
  };
}

test('3D world transforms compose non-uniform parent scales per axis', () => {
  const parent = clip('parent', {
    transform: {
      x: 0, y: 0, z: 0, scale: 100, scaleX: 200, scaleY: 50, scaleZ: 300,
      rotation: 0, rotationX: 0, rotationY: 0, opacity: 100,
    },
  });
  const child = clip('child', {
    parentId: 'parent',
    transform: {
      x: 10, y: 10, z: 10, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100,
    },
  });
  const world = resolveWorldTransform(child, [parent, child], 1);
  assert.equal(world.x, 20);
  assert.equal(world.y, 5);
  assert.equal(world.z, 30);
  assert.equal(world.scaleX, 200);
  assert.equal(world.scaleY, 50);
  assert.equal(world.scaleZ, 300);
});

test('legacy uniform scale remains the fallback for new axis-scale channels', () => {
  const legacy = clip('legacy', {
    transform: {
      x: 0, y: 0, z: 0, scale: 175, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100,
    },
  });
  const world = resolveWorldTransform(legacy, [legacy], 1);
  assert.equal(world.scaleX, 175);
  assert.equal(world.scaleY, 175);
  assert.equal(world.scaleZ, 175);
});
