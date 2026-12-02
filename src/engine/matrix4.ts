import type { TransformState } from '../types/editor';

export type Matrix4 = number[];
export interface AffineDecomposition {
  position: { x: number; y: number; z: number };
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  /** Normalized upper-triangular shear factors in the local basis. */
  shearXY: number;
  shearXZ: number;
  shearYZ: number;
  rotation: number;
  rotationX: number;
  rotationY: number;
  orientation: { x: number; y: number; z: number; w: number };
}

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const length = (a: number[]) => Math.hypot(a[0], a[1], a[2]);
const normalize = (a: number[]) => {
  const n = length(a);
  return n > 1e-12 ? a.map((v) => v / n) : [0, 0, 0];
};
const subScaled = (a: number[], b: number[], scale: number) => a.map((v, i) => v - b[i] * scale);
const cross = (a: number[], b: number[]) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

export function identityMatrix4(): Matrix4 {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

/** Column-major affine matrix: T × Rz × Ry × Rx × H × S. */
export function matrix4FromTransform(tf: TransformState): Matrix4 {
  const x = (tf.rotationX ?? 0) * DEG;
  const y = (tf.rotationY ?? 0) * DEG;
  const z = (tf.rotation ?? 0) * DEG;
  const cx = Math.cos(x), sx = Math.sin(x);
  const cy = Math.cos(y), sy = Math.sin(y);
  const cz = Math.cos(z), sz = Math.sin(z);
  const scaleX = (tf.scaleX ?? tf.scale) / 100;
  const scaleY = (tf.scaleY ?? tf.scale) / 100;
  const scaleZ = (tf.scaleZ ?? tf.scale) / 100;
  const shearXY = tf.shearXY ?? 0;
  const shearXZ = tf.shearXZ ?? 0;
  const shearYZ = tf.shearYZ ?? 0;
  // Build R * H * S so each shear value remains in the local layer basis.
  const r0 = [cz * cy, sz * cy, -sy];
  const r1 = [cz * sy * sx - sz * cx, sz * sy * sx + cz * cx, cy * sx];
  const r2 = [cz * sy * cx + sz * sx, sz * sy * cx - cz * sx, cy * cx];
  const c0 = r0.map((value) => value * scaleX);
  const c1 = r0.map((value, index) => (value * shearXY + r1[index]) * scaleY);
  const c2 = r0.map((value, index) => (value * shearXZ + r1[index] * shearYZ + r2[index]) * scaleZ);

  return [
    c0[0], c0[1], c0[2], 0,
    c1[0], c1[1], c1[2], 0,
    c2[0], c2[1], c2[2], 0,
    tf.x,
    tf.y,
    tf.z ?? 0,
    1,
  ];
}

export function multiplyMatrix4(a: readonly number[], b: readonly number[]): Matrix4 {
  if (a.length !== 16 || b.length !== 16) throw new Error('Matrix4 requires exactly 16 elements.');
  const out = new Array<number>(16).fill(0);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      for (let k = 0; k < 4; k++) out[col * 4 + row] += a[k * 4 + row] * b[col * 4 + k];
    }
  }
  return out;
}

/** Gauss-Jordan inverse; null marks a singular matrix that cannot be safely unparented. */
export function invertMatrix4(input: readonly number[]): Matrix4 | null {
  if (input.length !== 16 || input.some((n) => !Number.isFinite(n))) return null;
  const rows = Array.from({ length: 4 }, (_, row) => [
    input[row], input[4 + row], input[8 + row], input[12 + row],
    row === 0 ? 1 : 0, row === 1 ? 1 : 0, row === 2 ? 1 : 0, row === 3 ? 1 : 0,
  ]);
  for (let col = 0; col < 4; col++) {
    let pivot = col;
    for (let row = col + 1; row < 4; row++) {
      if (Math.abs(rows[row][col]) > Math.abs(rows[pivot][col])) pivot = row;
    }
    if (Math.abs(rows[pivot][col]) < 1e-12) return null;
    [rows[col], rows[pivot]] = [rows[pivot], rows[col]];
    const divisor = rows[col][col];
    for (let j = 0; j < 8; j++) rows[col][j] /= divisor;
    for (let row = 0; row < 4; row++) {
      if (row === col) continue;
      const factor = rows[row][col];
      for (let j = 0; j < 8; j++) rows[row][j] -= factor * rows[col][j];
    }
  }
  return [
    rows[0][4], rows[1][4], rows[2][4], rows[3][4],
    rows[0][5], rows[1][5], rows[2][5], rows[3][5],
    rows[0][6], rows[1][6], rows[2][6], rows[3][6],
    rows[0][7], rows[1][7], rows[2][7], rows[3][7],
  ];
}

