import * as THREE from 'three';
import { MarchingCubes } from 'three/addons/objects/MarchingCubes.js';
import { createFEMSoftBodyRig, sweepPointAgainstAabb } from './femTetrahedral3d';
import { WebGpuSPHComputeBackend, type WebGpuSPHResult } from './webgpuSphCompute';
import { resolveTriangleMeshCollisions, TriangleSelfCollisionSolver, type TriangleColliderSource } from './triangleCollision3d';

export type SceneSimulationType = 'cloth' | 'soft-body' | 'fem-soft-body' | 'fluid' | 'hair';
export type HairGroomBrushMode = 'comb' | 'length' | 'curl' | 'cut';
export interface HairGroomController {
  readonly guideCount: number;
  readonly segmentsPerGuide: number;
  readonly strandLengths: Float32Array;
  applyBrush(point: THREE.Vector3, direction: THREE.Vector3, radius: number, strength: number, mode: HairGroomBrushMode): number;
}
export interface SimulationControls {
  gravity: number;
  wind: number;
  stiffness: number;
  damping: number;
  [key: string]: number;
}
export interface SceneSimulationRig {
  type: SceneSimulationType;
  settings: SimulationControls;
  readonly backend?: string;
  step(deltaSeconds: number, colliders?: readonly THREE.Box3[], triangleColliders?: TriangleColliderSource): void;
  dispose(): void;
}
type DistanceConstraint = { a: number; b: number; rest: number; stiffness: number };

function buildConstraints(positions: Float32Array, pairs: Array<[number, number, number]>): DistanceConstraint[] {
  const constraints: DistanceConstraint[] = [];
  const seen = new Set<string>();
  for (const [a, b, stiffness] of pairs) {
    if (a === b) continue;
    const low = Math.min(a, b);
    const high = Math.max(a, b);
    const key = low + ':' + high;
    if (seen.has(key)) continue;
    seen.add(key);
    const dx = positions[a * 3] - positions[b * 3];
    const dy = positions[a * 3 + 1] - positions[b * 3 + 1];
    const dz = positions[a * 3 + 2] - positions[b * 3 + 2];
    constraints.push({ a, b, rest: Math.hypot(dx, dy, dz), stiffness });
  }
  return constraints;
}

