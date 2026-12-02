export type MediaKind =
  | 'video'
  | 'image'
  | 'audio'
  | 'text'
  | 'shape'
  | 'path'
  | 'solid'
  | 'null'
  | 'adjustment'
  | 'camera'
  | 'light'
  | 'particles'
  | 'visualizer'
  | 'caption';

export type TrackKind = 'video' | 'audio';

export type BlendMode = 'normal' | 'multiply' | 'screen' | 'overlay' | 'add';

export type EasingType =
  | 'linear'
  | 'ease-in'
  | 'ease-out'
  | 'ease-in-out'
  | 'bezier'
  | 'elastic'
  | 'overshoot';

export type AnimatableProperty =
  | 'x'
  | 'y'
  | 'z'
  | 'scale'
  | 'scaleX'
  | 'scaleY'
  | 'scaleZ'
  | 'shearXY'
  | 'shearXZ'
  | 'shearYZ'
  | 'rotation'
  | 'rotationX'
  | 'rotationY'
  | 'opacity'
  | 'anchorX'
  | 'anchorY'
  | 'shapeWidth'
  | 'shapeHeight'
  | 'volume'
  | 'maskX'
  | 'maskY'
  | 'maskWidth'
  | 'maskHeight'
  | 'maskFeather'
  | 'maskOpacity';

export type ToolMode = 'select' | 'razor' | 'pen' | 'pin' | 'mask' | 'text' | 'shape' | 'hand';

export type LeftDockTab =
  | 'bin'
  | 'fonts'
  | 'effects'
  | 'packs'
  | 'sfx'
  | 'transitions'
  | 'free-assets'
  | 'color'
  | 'audio'
  | 'fusion'
  | 'tracker'
  | 'matte'
  | 'ofx'
  | 'captions'
  | 'ai';

export type WorkspacePreset =
  | 'compositing'
  | 'editing'
  | 'color'
  | 'motion3d'
  | 'fusion'
  | 'fairlight';

export type ViewLayoutMode = '1-view' | '2-views-h' | '2-views-v' | '4-views';

export type ViewportCameraAngle = 'active' | 'top' | 'front' | 'right' | 'orbit';

export interface ViewportOrbitState {
  /** Horizontal orbit angle in degrees. */
  yaw: number;
  /** Vertical orbit angle in degrees, clamped away from the poles. */
  pitch: number;
  /** Scene zoom multiplier. */
  zoom: number;
  /** Scene target pan offset in world units. */
  panX: number;
  panY: number;
}

export type EffectType =
  | 'blur'
  | 'motionblur'
  | 'glow'
  | 'color'
  | 'hue_sat'
  | 'tint'
  | 'vignette'
  | 'chromatic'
  | 'glitch'
  | 'dropshadow'
  | 'filmgrain'
  | 'lensflare'
  | 'wavewarp'
  | 'posterize'
  | 'chromakey'
  | 'sharpen'
  | 'pixelate'
  | 'halation'
  | 'invert'
  | 'threshold'
  | 'solarize'
  | 'emboss'
  | 'edges'
  | 'mirror'
  | 'radialblur'
  | 'fastboxblur'
  | 'directionalblur'
  | 'channelblur'
  | 'unsharpmask'
  | 'crossblur'
  | 'blackwhite'
  | 'exposure'
  | 'vibrance'
  | 'duotone'
  | 'channelmixer'
  | 'bulge'
  | 'spherize'
  | 'twirl'
  | 'ripple'
  | 'offset'
  | 'kaleidoscope'
  | 'turbulentdisplace'
  | 'fourcolorgradient'
  | 'checkerboard'
  | 'grid'
  | 'lightsweep'
  | 'edgeglow'
  | 'noise'
  | 'fractalnoise'
  | 'scanlines'
  | 'halftone'
  | 'filmdamage'
  | 'vhs'
  | 'lensdistortion'
  | 'bevelalpha'
  | 'channelshift'
  | 'mattechoker'
  | 'native-ofx'
  | `plugin:${string}`;

export type TextAnimatorPreset =
  | 'none'
  | 'typewriter'
  | 'slide-up'
  | 'word-pop'
  | 'glitch-decode'
  | `animator-${number}`;

