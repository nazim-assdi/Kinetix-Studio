type GpuTextureLike = {
  createView(): unknown;
  destroy(): void;
};
type GpuBufferLike = { destroy(): void };
interface GpuCompositorDevice {
  queue: {
    copyExternalImageToTexture(source: { source: CanvasImageSource }, destination: { texture: GpuTextureLike }, size: { width: number; height: number }): void;
    writeBuffer(buffer: GpuBufferLike, offset: number, data: Float32Array): void;
    writeTexture(destination: { texture: GpuTextureLike }, data: Uint8Array, dataLayout: { bytesPerRow: number }, size: { width: number; height: number; depthOrArrayLayers: number }): void;
    submit(commands: unknown[]): void;
  };
  createTexture(options: Record<string, unknown>): GpuTextureLike;
  createSampler(options: Record<string, unknown>): unknown;
  createShaderModule(options: { code: string }): unknown;
  createRenderPipeline(options: Record<string, unknown>): { getBindGroupLayout(index: number): unknown };
  createBindGroup(options: Record<string, unknown>): unknown;
  createBuffer(options: Record<string, unknown>): GpuBufferLike;
  createCommandEncoder(): {
    beginRenderPass(options: Record<string, unknown>): {
      setPipeline(pipeline: unknown): void;
      setBindGroup(index: number, group: unknown): void;
      draw(vertexCount: number): void;
      end(): void;
    };
    finish(): unknown;
  };
  limits: { maxTextureDimension2D: number };
}
interface GpuCompositorAdapter { requestDevice(): Promise<GpuCompositorDevice> }
interface GpuCompositorApi {
  requestAdapter(options?: { powerPreference?: 'high-performance' }): Promise<GpuCompositorAdapter | null>;
  getPreferredCanvasFormat(): string;
}
interface GpuCompositorContext {
  configure(options: { device: GpuCompositorDevice; format: string; alphaMode?: string }): void;
  getCurrentTexture(): GpuTextureLike;
}

export interface GpuLayerEffects {
  exposure?: number;
  contrast?: number;
  saturation?: number;
  opacity?: number;
  chromaKeyColor?: [number, number, number];
  chromaKeyThreshold?: number;
  chromaKeySoftness?: number;
  invertMatte?: boolean;
}
export interface GpuCompositeLayer {
  source: CanvasImageSource;
  matte?: CanvasImageSource;
  effects?: GpuLayerEffects;
}

const COMPOSITOR_SHADER = `
struct VertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
};
struct Params {
  grade: vec4<f32>,
  key: vec4<f32>,
  mask: vec4<f32>,
};
@group(0) @binding(0) var sourceTexture: texture_2d<f32>;
@group(0) @binding(1) var matteTexture: texture_2d<f32>;
@group(0) @binding(2) var linearSampler: sampler;
@group(0) @binding(3) var<uniform> params: Params;

@vertex fn vertexMain(@builtin(vertex_index) index: u32) -> VertexOutput {
  var positions = array<vec2<f32>, 6>(
    vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(-1.0, 1.0),
    vec2<f32>(-1.0, 1.0), vec2<f32>(1.0, -1.0), vec2<f32>(1.0, 1.0)
  );
  var uvs = array<vec2<f32>, 6>(
    vec2<f32>(0.0, 1.0), vec2<f32>(1.0, 1.0), vec2<f32>(0.0, 0.0),
    vec2<f32>(0.0, 0.0), vec2<f32>(1.0, 1.0), vec2<f32>(1.0, 0.0)
  );
  var output: VertexOutput;
  output.position = vec4<f32>(positions[index], 0.0, 1.0);
  output.uv = uvs[index];
  return output;
}

@fragment fn fragmentMain(input: VertexOutput) -> @location(0) vec4<f32> {
  var color = textureSample(sourceTexture, linearSampler, input.uv);
  color.rgb *= exp2(clamp(params.grade.x, -8.0, 8.0));
  color.rgb = (color.rgb - vec3<f32>(0.5)) * max(0.0, params.grade.y) + vec3<f32>(0.5);
  let luma = dot(color.rgb, vec3<f32>(0.2126, 0.7152, 0.0722));
  color.rgb = mix(vec3<f32>(luma), color.rgb, max(0.0, params.grade.z));
  let matteSample = textureSample(matteTexture, linearSampler, input.uv).r;
  let matteAlpha = select(matteSample, 1.0 - matteSample, params.mask.w > 0.5);
  let keyDistance = distance(color.rgb, params.key.rgb);
  let keyAlpha = select(1.0, smoothstep(params.mask.x, params.mask.x + max(0.0001, params.mask.y), keyDistance), params.mask.z > 0.5);
  color.a *= clamp(params.grade.w, 0.0, 1.0) * matteAlpha * keyAlpha;
  return color;
}
`;

