type Gpu3dBuffer = { destroy(): void };
type Gpu3dTexture = { createView(): unknown; destroy(): void };
interface Gpu3dPass {
  setPipeline(pipeline: unknown): void;
  setBindGroup(index: number, group: unknown): void;
  setVertexBuffer(slot: number, buffer: Gpu3dBuffer): void;
  draw(vertexCount: number): void;
  end(): void;
}
interface Gpu3dDevice {
  queue: { writeBuffer(buffer: Gpu3dBuffer, offset: number, data: Float32Array | Uint8Array): void; submit(commands: unknown[]): void };
  createBuffer(options: Record<string, unknown>): Gpu3dBuffer;
  createTexture(options: Record<string, unknown>): Gpu3dTexture;
  createSampler(options: Record<string, unknown>): unknown;
  createShaderModule(options: { code: string }): unknown;
  createRenderPipeline(options: Record<string, unknown>): unknown;
  createBindGroup(options: Record<string, unknown>): unknown;
  createCommandEncoder(): {
    beginRenderPass(options: Record<string, unknown>): Gpu3dPass;
    finish(): unknown;
  };
}
interface Gpu3dContext {
  configure(options: { device: Gpu3dDevice; format: string; alphaMode?: string }): void;
  getCurrentTexture(): Gpu3dTexture;
}
interface Gpu3dAdapter { requestDevice(): Promise<Gpu3dDevice> }
interface Gpu3dApi {
  requestAdapter(options?: { powerPreference?: 'high-performance' }): Promise<Gpu3dAdapter | null>;
  getPreferredCanvasFormat(): string;
}
export interface GpuMeshData {
  id: string;
  /** Interleaved world-space xyz position, xyz normal, rgba color. Ten float values per vertex. */
  vertices: Float32Array;
  vertexCount: number;
}
export interface Gpu3dScene {
  viewProjection: Float32Array;
  lightViewProjection: Float32Array;
  lightDirection: [number, number, number];
  lightColor?: [number, number, number];
  ambient?: number;
}

const SCENE_UNIFORMS = `
struct Scene {
  viewProjection: mat4x4<f32>,
  lightViewProjection: mat4x4<f32>,
  lightDirection: vec4<f32>,
  lightColor: vec4<f32>,
  ambient: vec4<f32>,
};
@group(0) @binding(0) var<uniform> scene: Scene;
`;
const SHADOW_SHADER = SCENE_UNIFORMS + `
@vertex fn shadowVertex(@location(0) position: vec3<f32>) -> @builtin(position) vec4<f32> {
  return scene.lightViewProjection * vec4<f32>(position, 1.0);
}
`;
const LIT_SHADER = SCENE_UNIFORMS + `
@group(0) @binding(1) var shadowMap: texture_depth_2d;
@group(0) @binding(2) var shadowSampler: sampler_comparison;
struct VertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) normal: vec3<f32>,
  @location(1) color: vec4<f32>,
  @location(2) lightPosition: vec4<f32>,
};
@vertex fn litVertex(
  @location(0) position: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) color: vec4<f32>
) -> VertexOutput {
  var output: VertexOutput;
  let world = vec4<f32>(position, 1.0);
  output.position = scene.viewProjection * world;
  output.lightPosition = scene.lightViewProjection * world;
  output.normal = normalize(normal);
  output.color = color;
  return output;
}
fn shadowVisibility(position: vec4<f32>) -> f32 {
  let projected = position.xyz / max(0.0001, position.w);
  let uv = vec2<f32>(projected.x * 0.5 + 0.5, 0.5 - projected.y * 0.5);
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0 || projected.z > 1.0) {
    return 1.0;
  }
  let dimensions = vec2<f32>(textureDimensions(shadowMap));
  let texel = 1.0 / dimensions;
  var visibility = 0.0;
  for (var y = -1; y <= 1; y = y + 1) {
    for (var x = -1; x <= 1; x = x + 1) {
      visibility += textureSampleCompare(
        shadowMap,
        shadowSampler,
        uv + vec2<f32>(f32(x), f32(y)) * texel,
        projected.z - 0.0015
      );
    }
  }
  return visibility / 9.0;
}
@fragment fn litFragment(input: VertexOutput) -> @location(0) vec4<f32> {
  let normal = normalize(input.normal);
  let light = normalize(-scene.lightDirection.xyz);
  let diffuse = max(0.0, dot(normal, light));
  let visibility = shadowVisibility(input.lightPosition);
  let lighting = scene.ambient.x + diffuse * visibility;
  return vec4<f32>(input.color.rgb * scene.lightColor.rgb * lighting, input.color.a);
}
`;