export interface SpeedRampPoint {
  id: string;
  /** Clip-local timeline time in seconds. */
  time: number;
  speed: number;
}

export type TrackMatteMode = 'none' | 'alpha' | 'alpha-inverted' | 'luma';

export type SfxPresetName =
  | 'sfx-whoosh'
  | 'sfx-glitch'
  | 'sfx-boom'
  | 'sfx-shimmer'
  | `sfx-pack-${number}`;

export type SynthPreset = 'ambient-pulse' | 'percussion-drive' | SfxPresetName;

export interface Keyframe {
  id: string;
  /** Time in seconds relative to clip start (0 <= time <= clip.duration) */
  time: number;
  value: number;
  easing: EasingType;
  /** Optional custom cubic-bezier control points [x1, y1, x2, y2] */
  bezier?: [number, number, number, number];
}

export interface TransformState {
  x: number;
  y: number;
  z: number;
  /** Anchor offset relative to layer center in pixels */
  anchorX?: number;
  anchorY?: number;
  /** Percentage where 100 = 100% (1.0x) */
  scale: number;
  /** Per-axis percentage scales. Missing values inherit the legacy uniform scale. */
  scaleX?: number;
  scaleY?: number;
  scaleZ?: number;
  /** Normalized affine shear coefficients (dimensionless). */
  shearXY?: number;
  shearXZ?: number;
  shearYZ?: number;
  /** Z-axis rotation in degrees */
  rotation: number;
  /** 3D X-axis pitch rotation in degrees */
  rotationX: number;
  /** 3D Y-axis yaw rotation in degrees */
  rotationY: number;
  /** Percentage 0..100 */
  opacity: number;
  /** Shape dimensions, animated independently from layer transform. */
  shapeWidth?: number;
  shapeHeight?: number;
  /** Animated audio volume percentage, when volume keyframes are present. */
  volume?: number;
}

export type KeyframeMap = Partial<Record<AnimatableProperty, Keyframe[]>>;

export type ExpressionMap = Partial<Record<AnimatableProperty, string>>;

export interface PropertyLink {
  sourceClipId: string;
  sourceProperty: AnimatableProperty | `controller:${string}`;
  expression?: string;
  enabled?: boolean;
}
export interface SliderController {
  id: string; name: string; value: number; min: number; max: number;
}

export interface EffectProperty {
  id: string;
  name: string;
  matchName?: string;
  value: number | string | boolean | number[];
  enabled?: boolean;
  keyframes?: Keyframe[];
  children?: EffectPropertyGroup[];
}
export interface EffectPropertyGroup {
  id: string;
  name: string;
  matchName?: string;
  enabled?: boolean;
  properties: EffectProperty[];
  groups?: EffectPropertyGroup[];
}
export interface NativeOfxParameterDefinition {
  id: string;
  label: string;
  type: string;
  defaultValue: number;
  min: number;
  max: number;
  step: number;
  dimension?: number;
  defaultValues?: number[];
}

export interface EffectItem {
  id: string;
  type: EffectType;
  name: string;
  enabled: boolean;
  params: Record<string, number>;
  /** Per-parameter AE-style animation curves using clip-local timeline seconds. */
  keyframes?: Record<string, Keyframe[]>;
  /** Nested AE-like Effect/PropertyGroup hierarchy; params remains the legacy flat control map. */
  propertyGroups?: EffectPropertyGroup[];
  /** Registry identity for a compiled Kinetix effect extension. */
  pluginId?: string;
  pluginEffectId?: string;
  /** Native OpenFX identifier, executed only by the separate trusted native helper process. */
  nativeOfxIdentifier?: string;
  /** OpenFX ImageEffect context selected for this timeline effect. */
  nativeOfxContext?: 'OfxImageEffectContextFilter' | 'OfxImageEffectContextGenerator' | 'OfxImageEffectContextTransition' | 'OfxImageEffectContextGeneral';
  /** Supported numeric parameter descriptors returned by the explicitly scanned OFX plug-in. */
  nativeOfxParameters?: NativeOfxParameterDefinition[];
  /** Current RGB/RGBA/2D numeric-vector values, kept separate from legacy scalar params. */
  nativeOfxVectorParams?: Record<string, number[]>;
}

