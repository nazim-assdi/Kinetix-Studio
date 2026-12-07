import { TimelineClip, TransformState } from '../types/editor';
import { evaluateClipTransform } from './keyframes';
import { clamp } from './timecode';

export type Vector3 = { x: number; y: number; z: number };
export type Quaternion = { x: number; y: number; z: number; w: number };

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;
const IDENTITY_QUATERNION: Quaternion = { x: 0, y: 0, z: 0, w: 1 };

export interface WorldTransform3D extends Vector3 {
  anchorX?: number;
  anchorY?: number;
  anchorZ?: number;
  scale: number;
  scaleX?: number;
  scaleY?: number;
  scaleZ?: number;
  rotation: number;
  rotationX: number;
  rotationY: number;
  opacity: number;
  /** Full world orientation, composed from every parent and local transform. */
  orientation?: Quaternion;
}

/** Samples a normalized grayscale gobo mask using nearest-pixel lookup. */
export function sampleGoboImageMask(
  pixels: readonly number[],
  imageWidth: number,
  imageHeight: number,
  u: number,
  v: number
): number {
  if (!Number.isFinite(u) || !Number.isFinite(v) || u < 0 || u > 1 || v < 0 || v > 1) return 0;
  const width = Math.max(1, Math.floor(imageWidth));
  const height = Math.max(1, Math.floor(imageHeight));
  if (pixels.length < width * height) return 0;
  const x = Math.min(width - 1, Math.max(0, Math.round(u * (width - 1))));
  const y = Math.min(height - 1, Math.max(0, Math.round(v * (height - 1))));
  return clamp((pixels[y * width + x] ?? 0) / 255, 0, 1);
}

/** Builds a normalized polygon-aperture blur kernel. */
export function createPolygonalApertureKernel(
  radius: number,
  blades: number,
  rotationDegrees: number = 0
): Array<{ x: number; y: number; weight: number }> {
  const safeRadius = Math.max(0, radius);
  const sides = Math.max(3, Math.min(16, Math.round(blades)));
  if (safeRadius <= 0) return [{ x: 0, y: 0, weight: 1 }];
  const samples: Array<{ x: number; y: number; weight: number }> = [
    { x: 0, y: 0, weight: 1 },
  ];
  const phase = (rotationDegrees * Math.PI) / 180;
  for (const ring of [0.56, 1]) {
    for (let index = 0; index < sides; index++) {
      const angle = phase + (index / sides) * Math.PI * 2;
      samples.push({
        x: Math.cos(angle) * safeRadius * ring,
        y: Math.sin(angle) * safeRadius * ring,
        weight: 1,
      });
    }
  }
  const totalWeight = samples.reduce((total, sample) => total + sample.weight, 0);
  return samples.map((sample) => ({ ...sample, weight: sample.weight / totalWeight }));
}

