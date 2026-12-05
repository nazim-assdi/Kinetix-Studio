import * as THREE from 'three';

export type WebGpuSPHResult = {
  density: Float32Array;
  acceleration: Float32Array;
};

const SPH_DENSITY_WGSL = `
struct Params {
  count: u32,
  dt: f32,
  smoothingLength: f32,
  particleMass: f32,
  restDensity: f32,
  pressureStiffness: f32,
  viscosity: f32,
  gravity: f32,
  wind: f32,
  _pad0: f32,
  _pad1: f32,
  _pad2: f32,
};
@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> positions: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> densities: array<f32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let i = id.x;
  if (i >= params.count) { return; }
  let h = params.smoothingLength;
  let h2 = h * h;
  let poly6 = 315.0 / (64.0 * 3.14159265 * pow(h, 9.0));
  let initial = params.particleMass * poly6 * pow(h2 * 0.2, 3.0);
  let p = positions[i].xyz;
  var density = initial;
  for (var j = 0u; j < params.count; j = j + 1u) {
    let delta = p - positions[j].xyz;
    let r2 = dot(delta, delta);
    if (r2 < h2) {
      density += params.particleMass * poly6 * pow(max(0.0, h2 - r2), 3.0);
    }
  }
  densities[i] = max(params.restDensity * 0.2, density);
}
`;

const SPH_FORCE_WGSL = `
struct Params {
  count: u32,
  dt: f32,
  smoothingLength: f32,
  particleMass: f32,
  restDensity: f32,
  pressureStiffness: f32,
  viscosity: f32,
  gravity: f32,
  wind: f32,
  _pad0: f32,
  _pad1: f32,
  _pad2: f32,
};
@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> positions: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> velocities: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read> densities: array<f32>;
@group(0) @binding(4) var<storage, read_write> acceleration: array<vec4<f32>>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let i = id.x;
  if (i >= params.count) { return; }
  let h = params.smoothingLength;
  let spikyGrad = -45.0 / (3.14159265 * pow(h, 6.0));
  let viscosityLap = 45.0 / (3.14159265 * pow(h, 6.0));
  let rhoI = max(0.01, densities[i]);
  let pressureI = params.pressureStiffness * max(-0.15, rhoI - params.restDensity);
  let p = positions[i].xyz;
  let v = velocities[i].xyz;
  var a = vec3<f32>(params.wind * 0.015, -params.gravity, sin(f32(i) * 0.73) * params.wind * 0.004);
  for (var j = 0u; j < params.count; j = j + 1u) {
    if (j == i) { continue; }
    let delta = p - positions[j].xyz;
    let r2 = dot(delta, delta);
    let r = sqrt(max(0.0, r2));
    if (r <= 0.00001 || r >= h) { continue; }
    let rhoJ = max(0.01, densities[j]);
    let pressureJ = params.pressureStiffness * max(-0.15, rhoJ - params.restDensity);
    let pressure = -params.particleMass * (pressureI + pressureJ) / (2.0 * rhoJ);
    let grad = spikyGrad * pow(h - r, 2.0) / r;
    a += pressure * grad * delta / rhoI;
    let lap = viscosityLap * (h - r);
    let visc = params.viscosity * params.particleMass * lap / max(0.01, rhoJ * rhoI);
    a += visc * (velocities[j].xyz - v);
  }
  acceleration[i] = vec4<f32>(clamp(a, vec3<f32>(-80.0), vec3<f32>(80.0)), 0.0);
}
`;

/** WebGPU compute for SPH density, pressure and viscous acceleration. */
export class WebGpuSPHComputeBackend {
  private ready = true;
  private busy = false;
  private constructor(
    private readonly device: any,
    private readonly densityPipeline: any,
    private readonly forcePipeline: any,
    private readonly paramsBuffer: any,
    private readonly positionBuffer: any,
    private readonly velocityBuffer: any,
    private readonly densityBuffer: any,
    private readonly accelerationBuffer: any,
    private readonly readbackBuffer: any,
    private readonly densityGroup: any,
    private readonly forceGroup: any,
    private readonly count: number,
  ) {}

