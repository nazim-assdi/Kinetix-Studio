export type LinearBlendMode = 'normal' | 'multiply' | 'screen' | 'add';

export interface LinearColorSettings {
  exposureStops?: number;
  contrast?: number;
  saturation?: number;
}

export interface LinearCompositeSettings extends LinearColorSettings {
  blendMode?: LinearBlendMode;
  opacity?: number;
}

export interface LinearCompositor {
  readonly backend: 'webgpu' | 'cpu';
  processFrame(input: Uint8Array | Uint8ClampedArray, width: number, height: number, settings?: LinearColorSettings): Promise<Uint8Array>;
  composite(base: Uint8Array | Uint8ClampedArray, overlay: Uint8Array | Uint8ClampedArray, width: number, height: number, settings?: LinearCompositeSettings): Promise<Uint8Array>;
  destroy(): void;
}

function assertFrame(input: ArrayLike<number>, width: number, height: number): number {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width > 8192 || height > 8192) {
    throw new Error('Linear compositor dimensions must be integers in the 1–8192 range.');
  }
  const bytes = width * height * 4;
  if (!Number.isSafeInteger(bytes) || input.length !== bytes) {
    throw new Error('Linear compositor frame byte count does not match its dimensions.');
  }
  return width * height;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value));
}

function safeColorSettings(settings: LinearColorSettings = {}) {
  return {
    exposureStops: clamp(Number.isFinite(settings.exposureStops) ? settings.exposureStops! : 0, -10, 10),
    contrast: clamp(Number.isFinite(settings.contrast) ? settings.contrast! : 1, 0, 4),
    saturation: clamp(Number.isFinite(settings.saturation) ? settings.saturation! : 1, 0, 4),
  };
}

export function srgbChannelToLinear(value: number): number {
  const channel = clamp(value, 0, 1);
  return channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
}

export function linearChannelToSrgb(value: number): number {
  const channel = clamp(value, 0, 1);
  return channel <= 0.0031308 ? channel * 12.92 : 1.055 * Math.pow(channel, 1 / 2.4) - 0.055;
}

function applyLinearGrade(r: number, g: number, b: number, settings: ReturnType<typeof safeColorSettings>) {
  const exposure = Math.pow(2, settings.exposureStops);
  const red = r * exposure;
  const green = g * exposure;
  const blue = b * exposure;
  const luminance = red * 0.2126 + green * 0.7152 + blue * 0.0722;
  const contrastRed = Math.max(0, (red - 0.18) * settings.contrast + 0.18);
  const contrastGreen = Math.max(0, (green - 0.18) * settings.contrast + 0.18);
  const contrastBlue = Math.max(0, (blue - 0.18) * settings.contrast + 0.18);
  const contrastLuma = Math.max(0, (luminance - 0.18) * settings.contrast + 0.18);
  return [
    Math.max(0, contrastLuma + (contrastRed - contrastLuma) * settings.saturation),
    Math.max(0, contrastLuma + (contrastGreen - contrastLuma) * settings.saturation),
    Math.max(0, contrastLuma + (contrastBlue - contrastLuma) * settings.saturation),
  ] as const;
}

export function processFrameCpu(
  input: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  rawSettings: LinearColorSettings = {}
): Uint8Array {
  assertFrame(input, width, height);
  const settings = safeColorSettings(rawSettings);
  const output = new Uint8Array(input.length);
  const identity = settings.exposureStops === 0 && settings.contrast === 1 && settings.saturation === 1;
  if (identity) return output.set(input), output;
  for (let index = 0; index < input.length; index += 4) {
    const alpha = input[index + 3];
    if (alpha === 0) {
      output[index] = 0; output[index + 1] = 0; output[index + 2] = 0; output[index + 3] = 0;
      continue;
    }
    const graded = applyLinearGrade(
      srgbChannelToLinear(input[index] / 255),
      srgbChannelToLinear(input[index + 1] / 255),
      srgbChannelToLinear(input[index + 2] / 255),
      settings
    );
    output[index] = Math.round(linearChannelToSrgb(graded[0]) * 255);
    output[index + 1] = Math.round(linearChannelToSrgb(graded[1]) * 255);
    output[index + 2] = Math.round(linearChannelToSrgb(graded[2]) * 255);
    output[index + 3] = alpha;
  }
  return output;
}

