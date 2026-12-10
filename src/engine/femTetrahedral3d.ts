import * as THREE from 'three';
import { resolveTriangleMeshCollisions, TriangleSelfCollisionSolver, type TriangleColliderSource } from './triangleCollision3d';

export interface FEMSoftBodySettings {
  gravity: number;
  wind: number;
  stiffness: number;
  damping: number;
  youngsModulus: number;
  poissonRatio: number;
  density: number;
}

type Tetrahedron = {
  nodes: [number, number, number, number];
  inverseRest: Float64Array;
  restVolume: number;
};

function determinant3(m: ArrayLike<number>): number {
  return m[0] * (m[4] * m[8] - m[5] * m[7])
    - m[1] * (m[3] * m[8] - m[5] * m[6])
    + m[2] * (m[3] * m[7] - m[4] * m[6]);
}

function inverse3(m: ArrayLike<number>): Float64Array | null {
  const det = determinant3(m);
  if (!Number.isFinite(det) || Math.abs(det) < 1e-11) return null;
  const inv = 1 / det;
  return new Float64Array([
    (m[4] * m[8] - m[5] * m[7]) * inv,
    (m[2] * m[7] - m[1] * m[8]) * inv,
    (m[1] * m[5] - m[2] * m[4]) * inv,
    (m[5] * m[6] - m[3] * m[8]) * inv,
    (m[0] * m[8] - m[2] * m[6]) * inv,
    (m[2] * m[3] - m[0] * m[5]) * inv,
    (m[3] * m[7] - m[4] * m[6]) * inv,
    (m[1] * m[6] - m[0] * m[7]) * inv,
    (m[0] * m[4] - m[1] * m[3]) * inv,
  ]);
}

/**
 * Sweep a point from start to end against an axis-aligned box.
 * On contact, write a minimally separated point to out. This prevents fast
 * particles from crossing a thin AABB between solver substeps; it is not
 * triangle-level continuous collision detection.
 */
export function sweepPointAgainstAabb(
  start: THREE.Vector3,
  end: THREE.Vector3,
  box: THREE.Box3,
  out: THREE.Vector3,
  epsilon = 0.001,
  radius = 0,
): boolean {
  out.copy(end);
  const minX = box.min.x - radius, minY = box.min.y - radius, minZ = box.min.z - radius;
  const maxX = box.max.x + radius, maxY = box.max.y + radius, maxZ = box.max.z + radius;
  const inside = end.x >= minX && end.x <= maxX &&
    end.y >= minY && end.y <= maxY && end.z >= minZ && end.z <= maxZ;
  if (inside) {
    let nearestAxis = 0;
    let nearestDistance = Infinity;
    let nearestValue = box.min.x - epsilon;
    for (let axis = 0; axis < 3; axis++) {
      const coordinate = end.getComponent(axis);
      const min = box.min.getComponent(axis) - radius;
      const max = box.max.getComponent(axis) + radius;
      const toMin = coordinate - min;
      if (toMin < nearestDistance) {
        nearestDistance = toMin;
        nearestAxis = axis;
        nearestValue = min - epsilon;
      }
      const toMax = max - coordinate;
      if (toMax < nearestDistance) {
        nearestDistance = toMax;
        nearestAxis = axis;
        nearestValue = max + epsilon;
      }
    }
    out.setComponent(nearestAxis, nearestValue);
    return true;
  }

  let enter = 0;
  let exit = 1;
  let enterAxis = -1;
  let enterValue = 0;
  for (let axis = 0; axis < 3; axis++) {
    const origin = start.getComponent(axis);
    const delta = end.getComponent(axis) - origin;
    const min = box.min.getComponent(axis);
    const max = box.max.getComponent(axis);
    if (Math.abs(delta) < 1e-12) {
      if (origin < min || origin > max) return false;
      continue;
    }
    const first = (min - origin) / delta;
    const second = (max - origin) / delta;
    const near = Math.min(first, second);
    const far = Math.max(first, second);
    if (near > enter || (enterAxis < 0 && near >= enter)) {
      enter = near;
      enterAxis = axis;
      enterValue = delta > 0 ? min - epsilon : max + epsilon;
    }
    exit = Math.min(exit, far);
    if (enter > exit) return false;
  }
  if (enterAxis < 0 || enter < 0 || enter > 1) return false;
  out.lerpVectors(start, end, enter);
  out.setComponent(enterAxis, enterValue);
  return true;
}

