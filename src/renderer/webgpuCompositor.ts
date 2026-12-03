import type { GpuFrameLayer, GpuFrameRenderOptions } from './gpuRenderTypes';
import { packCubeLutToRGBA8 } from './gpuLutTexture';
import type { CubeLut } from '../types/editor';
import { getSharedWebGpuDevice } from './webgpuDevice';

type GpuTextureLike = { createView(): unknown; destroy(): void };
type GpuBufferLike = { destroy(): void };
interface GpuCompositorDevice {
  queue: {
    copyExternalImageToTexture(source: { source: CanvasImageSource }, destination: { texture: GpuTextureLike }, size: { width: number; height: number }): void;
    writeBuffer(buffer: GpuBufferLike, offset: number, data: Float32Array): void;
    writeTexture(destination: { texture: GpuTextureLike }, data: Uint8Array, dataLayout: { bytesPerRow: number; rowsPerImage?: number }, size: { width: number; height: number; depthOrArrayLayers: number }): void;
    submit(commands: unknown[]): void;
  };
  createTexture(options: Record<string, unknown>): GpuTextureLike;
  importExternalTexture?(options: { source: VideoFrame }): unknown;
  createSampler(options: Record<string, unknown>): unknown;
  createShaderModule(options: { code: string }): unknown;
  createRenderPipeline(options: Record<string, unknown>): { getBindGroupLayout(index: number): unknown };
  createBindGroup(options: Record<string, unknown>): unknown;
  createBuffer(options: Record<string, unknown>): GpuBufferLike;
  createCommandEncoder(): {
    beginRenderPass(options: Record<string, unknown>): {
      setPipeline(pipeline: unknown): void;
      setBindGroup(index: number, group: unknown): void;
      setVertexBuffer(slot: number, buffer: GpuBufferLike): void;
      draw(vertexCount: number): void;
      end(): void;
    };
    finish(): unknown;
  };
  limits: { maxTextureDimension2D: number };
}
interface GpuCompositorContext {
  configure(options: { device: GpuCompositorDevice; format: string; alphaMode?: string }): void;
  getCurrentTexture(): GpuTextureLike;
}
interface LayerResources {
  source: GpuTextureLike;
  sourceWidth: number;
  sourceHeight: number;
  externalVideo: boolean;
  matte: GpuTextureLike | null;
  matteWidth: number;
  matteHeight: number;
  lut: GpuTextureLike | null;
  lutSize: number;
  lutSource: CubeLut | null;
  uniform: GpuBufferLike;
  vertex: GpuBufferLike;
  vertexBytes: number;
  vertexCount: number;
}

const QUAD = new Float32Array([
  -1,  1, 0.5, 0, 0,
   1,  1, 0.5, 1, 0,
  -1, -1, 0.5, 0, 1,
  -1, -1, 0.5, 0, 1,
   1,  1, 0.5, 1, 0,
   1, -1, 0.5, 1, 1,
]);

