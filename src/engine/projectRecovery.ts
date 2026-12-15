export type ProjectRecoveryReason =
  | 'scheduled-autosave'
  | 'manual-save'
  | 'before-open'
  | 'before-restore';

export interface ProjectRecoveryPoint {
  id: string;
  projectId: string;
  projectName: string;
  savedAt: string;
  reason: ProjectRecoveryReason;
  clipCount: number;
  assetCount: number;
}

export const PROJECT_RECOVERY_LIMIT = 6;
export const PROJECT_RECOVERY_INTERVAL_MS = 15 * 60 * 1000;

function timestamp(value: string | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function isProjectRecoveryPointDue(
  latestSavedAt: string | undefined,
  now = Date.now(),
  intervalMs = PROJECT_RECOVERY_INTERVAL_MS
): boolean {
  if (!Number.isFinite(now) || !Number.isFinite(intervalMs) || intervalMs < 0) return false;
  const latest = timestamp(latestSavedAt);
  return latest === 0 || now - latest >= intervalMs;
}

export function sortProjectRecoveryPoints(
  points: ProjectRecoveryPoint[],
  maxPoints = PROJECT_RECOVERY_LIMIT
): ProjectRecoveryPoint[] {
  const safeLimit = Math.max(0, Math.floor(maxPoints));
  const unique = new Map<string, ProjectRecoveryPoint>();
  for (const point of points) {
    if (!point || typeof point.id !== 'string' || !point.id || typeof point.savedAt !== 'string') continue;
    if (!unique.has(point.id)) unique.set(point.id, point);
  }
  return [...unique.values()]
    .sort((a, b) => timestamp(b.savedAt) - timestamp(a.savedAt))
    .slice(0, safeLimit);
}
