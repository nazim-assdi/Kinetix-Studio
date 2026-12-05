import * as THREE from 'three';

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

function inverseTranspose3(m: ArrayLike<number>): Float64Array | null {
  const inverse = inverse3(m);
  if (!inverse) return null;
  return new Float64Array([
    inverse[0], inverse[3], inverse[6],
    inverse[1], inverse[4], inverse[7],
    inverse[2], inverse[5], inverse[8],
  ]);
}

function multiply3(a: ArrayLike<number>, b: ArrayLike<number>): Float64Array {
  const out = new Float64Array(9);
  for (let row = 0; row < 3; row++) {
    for (let column = 0; column < 3; column++) {
      out[row * 3 + column] =
        a[row * 3] * b[column] +
        a[row * 3 + 1] * b[3 + column] +
        a[row * 3 + 2] * b[6 + column];
    }
  }
  return out;
}

function transpose3(m: ArrayLike<number>): Float64Array {
  return new Float64Array([m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]);
}

function polarRotation(f: ArrayLike<number>): Float64Array {
  let rotation = Float64Array.from(f);
  for (let iteration = 0; iteration < 7; iteration++) {
    const inverseTranspose = inverseTranspose3(rotation);
    if (!inverseTranspose) return new Float64Array([1,0,0,0,1,0,0,0,1]);
    let difference = 0;
    for (let i = 0; i < 9; i++) {
      const next = 0.5 * (rotation[i] + inverseTranspose[i]);
      difference = Math.max(difference, Math.abs(next - rotation[i]));
      rotation[i] = next;
    }
    if (difference < 1e-5) break;
  }
  return rotation;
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
): { root: THREE.Group; rig: { type: 'fem-soft-body'; settings: FEMSoftBodySettings; backend: string; step(dt: number, colliders?: readonly THREE.Box3[]): void; dispose(): void } } {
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
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const root = new THREE.Group();
  root.add(mesh);
  const rootInverse = new THREE.Matrix4();
  const worldPoint = new THREE.Vector3();
  const localPoint = new THREE.Vector3();

  const evaluateElement = (tet: Tetrahedron, lambda: number, mu: number) => {
    const [a, b, c, d] = tet.nodes;
    const ia = a * 3, ib = b * 3, ic = c * 3, id = d * 3;
    const ds = new Float64Array([
      positions[ib] - positions[ia], positions[ic] - positions[ia], positions[id] - positions[ia],
      positions[ib + 1] - positions[ia + 1], positions[ic + 1] - positions[ia + 1], positions[id + 1] - positions[ia + 1],
      positions[ib + 2] - positions[ia + 2], positions[ic + 2] - positions[ia + 2], positions[id + 2] - positions[ia + 2],
    ]);
    const f = multiply3(ds, tet.inverseRest);
    const rotation = polarRotation(f);
    const strain = multiply3(transpose3(rotation), f);
    const trace = strain[0] + strain[4] + strain[8] - 3;
    const p = new Float64Array(9);
    for (let i = 0; i < 9; i++) {
      p[i] = 2 * mu * (f[i] - rotation[i]) + lambda * trace * rotation[i];
    }
    // Nodal gradients are the rows of inverse(Dm); each element contributes
    // equal-and-opposite forces, preserving linear momentum.
    const gradients = [
      [0, 0, 0],
      [tet.inverseRest[0], tet.inverseRest[1], tet.inverseRest[2]],
      [tet.inverseRest[3], tet.inverseRest[4], tet.inverseRest[5]],
      [tet.inverseRest[6], tet.inverseRest[7], tet.inverseRest[8]],
    ];
    const nodes = [b, c, d];
    const elementForces = new Float64Array(12);
    for (let localNode = 1; localNode <= 3; localNode++) {
      const g = gradients[localNode];
      const fx = p[0] * g[0] + p[1] * g[1] + p[2] * g[2];
      const fy = p[3] * g[0] + p[4] * g[1] + p[5] * g[2];
      const fz = p[6] * g[0] + p[7] * g[1] + p[8] * g[2];
      elementForces[localNode * 3] = -tet.restVolume * fx;
      elementForces[localNode * 3 + 1] = -tet.restVolume * fy;
      elementForces[localNode * 3 + 2] = -tet.restVolume * fz;
      const node = nodes[localNode - 1] * 3;
      force[node] += elementForces[localNode * 3];
      force[node + 1] += elementForces[localNode * 3 + 1];
      force[node + 2] += elementForces[localNode * 3 + 2];
    }
    force[ia] -= elementForces[3] + elementForces[6] + elementForces[9];
    force[ia + 1] -= elementForces[4] + elementForces[7] + elementForces[10];
    force[ia + 2] -= elementForces[5] + elementForces[8] + elementForces[11];
  };

  const collide = (colliders: readonly THREE.Box3[] | undefined) => {
    if (!colliders?.length) return;
    root.updateWorldMatrix(true, false);
    rootInverse.copy(root.matrixWorld).invert();
    const expanded = colliders.map((box) => box.clone().expandByScalar(0.025));
    for (let vertex = 1; vertex < mass.length; vertex++) {
      const p = vertex * 3;
      localPoint.set(positions[p], positions[p + 1], positions[p + 2]);
      worldPoint.copy(localPoint).applyMatrix4(root.matrixWorld);
      for (const box of expanded) {
        if (!box.containsPoint(worldPoint)) continue;
        const faces = [
          { axis: 0, distance: worldPoint.x - box.min.x, value: box.min.x - 0.001 },
          { axis: 0, distance: box.max.x - worldPoint.x, value: box.max.x + 0.001 },
          { axis: 1, distance: worldPoint.y - box.min.y, value: box.min.y - 0.001 },
          { axis: 1, distance: box.max.y - worldPoint.y, value: box.max.y + 0.001 },
          { axis: 2, distance: worldPoint.z - box.min.z, value: box.min.z - 0.001 },
          { axis: 2, distance: box.max.z - worldPoint.z, value: box.max.z + 0.001 },
        ].sort((left, right) => left.distance - right.distance);
        const face = faces[0];
        if (face.axis === 0) worldPoint.x = face.value;
        else if (face.axis === 1) worldPoint.y = face.value;
        else worldPoint.z = face.value;
        localPoint.copy(worldPoint).applyMatrix4(rootInverse);
        positions[p] = localPoint.x;
        positions[p + 1] = localPoint.y;
        positions[p + 2] = localPoint.z;
        velocity[p] *= 0.3;
        velocity[p + 1] *= 0.3;
        velocity[p + 2] *= 0.3;
      }
    }
  };

  const stepSubstep = (dt: number, colliders?: readonly THREE.Box3[]) => {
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
  };

  let disposed = false;
  const rig = {
    type: 'fem-soft-body' as const,
    settings,
    backend: 'CPU corotational tetrahedral FEM',
    step(deltaSeconds: number, colliders?: readonly THREE.Box3[]) {
      if (disposed) return;
      const dt = THREE.MathUtils.clamp(Number.isFinite(deltaSeconds) ? deltaSeconds : 0, 0, 0.06);
      if (dt <= 0) return;
      const young = THREE.MathUtils.clamp(settings.youngsModulus * settings.stiffness, 100, 30000);
      const waveSpeed = Math.sqrt(young / Math.max(0.1, settings.density));
      const stableStep = THREE.MathUtils.clamp(0.24 * Math.max(0.02, minRestEdge) / Math.max(1, waveSpeed), 1 / 960, 1 / 120);
      const substeps = Math.min(16, Math.max(1, Math.ceil(dt / stableStep)));
      const step = dt / substeps;
      for (let iteration = 0; iteration < substeps; iteration++) stepSubstep(step, colliders);
      geometry.computeVertexNormals();
      geometry.computeBoundingSphere();
      (geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    },
    dispose() {
      disposed = true;
      geometry.dispose();
      material.dispose();
    },
  };
  return { root, rig };
}
