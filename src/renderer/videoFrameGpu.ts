type ExternalTextureLike = unknown;
type GpuUniformBuffer = { getMappedRange(): ArrayBuffer; unmap(): void; destroy(): void };
interface VideoFrameSource {
  timestamp?: number;
  close(): void;
}
interface GpuDeviceWithExternalVideo {
  importExternalTexture(descriptor: { source: VideoFrameSource }): ExternalTextureLike;
  createShaderModule(descriptor: { code: string }): unknown;
  createRenderPipeline(descriptor: Record<string, unknown>): { getBindGroupLayout(index: number): unknown };
  createBindGroup(descriptor: Record<string, unknown>): unknown;
  createCommandEncoder(): {
    beginRenderPass(descriptor: Record<string, unknown>): {
      setPipeline(pipeline: unknown): void;
      setBindGroup(index: number, group: unknown): void;
      draw(vertexCount: number): void;
      end(): void;
    };
    finish(): unknown;
  };
  queue: { submit(commands: unknown[]): void };
}
interface GpuCanvasContextLike {
  configure(options: { device: GpuDeviceWithExternalVideo; format: string; alphaMode?: string }): void;
  getCurrentTexture(): { createView(): unknown };
}
interface GpuLike {
  requestAdapter(options?: { powerPreference?: 'high-performance' }): Promise<{
    requestDevice(): Promise<GpuDeviceWithExternalVideo>;
  } | null>;
  getPreferredCanvasFormat(): string;
}
export interface VideoFrameGrade {
  exposure?: number;
  contrast?: number;
  saturation?: number;
  opacity?: number;
}

const VIDEO_SHADER = `
struct VertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
};
struct Grade {
  exposure: f32,
  contrast: f32,
  saturation: f32,
  opacity: f32,
};
@group(0) @binding(0) var video: texture_external;
@group(0) @binding(1) var<uniform> grade: Grade;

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
  var color = textureSampleBaseClampToEdge(video, input.uv);
  color.rgb *= exp2(clamp(grade.exposure, -8.0, 8.0));
  color.rgb = (color.rgb - vec3<f32>(0.5)) * max(0.0, grade.contrast) + vec3<f32>(0.5);
  let luminance = dot(color.rgb, vec3<f32>(0.2126, 0.7152, 0.0722));
  color.rgb = mix(vec3<f32>(luminance), color.rgb, max(0.0, grade.saturation));
  color.a *= clamp(grade.opacity, 0.0, 1.0);
  return color;
}
`;

export class VideoFrameGpuPresenter {
  private device: GpuDeviceWithExternalVideo | null = null;
  private context: GpuCanvasContextLike | null = null;
  private pipeline: { getBindGroupLayout(index: number): unknown } | null = null;
  private uniformBuffer: GpuUniformBuffer | null = null;
  private samplerBindGroupLayout: unknown;
  private disposed = false;

  async initialize(canvas: HTMLCanvasElement): Promise<boolean> {
    const gpu = (navigator as Navigator & { gpu?: GpuLike }).gpu;
    if (!gpu) return false;
    const context = (canvas as HTMLCanvasElement & { getContext(type: string): unknown }).getContext('webgpu') as GpuCanvasContextLike | null;
    if (!context) return false;
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) return false;
    const device = (await adapter.requestDevice()) as unknown as GpuDeviceWithExternalVideo & {\n      createBuffer(options: { size: number; usage: number; mappedAtCreation: boolean }): GpuUniformBuffer;\n    };
    const module = device.createShaderModule({ code: VIDEO_SHADER });
    this.pipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module, entryPoint: 'vertexMain' },
      fragment: { module, entryPoint: 'fragmentMain', targets: [{ format: gpu.getPreferredCanvasFormat() }] },
      primitive: { topology: 'triangle-list' },
    });
    const uniformHost = device as unknown as {
      createBuffer(options: { size: number; usage: number; mappedAtCreation: boolean }): typeof this.uniformBuffer;
    };
    this.uniformBuffer = uniformHost.createBuffer({ size: 16, usage: 0x40 | 0x08, mappedAtCreation: true });
    if (!this.uniformBuffer) return false;
    new Float32Array(this.uniformBuffer.getMappedRange()).set([0, 1, 1, 1]);
    this.uniformBuffer.unmap();
    this.device = device;
    this.context = context;
    context.configure({ device, format: gpu.getPreferredCanvasFormat(), alphaMode: 'premultiplied' });
    return true;
  }

  present(frame: VideoFrameSource, grade: VideoFrameGrade = {}): boolean {
    if (this.disposed || !this.device || !this.context || !this.pipeline || !this.uniformBuffer) return false;
    const device = this.device as unknown as {
      queue: { writeBuffer(buffer: unknown, offset: number, data: Float32Array): void; submit(commands: unknown[]): void };
      createBindGroup(options: Record<string, unknown>): unknown;
      createCommandEncoder(): ReturnType<GpuDeviceWithExternalVideo['createCommandEncoder']>;
      importExternalTexture(descriptor: { source: VideoFrameSource }): ExternalTextureLike;
    };
    const external = device.importExternalTexture({ source: frame });
    const bindGroup = device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: external },
        { binding: 1, resource: { buffer: this.uniformBuffer } },
      ],
    });
    device.queue.writeBuffer(this.uniformBuffer, 0, new Float32Array([
      grade.exposure ?? 0,
      grade.contrast ?? 1,
      grade.saturation ?? 1,
      grade.opacity ?? 1,
    ]));
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [{
        view: this.context.getCurrentTexture().createView(),
        loadOp: 'clear',
        storeOp: 'store',
      }],
    });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, bindGroup);
    pass.draw(6);
    pass.end();
    device.queue.submit([encoder.finish()]);
    return true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.uniformBuffer?.destroy();
    this.uniformBuffer = null;
    this.device = null;
    this.context = null;
    this.pipeline = null;
  }
}
