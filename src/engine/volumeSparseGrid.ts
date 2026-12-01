import type { PyroVolumeGrid } from './volumePyro';

export type SparsePyroChannel =
  | 'density' | 'temperature' | 'fuel' | 'flame'
  | 'velocityX' | 'velocityY' | 'velocityZ'
  | 'pressure' | 'divergence' | 'active' | 'mask';

const CHANNELS: readonly SparsePyroChannel[] = [
  'density', 'temperature', 'fuel', 'flame',
  'velocityX', 'velocityY', 'velocityZ',
  'pressure', 'divergence', 'active', 'mask',
];

type Brick = Record<SparsePyroChannel, Float32Array>;

export interface SparsePyroGridOptions {
  brickSize?: number;
  activationThreshold?: number;
}

/**
 * Sparse brick-backed storage for Pyro channels.
 * This is a storage/conversion layer; the current production solver still consumes dense PyroVolumeGrid.
 */
export class SparsePyroVolumeGrid {
  readonly dimensions: [number, number, number];
  readonly origin: [number, number, number];
  readonly voxelSize: [number, number, number];
  readonly brickSize: number;
  readonly activationThreshold: number;
  elapsed: number;
  private readonly bricks = new Map<string, Brick>();

  constructor(grid: Pick<PyroVolumeGrid, 'dimensions' | 'origin' | 'voxelSize' | 'elapsed'>, options: SparsePyroGridOptions = {}) {
    const [nx, ny, nz] = grid.dimensions;
    if (![nx, ny, nz].every((v) => Number.isInteger(v) && v >= 1 && v <= 512)) {
      throw new Error('Sparse Pyro dimensions must be integers between 1 and 512.');
    }
    if (grid.origin.length !== 3 || grid.voxelSize.length !== 3 ||
        [...grid.origin, ...grid.voxelSize].some((v) => !Number.isFinite(v)) ||
        grid.voxelSize.some((v) => v <= 0)) {
      throw new Error('Sparse Pyro origin and voxel size must be finite XYZ vectors.');
    }
    const brickSize = options.brickSize ?? 8;
    if (!Number.isInteger(brickSize) || brickSize < 2 || brickSize > 32) {
      throw new Error('Sparse Pyro brick size must be an integer from 2 to 32.');
    }
    const threshold = options.activationThreshold ?? 1e-5;
    if (!Number.isFinite(threshold) || threshold < 0) {
      throw new Error('Sparse Pyro activation threshold must be finite and non-negative.');
    }
    this.dimensions = [nx, ny, nz];
    this.origin = [...grid.origin];
    this.voxelSize = [...grid.voxelSize];
    this.elapsed = Number.isFinite(grid.elapsed) ? Math.max(0, grid.elapsed) : 0;
    this.brickSize = brickSize;
    this.activationThreshold = threshold;
  }

  private validateVoxel(x: number, y: number, z: number): void {
    const [nx, ny, nz] = this.dimensions;
    if (![x, y, z].every(Number.isInteger) || x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) {
      throw new RangeError('Sparse Pyro voxel coordinates are outside the grid.');
    }
  }

  private key(bx: number, by: number, bz: number): string {
    return bx + ':' + by + ':' + bz;
  }

  private createBrick(): Brick {
    const length = this.brickSize ** 3;
    return Object.fromEntries(CHANNELS.map((channel) => [channel, new Float32Array(length)])) as Brick;
  }

  private localIndex(x: number, y: number, z: number): number {
    const s = this.brickSize;
    return (z % s) * s * s + (y % s) * s + (x % s);
  }

  private getBrick(x: number, y: number, z: number): Brick | undefined {
    const s = this.brickSize;
    return this.bricks.get(this.key(Math.floor(x / s), Math.floor(y / s), Math.floor(z / s)));
  }

  getVoxel(channel: SparsePyroChannel, x: number, y: number, z: number): number {
    this.validateVoxel(x, y, z);
    if (!CHANNELS.includes(channel)) throw new Error('Unknown sparse Pyro channel.');
    const brick = this.getBrick(x, y, z);
    return brick?.[channel][this.localIndex(x, y, z)] ?? 0;
  }

