import type { PyroSimulationOptions, PyroVolumeGrid } from './volumePyro';

export interface FlipParticleState {
  capacity: number;
  count: number;
  positions: Float32Array;
  velocities: Float32Array;
  density: Float32Array;
  temperature: Float32Array;
  fuel: Float32Array;
  flame: Float32Array;
  gridVelocityX: Float32Array;
  gridVelocityY: Float32Array;
  gridVelocityZ: Float32Array;
  /** APIC affine velocity matrix, nine row-major coefficients per particle. */
  affine?: Float32Array;
  /** Previous staggered MAC face velocities used for FLIP deltas. */
  macVelocityX?: Float32Array;
  macVelocityY?: Float32Array;
  macVelocityZ?: Float32Array;
  flipRatio: number;
  elapsed: number;
}

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, Number.isFinite(value) ? value : min));
const clamp01 = (value: number) => clamp(value, 0, 1);
const indexOf = (x: number, y: number, z: number, nx: number, ny: number) =>
  (z * ny + y) * nx + x;

function sample(values: Float32Array, x: number, y: number, z: number, nx: number, ny: number, nz: number): number {
  const px = clamp(x, 0, nx - 1), py = clamp(y, 0, ny - 1), pz = clamp(z, 0, nz - 1);
  const x0 = Math.floor(px), y0 = Math.floor(py), z0 = Math.floor(pz);
  const x1 = Math.min(nx - 1, x0 + 1), y1 = Math.min(ny - 1, y0 + 1), z1 = Math.min(nz - 1, z0 + 1);
  const tx = px - x0, ty = py - y0, tz = pz - z0;
  const a = values[indexOf(x0, y0, z0, nx, ny)] * (1 - tx) + values[indexOf(x1, y0, z0, nx, ny)] * tx;
  const b = values[indexOf(x0, y1, z0, nx, ny)] * (1 - tx) + values[indexOf(x1, y1, z0, nx, ny)] * tx;
  const c = values[indexOf(x0, y0, z1, nx, ny)] * (1 - tx) + values[indexOf(x1, y0, z1, nx, ny)] * tx;
  const d = values[indexOf(x0, y1, z1, nx, ny)] * (1 - tx) + values[indexOf(x1, y1, z1, nx, ny)] * tx;
  return (a * (1 - ty) + b * ty) * (1 - tz) + (c * (1 - ty) + d * ty) * tz;
}

function deposit(
  values: Float32Array, weights: Float32Array,
  x: number, y: number, z: number, value: number,
  nx: number, ny: number, nz: number
): void {
  const px = clamp(x, 0, nx - 1.001), py = clamp(y, 0, ny - 1.001), pz = clamp(z, 0, nz - 1.001);
  const x0 = Math.floor(px), y0 = Math.floor(py), z0 = Math.floor(pz);
  const tx = px - x0, ty = py - y0, tz = pz - z0;
  for (let dz = 0; dz <= 1; dz++) for (let dy = 0; dy <= 1; dy++) for (let dx = 0; dx <= 1; dx++) {
    const ix = Math.min(nx - 1, x0 + dx), iy = Math.min(ny - 1, y0 + dy), iz = Math.min(nz - 1, z0 + dz);
    const weight = (dx ? tx : 1 - tx) * (dy ? ty : 1 - ty) * (dz ? tz : 1 - tz);
    if (weight <= 0) continue;
    const index = indexOf(ix, iy, iz, nx, ny);
    values[index] += value * weight;
    weights[index] += weight;
  }
}

