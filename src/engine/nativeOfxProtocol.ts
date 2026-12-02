/**
 * Kinetix native OpenFX helper protocol.
 *
 * This file defines the renderer-safe control-plane contract. Native plug-ins
 * are loaded only by the separate C++ helper process, not in Electron's renderer.
 * Process separation is not a complete OS security sandbox.
 */
export const KINETIX_OFX_PROTOCOL_VERSION = 1 as const;

export type NativePlatform = 'win32' | 'darwin' | 'linux';
export type OfxPixelFormat = 'RGBA8' | 'RGBA16F' | 'RGBA32F';
export type OfxRenderContext = 'filter' | 'transition';

export interface NativeOfxHostHandshake {
  protocolVersion: typeof KINETIX_OFX_PROTOCOL_VERSION;
  hostName: 'Kinetix OFX Host';
  hostBuild: string;
  platform: NativePlatform;
  architecture: string;
  openFxApiVersions: string[];
  controlTransport: 'jsonl-stdio';
  imageTransport: 'temporary-file';
  capabilities: {
    pixelFormats: OfxPixelFormat[];
    contexts: OfxRenderContext[];
    tiles: boolean;
    multiResolution: boolean;
    temporalAccess: boolean;
    multithreadedRender: boolean;
    gpuRender: boolean;
  };
}

/**
 * @deprecated Legacy shared-image-plane validation utility. The native helper
 * currently transports RGBA8 images through temporary files, not shared memory.
 */
export interface SharedImagePlane {
  handle: string;
  byteOffset: number;
  byteLength: number;
  width: number;
  height: number;
  rowStrideBytes: number;
  pixelFormat: OfxPixelFormat;
}

export function validateSharedImagePlane(value: unknown): value is SharedImagePlane {
  if (!isRecord(value)) return false;
  const { handle, byteOffset, byteLength, width, height, rowStrideBytes, pixelFormat } = value;
  if (typeof handle !== 'string' || !/^[a-zA-Z0-9_-]{8,128}$/.test(handle)) return false;
  if (![byteOffset, byteLength, width, height, rowStrideBytes].every((item) => Number.isSafeInteger(item) && Number(item) >= 0)) return false;
  if (Number(width) < 1 || Number(height) < 1 || Number(byteLength) < 1) return false;
  if (!['RGBA8', 'RGBA16F', 'RGBA32F'].includes(String(pixelFormat))) return false;
  const bytesPerPixel = pixelFormat === 'RGBA8' ? 4 : pixelFormat === 'RGBA16F' ? 8 : 16;
  if (Number(rowStrideBytes) < Number(width) * bytesPerPixel) return false;
  return Number(byteLength) >= Number(rowStrideBytes) * Number(height);
}

export interface NativeOfxPluginDescriptor {
  identifier: string;
  label: string;
  vendor: string;
  version: { major: number; minor: number; patch: number };
  api: 'OfxImageEffectPluginAPI';
  apiVersion: number;
  contexts: string[];
  pixelFormats: OfxPixelFormat[];
  pixelFormatsByContext?: Record<string, OfxPixelFormat[]>;
  parameters: Array<{ name: string; label: string; type: string; editable: boolean; secret: boolean; default?: number; min?: number; max?: number; options?: string[] }>;
  binarySha256?: string;
  trustedByUser: boolean;
}


export type NativeOfxCommand =
  | { id: string; method: 'host.handshake' }
  | { id: string; method: 'plugin.scan'; directories: string[] }
  | {
      id: string;
      method: 'plugin.render';
      identifier: string;
      context: OfxRenderContext;
      directories: string[];
      inputs: Array<{ name: string; frames: Array<{ timeSeconds: number; inputPath: string }> }>;
      outputPath: string;
      width: number;
      height: number;
      fps: number;
      timeSeconds: number;
      pixelAspect: number;
      parameters: Record<string, number | boolean>;
    }
  | { id: string; method: 'host.shutdown' };

export type NativeOfxReply =
  | { id: string; ok: true; result: unknown }
  | { id: string; ok: false; error: { code: string; message: string; retryable: boolean } };

