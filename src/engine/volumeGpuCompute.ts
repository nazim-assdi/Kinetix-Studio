import { createPyroVolumeGrid, type PyroVolumeGrid } from './volumePyro';

export interface VolumeGpuOptions {
  buoyancy: number;
  weight: number;
  cooling: number;
  dissipation: number;
  burnRate: number;
  ignitionTemperature: number;
  heatYield: number;
  sootYield: number;
  velocityDamping: number;
  vorticity: number;
  maskInfluence: number;
  pressureIterations: number;
  sourceRate: number;
}

const DEFAULT_OPTIONS: VolumeGpuOptions = {
  buoyancy: 2.2,
  weight: 0.35,
  cooling: 0.42,
  dissipation: 0.12,
  burnRate: 2.8,
  ignitionTemperature: 0.28,
  heatYield: 1.6,
  sootYield: 0.32,
  velocityDamping: 0.992,
  vorticity: 0.32,
  maskInfluence: 0.82,
  pressureIterations: 8,
  sourceRate: 0.45,
};

const SIMULATION_SHADER = `
struct Params {
  dims: vec4<u32>,
  sim0: vec4<f32>,
  sim1: vec4<f32>,
  sim2: vec4<f32>,
  sim3: vec4<f32>,
};

@group(0) @binding(0) var<storage, read> fieldsIn: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read> motionIn: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> maskIn: array<f32>;
@group(0) @binding(3) var<storage, read_write> fieldsOut: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read_write> motionOut: array<vec4<f32>>;
@group(0) @binding(5) var<uniform> params: Params;

fn linearIndex(x: i32, y: i32, z: i32) -> u32 {
  let nx = i32(params.dims.x);
  let ny = i32(params.dims.y);
  return u32((z * ny + y) * nx + x);
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) globalId: vec3<u32>) {
  let index = globalId.x;
  if (index >= params.dims.w) { return; }

  let nx = i32(params.dims.x);
  let ny = i32(params.dims.y);
  let nz = i32(params.dims.z);
  let x = i32(index % params.dims.x);
  let y = i32((index / params.dims.x) % params.dims.y);
  let z = i32(index / (params.dims.x * params.dims.y));

  let dt = params.sim0.x;
  let oldMotion = motionIn[index];
  let oldVelocity = oldMotion.xyz;
  let backX = clamp(i32(round(f32(x) - oldVelocity.x * dt * params.sim3.y)), 0, nx - 1);
  let backY = clamp(i32(round(f32(y) - oldVelocity.y * dt * params.sim3.z)), 0, ny - 1);
  let backZ = clamp(i32(round(f32(z) - oldVelocity.z * dt * params.sim3.w)), 0, nz - 1);
  let backIndex = linearIndex(backX, backY, backZ);
  let advected = fieldsIn[backIndex];

  let mask = clamp(maskIn[index], 0.0, 1.0);
  let activity = 1.0 - mask * clamp(params.sim2.y, 0.0, 1.0);
  let temperature = clamp(advected.y * exp(-params.sim0.w * dt * activity), 0.0, 1.0);
  let fuel = clamp(advected.z, 0.0, 1.0);
  let burn = select(0.0, min(fuel, max(0.0, temperature - params.sim1.z) * params.sim1.y * dt),
                   fuel > 0.0 && temperature > params.sim1.z);
  let source = f32(y) < max(2.0, f32(ny) * 0.1) &&
               distance(vec2<f32>(f32(x) / f32(nx) - 0.5, f32(z) / f32(nz) - 0.5), vec2<f32>(0.0)) < 0.11;
  let injectedFuel = select(0.0, params.sim2.z * dt, source) * activity;
  let injectedHeat = select(0.0, params.sim2.z * dt * 0.75, source) * activity;
  let nextFuel = clamp(advected.z - burn + injectedFuel, 0.0, 1.0);
  let nextTemperature = clamp(temperature + burn * params.sim1.w + injectedHeat, 0.0, 1.0);
  let nextFlame = clamp(max(advected.w * exp(-2.2 * dt), burn * 5.5), 0.0, 1.0);
  let nextDensity = clamp(advected.x * exp(-params.sim1.x * dt * activity) + burn * params.sim2.x, 0.0, 1.0);

  let local = vec3<f32>(
    sin(f32(y) * 0.11 * 3.1 + params.sim3.x) - cos(f32(z) * 0.11 * 2.7 - params.sim3.x),
    sin(f32(z) * 0.11 * 3.4 + params.sim3.x * 0.8) - cos(f32(x) * 0.11 * 2.9 + params.sim3.x),
    sin(f32(x) * 0.11 * 3.3 - params.sim3.x) - cos(f32(y) * 0.1 * 2.5 + params.sim3.x * 1.5)
  );
  let backVelocity = motionIn[backIndex].xyz;
  let velocityActivity = max(0.04, activity);
  let velocity = (backVelocity + local * params.sim3.x * dt +
    vec3<f32>(0.0, (nextTemperature * params.sim0.y - nextDensity * params.sim0.z) * dt, 0.0)) *
    params.sim2.w * velocityActivity;

  fieldsOut[index] = vec4<f32>(
    advected.x + (nextDensity - advected.x) * activity,
    nextTemperature,
    nextFuel,
    advected.w + (nextFlame - advected.w) * activity
  );
  motionOut[index] = vec4<f32>(velocity, mask);
}
`;