export type LayerMaskShape = 'rect' | 'rounded-rect' | 'ellipse' | 'pen' | 'brush' | 'lasso' | 'curve' | 'line';

export type LayerMaskGenerator =
  | 'none'
  | 'cavity'
  | 'curvature'
  | 'ao'
  | 'normal'
  | 'noise'
  | 'alpha'
  | 'smart-dirt'
  | 'smart-rust'
  | 'linear-field'
  | 'radial-field';

export type VectorMaskPrimitive = 'rectangle' | 'rounded-rectangle' | 'ellipse' | 'polygon' | 'stroke' | 'linear' | 'radial' | 'noise';
export type VectorMaskOperation = 'replace' | 'union' | 'subtract' | 'intersect' | 'add' | 'multiply';

export interface VectorMaskNode {
  id: string;
  name: string;
  enabled: boolean;
  primitive: VectorMaskPrimitive;
  operation: VectorMaskOperation;
  center: [number, number];
  size: [number, number];
  rotation: number;
  feather: number;
  strength: number;
  strokeWidth?: number;
  points?: Array<[number, number]>;
  noiseScale?: number;
  noiseSeed?: number;
}

export interface VectorMaskGraph {
  nodes: VectorMaskNode[];
  defaultValue: number;
  inverted: boolean;
  selectedNodeId?: string;
}

export interface LayerMask {
  enabled: boolean;
  shape: LayerMaskShape;
  x: number;
  y: number;
  width: number;
  height: number;
  feather: number;
  inverted: boolean;
  opacity: number;
  /** Legacy single path, in normalized composition-percent coordinates relative to the mask centre. */
  points?: Array<{ x: number; y: number }>;
  /** Multiple additive pen/brush/selection strokes, relative to the mask centre. */
  paths?: Array<Array<{ x: number; y: number }>>;
  /** Brush stroke width in composition pixels. */
  strokeWidth?: number;
  /** Optional resolution-independent vector field graph, sampled only at final composition resolution. */
  vectorGraph?: VectorMaskGraph;
  /** Image-derived/procedural mask source. */
  generator?: LayerMaskGenerator;
  /** Generator influence, 0..100. */
  generatorAmount?: number;
  /** Alpha morphology radius in pixels: positive expands, negative contracts. */
  grow?: number;
  /** Alpha contrast around the 50% edge, 0..100. */
  sharpen?: number;
  /** Additional edge smoothing blur in pixels, 0..40. */
  smooth?: number;
}

export interface ColorWheelChannel {
  r: number; // -1..1
  g: number; // -1..1
  b: number; // -1..1
  luma: number; // -100..100
}

export interface CubeLut {
  name: string;
  size: number;
  domainMin: [number, number, number];
  domainMax: [number, number, number];
  /** Red changes fastest, then green, then blue, as specified by .cube files. */
  data: [number, number, number][];
}

export interface HslSecondaryGrade {
  enabled: boolean;
  hueCenter: number;
  hueWidth: number;
  hueShift: number;
  saturation: number;
  luminance: number;
  softness: number;
  saturationCenter?: number;
  saturationWidth?: number;
  luminanceCenter?: number;
  luminanceWidth?: number;
  denoise?: number;
  blur?: number;
  correctionTint?: ColorWheelChannel;
  correctionTemp?: number;
  correctionTintShift?: number;
  correctionContrast?: number;
  correctionSharpen?: number;
  correctionSaturation?: number;
}

export interface LumetriSecondaryCurves {
  hueVsSat: number[];
  hueVsHue: number[];
  hueVsLuma: number[];
  lumaVsSat: number[];
  satVsSat: number[];
}

export interface LumetriCurveChannel {
  shadows: number;
  midtones: number;
  highlights: number;
}

export interface LumetriRgbCurves {
  master: LumetriCurveChannel;
  red: LumetriCurveChannel;
  green: LumetriCurveChannel;
  blue: LumetriCurveChannel;
}

