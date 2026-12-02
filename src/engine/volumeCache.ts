import { createPyroVolumeGrid, type PyroVolumeGrid } from './volumePyro';

const MAGIC = [0x4b, 0x50, 0x59, 0x52]; // KPYR
const VERSION = 1;
const BRICK_SIZE = 8;
const VALUES_PER_VOXEL = 8;
const FLOATS_PER_BRICK = BRICK_SIZE * BRICK_SIZE * BRICK_SIZE * VALUES_PER_VOXEL;
const BRICK_BYTES = 8 + FLOATS_PER_BRICK * 4;

function safeDimensions(grid: PyroVolumeGrid): [number, number, number] {
  const dims = grid.dimensions;
  if (!Array.isArray(dims) || dims.length !== 3 ||
      dims.some((value) => !Number.isInteger(value) || value < 4 || value > 64)) {
    throw new Error('Pyro cache dimensions must be between 4 and 64 voxels per axis.');
  }
  const count = dims[0] * dims[1] * dims[2];
  const buffers = [grid.density, grid.temperature, grid.fuel, grid.flame, grid.velocityX, grid.velocityY, grid.velocityZ, grid.mask];
  if (buffers.some((channel) => !(channel instanceof Float32Array) || channel.length !== count)) {
    throw new Error('Pyro cache channels do not match the volume dimensions.');
  }
  return [dims[0], dims[1], dims[2]];
}

function validateVector(value: unknown, label: string, positive = false): [number, number, number] {
  if (!Array.isArray(value) || value.length !== 3 ||
      value.some((item) => typeof item !== 'number' || !Number.isFinite(item) || (positive && item <= 0))) {
    throw new Error('Pyro cache ' + label + ' must be a finite XYZ vector.');
  }
  return [value[0], value[1], value[2]];
}

function voxelIndex(x: number, y: number, z: number, nx: number, ny: number): number {
  return (z * ny + y) * nx + x;
}

/** Sparse 8x8x8 brick cache. Stores all scalar channels, velocity and mask in little-endian float32. */
export function encodeSparsePyroCache(grid: PyroVolumeGrid): Uint8Array {
  const [nx, ny, nz] = safeDimensions(grid);
  const metadata = {
    format: 'kinetix-pyro-volume-cache',
    version: VERSION,
    dimensions: [nx, ny, nz],
    origin: grid.origin,
    voxelSize: grid.voxelSize,
    elapsed: Number.isFinite(grid.elapsed) ? grid.elapsed : 0,
    channels: ['density', 'temperature', 'fuel', 'flame', 'velocityX', 'velocityY', 'velocityZ', 'mask'],
  };
  validateVector(metadata.origin, 'origin');
  validateVector(metadata.voxelSize, 'voxel size', true);
  const metadataBytes = new TextEncoder().encode(JSON.stringify(metadata));
  const bricks: Array<{ x: number; y: number; z: number; values: Float32Array }> = [];
  for (let bz = 0; bz < nz; bz += BRICK_SIZE) {
    for (let by = 0; by < ny; by += BRICK_SIZE) {
      for (let bx = 0; bx < nx; bx += BRICK_SIZE) {
        const values = new Float32Array(FLOATS_PER_BRICK);
        let cursor = 0;
        let occupied = false;
        for (let z = 0; z < BRICK_SIZE; z++) {
          for (let y = 0; y < BRICK_SIZE; y++) {
            for (let x = 0; x < BRICK_SIZE; x++) {
              const gx = bx + x, gy = by + y, gz = bz + z;
              if (gx >= nx || gy >= ny || gz >= nz) {
                cursor += VALUES_PER_VOXEL;
                continue;
              }
              const index = voxelIndex(gx, gy, gz, nx, ny);
              const sample = [
                grid.density[index], grid.temperature[index], grid.fuel[index], grid.flame[index],
                grid.velocityX[index], grid.velocityY[index], grid.velocityZ[index], grid.mask[index],
              ];
              if (sample.some((value) => !Number.isFinite(value))) {
                throw new Error('Pyro volume contains non-finite channel data.');
              }
              if (sample.some((value) => Math.abs(value) > 1e-5)) occupied = true;
              values.set(sample, cursor);
              cursor += VALUES_PER_VOXEL;
            }
          }
        }
        if (occupied) bricks.push({ x: bx / BRICK_SIZE, y: by / BRICK_SIZE, z: bz / BRICK_SIZE, values });
      }
    }
  }
  const headerLength = 16 + metadataBytes.length;
  const bytes = new Uint8Array(headerLength + bricks.length * BRICK_BYTES);
  bytes.set(MAGIC, 0);
  const view = new DataView(bytes.buffer);
  view.setUint16(4, VERSION, true);
  view.setUint16(6, BRICK_SIZE, true);
  view.setUint32(8, metadataBytes.length, true);
  view.setUint32(12, bricks.length, true);
  bytes.set(metadataBytes, 16);
  let offset = headerLength;
  for (const brick of bricks) {
    view.setUint16(offset, brick.x, true);
    view.setUint16(offset + 2, brick.y, true);
    view.setUint16(offset + 4, brick.z, true);
    view.setUint16(offset + 6, 0, true);
    offset += 8;
    for (let i = 0; i < brick.values.length; i++, offset += 4) {
      view.setFloat32(offset, brick.values[i], true);
    }
  }
  return bytes;
}

