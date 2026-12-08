import * as THREE from 'three';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';

type SharedTransformKey = {
  time: number;
  position: [number, number, number];
  quaternion: [number, number, number, number];
  scale: [number, number, number];
  easing?: 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out' | 'bezier';
  bezier?: [number, number, number, number];
  easingByProperty?: Partial<Record<'position' | 'rotation' | 'scale', 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out' | 'bezier'>>;
  bezierByProperty?: Partial<Record<'position' | 'rotation' | 'scale', [number, number, number, number]>>;
  fov?: number;
};

const RUNTIME_USER_DATA_KEYS = new Set([
  'kinetixSimulation', 'kinetixVolumeRig', 'kinetixGoboTexture',
  'kinetixMaskBaseColorArray', 'kinetixMaskMaterialVertexColors',
]);

function copySerializableUserData(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'undefined' || typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint') return undefined;
  if (value instanceof THREE.Object3D || value instanceof THREE.Texture || value instanceof Map || value instanceof Set) return undefined;
  if (ArrayBuffer.isView(value)) {
    const values = Array.from(value as unknown as ArrayLike<number>);
    return values.length > 16384 ? values.slice(0, 16384) : values;
  }
  if (Array.isArray(value)) return value.map((item) => copySerializableUserData(item, seen)).filter((item) => item !== undefined);
  if (typeof value !== 'object' || seen.has(value)) return undefined;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return undefined;
  seen.add(value);
  const output: Record<string, unknown> = {};
  Object.entries(value as Record<string, unknown>).forEach(([key, entry]) => {
    if (RUNTIME_USER_DATA_KEYS.has(key)) return;
    const copied = copySerializableUserData(entry, seen);
    if (copied !== undefined) output[key] = copied;
  });
  seen.delete(value);
  return output;
}

function cloneForSharedScene(source: THREE.Object3D): THREE.Object3D {
  const originals: Array<{ object: THREE.Object3D; userData: THREE.Object3D['userData'] }> = [];
  source.traverse((object) => {
    originals.push({ object, userData: object.userData });
    object.userData = (copySerializableUserData(object.userData) as THREE.Object3D['userData']) ?? {};
  });
  let clone: THREE.Object3D;
  try { clone = cloneSkeleton(source); }
  finally { originals.forEach(({ object, userData }) => { object.userData = userData; }); }

  // clone() normally assigns fresh UUIDs. Preserve authoring IDs so identical
  // edits produce byte-identical documents and do not force Timeline model reloads.
  const clonedObjects: THREE.Object3D[] = [];
  clone.traverse((object) => clonedObjects.push(object));
  originals.forEach(({ object }, index) => {
    if (clonedObjects[index]) clonedObjects[index].uuid = object.uuid;
  });
  clone.traverse((object) => {
    object.userData = (copySerializableUserData(object.userData) as THREE.Object3D['userData']) ?? {};
  });
  return clone;
}

/** Serialize top-level Kinetix objects, excluding viewport-only helpers. */
export function serializeShared3DScene(scene: THREE.Object3D): string {
  const roots: THREE.Object3D[] = [];
  scene.traverse((object) => {
    if (object.userData.kinetixObject !== true) return;
    let parent = object.parent;
    while (parent && parent !== scene) {
      if (parent.userData.kinetixObject === true) return;
      parent = parent.parent;
    }
    roots.push(object);
  });
  if (!roots.length) return '';
  const documentRoot = new THREE.Group();
  documentRoot.uuid = '00000000-0000-4000-8000-000000000001';
  documentRoot.name = 'Kinetix Shared 3D Scene';
  documentRoot.userData.kinetixSharedSceneVersion = 1;
  try {
    roots.forEach((object) => documentRoot.add(cloneForSharedScene(object)));
    // Object3D.position/quaternion/scale can be newer than .matrix between
    // editor events; update the full hierarchy before Object3D.toJSON serializes it.
    documentRoot.updateMatrixWorld(true);
    return JSON.stringify(documentRoot.toJSON());
  } catch (error) {
    console.warn('Kinetix shared 3D scene snapshot was skipped:', error);
    return '';
  }
}

/** Parse a render/edit copy from the canonical project scene document. */
export function parseShared3DScene(document: string): THREE.Group | null {
  if (!document.trim()) return null;
  try {
    const data = JSON.parse(document) as { object?: unknown };
    if (!data || !data.object) return null;
    const loaded = new THREE.ObjectLoader().parse(data as never);
    if ((loaded as THREE.Group).isGroup) return loaded as THREE.Group;
    const wrapper = new THREE.Group();
    wrapper.name = 'Kinetix Shared 3D Scene';
    wrapper.add(loaded);
    return wrapper;
  } catch (error) {
    console.warn('Kinetix shared 3D scene could not be parsed:', error);
    return null;
  }
}

function bezierCoordinate(t: number, a: number, b: number): number {
  const inverse = 1 - t;
  return 3 * inverse * inverse * t * a + 3 * inverse * t * t * b + t * t * t;
}
function bezierProgress(x: number, points: [number, number, number, number]): number {
  const [x1, y1, x2, y2] = points;
  let low = 0, high = 1, parameter = THREE.MathUtils.clamp(x, 0, 1);
  for (let iteration = 0; iteration < 12; iteration++) {
    const estimate = bezierCoordinate(parameter, x1, x2);
    if (Math.abs(estimate - x) < 0.0005) break;
    if (estimate < x) low = parameter; else high = parameter;
    parameter = (low + high) * 0.5;
  }
  return bezierCoordinate(parameter, y1, y2);
}
function easedProgress(progress: number, key: SharedTransformKey): number {
  const t = THREE.MathUtils.clamp(progress, 0, 1);
  if (key.easing === 'ease-in') return t * t;
  if (key.easing === 'ease-out') return 1 - Math.pow(1 - t, 2);
  if (key.easing === 'ease-in-out') return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  if (key.easing === 'bezier') return bezierProgress(t, key.bezier ?? [0.42, 0, 0.58, 1]);
  return t;
}

