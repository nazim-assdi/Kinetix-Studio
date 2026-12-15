import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLocalAiEditPlan } from './localAiDirector';

test('parses a valid local edit plan', () => {
  const result = parseLocalAiEditPlan('{"summary":"Split the selected clip","actions":[{"actionType":"split_clip","targetClipId":"clip-1","time":3}]}');
  assert.equal(result.summary, 'Split the selected clip');
  assert.equal(result.actions.length, 1);
});
test('accepts read-only project analysis without timeline actions', () => {
  const result = parseLocalAiEditPlan('{"summary":"The project has 12 clips and one unused media item.","actions":[]}');
  assert.equal(result.actions.length, 0);
  assert.match(result.summary, /12 clips/);
});
test('extracts final response JSON after echoed context and markdown fences', () => {
  const result = parseLocalAiEditPlan('Context: {"projectName":"Demo","clipCount":2}\n```json\n{"summary":"Review complete","actions":[]}\n```');
  assert.equal(result.summary, 'Review complete');
  assert.equal(result.actions.length, 0);
});
test('drops unsupported actions but retains the explanation', () => {
  const result = parseLocalAiEditPlan('{"summary":"This operation is not supported.","actions":[{"actionType":"create_media_bin"}]}');
  assert.equal(result.actions.length, 0);
  assert.equal(result.summary, 'This operation is not supported.');
});
test('rejects an unreadable response', () => {
  assert.throws(() => parseLocalAiEditPlan('I could not understand this request.'), /no readable response/i);
});