  static async create(count: number): Promise<WebGpuSPHComputeBackend | null> {
    if (typeof navigator === 'undefined') return null;
    const gpu = (navigator as unknown as { gpu?: { requestAdapter?: () => Promise<any> } }).gpu;
    if (!gpu?.requestAdapter) return null;
    let device: any = null;
    const usage = { MAP_READ: 0x0001, COPY_SRC: 0x0004, COPY_DST: 0x0008, UNIFORM: 0x0040, STORAGE: 0x0080 };
    try {
      const adapter = await gpu.requestAdapter();
      if (!adapter) return null;
      device = await adapter.requestDevice();
      const bytes4 = count * 16;
      const paramsBuffer = device.createBuffer({ size: 48, usage: usage.UNIFORM | usage.COPY_DST });
      const positionBuffer = device.createBuffer({ size: bytes4, usage: usage.STORAGE | usage.COPY_DST });
      const velocityBuffer = device.createBuffer({ size: bytes4, usage: usage.STORAGE | usage.COPY_DST });
      const densityBuffer = device.createBuffer({ size: count * 4, usage: usage.STORAGE | usage.COPY_SRC });
      const accelerationBuffer = device.createBuffer({ size: bytes4, usage: usage.STORAGE | usage.COPY_SRC });
      const readbackBuffer = device.createBuffer({ size: count * 20, usage: usage.MAP_READ | usage.COPY_DST });
      const densityModule = device.createShaderModule({ code: SPH_DENSITY_WGSL });
      const forceModule = device.createShaderModule({ code: SPH_FORCE_WGSL });
      const [densityInfo, forceInfo] = await Promise.all([
        densityModule.getCompilationInfo?.(), forceModule.getCompilationInfo?.(),
      ]);
      const compileErrors = [densityInfo, forceInfo].flatMap((info) => info?.messages ?? []).filter((item) => item.type === 'error');
      if (compileErrors.length) throw new Error(compileErrors.map((item) => item.message).join('\n'));
      const densityPipeline = device.createComputePipeline({ layout: 'auto', compute: { module: densityModule, entryPoint: 'main' } });
      const forcePipeline = device.createComputePipeline({ layout: 'auto', compute: { module: forceModule, entryPoint: 'main' } });
      const densityGroup = device.createBindGroup({
        layout: densityPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: paramsBuffer } },
          { binding: 1, resource: { buffer: positionBuffer } },
          { binding: 2, resource: { buffer: densityBuffer } },
        ],
      });
      const forceGroup = device.createBindGroup({
        layout: forcePipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: paramsBuffer } },
          { binding: 1, resource: { buffer: positionBuffer } },
          { binding: 2, resource: { buffer: velocityBuffer } },
          { binding: 3, resource: { buffer: densityBuffer } },
          { binding: 4, resource: { buffer: accelerationBuffer } },
        ],
      });
      const backend = new WebGpuSPHComputeBackend(
        device, densityPipeline, forcePipeline, paramsBuffer, positionBuffer, velocityBuffer,
        densityBuffer, accelerationBuffer, readbackBuffer, densityGroup, forceGroup, count,
      );
      void device.lost.then(() => { backend.ready = false; });
      return backend;
    } catch {
      device?.destroy();
      return null;
    }
  }

  get isReady(): boolean { return this.ready; }

  async compute(
    positionData: Float32Array,
    velocityData: Float32Array,
    dt: number,
    controls: { gravity: number; wind: number; stiffness: number; foam?: number },
  ): Promise<WebGpuSPHResult | null> {
    if (!this.ready || this.busy || positionData.length !== this.count * 3 || velocityData.length !== this.count * 3) return null;
    this.busy = true;
    try {
      const positions = new Float32Array(this.count * 4);
      const velocities = new Float32Array(this.count * 4);
      for (let i = 0; i < this.count; i++) {
        positions[i * 4] = positionData[i * 3];
        positions[i * 4 + 1] = positionData[i * 3 + 1];
        positions[i * 4 + 2] = positionData[i * 3 + 2];
        velocities[i * 4] = velocityData[i * 3];
        velocities[i * 4 + 1] = velocityData[i * 3 + 1];
        velocities[i * 4 + 2] = velocityData[i * 3 + 2];
      }
      const params = new ArrayBuffer(48);
      const view = new DataView(params);
      view.setUint32(0, this.count, true);
      view.setFloat32(4, THREE.MathUtils.clamp(dt, 0, 1 / 60), true);
      view.setFloat32(8, 0.34, true);
      view.setFloat32(12, 0.004, true);
      view.setFloat32(16, 3.2, true);
      view.setFloat32(20, THREE.MathUtils.clamp(controls.stiffness * 14, 2, 28), true);
      view.setFloat32(24, 0.24, true);
      view.setFloat32(28, THREE.MathUtils.clamp(controls.gravity, -30, 30), true);
      view.setFloat32(32, THREE.MathUtils.clamp(controls.wind, -20, 20), true);
      this.device.queue.writeBuffer(this.paramsBuffer, 0, params);
      this.device.queue.writeBuffer(this.positionBuffer, 0, positions);
      this.device.queue.writeBuffer(this.velocityBuffer, 0, velocities);
      const encoder = this.device.createCommandEncoder();
      const densityPass = encoder.beginComputePass();
      densityPass.setPipeline(this.densityPipeline);
      densityPass.setBindGroup(0, this.densityGroup);
      densityPass.dispatchWorkgroups(Math.ceil(this.count / 64));
      densityPass.end();
      const forcePass = encoder.beginComputePass();
      forcePass.setPipeline(this.forcePipeline);
      forcePass.setBindGroup(0, this.forceGroup);
      forcePass.dispatchWorkgroups(Math.ceil(this.count / 64));
      forcePass.end();
      encoder.copyBufferToBuffer(this.densityBuffer, 0, this.readbackBuffer, 0, this.count * 4);
      encoder.copyBufferToBuffer(this.accelerationBuffer, 0, this.readbackBuffer, this.count * 4, this.count * 16);
      this.device.queue.submit([encoder.finish()]);
      await this.readbackBuffer.mapAsync(1);
      try {
        const copy = this.readbackBuffer.getMappedRange().slice(0);
        const density = new Float32Array(copy, 0, this.count).slice();
        const acceleration = new Float32Array(copy, this.count * 4, this.count * 4).slice();
        return { density, acceleration };
      } finally {
        this.readbackBuffer.unmap();
      }
    } catch {
      this.ready = false;
      return null;
    } finally {
      this.busy = false;
    }
  }

  dispose(): void {
    if (!this.ready && !this.device) return;
    this.ready = false;
    for (const buffer of [
      this.paramsBuffer, this.positionBuffer, this.velocityBuffer,
      this.densityBuffer, this.accelerationBuffer, this.readbackBuffer,
    ]) {
      try { buffer.destroy(); } catch { /* Device may already be lost. */ }
    }
    try { this.device.destroy(); } catch { /* Device may already be lost. */ }
  }
}
