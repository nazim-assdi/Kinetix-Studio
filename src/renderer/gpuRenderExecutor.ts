import { compileGpuRenderGraph, type CompiledGpuRenderGraph, type GpuRenderNode } from './gpuRenderGraph';

type GpuDeviceLike = any;
type GpuTextureLike = any;

const TEXTURE_BINDING = 0x04;
const COPY_DST = 0x02;
const COPY_SRC = 0x01;
const RENDER_ATTACHMENT = 0x10;
const BUFFER_MAP_READ = 0x01;
const BUFFER_COPY_DST = 0x08;

export interface WebGpuRenderResult {
  graph: CompiledGpuRenderGraph;
  outputTexture: GpuTextureLike;
  textures: Map<string, GpuTextureLike>;
  readback: () => Promise<ImageData>;
  destroy: () => void;
}

export interface WebGpuRenderExecutor {
  readonly adapterInfo: Record<string, unknown>;
  readonly device: GpuDeviceLike;
  render(
    nodes: GpuRenderNode[],
    outputNodeId: string,
    sources: Map<string, CanvasImageSource>
  ): Promise<WebGpuRenderResult>;
  destroy(): void;
}

const SHADER = [
  'struct Params {',
  '  mode: u32,',
  '  opacity: f32,',
  '  mixAmount: f32,',
  '  brightness: f32,',
  '  contrast: f32,',
  '  saturation: f32,',
  '  scaleX: f32,',
  '  scaleY: f32,',
  '  offsetX: f32,',
  '  offsetY: f32,',
  '};',
  '@group(0) @binding(0) var linearSampler: sampler;',
  '@group(0) @binding(1) var sourceA: texture_2d<f32>;',
  '@group(0) @binding(2) var sourceB: texture_2d<f32>;',
  '@group(0) @binding(3) var<uniform> params: Params;',
  'struct VertexOutput {',
  '  @builtin(position) position: vec4<f32>,',
  '  @location(0) uv: vec2<f32>,',
  '};',
  '@vertex',
  'fn vertexMain(@builtin(vertex_index) vertexIndex: u32) -> VertexOutput {',
  '  var positions = array<vec2<f32>, 3>(',
  '    vec2<f32>(-1.0, -1.0),',
  '    vec2<f32>( 3.0, -1.0),',
  '    vec2<f32>(-1.0,  3.0)',
  '  );',
  '  var output: VertexOutput;',
  '  let position = positions[vertexIndex];',
  '  output.position = vec4<f32>(position, 0.0, 1.0);',
  '  output.uv = vec2<f32>((position.x + 1.0) * 0.5, 1.0 - (position.y + 1.0) * 0.5);',
  '  return output;',
  '}',
  '@fragment',
  'fn fragmentMain(input: VertexOutput) -> @location(0) vec4<f32> {',
  '  let uv = (input.uv - vec2<f32>(0.5, 0.5)) *',
  '           vec2<f32>(params.scaleX, params.scaleY) +',
  '           vec2<f32>(0.5 + params.offsetX, 0.5 + params.offsetY);',
  '  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {',
  '    return vec4<f32>(0.0);',
  '  }',
  '  let a = textureSample(sourceA, linearSampler, uv);',
  '  let b = textureSample(sourceB, linearSampler, uv);',
  '  if (params.mode == 1u) {',
  '    let top = b * params.opacity;',
  '    return top + a * (1.0 - top.a);',
  '  }',
  '  if (params.mode == 2u) {',
  '    return mix(a, b, clamp(params.mixAmount, 0.0, 1.0));',
  '  }',
  '  if (params.mode == 3u) {',
  '    let contrasted = (a.rgb - vec3<f32>(0.5)) * max(0.0, params.contrast) + vec3<f32>(0.5 + params.brightness);',
  '    let luminance = dot(contrasted, vec3<f32>(0.2126, 0.7152, 0.0722));',
  '    let saturated = mix(vec3<f32>(luminance), contrasted, max(0.0, params.saturation));',
  '    return vec4<f32>(clamp(saturated, vec3<f32>(0.0), vec3<f32>(1.0)), a.a * params.opacity);',
  '  }',
  '  if (params.mode == 4u) {',
  '    return a * vec4<f32>(1.0, 1.0, 1.0, b.r);',
  '  }',
  '  return a * params.opacity;',
  '}',
].join('\n');