  setVoxel(channel: SparsePyroChannel, x: number, y: number, z: number, value: number): void {
    this.validateVoxel(x, y, z);
    if (!CHANNELS.includes(channel)) throw new Error('Unknown sparse Pyro channel.');
    if (!Number.isFinite(value)) throw new Error('Sparse Pyro voxel values must be finite.');
    const s = this.brickSize;
    const key = this.key(Math.floor(x / s), Math.floor(y / s), Math.floor(z / s));
    const index = this.localIndex(x, y, z);
    if (Math.abs(value) <= this.activationThreshold) {
      const existing = this.bricks.get(key);
      if (existing) existing[channel][index] = 0;
      return;
    }
    let brick = this.bricks.get(key);
    if (!brick) {
      brick = this.createBrick();
      this.bricks.set(key, brick);
    }
    brick[channel][index] = value;
  }

  /** Remove bricks whose complete channel payload is below the configured threshold. */
  pruneEmptyBricks(): number {
    let removed = 0;
    for (const [key, brick] of this.bricks) {
      let occupied = false;
      for (const channel of CHANNELS) {
        if (brick[channel].some((value) => Math.abs(value) > this.activationThreshold)) {
          occupied = true;
          break;
        }
      }
      if (!occupied) {
        this.bricks.delete(key);
        removed++;
      }
    }
    return removed;
  }

  forEachActiveVoxel(callback: (x: number, y: number, z: number, values: Readonly<Record<SparsePyroChannel, number>>) => void): void {
    const s = this.brickSize;
    const [nx, ny, nz] = this.dimensions;
    for (const [key, brick] of this.bricks) {
      const [bx, by, bz] = key.split(':').map(Number);
      for (let lz = 0; lz < s && bz * s + lz < nz; lz++) {
        for (let ly = 0; ly < s && by * s + ly < ny; ly++) {
          for (let lx = 0; lx < s && bx * s + lx < nx; lx++) {
            const index = (lz * s + ly) * s + lx;
            if (!CHANNELS.some((channel) => Math.abs(brick[channel][index]) > this.activationThreshold)) continue;
            const values = Object.fromEntries(CHANNELS.map((channel) => [channel, brick[channel][index]])) as Record<SparsePyroChannel, number>;
            callback(bx * s + lx, by * s + ly, bz * s + lz, values);
          }
        }
      }
    }
  }

  toDense(): PyroVolumeGrid {
    const [nx, ny, nz] = this.dimensions;
    const count = nx * ny * nz;
    const dense = Object.fromEntries(CHANNELS.filter((c) => c !== 'active').map((channel) => [channel, new Float32Array(count)])) as
      Omit<PyroVolumeGrid, 'dimensions' | 'origin' | 'voxelSize' | 'elapsed' | 'active'>;
    const active = new Uint8Array(count);
    this.forEachActiveVoxel((x, y, z, values) => {
      const index = (z * ny + y) * nx + x;
      for (const channel of CHANNELS) {
        if (channel === 'active') active[index] = values.active > 0 ? 1 : 0;
        else dense[channel][index] = values[channel];
      }
    });
    return { ...dense, active, dimensions: [...this.dimensions], origin: [...this.origin], voxelSize: [...this.voxelSize], elapsed: this.elapsed };
  }

  getAllocatedBrickCoordinates(): Array<[number, number, number]> {
    return Array.from(this.bricks.keys(), (key) => key.split(':').map(Number) as [number, number, number]);
  }

  getStats(): { brickCount: number; activeVoxels: number; allocatedBytes: number; denseBytes: number; occupancy: number } {
    const voxels = this.dimensions[0] * this.dimensions[1] * this.dimensions[2];
    const brickVoxels = this.brickSize ** 3;
    const activeVoxels = (() => { let count = 0; this.forEachActiveVoxel(() => count++); return count; })();
    const allocatedBytes = this.bricks.size * brickVoxels * CHANNELS.length * Float32Array.BYTES_PER_ELEMENT;
    const denseBytes = voxels * (CHANNELS.length - 1) * Float32Array.BYTES_PER_ELEMENT + voxels;
    return { brickCount: this.bricks.size, activeVoxels, allocatedBytes, denseBytes, occupancy: voxels ? activeVoxels / voxels : 0 };
  }

