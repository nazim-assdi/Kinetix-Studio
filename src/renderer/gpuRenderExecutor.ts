import { compileGpuRenderGraph, type CompiledGpuRenderGraph, type GpuRenderNode, type GpuTextureFormat } from './gpuRenderGraph';

type GpuDeviceLike = any;
type GpuTextureLike = any;

const TEXTURE_BINDING = 0x04;
const COPY_DST = 0x02;
const COPY_SRC = 0x01;
const RENDER_ATTACHMENT = 0x10;
const BUFFER_MAP_READ = 0x01;
const BUFFER_COPY_DST = 0x08;

export type GpuRenderSource = CanvasImageSource | (() => CanvasImageSource);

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
    sources: Map<string, GpuRenderSource>
  ): Promise<WebGpuRenderResult>;
  destroy(): void;
}

const SHADER = `
struct Params {
  mode: u32,
  blendMode: u32,
  transitionStyle: u32,
  direction: u32,
  decodeSrgb: u32,
  toneMap: u32,
  opacity: f32,
  mixAmount: f32,
  brightness: f32,
  contrast: f32,
  saturation: f32,
  scaleX: f32,
  scaleY: f32,
  offsetX: f32,
  offsetY: f32,
  feather: f32,
  intensity: f32,
};

@group(0) @binding(0) var sourceA: texture_2d<f32>;
@group(0) @binding(1) var sourceB: texture_2d<f32>;
@group(0) @binding(2) var<uniform> params: Params;

// Manual bilinear filtering works for rgba16float even on adapters that do not
// expose the optional float16-filterable feature.
fn sampleLinear(source: texture_2d<f32>, uv: vec2<f32>) -> vec4<f32> {
  let dimensions = vec2<i32>(textureDimensions(source, 0));
  let coordinate = uv * vec2<f32>(dimensions) - vec2<f32>(0.5);
  let base = vec2<i32>(floor(coordinate));
  let fraction = fract(coordinate);
  let maximum = dimensions - vec2<i32>(1);
  let topLeft = textureLoad(source, clamp(base, vec2<i32>(0), maximum), 0);
  let topRight = textureLoad(source, clamp(base + vec2<i32>(1, 0), vec2<i32>(0), maximum), 0);
  let bottomLeft = textureLoad(source, clamp(base + vec2<i32>(0, 1), vec2<i32>(0), maximum), 0);
  let bottomRight = textureLoad(source, clamp(base + vec2<i32>(1, 1), vec2<i32>(0), maximum), 0);
  return mix(
    mix(topLeft, topRight, fraction.x),
    mix(bottomLeft, bottomRight, fraction.x),
    fraction.y
  );
}

struct VertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vertexMain(@builtin(vertex_index) vertexIndex: u32) -> VertexOutput {
  var positions = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 3.0, -1.0),
    vec2<f32>(-1.0,  3.0)
  );
  var output: VertexOutput;
  let position = positions[vertexIndex];
  output.position = vec4<f32>(position, 0.0, 1.0);
  output.uv = vec2<f32>((position.x + 1.0) * 0.5, 1.0 - (position.y + 1.0) * 0.5);
  return output;
}

fn srgbToLinearChannel(value: f32) -> f32 {
  if (value <= 0.04045) { return value / 12.92; }
  return pow((value + 0.055) / 1.055, 2.4);
}

fn linearToSrgbChannel(value: f32) -> f32 {
  let v = max(0.0, value);
  if (v <= 0.0031308) { return v * 12.92; }
  return 1.055 * pow(v, 1.0 / 2.4) - 0.055;
}

fn decodePremultipliedSrgb(sample: vec4<f32>) -> vec4<f32> {
  if (params.decodeSrgb == 0u || sample.a <= 0.00001) { return sample; }
  let straight = sample.rgb / sample.a;
  return vec4<f32>(
    vec3<f32>(
      srgbToLinearChannel(straight.r),
      srgbToLinearChannel(straight.g),
      srgbToLinearChannel(straight.b)
    ) * sample.a,
    sample.a
  );
}

fn blendRgb(backdrop: vec3<f32>, source: vec3<f32>) -> vec3<f32> {
  if (params.blendMode == 1u) { return backdrop * source; }
  if (params.blendMode == 2u) { return backdrop + source - backdrop * source; }
  if (params.blendMode == 3u) {
    return select(
      2.0 * backdrop * source,
      vec3<f32>(1.0) - 2.0 * (vec3<f32>(1.0) - backdrop) * (vec3<f32>(1.0) - source),
      backdrop > vec3<f32>(0.5)
    );
  }
  if (params.blendMode == 4u) { return backdrop + source; }
  return source;
}

fn sourceOver(
  backdropPremult: vec4<f32>,
  sourcePremult: vec4<f32>,
  opacity: f32
) -> vec4<f32> {
  let source = sourcePremult * clamp(opacity, 0.0, 1.0);
  return vec4<f32>(
    source.rgb + backdropPremult.rgb * (1.0 - source.a),
    source.a + backdropPremult.a * (1.0 - source.a)
  );
}

fn composite(backdropPremult: vec4<f32>, sourcePremult: vec4<f32>) -> vec4<f32> {
  let src = sourcePremult * clamp(params.opacity, 0.0, 1.0);
  let dst = backdropPremult;
  let srcAlpha = clamp(src.a, 0.0, 1.0);
  let dstAlpha = clamp(dst.a, 0.0, 1.0);
  let srcStraight = select(vec3<f32>(0.0), src.rgb / max(srcAlpha, 0.00001), srcAlpha > 0.00001);
  let dstStraight = select(vec3<f32>(0.0), dst.rgb / max(dstAlpha, 0.00001), dstAlpha > 0.00001);
  let blended = blendRgb(dstStraight, srcStraight);
  let rgb = src.rgb * (1.0 - dstAlpha) + dst.rgb * (1.0 - srcAlpha) +
    blended * (srcAlpha * dstAlpha);
  return vec4<f32>(rgb, srcAlpha + dstAlpha * (1.0 - srcAlpha));
}

fn acesToneMap(value: vec3<f32>) -> vec3<f32> {
  let x = max(vec3<f32>(0.0), value);
  return clamp((x * (2.51 * x + vec3<f32>(0.03))) /
    (x * (2.43 * x + vec3<f32>(0.59)) + vec3<f32>(0.14)), vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment
fn fragmentMain(input: VertexOutput) -> @location(0) vec4<f32> {
  let transformedUv = (input.uv - vec2<f32>(0.5, 0.5)) *
    vec2<f32>(max(0.0001, params.scaleX), max(0.0001, params.scaleY)) +
    vec2<f32>(0.5 + params.offsetX, 0.5 + params.offsetY);
  let aUv = clamp(transformedUv, vec2<f32>(0.0), vec2<f32>(1.0));
  var a = decodePremultipliedSrgb(sampleLinear(sourceA, aUv));
  let b = decodePremultipliedSrgb(sampleLinear(sourceB, input.uv));

  if (params.mode == 1u) {
    return composite(a, b);
  }

  if (params.mode == 2u) {
    let p = clamp(params.mixAmount, 0.0, 1.0);
    if (params.transitionStyle == 1u) {
      if (p < 0.5) { return mix(a, vec4<f32>(0.0, 0.0, 0.0, 1.0), p * 2.0); }
      return mix(vec4<f32>(0.0, 0.0, 0.0, 1.0), b, (p - 0.5) * 2.0);
    }
    if (params.transitionStyle == 2u) {
      if (p < 0.5) { return mix(a, vec4<f32>(1.0, 1.0, 1.0, 1.0), p * 2.0); }
      return mix(vec4<f32>(1.0, 1.0, 1.0, 1.0), b, (p - 0.5) * 2.0);
    }
    if (params.transitionStyle == 3u) {
      let axis = select(input.uv.x, input.uv.y, params.direction >= 2u);
      let reverse = (params.direction == 1u || params.direction == 2u);
      let reveal = select(axis <= p, axis >= (1.0 - p), reverse);
      return select(a, sourceOver(a, b, 1.0), reveal);
    }
    if (params.transitionStyle == 4u) {
      var fromUv = input.uv;
      var toUv = input.uv;
      if (params.direction == 0u) {
        fromUv.x = input.uv.x + p * clamp(params.intensity, 0.5, 1.8);
        toUv.x = input.uv.x - (1.0 - p) * clamp(params.intensity, 0.5, 1.8);
      } else if (params.direction == 1u) {
        fromUv.x = input.uv.x - p * clamp(params.intensity, 0.5, 1.8);
        toUv.x = input.uv.x + (1.0 - p) * clamp(params.intensity, 0.5, 1.8);
      } else if (params.direction == 2u) {
        fromUv.y = input.uv.y + p * clamp(params.intensity, 0.5, 1.8);
        toUv.y = input.uv.y - (1.0 - p) * clamp(params.intensity, 0.5, 1.8);
      } else {
        fromUv.y = input.uv.y - p * clamp(params.intensity, 0.5, 1.8);
        toUv.y = input.uv.y + (1.0 - p) * clamp(params.intensity, 0.5, 1.8);
      }
      let fromInside = all(fromUv >= vec2<f32>(0.0)) && all(fromUv <= vec2<f32>(1.0));
      let toInside = all(toUv >= vec2<f32>(0.0)) && all(toUv <= vec2<f32>(1.0));
      let fromColor = select(vec4<f32>(0.0), sampleLinear(sourceA, clamp(fromUv, vec2<f32>(0.0), vec2<f32>(1.0))), fromInside);
      let toColor = select(vec4<f32>(0.0), sampleLinear(sourceB, clamp(toUv, vec2<f32>(0.0), vec2<f32>(1.0))), toInside);
      return sourceOver(fromColor, toColor, 1.0);
    }
    if (params.transitionStyle == 5u) {
      let startScale = clamp(0.94 - (clamp(params.intensity, 0.5, 1.8) - 1.0) * 0.06, 0.72, 0.98);
      let zoom = startScale + (1.0 - startScale) * p;
      let zoomUv = (input.uv - vec2<f32>(0.5)) / zoom + vec2<f32>(0.5);
      let inside = all(zoomUv >= vec2<f32>(0.0)) && all(zoomUv <= vec2<f32>(1.0));
      let incoming = sampleLinear(sourceB, clamp(zoomUv, vec2<f32>(0.0), vec2<f32>(1.0)));
      return select(a, sourceOver(a, incoming, p), inside);
    }
    return sourceOver(a, b, p);
  }

  if (params.mode == 3u) {
    let alpha = clamp(a.a, 0.0, 1.0);
    let straight = select(vec3<f32>(0.0), a.rgb / max(alpha, 0.00001), alpha > 0.00001);
    let srgbStraight = vec3<f32>(
      linearToSrgbChannel(straight.r),
      linearToSrgbChannel(straight.g),
      linearToSrgbChannel(straight.b)
    );
    let brightened = srgbStraight * max(0.0, params.brightness);
    let contrasted = (brightened - vec3<f32>(0.5)) * max(0.0, params.contrast) + vec3<f32>(0.5);
    let luminance = dot(contrasted, vec3<f32>(0.2126, 0.7152, 0.0722));
    let saturated = max(vec3<f32>(0.0), mix(vec3<f32>(luminance), contrasted, max(0.0, params.saturation)));
    let adjustedLinear = vec3<f32>(
      srgbToLinearChannel(saturated.r),
      srgbToLinearChannel(saturated.g),
      srgbToLinearChannel(saturated.b)
    );
    let outputAlpha = alpha * clamp(params.opacity, 0.0, 1.0);
    return vec4<f32>(adjustedLinear * outputAlpha, outputAlpha);
  }

  if (params.mode == 4u) {
    let maskValue = clamp(b.r, 0.0, 1.0);
    return vec4<f32>(a.rgb * maskValue, a.a * maskValue);
  }

  if (params.mode == 5u) {
    var rgb = a.rgb;
    let alpha = clamp(a.a, 0.0, 1.0);
    var straight = select(vec3<f32>(0.0), a.rgb / max(alpha, 0.00001), alpha > 0.00001);
    if (params.toneMap == 1u) { straight = acesToneMap(straight); }
    let encoded = vec3<f32>(
      linearToSrgbChannel(straight.r),
      linearToSrgbChannel(straight.g),
      linearToSrgbChannel(straight.b)
    );
    // ImageData and the FFmpeg RGBA frame pipe use straight (unassociated) alpha.
    return vec4<f32>(encoded, alpha);
  }

  return a;
}
`;