const DIVERGENCE_SHADER = `
struct Params {
  dims: vec4<u32>,
  sim0: vec4<f32>,
  sim1: vec4<f32>,
  sim2: vec4<f32>,
  sim3: vec4<f32>,
};
@group(0) @binding(0) var<storage, read> motion: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read_write> divergence: array<f32>;
@group(0) @binding(2) var<storage, read_write> pressure: array<f32>;
@group(0) @binding(3) var<uniform> params: Params;
fn at(x: i32, y: i32, z: i32) -> u32 {
  return u32((z * i32(params.dims.y) + y) * i32(params.dims.x) + x);
}
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) globalId: vec3<u32>) {
  let i = globalId.x;
  if (i >= params.dims.w) { return; }
  let nx = i32(params.dims.x); let ny = i32(params.dims.y); let nz = i32(params.dims.z);
  let x = i32(i % params.dims.x);
  let y = i32((i / params.dims.x) % params.dims.y);
  let z = i32(i / (params.dims.x * params.dims.y));
  pressure[i] = 0.0;
  if (x == 0 || y == 0 || z == 0 || x == nx - 1 || y == ny - 1 || z == nz - 1) {
    divergence[i] = 0.0;
    return;
  }
  let left = motion[at(x - 1, y, z)].x;
  let right = motion[at(x + 1, y, z)].x;
  let down = motion[at(x, y - 1, z)].y;
  let up = motion[at(x, y + 1, z)].y;
  let back = motion[at(x, y, z - 1)].z;
  let front = motion[at(x, y, z + 1)].z;
  divergence[i] =
    (right - left) * 0.5 * params.sim3.y +
    (up - down) * 0.5 * params.sim3.z +
    (front - back) * 0.5 * params.sim3.w;
}
`;

const PRESSURE_SHADER = `
struct Params {
  dims: vec4<u32>,
  sim0: vec4<f32>,
  sim1: vec4<f32>,
  sim2: vec4<f32>,
  sim3: vec4<f32>,
};
@group(0) @binding(0) var<storage, read> pressureIn: array<f32>;
@group(0) @binding(1) var<storage, read> divergence: array<f32>;
@group(0) @binding(2) var<storage, read_write> pressureOut: array<f32>;
@group(0) @binding(3) var<uniform> params: Params;
fn at(x: i32, y: i32, z: i32) -> u32 {
  return u32((z * i32(params.dims.y) + y) * i32(params.dims.x) + x);
}
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) globalId: vec3<u32>) {
  let i = globalId.x;
  if (i >= params.dims.w) { return; }
  let nx = i32(params.dims.x); let ny = i32(params.dims.y); let nz = i32(params.dims.z);
  let x = i32(i % params.dims.x);
  let y = i32((i / params.dims.x) % params.dims.y);
  let z = i32(i / (params.dims.x * params.dims.y));
  if (x == 0 || y == 0 || z == 0 || x == nx - 1 || y == ny - 1 || z == nz - 1) {
    pressureOut[i] = 0.0;
    return;
  }
  let ix = params.sim3.y * params.sim3.y;
  let iy = params.sim3.z * params.sim3.z;
  let iz = params.sim3.w * params.sim3.w;
  let neighbors =
    (pressureIn[at(x - 1, y, z)] + pressureIn[at(x + 1, y, z)]) * ix +
    (pressureIn[at(x, y - 1, z)] + pressureIn[at(x, y + 1, z)]) * iy +
    (pressureIn[at(x, y, z - 1)] + pressureIn[at(x, y, z + 1)]) * iz;
  pressureOut[i] = (neighbors - divergence[i]) / (2.0 * (ix + iy + iz));
}
`;

