export type FieldShape =
  | 'sphere'
  | 'linear'
  | 'box'
  | 'cylinder'
  | 'cone'
  | 'capsule'
  | 'torus'
  | 'noise'
  | 'attribute';

export type FieldBlendMode = 'replace' | 'add' | 'subtract' | 'multiply' | 'max' | 'min';
export type FieldFalloff = 'linear' | 'smooth' | 'smoother' | 'constant';

export interface FieldLayer {
  id: string;
  name: string;
  enabled: boolean;
  shape: FieldShape;
  blend: FieldBlendMode;
  falloff: FieldFalloff;
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
  strength: number;
  offset: number;
  contrast: number;
  noiseScale: number;
  noiseSeed: number;
  sourceAttribute: string;
}

export interface FieldStack {
  layers: FieldLayer[];
  defaultValue: number;
  clampOutput: boolean;
}

export interface FieldSampleAttributes {
  [name: string]: number | undefined;
}

export interface ParticleSimulationState {
  positions: Float32Array;
  velocities: Float32Array;
  ages: Float32Array;
  lifetimes: Float32Array;
  mask: Float32Array;
  seed: number;
  elapsed: number;
}

export interface VolumeMaskGrid {
  dimensions: [number, number, number];
  origin: [number, number, number];
  voxelSize: [number, number, number];
  density: Float32Array;
  mask: Float32Array;
}

export type MaskCombineMode = 'replace' | 'add' | 'subtract' | 'multiply' | 'max' | 'min';

const clamp01 = (value: number) => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
const smoothstep = (edge0: number, edge1: number, value: number) => {
  const t = clamp01((value - edge0) / Math.max(1e-8, edge1 - edge0));
  return t * t * (3 - 2 * t);
};
const smootherstep = (edge0: number, edge1: number, value: number) => {
  const t = clamp01((value - edge0) / Math.max(1e-8, edge1 - edge0));
  return t * t * t * (t * (t * 6 - 15) + 10);
};

function stableNoiseHash(x: number, y: number, z: number, seed: number): number {
  const value = Math.sin(
    x * 127.1 + y * 311.7 + z * 74.7 + seed * 19.19
  ) * 43758.5453123;
  return value - Math.floor(value);
}

function valueNoise3d(x: number, y: number, z: number, seed: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = smootherstep(0, 1, x - ix);
  const fy = smootherstep(0, 1, y - iy);
  const fz = smootherstep(0, 1, z - iz);
  const c000 = stableNoiseHash(ix, iy, iz, seed);
  const c100 = stableNoiseHash(ix + 1, iy, iz, seed);
  const c010 = stableNoiseHash(ix, iy + 1, iz, seed);
  const c110 = stableNoiseHash(ix + 1, iy + 1, iz, seed);
  const c001 = stableNoiseHash(ix, iy, iz + 1, seed);
  const c101 = stableNoiseHash(ix + 1, iy, iz + 1, seed);
  const c011 = stableNoiseHash(ix, iy + 1, iz + 1, seed);
  const c111 = stableNoiseHash(ix + 1, iy + 1, iz + 1, seed);
  const x00 = c000 + (c100 - c000) * fx;
  const x10 = c010 + (c110 - c010) * fx;
  const x01 = c001 + (c101 - c001) * fx;
  const x11 = c011 + (c111 - c011) * fx;
  const y0 = x00 + (x10 - x00) * fy;
  const y1 = x01 + (x11 - x01) * fy;
  return y0 + (y1 - y0) * fz;
}

function transformToFieldLocal(
  point: [number, number, number],
  layer: FieldLayer
): [number, number, number] {
  let x = point[0] - layer.position[0];
  let y = point[1] - layer.position[1];
  let z = point[2] - layer.position[2];
  const [rx, ry, rz] = layer.rotation;
  // Inverse XYZ Euler transform: undo Z, then Y, then X.
  let c = Math.cos(rz), s = Math.sin(rz);
  [x, y] = [x * c + y * s, -x * s + y * c];
  c = Math.cos(ry); s = Math.sin(ry);
  [x, z] = [x * c - z * s, x * s + z * c];
  c = Math.cos(rx); s = Math.sin(rx);
  [y, z] = [y * c + z * s, -y * s + z * c];
  return [
    x / Math.max(0.0001, Math.abs(layer.scale[0])),
    y / Math.max(0.0001, Math.abs(layer.scale[1])),
    z / Math.max(0.0001, Math.abs(layer.scale[2])),
  ];
}