/** Return a transform keyframe at a playhead time using Studio's frame tolerance. */
export function getSharedSceneKeyframeAtTime(object: THREE.Object3D, time: number): SharedTransformKey | null {
  const keys = (object.userData.transformKeys as SharedTransformKey[] | undefined) ?? [];
  return keys.find((key) => Math.abs(key.time - time) <= 0.015) ?? null;
}
export function hasSharedSceneKeyframeAtTime(object: THREE.Object3D, time: number): boolean {
  return getSharedSceneKeyframeAtTime(object, time) !== null;
}
export function upsertSharedSceneKeyframe(object: THREE.Object3D, time: number): SharedTransformKey {
  const previous = (object.userData.transformKeys as SharedTransformKey[] | undefined) ?? [];
  const existing = getSharedSceneKeyframeAtTime(object, time);
  const key: SharedTransformKey = {
    time: Math.max(0, time),
    position: [object.position.x, object.position.y, object.position.z],
    quaternion: [object.quaternion.x, object.quaternion.y, object.quaternion.z, object.quaternion.w],
    scale: [object.scale.x, object.scale.y, object.scale.z],
    easing: existing?.easing ?? 'bezier',
    bezier: existing?.bezier ?? [0.42, 0, 0.58, 1],
    easingByProperty: existing?.easingByProperty ? { ...existing.easingByProperty } : undefined,
    bezierByProperty: existing?.bezierByProperty ? { ...existing.bezierByProperty } : undefined,
  };
  const camera = object as THREE.PerspectiveCamera;
  if (camera.isPerspectiveCamera) key.fov = camera.fov;
  object.userData.transformKeys = [...previous.filter((item) => Math.abs(item.time - time) > 0.015), key].sort((a, b) => a.time - b.time);
  return key;
}
export function removeSharedSceneKeyframeAtTime(object: THREE.Object3D, time: number): boolean {
  const previous = (object.userData.transformKeys as SharedTransformKey[] | undefined) ?? [];
  const next = previous.filter((key) => Math.abs(key.time - time) > 0.015);
  if (next.length === previous.length) return false;
  object.userData.transformKeys = next;
  return true;
}

/** Evaluate Scene3DStudio transform keys at the active Timeline playhead. */
export function applySharedSceneKeyframes(root: THREE.Object3D, time: number): void {
  root.traverse((object) => {
    const rawKeys = object.userData.transformKeys as SharedTransformKey[] | undefined;
    const keys = rawKeys?.filter((key) =>
      Number.isFinite(key.time) && Array.isArray(key.position) && key.position.length === 3 &&
      Array.isArray(key.quaternion) && key.quaternion.length === 4 &&
      Array.isArray(key.scale) && key.scale.length === 3
    ).sort((a, b) => a.time - b.time);
    if (!keys?.length) return;
    let before = keys[0], after = keys[keys.length - 1];
    for (let index = 0; index < keys.length - 1; index++) {
      if (time >= keys[index].time && time <= keys[index + 1].time) { before = keys[index]; after = keys[index + 1]; break; }
      if (time < keys[0].time) after = keys[0];
      if (time > keys[keys.length - 1].time) before = keys[keys.length - 1];
    }
    const progress = THREE.MathUtils.clamp((time - before.time) / Math.max(0.000001, after.time - before.time), 0, 1);
    const easingKey = (property: 'position' | 'rotation' | 'scale'): SharedTransformKey => ({
      ...before,
      easing: before.easingByProperty?.[property] ?? before.easing,
      bezier: before.bezierByProperty?.[property] ?? before.bezier,
    });
    const positionT = easedProgress(progress, easingKey('position'));
    const rotationT = easedProgress(progress, easingKey('rotation'));
    const scaleT = easedProgress(progress, easingKey('scale'));
    const fovT = easedProgress(progress, before);
    object.position.set(
      THREE.MathUtils.lerp(before.position[0], after.position[0], positionT),
      THREE.MathUtils.lerp(before.position[1], after.position[1], positionT),
      THREE.MathUtils.lerp(before.position[2], after.position[2], positionT),
    );
    object.quaternion.copy(new THREE.Quaternion(...before.quaternion)).slerp(new THREE.Quaternion(...after.quaternion), rotationT);
    object.scale.set(
      THREE.MathUtils.lerp(before.scale[0], after.scale[0], scaleT),
      THREE.MathUtils.lerp(before.scale[1], after.scale[1], scaleT),
      THREE.MathUtils.lerp(before.scale[2], after.scale[2], scaleT),
    );
    const camera = object as THREE.PerspectiveCamera;
    if (camera.isPerspectiveCamera && (typeof before.fov === 'number' || typeof after.fov === 'number')) {
      const fromFov = typeof before.fov === 'number' ? before.fov : camera.fov;
      const toFov = typeof after.fov === 'number' ? after.fov : fromFov;
      camera.fov = THREE.MathUtils.clamp(THREE.MathUtils.lerp(fromFov, toFov, fovT), 5, 150);
      camera.updateProjectionMatrix();
    }
  });
  root.updateMatrixWorld(true);
}
