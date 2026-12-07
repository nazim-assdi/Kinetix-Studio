/**
 * Float32 linear-light timeline compositor.
 *
 * Pixel layout is straight-alpha RGBA in scene-linear working values. RGB values
 * are intentionally not clamped to [0, 1], so highlights above display white
 * survive through grading and compositing until an explicit display transform.
 */
export type HdrBlendMode = 'normal' | 'multiply' | 'screen' | 'add';
export type HdrPrimaries = 'rec709' | 'rec2020';

export interface HdrCompositeSettings {
  opacity?: number;
  exposureStops?: number;
  contrast?: number;
  saturation?: number;
  blendMode?: HdrBlendMode;
  primaries?: HdrPrimaries;
}

export interface HdrTimelineCompositor {
  readonly backend: 'webgpu' | 'cpu';
  composite(
    base: Float32Array,
    overlay: Float32Array,
    width: number,
    height: number,
    settings?: HdrCompositeSettings
  ): Promise<Float32Array>;
  destroy(): void;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

function validateFrame(frame: Float32Array, width: number, height: number): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > 8192 || height > 8192 || width * height > 16_777_216) {
    throw new RangeError('HDR compositor dimensions must be positive and no larger than 16 megapixels.');
  }
  if (!(frame instanceof Float32Array) || frame.length !== width * height * 4) {
    throw new RangeError('HDR compositor frame must contain width × height × 4 Float32 values.');
  }
  for (let i = 0; i < frame.length; i++) {
    if (!Number.isFinite(frame[i])) throw new TypeError('HDR compositor frame contains a non-finite channel value.');
  }
}

function normalizeSettings(raw: HdrCompositeSettings = {}) {
  return {
    opacity: clamp(Number.isFinite(raw.opacity) ? raw.opacity! : 1, 0, 1),
    exposureStops: clamp(Number.isFinite(raw.exposureStops) ? raw.exposureStops! : 0, -20, 20),
    contrast: clamp(Number.isFinite(raw.contrast) ? raw.contrast! : 1, 0, 8),
    saturation: clamp(Number.isFinite(raw.saturation) ? raw.saturation! : 1, 0, 8),
    blendMode: raw.blendMode ?? 'normal',
    primaries: raw.primaries ?? 'rec709',
  };
}

function gradeLinear(r: number, g: number, b: number, s: ReturnType<typeof normalizeSettings>) {
  const exposure = 2 ** s.exposureStops;
  r *= exposure; g *= exposure; b *= exposure;
  const coeff = s.primaries === 'rec2020'
    ? [0.2627, 0.6780, 0.0593]
    : [0.2126, 0.7152, 0.0722];
  const luma = r * coeff[0] + g * coeff[1] + b * coeff[2];
  const cr = (r - 0.18) * s.contrast + 0.18;
  const cg = (g - 0.18) * s.contrast + 0.18;
  const cb = (b - 0.18) * s.contrast + 0.18;
  const cl = (luma - 0.18) * s.contrast + 0.18;
  return [
    cl + (cr - cl) * s.saturation,
    cl + (cg - cl) * s.saturation,
    cl + (cb - cl) * s.saturation,
  ] as const;
}

export function compositeHdrCpu(
  base: Float32Array,
  overlay: Float32Array,
  width: number,
  height: number,
  rawSettings: HdrCompositeSettings = {}
): Float32Array {
  validateFrame(base, width, height);
  validateFrame(overlay, width, height);
  const s = normalizeSettings(rawSettings);
  const out = new Float32Array(base.length);
  const blend = (a: number, b: number) => s.blendMode === 'multiply' ? a * b
    : s.blendMode === 'screen' ? a + b - a * b
      : s.blendMode === 'add' ? a + b : b;
  for (let i = 0; i < base.length; i += 4) {
    const ba = clamp(base[i + 3], 0, 1);
    const oa = clamp(overlay[i + 3] * s.opacity, 0, 1);
    const alpha = oa + ba * (1 - oa);
    out[i + 3] = alpha;
    if (alpha <= 1e-8) continue;
    const rgb = [0, 1, 2].map((channel) => {
      const b = base[i + channel];
      const o = overlay[i + channel];
      return (blend(b, o) * oa + b * ba * (1 - oa)) / alpha;
    });
    const graded = gradeLinear(rgb[0], rgb[1], rgb[2], s);
    out[i] = graded[0]; out[i + 1] = graded[1]; out[i + 2] = graded[2];
  }
  return out;
}