function fieldShapeWeight(
  layer: FieldLayer,
  point: [number, number, number],
  attributes?: FieldSampleAttributes
): number {
  if (layer.shape === 'attribute') {
    return clamp01(attributes?.[layer.sourceAttribute] ?? 0);
  }
  const [x, y, z] = transformToFieldLocal(point, layer);
  if (layer.shape === 'linear') return clamp01(0.5 - x);
  if (layer.shape === 'noise') {
    const frequency = Math.max(0.01, layer.noiseScale);
    const n1 = valueNoise3d(x * frequency, y * frequency, z * frequency, layer.noiseSeed);
    const n2 = valueNoise3d(x * frequency * 2.03, y * frequency * 2.03, z * frequency * 2.03, layer.noiseSeed + 7);
    return clamp01(n1 * 0.68 + n2 * 0.32);
  }
  if (layer.shape === 'sphere') {
    const distance = Math.hypot(x, y, z);
    return 1 - smoothstep(0.38, 0.5, distance);
  }
  if (layer.shape === 'box') {
    const distance = Math.max(Math.abs(x), Math.abs(y), Math.abs(z));
    return 1 - smoothstep(0.4, 0.52, distance);
  }
  if (layer.shape === 'cylinder') {
    const radial = Math.hypot(x, z);
    return (1 - smoothstep(0.38, 0.5, radial)) * (1 - smoothstep(0.4, 0.52, Math.abs(y)));
  }
  if (layer.shape === 'cone') {
    const height01 = clamp01(y + 0.5);
    const allowedRadius = Math.max(0.015, (1 - height01) * 0.48);
    const radial = Math.hypot(x, z);
    return (1 - smoothstep(allowedRadius * 0.82, allowedRadius + 0.08, radial)) *
      (1 - smoothstep(0.46, 0.54, Math.abs(y)));
  }
  if (layer.shape === 'capsule') {
    const segmentY = Math.max(-0.25, Math.min(0.25, y));
    const distance = Math.hypot(x, y - segmentY, z);
    return 1 - smoothstep(0.19, 0.28, distance);
  }
  const radial = Math.hypot(x, z);
  const torusDistance = Math.hypot(radial - 0.32, y);
  return 1 - smoothstep(0.075, 0.14, torusDistance);
}

function remapFieldValue(value: number, layer: FieldLayer): number {
  let result = clamp01(value + layer.offset);
  const contrast = Math.max(0.01, Math.min(8, layer.contrast));
  result = clamp01(0.5 + (result - 0.5) * contrast);
  if (layer.falloff === 'constant') result = result >= 0.5 ? 1 : 0;
  else if (layer.falloff === 'smooth') result = result * result * (3 - 2 * result);
  else if (layer.falloff === 'smoother') result = result * result * result * (result * (result * 6 - 15) + 10);
  return result;
}

function blendFieldValue(current: number, value: number, strength: number, mode: FieldBlendMode): number {
  const amount = clamp01(strength);
  if (mode === 'replace') return current + (value - current) * amount;
  if (mode === 'add') return current + value * amount;
  if (mode === 'subtract') return current - value * amount;
  if (mode === 'multiply') return current * (1 - amount + value * amount);
  if (mode === 'max') return Math.max(current, current + (value - current) * amount);
  return Math.min(current, current + (value - current) * amount);
}

export function createFieldLayer(shape: FieldShape = 'sphere', index = 0): FieldLayer {
  return {
    id: 'field-' + index + '-' + Math.random().toString(36).slice(2, 8),
    name: shape.charAt(0).toUpperCase() + shape.slice(1) + ' Field',
    enabled: true,
    shape,
    blend: 'replace',
    falloff: shape === 'attribute' ? 'linear' : 'smooth',
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    strength: 1,
    offset: 0,
    contrast: 1,
    noiseScale: 4,
    noiseSeed: 17 + index,
    sourceAttribute: 'age',
  };
}

