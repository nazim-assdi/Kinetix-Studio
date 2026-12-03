import * as THREE from 'three';
import { MarchingCubes } from 'three/addons/objects/MarchingCubes.js';

export type SceneSimulationType = 'cloth' | 'soft-body' | 'fluid' | 'hair';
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
  step(deltaSeconds: number): void;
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
  readonly inverseMass: Float32Array;
  readonly constraints: DistanceConstraint[];
  iterations = 7;
  groundY = -1;
  constructor(positions: Float32Array, inverseMass: Float32Array, constraints: DistanceConstraint[]) {
    this.positions = positions;
    this.previous = positions.slice();
    this.restPositions = positions.slice();
    this.inverseMass = inverseMass;
    this.constraints = constraints;
  }
  step(deltaSeconds: number, settings: SimulationControls, windAxis: 0 | 1 | 2 = 2): void {
    const dt = Math.min(1 / 30, Math.max(0, Number.isFinite(deltaSeconds) ? deltaSeconds : 0));
    if (dt <= 0) return;
    const dt2 = dt * dt;
    const damping = THREE.MathUtils.clamp(settings.damping ?? 0.985, 0.9, 0.9999);
    const wind = THREE.MathUtils.clamp(settings.wind ?? 0, -30, 30);
    const gravity = THREE.MathUtils.clamp(settings.gravity ?? 9.81, -30, 30);
    for (let i = 0; i < this.inverseMass.length; i++) {
      const p = i * 3;
      if (this.inverseMass[i] <= 0) {
        this.positions[p] = this.restPositions[p];
        this.positions[p + 1] = this.restPositions[p + 1];
        this.positions[p + 2] = this.restPositions[p + 2];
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
      this.positions[p] += vx + (windAxis === 0 ? wind : 0) * dt2;
      this.positions[p + 1] += vy - gravity * dt2 + (windAxis === 1 ? wind : 0) * dt2;
      this.positions[p + 2] += vz + (windAxis === 2 ? wind : 0) * dt2;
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
        const correction = error * THREE.MathUtils.clamp(constraint.stiffness * globalStiffness, 0.005, 1);
        const scaleA = correction * wa / total;
        const scaleB = correction * wb / total;
        this.positions[ai] += dx * scaleA;
        this.positions[ai + 1] += dy * scaleA;
        this.positions[ai + 2] += dz * scaleA;
        this.positions[bi] -= dx * scaleB;
        this.positions[bi + 1] -= dy * scaleB;
        this.positions[bi + 2] -= dz * scaleB;
      }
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
  system.groundY = -0.9;
  const settings: SimulationControls = { gravity: 9.81, wind: 2.5, stiffness: 0.92, damping: 0.987 };
  const rig: SceneSimulationRig = {
    type: 'cloth', settings,
    step(dt) { system.step(dt, settings, 2); copySimulationVertices(system, geometry); },
    dispose() { geometry.dispose(); material.dispose(); },
  };
  return { root, rig };
}

export function createSoftBodyRig(radius = 0.86, detail = 2): { root: THREE.Group; rig: SceneSimulationRig } {
  const geometry = new THREE.IcosahedronGeometry(radius, detail);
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
  system.groundY = -0.94;
  const material = new THREE.MeshPhysicalMaterial({
    color: '#9A9FD1', roughness: 0.34, metalness: 0.05, clearcoat: 0.24,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const root = new THREE.Group();
  root.add(mesh);
  const settings: SimulationControls = { gravity: 9.81, wind: 0, stiffness: 0.84, damping: 0.986 };
  const rig: SceneSimulationRig = {
    type: 'soft-body', settings,
    step(dt) {
      system.step(dt, settings, 0);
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
  constructor(count = 320, seed = 97) {
    this.count = count;
    this.smoothingLength = 0.34;
    this.particleMass = 0.004;
    this.radius = 0.047;
    this.positions = new Float32Array(count * 3);
    this.velocities = new Float32Array(count * 3);
    this.densities = new Float32Array(count);
    this.pressures = new Float32Array(count);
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
  step(deltaSeconds: number, controls: SimulationControls): void {
    const dt = Math.min(1 / 60, Math.max(0, deltaSeconds));
    if (!dt) return;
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
    const acceleration = new Float32Array(this.count * 3);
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
    for (let i = 0; i < this.count; i++) {
      const p = i * 3;
      this.velocities[p] = (this.velocities[p] + acceleration[p] * dt) * 0.998;
      this.velocities[p + 1] = (this.velocities[p + 1] + acceleration[p + 1] * dt) * 0.998;
      this.velocities[p + 2] = (this.velocities[p + 2] + acceleration[p + 2] * dt) * 0.998;
      this.positions[p] += this.velocities[p] * dt;
      this.positions[p + 1] += this.velocities[p + 1] * dt;
      this.positions[p + 2] += this.velocities[p + 2] * dt;
      const bounds = 1.65;
      for (let axis = 0; axis < 3; axis++) {
        const value = this.positions[p + axis];
        if (axis === 1 && value < this.radius - 0.98) {
          this.positions[p + axis] = this.radius - 0.98;
          this.velocities[p + axis] = Math.abs(this.velocities[p + axis]) * 0.18;
        } else if (axis !== 1 && Math.abs(value) > bounds) {
          this.positions[p + axis] = Math.sign(value) * bounds;
          this.velocities[p + axis] *= -0.28;
        }
      }
      if (this.positions[p + 1] > 4.2) {
        this.positions[p + 1] = 4.2;
        this.velocities[p + 1] *= -0.2;
      }
    }
  }
  finite(): boolean { return this.positions.every(Number.isFinite) && this.velocities.every(Number.isFinite); }
}

export function createFluidRig(count = 320): { root: THREE.Group; rig: SceneSimulationRig; solver: SPHFluidSimulation } {
  const solver = new SPHFluidSimulation(count);
  const particleGeometry = new THREE.SphereGeometry(solver.radius, 7, 6);
  const particleMaterial = new THREE.MeshPhysicalMaterial({
    color: '#65B6E8', roughness: 0.12, metalness: 0, clearcoat: 0.95,
    transparent: true, opacity: 0.94,
  });
  // Marching Cubes reconstructs a continuous liquid surface from the SPH particles.
  // Resolution 26 keeps the live CPU surface pass practical on integrated GPUs.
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
  const matrix = new THREE.Matrix4();
  const root = new THREE.Group();
  root.add(surface, particles);
  const settings: SimulationControls = { gravity: 9.81, wind: 0.5, stiffness: 0.8, damping: 0.995 };
  const rig: SceneSimulationRig = {
    type: 'fluid', settings,
    step(dt) {
      solver.step(dt, settings);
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
    },
    dispose() {
      surface.geometry.dispose();
      surfaceMaterial.dispose();
      particleGeometry.dispose();
      particleMaterial.dispose();
    },
  };
  return { root, rig, solver };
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
  for (let strand = 0; strand < strandCount; strand++) {
    const y = 1 - 2 * ((strand + 0.5) / strandCount);
    const ring = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = Math.PI * (3 - Math.sqrt(5)) * strand;
    const normal = new THREE.Vector3(Math.cos(theta) * ring, y, Math.sin(theta) * ring);
    const root = normal.clone().multiplyScalar(baseRadius);
    for (let segment = 0; segment <= segments; segment++) {
      const vertex = strand * (segments + 1) + segment;
      const p = vertex * 3;
      const curl = Math.sin(segment * 0.7 + strand * 0.11) * 0.025;
      const point = root.clone().addScaledVector(normal, length * segment / segments);
      point.x += curl * Math.sin(theta);
      point.z += curl * Math.cos(theta);
      positions[p] = point.x; positions[p + 1] = point.y; positions[p + 2] = point.z;
      inverseMass[vertex] = segment === 0 ? 0 : 1;
      if (segment > 0) pairs.push([vertex - 1, vertex, 1]);
      if (segment > 1) pairs.push([vertex - 2, vertex, 0.28]);
    }
  }
  const system = new VerletSpringSystem(positions, inverseMass, buildConstraints(positions, pairs));
  system.groundY = -1.8;
  const linePositions = new Float32Array(strandCount * segments * 2 * 3);
  const lineGeometry = new THREE.BufferGeometry();
  lineGeometry.setAttribute('position', new THREE.BufferAttribute(linePositions, 3).setUsage(THREE.DynamicDrawUsage));
  const lineMaterial = new THREE.LineBasicMaterial({ color: '#A78B68', transparent: true, opacity: 0.88 });
  const lines = new THREE.LineSegments(lineGeometry, lineMaterial);
  const baseGeometry = new THREE.SphereGeometry(baseRadius, 24, 16);
  const baseMaterial = new THREE.MeshStandardMaterial({ color: '#31271E', roughness: 0.88 });
  const baseMesh = new THREE.Mesh(baseGeometry, baseMaterial);
  baseMesh.castShadow = true;
  const rootGroup = new THREE.Group();
  rootGroup.add(baseMesh, lines);
  const settings: SimulationControls = { gravity: 5.8, wind: 2.2, stiffness: 0.9, damping: 0.986 };
  const rig: SceneSimulationRig = {
    type: 'hair', settings,
    step(dt) {
      system.step(dt, settings, 0);
      let target = 0;
      for (let strand = 0; strand < strandCount; strand++) {
        const start = strand * (segments + 1);
        for (let s = 0; s < segments; s++) {
          const a = (start + s) * 3;
          const b = (start + s + 1) * 3;
          linePositions[target++] = system.positions[a];
          linePositions[target++] = system.positions[a + 1];
          linePositions[target++] = system.positions[a + 2];
          linePositions[target++] = system.positions[b];
          linePositions[target++] = system.positions[b + 1];
          linePositions[target++] = system.positions[b + 2];
        }
      }
      (lineGeometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      lineGeometry.computeBoundingSphere();
    },
    dispose() { lineGeometry.dispose(); lineMaterial.dispose(); baseGeometry.dispose(); baseMaterial.dispose(); },
  };
  return { root: rootGroup, rig };
}
