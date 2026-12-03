export type WebGpuPresentationStatus = 'initializing' | 'ready' | 'unavailable';

type GpuCanvasContext = {
  configure(options: { device: GpuDevice; format: string; alphaMode?: 'opaque' | 'premultiplied' }): void;
  getCurrentTexture(): GpuTexture;
};
type GpuTexture = {
  createView(): unknown;
  destroy(): void;
};
type GpuDevice = {
  queue: {
    copyExternalImageToTexture(source: { source: HTMLCanvasElement }, destination: { texture: GpuTexture }, size: { width: number; height: number }): void;
    submit(commands: unknown[]): void;
  };
  createTexture(options: { size: { width: number; height: number; depthOrArrayLayers: number }; format: string; usage: number }): GpuTexture;
  createSampler(options: { magFilter: 'linear'; minFilter: 'linear' }): unknown;
  createShaderModule(options: { code: string }): unknown;
  createRenderPipeline(options: Record<string, unknown>): { getBindGroupLayout(index: number): unknown };
  createBindGroup(options: Record<string, unknown>): unknown;
  createCommandEncoder(): {
    beginRenderPass(options: Record<string, unknown>): {
      setPipeline(pipeline: unknown): void;
      setBindGroup(index: number, group: unknown): void;
      draw(vertexCount: number): void;
      end(): void;
    };
    finish(): unknown;
  };
  lost: Promise<{ message?: string }>;
  limits: { maxTextureDimension2D: number };
};
type GpuAdapter = { requestDevice(): Promise<GpuDevice> };
type WebGpuApi = {
  requestAdapter(options?: { powerPreference?: 'low-power' | 'high-performance' }): Promise<GpuAdapter | null>;
  getPreferredCanvasFormat(): string;
};

interface SharedGpuRuntime {
  device: GpuDevice;
  format: string;
  sampler: unknown;
  pipeline: { getBindGroupLayout(index: number): unknown };
}

const SHADER = [
  '@group(0) @binding(0) var sourceTexture: texture_2d<f32>;',
  '@group(0) @binding(1) var sourceSampler: sampler;',
  'struct VertexOutput { @builtin(position) position: vec4<f32>, @location(0) uv: vec2<f32> };',
  '@vertex fn vertexMain(@builtin(vertex_index) index: u32) -> VertexOutput {',
  '  var positions = array<vec2<f32>, 6>(',
  '    vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(-1.0, 1.0),',
  '    vec2<f32>(-1.0, 1.0), vec2<f32>(1.0, -1.0), vec2<f32>(1.0, 1.0)',
  '  );',
  '  var uvs = array<vec2<f32>, 6>(',
  '    vec2<f32>(0.0, 1.0), vec2<f32>(1.0, 1.0), vec2<f32>(0.0, 0.0),',
  '    vec2<f32>(0.0, 0.0), vec2<f32>(1.0, 1.0), vec2<f32>(1.0, 0.0)',
  '  );',
  '  var output: VertexOutput;',
  '  output.position = vec4<f32>(positions[index], 0.0, 1.0);',
  '  output.uv = uvs[index];',
  '  return output;',
  '}',
  '@fragment fn fragmentMain(input: VertexOutput) -> @location(0) vec4<f32> {',
  '  return textureSample(sourceTexture, sourceSampler, input.uv);',
  '}',
].join(' ');

let runtimePromise: Promise<SharedGpuRuntime | null> | null = null;
const lossListeners = new Set<() => void>();

async function getSharedRuntime(): Promise<SharedGpuRuntime | null> {
  if (runtimePromise) return runtimePromise;
  runtimePromise = (async () => {
    const gpu = (navigator as Navigator & { gpu?: WebGpuApi }).gpu;
    if (!gpu) return null;
    try {
      const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (!adapter) return null;
      const device = (await adapter.requestDevice()) as unknown as GpuDevice;
      const format = gpu.getPreferredCanvasFormat();
      const module = device.createShaderModule({ code: SHADER });
      const pipeline = device.createRenderPipeline({
        layout: 'auto',
        vertex: { module, entryPoint: 'vertexMain' },
        fragment: { module, entryPoint: 'fragmentMain', targets: [{ format }] },
        primitive: { topology: 'triangle-list' },
      });
      const runtime: SharedGpuRuntime = {
        device,
        format,
        pipeline,
        sampler: device.createSampler({ magFilter: 'linear', minFilter: 'linear' }),
      };
      void device.lost.then(() => {
        runtimePromise = null;
        lossListeners.forEach((listener) => listener());
      });
      return runtime;
    } catch {
      runtimePromise = null;
      return null;
    }
  })();
  return runtimePromise;
}