const COMPOSITOR_SHADER = `
struct VertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
};
struct Params {
  grade: vec4<f32>,
  key: vec4<f32>,
  mask: vec4<f32>,
  effects: vec4<f32>,
  effects2: vec4<f32>,
  effects3: vec4<f32>,
  effects4: vec4<f32>,
  effects5: vec4<f32>,
  lutMin: vec4<f32>,
  lutMax: vec4<f32>,
  rgbCurve0: vec4<f32>,
  rgbCurve1: vec4<f32>,
  rgbCurve2: vec4<f32>,
  rgbCurveInfo: vec4<f32>,
  hslInfo: vec4<f32>,
  hslAdjust: vec4<f32>,
  sourceInfo: vec4<f32>,
  effects6: vec4<f32>,
  effects7: vec4<f32>,
};
@group(0) @binding(0) var sourceTexture: texture_2d<f32>;
@group(0) @binding(1) var matteTexture: texture_2d<f32>;
@group(0) @binding(2) var linearSampler: sampler;
@group(0) @binding(3) var<uniform> params: Params;
@group(0) @binding(4) var lutTexture: texture_3d<f32>;

@vertex fn vertexMain(
  @location(0) position: vec3<f32>,
  @location(1) uv: vec2<f32>
) -> VertexOutput {
  var output: VertexOutput;
  output.position = vec4<f32>(position, 1.0);
  output.uv = uv;
  return output;
}

fn rgbToHsl(color: vec3<f32>) -> vec3<f32> {
  let maximum = max(max(color.r, color.g), color.b);
  let minimum = min(min(color.r, color.g), color.b);
  let delta = maximum - minimum;
  let lightness = (maximum + minimum) * 0.5;
  if (delta < 0.000001) {
    return vec3<f32>(0.0, 0.0, lightness);
  }
  let saturation = delta / max(0.000001, 1.0 - abs(2.0 * lightness - 1.0));
  var hue = 0.0;
  if (maximum == color.r) {
    hue = (color.g - color.b) / delta;
    if (hue < 0.0) { hue += 6.0; }
  } else if (maximum == color.g) {
    hue = (color.b - color.r) / delta + 2.0;
  } else {
    hue = (color.r - color.g) / delta + 4.0;
  }
  hue = fract(hue / 6.0) * 360.0;
  return vec3<f32>(hue, saturation, lightness);
}

fn hslToRgb(hsl: vec3<f32>) -> vec3<f32> {
  let hue = fract(hsl.x / 360.0) * 6.0;
  let saturation = clamp(hsl.y, 0.0, 1.0);
  let lightness = clamp(hsl.z, 0.0, 1.0);
  let chroma = (1.0 - abs(2.0 * lightness - 1.0)) * saturation;
  let hueRemainder = hue - floor(hue * 0.5) * 2.0;
  let x = chroma * (1.0 - abs(hueRemainder - 1.0));
  var rgb = vec3<f32>(0.0);
  if (hue < 1.0) { rgb = vec3<f32>(chroma, x, 0.0); }
  else if (hue < 2.0) { rgb = vec3<f32>(x, chroma, 0.0); }
  else if (hue < 3.0) { rgb = vec3<f32>(0.0, chroma, x); }
  else if (hue < 4.0) { rgb = vec3<f32>(0.0, x, chroma); }
  else if (hue < 5.0) { rgb = vec3<f32>(x, 0.0, chroma); }
  else { rgb = vec3<f32>(chroma, 0.0, x); }
  let offset = lightness - chroma * 0.5;
  return clamp(rgb + vec3<f32>(offset), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn hash21(p: vec2<f32>) -> f32 {
  let h = dot(p, vec2<f32>(127.1, 311.7));
  return fract(sin(h) * 43758.5453);
}

@fragment fn fragmentMain(input: VertexOutput) -> @location(0) vec4<f32> {
  let dimensions = vec2<f32>(textureDimensions(sourceTexture));
  let texel = 1.0 / dimensions;
  var uv = input.uv;

  // Distortion, pixelation and time-varying scanline displacement.
  if (params.effects2.x > 0.0) {
    uv.x += sin(uv.y * max(1.0, params.effects2.x) + params.effects2.y * 6.28318) *
      params.effects.w / max(1.0, dimensions.x);
  }
  if (params.effects2.w > 0.0) {
    let slices = max(1.0, params.effects3.x);
    let row = floor(uv.y * slices);
    let glitch = hash21(vec2<f32>(row, floor(params.effects5.w * 24.0))) - 0.5;
    uv.x += glitch * params.effects2.w / max(1.0, dimensions.x);
  }
  if (params.effects2.z > 1.0) {
    uv = (floor(uv * dimensions / params.effects2.z) + vec2<f32>(0.5)) *
      params.effects2.z / dimensions;
  }

  var color = textureSample(sourceTexture, linearSampler, uv);
  // Five-tap Gaussian-like blur and a lightweight unsharp mask.
  if (params.effects.y > 0.5) {
    let offset = texel * params.effects.y;
    color = color * 0.4
      + textureSample(sourceTexture, linearSampler, uv + vec2<f32>(offset.x, 0.0)) * 0.15
      + textureSample(sourceTexture, linearSampler, uv - vec2<f32>(offset.x, 0.0)) * 0.15
      + textureSample(sourceTexture, linearSampler, uv + vec2<f32>(0.0, offset.y)) * 0.15
      + textureSample(sourceTexture, linearSampler, uv - vec2<f32>(0.0, offset.y)) * 0.15;
  }
  if (params.effects5.x > 0.0) {
    let around = (
      textureSample(sourceTexture, linearSampler, uv + vec2<f32>(texel.x, 0.0)).rgb +
      textureSample(sourceTexture, linearSampler, uv - vec2<f32>(texel.x, 0.0)).rgb +
      textureSample(sourceTexture, linearSampler, uv + vec2<f32>(0.0, texel.y)).rgb +
      textureSample(sourceTexture, linearSampler, uv - vec2<f32>(0.0, texel.y)).rgb
    ) * 0.25;
    color.rgb = color.rgb + (color.rgb - around) * clamp(params.effects5.x, 0.0, 2.0);
  }

  // Split colour channels by sub-pixel offsets for chromatic aberration.
  if (params.effects.z > 0.0) {
    let shift = texel * params.effects.z;
    let red = textureSample(sourceTexture, linearSampler, uv + shift).r;
    let blue = textureSample(sourceTexture, linearSampler, uv - shift).b;
    color.r = red;
    color.b = blue;
  }

  color.rgb *= exp2(clamp(params.grade.x, -8.0, 8.0));
  color.rgb = (color.rgb - vec3<f32>(0.5)) * max(0.0, params.grade.y) + vec3<f32>(0.5);
  let luma = dot(color.rgb, vec3<f32>(0.2126, 0.7152, 0.0722));
  color.rgb = mix(vec3<f32>(luma), color.rgb, max(0.0, params.grade.z));

  // Hue rotation matrix.
  let hueCos = cos(params.effects.x);
  let hueSin = sin(params.effects.x);
  let hueMatrix = mat3x3<f32>(
    vec3<f32>(0.213 + hueCos * 0.787 - hueSin * 0.213, 0.213 - hueCos * 0.213 + hueSin * 0.143, 0.213 - hueCos * 0.213 - hueSin * 0.787),
    vec3<f32>(0.715 - hueCos * 0.715 - hueSin * 0.715, 0.715 + hueCos * 0.285 + hueSin * 0.140, 0.715 - hueCos * 0.715 + hueSin * 0.715),
    vec3<f32>(0.072 - hueCos * 0.072 + hueSin * 0.928, 0.072 - hueCos * 0.072 - hueSin * 0.283, 0.072 + hueCos * 0.928 + hueSin * 0.072)
  );
  color.rgb = transpose(hueMatrix) * color.rgb;

  // Sample the imported .cube as a real 3D GPU texture with domain remapping.
  if (params.lutMax.w > 0.5) {
    let lutCoordinate = clamp(
      (color.rgb - params.lutMin.xyz) / max(vec3<f32>(0.000001), params.lutMax.xyz - params.lutMin.xyz),
      vec3<f32>(0.0),
      vec3<f32>(1.0)
    );
    color.rgb = textureSample(lutTexture, linearSampler, lutCoordinate).rgb;
  }

  // Lumetri master/red/green/blue tonal curves.
  if (params.rgbCurveInfo.x > 0.5) {
    let shadowWeight = 1.0 - smoothstep(0.08, 0.62, luma);
    let midtoneWeight = clamp(1.0 - abs(luma - 0.5) / 0.48, 0.0, 1.0);
    let highlightWeight = smoothstep(0.38, 0.94, luma);
    let weights = vec3<f32>(shadowWeight, midtoneWeight, highlightWeight);
    let master = dot(params.rgbCurve0.xyz, weights) * 0.0024;
    let redDelta = (params.rgbCurve0.w * shadowWeight +
      params.rgbCurve1.x * midtoneWeight + params.rgbCurve1.y * highlightWeight) * 0.0024;
    let greenDelta = (params.rgbCurve1.z * shadowWeight +
      params.rgbCurve1.w * midtoneWeight + params.rgbCurve2.x * highlightWeight) * 0.0024;
    let blueDelta = (params.rgbCurve2.y * shadowWeight +
      params.rgbCurve2.z * midtoneWeight + params.rgbCurve2.w * highlightWeight) * 0.0024;
    color.rgb = clamp(
      color.rgb + vec3<f32>(master + redDelta, master + greenDelta, master + blueDelta),
      vec3<f32>(0.0), vec3<f32>(1.0)
    );
  }

  // HSL Secondary uses circular hue distance and a feathered selection.
  if (params.hslInfo.w > 0.5) {
    var hsl = rgbToHsl(color.rgb);
    let center = fract(params.hslInfo.x / 360.0) * 360.0;
    let rawDistance = abs(hsl.x - center);
    let distance = min(rawDistance, 360.0 - rawDistance);
    let halfWidth = clamp(params.hslInfo.y, 5.0, 180.0) * 0.5;
    let feather = max(0.5, clamp(params.hslInfo.z, 0.0, 100.0) * 0.4);
    let weight = 1.0 - smoothstep(halfWidth, halfWidth + feather, distance);
    hsl.x += params.hslAdjust.x * weight;
    let saturationShift = clamp(params.hslAdjust.y, -100.0, 100.0) / 100.0;
    hsl.y += saturationShift * weight * max(0.25, 1.0 - saturationShift * 0.4);
    hsl.z += clamp(params.hslAdjust.z, -100.0, 100.0) / 100.0 * 0.35 * weight;
    color.rgb = hslToRgb(hsl);
  }

  if (params.effects4.w > 1.0) {
    let levels = max(2.0, params.effects4.w);
    color.rgb = floor(color.rgb * (levels - 1.0) + vec3<f32>(0.5)) / (levels - 1.0);
  }
  if (params.effects4.y > 0.0) {
    let warmth = clamp(params.effects4.y, -1.0, 1.0);
    let tint = color.rgb * vec3<f32>(1.0 + warmth * 0.3, 1.0, 1.0 - warmth * 0.3);
    color.rgb = mix(color.rgb, tint, clamp(params.effects4.z, 0.0, 1.0));
  }

  let radial = length((uv - vec2<f32>(0.5)) * vec2<f32>(1.0, dimensions.y / max(1.0, dimensions.x)));
  if (params.effects3.z > 0.0) {
    let vignette = smoothstep(max(0.12, 0.65 - params.effects4.x * 0.25), 0.92, radial);
    color.rgb *= 1.0 - vignette * clamp(params.effects3.z, 0.0, 1.0);
  }

  // Film grain uses an animated screen-space hash, never a CPU pixel readback.
  if (params.effects3.y > 0.0) {
    let grainUv = floor(uv * dimensions / max(1.0, params.effects3.w));
    let grain = (hash21(grainUv + vec2<f32>(params.effects5.w * 17.0)) - 0.5) *
      clamp(params.effects3.y, 0.0, 1.0);
    color.rgb += vec3<f32>(grain);
  }

  // Approximate lens flare as a warm radial halo and a restrained anamorphic streak.
  if (params.effects7.y > 0.0) {
    let flareCenter = vec2<f32>(params.effects7.z, params.effects7.w);
    let delta = uv - flareCenter;
    let distance = length(delta * vec2<f32>(dimensions.x / max(1.0, dimensions.y), 1.0));
    let halo = exp(-distance * 18.0) * params.effects7.y;
    let streak = exp(-abs(delta.y) * 130.0) * exp(-abs(delta.x) * 1.6) * params.effects7.y * 0.18;
    color.rgb += vec3<f32>(1.0, 0.78, 0.48) * (halo * 0.48 + streak);
  }

  // Approximate glow using a 5-tap bright-pass blur.
  if (params.effects6.x > 0.0) {
    let offset = texel * max(1.0, params.effects6.y);
    let neighbours = (
      textureSample(sourceTexture, linearSampler, uv + vec2<f32>(offset.x, 0.0)).rgb +
      textureSample(sourceTexture, linearSampler, uv - vec2<f32>(offset.x, 0.0)).rgb +
      textureSample(sourceTexture, linearSampler, uv + vec2<f32>(0.0, offset.y)).rgb +
      textureSample(sourceTexture, linearSampler, uv - vec2<f32>(0.0, offset.y)).rgb
    ) * 0.25;
    let bright = max(neighbours - vec3<f32>(0.68), vec3<f32>(0.0));
    color.rgb += bright * clamp(params.effects6.x, 0.0, 2.0);
  }

  // A clip-local black drop shadow is sampled behind the layer alpha.
  if (params.effects6.z > 0.0) {
    let shadowUv = uv - vec2<f32>(params.effects6.w, params.effects7.x) / dimensions;
    let shadowAlpha = textureSample(sourceTexture, linearSampler, shadowUv).a *
      clamp(params.effects6.z, 0.0, 1.0) * (1.0 - color.a);
    let sourceAlpha = color.a;
    let outputAlpha = sourceAlpha + shadowAlpha;
    color.rgb = color.rgb * sourceAlpha / max(0.0001, outputAlpha);
    color.a = outputAlpha;
  }

  // A low-cost highlight halation approximation.
  if (params.effects5.y > 0.0) {
    let highlight = max(0.0, max(max(color.r, color.g), color.b) - 0.72);
    color.rgb += vec3<f32>(highlight * params.effects5.y, highlight * params.effects5.y * 0.2, 0.0);
  }

  let matteSample = textureSample(matteTexture, linearSampler, uv).r;
  let matteAlpha = select(matteSample, 1.0 - matteSample, params.mask.w > 0.5);
  let keyDistance = distance(color.rgb, params.key.rgb);
  let keyAlpha = select(
    1.0,
    smoothstep(params.mask.x, params.mask.x + max(0.0001, params.mask.y), keyDistance),
    params.mask.z > 0.5
  );
  color.a *= clamp(params.grade.w, 0.0, 1.0) * matteAlpha * keyAlpha;
  return color;
}
`;

