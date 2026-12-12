import test from 'node:test';
import assert from 'node:assert/strict';
import type { TimelineClip, TimelineTrack } from '../types/editor';
import { pasteTimelineClipsAtTime } from './timelineOps';

function track(id: string, kind: TimelineTrack['kind'], locked = false): TimelineTrack {
  return { id, name: id, kind, muted: false, solo: false, locked, visible: true, height: 50 };
}
function clip(id: string, trackId: string, kind: TimelineClip['kind'], start: number, patch: Partial<TimelineClip> = {}): TimelineClip {
  return {
    id, assetId: 'asset-' + id, trackId, name: id, kind, start, duration: 2, sourceIn: 0,
    is3D: false, blendMode: 'normal',
    transform: { x: 0, y: 0, z: 0, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100 },
    keyframes: {}, effects: [], volume: 100, fadeIn: 0, fadeOut: 0, colorLabel: '#fff',
    ...patch,
  };
}
test('paste places multiple layers at playhead and preserves relative timing', () => {
  const tracks = [track('V1', 'video'), track('A1', 'audio')];
  const copied = [clip('title', 'V1', 'text', 3), clip('music', 'A1', 'audio', 4.5)];
  const pasted = pasteTimelineClipsAtTime(copied, tracks, 9);
  assert.equal(pasted.length, 2);
  assert.equal(pasted[0].start, 9);
  assert.equal(pasted[1].start, 10.5);
  assert.equal(pasted[0].trackId, 'V1');
  assert.equal(pasted[1].trackId, 'A1');
  assert.notEqual(pasted[0].id, copied[0].id);
  assert.notEqual(pasted[1].id, copied[1].id);
  assert.equal(pasted[0].name, 'title Copy');
  assert.equal(pasted[0].locked, false);
});
test('paste creates unique effect, keyframe, speed-ramp and transition IDs', () => {
  const source = clip('fx', 'V1', 'video', 1, {
    effects: [{ id: 'effect-1', type: 'gaussian-blur', name: 'Blur', enabled: true, params: { amount: 5 } } as unknown as TimelineClip['effects'][number]],
    keyframes: { opacity: [{ id: 'kf-1', time: 0.5, value: 50, easing: 'linear' }] } as TimelineClip['keyframes'],
    speedRamp: [{ id: 'speed-1', time: 0.5, speed: 2 }],
    transitionIn: { id: 'transition-1', presetId: 'x', name: 'Dissolve', style: 'cross-dissolve', direction: 'left', duration: 0.5, intensity: 1 },
  });
  const pasted = pasteTimelineClipsAtTime([source], [track('V1', 'video')], 5)[0];
  assert.notEqual(pasted.effects[0].id, source.effects[0].id);
  const pastedOpacity = pasted.keyframes.opacity?.[0];
  const sourceOpacity = source.keyframes.opacity?.[0];
  assert.ok(pastedOpacity && sourceOpacity, 'copied opacity keyframes should remain present');
  assert.notEqual(pastedOpacity.id, sourceOpacity.id);
  assert.notEqual(pasted.speedRamp?.[0].id, source.speedRamp?.[0].id);
  assert.notEqual(pasted.transitionIn?.id, source.transitionIn?.id);
  pasted.effects[0].params.amount = 99;
  assert.equal(source.effects[0].params.amount, 5);
});
test('locked source track remaps copied layer to an unlocked track of same kind', () => {
  const tracks = [track('V1', 'video', true), track('V2', 'video'), track('A1', 'audio')];
  const pasted = pasteTimelineClipsAtTime([clip('visual', 'V1', 'image', 0)], tracks, 2);
  assert.equal(pasted.length, 1);
  assert.equal(pasted[0].trackId, 'V2');
});
test('paste skips clips when no compatible unlocked destination track exists', () => {
  const pasted = pasteTimelineClipsAtTime([clip('audio', 'A1', 'audio', 0)], [track('A1', 'audio', true)], 2);
  assert.deepEqual(pasted, []);
});
test('paste remaps parenting when parent and child are copied together', () => {
  const parent = clip('parent', 'V1', 'shape', 0);
  const child = clip('child', 'V1', 'text', 0.25, { parentId: 'parent' });
  const pasted = pasteTimelineClipsAtTime([parent, child], [track('V1', 'video')], 7);
  assert.equal(pasted[1].parentId, pasted[0].id);
  assert.notEqual(pasted[1].parentId, 'parent');
});