export function srgb8ToLinearFloat32(input: Uint8ClampedArray | Uint8Array): Float32Array {
  const output = new Float32Array(input.length);
  for (let index = 0; index < input.length; index += 4) {
    for (let channel = 0; channel < 3; channel++) {
      const encoded = input[index + channel] / 255;
      output[index + channel] = encoded <= 0.04045
        ? encoded / 12.92
        : ((encoded + 0.055) / 1.055) ** 2.4;
    }
    output[index + 3] = input[index + 3] / 255;
  }
  return output;
}

function toneMapForSdrDisplay(value: number): number {
  const linear = Math.max(0, Number.isFinite(value) ? value : 0);
  if (linear <= 0.75) return linear;
  // Shoulder is only used when the frame actually contains HDR headroom.
  // For an SDR-only frame the display transform remains an identity operation.
  const shoulder = 1 - Math.exp(-4);
  return Math.min(1, 0.75 + 0.25 * (1 - Math.exp(-4 * (linear - 0.75))) / shoulder);
}

/** Converts scene-linear Float32 RGBA to an SDR sRGB preview without clipping values above 1 before the display shoulder. */
export function linearFloat32ToSrgb8Display(input: Float32Array): Uint8ClampedArray {
  if (input.length % 4 !== 0) throw new RangeError('Display transform expects RGBA Float32 pixels.');
  const output = new Uint8ClampedArray(input.length);
  let containsHdrHighlights = false;
  for (let index = 0; index < input.length; index += 4) {
    if (input[index] > 1.000001 || input[index + 1] > 1.000001 || input[index + 2] > 1.000001) {
      containsHdrHighlights = true;
      break;
    }
  }
  for (let index = 0; index < input.length; index += 4) {
    for (let channel = 0; channel < 3; channel++) {
      const source = Number.isFinite(input[index + channel]) ? Math.max(0, input[index + channel]) : 0;
      const linear = containsHdrHighlights ? toneMapForSdrDisplay(source) : clamp(source, 0, 1);
      const encoded = linear <= 0.0031308
        ? linear * 12.92
        : 1.055 * (linear ** (1 / 2.4)) - 0.055;
      output[index + channel] = Math.round(clamp(encoded, 0, 1) * 255);
    }
    output[index + 3] = Math.round(clamp(input[index + 3], 0, 1) * 255);
  }
  return output;
}

function pqEncodeNits(nits: number): number {
  const m1 = 2610 / 16384;
  const m2 = 2523 / 32;
  const c1 = 3424 / 4096;
  const c2 = 2413 / 128;
  const c3 = 2392 / 128;
  const normalized = clamp(nits / 10_000, 0, 1);
  const power = normalized ** m1;
  return ((c1 + c2 * power) / (1 + c3 * power)) ** m2;
}

/**
 * Encodes scene-linear Rec.709 Float32 pixels as 16-bit RGBA carrying
 * Rec.2020/PQ (ST 2084). 1.0 scene-linear is mapped to paper white (100 nits);
 * values above 1.0 use the available HDR headroom up to the 1,000-nit ceiling.
 */
export function encodeHdr10Rec2020Rgba64(
  input: Float32Array,
  paperWhiteNits = 100,
  masteringPeakNits = 1000
): Uint16Array {
  if (input.length % 4 !== 0) throw new RangeError('HDR10 encoder expects RGBA Float32 pixels.');
  if (!Number.isFinite(paperWhiteNits) || paperWhiteNits < 80 || paperWhiteNits > 400 ||
      !Number.isFinite(masteringPeakNits) || masteringPeakNits < paperWhiteNits || masteringPeakNits > 10_000) {
    throw new RangeError('HDR10 paper white / mastering peak settings are outside supported bounds.');
  }
  const output = new Uint16Array(input.length);
  for (let index = 0; index < input.length; index += 4) {
    const r = Math.max(0, Number.isFinite(input[index]) ? input[index] : 0);
    const g = Math.max(0, Number.isFinite(input[index + 1]) ? input[index + 1] : 0);
    const b = Math.max(0, Number.isFinite(input[index + 2]) ? input[index + 2] : 0);
    // Linear Rec.709 -> linear Rec.2020.
    const r2020 = 0.627404 * r + 0.329282 * g + 0.043314 * b;
    const g2020 = 0.069097 * r + 0.919540 * g + 0.011363 * b;
    const b2020 = 0.016391 * r + 0.088013 * g + 0.895596 * b;
    output[index] = Math.round(pqEncodeNits(Math.min(masteringPeakNits, r2020 * paperWhiteNits)) * 65535);
    output[index + 1] = Math.round(pqEncodeNits(Math.min(masteringPeakNits, g2020 * paperWhiteNits)) * 65535);
    output[index + 2] = Math.round(pqEncodeNits(Math.min(masteringPeakNits, b2020 * paperWhiteNits)) * 65535);
    output[index + 3] = Math.round(clamp(Number.isFinite(input[index + 3]) ? input[index + 3] : 0, 0, 1) * 65535);
  }
  return output;
}