export function compositeFramesCpu(
  base: Uint8Array | Uint8ClampedArray,
  overlay: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  rawSettings: LinearCompositeSettings = {}
): Uint8Array {
  assertFrame(base, width, height);
  assertFrame(overlay, width, height);
  const settings = safeColorSettings(rawSettings);
  const blendMode = rawSettings.blendMode ?? 'normal';
  const opacity = clamp(Number.isFinite(rawSettings.opacity) ? rawSettings.opacity! : 1, 0, 1);
  const output = new Uint8Array(base.length);
  for (let index = 0; index < base.length; index += 4) {
    const baseAlpha = base[index + 3] / 255;
    const overlayAlpha = overlay[index + 3] / 255 * opacity;
    const outAlpha = overlayAlpha + baseAlpha * (1 - overlayAlpha);
    if (outAlpha <= 0) {
      output.fill(0, index, index + 4);
      continue;
    }
    const result: number[] = [];
    for (let channel = 0; channel < 3; channel++) {
      const backdrop = srgbChannelToLinear(base[index + channel] / 255);
      const source = srgbChannelToLinear(overlay[index + channel] / 255);
      const blended = blendMode === 'multiply'
        ? backdrop * source
        : blendMode === 'screen'
          ? 1 - (1 - backdrop) * (1 - source)
          : blendMode === 'add'
            ? Math.min(1, backdrop + source)
            : source;
      const premultiplied = blended * overlayAlpha + backdrop * baseAlpha * (1 - overlayAlpha);
      result.push(premultiplied / outAlpha);
    }
    const graded = applyLinearGrade(result[0], result[1], result[2], settings);
    output[index] = Math.round(linearChannelToSrgb(graded[0]) * 255);
    output[index + 1] = Math.round(linearChannelToSrgb(graded[1]) * 255);
    output[index + 2] = Math.round(linearChannelToSrgb(graded[2]) * 255);
    output[index + 3] = Math.round(outAlpha * 255);
  }
  return output;
}

interface GpuBufferLike {
  mapAsync(mode: number): Promise<void>;
  getMappedRange(): ArrayBuffer;
  unmap(): void;
  destroy(): void;
}
interface GpuQueueLike {
  writeBuffer(buffer: GpuBufferLike, offset: number, data: ArrayBuffer | ArrayBufferView): void;
  submit(commands: unknown[]): void;
}
interface GpuPipelineLike { getBindGroupLayout(index: number): unknown; }
interface GpuEncoderLike {
  beginComputePass(): {
    setPipeline(pipeline: unknown): void;
    setBindGroup(index: number, group: unknown): void;
    dispatchWorkgroups(x: number): void;
    end(): void;
  };
  copyBufferToBuffer(source: GpuBufferLike, sourceOffset: number, destination: GpuBufferLike, destinationOffset: number, size: number): void;
  finish(): unknown;
}
interface GpuDeviceLike {
  queue: GpuQueueLike;
  lost: Promise<unknown>;
  createBuffer(options: { label?: string; size: number; usage: number }): GpuBufferLike;
  createShaderModule(options: { label?: string; code: string }): { getCompilationInfo?: () => Promise<{ messages: Array<{ type: string; message: string }> }> };
  createComputePipeline(options: { label?: string; layout: string; compute: { module: unknown; entryPoint: string } }): GpuPipelineLike;
  createBindGroup(options: { layout: unknown; entries: Array<{ binding: number; resource: { buffer: GpuBufferLike } }>; label?: string }): unknown;
  createCommandEncoder(): GpuEncoderLike;
  destroy(): void;
}
interface GpuAdapterLike { requestDevice(): Promise<GpuDeviceLike>; }
interface GpuApiLike { requestAdapter(): Promise<GpuAdapterLike | null>; }
interface GpuRuntimeLike { gpu?: GpuApiLike; }

const GPU_BUFFER = { MAP_READ: 0x0001, COPY_SRC: 0x0004, COPY_DST: 0x0008, UNIFORM: 0x0040, STORAGE: 0x0080 };
const GPU_MAP_READ = 1;