export function quaternionMultiply(a: Quaternion, b: Quaternion): Quaternion {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

export function quaternionFromEuler(
  rotationX: number,
  rotationY: number,
  rotationZ: number
): Quaternion {
  const hx = rotationX * DEG * 0.5;
  const hy = rotationY * DEG * 0.5;
  const hz = rotationZ * DEG * 0.5;
  const qx = { x: Math.sin(hx), y: 0, z: 0, w: Math.cos(hx) };
  const qy = { x: 0, y: Math.sin(hy), z: 0, w: Math.cos(hy) };
  const qz = { x: 0, y: 0, z: Math.sin(hz), w: Math.cos(hz) };
  return quaternionMultiply(quaternionMultiply(qz, qy), qx);
}

export function rotateVector3(vector: Vector3, orientation: Quaternion): Vector3 {
  const qv: Quaternion = { x: vector.x, y: vector.y, z: vector.z, w: 0 };
  const inverse: Quaternion = {
    x: -orientation.x,
    y: -orientation.y,
    z: -orientation.z,
    w: orientation.w,
  };
  const rotated = quaternionMultiply(
    quaternionMultiply(orientation, qv),
    inverse
  );
  return { x: rotated.x, y: rotated.y, z: rotated.z };
}

function getWorldOrientation(world: WorldTransform3D): Quaternion {
  return world.orientation ?? quaternionFromEuler(world.rotationX, world.rotationY, world.rotation);
}

function normalizeQuaternion(q: Quaternion): Quaternion {
  const length = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  return { x: q.x / length, y: q.y / length, z: q.z / length, w: q.w / length };
}

function quaternionToEuler(qInput: Quaternion): {
  rotationX: number;
  rotationY: number;
  rotation: number;
} {
  const q = normalizeQuaternion(qInput);
  const sinX = 2 * (q.w * q.x + q.y * q.z);
  const cosX = 1 - 2 * (q.x * q.x + q.y * q.y);
  const sinY = 2 * (q.w * q.y - q.z * q.x);
  const sinZ = 2 * (q.w * q.z + q.x * q.y);
  const cosZ = 1 - 2 * (q.y * q.y + q.z * q.z);
  return {
    rotationX: Math.atan2(sinX, cosX) * RAD,
    rotationY: Math.asin(clamp(sinY, -1, 1)) * RAD,
    rotation: Math.atan2(sinZ, cosZ) * RAD,
  };
}

/**
 * Resolves the complete 3D parent hierarchy.
 * Local translation is transformed by the parent's world quaternion and scale;
 * local orientation is composed with the parent's quaternion (Z * Y * X Euler order).
 */
export function resolveWorldTransform(
  clip: TimelineClip,
  allClips: TimelineClip[],
  globalTime: number
): WorldTransform3D {
  const chain: TransformState[] = [];
  const visited = new Set<string>();
  let current: TimelineClip | undefined = clip;

  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    chain.push(evaluateClipTransform(current, globalTime));
    if (!current.parentId) break;
    current = allClips.find((candidate) => candidate.id === current!.parentId);
  }

  let position: Vector3 = { x: 0, y: 0, z: 0 };
  let scaleX = 100;
  let scaleY = 100;
  let scaleZ = 100;
  let opacity = 100;
  let orientation = IDENTITY_QUATERNION;

  for (let index = chain.length - 1; index >= 0; index--) {
    const tf = chain[index];
    const localOffset = rotateVector3({
      x: tf.x * (scaleX / 100),
      y: tf.y * (scaleY / 100),
      z: tf.z * (scaleZ / 100),
    }, orientation);
    position = {
      x: position.x + localOffset.x,
      y: position.y + localOffset.y,
      z: position.z + localOffset.z,
    };

    const localOrientation = quaternionMultiply(
      quaternionFromEuler(tf.orientationX ?? 0, tf.orientationY ?? 0, tf.orientationZ ?? 0),
      quaternionFromEuler(tf.rotationX, tf.rotationY, tf.rotation)
    );
    orientation = normalizeQuaternion(quaternionMultiply(orientation, localOrientation));
    scaleX = (scaleX * (tf.scaleX ?? tf.scale)) / 100;
    scaleY = (scaleY * (tf.scaleY ?? tf.scale)) / 100;
    scaleZ = (scaleZ * (tf.scaleZ ?? tf.scale)) / 100;
    opacity = (opacity * tf.opacity) / 100;
  }

  const euler = quaternionToEuler(orientation);
  const scale = (scaleX + scaleY + scaleZ) / 3;
  return {
    ...position,
    anchorX: chain[0]?.anchorX ?? 0,
    anchorY: chain[0]?.anchorY ?? 0,
    anchorZ: chain[0]?.anchorZ ?? 0,
    scale,
    scaleX,
    scaleY,
    scaleZ,
    rotation: euler.rotation,
    rotationX: euler.rotationX,
    rotationY: euler.rotationY,
    opacity,
    orientation,
  };
}

/**
 * Reparents a clip without making it jump on the current frame.
 * The current world pose is converted to the new parent's local coordinate space.
 * Existing transform keyframes are converted against the parent's pose at link time,
 * so subsequent parent animation is inherited instead of being cancelled out.
 */