export interface ColorWheelGrade {
  enabled: boolean;
  lift: ColorWheelChannel;
  gamma: ColorWheelChannel;
  gain: ColorWheelChannel;
  offset?: ColorWheelChannel;
  exposureStops?: number; // -5..5
  pivot?: number; // 0.1..0.9
  hue?: number; // -180..180 degrees
  vibrance?: number; // -100..100
  colorBoost?: number; // -100..100
  midtoneDetail?: number; // -100..100
  temp: number; // -100..100
  tint: number; // -100..100
  contrast: number; // 50..180
  saturation: number; // 0..200
  shadows?: number; // -50..50
  highlights?: number; // -50..50
  lut: string;
  blacks?: number;
  whites?: number;
  dehaze?: number;
  clarity?: number;
  sharpenAmount?: number;
  curveBlacks?: number;
  curveMidtones?: number;
  curveWhites?: number;
  vignetteAmount?: number;
  vignetteMidpoint?: number;
  vignetteFeather?: number;
  vignetteRoundness?: number;
  hslSecondary?: HslSecondaryGrade;
  rgbCurves?: LumetriRgbCurves;
  /** Optional imported .cube LUT used as camera/input transform. */
  inputLut?: string;
  inputLutData?: CubeLut;
  /** Creative look name and optional imported LUT blended by lookIntensity. */
  look?: string;
  lookLutData?: CubeLut;
  lookIntensity?: number; // 0..100
  fadedFilm?: number; // 0..100
  creativeSaturation?: number; // 0..200
  shadowTint?: ColorWheelChannel;
  highlightTint?: ColorWheelChannel;
  lumetriCurves?: LumetriSecondaryCurves;
  /** Optional imported legacy .cube 3D LUT. Omitted for neutral grades. */
  lutData?: CubeLut;
}

export interface MotionTrackPoint {
  time: number;
  x: number;
  y: number;
  confidence: number;
}

export interface MotionTrackData {
  targetX: number;
  targetY: number;
  points: MotionTrackPoint[];
}

export interface TextCharacterStyle {
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: number;
  fillColor?: string;
  strokeColor?: string;
  strokeWidth?: number;
  tracking?: number;
  baselineShift?: number;
  fauxBold?: boolean;
  fauxItalic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  allCaps?: boolean;
  smallCaps?: boolean;
}
export interface TextStyleRange {
  start: number;
  end: number;
  style: TextCharacterStyle;
}
export interface TextParagraphStyle {
  start: number;
  end: number;
  justification?: 'left' | 'center' | 'right' | 'justify';
  leading?: number;
  firstLineIndent?: number;
  leftMargin?: number;
  rightMargin?: number;
  spaceBefore?: number;
  spaceAfter?: number;
  direction?: 'ltr' | 'rtl';
}
export interface TextDocument {
  text: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  fillColor: string;
  strokeColor: string;
  strokeWidth: number;
  tracking: number;
  leading: number;
  justification: 'left' | 'center' | 'right' | 'justify';
  baselineShift: number;
  fauxBold: boolean;
  fauxItalic: boolean;
  smallCaps?: boolean;
  applyFill: boolean;
  applyStroke: boolean;
  boxText: boolean;
  boxWidth: number;
  boxHeight: number;
  characterStyles: TextStyleRange[];
  paragraphStyles: TextParagraphStyle[];
}
export interface SourceInfo {
  name: string;
  width: number;
  height: number;
  duration: number;
  frameRate: number;
  pixelAspect: number;
  displayStartTime: number;
  hasVideo: boolean;
  hasAudio: boolean;
  sourceType: 'still' | 'video' | 'audio' | 'generated' | 'shape' | 'text' | 'unknown';
  fileName?: string;
  colorSpace?: string;
}
export interface TextLayerProps {
  text: string;
  fontSize: number;
  fontFamily?: string;
  color: string;
  fontWeight: number;
  letterSpacing: number;
  align: 'left' | 'center' | 'right';
  backgroundColor?: string;
  /** Full Adobe-style source text document model; optional for legacy project compatibility. */
  document?: TextDocument;
  /** Expression returning a string or TextDocument to replace Source Text at render time. */
  sourceTextExpression?: string;
  /** Depth of the text extrusion in local layer pixels; used when the layer's 3D switch is enabled. */
  extrusionDepth?: number;
  extrusionColor?: string;
  strokeColor?: string;
  strokeWidth?: number;
  animator?: TextAnimatorPreset;
}