const PROJECT_SHADER = `
struct Params {
  dims: vec4<u32>,
  sim0: vec4<f32>,
  sim1: vec4<f32>,
  sim2: vec4<f32>,
  sim3: vec4<f32>,
};
@group(0) @binding(0) var<storage, read> motionIn: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read> pressure: array<f32>;
@group(0) @binding(2) var<storage, read_write> motionOut: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read> maskIn: array<f32>;
@group(0) @binding(4) var<uniform> params: Params;
fn at(x: i32, y: i32, z: i32) -> u32 {
  return u32((z * i32(params.dims.y) + y) * i32(params.dims.x) + x);
}
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) globalId: vec3<u32>) {
  let i = globalId.x;
  if (i >= params.dims.w) { return; }
  let nx = i32(params.dims.x); let ny = i32(params.dims.y); let nz = i32(params.dims.z);
  let x = i32(i % params.dims.x);
  let y = i32((i / params.dims.x) % params.dims.y);
  let z = i32(i / (params.dims.x * params.dims.y));
  let source = motionIn[i];
  if (x == 0 || y == 0 || z == 0 || x == nx - 1 || y == ny - 1 || z == nz - 1) {
    motionOut[i] = vec4<f32>(0.0, 0.0, 0.0, maskIn[i]);
    return;
  }
  let gx = (pressure[at(x + 1, y, z)] - pressure[at(x - 1, y, z)]) * 0.5 * params.sim3.y;
  let gy = (pressure[at(x, y + 1, z)] - pressure[at(x, y - 1, z)]) * 0.5 * params.sim3.z;
  let gz = (pressure[at(x, y, z + 1)] - pressure[at(x, y, z - 1)]) * 0.5 * params.sim3.w;
  let mask = clamp(maskIn[i], 0.0, 1.0);
  let activity = max(0.04, 1.0 - mask * clamp(params.sim2.y, 0.0, 1.0));
  let velocity = (source.xyz - vec3<f32>(gx, gy, gz) * params.sim0.x) * activity;
  motionOut[i] = vec4<f32>(velocity, mask);
}
`;

const PACK_SHADER = `
struct Params { dims: vec4<u32> };
@group(0) @binding(0) var<storage, read> fields: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read> motion: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> packed: array<u32>;
@group(0) @binding(3) var<uniform> params: Params;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) globalId: vec3<u32>) {
  let i = globalId.x;
  if (i >= params.dims.w) { return; }
  let field = fields[i];
  let mask = motion[i].w;
  packed[i] = pack4x8unorm(clamp(vec4<f32>(field.x, field.y, field.w, mask), vec4<f32>(0.0), vec4<f32>(1.0)));
}
`;

function createStorage(device: any, size: number, extraUsage = 0): any {
  const usage = (globalThis as any).GPUBufferUsage;
  return device.createBuffer({
    size: Math.max(4, Math.ceil(size / 4) * 4),
    usage: usage.STORAGE | usage.COPY_DST | usage.COPY_SRC | extraUsage,
  });
}