export function reparentClipPreservingWorldTransform(
  clip: TimelineClip,
  newParentId: string | null,
  allClips: TimelineClip[],
  globalTime: number
): TimelineClip {
  const safeParentId = newParentId || null;
  if (safeParentId === clip.id) throw new Error('A clip cannot parent itself.');
  if (safeParentId === (clip.parentId ?? null)) return clip;

  const parentClip = safeParentId
    ? allClips.find((candidate) => candidate.id === safeParentId)
    : undefined;
  if (safeParentId && !parentClip) throw new Error('The selected parent layer no longer exists.');

  // Reject descendant links and pre-existing cycles before evaluating transforms.
  const visited = new Set<string>();
  let cursor = parentClip;
  while (cursor) {
    if (cursor.id === clip.id) throw new Error('Parenting would create a circular layer hierarchy.');
    if (visited.has(cursor.id)) throw new Error('The selected parent already belongs to a circular hierarchy.');
    visited.add(cursor.id);
    cursor = cursor.parentId
      ? allClips.find((candidate) => candidate.id === cursor!.parentId)
      : undefined;
  }

  const identityWorld: WorldTransform3D = {
    x: 0, y: 0, z: 0, anchorX: 0, anchorY: 0, anchorZ: 0,
    scale: 100, scaleX: 100, scaleY: 100, scaleZ: 100,
    rotation: 0, rotationX: 0, rotationY: 0, opacity: 100,
    orientation: IDENTITY_QUATERNION,
  };
  const parentWorld = parentClip
    ? resolveWorldTransform(parentClip, allClips, globalTime)
    : identityWorld;
  const childWorld = resolveWorldTransform(clip, allClips, globalTime);
  const parentOrientation = parentWorld.orientation ?? quaternionFromEuler(
    parentWorld.rotationX, parentWorld.rotationY, parentWorld.rotation
  );
  const inverseParent: Quaternion = {
    x: -parentOrientation.x,
    y: -parentOrientation.y,
    z: -parentOrientation.z,
    w: parentOrientation.w,
  };
  const safeParentScale = Math.abs(parentWorld.scale) > 0.0001 ? parentWorld.scale : 100;
  const parentScaleX = parentWorld.scaleX ?? parentWorld.scale;
  const parentScaleY = parentWorld.scaleY ?? parentWorld.scale;
  const parentScaleZ = parentWorld.scaleZ ?? parentWorld.scale;
  const safeParentScaleX = Math.abs(parentScaleX) > 0.0001 ? parentScaleX : safeParentScale;
  const safeParentScaleY = Math.abs(parentScaleY) > 0.0001 ? parentScaleY : safeParentScale;
  const safeParentScaleZ = Math.abs(parentScaleZ) > 0.0001 ? parentScaleZ : safeParentScale;
  const safeParentOpacity = parentWorld.opacity > 0.0001 ? parentWorld.opacity : 100;

  const worldToLocal = (world: WorldTransform3D): TransformState => {
    const relativePosition = rotateVector3({
      x: world.x - parentWorld.x,
      y: world.y - parentWorld.y,
      z: world.z - parentWorld.z,
    }, inverseParent);
    const localOrientation = normalizeQuaternion(quaternionMultiply(
      inverseParent,
      world.orientation ?? quaternionFromEuler(world.rotationX, world.rotationY, world.rotation)
    ));
    const localEuler = quaternionToEuler(localOrientation);
    return {
      ...clip.transform,
      x: relativePosition.x * 100 / safeParentScaleX,
      y: relativePosition.y * 100 / safeParentScaleY,
      z: relativePosition.z * 100 / safeParentScaleZ,
      anchorZ: world.anchorZ ?? 0,
      scale: world.scale * 100 / safeParentScale,
      scaleX: (world.scaleX ?? world.scale) * 100 / safeParentScaleX,
      scaleY: (world.scaleY ?? world.scale) * 100 / safeParentScaleY,
      scaleZ: (world.scaleZ ?? world.scale) * 100 / safeParentScaleZ,
      rotation: localEuler.rotation,
      rotationX: localEuler.rotationX,
      rotationY: localEuler.rotationY,
      orientationX: 0,
      orientationY: 0,
      orientationZ: 0,
      opacity: Math.max(0, Math.min(100, world.opacity * 100 / safeParentOpacity)),
    };
  };

  const transform = worldToLocal(childWorld);
  const keyframes = { ...clip.keyframes };
  const animatedProperties = ['x', 'y', 'z', 'anchorZ', 'scale', 'scaleX', 'scaleY', 'scaleZ', 'rotation', 'rotationX', 'rotationY', 'orientationX', 'orientationY', 'orientationZ', 'opacity'] as const;
  for (const property of animatedProperties) {
    const frames = clip.keyframes[property];
    if (!frames?.length) continue;
    keyframes[property] = frames.map((frame) => {
      const frameWorldTime = clip.start + frame.time;
      const frameWorld = resolveWorldTransform(clip, allClips, frameWorldTime);
      const localAtFrame = worldToLocal(frameWorld);
      return { ...frame, value: localAtFrame[property] ?? 0 };
    });
  }

  return {
    ...clip,
    parentId: safeParentId,
    transform,
    keyframes,
  };
}