export function createDefaultFieldStack(): FieldStack {
  return {
    layers: [
      { ...createFieldLayer('sphere', 1), id: 'field-sphere', name: 'Spherical Influence' },
      { ...createFieldLayer('linear', 2), id: 'field-linear', name: 'Linear Falloff', blend: 'multiply', position: [0.15, 0, 0] },
    ],
    defaultValue: 0,
    clampOutput: true,
  };
}

export function evaluateFieldStackAtPosition(
  stack: FieldStack,
  point: [number, number, number],
  attributes?: FieldSampleAttributes
): number {
  let value = clamp01(stack.defaultValue);
  for (const layer of stack.layers) {
    if (!layer.enabled) continue;
    const sampled = remapFieldValue(fieldShapeWeight(layer, point, attributes), layer);
    value = blendFieldValue(value, sampled, layer.strength, layer.blend);
    if (stack.clampOutput) value = clamp01(value);
  }
  return stack.clampOutput ? clamp01(value) : value;
}

function combineMaskValue(current: number, sampled: number, mode: MaskCombineMode): number {
  if (mode === 'replace') return sampled;
  if (mode === 'add') return clamp01(current + sampled);
  if (mode === 'subtract') return clamp01(current - sampled);
  if (mode === 'multiply') return clamp01(current * sampled);
  if (mode === 'max') return Math.max(current, sampled);
  return Math.min(current, sampled);
}

export function applyFieldStackToVertexBuffer(
  positions: Float32Array,
  stack: FieldStack,
  mask?: Float32Array,
  attributes?: { normals?: Float32Array; colors?: Float32Array; uvs?: Float32Array },
  combine: MaskCombineMode = 'replace'
): { mask: Float32Array; changed: number } {
  const count = Math.floor(positions.length / 3);
  const output = mask && mask.length === count ? mask : new Float32Array(count);
  let changed = 0;
  for (let index = 0; index < count; index++) {
    const offset = index * 3;
    const colorOffset = index * 3;
    const context: FieldSampleAttributes = {};
    const normals = attributes?.normals;
    const colors = attributes?.colors;
    const uvs = attributes?.uvs;
    if (normals && normals.length >= offset + 3) context.normalY = normals[offset + 1];
    if (colors && colors.length >= colorOffset + 3) {
      context.red = colors[colorOffset];
      context.green = colors[colorOffset + 1];
      context.blue = colors[colorOffset + 2];
      context.colorLuma = context.red! * 0.2126 + context.green! * 0.7152 + context.blue! * 0.0722;
    }
    if (uvs && uvs.length >= index * 2 + 2) {
      context.u = uvs[index * 2];
      context.v = uvs[index * 2 + 1];
    }
    const sampled = evaluateFieldStackAtPosition(stack, [positions[offset], positions[offset + 1], positions[offset + 2]], context);
    const next = combineMaskValue(output[index], sampled, combine);
    if (Math.abs(next - output[index]) > 1e-6) changed++;
    output[index] = next;
  }
  return { mask: output, changed };
}

export function createParticleSimulation(count = 480, seed = 12345): ParticleSimulationState {
  const safeCount = Math.max(1, Math.min(20000, Math.round(count)));
  const positions = new Float32Array(safeCount * 3);
  const velocities = new Float32Array(safeCount * 3);
  const ages = new Float32Array(safeCount);
  const lifetimes = new Float32Array(safeCount);
  const mask = new Float32Array(safeCount);
  let state = seed >>> 0;
  const random = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
  for (let index = 0; index < safeCount; index++) {
    const offset = index * 3;
    positions[offset] = (random() - 0.5) * 0.65;
    positions[offset + 1] = (random() - 0.5) * 0.35;
    positions[offset + 2] = (random() - 0.5) * 0.65;
    velocities[offset] = (random() - 0.5) * 0.35;
    velocities[offset + 1] = 0.45 + random() * 0.95;
    velocities[offset + 2] = (random() - 0.5) * 0.35;
    ages[index] = random() * 1.5;
    lifetimes[index] = 2.2 + random() * 2.3;
  }
  return { positions, velocities, ages, lifetimes, mask, seed: state, elapsed: 0 };
}

