import type { AnimatableProperty, PropertyLink, TimelineClip, TransformState } from '../types/editor';
import { evaluateClipTransform } from './keyframes';
import { resolveWorldTransform } from './math3d';
import { invertMatrix4, matrix4FromTransform, multiplyMatrix4 } from './matrix4';

export function wouldCreateParentCycle(clips: TimelineClip[], childId: string, parentId: string | null): boolean {
  if (!parentId) return false;
  if (childId === parentId) return true;
  const byId = new Map(clips.map((clip) => [clip.id, clip]));
  const visited = new Set<string>();
  let current = byId.get(parentId);
  while (current) {
    if (current.id === childId || visited.has(current.id)) return true;
    visited.add(current.id);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return false;
}

/** Keep the exact evaluated affine world matrix when changing parents. */
export function reparentClipKeepWorld(clips: TimelineClip[], clipId: string, parentId: string | null, globalTime: number): TimelineClip[] | null {
  const child = clips.find((clip) => clip.id === clipId);
  if (!child || (parentId && !clips.some((clip) => clip.id === parentId))) return null;
  if (wouldCreateParentCycle(clips, clipId, parentId)) return null;
  if ((child.parentId ?? null) === parentId) return clips;

  const worldBefore = resolveWorldTransform(child, clips, globalTime);
  const parent = parentId ? clips.find((clip) => clip.id === parentId) : undefined;
  const parentWorld = parent ? resolveWorldTransform(parent, clips, globalTime) : null;
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const parentInverse = parentWorld ? invertMatrix4(parentWorld.matrix) : identity;
  const localTransform = evaluateClipTransform(child, globalTime, clips);
  const localInverse = invertMatrix4(matrix4FromTransform(localTransform));
  // Singular matrices have no unique inverse; reject instead of introducing a snap.
  if (!parentInverse || !localInverse) return null;
  const parentOffsetMatrix = multiplyMatrix4(multiplyMatrix4(parentInverse, worldBefore.matrix), localInverse);
  const newParentOpacity = parentWorld?.opacity ?? 100;
  const localOpacity = localTransform.opacity;
  const parentOffsetOpacity = localOpacity <= 0.0001 || newParentOpacity <= 0.0001
    ? (worldBefore.opacity <= 0.0001 ? 0 : 100)
    : Math.max(0, Math.min(10000, worldBefore.opacity * 10000 / (newParentOpacity * localOpacity)));
  return clips.map((clip) => clip.id === clipId
    ? { ...clip, parentId, parentOffset: undefined, parentOffsetMatrix, parentOffsetOpacity }
    : clip
  );
}

export function wouldCreatePropertyLinkCycle(clips: TimelineClip[], targetClipId: string, targetProperty: AnimatableProperty, nextLink: PropertyLink | null): boolean {
  if (!nextLink || nextLink.sourceProperty.startsWith('controller:')) return false;
  const byId = new Map(clips.map((clip) => [clip.id, clip]));
  if (!byId.has(nextLink.sourceClipId)) return true;
  const visited = new Set<string>();
  const visit = (clipId: string, property: AnimatableProperty): boolean => {
    if (clipId === targetClipId && property === targetProperty) return true;
    const key = `${clipId}:${property}`;
    if (visited.has(key)) return false;
    visited.add(key);
    const link = byId.get(clipId)?.propertyLinks?.[property];
    if (!link || link.enabled === false || link.sourceProperty.startsWith('controller:')) return false;
    return visit(link.sourceClipId, link.sourceProperty as AnimatableProperty);
  };
  return visit(nextLink.sourceClipId, nextLink.sourceProperty as AnimatableProperty);
}