function modeForNode(node: GpuRenderNode): number {
  switch (node.kind) {
    case 'blend':
    case 'composite': return 1;
    case 'transition': return 2;
    case 'effect': return 3;
    case 'mask': return 4;
    case 'source':
    case 'transform':
    case 'output': return 0;
    case 'camera':
    case 'light':
      throw new Error('The initial WebGPU executor does not yet implement 3D camera or light passes.');
  }
}

function finiteParam(value: number | undefined, fallback: number): number {
  return Number.isFinite(value) ? value as number : fallback;
}

function writeUniforms(buffer: ArrayBuffer, node: GpuRenderNode): void {
  const view = new DataView(buffer);
  const params = node.parameters ?? {};
  view.setUint32(0, modeForNode(node), true);
  view.setFloat32(4, finiteParam(params.opacity, 1), true);
  view.setFloat32(8, finiteParam(params.mixAmount, 0.5), true);
  view.setFloat32(12, finiteParam(params.brightness, 0), true);
  view.setFloat32(16, finiteParam(params.contrast, 1), true);
  view.setFloat32(20, finiteParam(params.saturation, 1), true);
  view.setFloat32(24, Math.max(0.0001, finiteParam(params.scaleX, 1)), true);
  view.setFloat32(28, Math.max(0.0001, finiteParam(params.scaleY, 1)), true);
  view.setFloat32(32, finiteParam(params.offsetX, 0), true);
  view.setFloat32(36, finiteParam(params.offsetY, 0), true);
}

async function createStagingCanvas(source: CanvasImageSource, width: number, height: number): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not create a staging canvas for GPU upload.');
  context.drawImage(source, 0, 0, width, height);
  return canvas;
}