// WebCodecs VideoFrames can be sampled as texture_external without first
// copying their pixels into an intermediate texture_2d resource.
const EXTERNAL_VIDEO_COMPOSITOR_SHADER = COMPOSITOR_SHADER
  .replace('var sourceTexture: texture_2d<f32>;', 'var sourceTexture: texture_external;')
  .replaceAll('textureSample(sourceTexture, linearSampler, ', 'textureSampleBaseClampToEdge(sourceTexture, linearSampler, ')
  .replaceAll('textureDimensions(sourceTexture)', 'params.sourceInfo.xy');

function getSourceSize(source: CanvasImageSource): { width: number; height: number } {
  const value = source as unknown as {
    width?: number; height?: number; videoWidth?: number; videoHeight?: number;
    naturalWidth?: number; naturalHeight?: number; displayWidth?: number; displayHeight?: number;
  };
  return {
    width: Math.max(1, value.width ?? value.videoWidth ?? value.naturalWidth ?? value.displayWidth ?? 1),
    height: Math.max(1, value.height ?? value.videoHeight ?? value.naturalHeight ?? value.displayHeight ?? 1),
  };
}

function parseBackground(value?: string): { r: number; g: number; b: number; a: number } {
  if (!value || value === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  const hex = /^#?([0-9a-f]{6})$/i.exec(value.trim());
  if (hex) {
    const n = Number.parseInt(hex[1], 16);
    return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255, a: 1 };
  }
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(value);
  if (rgb) return {
    r: Math.min(255, Number(rgb[1])) / 255,
    g: Math.min(255, Number(rgb[2])) / 255,
    b: Math.min(255, Number(rgb[3])) / 255,
    a: rgb[4] === undefined ? 1 : Math.max(0, Math.min(1, Number(rgb[4]))),
  };
  return { r: 0.035, g: 0.04, b: 0.05, a: 1 };
}