export function applyFieldStackToParticles(
  particles: ParticleSimulationState,
  stack: FieldStack,
  combine: MaskCombineMode = 'replace'
): number {
  const count = particles.mask.length;
  let changed = 0;
  for (let index = 0; index < count; index++) {
    const offset = index * 3;
    const speed = Math.hypot(particles.velocities[offset], particles.velocities[offset + 1], particles.velocities[offset + 2]);
    const age = particles.ages[index];
    const lifetime = Math.max(0.001, particles.lifetimes[index]);
    const sampled = evaluateFieldStackAtPosition(
      stack,
      [particles.positions[offset], particles.positions[offset + 1], particles.positions[offset + 2]],
      { age, ageNormalized: clamp01(age / lifetime), lifetime, speed, density: 1, particleIndex: index }
    );
    const next = combineMaskValue(particles.mask[index], sampled, combine);
    if (Math.abs(next - particles.mask[index]) > 1e-6) changed++;
    particles.mask[index] = next;
  }
  return changed;
}

function respawnParticle(particles: ParticleSimulationState, index: number): void {
  let state = (particles.seed + Math.imul(index + 1, 2654435761)) >>> 0;
  const random = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const offset = index * 3;
  particles.positions[offset] = (random() - 0.5) * 0.65;
  particles.positions[offset + 1] = -0.6 + random() * 0.12;
  particles.positions[offset + 2] = (random() - 0.5) * 0.65;
  particles.velocities[offset] = (random() - 0.5) * 0.35;
  particles.velocities[offset + 1] = 0.45 + random() * 0.95;
  particles.velocities[offset + 2] = (random() - 0.5) * 0.35;
  particles.ages[index] = 0;
  particles.lifetimes[index] = 2.2 + random() * 2.3;
  particles.mask[index] = 0;
}

export function stepParticleSimulation(
  particles: ParticleSimulationState,
  deltaSeconds: number,
  options: { gravity?: number; maskInfluence?: number; turbulence?: number } = {}
): void {
  const dt = Math.max(0, Math.min(0.05, Number.isFinite(deltaSeconds) ? deltaSeconds : 0));
  if (dt <= 0) return;
  const gravity = options.gravity ?? -0.24;
  const influence = clamp01(options.maskInfluence ?? 0.8);
  const turbulence = Math.max(0, options.turbulence ?? 0.08);
  particles.elapsed += dt;
  for (let index = 0; index < particles.mask.length; index++) {
    const offset = index * 3;
    const mask = clamp01(particles.mask[index]);
    const damping = Math.max(0.03, 1 - mask * influence * dt * 2.4);
    particles.velocities[offset] += Math.sin(particles.elapsed * 1.7 + index * 0.31) * turbulence * dt;
    particles.velocities[offset + 1] += gravity * dt * (1 - mask * influence * 0.65);
    particles.velocities[offset + 2] += Math.cos(particles.elapsed * 1.3 + index * 0.17) * turbulence * dt;
    particles.velocities[offset] *= damping;
    particles.velocities[offset + 1] *= damping;
    particles.velocities[offset + 2] *= damping;
    particles.positions[offset] += particles.velocities[offset] * dt;
    particles.positions[offset + 1] += particles.velocities[offset + 1] * dt;
    particles.positions[offset + 2] += particles.velocities[offset + 2] * dt;
    particles.ages[index] += dt;
    if (particles.ages[index] >= particles.lifetimes[index] || particles.positions[offset + 1] < -0.9 || particles.positions[offset + 1] > 1.25) {
      respawnParticle(particles, index);
    }
  }
}