const COLOR_WGSL = `
struct Params {
  width: u32,
  height: u32,
  exposure: f32,
  contrast: f32,
  saturation: f32,
  mode: u32,
  opacity: f32,
  blendMode: u32,
};
@group(0) @binding(0) var<storage, read> basePixels: array<u32>;
@group(0) @binding(1) var<storage, read> overlayPixels: array<u32>;
@group(0) @binding(2) var<storage, read_write> outputPixels: array<u32>;
@group(0) @binding(3) var<uniform> params: Params;

fn channelLinear(s: f32) -> f32 {
  return select(pow((s + 0.055) / 1.055, 2.4), s / 12.92, s <= 0.04045);
}
fn channelSrgb(l: f32) -> f32 {
  let value = clamp(l, 0.0, 1.0);
  return select(1.055 * pow(value, 1.0 / 2.4) - 0.055, value * 12.92, value <= 0.0031308);
}
fn packBytes(r: f32, g: f32, b: f32, a: f32) -> u32 {
  let ri = u32(round(clamp(r, 0.0, 1.0) * 255.0));
  let gi = u32(round(clamp(g, 0.0, 1.0) * 255.0));
  let bi = u32(round(clamp(b, 0.0, 1.0) * 255.0));
  let ai = u32(round(clamp(a, 0.0, 1.0) * 255.0));
  return ri | (gi << 8u) | (bi << 16u) | (ai << 24u);
}
fn grade(r: f32, g: f32, b: f32) -> vec3<f32> {
  let exposure = exp2(params.exposure);
  let red = r * exposure;
  let green = g * exposure;
  let blue = b * exposure;
  let luma = red * 0.2126 + green * 0.7152 + blue * 0.0722;
  let cr = max(0.0, (red - 0.18) * params.contrast + 0.18);
  let cg = max(0.0, (green - 0.18) * params.contrast + 0.18);
  let cb = max(0.0, (blue - 0.18) * params.contrast + 0.18);
  let cl = max(0.0, (luma - 0.18) * params.contrast + 0.18);
  return vec3<f32>(
    cl + (cr - cl) * params.saturation,
    cl + (cg - cl) * params.saturation,
    cl + (cb - cl) * params.saturation
  );
}
fn blend(backdrop: f32, source: f32) -> f32 {
  switch params.blendMode {
    case 1u: { return backdrop * source; }
    case 2u: { return 1.0 - (1.0 - backdrop) * (1.0 - source); }
    case 3u: { return min(1.0, backdrop + source); }
    default: { return source; }
  }
}
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) globalId: vec3<u32>) {
  let index = globalId.x;
  let count = params.width * params.height;
  if (index >= count) { return; }
  let base = basePixels[index];
  let br = channelLinear(f32(base & 255u) / 255.0);
  let bg = channelLinear(f32((base >> 8u) & 255u) / 255.0);
  let bb = channelLinear(f32((base >> 16u) & 255u) / 255.0);
  let ba = f32((base >> 24u) & 255u) / 255.0;
  var r = br; var g = bg; var b = bb; var alpha = ba;
  if (params.mode == 1u) {
    let src = overlayPixels[index];
    let sr = channelLinear(f32(src & 255u) / 255.0);
    let sg = channelLinear(f32((src >> 8u) & 255u) / 255.0);
    let sb = channelLinear(f32((src >> 16u) & 255u) / 255.0);
    let sa = f32((src >> 24u) & 255u) / 255.0 * params.opacity;
    alpha = sa + ba * (1.0 - sa);
    if (alpha > 0.000001) {
      r = (blend(br, sr) * sa + br * ba * (1.0 - sa)) / alpha;
      g = (blend(bg, sg) * sa + bg * ba * (1.0 - sa)) / alpha;
      b = (blend(bb, sb) * sa + bb * ba * (1.0 - sa)) / alpha;
    } else {
      r = 0.0; g = 0.0; b = 0.0;
    }
  }
  if (alpha <= 0.000001) {
    outputPixels[index] = 0u;
    return;
  }
  let graded = grade(r, g, b);
  outputPixels[index] = packBytes(channelSrgb(graded.x), channelSrgb(graded.y), channelSrgb(graded.z), alpha);
}
`;

