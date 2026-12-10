import test from 'node:test';
import assert from 'node:assert/strict';
import type { TimelineClip, TimelineTrack } from '../types/editor';
import { findTimelineEditPoint, getClipIdsAtEditPoint, nudgeTimelineClips } from './adobeTimelineWorkflow';

const v1 = {
  id: 'v1', name: 'V1', kind: 'video', muted: false, solo: false,
  locked: false, visible: true, targeted: true, syncLocked: true, height: 50,
} as unknown as TimelineTrack;
const v2 = { ...v1, id: 'v2', name: 'V2', targeted: false };
const v3 = { ...v1, id: 'v3', name: 'V3', locked: true };
const clip = (id: string, trackId: string, start: number, duration: number, locked = false): TimelineClip => ({
  id, trackId, name: id, kind: 'image', start, duration, sourceIn: 0, volume: 100,
  speed: 1, colorLabel: '#ffffff', transform: { x: 0, y: 0, z: 0, scale: 100, rotation: 0, opacity: 100 },
  keyframes: {}, effects: [], locked,
} as unknown as TimelineClip);

test('edit-point navigation respects track targeting and locks', () => {
  const clips = [clip('a', 'v1', 1, 2), clip('b', 'v2', 3, 1), clip('c', 'v3', 4, 1)];
  assert.equal(findTimelineEditPoint(clips, [v1, v2, v3], 1.2, 1, 30), 3);
  assert.equal(findTimelineEditPoint(clips, [v1, v2, v3], 2.8, -1, 30), 1);
  assert.equal(findTimelineEditPoint(clips, [v1, v2, v3], 1.2, 1, 30, true), 3);
});

test('Add Edit only targets clips crossing the playhead', () => {
  const clips = [clip('active', 'v1', 0, 5), clip('edge', 'v1', 5, 2), clip('untargeted', 'v2', 0, 5), clip('locked', 'v3', 0, 5)];
  assert.deepEqual(getClipIdsAtEditPoint(clips, [v1, v2, v3], 2, 30), ['active']);
  assert.deepEqual(getClipIdsAtEditPoint(clips, [v1, v2, v3], 2, 30, true), ['active', 'untargeted']);
});

test('nudge moves by frames, clamps at zero and skips locked clips/tracks', () => {
  const clips = [clip('selected', 'v1', 1, 2), clip('lockedClip', 'v1', 2, 1, true), clip('lockedTrack', 'v3', 3, 1), clip('other', 'v1', 4, 1)];
  const next = nudgeTimelineClips(clips, [v1, v3], ['selected', 'lockedClip', 'lockedTrack'], -5, 25);
  assert.equal(next[0].start, 0.8);
  assert.equal(next[1].start, 2);
  assert.equal(next[2].start, 3);
  assert.equal(next[3].start, 4);
  assert.equal(nudgeTimelineClips(clips, [v1], ['selected'], 0, 25), clips);
});