/** Applies an alpha track matte in-place without changing target RGB values. */
export function applyAlphaMatteToPixels(
  targetRgba: Uint8ClampedArray,
  matteRgba: Uint8ClampedArray,
  inverted = false
): void {
  const length = Math.min(targetRgba.length, matteRgba.length);
  for (let index = 0; index < length; index += 4) {
    const matteAlpha = matteRgba[index + 3] / 255;
    const coverage = inverted ? 1 - matteAlpha : matteAlpha;
    targetRgba[index + 3] = Math.round(targetRgba[index + 3] * coverage);
  }
}

export interface CameraViewState {
  position: Vector3;
  inverseOrientation: Quaternion;
  focalPixels: number;
  nearClip: number;
  farClip: number;
  lensShiftPixelsX: number;
  lensShiftPixelsY: number;
  focusDistance: number;
}

/** Resolves the active camera's world pose and physical lens parameters once per frame. */
export function resolveCameraViewState(
  cameraClip: TimelineClip | null,
  allClips: TimelineClip[],
  globalTime: number,
  compWidth: number,
  compHeight: number = compWidth
): CameraViewState {
  let position: Vector3 = { x: 0, y: 0, z: -900 };
  let orientation = IDENTITY_QUATERNION;
  let focalLength = 35;
  let sensorWidth = 36;
  let nearClip = 10;
  let farClip = 100000;
  let lensShiftX = 0;
  let lensShiftY = 0;
  let focusDistance = 900;

  if (cameraClip?.cameraProps) {
    const props = cameraClip.cameraProps;
    const cameraWorld = resolveWorldTransform(cameraClip, allClips, globalTime);
    position = { x: cameraWorld.x, y: cameraWorld.y, z: -900 + cameraWorld.z };
    focalLength = clamp(props.focalLength || 35, 4, 500);
    sensorWidth = clamp(props.sensorWidth ?? 36, 8, 100);
    nearClip = clamp(props.nearClip ?? 10, 0.1, 1000);
    farClip = Math.max(nearClip + 1, props.farClip ?? 100000);
    lensShiftX = clamp(props.lensShiftX ?? 0, -20, 20) / 100 * compWidth;
    lensShiftY = clamp(props.lensShiftY ?? 0, -20, 20) / 100 * compHeight;

    const targetClip = props.targetClipId
      ? allClips.find((clip) => clip.id === props.targetClipId && clip.id !== cameraClip.id)
      : undefined;
    const targetWorld = targetClip ? resolveWorldTransform(targetClip, allClips, globalTime) : null;
    const useTarget = props.cameraMode === 'two-node' || props.useTarget;
    if (useTarget) {
      const target = targetWorld
        ? { x: targetWorld.x, y: targetWorld.y, z: -900 + targetWorld.z }
        : { x: props.lookAtX, y: props.lookAtY, z: props.lookAtZ };
      const direction = {
        x: target.x - position.x,
        y: target.y - position.y,
        z: target.z - position.z,
      };
      const horizontalLength = Math.max(0.0001, Math.hypot(direction.x, direction.z));
      const yaw = Math.atan2(direction.x, direction.z) * RAD;
      const pitch = -Math.atan2(direction.y, horizontalLength) * RAD;
      orientation = quaternionFromEuler(pitch, yaw, cameraWorld.rotation);
    } else {
      orientation = cameraWorld.orientation ?? quaternionFromEuler(
        cameraWorld.rotationX,
        cameraWorld.rotationY,
        cameraWorld.rotation
      );
    }

    const focusTarget = props.focusTargetClipId
      ? allClips.find((clip) => clip.id === props.focusTargetClipId && clip.id !== cameraClip.id)
      : undefined;
    if (focusTarget) {
      const focusWorld = resolveWorldTransform(focusTarget, allClips, globalTime);
      focusDistance = Math.max(0.001, Math.hypot(
        focusWorld.x - position.x,
        focusWorld.y - position.y,
        (-900 + focusWorld.z) - position.z
      ));
    } else {
      focusDistance = Math.max(0.001, props.focusDistance ?? 900);
    }

    // Deterministic multi-frequency handheld noise keeps the preview stable
    // when the same frame is rendered again or exported.
    const amplitude = Math.max(0, props.shakeAmplitude ?? 0);
    const frequency = Math.max(0, props.shakeFrequency ?? 0);
    if (amplitude > 0 && frequency > 0) {
      const phase = globalTime * frequency * Math.PI * 2;
      position = {
        x: position.x + amplitude * (Math.sin(phase * 1.71) + 0.35 * Math.sin(phase * 2.63)) * 0.45,
        y: position.y + amplitude * (Math.sin(phase * 1.13 + 1.2) + 0.3 * Math.sin(phase * 3.17)) * 0.35,
        z: position.z + amplitude * Math.sin(phase * 0.73 + 2.1) * 0.18,
      };
      const shakeRotation = quaternionFromEuler(
        Math.sin(phase * 1.31) * amplitude * 0.035,
        Math.sin(phase * 1.79 + 0.8) * amplitude * 0.035,
        Math.sin(phase * 0.91 + 1.6) * amplitude * 0.025
      );
      orientation = normalizeQuaternion(quaternionMultiply(orientation, shakeRotation));
    }
  }

  return {
    position,
    inverseOrientation: {
      x: -orientation.x,
      y: -orientation.y,
      z: -orientation.z,
      w: orientation.w,
    },
    focalPixels: (compWidth * focalLength) / sensorWidth,
    nearClip,
    farClip,
    lensShiftPixelsX: lensShiftX,
    lensShiftPixelsY: lensShiftY,
    focusDistance,
  };
}

