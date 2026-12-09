import test from 'node:test';
import assert from 'node:assert/strict';
import { resolvePlayheadFollowScrollLeft } from './timelineFollow';

test('page follow lets the playhead move across most of the viewport before scrolling', () => {
  assert.equal(resolvePlayheadFollowScrollLeft('page', 500, 0, 1000, 4000), null);
  assert.equal(resolvePlayheadFollowScrollLeft('page', 790, 0, 1000, 4000), 110);
});

test('page follow brings a playhead back when it is left outside the viewport', () => {
  assert.equal(resolvePlayheadFollowScrollLeft('page', 50, 600, 1000, 4000), 0);
});

test('center mode keeps the playhead centred and clamps at the sequence end', () => {
  assert.equal(resolvePlayheadFollowScrollLeft('center', 1500, 0, 1000, 4000), 1000);
  assert.equal(resolvePlayheadFollowScrollLeft('center', 3900, 2500, 4000, 4000), 3000);
});

test('off mode and invalid viewports never request automatic scrolling', () => {
  assert.equal(resolvePlayheadFollowScrollLeft('off', 900, 0, 1000, 4000), null);
  assert.equal(resolvePlayheadFollowScrollLeft('page', 900, 0, 0, 4000), null);
});
