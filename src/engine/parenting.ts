import type { AnimatableProperty, PropertyLink, TimelineClip, TransformState } from '../types/editor';
import { evaluateClipTransform } from './keyframes';
import { composeWorldTransforms, identityWorldTransform, invertWorldTransform, resolveWorldTransform, worldTransformFromState, worldTransformToState } from './math3d';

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

/** Keep evaluated world TRS identical at the reparent frame without rewriting keyframes or expressions. */
export function reparentClipKeepWorld(clips: TimelineClip[], clipId: string, parentId: string | null, globalTime: number): TimelineClip[] | null {
  const child = clips.find((clip) => clip.id === clipId);
  if (!child || (parentId && !clips.some((clip) => clip.id === parentId))) return null;
  if (wouldCreateParentCycle(clips, clipId, parentId)) return null;
  if ((child.parentId ?? null) === parentId) return clips;
  const worldBefore = resolveWorldTransform(child, clips, globalTime);
  const parent = parentId ? clips.find((clip) => clip.id === parentId) : undefined;
  const parentWorld = parent ? resolveWorldTransform(parent, clips, globalTime) : identityWorldTransform();
  const localWorld = worldTransformFromState(evaluateClipTransform(child, globalTime, clips));
  const offset = composeWorldTransforms(composeWorldTransforms(invertWorldTransform(parentWorld), worldBefore), invertWorldTransform(localWorld));
  const parentOffset: TransformState = worldTransformToState(offset);
  return clips.map((clip) => clip.id === clipId ? { ...clip, parentId, parentOffset } : clip);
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