function normalizeBlendMode(mode: GpuFrameLayer['blendMode']): 'normal' | 'multiply' | 'screen' | 'add' {
  if (mode === 'multiply' || mode === 'overlay') return 'multiply';
  if (mode === 'screen') return 'screen';
  if (mode === 'add') return 'add';
  return 'normal';
}

export class WebGpuCompositor {
  private device: GpuCompositorDevice | null = null;
  private context: GpuCompositorContext | null = null;
  private pipelines = new Map<string, { getBindGroupLayout(index: number): unknown }>();
  private externalVideoPipelines = new Map<string, { getBindGroupLayout(index: number): unknown }>();
  private sampler: unknown;
  private whiteMatte: GpuTextureLike | null = null;
  private identityLut: GpuTextureLike | null = null;
  private depthTexture: GpuTextureLike | null = null;
  private depthWidth = 0;
  private depthHeight = 0;
  private readonly resources = new Map<string, LayerResources>();
  private disposed = false;

  async initialize(canvas: HTMLCanvasElement): Promise<boolean> {
    if (this.disposed) return false;
    const context = (canvas as HTMLCanvasElement & { getContext(type: string): unknown }).getContext('webgpu') as GpuCompositorContext | null;
    if (!context) return false;
    try {
      const shared = await getSharedWebGpuDevice();
      if (!shared || this.disposed) return false;
      const device = shared.device as GpuCompositorDevice;
      const format = shared.format;
      const module = device.createShaderModule({ code: COMPOSITOR_SHADER });
      const externalVideoModule = typeof device.importExternalTexture === 'function'
        ? device.createShaderModule({ code: EXTERNAL_VIDEO_COMPOSITOR_SHADER })
        : null;
      type BlendFactor = 'src-alpha' | 'one-minus-src-alpha' | 'dst' | 'one' | 'one-minus-src';
      type BlendComponent = { srcFactor: BlendFactor; dstFactor: BlendFactor; operation: 'add' };
      const blendStates: Record<string, { color: BlendComponent; alpha: BlendComponent }> = {
        normal: {
          color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
          alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
        },
        multiply: {
          color: { srcFactor: 'dst', dstFactor: 'one-minus-src-alpha', operation: 'add' },
          alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
        },
        screen: {
          color: { srcFactor: 'one', dstFactor: 'one-minus-src', operation: 'add' },
          alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
        },
        add: {
          color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
          alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
        },
      };
      for (const [name, blend] of Object.entries(blendStates)) {
        this.pipelines.set(name, device.createRenderPipeline({
          layout: 'auto',
          vertex: {
            module,
            entryPoint: 'vertexMain',
            buffers: [{
              arrayStride: 20,
              attributes: [
                { shaderLocation: 0, offset: 0, format: 'float32x3' },
                { shaderLocation: 1, offset: 12, format: 'float32x2' },
              ],
            }],
          },
          fragment: { module, entryPoint: 'fragmentMain', targets: [{ format, blend }] },
          primitive: { topology: 'triangle-list', cullMode: 'none' },
          depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less-equal' },
        }));
        if (externalVideoModule) {
          this.externalVideoPipelines.set(name, device.createRenderPipeline({
            layout: 'auto',
            vertex: {
              module: externalVideoModule,
              entryPoint: 'vertexMain',
              buffers: [{
                arrayStride: 20,
                attributes: [
                  { shaderLocation: 0, offset: 0, format: 'float32x3' },
                  { shaderLocation: 1, offset: 12, format: 'float32x2' },
                ],
              }],
            },
            fragment: { module: externalVideoModule, entryPoint: 'fragmentMain', targets: [{ format, blend }] },
            primitive: { topology: 'triangle-list', cullMode: 'none' },
            depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less-equal' },
          }));
        }
      }
      this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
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
      this.identityLut = device.createTexture({
        size: { width: 2, height: 2, depthOrArrayLayers: 2 },
        dimension: '3d',
        format: 'rgba8unorm',
        usage: 0x02 | 0x04,
      });
      const identityPixels = new Uint8Array(2 * 2 * 2 * 4);
      for (let blue = 0; blue < 2; blue++) {
        for (let green = 0; green < 2; green++) {
          for (let red = 0; red < 2; red++) {
            const offset = (red + green * 2 + blue * 4) * 4;
            identityPixels[offset] = red * 255;
            identityPixels[offset + 1] = green * 255;
            identityPixels[offset + 2] = blue * 255;
            identityPixels[offset + 3] = 255;
          }
        }
      }
      device.queue.writeTexture(
        { texture: this.identityLut },
        identityPixels,
        { bytesPerRow: 8, rowsPerImage: 2 },
        { width: 2, height: 2, depthOrArrayLayers: 2 },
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

  private ensureLayerResources(id: string, source: CanvasImageSource, matte?: CanvasImageSource, externalVideo = false): LayerResources {
    const sourceSize = getSourceSize(source);
    const previous = this.resources.get(id);
    let resources = previous;
    if (!resources || resources.sourceWidth !== sourceSize.width || resources.sourceHeight !== sourceSize.height || resources.externalVideo !== externalVideo) {
      resources?.source.destroy();
      resources?.matte?.destroy();
      resources?.lut?.destroy();
      resources?.uniform.destroy();
      resources?.vertex.destroy();
      resources = {
        source: this.device!.createTexture({
          size: { width: externalVideo ? 1 : sourceSize.width, height: externalVideo ? 1 : sourceSize.height, depthOrArrayLayers: 1 },
          format: 'rgba8unorm',
          usage: 0x02 | 0x04,
        }),
        sourceWidth: sourceSize.width,
        sourceHeight: sourceSize.height,
        externalVideo,
        matte: null,
        matteWidth: 0,
        matteHeight: 0,
        lut: null,
        lutSize: 0,
        lutSource: null,
        uniform: this.device!.createBuffer({ size: 304, usage: 0x40 | 0x08 }),
        vertex: this.device!.createBuffer({ size: QUAD.byteLength, usage: 0x20 | 0x08 }),
        vertexBytes: QUAD.byteLength,
        vertexCount: 6,
      };
      this.resources.set(id, resources);
    }

    if (matte) {
      const matteSize = getSourceSize(matte);
      if (!resources.matte || resources.matteWidth !== matteSize.width || resources.matteHeight !== matteSize.height) {
        resources.matte?.destroy();
        resources.matte = this.device!.createTexture({
          size: { width: matteSize.width, height: matteSize.height, depthOrArrayLayers: 1 },
          format: 'rgba8unorm',
          usage: 0x02 | 0x04,
        });
        resources.matteWidth = matteSize.width;
        resources.matteHeight = matteSize.height;
      }
    } else if (resources.matte) {
      resources.matte.destroy();
      resources.matte = null;
      resources.matteWidth = 0;
      resources.matteHeight = 0;
    }
    return resources;
  }

  private ensureLutTexture(resources: LayerResources, lut?: CubeLut): GpuTextureLike {
    if (!lut) {
      resources.lut?.destroy();
      resources.lut = null;
      resources.lutSize = 0;
      resources.lutSource = null;
      return this.identityLut!;
    }
    if (!resources.lut || resources.lutSize !== lut.size || resources.lutSource !== lut) {
      resources.lut?.destroy();
      const texture = this.device!.createTexture({
        size: { width: lut.size, height: lut.size, depthOrArrayLayers: lut.size },
        dimension: '3d',
        format: 'rgba8unorm',
        usage: 0x02 | 0x04,
      });
      this.device!.queue.writeTexture(
        { texture },
        packCubeLutToRGBA8(lut),
        { bytesPerRow: lut.size * 4, rowsPerImage: lut.size },
        { width: lut.size, height: lut.size, depthOrArrayLayers: lut.size },
      );
      resources.lut = texture;
      resources.lutSize = lut.size;
      resources.lutSource = lut;
    }
    return resources.lut;
  }

  private ensureDepth(width: number, height: number): void {
    if (!this.device) return;
    if (this.depthTexture && width === this.depthWidth && height === this.depthHeight) return;
    this.depthTexture?.destroy();
    this.depthTexture = this.device.createTexture({
      size: { width, height, depthOrArrayLayers: 1 },
      format: 'depth32float',
      usage: 0x10,
    });
    this.depthWidth = width;
    this.depthHeight = height;
  }

  private writeLayer(
    layer: GpuFrameLayer,
    outputView: unknown,
    background: { r: number; g: number; b: number; a: number },
    firstLayer: boolean,
    encoder: ReturnType<GpuCompositorDevice['createCommandEncoder']>,
  ): void {
    const device = this.device!;
    const externalVideo = layer.sourceType === 'external-video-frame' &&
      typeof device.importExternalTexture === 'function' &&
      this.externalVideoPipelines.has(normalizeBlendMode(layer.blendMode));
    const pipelineSet = externalVideo ? this.externalVideoPipelines : this.pipelines;
    const pipeline = pipelineSet.get(normalizeBlendMode(layer.blendMode))!;
    const resources = this.ensureLayerResources(layer.id, layer.source, layer.matte, externalVideo);
    const sourceResource = externalVideo
      ? device.importExternalTexture!({ source: layer.source as VideoFrame })
      : resources.source.createView();
    if (!externalVideo) {
      device.queue.copyExternalImageToTexture(
        { source: layer.source },
        { texture: resources.source },
        { width: resources.sourceWidth, height: resources.sourceHeight },
      );
    }
    const matte = layer.matte ? resources.matte! : this.whiteMatte!;
    if (layer.matte && resources.matte) {
      const matteSize = getSourceSize(layer.matte);
      device.queue.copyExternalImageToTexture(
        { source: layer.matte },
        { texture: matte },
        { width: matteSize.width, height: matteSize.height },
      );
    }

    const grade = layer.grade ?? {};
    const keyColor = grade.chromaKeyColor ?? [0, 1, 0];
    device.queue.writeBuffer(resources.uniform, 0, new Float32Array([
      grade.exposure ?? 0,
      grade.contrast ?? 1,
      grade.saturation ?? 1,
      (grade.opacity ?? 1) * (layer.opacity ?? 1),
      keyColor[0], keyColor[1], keyColor[2], 0,
      grade.chromaKeyThreshold ?? 0.18,
      grade.chromaKeySoftness ?? 0.12,
      grade.chromaKeyColor ? 1 : 0,
      grade.invertMatte ? 1 : 0,
      grade.hueRotation ?? 0,
      Math.max(0, Math.min(48, grade.blurRadius ?? 0)),
      grade.chromaticShift ?? 0,
      grade.waveHeight ?? 0,
      grade.waveWidth ?? 0,
      grade.waveSpeed ?? 0,
      grade.pixelSize ?? 0,
      grade.glitchAmount ?? 0,
      Math.max(1, grade.glitchSlices ?? 8),
      grade.grainAmount ?? 0,
      grade.vignetteAmount ?? 0,
      grade.grainSize ?? 1,
      grade.vignetteSoftness ?? 0.3,
      grade.tintWarmth ?? 0,
      grade.tintAmount ?? 0,
      grade.posterizeLevels ?? 0,
      grade.sharpenAmount ?? 0,
      grade.halationIntensity ?? 0,
      grade.halationSpread ?? 0,
      grade.timeSeconds ?? 0,
      ...(grade.lutData?.domainMin ?? [0, 0, 0]),
      0,
      ...(grade.lutData?.domainMax ?? [1, 1, 1]),
      grade.lutData ? 1 : 0,
      ...(grade.rgbCurves ? [
        grade.rgbCurves.master.shadows,
        grade.rgbCurves.master.midtones,
        grade.rgbCurves.master.highlights,
        grade.rgbCurves.red.shadows,
        grade.rgbCurves.red.midtones,
        grade.rgbCurves.red.highlights,
        grade.rgbCurves.green.shadows,
        grade.rgbCurves.green.midtones,
        grade.rgbCurves.green.highlights,
        grade.rgbCurves.blue.shadows,
        grade.rgbCurves.blue.midtones,
        grade.rgbCurves.blue.highlights,
      ] : new Array(12).fill(0)),
      grade.rgbCurves && [
        grade.rgbCurves.master.shadows, grade.rgbCurves.master.midtones, grade.rgbCurves.master.highlights,
        grade.rgbCurves.red.shadows, grade.rgbCurves.red.midtones, grade.rgbCurves.red.highlights,
        grade.rgbCurves.green.shadows, grade.rgbCurves.green.midtones, grade.rgbCurves.green.highlights,
        grade.rgbCurves.blue.shadows, grade.rgbCurves.blue.midtones, grade.rgbCurves.blue.highlights,
      ].some((value) => Math.abs(value) > 0.01) ? 1 : 0,
      0, 0, 0,
      grade.hslSecondary?.hueCenter ?? 0,
      grade.hslSecondary?.hueWidth ?? 40,
      grade.hslSecondary?.softness ?? 50,
      grade.hslSecondary?.enabled ? 1 : 0,
      grade.hslSecondary?.hueShift ?? 0,
      grade.hslSecondary?.saturation ?? 0,
      grade.hslSecondary?.luminance ?? 0,
      0,
      resources.sourceWidth,
      resources.sourceHeight,
      1 / Math.max(1, resources.sourceWidth),
      1 / Math.max(1, resources.sourceHeight),
      grade.glowIntensity ?? 0,
      grade.glowRadius ?? 16,
      grade.shadowOpacity ?? 0,
      grade.shadowOffsetX ?? 0,
      grade.shadowOffsetY ?? 0,
      grade.lensFlareIntensity ?? 0,
      grade.lensFlareX ?? 0.5,
      grade.lensFlareY ?? 0.35,
    ]));

    const vertices = layer.vertices && layer.vertices.length >= 15 ? layer.vertices : QUAD;
    if (vertices.byteLength > resources.vertexBytes) {
      resources.vertex.destroy();
      resources.vertex = device.createBuffer({ size: vertices.byteLength, usage: 0x20 | 0x08 });
      resources.vertexBytes = vertices.byteLength;
    }
    device.queue.writeBuffer(resources.vertex, 0, vertices);
    resources.vertexCount = vertices.length / 5;

    const bindGroup = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: sourceResource },
        { binding: 1, resource: matte.createView() },
        { binding: 2, resource: this.sampler },
        { binding: 3, resource: { buffer: resources.uniform } },
        { binding: 4, resource: this.ensureLutTexture(resources, grade.lutData).createView() },
      ],
    });
    const pass = encoder.beginRenderPass({
      colorAttachments: [{
        view: outputView,
        clearValue: firstLayer ? background : { r: 0, g: 0, b: 0, a: 0 },
        loadOp: firstLayer ? 'clear' : 'load',
        storeOp: 'store',
      }],
      depthStencilAttachment: {
        view: this.depthTexture!.createView(),
        depthClearValue: 1,
        depthLoadOp: firstLayer ? 'clear' : 'load',
        depthStoreOp: 'store',
      },
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bindGroup);
    pass.setVertexBuffer(0, resources.vertex);
    pass.draw(resources.vertexCount);
    pass.end();
  }