export function createVolumeMaskGrid(
  dimensions: [number, number, number] = [14, 14, 14],
  extent = 1.6
): VolumeMaskGrid {
  const dims = dimensions.map((value) => Math.max(2, Math.min(64, Math.round(value)))) as [number, number, number];
  const [nx, ny, nz] = dims;
  const count = nx * ny * nz;
  const density = new Float32Array(count);
  const mask = new Float32Array(count);
  const voxelSize: [number, number, number] = [extent / (nx - 1), extent / (ny - 1), extent / (nz - 1)];
  const origin: [number, number, number] = [-extent / 2, -extent / 2, -extent / 2];
  for (let z = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const px = origin[0] + x * voxelSize[0];
        const py = origin[1] + y * voxelSize[1];
        const pz = origin[2] + z * voxelSize[2];
        const rise = clamp01((py + extent * 0.45) / (extent * 0.85));
        const spread = 0.16 + rise * 0.46;
        const radial = Math.hypot(px, pz);
        const plume = Math.exp(-(radial * radial) / (2 * spread * spread)) * Math.exp(-Math.max(0, py - 0.45) * 1.5);
        const wisp = valueNoise3d(px * 8, py * 7 + 3, pz * 8, 91) * 0.14;
        density[(z * ny + y) * nx + x] = clamp01(plume * 0.92 + wisp * plume);
      }
    }
  }
  return { dimensions: dims, origin, voxelSize, density, mask };
}

export function applyFieldStackToVolume(
  volume: VolumeMaskGrid,
  stack: FieldStack,
  combine: MaskCombineMode = 'replace'
): number {
  const [nx, ny, nz] = volume.dimensions;
  const expected = nx * ny * nz;
  if (volume.density.length !== expected || volume.mask.length !== expected) {
    throw new Error('Volume mask grid dimensions do not match its density and mask buffers.');
  }
  let changed = 0;
  for (let z = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const index = (z * ny + y) * nx + x;
        const point: [number, number, number] = [
          volume.origin[0] + x * volume.voxelSize[0],
          volume.origin[1] + y * volume.voxelSize[1],
          volume.origin[2] + z * volume.voxelSize[2],
        ];
        const sampled = evaluateFieldStackAtPosition(stack, point, {
          density: volume.density[index],
          xNormalized: nx > 1 ? x / (nx - 1) : 0,
          yNormalized: ny > 1 ? y / (ny - 1) : 0,
          zNormalized: nz > 1 ? z / (nz - 1) : 0,
        });
        const next = combineMaskValue(volume.mask[index], sampled, combine);
        if (Math.abs(next - volume.mask[index]) > 1e-6) changed++;
        volume.mask[index] = next;
      }
    }
  }
  return changed;
}

export function stepVolumeSimulation(
  volume: VolumeMaskGrid,
  deltaSeconds: number,
  options: { buoyancy?: number; decay?: number; diffusion?: number; maskInfluence?: number } = {}
): void {
  const [nx, ny, nz] = volume.dimensions;
  const expected = nx * ny * nz;
  if (volume.density.length !== expected) throw new Error('Volume simulation grid dimensions do not match its density buffer.');
  const dt = Math.max(0, Math.min(0.05, Number.isFinite(deltaSeconds) ? deltaSeconds : 0));
  if (dt <= 0) return;
  const buoyancy = Math.max(0, options.buoyancy ?? 1.1);
  const decay = Math.max(0, options.decay ?? 0.16);
  const diffusion = clamp01(options.diffusion ?? 0.18);
  const maskInfluence = clamp01(options.maskInfluence ?? 0.85);
  const source = volume.density.slice();
  const result = volume.density;
  const decayFactor = Math.exp(-decay * dt);
  const riseCells = buoyancy * dt / Math.max(0.001, volume.voxelSize[1]);
  const riseOffset = Math.min(1, riseCells);
  for (let z = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const index = (z * ny + y) * nx + x;
        const belowY = Math.max(0, y - 1);
        const below = source[(z * ny + belowY) * nx + x];
        const left = source[(z * ny + y) * nx + Math.max(0, x - 1)];
        const right = source[(z * ny + y) * nx + Math.min(nx - 1, x + 1)];
        const back = source[(Math.max(0, z - 1) * ny + y) * nx + x];
        const front = source[(Math.min(nz - 1, z + 1) * ny + y) * nx + x];
        const lateral = (left + right + back + front) * 0.25;
        const advected = source[index] * (1 - riseOffset) + below * riseOffset;
        const evolved = clamp01((advected * (1 - diffusion) + lateral * diffusion) * decayFactor);
        const activity = 1 - clamp01(volume.mask[index]) * maskInfluence;
        // A painted mask protects its voxels from density advection/diffusion/decay.
        result[index] = clamp01(source[index] + (evolved - source[index]) * activity);
      }
    }
  }
}