export function createFlipParticleState(
  grid: PyroVolumeGrid,
  capacity = 2048,
  flipRatio = 0.92
): FlipParticleState {
  const [nx, ny, nz] = grid.dimensions;
  const safeCapacity = Math.round(clamp(capacity, 128, 65536));
  const voxelCount = nx * ny * nz;
  const positions = new Float32Array(safeCapacity * 3);
  const velocities = new Float32Array(safeCapacity * 3);
  const density = new Float32Array(safeCapacity);
  const temperature = new Float32Array(safeCapacity);
  const fuel = new Float32Array(safeCapacity);
  const flame = new Float32Array(safeCapacity);
  const activeVoxels: number[] = [];
  for (let index = 0; index < voxelCount; index++) {
    if (grid.mask[index] < 0.98 &&
        (grid.density[index] > 0.002 || grid.temperature[index] > 0.005 ||
         grid.fuel[index] > 0.005 || grid.flame[index] > 0.002)) {
      activeVoxels.push(index);
    }
  }
  const count = safeCapacity;
  const sourceX = (nx - 1) * 0.5;
  const sourceZ = (nz - 1) * 0.5;
  const sourceRadius = Math.max(1.2, Math.min(nx, nz) * 0.09);
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let particle = 0; particle < count; particle++) {
    const offset = particle * 3;
    if (activeVoxels.length) {
      // Seed from the actual cached/imported volume so switching to FLIP keeps
      // its smoke, fire, temperature and velocity instead of replacing it.
      const index = activeVoxels[particle % activeVoxels.length];
      const x = index % nx;
      const y = Math.floor(index / nx) % ny;
      const z = Math.floor(index / (nx * ny));
      const jitter = 0.22;
      const angle = particle * goldenAngle;
      positions[offset] = clamp(x + Math.cos(angle) * jitter, 1, nx - 2);
      positions[offset + 1] = clamp(y + Math.sin(angle * 0.73) * jitter, 1, ny - 2);
      positions[offset + 2] = clamp(z + Math.cos(angle * 0.51) * jitter, 1, nz - 2);
      density[particle] = clamp01(grid.density[index]);
      temperature[particle] = clamp01(grid.temperature[index]);
      fuel[particle] = clamp01(grid.fuel[index]);
      flame[particle] = clamp01(grid.flame[index]);
      velocities[offset] = grid.velocityX[index];
      velocities[offset + 1] = grid.velocityY[index];
      velocities[offset + 2] = grid.velocityZ[index];
    } else {
      const radius = sourceRadius * Math.sqrt((particle + 0.5) / count);
      const angle = particle * goldenAngle;
      positions[offset] = sourceX + Math.cos(angle) * radius;
      positions[offset + 1] = 1.2 + ((particle % 11) / 11) * Math.min(1.4, ny * 0.04);
      positions[offset + 2] = sourceZ + Math.sin(angle) * radius;
      density[particle] = 0.02;
      temperature[particle] = 0.9;
      fuel[particle] = 0.92;
      flame[particle] = 0.04;
    }
  }
  const macVelocityX = new Float32Array((nx + 1) * ny * nz);
  const macVelocityY = new Float32Array(nx * (ny + 1) * nz);
  const macVelocityZ = new Float32Array(nx * ny * (nz + 1));
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x <= nx; x++) {
    const left = indexOf(Math.max(0, x - 1), y, z, nx, ny);
    const right = indexOf(Math.min(nx - 1, x), y, z, nx, ny);
    macVelocityX[(z * ny + y) * (nx + 1) + x] = x === 0 || x === nx ? 0 : (grid.velocityX[left] + grid.velocityX[right]) * 0.5;
  }
  for (let z = 0; z < nz; z++) for (let y = 0; y <= ny; y++) for (let x = 0; x < nx; x++) {
    const bottom = indexOf(x, Math.max(0, y - 1), z, nx, ny);
    const top = indexOf(x, Math.min(ny - 1, y), z, nx, ny);
    macVelocityY[(z * (ny + 1) + y) * nx + x] = y === 0 || y === ny ? 0 : (grid.velocityY[bottom] + grid.velocityY[top]) * 0.5;
  }
  for (let z = 0; z <= nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const back = indexOf(x, y, Math.max(0, z - 1), nx, ny);
    const front = indexOf(x, y, Math.min(nz - 1, z), nx, ny);
    macVelocityZ[(z * ny + y) * nx + x] = z === 0 || z === nz ? 0 : (grid.velocityZ[back] + grid.velocityZ[front]) * 0.5;
  }
  return {
    capacity: safeCapacity,
    count,
    positions,
    velocities,
    density,
    temperature,
    fuel,
    flame,
    gridVelocityX: grid.velocityX.slice(),
    gridVelocityY: grid.velocityY.slice(),
    gridVelocityZ: grid.velocityZ.slice(),
    affine: new Float32Array(safeCapacity * 9),
    macVelocityX,
    macVelocityY,
    macVelocityZ,
    flipRatio: clamp(flipRatio, 0, 1),
    elapsed: grid.elapsed,
  };
}

/**
 * CPU particle-grid FLIP/PIC hybrid. Particle velocity is updated from a
 * PIC/FLIP blend; a cell-centred pressure projection controls grid divergence.
 * This is a bounded reference workflow, not a production staggered-MAC solver.
 */
