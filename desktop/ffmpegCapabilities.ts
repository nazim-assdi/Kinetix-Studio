export type H264HardwareEncoderId = 'h264_nvenc' | 'h264_amf' | 'h264_qsv';
export type H264EncoderId = H264HardwareEncoderId | 'libx264';
export type FfmpegPlatform = 'win32' | 'linux' | 'darwin' | string;
export type ExportQualityId = 'fast' | 'balanced' | 'master' | 'compact' | 'max';
export interface FfmpegRuntimeCapabilities { version: string; hardwareAccelerationMethods: string[]; encoders: string[]; }
const KNOWN_HWACCELS = new Set(['vdpau', 'cuda', 'vaapi', 'qsv', 'dxva2', 'd3d11va', 'd3d12va', 'videotoolbox', 'drm', 'opencl', 'vulkan', 'amf', 'mediacodec', 'rkmpp', 'v4l2m2m', 'd3d12']);
export function parseFfmpegHardwareAccelerations(output: string): string[] {
  const methods = new Set<string>();
  for (const line of output.split(/\r?\n/)) { const value = line.trim().toLowerCase(); if (KNOWN_HWACCELS.has(value)) methods.add(value); }
  return [...methods];
}
export function parseFfmpegEncoderNames(output: string): string[] {
  const encoders = new Set<string>();
  const pattern = /^\s*[VAS\.][A-Z\.]{5}\s+([a-z0-9_]+)/gim;
  for (const match of output.matchAll(pattern)) encoders.add(match[1].toLowerCase());
  return [...encoders];
}
export function selectHardwareH264Encoder(encoders: string[], platform: FfmpegPlatform): H264HardwareEncoderId | null {
  const available = new Set(encoders.map((value) => value.toLowerCase()));
  const preference: H264HardwareEncoderId[] = platform === 'darwin' ? [] : ['h264_nvenc', 'h264_amf', 'h264_qsv'];
  return preference.find((encoder) => available.has(encoder)) ?? null;
}
export function buildHardwareDecodeInputArgs(methods: string[], platform: FfmpegPlatform): string[] {
  const available = new Set(methods.map((value) => value.toLowerCase()));
  const preference = platform === 'win32' ? ['d3d11va', 'dxva2', 'cuda', 'qsv'] : platform === 'darwin' ? ['videotoolbox'] : ['vaapi', 'cuda', 'qsv'];
  const selected = preference.find((method) => available.has(method));
  return selected ? ['-hwaccel', selected] : [];
}
export function buildH264EncoderArgs(encoder: H264EncoderId, quality: ExportQualityId, fps: number): string[] {
  const crfByQuality: Record<ExportQualityId, number> = { fast: 21, balanced: 20, master: 16, compact: 22, max: 12 };
  const crf = crfByQuality[quality];
  const safeFps = Math.max(1, Math.round(fps));
  const common = ['-profile:v', 'high', '-tag:v', 'avc1', '-g', String(safeFps * 2), '-keyint_min', String(safeFps)];
  if (encoder === 'h264_nvenc') { const preset = quality === 'fast' ? 'p2' : quality === 'max' ? 'p6' : quality === 'master' ? 'p5' : 'p4'; return ['-c:v', encoder, '-preset', preset, '-rc', 'vbr', '-cq', String(crf), '-b:v', '0', '-pix_fmt', 'yuv420p', ...common]; }
  if (encoder === 'h264_amf') { const preset = quality === 'fast' ? 'speed' : quality === 'max' || quality === 'master' ? 'quality' : 'balanced'; return ['-c:v', encoder, '-quality', preset, '-rc', 'cqp', '-qp_i', String(crf), '-qp_p', String(Math.min(51, crf + 1)), '-pix_fmt', 'nv12', ...common]; }
  if (encoder === 'h264_qsv') return ['-c:v', encoder, '-preset', quality === 'fast' ? 'faster' : quality === 'max' ? 'slow' : 'medium', '-global_quality', String(crf), '-pix_fmt', 'nv12', ...common];
  return ['-c:v', 'libx264', '-preset', quality === 'fast' ? 'veryfast' : quality === 'balanced' ? 'medium' : quality === 'compact' || quality === 'master' ? 'slow' : 'veryslow', '-crf', String(crf), '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-tag:v', 'avc1', '-g', String(safeFps * 2), '-keyint_min', String(safeFps)];
}
export function summarizeFfmpegCapabilities(versionOutput: string, hardwareOutput: string, encoderOutput: string): FfmpegRuntimeCapabilities {
  const version = versionOutput.split(/\r?\n/).map((line) => line.trim()).find((line) => /^ffmpeg version/i.test(line)) ?? 'FFmpeg version unavailable';
  return { version, hardwareAccelerationMethods: parseFfmpegHardwareAccelerations(hardwareOutput), encoders: parseFfmpegEncoderNames(encoderOutput) };
}