export interface ShapeLayerProps {
  shapeType:
    | 'rect' | 'rounded-rect' | 'circle' | 'ellipse' | 'ring'
    | 'polygon' | 'triangle' | 'diamond' | 'pentagon' | 'hexagon'
    | 'heptagon' | 'octagon' | 'star' | 'star-6' | 'burst'
    | 'heart' | 'arrow' | 'chevron' | 'cross' | 'plus' | 'minus'
    | 'trapezoid' | 'parallelogram' | 'speech-bubble' | 'cloud'
    | 'lightning' | 'line' | 'lower-third';
  width: number;
  height: number;
  fillColor: string;
  strokeColor: string;
  strokeWidth: number;
  cornerRadius: number;
  sides?: number;
  /** Extrusion distance along local Z, in scene units. Used by 3D shape layers. */
  depth?: number;
}

export interface PathPoint {
  x: number;
  y: number;
  handleInX?: number;
  handleInY?: number;
  handleOutX?: number;
  handleOutY?: number;
}

export interface PathLayerProps {
  points: PathPoint[];
  closed: boolean;
  strokeColor: string;
  strokeWidth: number;
  fillColor: string;
  trimStart: number; // 0..100
  trimEnd: number; // 0..100
  dashed: boolean;
}

export interface SolidLayerProps {
  color: string;
  width: number;
  height: number;
}

export interface CameraLayerProps {
  fov: number; // horizontal field of view in degrees
  lensShiftX?: number; // -20..20 percentage of the frame
  lensShiftY?: number; // -20..20 percentage of the frame
  focalLength: number; // physical lens focal length in mm
  sensorWidth?: number; // sensor gate width in mm (36 = full frame)
  lookAtX: number;
  lookAtY: number;
  lookAtZ: number;
  useTarget?: boolean;
  nearClip?: number;
  farClip?: number;
  depthOfField: boolean;
  focusDistance?: number; // focus plane distance in scene units
  aperture: number; // f-stop
}

export interface LightLayerProps {
  lightType: 'point' | 'spot' | 'ambient' | 'parallel';
  color: string;
  intensity: number; // 0..200%
  coneAngle: number; // degrees 15..140
  falloff: number; // 0..100
  castShadows: boolean;
}

export interface ParticleLayerProps {
  style: 'sparks' | 'snow' | 'bokeh' | 'matrix' | 'confetti';
  count: number;
  speed: number;
  size: number;
  color: string;
}

export interface VisualizerLayerProps {
  style: 'bars' | 'radial' | 'waveform';
  color: string;
  accentColor: string;
  sensitivity: number;
}

export interface CaptionCue {
  id: string;
  start: number;
  end: number;
  text: string;
}

export interface CaptionLayerProps {
  cues: CaptionCue[];
  fontSize: number;
  color: string;
  highlightColor: string;
  bgColor: string;
  position: 'bottom' | 'center';
}

export interface ProjectAsset {
  id: string;
  name: string;
  kind: MediaKind;
  src?: string;
  duration: number;
  width?: number;
  height?: number;
  thumbnail?: string;
  waveform?: number[];
  /** Optional low-resolution proxy used by the editor; src remains the original master. */
  proxySrc?: string;
  proxyAssetId?: string;
  /** Set on generated proxy assets to identify the original Project Bin asset. */
  proxyForAssetId?: string;
  /** Source licence metadata for assets imported from external libraries. */
  sourceProvider?: string;
  sourceLicense?: string;
  sourceLicenseUrl?: string;
  sourceCreator?: string;
  attribution?: string;
  attributionRequired?: boolean;
  sourceInfo?: SourceInfo;
  synthPreset?: SynthPreset;
  defaultText?: TextLayerProps;
  defaultShape?: ShapeLayerProps;
  defaultSolid?: SolidLayerProps;
  defaultCamera?: CameraLayerProps;
  defaultLight?: LightLayerProps;
  defaultPath?: PathLayerProps;
  defaultParticles?: ParticleLayerProps;
  defaultVisualizer?: VisualizerLayerProps;
  defaultCaption?: CaptionLayerProps;
}