  render(canvas: HTMLCanvasElement, layers: GpuFrameLayer[], options: GpuFrameRenderOptions = {}): boolean {
    if (this.disposed || !this.device || !this.context || !this.whiteMatte || this.pipelines.size === 0) return false;
    const overlayLayer: GpuFrameLayer | null = options.overlay
      ? { id: '__kinetix-editor-overlay__', source: options.overlay, opacity: 1 }
      : null;
    const renderLayers = overlayLayer ? [...layers, overlayLayer] : layers;
    const firstSource = renderLayers[0]?.source;
    const sourceSize = firstSource ? getSourceSize(firstSource) : {
      width: options.width ?? canvas.width,
      height: options.height ?? canvas.height,
    };
    const width = Math.max(1, options.width ?? sourceSize.width);
    const height = Math.max(1, options.height ?? sourceSize.height);
    if (width > this.device.limits.maxTextureDimension2D || height > this.device.limits.maxTextureDimension2D) return false;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    this.ensureDepth(width, height);
    const outputView = this.context.getCurrentTexture().createView();
    const background = parseBackground(options.backgroundColor);
    if (renderLayers.length === 0) {
      const encoder = this.device.createCommandEncoder();
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: outputView, clearValue: background, loadOp: 'clear', storeOp: 'store' }],
      });
      pass.end();
      this.device.queue.submit([encoder.finish()]);
    } else {
      // Keep all clip passes in one command buffer so shared depth state is
      // preserved across the complete frame and the GPU can schedule uploads
      // and draws together instead of submitting once per clip.
      const encoder = this.device.createCommandEncoder();
      renderLayers.forEach((layer, index) => {
        this.writeLayer(layer, outputView, background, index === 0, encoder);
      });
      this.device.queue.submit([encoder.finish()]);
    }

    const active = new Set(renderLayers.map((layer) => layer.id));
    for (const [id, resources] of this.resources) {
      if (active.has(id)) continue;
      resources.source.destroy();
      resources.matte?.destroy();
      resources.lut?.destroy();
      resources.uniform.destroy();
      resources.vertex.destroy();
      this.resources.delete(id);
    }
    return true;
  }

  private disposeResources(): void {
    for (const resources of this.resources.values()) {
      resources.source.destroy();
      resources.matte?.destroy();
      resources.uniform.destroy();
      resources.vertex.destroy();
    }
    this.resources.clear();
    this.whiteMatte?.destroy();
    this.identityLut?.destroy();
    this.depthTexture?.destroy();
    this.whiteMatte = null;
    this.identityLut = null;
    this.depthTexture = null;
    this.depthWidth = 0;
    this.depthHeight = 0;
    this.pipelines.clear();
    this.externalVideoPipelines.clear();
    this.device = null;
    this.context = null;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.disposeResources();
  }
}