function createParamsBytes(grid: PyroVolumeGrid, deltaSeconds: number, options: VolumeGpuOptions): ArrayBuffer {
  const bytes = new ArrayBuffer(80);
  const u32 = new Uint32Array(bytes);
  const f32 = new Float32Array(bytes);
  const count = grid.dimensions[0] * grid.dimensions[1] * grid.dimensions[2];
  u32[0] = grid.dimensions[0];
  u32[1] = grid.dimensions[1];
  u32[2] = grid.dimensions[2];
  u32[3] = count;
  const dt = Math.max(0, Math.min(0.06, Number.isFinite(deltaSeconds) ? deltaSeconds : 0));
  f32[4] = dt;
  f32[5] = Math.max(0, options.buoyancy);
  f32[6] = Math.max(0, options.weight);
  f32[7] = Math.max(0, options.cooling);
  f32[8] = Math.max(0, options.dissipation);
  f32[9] = Math.max(0, options.burnRate);
  f32[10] = Math.min(1, Math.max(0, options.ignitionTemperature));
  f32[11] = Math.max(0, options.heatYield);
  f32[12] = Math.max(0, options.sootYield);
  f32[13] = Math.min(1, Math.max(0, options.maskInfluence));
  f32[14] = Math.max(0, options.sourceRate);
  f32[15] = Math.min(1, Math.max(0, options.velocityDamping));
  f32[16] = Math.max(0, options.vorticity);
  f32[17] = 1 / Math.max(1e-5, grid.voxelSize[0]);
  f32[18] = 1 / Math.max(1e-5, grid.voxelSize[1]);
  f32[19] = 1 / Math.max(1e-5, grid.voxelSize[2]);
  return bytes;
}

function packInitialState(grid: PyroVolumeGrid): { fields: Float32Array; motion: Float32Array } {
  const count = grid.density.length;
  const fields = new Float32Array(count * 4);
  const motion = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const f = i * 4;
    fields[f] = grid.density[i];
    fields[f + 1] = grid.temperature[i];
    fields[f + 2] = grid.fuel[i];
    fields[f + 3] = grid.flame[i];
    motion[f] = grid.velocityX[i];
    motion[f + 1] = grid.velocityY[i];
    motion[f + 2] = grid.velocityZ[i];
    motion[f + 3] = grid.mask[i];
  }
  return { fields, motion };
}

export function isVolumeGpuComputeAvailable(): boolean {
  if (typeof navigator === 'undefined') return false;
  return Boolean((navigator as Navigator & { gpu?: unknown }).gpu);
}

/** WebGPU compute solver. The existing WebGL ray marcher receives a compact GPU readback texture. */
export class VolumeGpuCompute {
  private readonly device: any;
  private readonly grid: PyroVolumeGrid;
  private readonly count: number;
  private readonly fieldsA: any;
  private readonly fieldsB: any;
  private readonly motionA: any;
  private readonly motionB: any;
  private readonly motionProjected: any;
  private readonly maskBuffer: any;
  private readonly divergenceBuffer: any;
  private readonly pressureA: any;
  private readonly pressureB: any;
  private readonly packedBuffer: any;
  private readonly readbackBuffer: any;
  private readonly paramsBuffer: any;
  private readonly simulationPipeline: any;
  private readonly divergencePipeline: any;
  private readonly pressurePipeline: any;
  private readonly projectionPipeline: any;
  private readonly packPipeline: any;
  private currentFields: any;
  private nextFields: any;
  private currentMotion: any;
  private scratchMotion: any;
  private projectedMotion: any;
  private destroyed = false;
  private busy = false;

  private constructor(device: any, grid: PyroVolumeGrid) {
    this.device = device;
    this.grid = grid;
    this.count = grid.dimensions[0] * grid.dimensions[1] * grid.dimensions[2];
    const stateBytes = this.count * 16;
    const scalarBytes = this.count * 4;
    this.fieldsA = createStorage(device, stateBytes);
    this.fieldsB = createStorage(device, stateBytes);
    this.motionA = createStorage(device, stateBytes);
    this.motionB = createStorage(device, stateBytes);
    this.motionProjected = createStorage(device, stateBytes);
    this.maskBuffer = createStorage(device, scalarBytes);
    this.divergenceBuffer = createStorage(device, scalarBytes);
    this.pressureA = createStorage(device, scalarBytes);
    this.pressureB = createStorage(device, scalarBytes);
    this.packedBuffer = createStorage(device, scalarBytes);
    const usage = (globalThis as any).GPUBufferUsage;
    const mapRead = (globalThis as any).GPUMapMode;
    this.readbackBuffer = device.createBuffer({
      size: scalarBytes,
      usage: usage.MAP_READ | usage.COPY_DST,
    });
    this.paramsBuffer = device.createBuffer({
      size: 80,
      usage: usage.UNIFORM | usage.COPY_DST,
    });

    const createPipeline = (code: string, label: string) => {
      const module = device.createShaderModule({ label, code });
      return device.createComputePipeline({ label, layout: 'auto', compute: { module, entryPoint: 'main' } });
    };
    this.simulationPipeline = createPipeline(SIMULATION_SHADER, 'Kinetix Pyro Advection and Reaction');
    this.divergencePipeline = createPipeline(DIVERGENCE_SHADER, 'Kinetix Pyro Divergence');
    this.pressurePipeline = createPipeline(PRESSURE_SHADER, 'Kinetix Pyro Pressure Projection');
    this.projectionPipeline = createPipeline(PROJECT_SHADER, 'Kinetix Pyro Velocity Projection');
    this.packPipeline = createPipeline(PACK_SHADER, 'Kinetix Pyro Volume Texture Packing');

    const initial = packInitialState(grid);
    device.queue.writeBuffer(this.fieldsA, 0, initial.fields);
    device.queue.writeBuffer(this.motionA, 0, initial.motion);
    device.queue.writeBuffer(this.maskBuffer, 0, grid.mask);
    this.currentFields = this.fieldsA;
    this.nextFields = this.fieldsB;
    this.currentMotion = this.motionA;
    this.scratchMotion = this.motionB;
    this.projectedMotion = this.motionProjected;
    void mapRead;
  }