export class WebGpuCompositor {
  private device: GpuCompositorDevice | null = null;
  private context: GpuCompositorContext | null = null;
  private pipeline: { getBindGroupLayout(index: number): unknown } | null = null;
  private sampler: unknown;
  private uniformBuffer: GpuBufferLike | null = null;
  private sourceTexture: GpuTextureLike | null = null;
  private matteTexture: GpuTextureLike | null = null;
  private width = 0;
  private height = 0;
  private matteWidth = 0;
  private matteHeight = 0;
  private whiteMatte: GpuTextureLike | null = null;
  private disposed = false;

  async initialize(canvas: HTMLCanvasElement): Promise<boolean> {
    if (this.disposed) return false;
    const gpu = (navigator as Navigator & { gpu?: GpuCompositorApi }).gpu;
    if (!gpu) return false;
    const context = (canvas as HTMLCanvasElement & { getContext(type: string): unknown }).getContext('webgpu') as GpuCompositorContext | null;
    if (!context) return false;
    try {
      const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (!adapter || this.disposed) return false;
      const device = (await adapter.requestDevice()) as unknown as GpuCompositorDevice;
      const format = gpu.getPreferredCanvasFormat();
      const module = device.createShaderModule({ code: COMPOSITOR_SHADER });
      this.pipeline = device.createRenderPipeline({
        layout: 'auto',
        vertex: { module, entryPoint: 'vertexMain' },
        fragment: {
          module,
          entryPoint: 'fragmentMain',
          targets: [{
            format,
            blend: {
              color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
              alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            },
          }],
        },
        primitive: { topology: 'triangle-list' },
      });
      this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
      this.uniformBuffer = device.createBuffer({ size: 48, usage: 0x40 | 0x08 }); // UNIFORM | COPY_DST
      this.whiteMatte = device.createTexture({
        size: { width: 1, height: 1, depthOrArrayLayers: 1 },
        format: 'rgba8unorm',
        usage: 0x02 | 0x04,
      });
      device.queue.writeTexture(
        { texture: this.whiteMatte },
        new Uint8Array([255, 255, 255, 255]),
        { bytesPerRow: 4 },
        { width: 1, height: 1, depthOrArrayLayers: 1 },
      );
      this.device = device;
      this.context = context;
      context.configure({ device, format, alphaMode: 'premultiplied' });
      return true;
    } catch {
      this.disposeResources();
      return false;
    }
  }

  private ensureTexture(
    current: GpuTextureLike | null,
    width: number,
    height: number,
  ): GpuTextureLike {
    if (current && this.width === width && this.height === height) return current;
    current?.destroy();
    return this.device!.createTexture({
      size: { width, height, depthOrArrayLayers: 1 },
      format: 'rgba8unorm',
      usage: 0x02 | 0x04,
    });
  }

