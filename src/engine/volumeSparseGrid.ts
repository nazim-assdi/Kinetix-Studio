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
