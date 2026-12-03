import type { CubeLut, HslSecondaryGrade, LumetriRgbCurves } from '../types/editor';

export interface GpuLayerGrade {
  exposure?: number;
  contrast?: number;
  saturation?: number;
  opacity?: number;
  chromaKeyColor?: [number, number, number];
  chromaKeyThreshold?: number;
  chromaKeySoftness?: number;
  invertMatte?: boolean;
  /** Hue rotation in radians, applied by the WGSL clip shader. */
  hueRotation?: number;
  /** Gaussian-like 5-tap blur radius in source pixels. */
  blurRadius?: number;
  chromaticShift?: number;
  waveHeight?: number;
  waveWidth?: number;
  waveSpeed?: number;
  pixelSize?: number;
  glitchAmount?: number;
  glitchSlices?: number;
  grainAmount?: number;
  grainSize?: number;
  vignetteAmount?: number;
  vignetteSoftness?: number;
  tintWarmth?: number;
  tintAmount?: number;
  posterizeLevels?: number;
  sharpenAmount?: number;
  halationIntensity?: number;
  halationSpread?: number;
  timeSeconds?: number;
  glowIntensity?: number;
  glowRadius?: number;
  shadowOpacity?: number;
  shadowOffsetX?: number;
  shadowOffsetY?: number;
  lensFlareIntensity?: number;
  lensFlareX?: number;
  lensFlareY?: number;
  /** Imported .cube data, sampled by a native 3D LUT texture in WGSL. */
  lutData?: CubeLut;
  rgbCurves?: LumetriRgbCurves;
  hslSecondary?: HslSecondaryGrade;
}

export interface GpuFrameLayer {
  id: string;
  source: CanvasImageSource;
  /** A decoded WebCodecs VideoFrame imported as a WebGPU external texture without an intermediate 2D texture upload. */
  sourceType?: 'external-video-frame';
  /** Opacity multiplier applied by the GPU pass, in the 0..1 range. */
  opacity?: number;
  blendMode?: 'normal' | 'multiply' | 'screen' | 'overlay' | 'add';
  /** Optional clip-local matte texture. The red channel is used as alpha. */
  matte?: CanvasImageSource;
  grade?: GpuLayerGrade;
  /**
   * Optional triangle-list geometry. Five float32 values per vertex:
   * clip-space X, clip-space Y, depth (0..1), U, V.
   */
  vertices?: Float32Array;
}

export interface GpuFrameRenderOptions {
  backgroundColor?: string;
  /** Transparent editor gizmos/safe margins to composite after clip layers. */
  overlay?: CanvasImageSource;
  width?: number;
  height?: number;
}