type GpuBuffer = {
  mapAsync(mode: number): Promise<void>;
  getMappedRange(): ArrayBuffer;
  unmap(): void;
  destroy(): void;
};
type GpuDevice = {
  queue: {
    writeBuffer(buffer: GpuBuffer, offset: number, data: ArrayBuffer | ArrayBufferView): void;
    submit(commands: unknown[]): void;
  };
  lost: Promise<unknown>;
  createBuffer(options: { label?: string; size: number; usage: number }): GpuBuffer;
  createShaderModule(options: { label?: string; code: string }): { getCompilationInfo?: () => Promise<{ messages: Array<{ type: string; message: string }> }> };
  createComputePipeline(options: { label?: string; layout: string; compute: { module: unknown; entryPoint: string } }): { getBindGroupLayout(index: number): unknown };
  createBindGroup(options: { layout: unknown; entries: Array<{ binding: number; resource: { buffer: GpuBuffer } }> }): unknown;
  createCommandEncoder(): {
    beginComputePass(): {
      setPipeline(pipeline: unknown): void; setBindGroup(index: number, group: unknown): void;
      dispatchWorkgroups(count: number): void; end(): void;
    };
    copyBufferToBuffer(source: GpuBuffer, sourceOffset: number, destination: GpuBuffer, destinationOffset: number, size: number): void;
    finish(): unknown;
  };
  destroy(): void;
};
type GpuRuntime = { gpu?: { requestAdapter(): Promise<{ requestDevice(): Promise<GpuDevice> } | null> } };

const USAGE = { mapRead: 1, copySrc: 4, copyDst: 8, uniform: 64, storage: 128 };
const HDR_WGSL = `
struct Params { width:u32, height:u32, opacity:f32, exposure:f32, contrast:f32, saturation:f32, blendMode:u32, primaries:u32 };
@group(0) @binding(0) var<storage, read> basePixels: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read> overPixels: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> outputPixels: array<vec4<f32>>;
@group(0) @binding(3) var<uniform> params: Params;
fn blend(a:f32,b:f32)->f32 {
  switch params.blendMode { case 1u: {return a*b;} case 2u: {return a+b-a*b;} case 3u: {return a+b;} default: {return b;} }
}
fn grade(rgb:vec3<f32>)->vec3<f32> {
  let c = select(vec3<f32>(0.2126,0.7152,0.0722),vec3<f32>(0.2627,0.6780,0.0593),params.primaries==1u);
  let exposed = rgb * exp2(params.exposure);
  let luma = dot(exposed,c);
  let contrast = (exposed - vec3<f32>(0.18))*params.contrast + vec3<f32>(0.18);
  let l = (luma - 0.18)*params.contrast + 0.18;
  return vec3<f32>(l) + (contrast - vec3<f32>(l))*params.saturation;
}
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id:vec3<u32>) {
  let index=id.x; if(index>=params.width*params.height){return;}
  let b=basePixels[index]; let o=overPixels[index];
  let ba=clamp(b.a,0.0,1.0); let oa=clamp(o.a*params.opacity,0.0,1.0);
  let alpha=oa+ba*(1.0-oa);
  if(alpha<=0.00000001){outputPixels[index]=vec4<f32>(0.0);return;}
  let rgb=vec3<f32>(
    (blend(b.r,o.r)*oa+b.r*ba*(1.0-oa))/alpha,
    (blend(b.g,o.g)*oa+b.g*ba*(1.0-oa))/alpha,
    (blend(b.b,o.b)*oa+b.b*ba*(1.0-oa))/alpha
  );
  outputPixels[index]=vec4<f32>(grade(rgb),alpha);
}`;

