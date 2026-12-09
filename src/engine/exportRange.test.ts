import test from 'node:test';
import assert from 'node:assert/strict';
import type { TimelineClip } from '../types/editor';
import { resolveExportRange, resolveLayerExportRange } from './exportRange';

function makeClip(
  id: string,
  start: number,
  duration: number,
  transitionIn?: { id: string; duration: number },
  kind: TimelineClip['kind'] = 'video'
): TimelineClip {
  return {
    id,
    name: id,
    kind,
    trackId: 'v1',
    start,
    duration,
    transitionIn,
  } as unknown as TimelineClip;
}

test('isolated layer export uses only the selected clip interval', () => {
  const first = makeClip('first', 0, 3);
  const selected = makeClip('selected', 8, 4);
  const later = makeClip('later', 20, 6);

  assert.deepEqual(resolveLayerExportRange(selected, [first, selected, later], 30), {
    lastLayerEndTime: 12,
    startSec: 8,
    endSec: 12,
    exportDuration: 4,
  });
});

test('isolated layer export includes its incoming and outgoing transition handles', () => {
  const outgoing = makeClip('outgoing', 0, 5);
  const selected = makeClip('selected', 5, 4, { id: 'incoming-dissolve', duration: 2 });
  const incoming = makeClip('incoming', 9, 3, { id: 'outgoing-dissolve', duration: 1 });
  const range = resolveLayerExportRange(selected, [outgoing, selected, incoming], 30);

  assert.equal(range.startSec, 4);
  assert.equal(range.endSec, 9.5);
  assert.equal(range.exportDuration, 5.5);
});

test('full sequence export range remains unchanged', () => {
  const clips = [makeClip('first', 2, 3), makeClip('last', 12, 4)];
  assert.deepEqual(resolveExportRange(clips), {
    lastLayerEndTime: 16,
    startSec: 0,
    endSec: 16,
    exportDuration: 16,
  });
});

test('sequence export range uses the longest audio, video or image layer', () => {
  const video = makeClip('video', 0, 18, undefined, 'video');
  const image = makeClip('image', 24, 7, undefined, 'image');
  const audio = makeClip('audio', 4, 32, undefined, 'audio');

  assert.deepEqual(resolveExportRange([video, image, audio]), {
    lastLayerEndTime: 36,
    startSec: 0,
    endSec: 36,
    exportDuration: 36,
  });
});