  render(canvas: HTMLCanvasElement, layers: GpuCompositeLayer[]): boolean {
    if (this.disposed || !this.device || !this.context || !this.pipeline || !this.uniformBuffer || !this.whiteMatte) return false;
    const firstSource = layers[0]?.source as unknown as {
      width?: number; height?: number; videoWidth?: number; videoHeight?: number;
      naturalWidth?: number; naturalHeight?: number; displayWidth?: number; displayHeight?: number;
    } | undefined;
    const frameWidth = Math.max(1, firstSource?.width ?? firstSource?.videoWidth ?? firstSource?.naturalWidth ?? firstSource?.displayWidth ?? canvas.width);
    const frameHeight = Math.max(1, firstSource?.height ?? firstSource?.videoHeight ?? firstSource?.naturalHeight ?? firstSource?.displayHeight ?? canvas.height);
    if (frameWidth > this.device.limits.maxTextureDimension2D || frameHeight > this.device.limits.maxTextureDimension2D) return false;
    if (canvas.width !== frameWidth) canvas.width = frameWidth;
    if (canvas.height !== frameHeight) canvas.height = frameHeight;
    if (canvas.width !== this.width || canvas.height !== this.height) {
      this.sourceTexture?.destroy();
      this.sourceTexture = this.device.createTexture({
        size: { width: canvas.width, height: canvas.height, depthOrArrayLayers: 1 },
        format: 'rgba8unorm',
        usage: 0x02 | 0x04,
      });
      this.width = canvas.width;
      this.height = canvas.height;
    }
    if (layers.length === 0) {
      const encoder = this.device.createCommandEncoder();
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: this.context.getCurrentTexture().createView(), clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: 'clear', storeOp: 'store' }],
      });
      pass.end();
      this.device.queue.submit([encoder.finish()]);
      return true;
    }

    const outputView = this.context.getCurrentTexture().createView();
    layers.forEach((layer, index) => {
      this.device!.queue.copyExternalImageToTexture(
        { source: layer.source },
        { texture: this.sourceTexture! },
        { width: this.width, height: this.height },
      );

      let matte = this.whiteMatte!;
      if (layer.matte) {
        const dims = layer.matte as unknown as { width?: number; height?: number; videoWidth?: number; videoHeight?: number; displayWidth?: number; displayHeight?: number };
        const mw = Math.max(1, dims.width ?? dims.videoWidth ?? dims.displayWidth ?? this.width);
        const mh = Math.max(1, dims.height ?? dims.videoHeight ?? dims.displayHeight ?? this.height);
        if (!this.matteTexture || mw !== this.matteWidth || mh !== this.matteHeight) {
          this.matteTexture?.destroy();
          this.matteTexture = this.device!.createTexture({
            size: { width: mw, height: mh, depthOrArrayLayers: 1 },
            format: 'rgba8unorm',
            usage: 0x02 | 0x04,
          });
          this.matteWidth = mw;
          this.matteHeight = mh;
        }
        matte = this.matteTexture;
        this.device!.queue.copyExternalImageToTexture({ source: layer.matte }, { texture: matte }, { width: mw, height: mh });
      }

      const grade = layer.effects ?? {};
      const keyColor = grade.chromaKeyColor ?? [0, 1, 0];
      const uniforms = new Float32Array([
        grade.exposure ?? 0, grade.contrast ?? 1, grade.saturation ?? 1, grade.opacity ?? 1,
        keyColor[0], keyColor[1], keyColor[2], 0,
        grade.chromaKeyThreshold ?? 0.18, grade.chromaKeySoftness ?? 0.12,
        grade.chromaKeyColor ? 1 : 0, grade.invertMatte ? 1 : 0,
      ]);
      this.device!.queue.writeBuffer(this.uniformBuffer!, 0, uniforms);
      const bindGroup = this.device!.createBindGroup({
        layout: this.pipeline!.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: this.sourceTexture!.createView() },
          { binding: 1, resource: matte.createView() },
          { binding: 2, resource: this.sampler },
          { binding: 3, resource: { buffer: this.uniformBuffer } },
        ],
      });
      const encoder = this.device!.createCommandEncoder();
      const pass = encoder.beginRenderPass({
        colorAttachments: [{
          view: outputView,
          clearValue: { r: 0, g: 0, b: 0, a: 0 },
          loadOp: index === 0 ? 'clear' : 'load',
          storeOp: 'store',
        }],
      });
      pass.setPipeline(this.pipeline);
      pass.setBindGroup(0, bindGroup);
      pass.draw(6);
      pass.end();
      this.device!.queue.submit([encoder.finish()]);
    });
    return true;
  }

  private disposeResources(): void {
    this.sourceTexture?.destroy();
    this.matteTexture?.destroy();
    this.whiteMatte?.destroy();
    this.uniformBuffer?.destroy();
    this.sourceTexture = null;
    this.matteTexture = null;
    this.whiteMatte = null;
    this.uniformBuffer = null;
    this.pipeline = null;
    this.device = null;
    this.context = null;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.disposeResources();
  }
}