/** Position-based Verlet solver shared by cloth, deformable meshes and groom strands. */
export class VerletSpringSystem {
  readonly positions: Float32Array;
  readonly previous: Float32Array;
  readonly restPositions: Float32Array;
  readonly pinnedTargets: Float32Array;
  readonly inverseMass: Float32Array;
  readonly constraints: DistanceConstraint[];
  iterations = 7;
  private stepAccumulator = 0;
  private readonly fixedStepSeconds = 1 / 60;
  groundY = -1;
  selfCollisionRadius = 0;
  private volumeIndices: number[] = [];
  private restVolume = 0;
  private triangleSelfCollision: TriangleSelfCollisionSolver | null = null;
  constructor(positions: Float32Array, inverseMass: Float32Array, constraints: DistanceConstraint[]) {
    this.positions = positions;
    this.previous = positions.slice();
    this.restPositions = positions.slice();
    this.pinnedTargets = positions.slice();
    this.inverseMass = inverseMass;
    this.constraints = constraints;
  }
  /** Move a fixed particle anchor without releasing its constraint. */
  setPinnedTarget(index: number, position: THREE.Vector3): boolean {
    if (!Number.isInteger(index) || index < 0 || index >= this.inverseMass.length || this.inverseMass[index] > 0) return false;
    const offset = index * 3;
    this.pinnedTargets[offset] = position.x;
    this.pinnedTargets[offset + 1] = position.y;
    this.pinnedTargets[offset + 2] = position.z;
    return true;
  }
  setSelfCollisionSurface(triangleIndices: ArrayLike<number>, radius = 0.025): void {
    this.triangleSelfCollision = new TriangleSelfCollisionSolver(triangleIndices, this.inverseMass.length, radius);
  }
  solvePeerTriangleContacts(root: THREE.Object3D, colliders: TriangleColliderSource | undefined): number {
    return this.triangleSelfCollision?.solveAgainstMeshes(
      root, this.positions, this.inverseMass, this.previous, colliders,
    ) ?? 0;
  }
  setVolumeConstraint(triangleIndices: number[]): void {
    if (triangleIndices.length < 3 || triangleIndices.length % 3 !== 0) {
      this.volumeIndices = [];
      this.restVolume = 0;
      return;
    }
    this.volumeIndices = triangleIndices.slice();
    this.restVolume = this.computeSignedVolume();
  }
  private computeSignedVolume(): number {
    let volume = 0;
    for (let i = 0; i < this.volumeIndices.length; i += 3) {
      const a = this.volumeIndices[i] * 3;
      const b = this.volumeIndices[i + 1] * 3;
      const c = this.volumeIndices[i + 2] * 3;
      const ax = this.positions[a], ay = this.positions[a + 1], az = this.positions[a + 2];
      const bx = this.positions[b], by = this.positions[b + 1], bz = this.positions[b + 2];
      const cx = this.positions[c], cy = this.positions[c + 1], cz = this.positions[c + 2];
      volume += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
    }
    return volume / 6;
  }
  private solveVolumeConstraint(stiffness: number): void {
    if (!this.volumeIndices.length || Math.abs(this.restVolume) < 1e-8) return;
    const gradients = new Float64Array(this.positions.length);
    for (let i = 0; i < this.volumeIndices.length; i += 3) {
      const ai = this.volumeIndices[i] * 3;
      const bi = this.volumeIndices[i + 1] * 3;
      const ci = this.volumeIndices[i + 2] * 3;
      const ax = this.positions[ai], ay = this.positions[ai + 1], az = this.positions[ai + 2];
      const bx = this.positions[bi], by = this.positions[bi + 1], bz = this.positions[bi + 2];
      const cx = this.positions[ci], cy = this.positions[ci + 1], cz = this.positions[ci + 2];
      gradients[ai] += (by * cz - bz * cy) / 6;
      gradients[ai + 1] += (bz * cx - bx * cz) / 6;
      gradients[ai + 2] += (bx * cy - by * cx) / 6;
      gradients[bi] += (cy * az - cz * ay) / 6;
      gradients[bi + 1] += (cz * ax - cx * az) / 6;
      gradients[bi + 2] += (cx * ay - cy * ax) / 6;
      gradients[ci] += (ay * bz - az * by) / 6;
      gradients[ci + 1] += (az * bx - ax * bz) / 6;
      gradients[ci + 2] += (ax * by - ay * bx) / 6;
    }
    let denominator = 0;
    for (let i = 0; i < this.inverseMass.length; i++) {
      const p = i * 3;
      const w = this.inverseMass[i];
      denominator += w * (gradients[p] ** 2 + gradients[p + 1] ** 2 + gradients[p + 2] ** 2);
    }
    if (denominator < 1e-12) return;
    const error = this.computeSignedVolume() - this.restVolume;
    const lambda = -error / denominator * THREE.MathUtils.clamp(stiffness, 0, 1);
    for (let i = 0; i < this.inverseMass.length; i++) {
      const p = i * 3;
      const weight = this.inverseMass[i] * lambda;
      this.positions[p] += gradients[p] * weight;
      this.positions[p + 1] += gradients[p + 1] * weight;
      this.positions[p + 2] += gradients[p + 2] * weight;
    }
  }
  private solveSelfCollision(): void {
    const radius = this.selfCollisionRadius;
    if (!(radius > 0)) return;
    const diameter = radius * 2;
    const diameterSq = diameter * diameter;
    const cell = (value: number) => Math.floor(value / diameter);
    const buckets = new Map<string, number[]>();
    const key = (x: number, y: number, z: number) => x + ',' + y + ',' + z;
    for (let i = 0; i < this.inverseMass.length; i++) {
      if (this.inverseMass[i] <= 0) continue;
      const p = i * 3;
      const bucketKey = key(cell(this.positions[p]), cell(this.positions[p + 1]), cell(this.positions[p + 2]));
      const bucket = buckets.get(bucketKey);
      if (bucket) bucket.push(i); else buckets.set(bucketKey, [i]);
    }
    for (let i = 0; i < this.inverseMass.length; i++) {
      if (this.inverseMass[i] <= 0) continue;
      const p = i * 3;
      const cx = cell(this.positions[p]), cy = cell(this.positions[p + 1]), cz = cell(this.positions[p + 2]);
      for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) for (let oz = -1; oz <= 1; oz++) {
        for (const j of buckets.get(key(cx + ox, cy + oy, cz + oz)) ?? []) {
          if (j <= i) continue;
          const q = j * 3;
          let dx = this.positions[q] - this.positions[p];
          let dy = this.positions[q + 1] - this.positions[p + 1];
          let dz = this.positions[q + 2] - this.positions[p + 2];
          const distanceSq = dx * dx + dy * dy + dz * dz;
          if (distanceSq >= diameterSq) continue;
          const distance = Math.sqrt(Math.max(1e-12, distanceSq));
          if (distance < 1e-6) { dx = 1e-3; dy = 0; dz = 0; }
          const overlap = (diameter - distance) / Math.max(distance, 1e-6);
          const wa = this.inverseMass[i], wb = this.inverseMass[j], total = wa + wb;
          if (total <= 0) continue;
          const correction = Math.min(0.5, overlap * 0.5);
          const scaleA = correction * wa / total, scaleB = correction * wb / total;
          this.positions[p] -= dx * scaleA;
          this.positions[p + 1] -= dy * scaleA;
          this.positions[p + 2] -= dz * scaleA;
          this.positions[q] += dx * scaleB;
          this.positions[q + 1] += dy * scaleB;
          this.positions[q + 2] += dz * scaleB;
        }
      }
    }
  }
  step(
    deltaSeconds: number,
    settings: SimulationControls,
    windAxis: 0 | 1 | 2 = 2,
    perVertexAcceleration?: Float32Array,
    afterSubstep?: () => void,
  ): void {
    const incoming = THREE.MathUtils.clamp(Number.isFinite(deltaSeconds) ? deltaSeconds : 0, 0, 0.06);
    if (incoming <= 0) return;
    this.stepAccumulator = Math.min(0.12, this.stepAccumulator + incoming);
    let substeps = 0;
    while (this.stepAccumulator + 1e-8 >= this.fixedStepSeconds && substeps < 4) {
      this.stepSubstep(this.fixedStepSeconds, settings, windAxis, perVertexAcceleration);
      afterSubstep?.();
      this.stepAccumulator -= this.fixedStepSeconds;
      substeps += 1;
    }
  }
  private stepSubstep(dt: number, settings: SimulationControls, windAxis: 0 | 1 | 2, perVertexAcceleration?: Float32Array): void {
    const dt2 = dt * dt;
    const damping = THREE.MathUtils.clamp(settings.damping ?? 0.985, 0.9, 0.9999);
    const wind = THREE.MathUtils.clamp(settings.wind ?? 0, -30, 30);
    const gravity = THREE.MathUtils.clamp(settings.gravity ?? 9.81, -30, 30);
    for (let i = 0; i < this.inverseMass.length; i++) {
      const p = i * 3;
      if (this.inverseMass[i] <= 0) {
        this.positions[p] = this.pinnedTargets[p];
        this.positions[p + 1] = this.pinnedTargets[p + 1];
        this.positions[p + 2] = this.pinnedTargets[p + 2];
        this.previous[p] = this.positions[p];
        this.previous[p + 1] = this.positions[p + 1];
        this.previous[p + 2] = this.positions[p + 2];
        continue;
      }
      const vx = (this.positions[p] - this.previous[p]) * damping;
      const vy = (this.positions[p + 1] - this.previous[p + 1]) * damping;
      const vz = (this.positions[p + 2] - this.previous[p + 2]) * damping;
      this.previous[p] = this.positions[p];
      this.previous[p + 1] = this.positions[p + 1];
      this.previous[p + 2] = this.positions[p + 2];
      this.positions[p] += vx + (windAxis === 0 ? wind : 0) * dt2 + (perVertexAcceleration?.[p] ?? 0) * dt2;
      this.positions[p + 1] += vy - gravity * dt2 + (windAxis === 1 ? wind : 0) * dt2 + (perVertexAcceleration?.[p + 1] ?? 0) * dt2;
      this.positions[p + 2] += vz + (windAxis === 2 ? wind : 0) * dt2 + (perVertexAcceleration?.[p + 2] ?? 0) * dt2;
    }
    const globalStiffness = THREE.MathUtils.clamp(settings.stiffness ?? 0.8, 0.02, 1);
    for (let iteration = 0; iteration < this.iterations; iteration++) {
      for (const constraint of this.constraints) {
        const ai = constraint.a * 3;
        const bi = constraint.b * 3;
        const dx = this.positions[bi] - this.positions[ai];
        const dy = this.positions[bi + 1] - this.positions[ai + 1];
        const dz = this.positions[bi + 2] - this.positions[ai + 2];
        const length = Math.max(1e-7, Math.hypot(dx, dy, dz));
        const error = (length - constraint.rest) / length;
        const wa = this.inverseMass[constraint.a];
        const wb = this.inverseMass[constraint.b];
        const total = wa + wb;
        if (total <= 0) continue;
        const correction = error * THREE.MathUtils.clamp(constraint.stiffness * globalStiffness, 0, 1);
        const scaleA = correction * wa / total;
        const scaleB = correction * wb / total;
        this.positions[ai] += dx * scaleA;
        this.positions[ai + 1] += dy * scaleA;
        this.positions[ai + 2] += dz * scaleA;
        this.positions[bi] -= dx * scaleB;
        this.positions[bi + 1] -= dy * scaleB;
        this.positions[bi + 2] -= dz * scaleB;
      }
      this.solveSelfCollision();
      if (iteration >= this.iterations - 2) {
        this.triangleSelfCollision?.solve(this.positions, this.inverseMass, this.previous);
      }
      this.solveVolumeConstraint(globalStiffness);
      // Simple floor contact with damped tangential slip.
      for (let i = 0; i < this.inverseMass.length; i++) {
        if (this.inverseMass[i] <= 0) continue;
        const p = i * 3;
        if (this.positions[p + 1] < this.groundY) {
          this.positions[p + 1] = this.groundY;
          this.previous[p] = this.positions[p] - (this.positions[p] - this.previous[p]) * 0.72;
          this.previous[p + 2] = this.positions[p + 2] - (this.positions[p + 2] - this.previous[p + 2]) * 0.72;
          this.previous[p + 1] = this.positions[p + 1];
        }
      }
    }
  }
}

