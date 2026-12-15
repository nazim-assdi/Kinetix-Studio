import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isProjectRecoveryPointDue,
  PROJECT_RECOVERY_INTERVAL_MS,
  PROJECT_RECOVERY_LIMIT,
  sortProjectRecoveryPoints,
  type ProjectRecoveryPoint,
} from './projectRecovery';

function point(id: string, savedAt: string): ProjectRecoveryPoint {
  return {
    id, projectId: 'project-a', projectName: 'Demo',
    savedAt, reason: 'scheduled-autosave', clipCount: 4, assetCount: 3,
  };
}

test('recovery checkpoints are scheduled at a bounded interval', () => {
  const now = Date.parse('2026-12-15T12:00:00.000Z');
  assert.equal(isProjectRecoveryPointDue(undefined, now), true);
  assert.equal(isProjectRecoveryPointDue('2026-12-15T11:40:00.000Z', now), true);
  assert.equal(isProjectRecoveryPointDue('2026-12-15T11:50:01.000Z', now), false);
  assert.equal(isProjectRecoveryPointDue('not-a-date', now), true);
  assert.equal(isProjectRecoveryPointDue('2026-12-15T11:00:00.000Z', now, 0), true);
  assert.equal(PROJECT_RECOVERY_INTERVAL_MS, 15 * 60 * 1000);
});

test('recovery history sorts newest first, removes duplicate IDs and caps retained versions', () => {
  const entries = Array.from({ length: PROJECT_RECOVERY_LIMIT + 3 }, (_, index) =>
    point(`r${index}`, new Date(Date.parse('2026-12-15T10:00:00.000Z') + index * 1000).toISOString())
  );
  const result = sortProjectRecoveryPoints([entries[0], ...entries.slice(1), point('r1', '2026-12-15T23:00:00.000Z')]);
  assert.equal(result.length, PROJECT_RECOVERY_LIMIT);
  assert.equal(result[0].id, `r${PROJECT_RECOVERY_LIMIT + 2}`);
  assert.equal(result.some((entry) => entry.id === 'r1' && entry.savedAt === '2026-12-15T23:00:00.000Z'), false);
  assert.equal(new Set(result.map((entry) => entry.id)).size, result.length);
});

test('recovery history handles invalid limits and invalid entries safely', () => {
  const result = sortProjectRecoveryPoints([
    point('good', '2026-12-15T10:00:00.000Z'),
    { ...point('', 'bad') },
    { ...point('bad-date', 'bad') },
  ], 1);
  assert.deepEqual(result.map((entry) => entry.id), ['good']);
  assert.deepEqual(sortProjectRecoveryPoints([point('good', '2026-12-15T10:00:00.000Z')], 0), []);
});