export type HandshakeValidation =
  | { ok: true; value: NativeOfxHostHandshake }
  | { ok: false; reason: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const isStringArray = (value: unknown, pattern?: RegExp): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string' && (!pattern || pattern.test(item)));

export function validateNativeOfxHandshake(value: unknown): HandshakeValidation {
  if (!isRecord(value)) return { ok: false, reason: 'The native helper returned an invalid handshake.' };
  if (value.protocolVersion !== KINETIX_OFX_PROTOCOL_VERSION) {
    return { ok: false, reason: 'The native OFX helper protocol version is not supported.' };
  }
  if (value.hostName !== 'Kinetix OFX Host' || typeof value.hostBuild !== 'string' || !value.hostBuild.trim()) {
    return { ok: false, reason: 'The native helper identity is invalid.' };
  }
  if (!['win32', 'darwin', 'linux'].includes(String(value.platform))) {
    return { ok: false, reason: 'The native helper reported an unsupported platform.' };
  }
  if (typeof value.architecture !== 'string' || !value.architecture.trim()) {
    return { ok: false, reason: 'The native helper did not report its architecture.' };
  }
  if (!isStringArray(value.openFxApiVersions, /^1\.\d+$/) || value.openFxApiVersions.length === 0) {
    return { ok: false, reason: 'The native helper did not advertise a supported OpenFX API version.' };
  }
  if (value.controlTransport !== 'jsonl-stdio' || value.imageTransport !== 'temporary-file') {
    return { ok: false, reason: 'The native helper transport does not match the Kinetix protocol.' };
  }
  const capabilities = value.capabilities;
  if (!isRecord(capabilities)) return { ok: false, reason: 'The native helper capabilities are missing.' };
  const formats = capabilities.pixelFormats;
  const contexts = capabilities.contexts;
  if (!Array.isArray(formats) || !formats.every((item) => ['RGBA8', 'RGBA16F', 'RGBA32F'].includes(String(item)))) {
    return { ok: false, reason: 'The native helper advertised an invalid pixel format.' };
  }
  if (!Array.isArray(contexts) || !contexts.every((item) => ['filter', 'transition'].includes(String(item)))) {
    return { ok: false, reason: 'The native helper advertised an invalid image-effect context.' };
  }
  const flags = ['tiles', 'multiResolution', 'temporalAccess', 'multithreadedRender', 'gpuRender'];
  if (!flags.every((flag) => typeof capabilities[flag] === 'boolean')) {
    return { ok: false, reason: 'The native helper capability flags are incomplete.' };
  }
  return { ok: true, value: value as unknown as NativeOfxHostHandshake };
}


export function validateNativeOfxPluginDescriptor(value: unknown): value is NativeOfxPluginDescriptor {
  if (!isRecord(value) || !isRecord(value.version)) return false;
  if (typeof value.identifier !== 'string' || !/^[A-Za-z][A-Za-z0-9_.:-]{2,127}$/.test(value.identifier)) return false;
  if (typeof value.label !== 'string' || !value.label.trim() || typeof value.vendor !== 'string' || !value.vendor.trim()) return false;
  if (!['OfxImageEffectPluginAPI'].includes(String(value.api)) || value.apiVersion !== 1) return false;
  if (![value.version.major, value.version.minor, value.version.patch].every((part) => Number.isInteger(part) && Number(part) >= 0)) return false;
  if (!Array.isArray(value.contexts) || !value.contexts.every((item) => typeof item === 'string' && (['filter', 'transition'].includes(item) || /^OfxImageEffectContext(Filter|Transition)$/.test(item)))) return false;
  if (!Array.isArray(value.pixelFormats) || !value.pixelFormats.every((item) => ['RGBA8', 'RGBA16F', 'RGBA32F'].includes(String(item)))) return false;
  if (value.pixelFormatsByContext !== undefined && (!isRecord(value.pixelFormatsByContext) || !Object.entries(value.pixelFormatsByContext).every(([context, formats]) => ['OfxImageEffectContextFilter', 'OfxImageEffectContextTransition'].includes(context) && Array.isArray(formats) && formats.every((item) => ['RGBA8', 'RGBA16F', 'RGBA32F'].includes(String(item)))))) return false;
  if (value.binarySha256 !== undefined && (typeof value.binarySha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(value.binarySha256))) return false;
  if (!Array.isArray(value.parameters) || !value.parameters.every((parameter) => isRecord(parameter) && typeof parameter.name === 'string' && typeof parameter.label === 'string' && typeof parameter.type === 'string' && typeof parameter.editable === 'boolean' && typeof parameter.secret === 'boolean')) return false;
  return typeof value.trustedByUser === 'boolean';
}

/**
 * Rendering must be denied until the helper is authenticated, the binary hash
 * is approved by the user, and the plug-in's descriptor has passed validation.
 */
export function canRenderNativeOfxPlugin(
  handshake: HandshakeValidation,
  descriptor: unknown
): descriptor is NativeOfxPluginDescriptor {
  return handshake.ok && validateNativeOfxPluginDescriptor(descriptor) && descriptor.trustedByUser;
}