/** Projects a point on a layer's local plane through the active camera. */
export function projectLayerPointThroughCamera(
  world: WorldTransform3D,
  cameraClip: TimelineClip | null,
  allClips: TimelineClip[],
  globalTime: number,
  compWidth: number,
  compHeight: number,
  localX: number,
  localY: number,
  localZ = 0,
  cameraState?: CameraViewState
): { x: number; y: number; depth: number; visible: boolean } {
  const camera = cameraState ?? resolveCameraViewState(cameraClip, allClips, globalTime, compWidth, compHeight);
  const localOffset = rotateVector3(
    {
      x: localX * world.scale / 100,
      y: localY * world.scale / 100,
      z: localZ * world.scale / 100,
    },
    getWorldOrientation(world)
  );
  const worldPoint = {
    x: world.x + localOffset.x,
    y: world.y + localOffset.y,
    z: world.z + localOffset.z,
  };
  const view = rotateVector3(
    {
      x: worldPoint.x - camera.position.x,
      y: worldPoint.y - camera.position.y,
      z: worldPoint.z - camera.position.z,
    },
    camera.inverseOrientation
  );
  const visible = view.z >= camera.nearClip && view.z <= camera.farClip;
  if (!visible) return { x: 0, y: 0, depth: view.z, visible: false };
  return {
    x: compWidth / 2 + camera.lensShiftPixelsX + camera.focalPixels * view.x / view.z,
    y: compHeight / 2 + camera.lensShiftPixelsY + camera.focalPixels * view.y / view.z,
    depth: view.z,
    visible: true,
  };
}

export interface CameraProjectionResult {
  screenX: number;
  screenY: number;
  perspectiveScale: number;
  /** Local X/Y plane basis decomposed into Canvas2D rotate + shear + scale. */
  skewX: number;
  scaleX: number;
  scaleY: number;
  rotationRad: number;
  visible: boolean;
  depthZ: number;
}