function modeForNode(node: GpuRenderNode): number {
  switch (node.kind) {
    case 'composite':
    case 'blend': return 1;
    case 'transition': return 2;
    case 'effect': return 3;
    case 'mask': return 4;
    case 'output':
    case 'tone-map': return 5;
    case 'source':
    case 'transform': return 0;
    case 'camera':
    case 'light':
      throw new Error('3D camera and light stages are rasterized by the existing scene renderer before GPU composition.');
  }
}

function blendModeCode(value: 'normal' | 'multiply' | 'screen' | 'overlay' | 'add' | undefined): number {
  switch (value) {
    case 'multiply': return 1;
    case 'screen': return 2;
    case 'overlay': return 3;
    case 'add': return 4;
    default: return 0;
  }
}

function transitionCode(value: 'cross-dissolve' | 'dip-black' | 'dip-white' | 'wipe' | 'push' | 'zoom' | undefined): number {
  switch (value) {
    case 'dip-black': return 1;
    case 'dip-white': return 2;
    case 'wipe': return 3;
    case 'push': return 4;
    case 'zoom': return 5;
    default: return 0;
  }
}

function directionCode(value: 'left' | 'right' | 'up' | 'down' | undefined): number {
  switch (value) {
    case 'right': return 1;
    case 'up': return 2;
    case 'down': return 3;
    default: return 0;
  }
}