export function stepFlipParticleSimulation(
  state: FlipParticleState,
  grid: PyroVolumeGrid,
  deltaSeconds: number,
  options: PyroSimulationOptions = {}
): void {
  const [nx, ny, nz] = grid.dimensions;
  const voxelCount = nx * ny * nz;
  if (state.count < 1 || state.count > state.capacity ||
      state.positions.length !== state.capacity * 3 ||
      state.velocities.length !== state.capacity * 3 ||
      state.density.length !== state.capacity ||
      state.gridVelocityX.length !== voxelCount ||
      grid.mask.length !== voxelCount) {
    throw new Error('FLIP particle or volume buffers do not match their declared dimensions.');
  }
  const dt = clamp(deltaSeconds, 0, 0.04);
  if (dt <= 0) return;
  const buoyancy = Math.max(0, options.buoyancy ?? 2.2);
  const weight = Math.max(0, options.weight ?? 0.35);
  const cooling = Math.max(0, options.cooling ?? 0.42);
  const dissipation = Math.max(0, options.dissipation ?? 0.12);
  const burnRate = Math.max(0, options.burnRate ?? 2.8);
  const ignition = clamp01(options.ignitionTemperature ?? 0.28);
  const heatYield = Math.max(0, options.heatYield ?? 1.6);
  const sootYield = Math.max(0, options.sootYield ?? 0.32);
  const damping = clamp(options.velocityDamping ?? 0.992, 0, 1);
  const turbulence = Math.max(0, options.vorticity ?? 0.32);
  const maskInfluence = clamp01(options.maskInfluence ?? 0.82);
  const flipRatio = clamp(state.flipRatio, 0, 1);
  const pressureIterations = Math.round(clamp(options.pressureIterations ?? 8, 2, 24));
  const sourceRate = Math.max(0, options.sourceRate ?? 0.45);
  const dx = Math.max(1e-5, grid.voxelSize[0]);
  const dy = Math.max(1e-5, grid.voxelSize[1]);
  const dz = Math.max(1e-5, grid.voxelSize[2]);

  const accumX = new Float32Array(voxelCount);
  const accumY = new Float32Array(voxelCount);
  const accumZ = new Float32Array(voxelCount);
  const weights = new Float32Array(voxelCount);
  const scalarDensity = new Float32Array(voxelCount);
  const scalarHeat = new Float32Array(voxelCount);
  const scalarFuel = new Float32Array(voxelCount);
  const scalarFlame = new Float32Array(voxelCount);
  const scalarHeatWeights = new Float32Array(voxelCount);
  const scalarFuelWeights = new Float32Array(voxelCount);
  const scalarFlameWeights = new Float32Array(voxelCount);
  const previousX = state.gridVelocityX.slice();
  const previousY = state.gridVelocityY.slice();
  const previousZ = state.gridVelocityZ.slice();

  // Particle -> grid transfer (P2G), with trilinear weights.
  for (let particle = 0; particle < state.count; particle++) {
    const offset = particle * 3;
    const x = state.positions[offset], y = state.positions[offset + 1], z = state.positions[offset + 2];
    const nearest = indexOf(
      Math.round(clamp(x, 0, nx - 1)), Math.round(clamp(y, 0, ny - 1)),
      Math.round(clamp(z, 0, nz - 1)), nx, ny
    );
    const maskActivity = 1 - clamp01(grid.mask[nearest]) * maskInfluence;
    const temp = clamp01(state.temperature[particle] * Math.exp(-cooling * dt * maskActivity));
    const fuel = clamp01(state.fuel[particle]);
    const burn = fuel > 0 && temp > ignition ? Math.min(fuel, (temp - ignition) * burnRate * dt) : 0;
    state.fuel[particle] = clamp01(fuel - burn + (y < Math.max(2, ny * 0.08) ? sourceRate * dt * maskActivity : 0));
    state.temperature[particle] = clamp01(temp + burn * heatYield);
    state.flame[particle] = clamp01(Math.max(state.flame[particle] * Math.exp(-2.2 * dt), burn * 5.5));
    state.density[particle] = clamp01(state.density[particle] * Math.exp(-dissipation * dt) + burn * sootYield);
    const localX = Math.sin(y * 0.19 + state.elapsed * 1.3) - Math.cos(z * 0.17 - state.elapsed);
    const localZ = Math.sin(x * 0.17 - state.elapsed) - Math.cos(y * 0.13 + state.elapsed * 0.7);
    state.velocities[offset] = (state.velocities[offset] + localX * turbulence * dt) * damping;
    state.velocities[offset + 1] = (state.velocities[offset + 1] +
      (state.temperature[particle] * buoyancy - state.density[particle] * weight) * dt) * damping;
    state.velocities[offset + 2] = (state.velocities[offset + 2] + localZ * turbulence * dt) * damping;
    deposit(accumX, weights, x, y, z, state.velocities[offset], nx, ny, nz);
    deposit(accumY, weights, x, y, z, state.velocities[offset + 1], nx, ny, nz);
    deposit(accumZ, weights, x, y, z, state.velocities[offset + 2], nx, ny, nz);
  }
  for (let index = 0; index < voxelCount; index++) {
    if (weights[index] > 1e-6) {
      accumX[index] /= weights[index];
      accumY[index] /= weights[index];
      accumZ[index] /= weights[index];
    }
    const maskActivity = Math.max(0.04, 1 - clamp01(grid.mask[index]) * maskInfluence);
    accumX[index] *= maskActivity;
    accumY[index] *= maskActivity;
    accumZ[index] *= maskActivity;
  }

  // Closed boundaries and a bounded Jacobi pressure projection.
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) {
    accumX[indexOf(0, y, z, nx, ny)] = 0;
    accumX[indexOf(nx - 1, y, z, nx, ny)] = 0;
  }
  for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
    accumY[indexOf(x, 0, z, nx, ny)] = 0;
    accumY[indexOf(x, ny - 1, z, nx, ny)] = 0;
  }
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    accumZ[indexOf(x, y, 0, nx, ny)] = 0;
    accumZ[indexOf(x, y, nz - 1, nx, ny)] = 0;
  }
  const divergence = grid.divergence;
  const pressure = grid.pressure;
  const nextPressure = new Float32Array(voxelCount);
  const invDx2 = 1 / (dx * dx), invDy2 = 1 / (dy * dy), invDz2 = 1 / (dz * dz);
  const denominator = 2 * (invDx2 + invDy2 + invDz2);
  pressure.fill(0);
  divergence.fill(0);
  for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
    const index = indexOf(x, y, z, nx, ny);
    divergence[index] =
      (accumX[indexOf(x + 1, y, z, nx, ny)] - accumX[indexOf(x - 1, y, z, nx, ny)]) / (2 * dx) +
      (accumY[indexOf(x, y + 1, z, nx, ny)] - accumY[indexOf(x, y - 1, z, nx, ny)]) / (2 * dy) +
      (accumZ[indexOf(x, y, z + 1, nx, ny)] - accumZ[indexOf(x, y, z - 1, nx, ny)]) / (2 * dz);
  }
  for (let iteration = 0; iteration < pressureIterations; iteration++) {
    for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
      const index = indexOf(x, y, z, nx, ny);
      const neighbours =
        (pressure[indexOf(x - 1, y, z, nx, ny)] + pressure[indexOf(x + 1, y, z, nx, ny)]) * invDx2 +
        (pressure[indexOf(x, y - 1, z, nx, ny)] + pressure[indexOf(x, y + 1, z, nx, ny)]) * invDy2 +
        (pressure[indexOf(x, y, z - 1, nx, ny)] + pressure[indexOf(x, y, z + 1, nx, ny)]) * invDz2;
      nextPressure[index] = (neighbours - divergence[index]) / denominator;
    }
    pressure.set(nextPressure);
  }
  for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
    const index = indexOf(x, y, z, nx, ny);
    accumX[index] -= (pressure[indexOf(x + 1, y, z, nx, ny)] - pressure[indexOf(x - 1, y, z, nx, ny)]) / (2 * dx) * dt;
    accumY[index] -= (pressure[indexOf(x, y + 1, z, nx, ny)] - pressure[indexOf(x, y - 1, z, nx, ny)]) / (2 * dy) * dt;
    accumZ[index] -= (pressure[indexOf(x, y, z + 1, nx, ny)] - pressure[indexOf(x, y, z - 1, nx, ny)]) / (2 * dz) * dt;
  }

  // Cache FLIP velocity deltas once per voxel; avoid allocating a grid per particle.
  const deltaGridX = new Float32Array(voxelCount);
  const deltaGridY = new Float32Array(voxelCount);
  const deltaGridZ = new Float32Array(voxelCount);
  for (let index = 0; index < voxelCount; index++) {
    deltaGridX[index] = accumX[index] - previousX[index];
    deltaGridY[index] = accumY[index] - previousY[index];
    deltaGridZ[index] = accumZ[index] - previousZ[index];
  }

  // Grid -> particle transfer (G2P): PIC velocity plus accumulated FLIP delta.
  for (let particle = 0; particle < state.count; particle++) {
    const offset = particle * 3;
    const x = state.positions[offset], y = state.positions[offset + 1], z = state.positions[offset + 2];
    const picX = sample(accumX, x, y, z, nx, ny, nz);
    const picY = sample(accumY, x, y, z, nx, ny, nz);
    const picZ = sample(accumZ, x, y, z, nx, ny, nz);
    const deltaX = sample(deltaGridX, x, y, z, nx, ny, nz);
    const deltaY = sample(deltaGridY, x, y, z, nx, ny, nz);
    const deltaZ = sample(deltaGridZ, x, y, z, nx, ny, nz);
    const oldX = state.velocities[offset], oldY = state.velocities[offset + 1], oldZ = state.velocities[offset + 2];
    state.velocities[offset] = picX * (1 - flipRatio) + (oldX + deltaX) * flipRatio;
    state.velocities[offset + 1] = picY * (1 - flipRatio) + (oldY + deltaY) * flipRatio;
    state.velocities[offset + 2] = picZ * (1 - flipRatio) + (oldZ + deltaZ) * flipRatio;
    state.positions[offset] = clamp(x + state.velocities[offset] * dt / dx, 1, nx - 2);
    state.positions[offset + 1] = clamp(y + state.velocities[offset + 1] * dt / dy, 1, ny - 2);
    state.positions[offset + 2] = clamp(z + state.velocities[offset + 2] * dt / dz, 1, nz - 2);
  }

  state.gridVelocityX.set(accumX);
  state.gridVelocityY.set(accumY);
  state.gridVelocityZ.set(accumZ);
  for (let index = 0; index < voxelCount; index++) {
    grid.velocityX[index] = accumX[index];
    grid.velocityY[index] = accumY[index];
    grid.velocityZ[index] = accumZ[index];
  }

  // Re-deposit particle thermodynamic channels for the volume renderer and cache writer.
  const scalarWeights = new Float32Array(voxelCount);
  for (let particle = 0; particle < state.count; particle++) {
    const offset = particle * 3;
    const x = state.positions[offset], y = state.positions[offset + 1], z = state.positions[offset + 2];
    deposit(scalarDensity, scalarWeights, x, y, z, state.density[particle], nx, ny, nz);
    deposit(scalarHeat, scalarHeatWeights, x, y, z, state.temperature[particle], nx, ny, nz);
    deposit(scalarFuel, scalarFuelWeights, x, y, z, state.fuel[particle], nx, ny, nz);
    deposit(scalarFlame, scalarFlameWeights, x, y, z, state.flame[particle], nx, ny, nz);
  }
  grid.density.fill(0);
  grid.temperature.fill(0);
  grid.fuel.fill(0);
  grid.flame.fill(0);
  for (let index = 0; index < voxelCount; index++) {
    const weightSum = scalarWeights[index];
    if (weightSum > 1e-6) {
      grid.density[index] = clamp01(scalarDensity[index] / weightSum);
      grid.temperature[index] = clamp01(scalarHeat[index] / Math.max(1e-6, scalarHeatWeights[index]));
      grid.fuel[index] = clamp01(scalarFuel[index] / Math.max(1e-6, scalarFuelWeights[index]));
      grid.flame[index] = clamp01(scalarFlame[index] / Math.max(1e-6, scalarFlameWeights[index]));
    }
    grid.active[index] = (grid.density[index] > 0.003 || grid.temperature[index] > 0.006 ||
      grid.fuel[index] > 0.006 || grid.flame[index] > 0.003) ? 1 : 0;
  }
  state.elapsed += dt;
  grid.elapsed = state.elapsed;
}