/**
 * Physically based pinhole-camera projection for a 3D layer plane.
 * Camera +Z is forward, +Y is down, and all rotations (including camera roll)
 * are evaluated as quaternions. Focal length is interpreted against a 36mm sensor.
 */
export function projectLayerThroughCamera(
  world: WorldTransform3D,
  cameraClip: TimelineClip | null,
  allClips: TimelineClip[],
  globalTime: number,
  compWidth: number,
  compHeight: number
): CameraProjectionResult {
  const camera = resolveCameraViewState(cameraClip, allClips, globalTime, compWidth, compHeight);
  const cameraPosition = camera.position;
  const cameraInverse = camera.inverseOrientation;
  const focalPx = camera.focalPixels;
  const nearClip = camera.nearClip;
  const farClip = camera.farClip;
  const anchorOffset = rotateVector3({ x: 0, y: 0, z: -(world.anchorZ ?? 0) }, getWorldOrientation(world));
  const objectOrigin = { x: world.x + anchorOffset.x, y: world.y + anchorOffset.y, z: world.z + anchorOffset.z };
  const relative = {
    x: objectOrigin.x - cameraPosition.x,
    y: objectOrigin.y - cameraPosition.y,
    z: objectOrigin.z - cameraPosition.z,
  };
  const viewCenter = rotateVector3(relative, cameraInverse);
  const depth = viewCenter.z;
  const safeDepth = Math.max(nearClip, depth);
  const perspectiveScale = focalPx / safeDepth;

  const worldAxisX = rotateVector3({ x: 1, y: 0, z: 0 }, getWorldOrientation(world));
  const worldAxisY = rotateVector3({ x: 0, y: 1, z: 0 }, getWorldOrientation(world));
  const viewAxisX = rotateVector3(worldAxisX, cameraInverse);
  const viewAxisY = rotateVector3(worldAxisY, cameraInverse);
  const layerScaleX = (world.scaleX ?? world.scale) / 100;
  const layerScaleY = (world.scaleY ?? world.scale) / 100;
  const ux = viewAxisX.x * layerScaleX;
  const uy = viewAxisX.y * layerScaleX;
  const uz = viewAxisX.z * layerScaleX;
  const vx = viewAxisY.x * layerScaleY;
  const vy = viewAxisY.y * layerScaleY;
  const vz = viewAxisY.z * layerScaleY;

  // Differential of the perspective divide at the layer origin.
  const depthSquared = safeDepth * safeDepth;
  const a = focalPx * (ux * safeDepth - viewCenter.x * uz) / depthSquared;
  const b = focalPx * (uy * safeDepth - viewCenter.y * uz) / depthSquared;
  const c = focalPx * (vx * safeDepth - viewCenter.x * vz) / depthSquared;
  const d = focalPx * (vy * safeDepth - viewCenter.y * vz) / depthSquared;
  const rotationRad = Math.atan2(b, a);
  const cosRotation = Math.cos(rotationRad);
  const sinRotation = Math.sin(rotationRad);
  const scaleXActual = Math.hypot(a, b);
  const shearX = cosRotation * c + sinRotation * d;
  const scaleYActual = -sinRotation * c + cosRotation * d;

  return {
    screenX: compWidth / 2 + camera.lensShiftPixelsX + viewCenter.x * perspectiveScale,
    screenY: compHeight / 2 + camera.lensShiftPixelsY + viewCenter.y * perspectiveScale,
    perspectiveScale,
    scaleX: scaleXActual / Math.max(0.0001, perspectiveScale),
    scaleY: scaleYActual / Math.max(0.0001, perspectiveScale),
    skewX: Math.abs(scaleYActual) > 0.0001 ? shearX / scaleYActual : 0,
    rotationRad,
    visible: depth >= nearClip && depth <= farClip,
    depthZ: depth,
  };
}

export interface LightShading {
  brightnessFactor: number;
  tintColor: string;
  tintAlpha: number;
}