export async function createWebGpuRenderExecutor(): Promise<WebGpuRenderExecutor | null> {
  const gpu = (navigator as Navigator & { gpu?: any }).gpu;
  if (!gpu) return null;
  const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) return null;
  const device: GpuDeviceLike = await adapter.requestDevice();
  let destroyed = false;
  let lostReason: string | null = null;
  void device.lost.then((info: { message?: string }) => {
    lostReason = info?.message ?? 'The WebGPU device was lost.';
  });

  const shader = device.createShaderModule({ code: SHADER });
  const pipeline = await device.createRenderPipelineAsync({
    layout: 'auto',
    vertex: { module: shader, entryPoint: 'vertexMain' },
    fragment: { module: shader, entryPoint: 'fragmentMain', targets: [{ format: 'rgba8unorm' }] },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
  });
  const sampler = device.createSampler({
    magFilter: 'linear',
    minFilter: 'linear',
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
  });
  const info = await adapter.requestAdapterInfo?.().catch(() => ({})) ?? {};

  const ensureReady = () => {
    if (destroyed) throw new Error('The WebGPU executor has been destroyed.');
    if (lostReason) throw new Error('The WebGPU device is unavailable: ' + lostReason);
  };

  return {
    adapterInfo: info as Record<string, unknown>,
    device,
    async render(nodes, outputNodeId, sources) {
      ensureReady();
      const graph = compileGpuRenderGraph(nodes, outputNodeId);
      const textures = new Map<string, GpuTextureLike>();
      const ownedTextures: GpuTextureLike[] = [];
      try {
        for (const node of graph.orderedNodes) {
          ensureReady();
          if (node.output.format !== 'rgba8unorm') throw new Error('The initial WebGPU executor supports rgba8unorm resources only.');
          const texture = device.createTexture({
            size: { width: node.output.width, height: node.output.height, depthOrArrayLayers: 1 },
            format: 'rgba8unorm',
            usage: TEXTURE_BINDING | COPY_DST | COPY_SRC | RENDER_ATTACHMENT,
          });
          textures.set(node.output.id, texture);
          ownedTextures.push(texture);

          if (node.kind === 'source') {
            const source = sources.get(node.output.id);
            if (!source) throw new Error('No source image was supplied for GPU resource: ' + node.output.id);
            const staging = await createStagingCanvas(source, node.output.width, node.output.height);
            device.queue.copyExternalImageToTexture(
              { source: staging },
              { texture },
              { width: node.output.width, height: node.output.height }
            );
            continue;
          }

          if (node.inputs.length < 1 || node.inputs.length > 2) {
            throw new Error('GPU pass ' + node.id + ' requires one or two input textures.');
          }
          const first = textures.get(node.inputs[0]);
          const second = node.inputs[1] ? textures.get(node.inputs[1]) : first;
          if (!first || !second) throw new Error('GPU pass inputs are unavailable for ' + node.id);

          const uniformData = new ArrayBuffer(48);
          writeUniforms(uniformData, node);
          const uniformBuffer = device.createBuffer({ size: uniformData.byteLength, usage: 0x40 | 0x08 });
          device.queue.writeBuffer(uniformBuffer, 0, uniformData);
          const bindGroup = device.createBindGroup({
            layout: pipeline.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: sampler },
              { binding: 1, resource: first.createView() },
              { binding: 2, resource: second.createView() },
              { binding: 3, resource: { buffer: uniformBuffer } },
            ],
          });
          const encoder = device.createCommandEncoder();
          const pass = encoder.beginRenderPass({
            colorAttachments: [{
              view: texture.createView(),
              clearValue: { r: 0, g: 0, b: 0, a: 0 },
              loadOp: 'clear',
              storeOp: 'store',
            }],
          });
          pass.setPipeline(pipeline);
          pass.setBindGroup(0, bindGroup);
          pass.draw(3, 1, 0, 0);
          pass.end();
          device.queue.submit([encoder.finish()]);
          uniformBuffer.destroy();
        }

        const outputNode = graph.orderedNodes.find((node) => node.id === outputNodeId);
        if (!outputNode) throw new Error('The compiled GPU graph has no final output pass.');
        const outputTexture = textures.get(outputNode.output.id);
        if (!outputTexture) throw new Error('The GPU graph did not produce an output texture.');

        const readback = async (): Promise<ImageData> => {
          ensureReady();
          const width = graph.width;
          const height = graph.height;
          const bytesPerRow = Math.ceil((width * 4) / 256) * 256;
          const readBuffer = device.createBuffer({
            size: bytesPerRow * height,
            usage: BUFFER_MAP_READ | BUFFER_COPY_DST,
          });
          const encoder = device.createCommandEncoder();
          encoder.copyTextureToBuffer(
            { texture: outputTexture },
            { buffer: readBuffer, bytesPerRow, rowsPerImage: height },
            { width, height, depthOrArrayLayers: 1 }
          );
          device.queue.submit([encoder.finish()]);
          await readBuffer.mapAsync(1);
          const mapped = new Uint8Array(readBuffer.getMappedRange());
          const pixels = new Uint8ClampedArray(width * height * 4);
          for (let y = 0; y < height; y++) {
            pixels.set(mapped.subarray(y * bytesPerRow, y * bytesPerRow + width * 4), y * width * 4);
          }
          readBuffer.unmap();
          readBuffer.destroy();
          return new ImageData(pixels, width, height);
        };

        let resultDestroyed = false;
        return {
          graph,
          outputTexture,
          textures,
          readback,
          destroy() {
            if (resultDestroyed) return;
            resultDestroyed = true;
            for (const resource of ownedTextures) resource.destroy();
          },
        };
      } catch (error) {
        for (const texture of ownedTextures) texture.destroy();
        throw error;
      }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      device.destroy();
    },
  };
}