export type FusionNodeType =
  | 'media-in' | 'mask' | 'color-corrector' | 'effect'
  | 'transform-3d' | 'camera' | 'light' | 'merge-3d' | 'media-out';

export interface FusionNode {
  id: string;
  type: FusionNodeType;
  label: string;
  x: number;
  y: number;
  enabled: boolean;
  effectId?: string;
  linkedClipId?: string;
}

export interface FusionConnection {
  id: string;
  from: string;
  to: string;
}

export interface FusionGraph {
  nodes: FusionNode[];
  connections: FusionConnection[];
}

export interface TimelineClip {
  id: string;
  assetId: string;
  trackId: string;
  name: string;
  kind: MediaKind;
  start: number;
  duration: number;
  sourceIn: number;
  src?: string;
  sourceInfo?: SourceInfo;
  is3D: boolean;
  parentId?: string | null;
  /** Static transform inserted between parent world space and local animation. */
  parentOffset?: TransformState;
  /** Exact column-major affine offset matrix for lossless reparenting (includes shear). */
  parentOffsetMatrix?: number[];
  /** Scalar opacity correction used to preserve appearance across reparenting. */
  parentOffsetOpacity?: number;
  propertyLinks?: Partial<Record<AnimatableProperty, PropertyLink>>;
  controllerSliders?: SliderController[];
  blendMode: BlendMode;
  trackMatte?: TrackMatteMode;
  speed?: number; // 0.25 .. 4.0 (default 1)
  speedRamp?: SpeedRampPoint[];
  reversed?: boolean;
  /** Marks a recorded/dialogue clip as a voiceover source for automatic music ducking. */
  isVoiceover?: boolean;
  duckingEnabled?: boolean;
  duckingAmount?: number; // dB reduction applied to other active audio
  noiseReduction?: number; // 0..100 noise gate + low-frequency rumble reduction
  transform: TransformState;
  keyframes: KeyframeMap;
  expressions?: ExpressionMap;
  effects: EffectItem[];
  fusionGraph?: FusionGraph;
  mask?: LayerMask;
  colorGrade?: ColorWheelGrade;
  trackData?: MotionTrackData;
  /** Persisted foreground-person alpha sequence generated by the AI Matte panel. */
  personMatte?: {
    id: string;
    model: string;
    modelVersion: string;
    fps: number;
    frameCount: number;
    durationSeconds: number;
    sourceStartSeconds: number;
    sourceRate: number;
    sourceWidth: number;
    sourceHeight: number;
    matteWidth: number;
    matteHeight: number;
    createdAt: string;
    revision?: number;
  };
  volume: number;
  fadeIn: number;
  fadeOut: number;
  textProps?: TextLayerProps;
  shapeProps?: ShapeLayerProps;
  pathProps?: PathLayerProps;
  solidProps?: SolidLayerProps;
  cameraProps?: CameraLayerProps;
  lightProps?: LightLayerProps;
  particleProps?: ParticleLayerProps;
  visualizerProps?: VisualizerLayerProps;
  captionProps?: CaptionLayerProps;
  waveform?: number[];
  synthPreset?: SynthPreset;
  /** Catalog preset IDs already applied to this clip; prevents accidental duplicate transitions. */
  appliedPresetIds?: string[];
  /** Edit-point transition attached to this clip's incoming cut. */
  transitionIn?: TimelineTransition;
  colorLabel: string;
}

export interface TimelineTrack {
  id: string;
  name: string;
  kind: TrackKind;
  muted: boolean;
  solo: boolean;
  locked: boolean;
  visible: boolean;
  height: number;
  /** Fairlight mixer properties */
  volumeDb?: number; // -36 .. +12 dB
  pan?: number; // -1 .. +1
  eqLow?: number; // -12 .. +12 dB
  eqMid?: number; // -12 .. +12 dB
  eqHigh?: number; // -12 .. +12 dB
  compressor?: boolean;
}