  static fromDense(grid: PyroVolumeGrid, options: SparsePyroGridOptions = {}): SparsePyroVolumeGrid {
    const [nx, ny, nz] = grid.dimensions;
    const count = nx * ny * nz;
    for (const channel of CHANNELS) {
      const data = channel === 'active' ? grid.active : grid[channel];
      if (!data || data.length !== count) throw new Error('Dense Pyro channel buffers do not match grid dimensions.');
    }
    const sparse = new SparsePyroVolumeGrid(grid, options);
    for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      const index = (z * ny + y) * nx + x;
      for (const channel of CHANNELS) {
        const value = channel === 'active' ? grid.active[index] : grid[channel][index];
        if (!Number.isFinite(value)) throw new Error('Dense Pyro grid contains non-finite channel data.');
        if (Math.abs(value) > sparse.activationThreshold) sparse.setVoxel(channel, x, y, z, value);
      }
    }
    return sparse;
  }
}


const sparseClamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, Number.isFinite(value) ? value : min));
const sparseClamp01 = (value: number) => sparseClamp(value, 0, 1);
const sparseIndex = (x: number, y: number, z: number, nx: number, ny: number) => (z * ny + y) * nx + x;

function sampleSparseChannel(
  grid: SparsePyroVolumeGrid,
  channel: SparsePyroChannel,
  x: number, y: number, z: number
): number {
  const [nx, ny, nz] = grid.dimensions;
  const px = sparseClamp(x, 0, nx - 1), py = sparseClamp(y, 0, ny - 1), pz = sparseClamp(z, 0, nz - 1);
  const x0 = Math.floor(px), y0 = Math.floor(py), z0 = Math.floor(pz);
  const x1 = Math.min(nx - 1, x0 + 1), y1 = Math.min(ny - 1, y0 + 1), z1 = Math.min(nz - 1, z0 + 1);
  const tx = px - x0, ty = py - y0, tz = pz - z0;
  const c000 = grid.getVoxel(channel, x0, y0, z0);
  const c100 = grid.getVoxel(channel, x1, y0, z0);
  const c010 = grid.getVoxel(channel, x0, y1, z0);
  const c110 = grid.getVoxel(channel, x1, y1, z0);
  const c001 = grid.getVoxel(channel, x0, y0, z1);
  const c101 = grid.getVoxel(channel, x1, y0, z1);
  const c011 = grid.getVoxel(channel, x0, y1, z1);
  const c111 = grid.getVoxel(channel, x1, y1, z1);
  const x00 = c000 + (c100 - c000) * tx;
  const x10 = c010 + (c110 - c010) * tx;
  const x01 = c001 + (c101 - c001) * tx;
  const x11 = c011 + (c111 - c011) * tx;
  return (x00 + (x10 - x00) * ty) * (1 - tz) + (x01 + (x11 - x01) * ty) * tz;
}

function sparseCurlNoise(x: number, y: number, z: number, time: number): [number, number, number] {
  return [
    Math.sin(y * 3.1 + time * 1.7) - Math.cos(z * 2.7 - time),
    Math.sin(z * 3.4 + time * 1.3) - Math.cos(x * 2.9 + time * 0.8),
    Math.sin(x * 3.3 - time * 1.1) - Math.cos(y * 2.5 + time * 1.5),
  ];
}

function sparseCandidateBricks(grid: SparsePyroVolumeGrid): Array<[number, number, number]> {
  const [nx, ny, nz] = grid.dimensions;
  const size = grid.brickSize;
  const max = [Math.ceil(nx / size), Math.ceil(ny / size), Math.ceil(nz / size)];
  const result = new Map<string, [number, number, number]>();
  for (const [bx, by, bz] of grid.getAllocatedBrickCoordinates()) {
    // One-brick halo allows advection into previously empty cells without allocating the whole domain.
    for (let z = Math.max(0, bz - 1); z <= Math.min(max[2] - 1, bz + 1); z++) {
      for (let y = Math.max(0, by - 1); y <= Math.min(max[1] - 1, by + 1); y++) {
        for (let x = Math.max(0, bx - 1); x <= Math.min(max[0] - 1, bx + 1); x++) {
          result.set(x + ':' + y + ':' + z, [x, y, z]);
        }
      }
    }
  }
  // Keep the default low-volume emitter addressable even after a sparse cache has become empty.
  const sourceY = Math.max(2, Math.round(ny * 0.1));
  const centerX = nx * 0.5;
  const centerZ = nz * 0.5;
  const radius = Math.max(1, Math.min(nx, nz) * 0.11);
  const minX = Math.max(0, Math.floor(centerX - radius));
  const maxX = Math.min(nx - 1, Math.ceil(centerX + radius));
  const minZ = Math.max(0, Math.floor(centerZ - radius));
  const maxZ = Math.min(nz - 1, Math.ceil(centerZ + radius));
  for (let z = minZ; z <= maxZ; z++) for (let y = 0; y < Math.min(ny, sourceY); y++) {
    for (let x = minX; x <= maxX; x++) {
      if (Math.hypot(x / nx - 0.5, z / nz - 0.5) > 0.11) continue;
      const bx = Math.floor(x / size), by = Math.floor(y / size), bz = Math.floor(z / size);
      result.set(bx + ':' + by + ':' + bz, [bx, by, bz]);
    }
  }
  return Array.from(result.values());
}