export function decodeSparsePyroCache(input: ArrayBuffer | Uint8Array): PyroVolumeGrid {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 16 || MAGIC.some((value, index) => bytes[index] !== value)) {
    throw new Error('This file is not a Kinetix Pyro cache (.kpyro).');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(4, true) !== VERSION || view.getUint16(6, true) !== BRICK_SIZE) {
    throw new Error('Unsupported Kinetix Pyro cache version or brick size.');
  }
  const metadataLength = view.getUint32(8, true);
  const brickCount = view.getUint32(12, true);
  const headerLength = 16 + metadataLength;
  if (metadataLength <= 0 || metadataLength > 1024 * 1024 || brickCount > 512 ||
      headerLength + brickCount * BRICK_BYTES !== bytes.length) {
    throw new Error('Kinetix Pyro cache header or brick table is invalid.');
  }
  let metadata: Record<string, unknown>;
  try {
    metadata = JSON.parse(new TextDecoder().decode(bytes.subarray(16, headerLength))) as Record<string, unknown>;
  } catch {
    throw new Error('Kinetix Pyro cache metadata could not be parsed.');
  }
  if (metadata.format !== 'kinetix-pyro-volume-cache' || metadata.version !== VERSION ||
      !Array.isArray(metadata.dimensions) || metadata.dimensions.length !== 3) {
    throw new Error('Unsupported Kinetix Pyro cache metadata.');
  }
  const dimensions = metadata.dimensions;
  if (dimensions.some((value) => !Number.isInteger(value) || Number(value) < 4 || Number(value) > 64)) {
    throw new Error('Kinetix Pyro cache dimensions are outside the 4–64 range.');
  }
  const dims = dimensions.map(Number) as [number, number, number];
  const origin = validateVector(metadata.origin, 'origin');
  const voxelSize = validateVector(metadata.voxelSize, 'voxel size', true);
  const grid = createPyroVolumeGrid(dims, 1.8);
  grid.origin = origin;
  grid.voxelSize = voxelSize;
  grid.elapsed = typeof metadata.elapsed === 'number' && Number.isFinite(metadata.elapsed) ? Math.max(0, metadata.elapsed) : 0;
  const [nx, ny, nz] = dims;
  const brickCounts = [Math.ceil(nx / BRICK_SIZE), Math.ceil(ny / BRICK_SIZE), Math.ceil(nz / BRICK_SIZE)];
  const seen = new Set<string>();
  let offset = headerLength;
  for (let brickIndex = 0; brickIndex < brickCount; brickIndex++) {
    const bx = view.getUint16(offset, true);
    const by = view.getUint16(offset + 2, true);
    const bz = view.getUint16(offset + 4, true);
    if (bx >= brickCounts[0] || by >= brickCounts[1] || bz >= brickCounts[2]) {
      throw new Error('Kinetix Pyro cache contains a brick outside its volume.');
    }
    const key = bx + ':' + by + ':' + bz;
    if (seen.has(key)) throw new Error('Kinetix Pyro cache contains a duplicate brick.');
    seen.add(key);
    offset += 8;
    for (let z = 0; z < BRICK_SIZE; z++) {
      for (let y = 0; y < BRICK_SIZE; y++) {
        for (let x = 0; x < BRICK_SIZE; x++) {
          const gx = bx * BRICK_SIZE + x;
          const gy = by * BRICK_SIZE + y;
          const gz = bz * BRICK_SIZE + z;
          const values = new Array<number>(VALUES_PER_VOXEL);
          for (let channel = 0; channel < VALUES_PER_VOXEL; channel++, offset += 4) {
            const value = view.getFloat32(offset, true);
            if (!Number.isFinite(value)) throw new Error('Kinetix Pyro cache contains non-finite voxel values.');
            values[channel] = value;
          }
          if (gx >= nx || gy >= ny || gz >= nz) continue;
          const index = voxelIndex(gx, gy, gz, nx, ny);
          grid.density[index] = Math.min(1, Math.max(0, values[0]));
          grid.temperature[index] = Math.min(1, Math.max(0, values[1]));
          grid.fuel[index] = Math.min(1, Math.max(0, values[2]));
          grid.flame[index] = Math.min(1, Math.max(0, values[3]));
          grid.velocityX[index] = Math.max(-100, Math.min(100, values[4]));
          grid.velocityY[index] = Math.max(-100, Math.min(100, values[5]));
          grid.velocityZ[index] = Math.max(-100, Math.min(100, values[6]));
          grid.mask[index] = Math.min(1, Math.max(0, values[7]));
          if (values.some((value) => Math.abs(value) > 1e-5)) grid.active[index] = 1;
        }
      }
    }
  }
  return grid;
}