export type TimelineTransitionStyle = 'cross-dissolve' | 'dip-black' | 'dip-white' | 'wipe' | 'push' | 'zoom';
export type TimelineTransitionDirection = 'left' | 'right' | 'up' | 'down';

export interface TimelineTransition {
  id: string;
  presetId: string;
  name: string;
  style: TimelineTransitionStyle;
  direction: TimelineTransitionDirection;
  duration: number;
  intensity: number;
}

export interface TimelineMarker {
  id: string;
  time: number;
  label: string;
  color: string;
}

export interface WorkAreaRange {
  enabled: boolean;
  inTime: number;
  outTime: number;
}

export interface CompositionSettings {
  name: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
  backgroundColor: string;
  /** How source media is fitted when the sequence aspect ratio differs. */
  fitMode?: 'contain' | 'cover' | 'stretch';
  /** 0..100 object-position for crop-to-fill media fitting. */
  fitPositionX?: number;
  fitPositionY?: number;
}

export interface EffectDefinition {
  type: EffectType;
  name: string;
  category:
    | 'Blur & Sharpen'
    | 'Stylize'
    | 'Color Correction'
    | 'Distort'
    | 'Generate'
    | 'Keying'
    | 'Channel'
    | 'Perspective'
    | 'Matte'
    | 'Noise & Grain'
    | 'Simulation'
    | 'Immersive Video'
    | 'Utility'
    | '3D Channel'
    | 'Text'
    | 'Time'
    | 'Transition';
  description: string;
  defaultParams: Record<string, number>;
  pluginId?: string;
  pluginEffectId?: string;
  parameterRanges?: Record<string, { min: number; max: number; step: number }>;
}

export type PresetPackVendor = 'FX';

export type PresetCategory =
  | 'Animation'
  | 'Transition'
  | 'Graphics'
  | '3D Rig'
  | 'Effects'
  | 'Color LUT'
  | 'Titles'
  | 'Shapes'
  | 'Backgrounds'
  | 'Particles'
  | 'Visualizers'
  | 'Icons'
  | 'Frames'
  | 'Callouts'
  | 'Dividers'
  | 'Captions'
  | 'Infographics'
  | 'Social Kits'
  | 'UI Elements'
  | 'Decorative'
  | 'Textures';

export interface CatalogAssetTemplate {
  kind: Extract<MediaKind, 'text' | 'shape' | 'solid' | 'particles' | 'visualizer' | 'path' | 'caption'>;
  duration?: number;
  /** Offset from the composition centre for grouped, independently editable kits. */
  offset?: {
    x?: number;
    y?: number;
    scale?: number;
    rotation?: number;
    opacity?: number;
  };
  defaultText?: TextLayerProps;
  defaultShape?: ShapeLayerProps;
  defaultSolid?: SolidLayerProps;
  defaultParticles?: ParticleLayerProps;
  defaultVisualizer?: VisualizerLayerProps;
  defaultPath?: PathLayerProps;
  defaultCaption?: CaptionLayerProps;
}

export interface CatalogMotionVariant {
  direction?: 'left' | 'right' | 'up' | 'down' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'center';
  intensity?: number;
  duration?: number;
  easing?: EasingType;
  bezier?: [number, number, number, number];
}

export interface MotionPresetItem {
  id: string;
  name: string;
  vendor: PresetPackVendor;
  category: PresetCategory;
  description: string;
  accentColor: string;
  sfxPreset?: SfxPresetName;
  basePresetId?: string;
  effectType?: EffectType;
  effectParams?: Record<string, number>;
  lutName?: string;
  lutStrength?: number;
  lutMood?: 'cinema' | 'commercial' | 'documentary' | 'music-video' | 'wedding' | 'sci-fi' | 'travel' | 'tech';
  motionVariant?: CatalogMotionVariant;
  assetTemplate?: CatalogAssetTemplate;
  /** Multi-layer asset kit. Each template becomes its own editable timeline clip. */
  assetTemplates?: CatalogAssetTemplate[];
}

export interface SavedProjectPayload {
  version: number;
  savedAt: string;
  composition: CompositionSettings;
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  assets?: ProjectAsset[];
  markers?: TimelineMarker[];
  workArea?: WorkAreaRange;
}