function forEachSparseCandidate(
  grid: SparsePyroVolumeGrid,
  bricks: Array<[number, number, number]>,
  callback: (x: number, y: number, z: number) => void
): void {
  const [nx, ny, nz] = grid.dimensions;
  const size = grid.brickSize;
  for (const [bx, by, bz] of bricks) {
    const xEnd = Math.min(nx, (bx + 1) * size);
    const yEnd = Math.min(ny, (by + 1) * size);
    const zEnd = Math.min(nz, (bz + 1) * size);
    for (let z = bz * size; z < zEnd; z++) {
      for (let y = by * size; y < yEnd; y++) {
        for (let x = bx * size; x < xEnd; x++) callback(x, y, z);
      }
    }
  }
}

/**
 * Sparse CPU Eulerian solver. Only allocated bricks and a one-brick simulation halo are visited;
 * pressure, advection, combustion, masks and velocity remain sparse throughout the step.
 */
export function stepSparsePyroVolumeSimulation(
  grid: SparsePyroVolumeGrid,
  deltaSeconds: number,
  options: {
    buoyancy?: number; weight?: number; cooling?: number; dissipation?: number;
    burnRate?: number; ignitionTemperature?: number; heatYield?: number; sootYield?: number;
    velocityDamping?: number; vorticity?: number; maskInfluence?: number;
    pressureIterations?: number; sourceRate?: number;
  } = {}
): SparsePyroVolumeGrid {
  const [nx, ny, nz] = grid.dimensions;
  const dtTotal = sparseClamp(deltaSeconds, 0, 0.06);
  if (dtTotal <= 0) return grid;
  const dtSteps = dtTotal > 0.032 ? 2 : 1;
  const dt = dtTotal / dtSteps;
  const buoyancy = Math.max(0, options.buoyancy ?? 2.2);
  const weight = Math.max(0, options.weight ?? 0.35);
  const cooling = Math.max(0, options.cooling ?? 0.42);
  const dissipation = Math.max(0, options.dissipation ?? 0.12);
  const burnRate = Math.max(0, options.burnRate ?? 2.8);
  const ignition = sparseClamp01(options.ignitionTemperature ?? 0.28);
  const heatYield = Math.max(0, options.heatYield ?? 1.6);
  const sootYield = Math.max(0, options.sootYield ?? 0.32);
  const damping = sparseClamp(options.velocityDamping ?? 0.992, 0, 1);
  const turbulence = Math.max(0, options.vorticity ?? 0.32);
  const maskInfluence = sparseClamp01(options.maskInfluence ?? 0.82);
  const pressureIterations = Math.round(sparseClamp(options.pressureIterations ?? 10, 2, 24));
  const sourceRate = Math.max(0, options.sourceRate ?? 0.45);
  const dx = grid.voxelSize[0], dy = grid.voxelSize[1], dz = grid.voxelSize[2];
  let current = grid;

  for (let substep = 0; substep < dtSteps; substep++) {
    const candidates = sparseCandidateBricks(current);
    const next = new SparsePyroVolumeGrid(current, {
      brickSize: current.brickSize,
      activationThreshold: current.activationThreshold,
    });
    forEachSparseCandidate(current, candidates, (x, y, z) => {
      const oldU = current.getVoxel('velocityX', x, y, z);
      const oldV = current.getVoxel('velocityY', x, y, z);
      const oldW = current.getVoxel('velocityZ', x, y, z);
      const bx = x - oldU * dt / Math.max(dx, 1e-5);
      const by = y - oldV * dt / Math.max(dy, 1e-5);
      const bz = z - oldW * dt / Math.max(dz, 1e-5);
      const mask = sparseClamp01(current.getVoxel('mask', x, y, z));
      const maskActivity = 1 - mask * maskInfluence;
      const oldDensity = current.getVoxel('density', x, y, z);
      const oldTemperature = current.getVoxel('temperature', x, y, z);
      const oldFuel = current.getVoxel('fuel', x, y, z);
      const oldFlame = current.getVoxel('flame', x, y, z);
      const density = sampleSparseChannel(current, 'density', bx, by, bz);
      const temperature = sparseClamp01(sampleSparseChannel(current, 'temperature', bx, by, bz) * Math.exp(-cooling * dt * maskActivity));
      const fuel = sparseClamp01(sampleSparseChannel(current, 'fuel', bx, by, bz));
      const flame = sparseClamp01(sampleSparseChannel(current, 'flame', bx, by, bz));
      const burn = fuel > 0 && temperature > ignition
        ? Math.min(fuel, (temperature - ignition) * burnRate * dt)
        : 0;
      const source = y < Math.max(2, Math.round(ny * 0.1)) && Math.hypot(x / nx - 0.5, z / nz - 0.5) < 0.11;
      const injectedFuel = source ? sourceRate * dt : 0;
      const injectedHeat = source ? sourceRate * dt * 0.75 : 0;
      const nextFuel = sparseClamp01(oldFuel + (fuel - burn - oldFuel) * maskActivity + injectedFuel * maskActivity);
      const nextTemperature = sparseClamp01(oldTemperature +
        (temperature + burn * heatYield - oldTemperature) * maskActivity + injectedHeat * maskActivity);
      const nextFlameValue = Math.max(flame * Math.exp(-2.2 * dt), burn * 5.5);
      const nextFlame = sparseClamp01(oldFlame + (nextFlameValue - oldFlame) * maskActivity);
      const densityValue = sparseClamp01(
        (density * Math.exp(-dissipation * dt * maskActivity) + burn * sootYield) *
        (0.96 + maskActivity * 0.04)
      );
      const nextDensity = sparseClamp01(oldDensity + (densityValue - oldDensity) * maskActivity);
      const local = sparseCurlNoise(x * 0.11, y * 0.1, z * 0.11, current.elapsed);
      const velocityActivity = Math.max(0.04, 1 - mask * maskInfluence);
      const vx = (sampleSparseChannel(current, 'velocityX', bx, by, bz) + local[0] * turbulence * dt) * damping * velocityActivity;
      const vy = (sampleSparseChannel(current, 'velocityY', bx, by, bz) +
        (nextTemperature * buoyancy - nextDensity * weight) * dt + local[1] * turbulence * dt) * damping * velocityActivity;
      const vz = (sampleSparseChannel(current, 'velocityZ', bx, by, bz) + local[2] * turbulence * dt) * damping * velocityActivity;
      next.setVoxel('density', x, y, z, nextDensity);
      next.setVoxel('temperature', x, y, z, nextTemperature);
      next.setVoxel('fuel', x, y, z, nextFuel);
      next.setVoxel('flame', x, y, z, nextFlame);
      next.setVoxel('velocityX', x, y, z, x === 0 || x === nx - 1 ? 0 : vx);
      next.setVoxel('velocityY', x, y, z, y === 0 || y === ny - 1 ? 0 : vy);
      next.setVoxel('velocityZ', x, y, z, z === 0 || z === nz - 1 ? 0 : vz);
      next.setVoxel('mask', x, y, z, mask);
      if (nextDensity > 0.002 || nextTemperature > 0.005 || nextFuel > 0.005 || nextFlame > 0.002) {
        next.setVoxel('active', x, y, z, 1);
      }
    });

    const pressureA = new SparsePyroVolumeGrid(next, { brickSize: next.brickSize, activationThreshold: next.activationThreshold });
    const inverseDx2 = 1 / Math.max(1e-5, dx * dx);
    const inverseDy2 = 1 / Math.max(1e-5, dy * dy);
    const inverseDz2 = 1 / Math.max(1e-5, dz * dz);
    const denominator = 2 * (inverseDx2 + inverseDy2 + inverseDz2);
    forEachSparseCandidate(next, candidates, (x, y, z) => {
      if (x === 0 || x === nx - 1 || y === 0 || y === ny - 1 || z === 0 || z === nz - 1) return;
      const div =
        (next.getVoxel('velocityX', x + 1, y, z) - next.getVoxel('velocityX', x - 1, y, z)) / (2 * dx) +
        (next.getVoxel('velocityY', x, y + 1, z) - next.getVoxel('velocityY', x, y - 1, z)) / (2 * dy) +
        (next.getVoxel('velocityZ', x, y, z + 1) - next.getVoxel('velocityZ', x, y, z - 1)) / (2 * dz);
      next.setVoxel('divergence', x, y, z, div);
      const oldPressure = current.getVoxel('pressure', x, y, z) * 0.25;
      pressureA.setVoxel('pressure', x, y, z, oldPressure);
    });
    let pressure = pressureA;
    for (let iteration = 0; iteration < pressureIterations; iteration++) {
      const pressureB = new SparsePyroVolumeGrid(next, { brickSize: next.brickSize, activationThreshold: next.activationThreshold });
      forEachSparseCandidate(next, candidates, (x, y, z) => {
        if (x === 0 || x === nx - 1 || y === 0 || y === ny - 1 || z === 0 || z === nz - 1) return;
        const neighbours =
          (pressure.getVoxel('pressure', x - 1, y, z) + pressure.getVoxel('pressure', x + 1, y, z)) * inverseDx2 +
          (pressure.getVoxel('pressure', x, y - 1, z) + pressure.getVoxel('pressure', x, y + 1, z)) * inverseDy2 +
          (pressure.getVoxel('pressure', x, y, z - 1) + pressure.getVoxel('pressure', x, y, z + 1)) * inverseDz2;
        pressureB.setVoxel('pressure', x, y, z, (neighbours - next.getVoxel('divergence', x, y, z)) / denominator);
      });
      pressure = pressureB;
    }
    forEachSparseCandidate(next, candidates, (x, y, z) => {
      if (x === 0 || x === nx - 1 || y === 0 || y === ny - 1 || z === 0 || z === nz - 1) return;
      next.setVoxel('pressure', x, y, z, pressure.getVoxel('pressure', x, y, z));
      next.setVoxel('velocityX', x, y, z,
        next.getVoxel('velocityX', x, y, z) -
        (pressure.getVoxel('pressure', x + 1, y, z) - pressure.getVoxel('pressure', x - 1, y, z)) / (2 * dx) * dt);
      next.setVoxel('velocityY', x, y, z,
        next.getVoxel('velocityY', x, y, z) -
        (pressure.getVoxel('pressure', x, y + 1, z) - pressure.getVoxel('pressure', x, y - 1, z)) / (2 * dy) * dt);
      next.setVoxel('velocityZ', x, y, z,
        next.getVoxel('velocityZ', x, y, z) -
        (pressure.getVoxel('pressure', x, y, z + 1) - pressure.getVoxel('pressure', x, y, z - 1)) / (2 * dz) * dt);
    });
    next.elapsed = current.elapsed + dt;
    next.pruneEmptyBricks();
    current = next;
  }
  return current;
}


/** Copies a dense field-mask result only into currently allocated sparse bricks and their halo. */
export function copyDenseMaskToSparseGrid(grid: SparsePyroVolumeGrid, denseMask: Float32Array): void {
  const [nx, ny, nz] = grid.dimensions;
  if (denseMask.length !== nx * ny * nz) throw new Error('Dense mask dimensions do not match the sparse Pyro grid.');
  // Scan the one retained dense mask plane so new painted masks can activate previously
  // empty bricks anywhere in the volume, not only next to an existing smoke/fire brick.
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const value = denseMask[sparseIndex(x, y, z, nx, ny)];
    if (!Number.isFinite(value)) throw new Error('Dense mask contains non-finite values.');
    grid.setVoxel('mask', x, y, z, sparseClamp01(value));
  }
}