export function transformPoint3(matrix: readonly number[], point: { x: number; y: number; z?: number }): { x: number; y: number; z: number } {
  const x = point.x, y = point.y, z = point.z ?? 0;
  const w = matrix[3] * x + matrix[7] * y + matrix[11] * z + matrix[15];
  const divisor = Math.abs(w) < 1e-12 ? 1 : w;
  return {
    x: (matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12]) / divisor,
    y: (matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13]) / divisor,
    z: (matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14]) / divisor,
  };
}

export function transformDirection3(matrix: readonly number[], direction: { x: number; y: number; z?: number }): { x: number; y: number; z: number } {
  const x = direction.x, y = direction.y, z = direction.z ?? 0;
  return {
    x: matrix[0] * x + matrix[4] * y + matrix[8] * z,
    y: matrix[1] * x + matrix[5] * y + matrix[9] * z,
    z: matrix[2] * x + matrix[6] * y + matrix[10] * z,
  };
}

export function quaternionFromRotationColumns(xAxis: number[], yAxis: number[], zAxis: number[]): { x: number; y: number; z: number; w: number } {
  const m00 = xAxis[0], m10 = xAxis[1], m20 = xAxis[2];
  const m01 = yAxis[0], m11 = yAxis[1], m21 = yAxis[2];
  const m02 = zAxis[0], m12 = zAxis[1], m22 = zAxis[2];
  const trace = m00 + m11 + m22;
  let x = 0, y = 0, z = 0, w = 1;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    w = 0.25 * s; x = (m21 - m12) / s; y = (m02 - m20) / s; z = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    w = (m21 - m12) / s; x = 0.25 * s; y = (m01 + m10) / s; z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    w = (m02 - m20) / s; x = (m01 + m10) / s; y = 0.25 * s; z = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    w = (m10 - m01) / s; x = (m02 + m20) / s; y = (m12 + m21) / s; z = 0.25 * s;
  }
  const norm = Math.hypot(x, y, z, w) || 1;
  return { x: x / norm, y: y / norm, z: z / norm, w: w / norm };
}

/** Polar-style Gram-Schmidt decomposition. The original matrix is always retained for exact recomposition. */
export function decomposeAffineMatrix(matrix: readonly number[]): AffineDecomposition {
  const c0 = [matrix[0], matrix[1], matrix[2]];
  const c1 = [matrix[4], matrix[5], matrix[6]];
  const c2 = [matrix[8], matrix[9], matrix[10]];
  let scaleX = length(c0);
  let xAxis = normalize(c0);
  const shearXYRaw = dot(xAxis, c1);
  const yResidual = subScaled(c1, xAxis, shearXYRaw);
  let scaleY = length(yResidual);
  let yAxis = normalize(yResidual);
  const shearXZRaw = dot(xAxis, c2);
  let zResidual = subScaled(c2, xAxis, shearXZRaw);
  const shearYZRaw = dot(yAxis, zResidual);
  zResidual = subScaled(zResidual, yAxis, shearYZRaw);
  let scaleZ = length(zResidual);
  let zAxis = normalize(zResidual);

  const determinantSign = dot(xAxis, cross(yAxis, zAxis));
  if (determinantSign < 0) {
    scaleX = -scaleX;
    xAxis = xAxis.map((v) => -v);
  }
  const orientation = quaternionFromRotationColumns(xAxis, yAxis, zAxis);
  const sinX = 2 * (orientation.w * orientation.x + orientation.y * orientation.z);
  const cosX = 1 - 2 * (orientation.x * orientation.x + orientation.y * orientation.y);
  const sinY = 2 * (orientation.w * orientation.y - orientation.z * orientation.x);
  const sinZ = 2 * (orientation.w * orientation.z + orientation.x * orientation.y);
  const cosZ = 1 - 2 * (orientation.y * orientation.y + orientation.z * orientation.z);

  return {
    position: { x: matrix[12], y: matrix[13], z: matrix[14] },
    scaleX: scaleX * 100, scaleY: scaleY * 100, scaleZ: scaleZ * 100,
    shearXY: scaleY ? shearXYRaw / scaleY : 0,
    shearXZ: scaleZ ? shearXZRaw / scaleZ : 0,
    shearYZ: scaleZ ? shearYZRaw / scaleZ : 0,
    rotationX: Math.atan2(sinX, cosX) * RAD,
    rotationY: Math.asin(Math.max(-1, Math.min(1, sinY))) * RAD,
    rotation: Math.atan2(sinZ, cosZ) * RAD,
    orientation,
  };
}