function geometryFromPositions(positions: Float32Array, indices: number[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}
function copySimulationVertices(rig: VerletSpringSystem, geometry: THREE.BufferGeometry): void {
  const attribute = geometry.getAttribute('position') as THREE.BufferAttribute;
  attribute.array.set(rig.positions);
  attribute.needsUpdate = true;
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
}

/** Resolve deformable particles against scene-mesh world AABBs.
 * This is a robust broad-phase contact approximation, not exact triangle CCD. */
type AabbCollisionScratch = {
  inverseWorld: THREE.Matrix4;
  local: THREE.Vector3;
  previousWorld: THREE.Vector3;
  world: THREE.Vector3;
  resolvedWorld: THREE.Vector3;
};
const aabbCollisionScratchByRoot = new WeakMap<THREE.Object3D, AabbCollisionScratch>();

function resolveAabbCollisions(
  root: THREE.Object3D,
  system: VerletSpringSystem,
  colliders: readonly THREE.Box3[] | undefined,
  radius = 0.025,
): void {
  if (!colliders?.length) return;
  root.updateWorldMatrix(true, false);
  let scratch = aabbCollisionScratchByRoot.get(root);
  if (!scratch) {
    scratch = {
      inverseWorld: new THREE.Matrix4(),
      local: new THREE.Vector3(),
      previousWorld: new THREE.Vector3(),
      world: new THREE.Vector3(),
      resolvedWorld: new THREE.Vector3(),
    };
    aabbCollisionScratchByRoot.set(root, scratch);
  }
  scratch.inverseWorld.copy(root.matrixWorld).invert();
  const { inverseWorld, local, previousWorld, world, resolvedWorld } = scratch;
  for (let i = 0; i < system.inverseMass.length; i++) {
    if (system.inverseMass[i] <= 0) continue;
    const p = i * 3;
    local.set(system.previous[p], system.previous[p + 1], system.previous[p + 2]);
    previousWorld.copy(local).applyMatrix4(root.matrixWorld);
    local.set(system.positions[p], system.positions[p + 1], system.positions[p + 2]);
    world.copy(local).applyMatrix4(root.matrixWorld);
    let collided = false;
    for (const box of colliders) {
      if (!sweepPointAgainstAabb(previousWorld, world, box, resolvedWorld, 0.0005, radius)) continue;
      world.copy(resolvedWorld);
      collided = true;
    }
    if (!collided) continue;
    local.copy(world).applyMatrix4(inverseWorld);
    system.positions[p] = local.x;
    system.positions[p + 1] = local.y;
    system.positions[p + 2] = local.z;
    // Reset Verlet history at a hard contact so the corrected point does not
    // immediately integrate its pre-impact trajectory back through the wall.
    system.previous[p] = local.x;
    system.previous[p + 1] = local.y;
    system.previous[p + 2] = local.z;
  }
}

export function createClothRig(width = 3, height = 2.6, columns = 26, rows = 24): { root: THREE.Group; rig: SceneSimulationRig } {
  const positions = new Float32Array(columns * rows * 3);
  const inverseMass = new Float32Array(columns * rows);
  const pairs: Array<[number, number, number]> = [];
  const indices: number[] = [];
  const index = (x: number, y: number) => y * columns + x;
  for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
    const i = index(x, y);
    positions[i * 3] = (x / (columns - 1) - 0.5) * width;
    positions[i * 3 + 1] = 2.8 - y / (rows - 1) * height;
    positions[i * 3 + 2] = 0;
    inverseMass[i] = y === 0 ? 0 : 1;
    if (x + 1 < columns) pairs.push([i, index(x + 1, y), 1]);
    if (y + 1 < rows) pairs.push([i, index(x, y + 1), 1]);
    if (x + 1 < columns && y + 1 < rows) {
      pairs.push([i, index(x + 1, y + 1), 0.85]);
      pairs.push([index(x + 1, y), index(x, y + 1), 0.85]);
    }
    if (x + 2 < columns) pairs.push([i, index(x + 2, y), 0.24]);
    if (y + 2 < rows) pairs.push([i, index(x, y + 2), 0.24]);
    if (x + 1 < columns && y + 1 < rows) {
      const a = i, b = index(x + 1, y), c = index(x, y + 1), d = index(x + 1, y + 1);
      indices.push(a, c, b, b, c, d);
    }
  }
  const geometry = geometryFromPositions(positions, indices);
  const material = new THREE.MeshPhysicalMaterial({
    color: '#7FA9CF', roughness: 0.72, metalness: 0.02, side: THREE.DoubleSide,
    clearcoat: 0.08,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const root = new THREE.Group();
  root.add(mesh);
  const system = new VerletSpringSystem(positions, inverseMass, buildConstraints(positions, pairs));
  mesh.userData.kinetixSimulationBakeDynamic = true;
  mesh.userData.kinetixDeformableSurface = {
    positions: system.positions, previous: system.previous, inverseMass: system.inverseMass, root,
  };
  system.groundY = -0.9;
  system.selfCollisionRadius = 0.035;
  system.setSelfCollisionSurface(indices, 0.028);
  const settings: SimulationControls = { gravity: 9.81, wind: 2.5, stiffness: 0.92, damping: 0.987 };
  const rig: SceneSimulationRig = {
    type: 'cloth', settings,
    step(dt, colliders, triangleColliders) {
      system.step(dt, settings, 2, undefined, () => {
        resolveAabbCollisions(root, system, colliders, 0.018);
        resolveTriangleMeshCollisions(root, system.positions, system.previous, system.inverseMass, triangleColliders, 0.018);
        system.solvePeerTriangleContacts(root, triangleColliders);
      });
      copySimulationVertices(system, geometry);
    },
    dispose() { geometry.dispose(); material.dispose(); },
  };
  return { root, rig };
}

export function createSoftBodyRig(radius = 0.86, detail = 2): { root: THREE.Group; rig: SceneSimulationRig } {
  const sourceGeometry = new THREE.IcosahedronGeometry(radius, detail);
  let geometry: THREE.BufferGeometry = sourceGeometry;
  if (!sourceGeometry.index) {
    // PolyhedronGeometry may be non-indexed: weld coincident face vertices so
    // adjacent triangles share spring nodes and the closed surface has a volume.
    const sourcePosition = sourceGeometry.getAttribute('position');
    const welded: number[] = [];
    const indices: number[] = [];
    const vertexByPosition = new Map<string, number>();
    for (let i = 0; i < sourcePosition.count; i++) {
      const x = sourcePosition.getX(i), y = sourcePosition.getY(i), z = sourcePosition.getZ(i);
      const key = x.toFixed(6) + ',' + y.toFixed(6) + ',' + z.toFixed(6);
      let vertex = vertexByPosition.get(key);
      if (vertex === undefined) {
        vertex = welded.length / 3;
        vertexByPosition.set(key, vertex);
        welded.push(x, y, z);
      }
      indices.push(vertex);
    }
    geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(welded, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    sourceGeometry.dispose();
  }
  const position = geometry.getAttribute('position');
  const positions = new Float32Array(position.array as ArrayLike<number>);
  const inverseMass = new Float32Array(position.count).fill(1);
  const pairs: Array<[number, number, number]> = [];
  const edgeSeen = new Set<string>();
  const index = geometry.index?.array;
  if (index) {
    for (let i = 0; i < index.length; i += 3) {
      const tri = [index[i], index[i + 1], index[i + 2]];
      for (const [a, b] of [[tri[0], tri[1]], [tri[1], tri[2]], [tri[2], tri[0]]]) {
        const key = Math.min(a, b) + ':' + Math.max(a, b);
        if (!edgeSeen.has(key)) { edgeSeen.add(key); pairs.push([a, b, 1]); }
      }
    }
  }
  // Long-range braces preserve the sphere's volume and resist shearing.
  const adjacency = new Map<number, Set<number>>();
  for (const [a, b] of pairs) {
    if (!adjacency.has(a)) adjacency.set(a, new Set());
    if (!adjacency.has(b)) adjacency.set(b, new Set());
    adjacency.get(a)!.add(b); adjacency.get(b)!.add(a);
  }
  const braceSeen = new Set<string>();
  for (const [a, neighbours] of adjacency) for (const b of neighbours) for (const c of adjacency.get(b) ?? []) {
    if (a === c || adjacency.get(a)?.has(c)) continue;
    const key = Math.min(a, c) + ':' + Math.max(a, c);
    if (braceSeen.has(key)) continue;
    braceSeen.add(key);
    pairs.push([a, c, 0.22]);
  }
  const system = new VerletSpringSystem(positions, inverseMass, buildConstraints(positions, pairs));
  if (index) {
    system.setVolumeConstraint(Array.from(index as ArrayLike<number>));
    system.setSelfCollisionSurface(index as ArrayLike<number>, 0.018);
  }
  system.iterations = 9;
  system.groundY = -0.94;
  const material = new THREE.MeshPhysicalMaterial({
    color: '#9A9FD1', roughness: 0.34, metalness: 0.05, clearcoat: 0.24,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const root = new THREE.Group();
  root.add(mesh);
  mesh.userData.kinetixSimulationBakeDynamic = true;
  mesh.userData.kinetixDeformableSurface = {
    positions: system.positions, previous: system.previous, inverseMass: system.inverseMass, root,
  };
  const settings: SimulationControls = { gravity: 9.81, wind: 0, stiffness: 0.84, damping: 0.986 };
  const rig: SceneSimulationRig = {
    type: 'soft-body', settings,
    step(dt, colliders, triangleColliders) {
      system.step(dt, settings, 0, undefined, () => {
        resolveAabbCollisions(root, system, colliders, 0.025);
        resolveTriangleMeshCollisions(root, system.positions, system.previous, system.inverseMass, triangleColliders, 0.025);
        system.solvePeerTriangleContacts(root, triangleColliders);
      });
      copySimulationVertices(system, geometry);
    },
    dispose() { geometry.dispose(); material.dispose(); },
  };
  return { root, rig };
}

export class SPHFluidSimulation {
  readonly positions: Float32Array;
  readonly velocities: Float32Array;
  readonly densities: Float32Array;
  readonly pressures: Float32Array;
  readonly count: number;
  readonly smoothingLength: number;
  readonly particleMass: number;
  readonly radius: number;
  readonly foamCount = 144;
  readonly foamPositions: Float32Array;
  readonly foamLifetimes: Float32Array;
  readonly foamVelocities: Float32Array;
  private readonly accelerationScratch: Float32Array;
  private readonly collisionLocal = new THREE.Vector3();
  private readonly collisionWorld = new THREE.Vector3();
  private stepAccumulator = 0;
  private readonly fixedStepSeconds = 1 / 60;
  private foamCursor = 0;
  private frameNumber = 0;
  private randomState = 0x5EED1234;
  constructor(count = 320, seed = 97) {
    this.count = count;
    this.smoothingLength = 0.34;
    this.particleMass = 0.004;
    this.radius = 0.047;
    this.positions = new Float32Array(count * 3);
    this.velocities = new Float32Array(count * 3);
    this.accelerationScratch = new Float32Array(count * 3);
    this.densities = new Float32Array(count);
    this.pressures = new Float32Array(count);
    this.foamPositions = new Float32Array(this.foamCount * 3);
    this.foamPositions.fill(10000);
    this.foamLifetimes = new Float32Array(this.foamCount);
    this.foamVelocities = new Float32Array(this.foamCount * 3);
    this.randomState = (seed ^ 0x9E3779B9) >>> 0;
    let state = seed >>> 0;
    const random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
    const side = Math.ceil(Math.cbrt(count));
    for (let i = 0; i < count; i++) {
      const x = i % side, y = Math.floor(i / side) % side, z = Math.floor(i / (side * side));
      this.positions[i * 3] = (x - side / 2) * 0.105 + (random() - 0.5) * 0.035;
      this.positions[i * 3 + 1] = 1.7 + y * 0.105;
      this.positions[i * 3 + 2] = (z - side / 2) * 0.105 + (random() - 0.5) * 0.035;
    }
  }
  private cellKey(x: number, y: number, z: number): string { return x + ',' + y + ',' + z; }
  private random(): number {
    this.randomState = (Math.imul(this.randomState, 1664525) + 1013904223) >>> 0;
    return this.randomState / 4294967296;
  }
  private emitFoam(source: number): void {
    const slot = this.foamCursor++ % this.foamCount;
    const p = source * 3, f = slot * 3;
    this.foamPositions[f] = this.positions[p];
    this.foamPositions[f + 1] = this.positions[p + 1];
    this.foamPositions[f + 2] = this.positions[p + 2];
    this.foamVelocities[f] = this.velocities[p] * 0.32 + (this.random() - 0.5) * 1.4;
    this.foamVelocities[f + 1] = Math.max(0.45, Math.abs(this.velocities[p + 1]) * 0.28) + this.random() * 1.6;
    this.foamVelocities[f + 2] = this.velocities[p + 2] * 0.32 + (this.random() - 0.5) * 1.4;
    this.foamLifetimes[slot] = 1.2 + this.random() * 1.8;
  }
  step(deltaSeconds: number, controls: SimulationControls, colliders: readonly THREE.Box3[] = [], root?: THREE.Object3D, gpuForces?: WebGpuSPHResult): void {
    const incoming = THREE.MathUtils.clamp(Number.isFinite(deltaSeconds) ? deltaSeconds : 0, 0, 0.06);
    if (incoming <= 0) return;
    if (gpuForces) {
      // GPU readback is already evaluated for this one bounded dispatch.
      this.stepAccumulator = 0;
      this.stepSubstep(Math.min(this.fixedStepSeconds, incoming), controls, colliders, root, gpuForces);
      return;
    }
    this.stepAccumulator = Math.min(0.12, this.stepAccumulator + incoming);
    let substeps = 0;
    while (this.stepAccumulator + 1e-8 >= this.fixedStepSeconds && substeps < 4) {
      this.stepSubstep(this.fixedStepSeconds, controls, colliders, root);
      this.stepAccumulator -= this.fixedStepSeconds;
      substeps += 1;
    }
  }
  private stepSubstep(deltaSeconds: number, controls: SimulationControls, colliders: readonly THREE.Box3[], root?: THREE.Object3D, gpuForces?: WebGpuSPHResult): void {
    const dt = Math.min(this.fixedStepSeconds, Math.max(0, deltaSeconds));
    if (!dt) return;
    const acceleration = this.accelerationScratch;
    acceleration.fill(0);
    if (gpuForces && gpuForces.density.length === this.count && gpuForces.acceleration.length === this.count * 4) {
      for (let i = 0; i < this.count; i++) {
        this.densities[i] = Math.max(0.64, gpuForces.density[i]);
        this.pressures[i] = 14 * THREE.MathUtils.clamp(controls.stiffness ?? 0.8, 0.05, 1.5) * Math.max(-0.15, this.densities[i] - 3.2);
        acceleration[i * 3] = gpuForces.acceleration[i * 4];
        acceleration[i * 3 + 1] = gpuForces.acceleration[i * 4 + 1];
        acceleration[i * 3 + 2] = gpuForces.acceleration[i * 4 + 2];
      }
    } else {
      const h = this.smoothingLength, h2 = h * h;
      const poly6 = 315 / (64 * Math.PI * Math.pow(h, 9));
      const spikyGrad = -45 / (Math.PI * Math.pow(h, 6));
      const viscosityLap = 45 / (Math.PI * Math.pow(h, 6));
      const cells = new Map<string, number[]>();
      const cell = (v: number) => Math.floor(v / h);
      for (let i = 0; i < this.count; i++) {
        const p = i * 3;
        const key = this.cellKey(cell(this.positions[p]), cell(this.positions[p + 1]), cell(this.positions[p + 2]));
        const list = cells.get(key);
        if (list) list.push(i); else cells.set(key, [i]);
      }
      const restDensity = 3.2;
      const pressureStiffness = 14;
      for (let i = 0; i < this.count; i++) {
        const p = i * 3;
        let density = this.particleMass * poly6 * Math.pow(h2 * 0.2, 3);
        const cx = cell(this.positions[p]), cy = cell(this.positions[p + 1]), cz = cell(this.positions[p + 2]);
        for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) for (let oz = -1; oz <= 1; oz++) {
          for (const j of cells.get(this.cellKey(cx + ox, cy + oy, cz + oz)) ?? []) {
            const q = j * 3;
            const dx = this.positions[p] - this.positions[q];
            const dy = this.positions[p + 1] - this.positions[q + 1];
            const dz = this.positions[p + 2] - this.positions[q + 2];
            const r2 = dx * dx + dy * dy + dz * dz;
            if (r2 < h2) density += this.particleMass * poly6 * Math.pow(h2 - r2, 3);
          }
        }
        this.densities[i] = Math.max(restDensity * 0.2, density);
        this.pressures[i] = pressureStiffness * Math.max(-0.15, density - restDensity);
      }
      const viscosity = 0.24;
      const gravity = THREE.MathUtils.clamp(controls.gravity ?? 9.81, -30, 30);
      const wind = THREE.MathUtils.clamp(controls.wind ?? 0, -20, 20);
      for (let i = 0; i < this.count; i++) {
        const p = i * 3;
        let ax = wind * 0.015;
        let ay = -gravity;
        let az = Math.sin(i * 0.73) * wind * 0.004;
        const cx = cell(this.positions[p]), cy = cell(this.positions[p + 1]), cz = cell(this.positions[p + 2]);
        const rhoI = Math.max(0.01, this.densities[i]);
        for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) for (let oz = -1; oz <= 1; oz++) {
          for (const j of cells.get(this.cellKey(cx + ox, cy + oy, cz + oz)) ?? []) {
            if (j === i) continue;
            const q = j * 3;
            const dx = this.positions[p] - this.positions[q];
            const dy = this.positions[p + 1] - this.positions[q + 1];
            const dz = this.positions[p + 2] - this.positions[q + 2];
            const r2 = dx * dx + dy * dy + dz * dz;
            const r = Math.sqrt(r2);
            if (r <= 1e-5 || r >= h) continue;
            const pressure = -this.particleMass * (this.pressures[i] + this.pressures[j]) / (2 * Math.max(0.01, this.densities[j]));
            const grad = spikyGrad * Math.pow(h - r, 2) / r;
            ax += pressure * grad * dx / rhoI;
            ay += pressure * grad * dy / rhoI;
            az += pressure * grad * dz / rhoI;
            const lap = viscosityLap * (h - r);
            const visc = viscosity * this.particleMass * lap / Math.max(0.01, this.densities[j] * rhoI);
            ax += visc * (this.velocities[q] - this.velocities[p]);
            ay += visc * (this.velocities[q + 1] - this.velocities[p + 1]);
            az += visc * (this.velocities[q + 2] - this.velocities[p + 2]);
          }
        }
        acceleration[p] = THREE.MathUtils.clamp(ax, -80, 80);
        acceleration[p + 1] = THREE.MathUtils.clamp(ay, -80, 80);
        acceleration[p + 2] = THREE.MathUtils.clamp(az, -80, 80);
      }
    }
    root?.updateWorldMatrix(true, false);
    const inverseRoot = root ? root.matrixWorld.clone().invert() : null;
    const expandedColliders = colliders.map((box) => box.clone().expandByScalar(this.radius));
    for (let i = 0; i < this.count; i++) {
      const p = i * 3;
      this.velocities[p] = (this.velocities[p] + acceleration[p] * dt) * 0.998;
      this.velocities[p + 1] = (this.velocities[p + 1] + acceleration[p + 1] * dt) * 0.998;
      this.velocities[p + 2] = (this.velocities[p + 2] + acceleration[p + 2] * dt) * 0.998;
      this.positions[p] += this.velocities[p] * dt;
      this.positions[p + 1] += this.velocities[p + 1] * dt;
      this.positions[p + 2] += this.velocities[p + 2] * dt;
      const bounds = 1.65;
      let impact = false;
      for (let axis = 0; axis < 3; axis++) {
        const value = this.positions[p + axis];
        if (axis === 1 && value < this.radius - 0.98) {
          this.positions[p + axis] = this.radius - 0.98;
          this.velocities[p + axis] = Math.abs(this.velocities[p + axis]) * 0.18;
          impact = true;
        } else if (axis !== 1 && Math.abs(value) > bounds) {
          this.positions[p + axis] = Math.sign(value) * bounds;
          this.velocities[p + axis] *= -0.28;
          impact = true;
        }
      }
      if (this.positions[p + 1] > 4.2) {
        this.positions[p + 1] = 4.2;
        this.velocities[p + 1] *= -0.2;
        impact = true;
      }
      if (inverseRoot && expandedColliders.length) {
        const local = this.collisionLocal.set(this.positions[p], this.positions[p + 1], this.positions[p + 2]);
        const world = this.collisionWorld.copy(local).applyMatrix4(root!.matrixWorld);
        for (const box of expandedColliders) {
          if (!box.containsPoint(world)) continue;
          let nearestAxis = 0;
          let nearestValue = world.x;
          let nearestDistance = Infinity;
          for (let axis = 0; axis < 3; axis++) {
            const coordinate = world.getComponent(axis);
            const min = box.min.getComponent(axis);
            const max = box.max.getComponent(axis);
            const distanceToMin = coordinate - min;
            if (distanceToMin < nearestDistance) {
              nearestDistance = distanceToMin;
              nearestAxis = axis;
              nearestValue = min - 0.001;
            }
            const distanceToMax = max - coordinate;
            if (distanceToMax < nearestDistance) {
              nearestDistance = distanceToMax;
              nearestAxis = axis;
              nearestValue = max + 0.001;
            }
          }
          world.setComponent(nearestAxis, nearestValue);
          impact = true;
        }
        if (impact) {
          local.copy(world).applyMatrix4(inverseRoot);
          this.positions[p] = local.x;
          this.positions[p + 1] = local.y;
          this.positions[p + 2] = local.z;
        }
      }
      const speed = Math.hypot(this.velocities[p], this.velocities[p + 1], this.velocities[p + 2]);
      const foamAmount = THREE.MathUtils.clamp(controls.foam ?? 0.6, 0, 1);
      if (foamAmount > 0.001 && (impact || speed > 3.1) && (i + this.frameNumber * 7) % Math.max(2, Math.round(18 / foamAmount)) === 0) {
        this.emitFoam(i);
      }
    }
    this.frameNumber++;
    const foamGravity = THREE.MathUtils.clamp(controls.gravity ?? 9.81, -30, 30) * 0.22;
    for (let i = 0; i < this.foamCount; i++) {
      if (this.foamLifetimes[i] <= 0) continue;
      const p = i * 3;
      this.foamLifetimes[i] = Math.max(0, this.foamLifetimes[i] - dt);
      this.foamVelocities[p + 1] -= foamGravity * dt;
      this.foamVelocities[p] *= 0.993;
      this.foamVelocities[p + 1] *= 0.993;
      this.foamVelocities[p + 2] *= 0.993;
      this.foamPositions[p] += this.foamVelocities[p] * dt;
      this.foamPositions[p + 1] += this.foamVelocities[p + 1] * dt;
      this.foamPositions[p + 2] += this.foamVelocities[p + 2] * dt;
      if (this.foamPositions[p + 1] < this.radius - 0.98) {
        this.foamPositions[p + 1] = this.radius - 0.98;
        this.foamVelocities[p + 1] = Math.abs(this.foamVelocities[p + 1]) * 0.12;
      }
    }
  }
  finite(): boolean { return this.positions.every(Number.isFinite) && this.velocities.every(Number.isFinite); }
}

export function createFluidRig(count = 320, options: { enableGpu?: boolean } = {}): { root: THREE.Group; rig: SceneSimulationRig; solver: SPHFluidSimulation } {
  const solver = new SPHFluidSimulation(count);
  const particleGeometry = new THREE.SphereGeometry(solver.radius, 7, 6);
  const particleMaterial = new THREE.MeshPhysicalMaterial({
    color: '#65B6E8', roughness: 0.12, metalness: 0, clearcoat: 0.95,
    transparent: true, opacity: 0.94,
  });
  const surfaceMaterial = new THREE.MeshPhysicalMaterial({
    color: '#65B6E8', roughness: 0.075, metalness: 0.0, clearcoat: 1.0,
    clearcoatRoughness: 0.035, side: THREE.DoubleSide,
  });
  const surface = new MarchingCubes(26, surfaceMaterial, false, false, 18000);
  surface.isolation = 80;
  surface.position.set(0, 1.61, 0);
  surface.scale.set(1.65, 2.59, 1.65);
  surface.castShadow = true;
  surface.receiveShadow = true;
  const particles = new THREE.InstancedMesh(particleGeometry, particleMaterial, count);
  particles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  particles.visible = false;
  const foamGeometry = new THREE.SphereGeometry(0.018, 6, 5);
  const foamMaterial = new THREE.MeshPhysicalMaterial({ color: '#F5FBFF', roughness: 0.2, metalness: 0, clearcoat: 0.7 });
  const foam = new THREE.InstancedMesh(foamGeometry, foamMaterial, solver.foamCount);
  foam.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const matrix = new THREE.Matrix4();
  const root = new THREE.Group();
  surface.userData.kinetixSimulationBakeDynamic = true;
  particles.userData.kinetixSimulationBakeDynamic = true;
  foam.userData.kinetixSimulationBakeDynamic = true;
  root.add(surface, particles, foam);
  const settings: SimulationControls = { gravity: 9.81, wind: 0.5, stiffness: 0.8, damping: 0.995, foam: 0.65 };
  let gpuBackend: WebGpuSPHComputeBackend | null = null;
  let gpuPending = false;
  let pendingDelta = 0;
  let disposed = false;
  let lastColliders: readonly THREE.Box3[] = [];
  const updateSurface = () => {
    surface.reset();
    for (let i = 0; i < count; i++) {
      const p = i * 3;
      matrix.makeTranslation(solver.positions[p], solver.positions[p + 1], solver.positions[p + 2]);
      particles.setMatrixAt(i, matrix);
      const x = THREE.MathUtils.clamp((solver.positions[p] + 1.65) / 3.3, 0.005, 0.995);
      const y = THREE.MathUtils.clamp((solver.positions[p + 1] + 0.98) / 5.18, 0.005, 0.995);
      const z = THREE.MathUtils.clamp((solver.positions[p + 2] + 1.65) / 3.3, 0.005, 0.995);
      surface.addBall(x, y, z, 0.19, 12);
    }
    surface.update();
    particles.instanceMatrix.needsUpdate = true;
    particles.computeBoundingSphere();
    for (let i = 0; i < solver.foamCount; i++) {
      const p = i * 3;
      const life = solver.foamLifetimes[i];
      const scale = life > 0 ? Math.max(0.01, life / 2.5) : 0;
      matrix.makeScale(scale, scale, scale);
      matrix.setPosition(solver.foamPositions[p], solver.foamPositions[p + 1], solver.foamPositions[p + 2]);
      foam.setMatrixAt(i, matrix);
    }
    foam.instanceMatrix.needsUpdate = true;
    foam.computeBoundingSphere();
  };
  const runGpu = async () => {
    if (disposed || gpuPending || !gpuBackend?.isReady || pendingDelta <= 1e-5) return;
    gpuPending = true;
    const dt = Math.min(1 / 60, pendingDelta);
    pendingDelta -= dt;
    const snapshot = { ...settings };
    try {
      const result = await gpuBackend.compute(solver.positions, solver.velocities, dt, snapshot);
      if (disposed) return;
      if (result) solver.step(dt, snapshot, lastColliders, root, result);
      else {
        gpuBackend?.dispose();
        gpuBackend = null;
        const fallbackDt = Math.min(0.12, dt + pendingDelta);
        pendingDelta = 0;
        solver.step(fallbackDt, snapshot, lastColliders, root);
      }
      updateSurface();
    } catch {
      gpuBackend?.dispose();
      gpuBackend = null;
      if (!disposed) {
        const fallbackDt = Math.min(0.12, dt + pendingDelta);
        pendingDelta = 0;
        solver.step(fallbackDt, snapshot, lastColliders, root);
        updateSurface();
      }
    } finally {
      gpuPending = false;
      if (!disposed && pendingDelta > 1e-5) void runGpu();
    }
  };
  if (options.enableGpu !== false) {
    void WebGpuSPHComputeBackend.create(count).then((backend) => {
      if (disposed) backend?.dispose();
      else gpuBackend = backend;
    }).catch(() => { gpuBackend = null; });
  }

  const rig: SceneSimulationRig = {
    type: 'fluid',
    settings,
    get backend() { return gpuBackend?.isReady ? 'WebGPU SPH · density / pressure / viscosity' : 'CPU SPH fallback'; },
    step(dt, colliders) {
      if (disposed) return;
      lastColliders = colliders ?? [];
      const delta = THREE.MathUtils.clamp(Number.isFinite(dt) ? dt : 0, 0, 0.06);
      if (gpuBackend?.isReady) {
        pendingDelta = Math.min(0.12, pendingDelta + delta);
        void runGpu();
      } else {
        solver.step(delta, settings, lastColliders, root);
        updateSurface();
      }
    },
    dispose() {
      disposed = true;
      gpuBackend?.dispose();
      gpuBackend = null;
      surface.geometry.dispose();
      surfaceMaterial.dispose();
      particleGeometry.dispose();
      particleMaterial.dispose();
      foamGeometry.dispose();
      foamMaterial.dispose();
    },
  };
  return { root, rig, solver };
}

export function createFEMSoftBody(): { root: THREE.Group; rig: SceneSimulationRig } {
  const created = createFEMSoftBodyRig();
  return { root: created.root, rig: created.rig as unknown as SceneSimulationRig };
}

export function createHairRig(strandCount = 420, segments = 7): { root: THREE.Group; rig: SceneSimulationRig } {
  const total = strandCount * (segments + 1);
  const positions = new Float32Array(total * 3);
  const inverseMass = new Float32Array(total);
  const pairs: Array<[number, number, number]> = [];
  let state = 0xA341316C;
  const random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
  const baseRadius = 0.76;
  const length = 0.58;
  const rootNormals: THREE.Vector3[] = [];
  const baseSettings: SimulationControls = { gravity: 5.8, wind: 2.2, stiffness: 0.9, damping: 0.986, comb: 0.18, clump: 0.22, curl: 0.32 };
  for (let strand = 0; strand < strandCount; strand++) {
    const y = 1 - 2 * ((strand + 0.5) / strandCount);
    const ring = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = Math.PI * (3 - Math.sqrt(5)) * strand;
    const normal = new THREE.Vector3(Math.cos(theta) * ring, y, Math.sin(theta) * ring).normalize();
    rootNormals.push(normal);
    const root = normal.clone().multiplyScalar(baseRadius);
    for (let segment = 0; segment <= segments; segment++) {
      const vertex = strand * (segments + 1) + segment;
      const p = vertex * 3;
      const curl = Math.sin(segment * 0.7 + strand * 0.11) * 0.025 * baseSettings.curl;
      const point = root.clone().addScaledVector(normal, length * segment / segments);
      point.x += curl * Math.sin(theta);
      point.z += curl * Math.cos(theta);
      point.x += (random() - 0.5) * 0.003 * segment;
      point.z += (random() - 0.5) * 0.003 * segment;
      positions[p] = point.x; positions[p + 1] = point.y; positions[p + 2] = point.z;
      inverseMass[vertex] = segment === 0 ? 0 : 1;
      if (segment > 0) pairs.push([vertex - 1, vertex, 1]);
      if (segment > 1) pairs.push([vertex - 2, vertex, 0.28]);
      if (segment > 3) pairs.push([vertex - 3, vertex, 0.08]);
    }
  }
  const system = new VerletSpringSystem(positions, inverseMass, buildConstraints(positions, pairs));
  system.groundY = -1.8;
  system.iterations = 5;
  const clumpPairs: Array<[number, number, number]> = [];
  // Neighboring guides receive low-compliance links so the groom can form controllable clumps.
  for (let strand = 0; strand < strandCount - 1; strand++) {
    for (let segment = 1; segment <= segments; segment++) {
      const a = strand * (segments + 1) + segment;
      const b = (strand + 1) * (segments + 1) + segment;
      clumpPairs.push([a, b, 0]);
    }
  }
  const clumpConstraints = buildConstraints(positions, clumpPairs);
  system.constraints.push(...clumpConstraints);
  const strandLengths = new Float32Array(strandCount).fill(segments);
  const groom: HairGroomController = {
    guideCount: strandCount,
    segmentsPerGuide: segments,
    strandLengths,
    applyBrush(point, direction, radius, strength, mode) {
      const safeRadius = THREE.MathUtils.clamp(radius, 0.03, 2.5);
      const amount = THREE.MathUtils.clamp(strength, 0.01, 1);
      const radiusSq = safeRadius * safeRadius;
      const normalizedDirection = direction.clone();
      if (normalizedDirection.lengthSq() < 1e-6) normalizedDirection.set(1, 0, 0);
      normalizedDirection.normalize();
      let changed = 0;
      const touched = new Set<number>();
      for (let strand = 0; strand < strandCount; strand++) {
        const strandStart = strand * (segments + 1);
        let nearest = Infinity;
        let nearestSegment = 1;
        for (let segment = 1; segment <= segments; segment++) {
          const p = (strandStart + segment) * 3;
          const dx = system.positions[p] - point.x;
          const dy = system.positions[p + 1] - point.y;
          const dz = system.positions[p + 2] - point.z;
          const distanceSq = dx * dx + dy * dy + dz * dz;
          if (distanceSq < nearest) { nearest = distanceSq; nearestSegment = segment; }
        }
        if (nearest > radiusSq) continue;
        const falloff = Math.pow(1 - Math.sqrt(nearest) / safeRadius, 2) * amount;
        const currentLength = strandLengths[strand];
        if (mode === 'cut') {
          const nextLength = Math.max(1, Math.min(currentLength, nearestSegment - falloff * Math.max(1, segments * 0.42)));
          if (nextLength >= currentLength - 0.001) continue;
          strandLengths[strand] = nextLength;
          const lastKept = Math.max(1, Math.floor(nextLength));
          const endOffset = (strandStart + lastKept) * 3;
          const endpoint = new THREE.Vector3(system.positions[endOffset], system.positions[endOffset + 1], system.positions[endOffset + 2]);
          for (let segment = lastKept + 1; segment <= segments; segment++) {
            const vertex = strandStart + segment;
            const p = vertex * 3;
            system.inverseMass[vertex] = 0;
            system.positions[p] = endpoint.x; system.positions[p + 1] = endpoint.y; system.positions[p + 2] = endpoint.z;
            system.previous[p] = endpoint.x; system.previous[p + 1] = endpoint.y; system.previous[p + 2] = endpoint.z;
            system.restPositions[p] = endpoint.x; system.restPositions[p + 1] = endpoint.y; system.restPositions[p + 2] = endpoint.z;
            system.setPinnedTarget(vertex, endpoint);
          }
          touched.add(strand);
          changed++;
          continue;
        }
        const rootOffset = strandStart * 3;
        const root = new THREE.Vector3(system.positions[rootOffset], system.positions[rootOffset + 1], system.positions[rootOffset + 2]);
        const radial = root.clone().normalize();
        const side = new THREE.Vector3(-radial.z, 0, radial.x);
        if (side.lengthSq() < 1e-5) side.set(1, 0, 0);
        side.normalize();
        for (let segment = 1; segment <= Math.floor(currentLength); segment++) {
          const vertex = strandStart + segment;
          if (system.inverseMass[vertex] <= 0) continue;
          const p = vertex * 3;
          const current = new THREE.Vector3(system.positions[p], system.positions[p + 1], system.positions[p + 2]);
          const distanceSq = current.distanceToSquared(point);
          if (distanceSq > radiusSq) continue;
          const localFalloff = Math.pow(1 - Math.sqrt(distanceSq) / safeRadius, 2) * amount;
          const along = segment / segments;
          let delta = new THREE.Vector3();
          if (mode === 'comb') {
            delta.copy(normalizedDirection).multiplyScalar(localFalloff * (0.12 + along * 0.28));
          } else if (mode === 'length') {
            delta.copy(current).sub(root).multiplyScalar(localFalloff * 0.38);
          } else if (mode === 'curl') {
            const phase = segment * 0.95 + strand * 0.37;
            delta.copy(side).multiplyScalar(Math.sin(phase) * localFalloff * 0.07);
          }
          if (delta.lengthSq() < 1e-10) continue;
          system.positions[p] += delta.x; system.positions[p + 1] += delta.y; system.positions[p + 2] += delta.z;
          system.previous[p] += delta.x; system.previous[p + 1] += delta.y; system.previous[p + 2] += delta.z;
          system.restPositions[p] += delta.x; system.restPositions[p + 1] += delta.y; system.restPositions[p + 2] += delta.z;
          touched.add(strand);
          changed++;
        }
      }
      if (touched.size) {
        for (const constraint of system.constraints) {
          const strandA = Math.floor(constraint.a / (segments + 1));
          const strandB = Math.floor(constraint.b / (segments + 1));
          if (strandA !== strandB || !touched.has(strandA)) continue;
          const localA = constraint.a - strandA * (segments + 1);
          const localB = constraint.b - strandB * (segments + 1);
          if (localA > strandLengths[strandA] || localB > strandLengths[strandA]) { constraint.rest = 0; continue; }
          const a = constraint.a * 3, b = constraint.b * 3;
          constraint.rest = Math.hypot(
            system.restPositions[a] - system.restPositions[b],
            system.restPositions[a + 1] - system.restPositions[b + 1],
            system.restPositions[a + 2] - system.restPositions[b + 2],
          );
        }
      }
      return changed;
    },
  };
  const forces = new Float32Array(total * 3);
  const cardPositions = new Float32Array(strandCount * segments * 4 * 3);
  const cardIndices: number[] = [];
  const cardColors = new Float32Array(strandCount * segments * 4 * 3);
  for (let strand = 0; strand < strandCount; strand++) {
    for (let segment = 0; segment < segments; segment++) {
      const quad = strand * segments + segment;
      const base = quad * 4;
      const vertex = base * 3;
      const t = segment / Math.max(1, segments - 1);
      const shade = 0.7 + t * 0.3;
      for (let k = 0; k < 4; k++) {
        cardColors[vertex + k * 3] = shade;
        cardColors[vertex + k * 3 + 1] = shade * 0.84;
        cardColors[vertex + k * 3 + 2] = shade * 0.62;
      }
      cardIndices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
    }
  }
  const lineGeometry = new THREE.BufferGeometry();
  lineGeometry.setAttribute('position', new THREE.BufferAttribute(cardPositions, 3).setUsage(THREE.DynamicDrawUsage));
  lineGeometry.setAttribute('color', new THREE.BufferAttribute(cardColors, 3));
  lineGeometry.setIndex(cardIndices);
  const lineMaterial = new THREE.MeshPhysicalMaterial({
    color: '#8E6845', vertexColors: true, roughness: 0.74, metalness: 0,
    side: THREE.DoubleSide, clearcoat: 0.08,
  });
  const strandsMesh = new THREE.Mesh(lineGeometry, lineMaterial);
  strandsMesh.userData.kinetixSimulationBakeDynamic = true;
  strandsMesh.name = 'Groom Strand Cards';
  strandsMesh.castShadow = true;
  strandsMesh.receiveShadow = true;
  const baseGeometry = new THREE.SphereGeometry(baseRadius, 32, 24);
  const baseMaterial = new THREE.MeshStandardMaterial({ color: '#31271E', roughness: 0.88 });
  const baseMesh = new THREE.Mesh(baseGeometry, baseMaterial);
  baseMesh.name = 'Groom Scalp';
  baseMesh.castShadow = true;
  const rootGroup = new THREE.Group();
  rootGroup.add(baseMesh, strandsMesh);
  rootGroup.userData.kinetixHairGroom = groom;
  rootGroup.userData.kinetixHairGuideCount = strandCount;
  let elapsed = 0;
  const rig: SceneSimulationRig = {
    type: 'hair', settings: baseSettings,
    step(dt) {
      elapsed += Math.max(0, dt);
      forces.fill(0);
      for (let strand = 0; strand < strandCount; strand++) {
        const normal = rootNormals[strand];
        const theta = Math.atan2(normal.z, normal.x);
        for (let segment = 1; segment <= segments; segment++) {
          const vertex = strand * (segments + 1) + segment;
          const p = vertex * 3;
          const phase = elapsed * 3.2 + segment * 0.9 + strand * 0.21;
          forces[p] = baseSettings.comb * 9.0 + Math.cos(phase) * baseSettings.curl * 2.1 * Math.sin(theta);
          forces[p + 1] = Math.sin(phase * 0.7) * baseSettings.curl * 1.1;
          forces[p + 2] = Math.sin(phase) * baseSettings.curl * 2.1 * Math.cos(theta);
        }
      }
      for (const constraint of clumpConstraints) constraint.stiffness = THREE.MathUtils.clamp(baseSettings.clump, 0, 1) * 0.18;
      system.step(dt, baseSettings, 0, forces);
      for (let strand = 0; strand < strandCount; strand++) {
        const strandStart = strand * (segments + 1);
        const keepThrough = Math.max(1, Math.floor(strandLengths[strand]));
        const endpoint = (strandStart + keepThrough) * 3;
        for (let segment = keepThrough + 1; segment <= segments; segment++) {
          const p = (strandStart + segment) * 3;
          system.positions[p] = system.restPositions[endpoint];
          system.positions[p + 1] = system.restPositions[endpoint + 1];
          system.positions[p + 2] = system.restPositions[endpoint + 2];
        }
      }
      const side = new THREE.Vector3();
      const tangent = new THREE.Vector3();
      const guideSide = new THREE.Vector3();
      const start = new THREE.Vector3();
      const end = new THREE.Vector3();
      for (let strand = 0; strand < strandCount; strand++) {
        const strandStart = strand * (segments + 1);
        guideSide.set(-rootNormals[strand].z, 0, rootNormals[strand].x);
        if (guideSide.lengthSq() < 1e-5) guideSide.set(1, 0, 0);
        guideSide.normalize();
        for (let segment = 0; segment < segments; segment++) {
          const a = (strandStart + segment) * 3;
          const b = (strandStart + segment + 1) * 3;
          start.set(system.positions[a], system.positions[a + 1], system.positions[a + 2]);
          end.set(system.positions[b], system.positions[b + 1], system.positions[b + 2]);
          tangent.copy(end).sub(start).normalize();
          side.copy(guideSide).addScaledVector(tangent, -guideSide.dot(tangent));
          if (side.lengthSq() < 1e-5) side.set(1, 0, 0).cross(tangent);
          side.normalize().multiplyScalar(0.006 * (1 - segment / segments * 0.86));
          const offset = (strand * segments + segment) * 12;
          cardPositions[offset] = start.x + side.x;
          cardPositions[offset + 1] = start.y + side.y;
          cardPositions[offset + 2] = start.z + side.z;
          cardPositions[offset + 3] = start.x - side.x;
          cardPositions[offset + 4] = start.y - side.y;
          cardPositions[offset + 5] = start.z - side.z;
          cardPositions[offset + 6] = end.x + side.x;
          cardPositions[offset + 7] = end.y + side.y;
          cardPositions[offset + 8] = end.z + side.z;
          cardPositions[offset + 9] = end.x - side.x;
          cardPositions[offset + 10] = end.y - side.y;
          cardPositions[offset + 11] = end.z - side.z;
        }
      }
      const attribute = lineGeometry.getAttribute('position') as THREE.BufferAttribute;
      attribute.needsUpdate = true;
      lineGeometry.computeVertexNormals();
      lineGeometry.computeBoundingSphere();
    },
    dispose() {
      lineGeometry.dispose();
      lineMaterial.dispose();
      baseGeometry.dispose();
      baseMaterial.dispose();
    },
  };
  return { root: rootGroup, rig };
}