function kelvinToHex(kelvin: number): string {
  const temperature = clamp(kelvin, 1000, 40000) / 100;
  let red: number;
  let green: number;
  let blue: number;
  if (temperature <= 66) {
    red = 255;
    green = 99.4708025861 * Math.log(Math.max(1, temperature)) - 161.1195681661;
    blue = temperature <= 19 ? 0 : 138.5177312231 * Math.log(temperature - 10) - 305.0447927307;
  } else {
    red = 329.698727446 * Math.pow(temperature - 60, -0.1332047592);
    green = 288.1221695283 * Math.pow(temperature - 60, -0.0755148492);
    blue = 255;
  }
  const channel = (value: number) => Math.round(clamp(value, 0, 255)).toString(16).padStart(2, '0');
  return '#' + channel(red) + channel(green) + channel(blue);
}

function smoothStep(edge0: number, edge1: number, value: number): number {
  if (edge0 === edge1) return value >= edge1 ? 1 : 0;
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Computes the 2.5D compositor's directional, point, spot, area and environment-fill response. */
export function computeLightShading(
  layerWorld: WorldTransform3D,
  lights: TimelineClip[],
  allClips: TimelineClip[],
  globalTime: number
): LightShading {
  if (lights.length === 0) {
    return { brightnessFactor: 1, tintColor: '#ffffff', tintAlpha: 0 };
  }

  let totalLight = 0.22;
  let dominantTint = '#ffffff';
  let highestContribution = 0;
  const normal = rotateVector3({ x: 0, y: 0, z: -1 }, getWorldOrientation(layerWorld));

  for (const light of lights) {
    const props = light.lightProps;
    if (!props) continue;
    const lightWorld = resolveWorldTransform(light, allClips, globalTime);
    const intensity = Math.max(0, props.intensity / 100);
    const effectiveColor = props.useTemperature
      ? kelvinToHex(props.temperatureKelvin ?? 5600)
      : props.color;

    if (props.lightType === 'ambient' || props.lightType === 'dome') {
      const environmentWeight = props.lightType === 'dome'
        ? 0.48 + 0.22 * Math.max(0, normal.y)
        : 0.65;
      const contribution = environmentWeight * intensity;
      totalLight += contribution;
      if (contribution > highestContribution) {
        highestContribution = contribution;
        dominantTint = effectiveColor;
      }
      continue;
    }

    const lightPosition = { x: lightWorld.x, y: lightWorld.y, z: -420 + lightWorld.z };
    const vector = {
      x: lightPosition.x - layerWorld.x,
      y: lightPosition.y - layerWorld.y,
      z: lightPosition.z - layerWorld.z,
    };
    const distance = Math.max(1, Math.hypot(vector.x, vector.y, vector.z));
    const direction = {
      x: vector.x / distance,
      y: vector.y / distance,
      z: vector.z / distance,
    };
    const diffuse = Math.max(0, normal.x * direction.x + normal.y * direction.y + normal.z * direction.z);

    let falloff: number;
    switch (props.falloffMode ?? 'smooth') {
      case 'none':
        falloff = 1;
        break;
      case 'smooth':
        falloff = 1 / (1 + distance / 620);
        break;
      case 'inverse-square-clamped':
        falloff = clamp(1 / Math.pow(Math.max(0.12, distance / 320), 2), 0, 2.5);
        break;
      default:
        falloff = props.lightType === 'parallel' ? 1 : clamp(680 / (distance + 220), 0.25, 1.35);
    }

    let spotFactor = 1;
    if (props.lightType === 'spot') {
      const toLayer = { x: -direction.x, y: -direction.y, z: -direction.z };
      const lightForward = rotateVector3({ x: 0, y: 0, z: 1 }, getWorldOrientation(lightWorld));
      const cosine = lightForward.x * toLayer.x + lightForward.y * toLayer.y + lightForward.z * toLayer.z;
      const halfAngle = clamp(props.coneAngle, 1, 179) * 0.5 * DEG;
      const feather = clamp(props.coneFeather ?? 25, 0, 100) / 100;
      const outer = Math.cos(halfAngle);
      const inner = Math.cos(halfAngle * (1 - feather * 0.72));
      spotFactor = smoothStep(outer, inner, cosine);
    }

    let sourceFactor = 1;
    if (props.lightType === 'area') {
      const sourceSize = Math.max(0, props.areaSize ?? 140);
      sourceFactor = clamp(0.45 + sourceSize / (distance + sourceSize + 1), 0.45, 0.95);
    }

    let goboFactor = 1;
    const gobo = props.goboPattern ?? 'none';
    if (props.goboImagePixels?.length && props.goboImageWidth && props.goboImageHeight && props.lightType === 'spot') {
      // The actual image cookie is sampled per output pixel by canvasRenderer.
      // Do not attenuate the entire layer from a single center-point sample here.
      goboFactor = 1;
    } else if (gobo !== 'none') {
      const orientation = getWorldOrientation(lightWorld);
      const inverse = { x: -orientation.x, y: -orientation.y, z: -orientation.z, w: orientation.w };
      const local = rotateVector3({
        x: layerWorld.x - lightPosition.x,
        y: layerWorld.y - lightPosition.y,
        z: layerWorld.z - lightPosition.z
      }, inverse);
      const scale = Math.max(0.001, props.goboScale ?? 1);
      const u = local.x / (180 * scale);
      const v = local.y / (180 * scale);
      if (gobo === 'blinds') {
        goboFactor = Math.abs(Math.sin(v * Math.PI * 7)) > 0.32 ? 1 : 0.18;
      } else if (gobo === 'window') {
        const vertical = Math.abs(Math.sin(u * Math.PI * 2.2)) > 0.42;
        const horizontal = Math.abs(Math.sin(v * Math.PI * 2.2)) > 0.38;
        goboFactor = vertical && horizontal ? 1 : 0.2;
      } else if (gobo === 'grid') {
        goboFactor = Math.abs(Math.sin(u * Math.PI * 5)) > 0.55 && Math.abs(Math.sin(v * Math.PI * 5)) > 0.55 ? 1 : 0.16;
      } else if (gobo === 'dots') {
        const dotX = (u * 4) - Math.round(u * 4);
        const dotY = (v * 4) - Math.round(v * 4);
        goboFactor = Math.hypot(dotX, dotY) < 0.22 ? 1 : 0.2;
      }
    }

    const contribution = diffuse * intensity * falloff * spotFactor * sourceFactor * goboFactor;
    totalLight += contribution;
    if (contribution > highestContribution && effectiveColor.toLowerCase() !== '#ffffff') {
      highestContribution = contribution;
      dominantTint = effectiveColor;
    }
  }

  return {
    brightnessFactor: clamp(totalLight, 0.25, 4),
    tintColor: dominantTint,
    tintAlpha: dominantTint.toLowerCase() === '#ffffff'
      ? 0
      : clamp(highestContribution * 0.24, 0, 0.8),
  };
}

/** Computes screen-space center when a layer uses an anchor offset. */
export function computeAnchorScreenCenter(
  cx: number,
  cy: number,
  anchorX: number,
  anchorY: number,
  effScaleX: number,
  effScaleY: number,
  rotationRad: number,
  skewX: number = 0
): { screenCx: number; screenCy: number } {
  if (anchorX === 0 && anchorY === 0) return { screenCx: cx, screenCy: cy };
  const lx = -anchorX * effScaleX;
  const ly = -anchorY * effScaleY;
  const sx = lx + skewX * ly;
  const sy = ly;
  const cos = Math.cos(rotationRad);
  const sin = Math.sin(rotationRad);
  return {
    screenCx: cx + sx * cos - sy * sin,
    screenCy: cy + sx * sin + sy * cos,
  };
}

/** Applies a Rec.709 luma matte in-place on RGBA image pixels. */
export function applyLumaMatteToPixels(
  targetRgba: Uint8ClampedArray,
  matteRgba: Uint8ClampedArray
): void {
  const length = Math.min(targetRgba.length, matteRgba.length);
  for (let index = 0; index < length; index += 4) {
    const r = matteRgba[index];
    const g = matteRgba[index + 1];
    const b = matteRgba[index + 2];
    const alpha = matteRgba[index + 3] / 255;
    const luma = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    targetRgba[index + 3] = Math.round(targetRgba[index + 3] * luma * alpha);
  }
}