  static async create(grid: PyroVolumeGrid): Promise<VolumeGpuCompute> {
    const gpu = (navigator as Navigator & { gpu?: any }).gpu;
    if (!gpu) throw new Error('WebGPU is not available in this desktop runtime.');
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw new Error('No compatible WebGPU adapter was found.');
    const device = await adapter.requestDevice({
      label: 'Kinetix Pyro Compute Device',
      requiredLimits: {
        maxStorageBufferBindingSize: Math.min(adapter.limits.maxStorageBufferBindingSize, 128 * 1024 * 1024),
      },
    });
    let validationScopeOpen = false;
    let solver: VolumeGpuCompute | null = null;
    try {
      device.pushErrorScope('validation');
      validationScopeOpen = true;
      solver = new VolumeGpuCompute(device, grid);
      const validationError = await device.popErrorScope();
      validationScopeOpen = false;
      if (validationError) {
        solver.dispose();
        throw new Error('WebGPU Pyro shader or pipeline validation failed: ' + validationError.message);
      }
      return solver;
    } catch (error) {
      if (validationScopeOpen) {
        try { await device.popErrorScope(); } catch { /* Ignore a secondary scope cleanup error. */ }
      }
      if (solver) solver.dispose();
      else device.destroy();
      throw error;
    }
  }

  get isBusy(): boolean { return this.busy; }

  async stepAndReadback(
    deltaSeconds: number,
    mask: Float32Array,
    overrides: Partial<VolumeGpuOptions> = {}
  ): Promise<Uint8Array> {
    if (this.destroyed) throw new Error('The GPU volume solver has been disposed.');
    if (this.busy) throw new Error('The GPU volume solver already has a frame in flight.');
    if (mask.length !== this.count) throw new Error('GPU volume mask dimensions changed unexpectedly.');
    this.busy = true;
    try {
      const options = { ...DEFAULT_OPTIONS, ...overrides };
      const params = createParamsBytes(this.grid, deltaSeconds, options);
      this.device.queue.writeBuffer(this.paramsBuffer, 0, params);
      this.device.queue.writeBuffer(this.maskBuffer, 0, mask);
      const encoder = this.device.createCommandEncoder({ label: 'Kinetix Pyro Compute Step' });
      const groups = Math.ceil(this.count / 64);
      const bind = (pipeline: any, resources: Array<[number, any]>) =>
        this.device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: resources.map(([binding, resource]) => ({ binding, resource: { buffer: resource } })),
        });
      const dispatch = (pipeline: any, group: any) => {
        const pass = encoder.beginComputePass();
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        pass.dispatchWorkgroups(groups);
        pass.end();
      };

      dispatch(this.simulationPipeline, bind(this.simulationPipeline, [
        [0, this.currentFields], [1, this.currentMotion], [2, this.maskBuffer],
        [3, this.nextFields], [4, this.scratchMotion], [5, this.paramsBuffer],
      ]));