function finiteParam(value: number | undefined, fallback: number): number {
  return Number.isFinite(value) ? value as number : fallback;
}

function writeUniforms(buffer: ArrayBuffer, node: GpuRenderNode): void {
  const view = new DataView(buffer);
  const params = node.parameters ?? {};
  view.setUint32(0, modeForNode(node), true);
  view.setUint32(4, blendModeCode(params.blendMode), true);
  view.setUint32(8, transitionCode(params.transitionStyle), true);
  view.setUint32(12, directionCode(params.direction), true);
  view.setUint32(16, params.decodeSrgb ? 1 : 0, true);
  view.setUint32(20, params.toneMap === 'aces' ? 1 : 0, true);
  view.setFloat32(24, finiteParam(params.opacity, 1), true);
  view.setFloat32(28, finiteParam(params.mixAmount, 0.5), true);
  view.setFloat32(32, Math.max(0, finiteParam(params.brightness, 1)), true);
  view.setFloat32(36, finiteParam(params.contrast, 1), true);
  view.setFloat32(40, finiteParam(params.saturation, 1), true);
  view.setFloat32(44, Math.max(0.0001, finiteParam(params.scaleX, 1)), true);
  view.setFloat32(48, Math.max(0.0001, finiteParam(params.scaleY, 1)), true);
  view.setFloat32(52, finiteParam(params.offsetX, 0), true);
  view.setFloat32(56, finiteParam(params.offsetY, 0), true);
  view.setFloat32(60, finiteParam(params.feather, 0), true);
  view.setFloat32(64, Math.max(0.5, Math.min(1.8, finiteParam(params.intensity, 1))), true);
}