export function setFlipRatio(state: FlipParticleState, value: number): void {
  state.flipRatio = clamp(value, 0, 1);
}


function depositApicFace(
  values: Float32Array,
  weights: Float32Array,
  particlePosition: [number, number, number],
  interpolationPosition: [number, number, number],
  faceOffset: [number, number, number],
  dimensions: [number, number, number],
  baseVelocity: number,
  affine: Float32Array,
  affineOffset: number
): void {
  const [nx, ny, nz] = dimensions;
  const px = clamp(interpolationPosition[0], 0, nx - 1.001);
  const py = clamp(interpolationPosition[1], 0, ny - 1.001);
  const pz = clamp(interpolationPosition[2], 0, nz - 1.001);
  const x0 = Math.floor(px), y0 = Math.floor(py), z0 = Math.floor(pz);
  const tx = px - x0, ty = py - y0, tz = pz - z0;
  for (let dz = 0; dz <= 1; dz++) for (let dy = 0; dy <= 1; dy++) for (let dx = 0; dx <= 1; dx++) {
    const ix = Math.min(nx - 1, x0 + dx);
    const iy = Math.min(ny - 1, y0 + dy);
    const iz = Math.min(nz - 1, z0 + dz);
    const weight = (dx ? tx : 1 - tx) * (dy ? ty : 1 - ty) * (dz ? tz : 1 - tz);
    if (weight <= 0) continue;
    const deltaX = ix - faceOffset[0] - particlePosition[0];
    const deltaY = iy - faceOffset[1] - particlePosition[1];
    const deltaZ = iz - faceOffset[2] - particlePosition[2];
    const affineVelocity = baseVelocity +
      affine[affineOffset] * deltaX +
      affine[affineOffset + 1] * deltaY +
      affine[affineOffset + 2] * deltaZ;
    const index = (iz * ny + iy) * nx + ix;
    values[index] += affineVelocity * weight;
    weights[index] += weight;
  }
}