function inverseTranspose3Into(m: ArrayLike<number>, out: Float64Array): boolean {
  const det = determinant3(m);
  if (!Number.isFinite(det) || Math.abs(det) < 1e-11) return false;
  const inv = 1 / det;
  // Cofactors are written transposed directly, without creating an intermediate matrix.
  out[0] = (m[4] * m[8] - m[5] * m[7]) * inv;
  out[1] = (m[5] * m[6] - m[3] * m[8]) * inv;
  out[2] = (m[3] * m[7] - m[4] * m[6]) * inv;
  out[3] = (m[2] * m[7] - m[1] * m[8]) * inv;
  out[4] = (m[0] * m[8] - m[2] * m[6]) * inv;
  out[5] = (m[1] * m[6] - m[0] * m[7]) * inv;
  out[6] = (m[1] * m[5] - m[2] * m[4]) * inv;
  out[7] = (m[2] * m[3] - m[0] * m[5]) * inv;
  out[8] = (m[0] * m[4] - m[1] * m[3]) * inv;
  return true;
}

function multiply3Into(a: ArrayLike<number>, b: ArrayLike<number>, out: Float64Array): void {
  for (let row = 0; row < 3; row++) {
    for (let column = 0; column < 3; column++) {
      out[row * 3 + column] =
        a[row * 3] * b[column] +
        a[row * 3 + 1] * b[3 + column] +
        a[row * 3 + 2] * b[6 + column];
    }
  }
}

function polarRotationInto(f: ArrayLike<number>, rotation: Float64Array, inverseTranspose: Float64Array): void {
  rotation.set(f);
  for (let iteration = 0; iteration < 7; iteration++) {
    if (!inverseTranspose3Into(rotation, inverseTranspose)) {
      rotation.fill(0);
      rotation[0] = 1; rotation[4] = 1; rotation[8] = 1;
      return;
    }
    let difference = 0;
    for (let index = 0; index < 9; index++) {
      const next = 0.5 * (rotation[index] + inverseTranspose[index]);
      difference = Math.max(difference, Math.abs(next - rotation[index]));
      rotation[index] = next;
    }
    if (difference < 1e-5) break;
  }
}

function tetVolume(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3): number {
  const ab = b.clone().sub(a);
  const ac = c.clone().sub(a);
  const ad = d.clone().sub(a);
  return ab.dot(ac.cross(ad)) / 6;
}

function makeRestMatrix(
  positions: Float32Array,
  a: number, b: number, c: number, d: number,
): Float64Array {
  const ia = a * 3, ib = b * 3, ic = c * 3, id = d * 3;
  return new Float64Array([
    positions[ib] - positions[ia], positions[ic] - positions[ia], positions[id] - positions[ia],
    positions[ib + 1] - positions[ia + 1], positions[ic + 1] - positions[ia + 1], positions[id + 1] - positions[ia + 1],
    positions[ib + 2] - positions[ia + 2], positions[ic + 2] - positions[ia + 2], positions[id + 2] - positions[ia + 2],
  ]);
}

/**
 * Corotational tetrahedral FEM for a closed, convex surface.
 *
 * The starter volume is a centre-to-surface tetrahedralisation of an icosphere.
 * Each element stores its rest inverse and rest volume; a polar decomposition
 * removes rigid rotation before the linear elastic constitutive response is
 * evaluated. Mass is lumped to vertices and a conservative explicit substep is
 * selected from the smallest rest edge and Young's modulus.
 */
