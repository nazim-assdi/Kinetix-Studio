import type { CameraViewState } from './math3d';
import { invertMatrix4, transformPoint3, transformDirection3, Matrix4 } from './matrix4';

type Point3 = { x: number; y: number; z: number };
const dot = (a: Point3, b: Point3) => a.x * b.x + a.y * b.y + a.z * b.z;
const sub = (a: Point3, b: Point3): Point3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const add = (a: Point3, b: Point3): Point3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const mul = (a: Point3, scalar: number): Point3 => ({ x: a.x * scalar, y: a.y * scalar, z: a.z * scalar });
const cross = (a: Point3, b: Point3): Point3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
const normalize = (v: Point3): Point3 => {
  const n = Math.hypot(v.x, v.y, v.z) || 1;
  return mul(v, 1 / n);
};

/** Rotates a vector by a quaternion; camera.inverseOrientation is world-to-view. */
function rotateByQuaternion(v: Point3, q: { x: number; y: number; z: number; w: number }): Point3 {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + q.y * tz - q.z * ty,
    y: v.y + q.w * ty + q.z * tx - q.x * tz,
    z: v.z + q.w * tz + q.x * ty - q.y * tx,
  };
}

/** Perspective-aware layer-local point to composition pixel coordinates plus camera depth. */
export function layerPointToComp(
  matrix: readonly number[],
  point: readonly number[],
  camera: CameraViewState,
  width: number,
  height: number
): number[] {
  const world = transformPoint3(matrix, {
    x: Number(point[0] ?? 0), y: Number(point[1] ?? 0), z: Number(point[2] ?? 0),
  });
  const view = rotateByQuaternion(sub(world, camera.position), camera.inverseOrientation);
  if (view.z < camera.nearClip || view.z > camera.farClip) {
    return [Number.NaN, Number.NaN, view.z];
  }
  return [
    width / 2 + camera.lensShiftPixelsX + camera.focalPixels * view.x / view.z,
    height / 2 + camera.lensShiftPixelsY + camera.focalPixels * view.y / view.z,
    view.z,
  ];
}

/**
 * Maps a composition point onto the layer's local z=0 plane by intersecting its camera ray.
 * This is the perspective-aware counterpart to AE's fromComp() for a 3D layer plane.
 */
export function compPointToLayer(
  matrix: readonly number[],
  point: readonly number[],
  camera: CameraViewState,
  width: number,
  height: number
): number[] {
  const inverse = invertMatrix4(matrix);
  if (!inverse) return [Number.NaN, Number.NaN, Number.NaN];
  const forward = {
    x: -camera.inverseOrientation.x,
    y: -camera.inverseOrientation.y,
    z: -camera.inverseOrientation.z,
    w: camera.inverseOrientation.w,
  };
  const viewRay = normalize({
    x: (Number(point[0] ?? width / 2) - width / 2 - camera.lensShiftPixelsX) / camera.focalPixels,
    y: (Number(point[1] ?? height / 2) - height / 2 - camera.lensShiftPixelsY) / camera.focalPixels,
    z: 1,
  });
  const rayDirection = normalize(rotateByQuaternion(viewRay, forward));
  const planeOrigin = transformPoint3(matrix, { x: 0, y: 0, z: 0 });
  const axisX = transformDirection3(matrix, { x: 1, y: 0, z: 0 });
  const axisY = transformDirection3(matrix, { x: 0, y: 1, z: 0 });
  const planeNormal = normalize(cross(axisX, axisY));
  const denominator = dot(planeNormal, rayDirection);
  if (Math.abs(denominator) < 1e-9) return [Number.NaN, Number.NaN, Number.NaN];
  const distance = dot(planeNormal, sub(planeOrigin, camera.position)) / denominator;
  if (!Number.isFinite(distance) || distance < camera.nearClip || distance > camera.farClip) {
    return [Number.NaN, Number.NaN, Number.NaN];
  }
  const world = add(camera.position, mul(rayDirection, distance));
  const local = transformPoint3(inverse, world);
  return [local.x, local.y, local.z];
}

export function layerVectorToComp(
  matrix: readonly number[],
  vector: readonly number[],
  camera: CameraViewState,
  width: number,
  height: number
): number[] {
  const origin = layerPointToComp(matrix, [0, 0, 0], camera, width, height);
  const endpoint = layerPointToComp(matrix, vector, camera, width, height);
  return [endpoint[0] - origin[0], endpoint[1] - origin[1], endpoint[2] - origin[2]];
}

export function compVectorToLayer(
  matrix: readonly number[],
  vector: readonly number[],
  camera: CameraViewState,
  width: number,
  height: number
): number[] {
  const origin = compPointToLayer(matrix, [width / 2, height / 2], camera, width, height);
  const endpoint = compPointToLayer(matrix, [width / 2 + Number(vector[0] ?? 0), height / 2 + Number(vector[1] ?? 0)], camera, width, height);
  return [endpoint[0] - origin[0], endpoint[1] - origin[1], endpoint[2] - origin[2]];
}
