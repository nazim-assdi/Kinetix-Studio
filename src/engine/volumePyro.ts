export interface PyroVolumeGrid {
  dimensions: [number, number, number];
  origin: [number, number, number];
  voxelSize: [number, number, number];
  density: Float32Array;
  temperature: Float32Array;
  fuel: Float32Array;
  flame: Float32Array;
  velocityX: Float32Array;
  velocityY: Float32Array;
  velocityZ: Float32Array;
  pressure: Float32Array;
  divergence: Float32Array;
  active: Uint8Array;
  mask: Float32Array;
  elapsed: number;
}

export interface PyroSimulationOptions {
  buoyancy?: number;
  weight?: number;
  cooling?: number;
  dissipation?: number;
  burnRate?: number;
  ignitionTemperature?: number;
  heatYield?: number;
  sootYield?: number;
  velocityDamping?: number;
  vorticity?: number;
  maskInfluence?: number;
  pressureIterations?: number;
  sourceRate?: number;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));
const indexOf = (x: number, y: number, z: number, nx: number, ny: number) => (z * ny + y) * nx + x;

function sampleScalar(grid: PyroVolumeGrid, values: Float32Array, x: number, y: number, z: number): number {
  const [nx, ny, nz] = grid.dimensions;
  const px = clamp(x, 0, nx - 1), py = clamp(y, 0, ny - 1), pz = clamp(z, 0, nz - 1);
  const x0 = Math.floor(px), y0 = Math.floor(py), z0 = Math.floor(pz);
  const x1 = Math.min(nx - 1, x0 + 1), y1 = Math.min(ny - 1, y0 + 1), z1 = Math.min(nz - 1, z0 + 1);
  const tx = px - x0, ty = py - y0, tz = pz - z0;
  const c000 = values[indexOf(x0, y0, z0, nx, ny)];
  const c100 = values[indexOf(x1, y0, z0, nx, ny)];
  const c010 = values[indexOf(x0, y1, z0, nx, ny)];
  const c110 = values[indexOf(x1, y1, z0, nx, ny)];
  const c001 = values[indexOf(x0, y0, z1, nx, ny)];
  const c101 = values[indexOf(x1, y0, z1, nx, ny)];
  const c011 = values[indexOf(x0, y1, z1, nx, ny)];
  const c111 = values[indexOf(x1, y1, z1, nx, ny)];
  const x00 = c000 + (c100 - c000) * tx;
  const x10 = c010 + (c110 - c010) * tx;
  const x01 = c001 + (c101 - c001) * tx;
  const x11 = c011 + (c111 - c011) * tx;
  const y0v = x00 + (x10 - x00) * ty;
  const y1v = x01 + (x11 - x01) * ty;
  return y0v + (y1v - y0v) * tz;
}

function curlNoise(x: number, y: number, z: number, time: number): [number, number, number] {
  return [
    Math.sin(y * 3.1 + time * 1.7) - Math.cos(z * 2.7 - time),
    Math.sin(z * 3.4 + time * 1.3) - Math.cos(x * 2.9 + time * 0.8),
    Math.sin(x * 3.3 - time * 1.1) - Math.cos(y * 2.5 + time * 1.5),
  ];
}

export function createPyroVolumeGrid(
  dimensions: [number, number, number] = [24, 32, 24],
  extent = 1.8
): PyroVolumeGrid {
  const dims = dimensions.map((value) => Math.round(clamp(value, 4, 64))) as [number, number, number];
  const [nx, ny, nz] = dims;
  const count = nx * ny * nz;
  const voxelSize: [number, number, number] = [extent / (nx - 1), extent / (ny - 1), extent / (nz - 1)];
  const origin: [number, number, number] = [-extent / 2, -extent / 2, -extent / 2];
  const density = new Float32Array(count);
  const temperature = new Float32Array(count);
  const fuel = new Float32Array(count);
  const flame = new Float32Array(count);
  const velocityX = new Float32Array(count);
  const velocityY = new Float32Array(count);
  const velocityZ = new Float32Array(count);
  const pressure = new Float32Array(count);
  const divergence = new Float32Array(count);
  const active = new Uint8Array(count);
  const mask = new Float32Array(count);
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const i = indexOf(x, y, z, nx, ny);
    const px = x / (nx - 1) - 0.5;
    const py = y / (ny - 1);
    const pz = z / (nz - 1) - 0.5;
    const sourceRadius = Math.hypot(px, pz);
    const source = py < 0.12 && sourceRadius < 0.105;
    if (source) {
      fuel[i] = 0.9;
      temperature[i] = 0.95;
      active[i] = 1;
    }
  }
  return { dimensions: dims, origin, voxelSize, density, temperature, fuel, flame, velocityX, velocityY, velocityZ, pressure, divergence, active, mask, elapsed: 0 };
}