export function createFEMSoftBodyRig(
  radius = 0.86,
  detail = 2,
): { root: THREE.Group; rig: {
  type: 'fem-soft-body';
  settings: FEMSoftBodySettings;
  backend: string;
  step(dt: number, colliders?: readonly THREE.Box3[], triangleColliders?: TriangleColliderSource): void;
  dispose(): void;
} } {
  const source = new THREE.IcosahedronGeometry(radius, THREE.MathUtils.clamp(Math.round(detail), 1, 3));
  const sourcePositions = source.getAttribute('position');
  // PolyhedronGeometry may be indexed or expanded (non-indexed) depending on
  // the Three.js primitive implementation. Weld coincident face vertices so
  // neighbouring tetrahedra share nodes and the outer shell has no cracks.
  const sourceIndices = source.index?.array ?? Uint32Array.from(
    { length: sourcePositions.count }, (_, index) => index,
  );
  const vertexByPosition = new Map<string, number>();
  const weldedPositions: number[] = [];
  const remap = new Uint32Array(sourcePositions.count);
  for (let vertex = 0; vertex < sourcePositions.count; vertex++) {
    const x = sourcePositions.getX(vertex);
    const y = sourcePositions.getY(vertex);
    const z = sourcePositions.getZ(vertex);
    const key = x.toFixed(6) + ',' + y.toFixed(6) + ',' + z.toFixed(6);
    let target = vertexByPosition.get(key);
    if (target === undefined) {
      target = weldedPositions.length / 3;
      vertexByPosition.set(key, target);
      weldedPositions.push(x, y, z);
    }
    remap[vertex] = target;
  }
  const surfaceCount = weldedPositions.length / 3;
  const positions = new Float32Array((surfaceCount + 1) * 3);
  positions[2] = 0.2;
  for (let vertex = 0; vertex < surfaceCount; vertex++) {
    positions[(vertex + 1) * 3] = weldedPositions[vertex * 3];
    positions[(vertex + 1) * 3 + 1] = weldedPositions[vertex * 3 + 1];
    positions[(vertex + 1) * 3 + 2] = weldedPositions[vertex * 3 + 2] + 0.2;
  }
  const surfaceIndices = new Uint32Array(sourceIndices.length);
  for (let index = 0; index < sourceIndices.length; index++) {
    surfaceIndices[index] = remap[Number(sourceIndices[index])];
  }
  const indices = surfaceIndices;
  const selfCollisionIndices = Uint32Array.from(surfaceIndices, (index) => index + 1);
  const surfaceVertexIndices = Uint32Array.from({ length: surfaceCount }, (_, index) => index + 1);
  const selfCollisionSolver = new TriangleSelfCollisionSolver(
    selfCollisionIndices, surfaceCount + 1, 0.025, surfaceVertexIndices,
  );
  const initialCentre = new THREE.Vector3(0, 0, 0.2);
  const tetrahedra: Tetrahedron[] = [];
  const mass = new Float64Array(surfaceCount + 1);
  let minRestEdge = Infinity;
  const readPoint = (index: number) => new THREE.Vector3(
    positions[index * 3], positions[index * 3 + 1], positions[index * 3 + 2],
  );
  for (let offset = 0; offset < indices.length; offset += 3) {
    let b = Number(indices[offset]) + 1;
    let c = Number(indices[offset + 1]) + 1;
    let d = Number(indices[offset + 2]) + 1;
    const pb = readPoint(b), pc = readPoint(c), pd = readPoint(d);
    let volume = tetVolume(initialCentre, pb, pc, pd);
    if (Math.abs(volume) < 1e-10) continue;
    if (volume < 0) {
      [c, d] = [d, c];
      volume = -volume;
    }
    const rest = makeRestMatrix(positions, 0, b, c, d);
    const inverseRest = inverse3(rest);
    if (!inverseRest) continue;
    tetrahedra.push({ nodes: [0, b, c, d], inverseRest, restVolume: volume });
    const nodalMass = volume / 4;
    mass[0] += nodalMass;
    mass[b] += nodalMass;
    mass[c] += nodalMass;
    mass[d] += nodalMass;
    const pa = initialCentre;
    minRestEdge = Math.min(
      minRestEdge,
      pa.distanceTo(pb), pa.distanceTo(pc), pa.distanceTo(pd),
      pb.distanceTo(pc), pb.distanceTo(pd), pc.distanceTo(pd),
    );
  }
  source.dispose();
  if (!tetrahedra.length) throw new Error('Could not build a valid tetrahedral FEM volume.');

  const velocity = new Float64Array(positions.length);
  const force = new Float64Array(positions.length);
  const settings: FEMSoftBodySettings = {
    gravity: 9.81,
    wind: 0.35,
    stiffness: 0.82,
    damping: 0.992,
    youngsModulus: 1800,
    poissonRatio: 0.34,
    density: 1.1,
  };
  const geometry = new THREE.BufferGeometry();
  const surfaceView = positions.subarray(3);
  geometry.setAttribute('position', new THREE.BufferAttribute(surfaceView, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setIndex(new THREE.BufferAttribute(surfaceIndices, 1));
  geometry.computeVertexNormals();
  const material = new THREE.MeshPhysicalMaterial({
    color: '#9A9FD1', roughness: 0.34, metalness: 0.05, clearcoat: 0.28,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.userData.kinetixSimulationBakeDynamic = true;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const root = new THREE.Group();
  root.add(mesh);
  const rootInverse = new THREE.Matrix4();
  const worldPoint = new THREE.Vector3();
  const previousWorldPoint = new THREE.Vector3();
  const localPoint = new THREE.Vector3();
  const collisionPreviousPositions = new Float32Array(positions.length);
  const femInverseMass = new Float64Array(mass.length);
  for (let vertex = 0; vertex < mass.length; vertex++) {
    const nodalMass = mass[vertex];
    femInverseMass[vertex] = nodalMass > 0 ? 1 / (nodalMass * settings.density) : 0;
  }
  const surfaceInverseMass = femInverseMass.subarray(1);
  mesh.userData.kinetixDeformableSurface = {
    positions: surfaceView,
    previous: collisionPreviousPositions.subarray(3),
    inverseMass: surfaceInverseMass,
    velocities: velocity.subarray(3),
    root,
  };
  // Scratch matrices are reused for every tetrahedron; the element loop runs
  // many times per viewport frame and must not allocate typed arrays per tet.
  const deformation = new Float64Array(9);
  const deformationGradient = new Float64Array(9);
  const rotation = new Float64Array(9);
  const inverseTranspose = new Float64Array(9);
  const strain = new Float64Array(9);
  const stress = new Float64Array(9);
  const elementForces = new Float64Array(12);

  const evaluateElement = (tet: Tetrahedron, lambda: number, mu: number) => {
    const [a, b, c, d] = tet.nodes;
    const ia = a * 3, ib = b * 3, ic = c * 3, id = d * 3;
    deformation[0] = positions[ib] - positions[ia];
    deformation[1] = positions[ic] - positions[ia];
    deformation[2] = positions[id] - positions[ia];
    deformation[3] = positions[ib + 1] - positions[ia + 1];
    deformation[4] = positions[ic + 1] - positions[ia + 1];
    deformation[5] = positions[id + 1] - positions[ia + 1];
    deformation[6] = positions[ib + 2] - positions[ia + 2];
    deformation[7] = positions[ic + 2] - positions[ia + 2];
    deformation[8] = positions[id + 2] - positions[ia + 2];
    multiply3Into(deformation, tet.inverseRest, deformationGradient);
    polarRotationInto(deformationGradient, rotation, inverseTranspose);
    // strain = transpose(rotation) * deformationGradient, evaluated in-place scratch.
    for (let row = 0; row < 3; row++) for (let column = 0; column < 3; column++) {
      strain[row * 3 + column] =
        rotation[row] * deformationGradient[column] +
        rotation[3 + row] * deformationGradient[3 + column] +
        rotation[6 + row] * deformationGradient[6 + column];
    }
    const trace = strain[0] + strain[4] + strain[8] - 3;
    for (let index = 0; index < 9; index++) {
      stress[index] = 2 * mu * (deformationGradient[index] - rotation[index]) + lambda * trace * rotation[index];
    }
    // Nodal gradients are rows of inverse(Dm); accumulate equal-and-opposite
    // forces without creating temporary gradient/node arrays for each element.
    const inverse = tet.inverseRest;
    const g0x = inverse[0], g0y = inverse[1], g0z = inverse[2];
    const g1x = inverse[3], g1y = inverse[4], g1z = inverse[5];
    const g2x = inverse[6], g2y = inverse[7], g2z = inverse[8];
    const fx1 = stress[0] * g0x + stress[1] * g0y + stress[2] * g0z;
    const fy1 = stress[3] * g0x + stress[4] * g0y + stress[5] * g0z;
    const fz1 = stress[6] * g0x + stress[7] * g0y + stress[8] * g0z;
    const fx2 = stress[0] * g1x + stress[1] * g1y + stress[2] * g1z;
    const fy2 = stress[3] * g1x + stress[4] * g1y + stress[5] * g1z;
    const fz2 = stress[6] * g1x + stress[7] * g1y + stress[8] * g1z;
    const fx3 = stress[0] * g2x + stress[1] * g2y + stress[2] * g2z;
    const fy3 = stress[3] * g2x + stress[4] * g2y + stress[5] * g2z;
    const fz3 = stress[6] * g2x + stress[7] * g2y + stress[8] * g2z;
    elementForces[3] = -tet.restVolume * fx1;
    elementForces[4] = -tet.restVolume * fy1;
    elementForces[5] = -tet.restVolume * fz1;
    elementForces[6] = -tet.restVolume * fx2;
    elementForces[7] = -tet.restVolume * fy2;
    elementForces[8] = -tet.restVolume * fz2;
    elementForces[9] = -tet.restVolume * fx3;
    elementForces[10] = -tet.restVolume * fy3;
    elementForces[11] = -tet.restVolume * fz3;
    const nodeB = b * 3, nodeC = c * 3, nodeD = d * 3;
    force[nodeB] += elementForces[3]; force[nodeB + 1] += elementForces[4]; force[nodeB + 2] += elementForces[5];
    force[nodeC] += elementForces[6]; force[nodeC + 1] += elementForces[7]; force[nodeC + 2] += elementForces[8];
    force[nodeD] += elementForces[9]; force[nodeD + 1] += elementForces[10]; force[nodeD + 2] += elementForces[11];
    force[ia] -= elementForces[3] + elementForces[6] + elementForces[9];
    force[ia + 1] -= elementForces[4] + elementForces[7] + elementForces[10];
    force[ia + 2] -= elementForces[5] + elementForces[8] + elementForces[11];
  };

  const collide = (colliders: readonly THREE.Box3[] | undefined) => {
    if (!colliders?.length) return;
    root.updateWorldMatrix(true, false);
    rootInverse.copy(root.matrixWorld).invert();
    for (let vertex = 1; vertex < mass.length; vertex++) {
      const p = vertex * 3;
      localPoint.set(
        collisionPreviousPositions[p],
        collisionPreviousPositions[p + 1],
        collisionPreviousPositions[p + 2],
      );
      previousWorldPoint.copy(localPoint).applyMatrix4(root.matrixWorld);
      localPoint.set(positions[p], positions[p + 1], positions[p + 2]);
      worldPoint.copy(localPoint).applyMatrix4(root.matrixWorld);
      let collided = false;
      for (const box of colliders) {
        if (!sweepPointAgainstAabb(previousWorldPoint, worldPoint, box, localPoint, 0.001, 0.025)) continue;
        worldPoint.copy(localPoint);
        collided = true;
      }
      if (!collided) continue;
      localPoint.copy(worldPoint).applyMatrix4(rootInverse);
      positions[p] = localPoint.x;
      positions[p + 1] = localPoint.y;
      positions[p + 2] = localPoint.z;
      velocity[p] *= 0.3;
      velocity[p + 1] *= 0.3;
      velocity[p + 2] *= 0.3;
    }
  };

  const stepSubstep = (
    dt: number,
    colliders?: readonly THREE.Box3[],
    triangleColliders?: TriangleColliderSource,
  ) => {
    collisionPreviousPositions.set(positions);
    force.fill(0);
    const young = THREE.MathUtils.clamp(settings.youngsModulus, 100, 20000) *
      THREE.MathUtils.clamp(settings.stiffness, 0.05, 1.5);
    const poisson = THREE.MathUtils.clamp(settings.poissonRatio, 0.05, 0.45);
    const mu = young / (2 * (1 + poisson));
    const lambda = young * poisson / ((1 + poisson) * (1 - 2 * poisson));
    for (const tet of tetrahedra) evaluateElement(tet, lambda, mu);
    const gravity = THREE.MathUtils.clamp(settings.gravity, -30, 30);
    const wind = THREE.MathUtils.clamp(settings.wind, -20, 20);
    const damping = Math.exp(-THREE.MathUtils.clamp(settings.damping, 0.8, 0.9999) * dt);
    for (let vertex = 0; vertex < mass.length; vertex++) {
      const p = vertex * 3;
      if (mass[vertex] <= 0) continue;
      const inverseMass = 1 / Math.max(1e-7, mass[vertex] * settings.density);
      force[p + 1] -= mass[vertex] * settings.density * gravity;
      force[p] += wind * mass[vertex] * 0.02;
      velocity[p] = (velocity[p] + force[p] * inverseMass * dt) * damping;
      velocity[p + 1] = (velocity[p + 1] + force[p + 1] * inverseMass * dt) * damping;
      velocity[p + 2] = (velocity[p + 2] + force[p + 2] * inverseMass * dt) * damping;
      positions[p] += velocity[p] * dt;
      positions[p + 1] += velocity[p + 1] * dt;
      positions[p + 2] += velocity[p + 2] * dt;
      // Floor contact is a unilateral constraint with a small restitution.
      if (positions[p + 1] < -0.94) {
        positions[p + 1] = -0.94;
        if (velocity[p + 1] < 0) velocity[p + 1] = -velocity[p + 1] * 0.12;
        velocity[p] *= 0.88;
        velocity[p + 2] *= 0.88;
      }
    }
    collide(colliders);
    resolveTriangleMeshCollisions(root, positions, collisionPreviousPositions, femInverseMass, triangleColliders, 0.025, velocity);
    selfCollisionSolver.solve(positions, femInverseMass, collisionPreviousPositions, velocity);
    selfCollisionSolver.solveAgainstMeshes(
      root, positions, femInverseMass, collisionPreviousPositions, triangleColliders, velocity,
    );
  };

  let disposed = false;
  let stepAccumulator = 0;
  const rig = {
    type: 'fem-soft-body' as const,
    settings,
    backend: 'CPU corotational tetrahedral FEM',
    step(deltaSeconds: number, colliders?: readonly THREE.Box3[], triangleColliders?: TriangleColliderSource) {
      if (disposed) return;
      const dt = THREE.MathUtils.clamp(Number.isFinite(deltaSeconds) ? deltaSeconds : 0, 0, 0.06);
      if (dt <= 0) return;
      const young = THREE.MathUtils.clamp(settings.youngsModulus * settings.stiffness, 100, 30000);
      const waveSpeed = Math.sqrt(young / Math.max(0.1, settings.density));
      const stableStep = Math.max(1 / 20000,
        Math.min(1 / 120, 0.24 * Math.max(0.02, minRestEdge) / Math.max(1, waveSpeed)));
      // Never enlarge a stable FEM substep to fit a render frame. Carry any
      // unprocessed simulation time forward when the per-frame work budget is hit.
      stepAccumulator += dt;
      let substeps = 0;
      const maxSubstepsPerUpdate = 128;
      while (stepAccumulator + 1e-8 >= stableStep && substeps < maxSubstepsPerUpdate) {
        stepSubstep(stableStep, colliders, triangleColliders);
        stepAccumulator -= stableStep;
        substeps += 1;
      }
      if (substeps > 0) {
        geometry.computeVertexNormals();
        geometry.computeBoundingSphere();
        (geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      }
    },
    dispose() {
      disposed = true;
      geometry.dispose();
      material.dispose();
    },
  };
  return { root, rig };
}