export class WebGpu3dRasterizer {
  private device: Gpu3dDevice | null = null;
  private context: Gpu3dContext | null = null;
  private shadowPipeline: unknown;
  private litPipeline: unknown;
  private uniformBuffer: Gpu3dBuffer | null = null;
  private shadowTexture: Gpu3dTexture | null = null;
  private depthTexture: Gpu3dTexture | null = null;
  private sampler: unknown;
  private shadowBindGroup: unknown;
  private litBindGroup: unknown;
  private readonly buffers = new Map<string, { buffer: Gpu3dBuffer; count: number; source: Float32Array }>();
  private width = 0;
  private height = 0;
  private disposed = false;

  async initialize(canvas: HTMLCanvasElement): Promise<boolean> {
    if (this.disposed) return false;
    const gpu = (navigator as Navigator & { gpu?: Gpu3dApi }).gpu;
    if (!gpu) return false;
    const context = (canvas as HTMLCanvasElement & { getContext(type: string): unknown }).getContext('webgpu') as Gpu3dContext | null;
    if (!context) return false;
    try {
      const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (!adapter || this.disposed) return false;
      const device = (await adapter.requestDevice()) as unknown as Gpu3dDevice;
      const format = gpu.getPreferredCanvasFormat();
      const shadowModule = device.createShaderModule({ code: SHADOW_SHADER });
      const litModule = device.createShaderModule({ code: LIT_SHADER });
      this.shadowPipeline = device.createRenderPipeline({
        layout: 'auto',
        vertex: {
          module: shadowModule,
          entryPoint: 'shadowVertex',
          buffers: [{ arrayStride: 40, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] }],
        },
        primitive: { topology: 'triangle-list', cullMode: 'back' },
        depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
      });
      this.litPipeline = device.createRenderPipeline({
        layout: 'auto',
        vertex: {
          module: litModule,
          entryPoint: 'litVertex',
          buffers: [{
            arrayStride: 40,
            attributes: [
              { shaderLocation: 0, offset: 0, format: 'float32x3' },
              { shaderLocation: 1, offset: 12, format: 'float32x3' },
              { shaderLocation: 2, offset: 24, format: 'float32x4' },
            ],
          }],
        },
        fragment: { module: litModule, entryPoint: 'litFragment', targets: [{ format }] },
        primitive: { topology: 'triangle-list', cullMode: 'back' },
        depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
      });
      this.uniformBuffer = device.createBuffer({ size: 176, usage: 0x40 | 0x08 });
      this.sampler = device.createSampler({ compare: 'less-equal', magFilter: 'linear', minFilter: 'linear' });
      this.device = device;
      this.context = context;
      context.configure({ device, format, alphaMode: 'premultiplied' });
      this.ensureShadowResources();
      return true;
    } catch {
      this.dispose();
      return false;
    }
  }

  private ensureShadowResources(): void {
    if (!this.device || this.shadowTexture) return;
    this.shadowTexture = this.device.createTexture({
      size: { width: 2048, height: 2048, depthOrArrayLayers: 1 },
      format: 'depth32float',
      usage: 0x10 | 0x04,
    });
    this.shadowBindGroup = this.device.createBindGroup({
      layout: (this.shadowPipeline as { getBindGroupLayout(index: number): unknown }).getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: this.uniformBuffer } }],
    });
    this.litBindGroup = this.device.createBindGroup({
      layout: (this.litPipeline as { getBindGroupLayout(index: number): unknown }).getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.uniformBuffer } },
        { binding: 1, resource: this.shadowTexture.createView() },
        { binding: 2, resource: this.sampler },
      ],
    });
  }

  private ensureDepth(width: number, height: number): void {
    if (!this.device) return;
    if (this.depthTexture && this.width === width && this.height === height) return;
    this.depthTexture?.destroy();
    this.depthTexture = this.device.createTexture({
      size: { width, height, depthOrArrayLayers: 1 },
      format: 'depth32float',
      usage: 0x10,
    });
    this.width = width;
    this.height = height;
  }

  private ensureMesh(mesh: GpuMeshData): Gpu3dBuffer | null {
    if (!this.device || mesh.vertexCount < 1 || mesh.vertices.length !== mesh.vertexCount * 10) return null;
    const previous = this.buffers.get(mesh.id);
    if (previous && previous.count === mesh.vertexCount && previous.source === mesh.vertices) return previous.buffer;
    previous?.buffer.destroy();
    const buffer = this.device.createBuffer({
      size: mesh.vertices.byteLength,
      usage: 0x20 | 0x08,
    });
    this.device.queue.writeBuffer(buffer, 0, mesh.vertices);
    this.buffers.set(mesh.id, { buffer, count: mesh.vertexCount, source: mesh.vertices });
    return buffer;
  }

  render(canvas: HTMLCanvasElement, scene: Gpu3dScene, meshes: GpuMeshData[]): boolean {
    if (this.disposed || !this.device || !this.context || !this.uniformBuffer || !this.shadowTexture) return false;
    const width = canvas.width;
    const height = canvas.height;
    if (width < 1 || height < 1 || scene.viewProjection.length !== 16 || scene.lightViewProjection.length !== 16) return false;
    this.ensureDepth(width, height);
    const depthTexture = this.depthTexture;
    if (!depthTexture) return false;
    const uniforms = new Float32Array(44);
    uniforms.set(scene.viewProjection, 0);
    uniforms.set(scene.lightViewProjection, 16);
    uniforms.set([scene.lightDirection[0], scene.lightDirection[1], scene.lightDirection[2], 0], 32);
    uniforms.set([...(scene.lightColor ?? [1, 1, 1]), 1], 36);
    uniforms.set([scene.ambient ?? 0.18, 0, 0, 0], 40);
    this.device.queue.writeBuffer(this.uniformBuffer, 0, uniforms);

    const validMeshes = meshes
      .map((mesh) => ({ mesh, buffer: this.ensureMesh(mesh) }))
      .filter((entry): entry is { mesh: GpuMeshData; buffer: Gpu3dBuffer } => Boolean(entry.buffer));
    const encoder = this.device.createCommandEncoder();
    const shadowPass = encoder.beginRenderPass({
      colorAttachments: [],
      depthStencilAttachment: {
        view: this.shadowTexture.createView(),
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    });
    shadowPass.setPipeline(this.shadowPipeline);
    shadowPass.setBindGroup(0, this.shadowBindGroup);
    for (const item of validMeshes) {
      shadowPass.setVertexBuffer(0, item.buffer);
      shadowPass.draw(item.mesh.vertexCount);
    }
    shadowPass.end();

    const mainPass = encoder.beginRenderPass({
      colorAttachments: [{
        view: this.context.getCurrentTexture().createView(),
        clearValue: { r: 0.035, g: 0.04, b: 0.05, a: 1 },
        loadOp: 'clear',
        storeOp: 'store',
      }],
      depthStencilAttachment: {
        view: depthTexture.createView(),
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    });
    mainPass.setPipeline(this.litPipeline);
    mainPass.setBindGroup(0, this.litBindGroup);
    for (const item of validMeshes) {
      mainPass.setVertexBuffer(0, item.buffer);
      mainPass.draw(item.mesh.vertexCount);
    }
    mainPass.end();
    this.device.queue.submit([encoder.finish()]);
    return true;
  }

  removeMesh(id: string): void {
    const item = this.buffers.get(id);
    item?.buffer.destroy();
    this.buffers.delete(id);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.buffers.forEach((item) => item.buffer.destroy());
    this.buffers.clear();
    this.uniformBuffer?.destroy();
    this.shadowTexture?.destroy();
    this.depthTexture?.destroy();
    this.uniformBuffer = null;
    this.shadowTexture = null;
    this.depthTexture = null;
    this.device = null;
    this.context = null;
  }
}