export function parseFieldStackPreset(input: unknown): FieldStack {
  if (!input || typeof input !== 'object') throw new Error('Field Stack preset must be a JSON object.');
  const root = input as Record<string, unknown>;
  if (!Array.isArray(root.layers) || root.layers.length > 128) {
    throw new Error('Field Stack preset must contain at most 128 layers.');
  }
  const shapes: FieldShape[] = ['sphere', 'linear', 'box', 'cylinder', 'cone', 'capsule', 'torus', 'noise', 'attribute'];
  const blends: FieldBlendMode[] = ['replace', 'add', 'subtract', 'multiply', 'max', 'min'];
  const falloffs: FieldFalloff[] = ['linear', 'smooth', 'smoother', 'constant'];
  const number = (value: unknown, fallback: number) =>
    typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  const vector3 = (value: unknown, label: string): [number, number, number] => {
    if (!Array.isArray(value) || value.length !== 3 || value.some((item) => typeof item !== 'number' || !Number.isFinite(item))) {
      throw new Error('Field Stack ' + label + ' must be a finite XYZ vector.');
    }
    return [value[0], value[1], value[2]];
  };
  const layers = root.layers.map((entry, index): FieldLayer => {
    if (!entry || typeof entry !== 'object') throw new Error('Field Stack layer ' + (index + 1) + ' is invalid.');
    const layer = entry as Record<string, unknown>;
    const shape = layer.shape as FieldShape;
    const blend = layer.blend as FieldBlendMode;
    const falloff = layer.falloff as FieldFalloff;
    if (!shapes.includes(shape)) throw new Error('Unsupported Field Stack shape in layer ' + (index + 1) + '.');
    if (!blends.includes(blend)) throw new Error('Unsupported Field Stack blend mode in layer ' + (index + 1) + '.');
    if (!falloffs.includes(falloff)) throw new Error('Unsupported Field Stack falloff in layer ' + (index + 1) + '.');
    if (typeof layer.id !== 'string' || !layer.id || typeof layer.name !== 'string' || !layer.name) {
      throw new Error('Each Field Stack layer needs a name and stable ID.');
    }
    return {
      id: layer.id,
      name: layer.name.slice(0, 120),
      enabled: typeof layer.enabled === 'boolean' ? layer.enabled : true,
      shape,
      blend,
      falloff,
      position: vector3(layer.position, 'position'),
      rotation: vector3(layer.rotation, 'rotation'),
      scale: vector3(layer.scale, 'scale').map((value) => Math.max(0.01, Math.abs(value))) as [number, number, number],
      strength: Math.max(0, Math.min(1, number(layer.strength, 1))),
      offset: Math.max(-1, Math.min(1, number(layer.offset, 0))),
      contrast: Math.max(0.01, Math.min(8, number(layer.contrast, 1))),
      noiseScale: Math.max(0.01, Math.min(64, number(layer.noiseScale, 4))),
      noiseSeed: Math.trunc(number(layer.noiseSeed, 17 + index)),
      sourceAttribute: typeof layer.sourceAttribute === 'string' ? layer.sourceAttribute.slice(0, 80) : 'density',
    };
  });
  return {
    layers,
    defaultValue: Math.max(0, Math.min(1, number(root.defaultValue, 0))),
    clampOutput: typeof root.clampOutput === 'boolean' ? root.clampOutput : true,
  };
}