      let pressureCurrent = this.pressureA;
      let pressureNext = this.pressureB;
      dispatch(this.divergencePipeline, bind(this.divergencePipeline, [
        [0, this.scratchMotion], [1, this.divergenceBuffer], [2, pressureCurrent], [3, this.paramsBuffer],
      ]));

      const iterations = Math.round(Math.max(2, Math.min(24, options.pressureIterations)));
      for (let iteration = 0; iteration < iterations; iteration++) {
        dispatch(this.pressurePipeline, bind(this.pressurePipeline, [
          [0, pressureCurrent], [1, this.divergenceBuffer], [2, pressureNext], [3, this.paramsBuffer],
        ]));
        const swap = pressureCurrent;
        pressureCurrent = pressureNext;
        pressureNext = swap;
      }

      dispatch(this.projectionPipeline, bind(this.projectionPipeline, [
        [0, this.scratchMotion], [1, pressureCurrent], [2, this.projectedMotion],
        [3, this.maskBuffer], [4, this.paramsBuffer],
      ]));

      this.currentFields = this.nextFields;
      this.nextFields = this.currentFields === this.fieldsA ? this.fieldsB : this.fieldsA;
      const previousMotion = this.currentMotion;
      this.currentMotion = this.projectedMotion;
      this.projectedMotion = this.scratchMotion;
      this.scratchMotion = previousMotion;

      dispatch(this.packPipeline, bind(this.packPipeline, [
        [0, this.currentFields], [1, this.currentMotion], [2, this.packedBuffer],
        [3, this.paramsBuffer],
      ]));
      encoder.copyBufferToBuffer(this.packedBuffer, 0, this.readbackBuffer, 0, this.count * 4);
      this.device.queue.submit([encoder.finish()]);
      await this.readbackBuffer.mapAsync((globalThis as any).GPUMapMode.READ);
      const bytes = new Uint8Array(this.readbackBuffer.getMappedRange()).slice();
      this.readbackBuffer.unmap();
      return bytes;
    } finally {
      this.busy = false;
    }
  }

  /** Copies the live GPU simulation state back to the CPU grid for cache export or recovery. */
  async syncToCpuGrid(): Promise<void> {
    if (this.destroyed) throw new Error('The GPU volume solver has been disposed.');
    if (this.busy) throw new Error('Wait for the current GPU volume frame before exporting a cache.');
    this.busy = true;
    const usage = (globalThis as any).GPUBufferUsage;
    const mapMode = (globalThis as any).GPUMapMode;
    const byteLength = this.count * 16;
    const fieldsReadback = this.device.createBuffer({
      size: byteLength,
      usage: usage.MAP_READ | usage.COPY_DST,
    });
    const motionReadback = this.device.createBuffer({
      size: byteLength,
      usage: usage.MAP_READ | usage.COPY_DST,
    });
    try {
      const encoder = this.device.createCommandEncoder({ label: 'Kinetix Pyro State Snapshot' });
      encoder.copyBufferToBuffer(this.currentFields, 0, fieldsReadback, 0, byteLength);
      encoder.copyBufferToBuffer(this.currentMotion, 0, motionReadback, 0, byteLength);
      this.device.queue.submit([encoder.finish()]);
      await Promise.all([fieldsReadback.mapAsync(mapMode.READ), motionReadback.mapAsync(mapMode.READ)]);
      const fields = new Float32Array(fieldsReadback.getMappedRange()).slice();
      const motion = new Float32Array(motionReadback.getMappedRange()).slice();
      fieldsReadback.unmap();
      motionReadback.unmap();
      for (let index = 0; index < this.count; index++) {
        const offset = index * 4;
        this.grid.density[index] = fields[offset];
        this.grid.temperature[index] = fields[offset + 1];
        this.grid.fuel[index] = fields[offset + 2];
        this.grid.flame[index] = fields[offset + 3];
        this.grid.velocityX[index] = motion[offset];
        this.grid.velocityY[index] = motion[offset + 1];
        this.grid.velocityZ[index] = motion[offset + 2];
        this.grid.mask[index] = motion[offset + 3];
        this.grid.active[index] = (
          this.grid.density[index] > 0.003 ||
          this.grid.temperature[index] > 0.006 ||
          this.grid.fuel[index] > 0.006 ||
          this.grid.flame[index] > 0.003
        ) ? 1 : 0;
      }
    } finally {
      try { fieldsReadback.unmap(); } catch { /* It may already be unmapped. */ }
      try { motionReadback.unmap(); } catch { /* It may already be unmapped. */ }
      fieldsReadback.destroy();
      motionReadback.destroy();
      this.busy = false;
    }
  }

  dispose(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    [
      this.fieldsA, this.fieldsB, this.motionA, this.motionB, this.motionProjected,
      this.maskBuffer, this.divergenceBuffer, this.pressureA, this.pressureB,
      this.packedBuffer, this.readbackBuffer, this.paramsBuffer,
    ].forEach((buffer) => {
      try { buffer.destroy(); } catch { /* Device may already be lost. */ }
    });
    try { this.device.destroy(); } catch { /* Device may already be lost. */ }
  }
}

