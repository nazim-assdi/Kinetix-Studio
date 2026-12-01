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