export async function createLinearCompositor(preferGpu = true): Promise<LinearCompositor> {
  let device: GpuDeviceLike | null = null;
  let pipeline: GpuPipelineLike | null = null;
  let buffers: { size: number; base: GpuBufferLike; overlay: GpuBufferLike; output: GpuBufferLike; readback: GpuBufferLike; uniform: GpuBufferLike } | null = null;
  let isDestroyed = false;
  let gpuUnavailable = !preferGpu;

  const destroyBuffers = () => {
    if (!buffers) return;
    buffers.base.destroy();
    buffers.overlay.destroy();
    buffers.output.destroy();
    buffers.readback.destroy();
    buffers.uniform.destroy();
    buffers = null;
  };
  const disableGpu = () => {
    destroyBuffers();
    try { device?.destroy(); } catch { /* Device may already be lost. */ }
    device = null;
    pipeline = null;
    gpuUnavailable = true;
  };

  if (preferGpu) {
    try {
      const runtime = (typeof navigator === 'undefined' ? undefined : navigator) as unknown as GpuRuntimeLike | undefined;
      const adapter = await runtime?.gpu?.requestAdapter();
      if (adapter) {
        device = await adapter.requestDevice();
        const module = device.createShaderModule({ label: 'Kinetix linear-light compositor WGSL', code: COLOR_WGSL });
        if (module.getCompilationInfo) {
          const info = await module.getCompilationInfo();
          const errors = info.messages.filter((message) => message.type === 'error');
          if (errors.length) throw new Error(errors.map((item) => item.message).join('\n'));
        }
        pipeline = device.createComputePipeline({ label: 'Kinetix linear-light composite pipeline', layout: 'auto', compute: { module, entryPoint: 'main' } });
        void device.lost.then(() => disableGpu()).catch(() => disableGpu());
      } else {
        gpuUnavailable = true;
      }
    } catch {
      disableGpu();
    }
  }

  async function runGpu(
    base: Uint8Array | Uint8ClampedArray,
    overlay: Uint8Array | Uint8ClampedArray | null,
    width: number,
    height: number,
    rawSettings: LinearCompositeSettings,
    mode: 0 | 1
  ): Promise<Uint8Array> {
    if (!device || !pipeline || gpuUnavailable || isDestroyed) {
      return mode === 0
        ? processFrameCpu(base, width, height, rawSettings)
        : compositeFramesCpu(base, overlay!, width, height, rawSettings);
    }
    const pixelCount = assertFrame(base, width, height);
    if (overlay) assertFrame(overlay, width, height);
    const byteSize = pixelCount * 4;
    const bufferSize = Math.ceil(byteSize / 4) * 4;
    if (!buffers || buffers.size !== bufferSize) {
      destroyBuffers();
      buffers = {
        size: bufferSize,
        base: device.createBuffer({ label: 'Kinetix compositor base pixels', size: bufferSize, usage: GPU_BUFFER.STORAGE | GPU_BUFFER.COPY_DST }),
        overlay: device.createBuffer({ label: 'Kinetix compositor overlay pixels', size: bufferSize, usage: GPU_BUFFER.STORAGE | GPU_BUFFER.COPY_DST }),
        output: device.createBuffer({ label: 'Kinetix compositor output pixels', size: bufferSize, usage: GPU_BUFFER.STORAGE | GPU_BUFFER.COPY_SRC }),
        readback: device.createBuffer({ label: 'Kinetix compositor readback', size: bufferSize, usage: GPU_BUFFER.MAP_READ | GPU_BUFFER.COPY_DST }),
        uniform: device.createBuffer({ label: 'Kinetix compositor parameters', size: 32, usage: GPU_BUFFER.UNIFORM | GPU_BUFFER.COPY_DST }),
      };
    }
    const settings = safeColorSettings(rawSettings);
    const blendMode = rawSettings.blendMode ?? 'normal';
    const blendModeId = blendMode === 'multiply' ? 1 : blendMode === 'screen' ? 2 : blendMode === 'add' ? 3 : 0;
    const uniform = new ArrayBuffer(32);
    const view = new DataView(uniform);
    view.setUint32(0, width, true);
    view.setUint32(4, height, true);
    view.setFloat32(8, settings.exposureStops, true);
    view.setFloat32(12, settings.contrast, true);
    view.setFloat32(16, settings.saturation, true);
    view.setUint32(20, mode, true);
    view.setFloat32(24, clamp(Number.isFinite(rawSettings.opacity) ? rawSettings.opacity! : 1, 0, 1), true);
    view.setUint32(28, blendModeId, true);

    try {
      device.queue.writeBuffer(buffers.base, 0, base);
      device.queue.writeBuffer(buffers.overlay, 0, overlay ?? new Uint8Array(byteSize));
      device.queue.writeBuffer(buffers.uniform, 0, uniform);
      const bindGroup = device.createBindGroup({
        label: 'Kinetix linear compositor frame bindings',
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: buffers.base } },
          { binding: 1, resource: { buffer: buffers.overlay } },
          { binding: 2, resource: { buffer: buffers.output } },
          { binding: 3, resource: { buffer: buffers.uniform } },
        ],
      });
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      pass.dispatchWorkgroups(Math.ceil(pixelCount / 64));
      pass.end();
      encoder.copyBufferToBuffer(buffers.output, 0, buffers.readback, 0, bufferSize);
      device.queue.submit([encoder.finish()]);
      await buffers.readback.mapAsync(GPU_MAP_READ);
      const mapped = buffers.readback.getMappedRange();
      const output = new Uint8Array(mapped.slice(0, byteSize));
      buffers.readback.unmap();
      return output;
    } catch {
      disableGpu();
      return mode === 0
        ? processFrameCpu(base, width, height, rawSettings)
        : compositeFramesCpu(base, overlay!, width, height, rawSettings);
    }
  }

  return {
    get backend() { return device && pipeline && !gpuUnavailable && !isDestroyed ? 'webgpu' : 'cpu'; },
    async processFrame(input, width, height, settings = {}) {
      if (isDestroyed) throw new Error('Linear compositor has been destroyed.');
      return runGpu(input, null, width, height, settings, 0);
    },
    async composite(base, overlay, width, height, settings = {}) {
      if (isDestroyed) throw new Error('Linear compositor has been destroyed.');
      return runGpu(base, overlay, width, height, settings, 1);
    },
    destroy() {
      isDestroyed = true;
      disableGpu();
    },
  };
}