/** Presents an already-rendered composition frame through a WebGPU surface. */
export class WebGpuCanvasPresenter {
  private context: GpuCanvasContext | null = null;
  private runtime: SharedGpuRuntime | null = null;
  private sourceTexture: GpuTexture | null = null;
  private bindGroup: unknown = null;
  private textureWidth = 0;
  private textureHeight = 0;
  private target: HTMLCanvasElement | null = null;
  private disposed = false;

  private readonly onLost = () => {
    this.runtime = null;
    this.sourceTexture = null;
    this.bindGroup = null;
    this.textureWidth = 0;
    this.textureHeight = 0;
    this.onUnavailable?.();
  };

  constructor(private readonly onUnavailable?: () => void) {}

  async initialize(target: HTMLCanvasElement): Promise<boolean> {
    this.target = target;
    if (this.disposed) return false;
    const context = (target as HTMLCanvasElement & { getContext(type: string): unknown }).getContext('webgpu') as GpuCanvasContext | null;
    if (!context) return false;
    const runtime = await getSharedRuntime();
    if (!runtime || this.disposed) return false;
    this.context = context;
    this.runtime = runtime;
    this.context.configure({ device: runtime.device, format: runtime.format, alphaMode: 'premultiplied' });
    lossListeners.add(this.onLost);
    return true;
  }

  get isReady(): boolean {
    return !this.disposed && Boolean(this.runtime && this.context);
  }

  present(source: HTMLCanvasElement): boolean {
    const runtime = this.runtime;
    const context = this.context;
    if (this.disposed || !runtime || !context || source.width < 1 || source.height < 1) return false;
    const { device } = runtime;
    if (source.width > device.limits.maxTextureDimension2D || source.height > device.limits.maxTextureDimension2D) return false;
    const target = this.target;
    if (!target) return false;
    if (target.width !== source.width) target.width = source.width;
    if (target.height !== source.height) target.height = source.height;

    if (!this.sourceTexture || this.textureWidth !== source.width || this.textureHeight !== source.height) {
      this.sourceTexture?.destroy();
      this.sourceTexture = device.createTexture({
        size: { width: source.width, height: source.height, depthOrArrayLayers: 1 },
        format: 'rgba8unorm',
        usage: 0x02 | 0x04, // COPY_DST | TEXTURE_BINDING
      });
      this.textureWidth = source.width;
      this.textureHeight = source.height;
      this.bindGroup = device.createBindGroup({
        layout: runtime.pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: this.sourceTexture.createView() },
          { binding: 1, resource: runtime.sampler },
        ],
      });
    }

    device.queue.copyExternalImageToTexture(
      { source },
      { texture: this.sourceTexture },
      { width: source.width, height: source.height },
    );
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [{
        view: context.getCurrentTexture().createView(),
        clearValue: { r: 0, g: 0, b: 0, a: 0 },
        loadOp: 'clear',
        storeOp: 'store',
      }],
    });
    pass.setPipeline(runtime.pipeline);
    pass.setBindGroup(0, this.bindGroup);
    pass.draw(6);
    pass.end();
    device.queue.submit([encoder.finish()]);
    return true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    lossListeners.delete(this.onLost);
    this.sourceTexture?.destroy();
    this.sourceTexture = null;
    this.bindGroup = null;
    this.context = null;
    this.runtime = null;
    this.target = null;
  }
}

export function isWebGpuPresentationSupported(): boolean {
  return typeof navigator !== 'undefined' && Boolean((navigator as Navigator & { gpu?: WebGpuApi }).gpu);
}
