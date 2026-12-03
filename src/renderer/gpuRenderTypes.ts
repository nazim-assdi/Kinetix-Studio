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
}

export interface GpuFrameLayer {
  id: string;
  source: CanvasImageSource;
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