export interface VolumeGpuHardwareQaResult {
  adapter: string;
  architecture: string;
  features: string[];
  limits: Record<string, number>;
  grid: [number, number, number];
  volume: PyroVolumeGrid;
  rgba: Uint8Array;
  outputBytes: number;
  activeVoxels: number;
  elapsedMs: number;
}

/** Runs a tiny real compute/readback pass on the user's current WebGPU adapter. */
export async function runVolumeGpuHardwareSelfTest(): Promise<VolumeGpuHardwareQaResult> {
  const gpuApi = (navigator as Navigator & { gpu?: any }).gpu;
  if (!gpuApi) throw new Error('This desktop runtime does not expose WebGPU. Enable a supported GPU/browser runtime before testing.');
  const adapter = await gpuApi.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('WebGPU could not find a compatible hardware adapter.');
  let adapterInfo: any = {};
  try {
    adapterInfo = typeof adapter.requestAdapterInfo === 'function'
      ? await adapter.requestAdapterInfo()
      : (adapter.info ?? {});
  } catch { /* Adapter info is optional and may be privacy-filtered. */ }

  const rawLimits = adapter.limits ?? {};
  const limitNames = [
    'maxBufferSize', 'maxStorageBufferBindingSize', 'maxComputeInvocationsPerWorkgroup',
    'maxComputeWorkgroupSizeX', 'maxComputeWorkgroupsPerDimension', 'maxTextureDimension3D',
  ];
  const limits = Object.fromEntries(limitNames.flatMap((key) => {
    const value = rawLimits[key];
    return typeof value === 'number' && Number.isFinite(value) ? [[key, value]] : [];
  }));
  const features = Array.from(adapter.features ?? []).map((feature: unknown) => String(feature)).sort();
  const grid = createPyroVolumeGrid([16, 24, 16], 2.4);
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const solver = await VolumeGpuCompute.create(grid);
  try {
    const rgba = await solver.stepAndReadback(1 / 60, grid.mask, {
      ...DEFAULT_OPTIONS,
      pressureIterations: 4,
    });
    if (rgba.length !== grid.density.length * 4) {
      throw new Error('WebGPU returned an unexpected packed volume size.');
    }
    await solver.syncToCpuGrid();
    const activeVoxels = grid.active.reduce((sum, value) => sum + (value ? 1 : 0), 0);
    const hasFiniteState = grid.density.every(Number.isFinite) &&
      grid.temperature.every(Number.isFinite) && grid.velocityY.every(Number.isFinite);
    if (!hasFiniteState || activeVoxels === 0 || !rgba.some((value) => value > 0)) {
      throw new Error('WebGPU completed a dispatch but the returned simulation state failed validation.');
    }
    const ended = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const adapterLabel = [adapterInfo.description, adapterInfo.device, adapterInfo.vendor]
      .filter((value) => typeof value === 'string' && value.trim())
      .join(' · ') || 'WebGPU adapter (details unavailable)';
    return {
      adapter: adapterLabel.slice(0, 240),
      architecture: typeof adapterInfo.architecture === 'string' ? adapterInfo.architecture.slice(0, 120) : 'Unknown',
      features,
      limits,
      grid: [16, 24, 16],
      volume: grid,
      rgba: rgba.slice(),
      outputBytes: rgba.byteLength,
      activeVoxels,
      elapsedMs: Math.max(0, ended - started),
    };
  } finally {
    solver.dispose();
  }
}

export const VOLUME_GPU_DEFAULT_OPTIONS = DEFAULT_OPTIONS;