/**
 * CPU staggered-MAC FLIP/APIC path. U/V/W live on their respective face grids;
 * particle-to-grid transfer carries a per-particle affine velocity matrix.
 * It remains a bounded CPU implementation, not a validated production solver.
 */
export function stepMacApicParticleSimulation(
  state: FlipParticleState,
  grid: PyroVolumeGrid,
  deltaSeconds: number,
  options: PyroSimulationOptions = {}
): void {
  const [nx, ny, nz] = grid.dimensions;
  const cellCount = nx * ny * nz;
  const uCount = (nx + 1) * ny * nz;
  const vCount = nx * (ny + 1) * nz;
  const wCount = nx * ny * (nz + 1);
  if (state.count < 1 || state.count > state.capacity ||
      state.positions.length !== state.capacity * 3 ||
      state.velocities.length !== state.capacity * 3 ||
      grid.mask.length !== cellCount || grid.density.length !== cellCount) {
    throw new Error('MAC/APIC particle or volume buffers do not match their declared dimensions.');
  }
  const dt = clamp(deltaSeconds, 0, 0.04);
  if (dt <= 0) return;
  const affine = state.affine && state.affine.length === state.capacity * 9
    ? state.affine
    : (state.affine = new Float32Array(state.capacity * 9));
  const oldMacX = state.macVelocityX && state.macVelocityX.length === uCount ? state.macVelocityX.slice() : new Float32Array(uCount);
  const oldMacY = state.macVelocityY && state.macVelocityY.length === vCount ? state.macVelocityY.slice() : new Float32Array(vCount);
  const oldMacZ = state.macVelocityZ && state.macVelocityZ.length === wCount ? state.macVelocityZ.slice() : new Float32Array(wCount);

  const buoyancy = Math.max(0, options.buoyancy ?? 2.2);
  const weight = Math.max(0, options.weight ?? 0.35);
  const cooling = Math.max(0, options.cooling ?? 0.42);
  const dissipation = Math.max(0, options.dissipation ?? 0.12);
  const burnRate = Math.max(0, options.burnRate ?? 2.8);
  const ignition = clamp01(options.ignitionTemperature ?? 0.28);
  const heatYield = Math.max(0, options.heatYield ?? 1.6);
  const sootYield = Math.max(0, options.sootYield ?? 0.32);
  const damping = clamp(options.velocityDamping ?? 0.992, 0, 1);
  const turbulence = Math.max(0, options.vorticity ?? 0.32);
  const maskInfluence = clamp01(options.maskInfluence ?? 0.82);
  const flipRatio = clamp(state.flipRatio, 0, 1);
  const pressureIterations = Math.round(clamp(options.pressureIterations ?? 12, 2, 40));
  const sourceRate = Math.max(0, options.sourceRate ?? 0.45);
  const dx = Math.max(1e-5, grid.voxelSize[0]);
  const dy = Math.max(1e-5, grid.voxelSize[1]);
  const dz = Math.max(1e-5, grid.voxelSize[2]);

  const accumU = new Float32Array(uCount), weightU = new Float32Array(uCount);
  const accumV = new Float32Array(vCount), weightV = new Float32Array(vCount);
  const accumW = new Float32Array(wCount), weightW = new Float32Array(wCount);
  const scalarDensity = new Float32Array(cellCount), scalarHeat = new Float32Array(cellCount);
  const scalarFuel = new Float32Array(cellCount), scalarFlame = new Float32Array(cellCount);
  const scalarWeights = new Float32Array(cellCount);
  const heatWeights = new Float32Array(cellCount), fuelWeights = new Float32Array(cellCount), flameWeights = new Float32Array(cellCount);

  // Particle thermodynamics and affine P2G transfer onto staggered U/V/W faces.
  for (let particle = 0; particle < state.count; particle++) {
    const offset = particle * 3;
    const x = state.positions[offset], y = state.positions[offset + 1], z = state.positions[offset + 2];
    const nearest = indexOf(Math.round(clamp(x, 0, nx - 1)), Math.round(clamp(y, 0, ny - 1)), Math.round(clamp(z, 0, nz - 1)), nx, ny);
    const maskActivity = 1 - clamp01(grid.mask[nearest]) * maskInfluence;
    const temp = clamp01(state.temperature[particle] * Math.exp(-cooling * dt * maskActivity));
    const fuel = clamp01(state.fuel[particle]);
    const burn = fuel > 0 && temp > ignition ? Math.min(fuel, (temp - ignition) * burnRate * dt) : 0;
    state.fuel[particle] = clamp01(fuel - burn + (y < Math.max(2, ny * 0.08) ? sourceRate * dt * maskActivity : 0));
    state.temperature[particle] = clamp01(temp + burn * heatYield);
    state.flame[particle] = clamp01(Math.max(state.flame[particle] * Math.exp(-2.2 * dt), burn * 5.5));
    state.density[particle] = clamp01(state.density[particle] * Math.exp(-dissipation * dt) + burn * sootYield);
    const localX = Math.sin(y * 0.19 + state.elapsed * 1.3) - Math.cos(z * 0.17 - state.elapsed);
    const localZ = Math.sin(x * 0.17 - state.elapsed) - Math.cos(y * 0.13 + state.elapsed * 0.7);
    state.velocities[offset] = (state.velocities[offset] + localX * turbulence * dt) * damping * maskActivity;
    state.velocities[offset + 1] = (state.velocities[offset + 1] +
      (state.temperature[particle] * buoyancy - state.density[particle] * weight) * dt) * damping * maskActivity;
    state.velocities[offset + 2] = (state.velocities[offset + 2] + localZ * turbulence * dt) * damping * maskActivity;
    const particlePosition: [number, number, number] = [x, y, z];
    const affineOffset = particle * 9;
    depositApicFace(accumU, weightU, particlePosition, [x + 0.5, y, z], [0.5, 0, 0], [nx + 1, ny, nz], state.velocities[offset], affine, affineOffset);
    depositApicFace(accumV, weightV, particlePosition, [x, y + 0.5, z], [0, 0.5, 0], [nx, ny + 1, nz], state.velocities[offset + 1], affine, affineOffset + 3);
    depositApicFace(accumW, weightW, particlePosition, [x, y, z + 0.5], [0, 0, 0.5], [nx, ny, nz + 1], state.velocities[offset + 2], affine, affineOffset + 6);
  }

  for (let i = 0; i < uCount; i++) if (weightU[i] > 1e-7) accumU[i] /= weightU[i];
  for (let i = 0; i < vCount; i++) if (weightV[i] > 1e-7) accumV[i] /= weightV[i];
  for (let i = 0; i < wCount; i++) if (weightW[i] > 1e-7) accumW[i] /= weightW[i];
  // No-through-flow boundary conditions on the domain faces.
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) {
    accumU[(z * ny + y) * (nx + 1)] = 0;
    accumU[(z * ny + y) * (nx + 1) + nx] = 0;
  }
  for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
    accumV[(z * (ny + 1)) * nx + x] = 0;
    accumV[(z * (ny + 1) + ny) * nx + x] = 0;
  }
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    accumW[y * nx + x] = 0;
    accumW[(nz * ny + y) * nx + x] = 0;
  }

  // Cell divergence from face fluxes and a Jacobi solution of the Poisson equation.
  const divergence = new Float32Array(cellCount);
  const pressure = new Float32Array(cellCount);
  let nextPressure = new Float32Array(cellCount);
  const invDx2 = 1 / (dx * dx), invDy2 = 1 / (dy * dy), invDz2 = 1 / (dz * dz);
  const denominator = 2 * (invDx2 + invDy2 + invDz2);
  for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
    const cell = indexOf(x, y, z, nx, ny);
    const uLeft = (z * ny + y) * (nx + 1) + x;
    const uRight = uLeft + 1;
    const vBottom = (z * (ny + 1) + y) * nx + x;
    const vTop = vBottom + nx;
    const wBack = (z * ny + y) * nx + x;
    const wFront = wBack + nx * ny;
    divergence[cell] =
      (accumU[uRight] - accumU[uLeft]) / dx +
      (accumV[vTop] - accumV[vBottom]) / dy +
      (accumW[wFront] - accumW[wBack]) / dz;
  }
  for (let iteration = 0; iteration < pressureIterations; iteration++) {
    for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
      const cell = indexOf(x, y, z, nx, ny);
      const neighbours =
        (pressure[indexOf(x - 1, y, z, nx, ny)] + pressure[indexOf(x + 1, y, z, nx, ny)]) * invDx2 +
        (pressure[indexOf(x, y - 1, z, nx, ny)] + pressure[indexOf(x, y + 1, z, nx, ny)]) * invDy2 +
        (pressure[indexOf(x, y, z - 1, nx, ny)] + pressure[indexOf(x, y, z + 1, nx, ny)]) * invDz2;
      nextPressure[cell] = (neighbours - divergence[cell] / dt) / denominator;
    }
    const swap = pressure;
    pressure.set(nextPressure);
    nextPressure = swap;
    nextPressure.fill(0);
  }

  // Project face velocities with the pressure gradient.
  for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx; x++) {
    const face = (z * ny + y) * (nx + 1) + x;
    const right = pressure[indexOf(x, y, z, nx, ny)];
    const left = pressure[indexOf(x - 1, y, z, nx, ny)];
    accumU[face] -= dt * (right - left) / dx;
  }
  for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny; y++) for (let x = 1; x < nx - 1; x++) {
    const face = (z * (ny + 1) + y) * nx + x;
    const top = pressure[indexOf(x, y, z, nx, ny)];
    const bottom = pressure[indexOf(x, y - 1, z, nx, ny)];
    accumV[face] -= dt * (top - bottom) / dy;
  }
  for (let z = 1; z < nz; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
    const face = (z * ny + y) * nx + x;
    const front = pressure[indexOf(x, y, z, nx, ny)];
    const back = pressure[indexOf(x, y, z - 1, nx, ny)];
    accumW[face] -= dt * (front - back) / dz;
  }

  // FLIP deltas and APIC affine gradients from the staggered face fields.
  const deltaU = new Float32Array(uCount), deltaV = new Float32Array(vCount), deltaW = new Float32Array(wCount);
  for (let i = 0; i < uCount; i++) deltaU[i] = accumU[i] - oldMacX[i];
  for (let i = 0; i < vCount; i++) deltaV[i] = accumV[i] - oldMacY[i];
  for (let i = 0; i < wCount; i++) deltaW[i] = accumW[i] - oldMacZ[i];
  for (let particle = 0; particle < state.count; particle++) {
    const offset = particle * 3;
    const x = state.positions[offset], y = state.positions[offset + 1], z = state.positions[offset + 2];
    const picX = sample(accumU, x + 0.5, y, z, nx + 1, ny, nz);
    const picY = sample(accumV, x, y + 0.5, z, nx, ny + 1, nz);
    const picZ = sample(accumW, x, y, z + 0.5, nx, ny, nz + 1);
    const deltaX = sample(deltaU, x + 0.5, y, z, nx + 1, ny, nz);
    const deltaY = sample(deltaV, x, y + 0.5, z, nx, ny + 1, nz);
    const deltaZ = sample(deltaW, x, y, z + 0.5, nx, ny, nz + 1);
    const oldX = state.velocities[offset], oldY = state.velocities[offset + 1], oldZ = state.velocities[offset + 2];
    state.velocities[offset] = picX * (1 - flipRatio) + (oldX + deltaX) * flipRatio;
    state.velocities[offset + 1] = picY * (1 - flipRatio) + (oldY + deltaY) * flipRatio;
    state.velocities[offset + 2] = picZ * (1 - flipRatio) + (oldZ + deltaZ) * flipRatio;

    const sampleU = (px: number, py: number, pz: number) => sample(accumU, px + 0.5, py, pz, nx + 1, ny, nz);
    const sampleV = (px: number, py: number, pz: number) => sample(accumV, px, py + 0.5, pz, nx, ny + 1, nz);
    const sampleW = (px: number, py: number, pz: number) => sample(accumW, px, py, pz + 0.5, nx, ny, nz + 1);
    const a = particle * 9;
    affine[a] = (sampleU(x + 1, y, z) - sampleU(x - 1, y, z)) * 0.5;
    affine[a + 1] = (sampleU(x, y + 1, z) - sampleU(x, y - 1, z)) * 0.5;
    affine[a + 2] = (sampleU(x, y, z + 1) - sampleU(x, y, z - 1)) * 0.5;
    affine[a + 3] = (sampleV(x + 1, y, z) - sampleV(x - 1, y, z)) * 0.5;
    affine[a + 4] = (sampleV(x, y + 1, z) - sampleV(x, y - 1, z)) * 0.5;
    affine[a + 5] = (sampleV(x, y, z + 1) - sampleV(x, y, z - 1)) * 0.5;
    affine[a + 6] = (sampleW(x + 1, y, z) - sampleW(x - 1, y, z)) * 0.5;
    affine[a + 7] = (sampleW(x, y + 1, z) - sampleW(x, y - 1, z)) * 0.5;
    affine[a + 8] = (sampleW(x, y, z + 1) - sampleW(x, y, z - 1)) * 0.5;
    state.positions[offset] = clamp(x + state.velocities[offset] * dt / dx, 1, nx - 2);
    state.positions[offset + 1] = clamp(y + state.velocities[offset + 1] * dt / dy, 1, ny - 2);
    state.positions[offset + 2] = clamp(z + state.velocities[offset + 2] * dt / dz, 1, nz - 2);
  }

  state.macVelocityX = accumU;
  state.macVelocityY = accumV;
  state.macVelocityZ = accumW;
  // Cell-centred velocity fields are retained as the renderer/cache bridge.
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const cell = indexOf(x, y, z, nx, ny);
    const u = (z * ny + y) * (nx + 1) + x;
    const v = (z * (ny + 1) + y) * nx + x;
    const w = (z * ny + y) * nx + x;
    grid.velocityX[cell] = (accumU[u] + accumU[u + 1]) * 0.5;
    grid.velocityY[cell] = (accumV[v] + accumV[v + nx]) * 0.5;
    grid.velocityZ[cell] = (accumW[w] + accumW[w + nx * ny]) * 0.5;
    grid.pressure[cell] = pressure[cell];
    const uLeft = (z * ny + y) * (nx + 1) + x;
    const vBottom = (z * (ny + 1) + y) * nx + x;
    const wBack = (z * ny + y) * nx + x;
    grid.divergence[cell] =
      (accumU[uLeft + 1] - accumU[uLeft]) / dx +
      (accumV[vBottom + nx] - accumV[vBottom]) / dy +
      (accumW[wBack + nx * ny] - accumW[wBack]) / dz;
  }
  state.gridVelocityX.set(grid.velocityX);
  state.gridVelocityY.set(grid.velocityY);
  state.gridVelocityZ.set(grid.velocityZ);

  // Re-deposit particle scalar channels for the volume renderer and cache writer.
  for (let particle = 0; particle < state.count; particle++) {
    const offset = particle * 3;
    const x = state.positions[offset], y = state.positions[offset + 1], z = state.positions[offset + 2];
    deposit(scalarDensity, scalarWeights, x, y, z, state.density[particle], nx, ny, nz);
    deposit(scalarHeat, heatWeights, x, y, z, state.temperature[particle], nx, ny, nz);
    deposit(scalarFuel, fuelWeights, x, y, z, state.fuel[particle], nx, ny, nz);
    deposit(scalarFlame, flameWeights, x, y, z, state.flame[particle], nx, ny, nz);
  }
  grid.density.fill(0); grid.temperature.fill(0); grid.fuel.fill(0); grid.flame.fill(0);
  for (let index = 0; index < cellCount; index++) {
    if (scalarWeights[index] > 1e-7) {
      grid.density[index] = clamp01(scalarDensity[index] / scalarWeights[index]);
      grid.temperature[index] = clamp01(scalarHeat[index] / Math.max(1e-7, heatWeights[index]));
      grid.fuel[index] = clamp01(scalarFuel[index] / Math.max(1e-7, fuelWeights[index]));
      grid.flame[index] = clamp01(scalarFlame[index] / Math.max(1e-7, flameWeights[index]));
    }
    grid.active[index] = grid.density[index] > 0.003 || grid.temperature[index] > 0.006 ||
      grid.fuel[index] > 0.006 || grid.flame[index] > 0.003 ? 1 : 0;
  }
  state.elapsed += dt;
  grid.elapsed = state.elapsed;
}