function alignTo(value: number, alignment: number): number {
  return Math.ceil(value / alignment) * alignment;
}

function decodeHalf(value: number): number {
  const sign = value & 0x8000 ? -1 : 1;
  const exponent = (value >> 10) & 0x1f;
  const mantissa = value & 0x03ff;
  if (exponent === 0) return sign * Math.pow(2, -14) * (mantissa / 1024);
  if (exponent === 0x1f) return mantissa ? Number.NaN : sign * Infinity;
  return sign * Math.pow(2, exponent - 15) * (1 + mantissa / 1024);
}

export async function createWebGpuRenderExecutor(): Promise<WebGpuRenderExecutor | null> {
  const gpu = (navigator as Navigator & { gpu?: any }).gpu;
  if (!gpu) return null;
  const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) return null;
  const device: GpuDeviceLike = await adapter.requestDevice();
  let destroyed = false;
  let lostReason: string | null = null;
  const texturePool = new Map<string, GpuTextureLike[]>();
  const MAX_TEXTURE_POOL_BYTES = 128 * 1024 * 1024;
  let pooledTextureBytes = 0;
  void device.lost.then((info: { message?: string }) => {
    lostReason = info?.message ?? 'The WebGPU device was lost.';
    for (const list of texturePool.values()) list.forEach((texture) => texture.destroy());
    texturePool.clear();
    pooledTextureBytes = 0;
  });

  const shader = device.createShaderModule({ code: SHADER });
  const pipelines = new Map<GpuTextureFormat, any>();
  for (const format of ['rgba8unorm', 'rgba16float'] as GpuTextureFormat[]) {
    pipelines.set(format, await device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module: shader, entryPoint: 'vertexMain' },
      fragment: { module: shader, entryPoint: 'fragmentMain', targets: [{ format }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
    }));
  }
   const info = await adapter.requestAdapterInfo?.().catch(() => ({})) ?? {};

  const ensureReady = () => {
    if (destroyed) throw new Error('The WebGPU executor has been destroyed.');
    if (lostReason) throw new Error('The WebGPU device is unavailable: ' + lostReason);
  };
  const textureKey = (width: number, height: number, format: GpuTextureFormat) => width + 'x' + height + ':' + format;
  const textureByteSize = (width: number, height: number, format: GpuTextureFormat) =>
    width * height * (format === 'rgba16float' ? 8 : 4);
  const acquireTexture = (width: number, height: number, format: GpuTextureFormat): GpuTextureLike => {
    const key = textureKey(width, height, format);
    const pooled = texturePool.get(key);
    const existing = pooled?.pop();
    if (existing) {
      pooledTextureBytes = Math.max(0, pooledTextureBytes - textureByteSize(width, height, format));
      return existing;
    }
    return device.createTexture({
      size: { width, height, depthOrArrayLayers: 1 },
      format,
      usage: TEXTURE_BINDING | COPY_DST | COPY_SRC | RENDER_ATTACHMENT,
    });
  };
  const recycleTexture = (texture: GpuTextureLike, width: number, height: number, format: GpuTextureFormat) => {
    if (destroyed || lostReason) { texture.destroy(); return; }
    const key = textureKey(width, height, format);
    const list = texturePool.get(key) ?? [];
    const bytes = textureByteSize(width, height, format);
    if (pooledTextureBytes + bytes > MAX_TEXTURE_POOL_BYTES) {
      texture.destroy();
    } else {
      list.push(texture);
      texturePool.set(key, list);
      pooledTextureBytes += bytes;
    }
  };

  return {
    adapterInfo: info as Record<string, unknown>,
    device,
    async render(nodes, outputNodeId, sources) {
      ensureReady();
      const graph = compileGpuRenderGraph(nodes, outputNodeId);
      const textures = new Map<string, GpuTextureLike>();
      const textureFormats = new Map<string, GpuTextureFormat>();
      const textureSizes = new Map<string, { width: number; height: number }>();
      const lifetimes = new Map(graph.resourceLifetimes.map((item) => [item.resourceId, item.lastUse]));
      const ownedDuringFailure = new Set<GpuTextureLike>();
      let outputResourceId = '';
      let outputTexture: GpuTextureLike | null = null;
      try {
        for (let index = 0; index < graph.orderedNodes.length; index++) {
          ensureReady();
          const node = graph.orderedNodes[index];
          const { width, height, format } = node.output;
          const texture = acquireTexture(width, height, format);
          textures.set(node.output.id, texture);
          textureFormats.set(node.output.id, format);
          textureSizes.set(node.output.id, { width, height });
          ownedDuringFailure.add(texture);

          if (node.kind === 'source') {
            if (format !== 'rgba8unorm') throw new Error('External Canvas/video uploads must use rgba8unorm source textures.');
            const suppliedSource = sources.get(node.output.id);
            if (!suppliedSource) throw new Error('No source image was supplied for GPU resource: ' + node.output.id);
            const source = typeof suppliedSource === 'function' ? suppliedSource() : suppliedSource;
            device.queue.copyExternalImageToTexture(
              { source },
              { texture, premultipliedAlpha: true, colorSpace: 'srgb' },
              { width, height }
            );
          } else {
            if (node.inputs.length < 1 || node.inputs.length > 2) {
              throw new Error('GPU pass ' + node.id + ' requires one or two input textures.');
            }
            const first = textures.get(node.inputs[0]);
            const second = node.inputs[1] ? textures.get(node.inputs[1]) : first;
            if (!first || !second) throw new Error('GPU pass inputs are unavailable for ' + node.id);
            const pipeline = pipelines.get(format);
            if (!pipeline) throw new Error('No WebGPU render pipeline exists for ' + format + '.');
            const uniformData = new ArrayBuffer(80);
            writeUniforms(uniformData, node);
            const uniformBuffer = device.createBuffer({ size: uniformData.byteLength, usage: 0x40 | 0x08 });
            device.queue.writeBuffer(uniformBuffer, 0, uniformData);
            const bindGroup = device.createBindGroup({
              layout: pipeline.getBindGroupLayout(0),
              entries: [
                { binding: 0, resource: first.createView() },
                { binding: 1, resource: second.createView() },
                { binding: 2, resource: { buffer: uniformBuffer } },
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

          if (node.id === outputNodeId) {
            outputResourceId = node.output.id;
            outputTexture = texture;
          }

          // Reuse a resource only after its final consumer has been submitted.
          for (const [resourceId, lastUse] of lifetimes) {
            if (lastUse !== index || resourceId === outputResourceId) continue;
            const expired = textures.get(resourceId);
            if (!expired) continue;
            const size = textureSizes.get(resourceId)!;
            const expiredFormat = textureFormats.get(resourceId)!;
            textures.delete(resourceId);
            textureSizes.delete(resourceId);
            textureFormats.delete(resourceId);
            ownedDuringFailure.delete(expired);
            recycleTexture(expired, size.width, size.height, expiredFormat);
          }
          // Source uploads are queued before their first consuming pass. A
          // queue submission after that pass orders later texture reuse safely.
          if (node.kind === 'source') device.queue.submit([]);
        }

        const outputNode = graph.orderedNodes.find((node) => node.id === outputNodeId);
        if (!outputNode || !outputTexture) throw new Error('The compiled GPU graph has no final output texture.');
        ownedDuringFailure.delete(outputTexture);
        let resultDestroyed = false;
        return {
          graph,
          outputTexture,
          textures,
          async readback(): Promise<ImageData> {
            ensureReady();
            const width = graph.width;
            const height = graph.height;
            const bytesPerPixel = outputNode.output.format === 'rgba16float' ? 8 : 4;
            const bytesPerRow = alignTo(width * bytesPerPixel, 256);
            const readBuffer = device.createBuffer({
              size: bytesPerRow * height,
              usage: BUFFER_MAP_READ | BUFFER_COPY_DST,
            });
            let isMapped = false;
            try {
              const encoder = device.createCommandEncoder();
              encoder.copyTextureToBuffer(
                { texture: outputTexture },
                { buffer: readBuffer, bytesPerRow, rowsPerImage: height },
                { width, height, depthOrArrayLayers: 1 }
              );
              device.queue.submit([encoder.finish()]);
              await readBuffer.mapAsync(1);
              isMapped = true;
              const mapped = new Uint8Array(readBuffer.getMappedRange());
              const pixels = new Uint8ClampedArray(width * height * 4);
              for (let y = 0; y < height; y++) {
                const srcRow = y * bytesPerRow;
                for (let x = 0; x < width; x++) {
                  const pixel = y * width + x;
                  if (bytesPerPixel === 4) {
                    const offset = srcRow + x * 4;
                    pixels[pixel * 4] = mapped[offset];
                    pixels[pixel * 4 + 1] = mapped[offset + 1];
                    pixels[pixel * 4 + 2] = mapped[offset + 2];
                    pixels[pixel * 4 + 3] = mapped[offset + 3];
                  } else {
                    const view = new DataView(mapped.buffer, mapped.byteOffset + srcRow + x * 8, 8);
                    const alpha = Math.max(0, Math.min(1, decodeHalf(view.getUint16(6, true))));
                    for (let channel = 0; channel < 3; channel++) {
                      const premultipliedLinear = Math.max(0, decodeHalf(view.getUint16(channel * 2, true)));
                      const straightLinear = alpha > 0.00001 ? premultipliedLinear / alpha : 0;
                      const bounded = Math.max(0, Math.min(1, straightLinear));
                      const encoded = bounded <= 0.0031308
                        ? bounded * 12.92
                        : 1.055 * Math.pow(bounded, 1 / 2.4) - 0.055;
                      pixels[pixel * 4 + channel] = Math.round(encoded * 255);
                    }
                    pixels[pixel * 4 + 3] = Math.round(alpha * 255);
                  }
                }
              }
              return new ImageData(pixels, width, height);
            } finally {
              if (isMapped) readBuffer.unmap();
              readBuffer.destroy();
            }
          },
          destroy() {
            if (resultDestroyed) return;
            resultDestroyed = true;
            const size = { width: outputNode.output.width, height: outputNode.output.height };
            recycleTexture(outputTexture!, size.width, size.height, outputNode.output.format);
          },
        };
      } catch (error) {
        for (const texture of ownedDuringFailure) texture.destroy();
        textures.clear();
        throw error;
      }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const list of texturePool.values()) list.forEach((texture) => texture.destroy());
      texturePool.clear();
      pooledTextureBytes = 0;
      device.destroy();
    },
  };
}