/** CPU Eulerian smoke/fire step with semi-Lagrangian advection and a pressure projection. */
export function stepPyroVolumeSimulation(
  grid: PyroVolumeGrid,
  deltaSeconds: number,
  options: PyroSimulationOptions = {}
): void {
  const [nx, ny, nz] = grid.dimensions;
  const count = nx * ny * nz;
  if (grid.density.length !== count || grid.temperature.length !== count ||
      grid.fuel.length !== count || grid.flame.length !== count ||
      grid.velocityX.length !== count || grid.velocityY.length !== count ||
      grid.velocityZ.length !== count || grid.pressure.length !== count ||
      grid.divergence.length !== count || grid.mask.length !== count) {
    throw new Error('Pyro volume dimensions do not match one or more simulation buffers.');
  }
  const totalDt = clamp(deltaSeconds, 0, 0.06);
  if (totalDt <= 0) return;
  const substeps = totalDt > 0.032 ? 2 : 1;
  const dt = totalDt / substeps;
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
  const pressureIterations = Math.round(clamp(options.pressureIterations ?? 10, 2, 24));
  const sourceRate = Math.max(0, options.sourceRate ?? 0.45);
  const dx = grid.voxelSize[0], dy = grid.voxelSize[1], dz = grid.voxelSize[2];

  for (let substep = 0; substep < substeps; substep++) {
    const oldDensity = grid.density.slice();
    const oldTemperature = grid.temperature.slice();
    const oldFuel = grid.fuel.slice();
    const oldFlame = grid.flame.slice();
    const oldU = grid.velocityX.slice();
    const oldV = grid.velocityY.slice();
    const oldW = grid.velocityZ.slice();
    const oldPressure = grid.pressure.slice();

    for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      const i = indexOf(x, y, z, nx, ny);
      const u = oldU[i], v = oldV[i], w = oldW[i];
      const bx = x - u * dt / Math.max(dx, 1e-5);
      const by = y - v * dt / Math.max(dy, 1e-5);
      const bz = z - w * dt / Math.max(dz, 1e-5);
      const maskActivity = 1 - clamp01(grid.mask[i]) * maskInfluence;
      const advectedDensity = sampleScalar(grid, oldDensity, bx, by, bz);
      const advectedTemperature = sampleScalar(grid, oldTemperature, bx, by, bz);
      const advectedFuel = sampleScalar(grid, oldFuel, bx, by, bz);
      const advectedFlame = sampleScalar(grid, oldFlame, bx, by, bz);
      const temperature = clamp01(advectedTemperature * Math.exp(-cooling * dt * maskActivity));
      const fuel = clamp01(advectedFuel);
      const burn = fuel > 0 && temperature > ignition
        ? Math.min(fuel, (temperature - ignition) * burnRate * dt)
        : 0;
      const nextFuel = Math.max(0, fuel - burn);
      const nextTemperature = clamp01(temperature + burn * heatYield);
      const nextFlame = clamp01(Math.max(advectedFlame * Math.exp(-2.2 * dt), burn * 5.5));
      const nextDensity = clamp01(
        (advectedDensity * Math.exp(-dissipation * dt * maskActivity) + burn * sootYield) * (0.96 + maskActivity * 0.04)
      );
      const local = curlNoise(x * 0.11, y * 0.1, z * 0.11, grid.elapsed);
      const source = y < Math.max(2, Math.round(ny * 0.1)) && Math.hypot(x / nx - 0.5, z / nz - 0.5) < 0.11;
      const injectedFuel = source ? sourceRate * dt : 0;
      const injectedHeat = source ? sourceRate * dt * 0.75 : 0;
      // A fully masked voxel keeps all scalar channels and cannot be ignited or replenished.
      grid.fuel[i] = clamp01(oldFuel[i] + (nextFuel - oldFuel[i]) * maskActivity + injectedFuel * maskActivity);
      grid.temperature[i] = clamp01(oldTemperature[i] + (nextTemperature - oldTemperature[i]) * maskActivity + injectedHeat * maskActivity);
      grid.flame[i] = oldFlame[i] + (nextFlame - oldFlame[i]) * maskActivity;
      grid.density[i] = oldDensity[i] + (nextDensity - oldDensity[i]) * maskActivity;

      const velocityActivity = Math.max(0.04, 1 - clamp01(grid.mask[i]) * maskInfluence);
      grid.velocityX[i] = (sampleScalar(grid, oldU, bx, by, bz) + local[0] * turbulence * dt) * damping;
      grid.velocityY[i] = (sampleScalar(grid, oldV, bx, by, bz) +
        (grid.temperature[i] * buoyancy - grid.density[i] * weight) * dt +
        local[1] * turbulence * dt) * damping;
      grid.velocityZ[i] = (sampleScalar(grid, oldW, bx, by, bz) + local[2] * turbulence * dt) * damping;
      grid.velocityX[i] *= velocityActivity;
      grid.velocityY[i] *= velocityActivity;
      grid.velocityZ[i] *= velocityActivity;
    }

    // Closed-box boundaries prevent the projection from injecting mass through the walls.
    for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) {
      grid.velocityX[indexOf(0, y, z, nx, ny)] = 0;
      grid.velocityX[indexOf(nx - 1, y, z, nx, ny)] = 0;
    }
    for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
      grid.velocityY[indexOf(x, 0, z, nx, ny)] = 0;
      grid.velocityY[indexOf(x, ny - 1, z, nx, ny)] = 0;
    }
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      grid.velocityZ[indexOf(x, y, 0, nx, ny)] = 0;
      grid.velocityZ[indexOf(x, y, nz - 1, nx, ny)] = 0;
    }

    const pressureA = grid.pressure;
    const pressureB = new Float32Array(count);
    const inverseDx2 = 1 / Math.max(1e-5, dx * dx);
    const inverseDy2 = 1 / Math.max(1e-5, dy * dy);
    const inverseDz2 = 1 / Math.max(1e-5, dz * dz);
    const denominator = 2 * (inverseDx2 + inverseDy2 + inverseDz2);
    for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
      const i = indexOf(x, y, z, nx, ny);
      const div = (grid.velocityX[indexOf(x + 1, y, z, nx, ny)] - grid.velocityX[indexOf(x - 1, y, z, nx, ny)]) / (2 * dx) +
        (grid.velocityY[indexOf(x, y + 1, z, nx, ny)] - grid.velocityY[indexOf(x, y - 1, z, nx, ny)]) / (2 * dy) +
        (grid.velocityZ[indexOf(x, y, z + 1, nx, ny)] - grid.velocityZ[indexOf(x, y, z - 1, nx, ny)]) / (2 * dz);
      grid.divergence[i] = div;
      pressureA[i] = oldPressure[i] * 0.25;
    }
    for (let iteration = 0; iteration < pressureIterations; iteration++) {
      for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
        const i = indexOf(x, y, z, nx, ny);
        const neighbors =
          (pressureA[indexOf(x - 1, y, z, nx, ny)] + pressureA[indexOf(x + 1, y, z, nx, ny)]) * inverseDx2 +
          (pressureA[indexOf(x, y - 1, z, nx, ny)] + pressureA[indexOf(x, y + 1, z, nx, ny)]) * inverseDy2 +
          (pressureA[indexOf(x, y, z - 1, nx, ny)] + pressureA[indexOf(x, y, z + 1, nx, ny)]) * inverseDz2;
        pressureB[i] = (neighbors - grid.divergence[i]) / denominator;
      }
      pressureA.set(pressureB);
    }
    for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
      const i = indexOf(x, y, z, nx, ny);
      const gradX = (pressureA[indexOf(x + 1, y, z, nx, ny)] - pressureA[indexOf(x - 1, y, z, nx, ny)]) / (2 * dx);
      const gradY = (pressureA[indexOf(x, y + 1, z, nx, ny)] - pressureA[indexOf(x, y - 1, z, nx, ny)]) / (2 * dy);
      const gradZ = (pressureA[indexOf(x, y, z + 1, nx, ny)] - pressureA[indexOf(x, y, z - 1, nx, ny)]) / (2 * dz);
      const activity = Math.max(0.04, 1 - clamp01(grid.mask[i]) * maskInfluence);
      grid.velocityX[i] -= gradX * dt * activity;
      grid.velocityY[i] -= gradY * dt * activity;
      grid.velocityZ[i] -= gradZ * dt * activity;
    }
    grid.elapsed += dt;
  }

  for (let i = 0; i < count; i++) {
    grid.active[i] = (grid.density[i] > 0.003 || grid.temperature[i] > 0.006 || grid.fuel[i] > 0.006 || grid.flame[i] > 0.003) ? 1 : 0;
  }
}

/** Packs density, heat, flame, and mask into the RGBA 3D texture used by the GPU ray marcher. */
export function encodePyroVolumeToRgba(grid: PyroVolumeGrid): Uint8Array {
  const count = grid.dimensions[0] * grid.dimensions[1] * grid.dimensions[2];
  if (grid.density.length !== count || grid.temperature.length !== count ||
      grid.flame.length !== count || grid.mask.length !== count) {
    throw new Error('Pyro volume dimensions do not match the render texture buffers.');
  }
  const output = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) {
    output[i * 4] = Math.round(clamp01(grid.density[i]) * 255);
    output[i * 4 + 1] = Math.round(clamp01(grid.temperature[i]) * 255);
    output[i * 4 + 2] = Math.round(clamp01(grid.flame[i]) * 255);
    output[i * 4 + 3] = Math.round(clamp01(grid.mask[i]) * 255);
  }
  return output;
}