export async function createHdrTimelineCompositor(preferGpu = true): Promise<HdrTimelineCompositor> {
  let device: GpuDevice | null = null;
  let pipeline: ReturnType<GpuDevice['createComputePipeline']> | null = null;
  let isDestroyed = false;
  let gpuUnavailable = !preferGpu;
  let buffers: { size: number; base: GpuBuffer; over: GpuBuffer; output: GpuBuffer; readback: GpuBuffer; uniform: GpuBuffer } | null = null;
  const destroyBuffers = () => {
    if (!buffers) return;
    buffers.base.destroy(); buffers.over.destroy(); buffers.output.destroy(); buffers.readback.destroy(); buffers.uniform.destroy();
    buffers = null;
  };
  const disableGpu = () => {
    destroyBuffers();
    try { device?.destroy(); } catch { /* Device loss may already have destroyed it. */ }
    device = null; pipeline = null; gpuUnavailable = true;
  };
  if (preferGpu) {
    try {
      const runtime = (typeof navigator === 'undefined' ? undefined : navigator) as unknown as GpuRuntime | undefined;
      const adapter = await runtime?.gpu?.requestAdapter();
      if (adapter) {
        device = await adapter.requestDevice();
        const shader = device.createShaderModule({ label: 'Kinetix float32 HDR compositor WGSL', code: HDR_WGSL });
        const info = await shader.getCompilationInfo?.();
        const errors = info?.messages.filter((message) => message.type === 'error') ?? [];
        if (errors.length) throw new Error(errors.map((entry) => entry.message).join('\n'));
        pipeline = device.createComputePipeline({ label: 'Kinetix float32 HDR timeline pipeline', layout: 'auto', compute: { module: shader, entryPoint: 'main' } });
        void device.lost.then(disableGpu).catch(disableGpu);
      } else gpuUnavailable = true;
    } catch { disableGpu(); }
  }
  async function compositeGpu(base: Float32Array, overlay: Float32Array, width: number, height: number, raw: HdrCompositeSettings) {
    if (!device || !pipeline || gpuUnavailable || isDestroyed) return compositeHdrCpu(base, overlay, width, height, raw);
    validateFrame(base,width,height); validateFrame(overlay,width,height);
    const byteSize=base.byteLength;
    if (!buffers || buffers.size!==byteSize) {
      destroyBuffers();
      buffers={
        size:byteSize,
        base:device.createBuffer({label:'Kinetix HDR base float32',size:byteSize,usage:USAGE.storage|USAGE.copyDst}),
        over:device.createBuffer({label:'Kinetix HDR overlay float32',size:byteSize,usage:USAGE.storage|USAGE.copyDst}),
        output:device.createBuffer({label:'Kinetix HDR output float32',size:byteSize,usage:USAGE.storage|USAGE.copySrc}),
        readback:device.createBuffer({label:'Kinetix HDR readback',size:byteSize,usage:USAGE.mapRead|USAGE.copyDst}),
        uniform:device.createBuffer({label:'Kinetix HDR parameters',size:32,usage:USAGE.uniform|USAGE.copyDst}),
      };
    }
    const s=normalizeSettings(raw);
    const blendMode=s.blendMode==='multiply'?1:s.blendMode==='screen'?2:s.blendMode==='add'?3:0;
    const uniform=new ArrayBuffer(32); const view=new DataView(uniform);
    view.setUint32(0,width,true); view.setUint32(4,height,true);
    view.setFloat32(8,s.opacity,true); view.setFloat32(12,s.exposureStops,true);
    view.setFloat32(16,s.contrast,true); view.setFloat32(20,s.saturation,true);
    view.setUint32(24,blendMode,true); view.setUint32(28,s.primaries==='rec2020'?1:0,true);
    try {
      device.queue.writeBuffer(buffers.base,0,base); device.queue.writeBuffer(buffers.over,0,overlay); device.queue.writeBuffer(buffers.uniform,0,uniform);
      const bind=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
        {binding:0,resource:{buffer:buffers.base}},{binding:1,resource:{buffer:buffers.over}},
        {binding:2,resource:{buffer:buffers.output}},{binding:3,resource:{buffer:buffers.uniform}},
      ]});
      const encoder=device.createCommandEncoder();const pass=encoder.beginComputePass();
      pass.setPipeline(pipeline);pass.setBindGroup(0,bind);pass.dispatchWorkgroups(Math.ceil(width*height/64));pass.end();
      encoder.copyBufferToBuffer(buffers.output,0,buffers.readback,0,byteSize);
      device.queue.submit([encoder.finish()]);
      await buffers.readback.mapAsync(1);
      const result=new Float32Array(buffers.readback.getMappedRange().slice(0,byteSize));
      buffers.readback.unmap();return result;
    } catch { disableGpu(); return compositeHdrCpu(base,overlay,width,height,raw); }
  }
  return {
    get backend(){return device&&pipeline&&!gpuUnavailable&&!isDestroyed?'webgpu':'cpu';},
    async composite(base,overlay,width,height,settings={}) {
      if(isDestroyed) throw new Error('HDR timeline compositor has been destroyed.');
      return compositeGpu(base,overlay,width,height,settings);
    },
    destroy(){isDestroyed=true;disableGpu();},
  };
}
