export type ExportQualityId = 'compact' | 'balanced' | 'master' | 'max' | 'fast';

export const EXPORT_QUALITY_OPTIONS: Array<{ id: ExportQualityId; label: string; description: string }> = [
  { id: 'fast', label: 'Fast Preview', description: 'Veryfast H.264 encoding for quick review exports.' },
  { id: 'balanced', label: 'Balanced', description: 'Medium-speed H.264 encoding with a practical quality / time balance.' },
  { id: 'master', label: 'Master', description: 'Higher-quality H.264 encoding; slower than Balanced.' },
  { id: 'compact', label: 'Compact File', description: 'Smaller H.264 files; encoding is slower than Fast Preview.' },
  { id: 'max', label: 'Maximum Quality', description: 'Veryslow H.264 encoding; may take much longer on CPU-only systems.' },
];

export const SUPPORTED_EXPORT_FRAME_RATES = [24, 25, 30, 50, 60] as const;

export const HDR10_COMPATIBLE_EXPORT_FORMATS = [
  'prores422hq',
  'prores4444',
  'dnxhrhqx',
  'dnxhr444',
] as const;

export type Hdr10ExportFormat = (typeof HDR10_COMPATIBLE_EXPORT_FORMATS)[number];

export function isHdr10ExportCompatible(formatId: string): formatId is Hdr10ExportFormat {
  return (HDR10_COMPATIBLE_EXPORT_FORMATS as readonly string[]).includes(formatId);
}

export function isSupportedExportFrameRate(value: number): value is (typeof SUPPORTED_EXPORT_FRAME_RATES)[number] {
  return (SUPPORTED_EXPORT_FRAME_RATES as readonly number[]).includes(value);
}
