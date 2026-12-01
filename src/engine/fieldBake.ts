import type { VolumeMaskGrid } from './fieldStack';
import { applyFieldStackToVertexBuffer, type MaskCombineMode } from './fieldStack';

export interface Cinema4DFieldBake {
  format: 'kinetix-cinema4d-field-bake';
  version: 1;
  source: string;
  objectName: string;
  fieldListName: string;
  dimensions: [number, number, number];
  bounds: { min: [number, number, number]; max: [number, number, number] };
  values: number[];
}

export function parseCinema4DFieldBake(input: unknown): Cinema4DFieldBake {
  if (!input || typeof input !== 'object') throw new Error('Cinema 4D field bake must be a JSON object.');
  const root = input as Record<string, unknown>;
  if (root.format !== 'kinetix-cinema4d-field-bake' || root.version !== 1) throw new Error('Unsupported Cinema 4D field bake format.');
  const vector = (value: unknown, label: string): [number, number, number] => {
    if (!Array.isArray(value) || value.length !== 3 || value.some((v) => typeof v !== 'number' || !Number.isFinite(v))) {
      throw new Error('Cinema 4D field bake ' + label + ' must be a finite XYZ vector.');
    }
    return [value[0], value[1], value[2]];
  };
  if (!root.bounds || typeof root.bounds !== 'object') throw new Error('Cinema 4D field bake is missing its bounds.');
  const bounds = root.bounds as Record<string, unknown>;
  const dimensions = vector(root.dimensions, 'dimensions').map((v) => Math.round(v)) as [number, number, number];
  if (dimensions.some((v) => v < 2 || v > 64)) throw new Error('Cinema 4D field bake resolution must be between 2 and 64 per axis.');
  const count = dimensions[0] * dimensions[1] * dimensions[2];
  if (!Array.isArray(root.values) || root.values.length !== count || root.values.some((v) => typeof v !== 'number' || !Number.isFinite(v))) {
    throw new Error('Cinema 4D field bake sample count does not match its dimensions.');
  }
  const min = vector(bounds.min, 'minimum bounds'), max = vector(bounds.max, 'maximum bounds');
  if (max.some((v, i) => v <= min[i])) throw new Error('Cinema 4D field bake bounds must have a positive size.');
  return {
    format: 'kinetix-cinema4d-field-bake', version: 1,
    source: typeof root.source === 'string' ? root.source.slice(0, 160) : 'Cinema 4D FieldList',
    objectName: typeof root.objectName === 'string' ? root.objectName.slice(0, 160) : 'Field Source',
    fieldListName: typeof root.fieldListName === 'string' ? root.fieldListName.slice(0, 160) : 'FieldList',
    dimensions, bounds: { min, max },
    values: (root.values as number[]).map((v) => Math.max(0, Math.min(1, v))),
  };
}

export function sampleCinema4DFieldBake(bake: Cinema4DFieldBake, point: [number, number, number]): number {
  const [nx, ny, nz] = bake.dimensions;
  const coordinates = point.map((value, axis) =>
    Math.max(0, Math.min(bake.dimensions[axis] - 1,
      ((value - bake.bounds.min[axis]) / (bake.bounds.max[axis] - bake.bounds.min[axis])) * (bake.dimensions[axis] - 1)))
  );
  const [x, y, z] = coordinates;
  const x0 = Math.floor(x), y0 = Math.floor(y), z0 = Math.floor(z);
  const x1 = Math.min(nx - 1, x0 + 1), y1 = Math.min(ny - 1, y0 + 1), z1 = Math.min(nz - 1, z0 + 1);
  const tx = x - x0, ty = y - y0, tz = z - z0;
  const at = (ix: number, iy: number, iz: number) => bake.values[(iz * ny + iy) * nx + ix];
  const a = at(x0,y0,z0) * (1-tx) + at(x1,y0,z0) * tx;
  const b = at(x0,y1,z0) * (1-tx) + at(x1,y1,z0) * tx;
  const c = at(x0,y0,z1) * (1-tx) + at(x1,y0,z1) * tx;
  const d = at(x0,y1,z1) * (1-tx) + at(x1,y1,z1) * tx;
  return (a * (1-ty) + b * ty) * (1-tz) + (c * (1-ty) + d * ty) * tz;
}

export function applyCinema4DBakeToVolume(
  bake: Cinema4DFieldBake,
  volume: VolumeMaskGrid,
  combine: MaskCombineMode = 'replace'
): number {
  const [nx, ny, nz] = volume.dimensions;
  if (volume.mask.length !== nx * ny * nz) throw new Error('Target volume mask dimensions are invalid.');
  let changed = 0;
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const i = (z * ny + y) * nx + x;
    const point: [number, number, number] = [
      volume.origin[0] + x * volume.voxelSize[0],
      volume.origin[1] + y * volume.voxelSize[1],
      volume.origin[2] + z * volume.voxelSize[2],
    ];
    const sampled = sampleCinema4DFieldBake(bake, point);
    const current = volume.mask[i];
    let next = sampled;
    if (combine === 'add') next = Math.min(1, current + sampled);
    else if (combine === 'subtract') next = Math.max(0, current - sampled);
    else if (combine === 'multiply') next = current * sampled;
    else if (combine === 'max') next = Math.max(current, sampled);
    else if (combine === 'min') next = Math.min(current, sampled);
    if (Math.abs(next - current) > 1e-6) changed++;
    volume.mask[i] = next;
  }
  return changed;
}

export function applyCinema4DBakeToVertices(
  bake: Cinema4DFieldBake,
  positions: Float32Array,
  existingMask?: Float32Array,
  combine: MaskCombineMode = 'replace'
): { mask: Float32Array; changed: number } {
  const sampledPositions = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const value = sampleCinema4DFieldBake(bake, [positions[i], positions[i + 1], positions[i + 2]]);
    sampledPositions[i] = positions[i];
    sampledPositions[i + 1] = positions[i + 1];
    sampledPositions[i + 2] = positions[i + 2];
    void value;
  }
  const count = positions.length / 3;
  const output = existingMask && existingMask.length === count ? existingMask : new Float32Array(count);
  let changed = 0;
  for (let i = 0; i < count; i++) {
    const value = sampleCinema4DFieldBake(bake, [positions[i*3], positions[i*3+1], positions[i*3+2]]);
    const current = output[i];
    let next = value;
    if (combine === 'add') next = Math.min(1, current + value);
    else if (combine === 'subtract') next = Math.max(0, current - value);
    else if (combine === 'multiply') next = current * value;
    else if (combine === 'max') next = Math.max(current, value);
    else if (combine === 'min') next = Math.min(current, value);
    if (Math.abs(next - current) > 1e-6) changed++;
    output[i] = next;
  }
  return { mask: output, changed };
}
