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
  | 'caption'
  | 'precomp'
  | 'file';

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
  | 'rotation'
  | 'rotationX'
  | 'rotationY'
  | 'orientationX'
  | 'orientationY'
  | 'orientationZ'
  | 'anchorZ'
  | 'scaleX'
  | 'scaleY'
  | 'scaleZ'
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

export type ToolMode = 'select' | 'track-select' | 'track-select-backward' | 'razor' | 'ripple' | 'rolling' | 'rate-stretch' | 'slip' | 'slide' | 'pen' | 'pin' | 'mask' | 'roto' | 'brush' | 'clone' | 'eraser' | 'zoom' | 'text' | 'shape' | 'hand';

export interface PaintStrokePoint {
  /** Normalized coordinates on the source layer. */
  x: number;
  y: number;
}

export interface PaintStroke {
  id: string;
  mode: 'paint' | 'erase' | 'clone';
  points: PaintStrokePoint[];
  color: string;
  /** Brush diameter normalized to the source width. */
  size: number;
  opacity: number;
  /** Source-media time in seconds. */
  time: number;
  /** Zero = current source frame; larger values extend the stroke through time. */
  duration: number;
  cloneSource?: PaintStrokePoint;
}


export type LeftDockTab =
  | 'bin'
  | 'assets'
  | 'source'
  | 'fonts'
  | 'effects'
  | 'packs'
  | 'sfx'
  | 'transitions'
  | 'color'
  | 'audio'
  | 'fusion'
  | 'tracker'
  | 'remove'
  | 'backup'
  | 'captions'
  | 'studio'
  | 'online'
  | 'ai';

export type WorkspacePreset =
  | 'compositing'
  | 'media'
  | 'cut'
  | 'editing'
  | 'color'
  | 'motion3d'
  | 'fusion'
  | 'fairlight';

export type ViewLayoutMode = '1-view' | '2-views-h' | '2-views-v' | '3-views' | '4-views';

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
  | 'lumakey'
  | 'spill_suppress'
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
  | `plugin:${string}`;

export type TextAnimatorPreset =
  | 'none'
  | 'typewriter'
  | 'slide-up'
  | 'word-pop'
  | 'glitch-decode'
  | `animator-${number}`
  | `textfx-${number}`;

export interface SpeedRampPoint {
  id: string;
  /** Clip-local timeline time in seconds. */
  time: number;
  /** Playback-rate multiplier: 0.5 = half speed, 2 = double speed. */
  speed: number;
}

export interface ClipSpeedChangeOptions {
  preserveDuration?: boolean;
  ripple?: boolean;
  reversed?: boolean;
  /** Browser media-element pitch preservation for audio clips. */
  maintainAudioPitch?: boolean;
  /** Rate Stretch overrides. */
  newStartTime?: number;
  newDuration?: number;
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
  /** Local Z-axis anchor offset in world units for 3D layers. */
  anchorZ?: number;
  /** Percentage scale per local axis; omitted values inherit the legacy uniform scale. */
  scaleX?: number;
  scaleY?: number;
  scaleZ?: number;
  /** Orientation is independent of the animated X/Y/Z rotation channels. */
  orientationX?: number;
  orientationY?: number;
  orientationZ?: number;
  /** Percentage where 100 = 100% (1.0x); retained for 2D and legacy projects. */
  scale: number;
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

export interface EffectItem {
  id: string;
  type: EffectType;
  name: string;
  enabled: boolean;
  params: Record<string, number>;
  /** Optional clip-local time range in seconds. Omitted bounds use the full clip duration. */
  startTime?: number;
  endTime?: number;
  /** Per-parameter AE-style animation curves using clip-local timeline seconds. */
  keyframes?: Record<string, Keyframe[]>;
  /** Registry identity for a compiled Kinetix effect extension. */
  pluginId?: string;
  pluginEffectId?: string;
  /** Approved third-party OpenFX effect. The actual binary path stays in the desktop main process. */
  nativeOpenFx?: {
    identifier: string;
    apiVersion: number;
    versionMajor: number;
    versionMinor: number;
    /** OpenFX context reported by the native descriptor. */
    context?: string;
    contexts?: string[];
    clips?: Array<{ name: string; label: string; isOutput: boolean; isOptional: boolean; isMask: boolean }>;
    /** OFX clip name -> connected Kinetix timeline clip ID. */
    inputConnections?: Record<string, string>;
    parameters?: Array<{ id: string; label: string; type: string; defaultValue: number; min: number; max: number; step: number }>;
  };
}

export type RotoAiMode = 'person' | 'general' | 'temporal';

export interface RotoBrushSeed {
  /** Normalised source-layer coordinates from 0 to 1. */
  x: number;
  y: number;
  /** Brush radius as a fraction of the source frame's shorter edge. Older seeds omit it. */
  radius?: number;
}

export interface RotoBrushFrame {
  /** Source-media time in seconds. */
  time: number;
  width: number;
  height: number;
  /** PackBits-compressed/base64 8-bit alpha matte; legacy raw base64 project frames remain supported. */
  alpha: string;
  foregroundSeeds: RotoBrushSeed[];
  backgroundSeeds: RotoBrushSeed[];
  /** True when this matte was generated by temporal tracking rather than a user correction. */
  propagated?: boolean;
  /** Optical-flow confidence from 0 to 1 for automatically propagated frames. */
  confidence?: number;
}

export interface RotoBrushData {
  enabled: boolean;
  frames: RotoBrushFrame[];
  feather: number;
  choke: number;
  edgeContrast: number;
  /** Pretrained segmentation model used for this matte; legacy projects default to person. */
  aiMode?: RotoAiMode;
}

export interface LayerMask {
  enabled: boolean;
  shape: 'rect' | 'rounded-rect' | 'ellipse';
  x: number;
  y: number;
  width: number;
  height: number;
  feather: number;
  inverted: boolean;
  opacity: number;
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

export interface GradientStop {
  offset: number;
  color: string;
  opacity?: number;
}

export interface GradientFill {
  /** Linear, radial, conic/angular, or a mirrored linear gradient. */
  type: 'linear' | 'radial' | 'conic' | 'reflected';
  angle: number;
  stops: GradientStop[];
  /** Gradient origin as a percentage inside the layer bounds. */
  centerX?: number;
  centerY?: number;
  /** Radial radius relative to the layer's half-diagonal. */
  radius?: number;
  /** Repeat the complete stop sequence across the gradient axis/radius. */
  repeat?: boolean;
  repeatCount?: number;
}

export type TextAnimatorProperty =
  | 'positionX' | 'positionY' | 'scale' | 'rotation' | 'skew' | 'opacity'
  | 'tracking' | 'lineSpacing' | 'characterOffset' | 'characterValue'
  | 'blur' | 'fillColor' | 'strokeColor' | 'strokeWidth' | 'anchorX' | 'anchorY';
export type TextAnimatorNumericProperty = Exclude<TextAnimatorProperty, 'fillColor' | 'strokeColor'>;
export type TextAnimatorSelectorUnit = 'characters' | 'words' | 'lines';
export type TextAnimatorSelectorShape = 'square' | 'ramp-up' | 'ramp-down' | 'triangle' | 'round' | 'smooth';
export interface TextAnimatorSelector {
  mode: 'range' | 'wiggly';
  basedOn: TextAnimatorSelectorUnit;
  start: number;
  end: number;
  offset: number;
  shape: TextAnimatorSelectorShape;
  amount: number;
  frequency: number;
  correlation: number;
  randomSeed: number;
}
export interface TextAnimatorColorKeyframe {
  id: string;
  time: number;
  value: string;
  easing: EasingType;
  bezier?: [number, number, number, number];
}
export interface TextAnimatorLayer {
  id: string;
  name: string;
  enabled: boolean;
  properties: Partial<Record<TextAnimatorProperty, number | string>>;
  keyframes?: Partial<Record<TextAnimatorNumericProperty, Keyframe[]>>;
  colorKeyframes?: Partial<Record<'fillColor' | 'strokeColor', TextAnimatorColorKeyframe[]>>;
  selector: TextAnimatorSelector;
}
export interface TextContentKeyframe {
  id: string;
  time: number;
  value: string;
  easing: EasingType;
}
export interface TextTrimPathSettings {
  enabled: boolean;
  start: number;
  end: number;
  offset: number;
  strokeColor: string;
  strokeWidth: number;
  keyframes?: Partial<Record<'start' | 'end' | 'offset', Keyframe[]>>;
}

export interface TextLayerProps {
  text: string;
  fontSize: number;
  /** Any installed system font family; users may type a family name directly. */
  fontFamily?: string;
  /** Optional embedded TTF/OTF/WOFF data URL used to create true vector 3D glyph geometry. */
  fontAssetData?: string;
  /** Original uploaded font filename, for the inspector and project portability. */
  fontAssetName?: string;
  fontStyle?: 'normal' | 'italic';
  color: string;
  fillGradient?: GradientFill;
  fontWeight: number;
  letterSpacing: number;
  lineHeight?: number;
  /** Optional local typographic baseline curve. */
  textPathMode?: 'none' | 'arc-up' | 'arc-down' | 'wave' | 'custom';
  /** SVG path `d` data used by the custom Text-on-Path renderer. */
  textPathData?: string;
  /** Radius in pixels for arc text paths. */
  textPathRadius?: number;
  /** Vertical amplitude in pixels for wave text paths. */
  textPathAmplitude?: number;
  /** Positive values raise the text relative to its baseline. */
  baselineShift?: number;
  align: 'left' | 'center' | 'right' | 'justify';
  backgroundColor?: string;
  backgroundGradient?: GradientFill;
  /** false explicitly removes both manual and preset-generated text backplates. */
  backgroundEnabled?: boolean;
  backgroundPadding?: number;
  backgroundRadius?: number;
  shadowEnabled?: boolean;
  shadowColor?: string;
  shadowDistance?: number;
  shadowBlur?: number;
  shadowOpacity?: number;
  shadowAngle?: number;
  /** Depth of the text extrusion in local layer pixels; used when the layer's 3D switch is enabled. */
  extrusionDepth?: number;
  /** Direction of the 2D glyph extrusion on the local text plane, in degrees. */
  extrusionAngle?: number;
  extrusionColor?: string;
  /** Stylized edge bevel controls for the rasterized 3D text face. */
  bevelSize?: number;
  bevelSegments?: number;
  bevelColor?: string;
  strokeColor?: string;
  strokeGradient?: GradientFill;
  strokeWidth?: number;
  /** false explicitly suppresses text outlines, including animated preset outlines. */
  strokeEnabled?: boolean;
  animator?: TextAnimatorPreset;
  /** Overall animator strength from 0 to 200 percent. */
  animatorIntensity?: number;
  /** Entrance duration override in seconds. */
  animatorDuration?: number;
  /** String changes held between editable text-content keyframes. */
  contentKeyframes?: TextContentKeyframe[];
  /** Independent per-character AE-style animator stack with range/wiggly selectors. */
  animatorLayers?: TextAnimatorLayer[];
  /** Live outline reveal; text remains editable and is never converted to a shape layer. */
  trimPath?: TextTrimPathSettings;
  /** Additional First/Last Margin controls for custom text-on-path layouts. */
  textPathFirstMargin?: number;
  textPathLastMargin?: number;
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
  /** Opacity of the vector interior, independent from the outline. */
  fillOpacity?: number;
  fillGradient?: GradientFill;
  strokeColor: string;
  strokeGradient?: GradientFill;
  strokeWidth: number;
  cornerRadius: number;
  sides?: number;
  /** Extrusion distance along local Z, in scene units. Used by 3D shape layers. */
  depth?: number;
  /** Optional side-wall material; omitted uses a shaded version of the face fill. */
  sideColor?: string;
  /** Stylized front-edge bevel controls for extruded vector shapes. */
  bevelSize?: number;
  bevelSegments?: number;
  bevelColor?: string;
}

export interface PathPoint {
  x: number;
  y: number;
  handleInX?: number;
  handleInY?: number;
  handleOutX?: number;
  handleOutY?: number;
}

export interface MotionPathData {
  /** Composition-centered cubic Bézier points copied from a Pen or vector path layer. */
  points: PathPoint[];
  closed: boolean;
  autoOrient: boolean;
  sourceClipId?: string;
}

export interface PathLayerProps {
  points: PathPoint[];
  closed: boolean;
  strokeColor: string;
  strokeWidth: number;
  fillColor: string;
  /** Opacity of the vector interior, independent from the path stroke. */
  fillOpacity?: number;
  fillGradient?: GradientFill;
  strokeGradient?: GradientFill;
  trimStart: number; // 0..100
  trimEnd: number; // 0..100
  dashed: boolean;
}

export interface SolidLayerProps {
  color: string;
  gradient?: GradientFill;
  width: number;
  height: number;
}

export interface CameraLayerProps {
  fov: number; // horizontal field of view in degrees
  lensShiftX?: number;
  lensShiftY?: number;
  focalLength: number;
  sensorWidth?: number;
  sensorPreset?: 'full-frame' | 'super-35' | 'aps-c' | 'micro-four-thirds' | 'imax' | 'custom';
  cameraMode?: 'one-node' | 'two-node';
  lookAtX: number;
  lookAtY: number;
  lookAtZ: number;
  useTarget?: boolean;
  targetClipId?: string;
  nearClip?: number;
  farClip?: number;
  depthOfField: boolean;
  focusDistance?: number;
  focusTargetClipId?: string;
  aperture: number;
  dofBlurStrength?: number;
  irisShape?: 'circle' | 'hexagon' | 'octagon' | 'decagon' | 'dodecagon';
  irisRotation?: number;
  shakeAmplitude?: number;
  shakeFrequency?: number;
}

export interface LightLayerProps {
  lightType: 'point' | 'spot' | 'ambient' | 'parallel' | 'area' | 'dome';
  color: string;
  intensity: number;
  coneAngle: number;
  coneFeather?: number;
  falloff: number;
  falloffMode?: 'none' | 'smooth' | 'inverse-square-clamped';
  temperatureKelvin?: number;
  useTemperature?: boolean;
  goboPattern?: 'none' | 'window' | 'blinds' | 'grid' | 'dots';
  goboScale?: number;
  /** Grayscale 0..255 mask sampled from an imported user image for 2.5D projection. */
  goboImagePixels?: number[];
  goboImageWidth?: number;
  goboImageHeight?: number;
  goboImageName?: string;
  areaSize?: number;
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
  /** Desktop-only original media path used for native transcode jobs. */
  sourcePath?: string;
  /** Content-addressed CFR proxy used by the preview monitor only. */
  proxyId?: string;
  proxySrc?: string;
  duration: number;
  width?: number;
  height?: number;
  thumbnail?: string;
  waveform?: number[];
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
  /** Reusable child sequence payload when this asset is a nested composition. */
  defaultPrecomp?: NestedCompositionData;
  /** Original byte size for imported/downloaded project files. */
  fileSizeBytes?: number;
  /** Lowercase filename extension for generic project-bin files. */
  fileExtension?: string;
  /** Recolourable SVG artwork identity from the built-in graphic library. */
  graphicAssetPresetId?: string;
  graphicAssetKind?: 'icon' | 'png';
  graphicAssetColor?: string;
  /** Online asset provenance retained with the project. */
  sourceUrl?: string;
  license?: string;
  attribution?: string;
  provider?: string;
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

export interface ContentAwareFillSettings {
  enabled: boolean;
  /** Region center in normalized layer coordinates, 0..100. */
  x: number;
  y: number;
  width: number;
  height: number;
  feather: number;
  quality: 'fast' | 'standard' | 'high';
  /** When enabled, the tracked point moves the removal region through the clip. */
  followMotionTrack?: boolean;
}

export type ColorNodeKind = 'input' | 'primary' | 'curves' | 'secondary' | 'look' | 'output';
export interface ColorNode {
  id: string;
  kind: ColorNodeKind;
  label: string;
  x: number;
  y: number;
  enabled: boolean;
  grade?: Partial<ColorWheelGrade>;
}
export interface ColorNodeConnection { id: string; from: string; to: string; }
export interface ColorNodeGraph { nodes: ColorNode[]; connections: ColorNodeConnection[]; }

export interface CameraTrackPoint {
  time: number;
  x: number;
  y: number;
  z: number;
  rotationX: number;
  rotationY: number;
  rotation: number;
  confidence: number;
}
export interface CameraTrackSolution {
  points: CameraTrackPoint[];
  sourceWidth: number;
  sourceHeight: number;
  focalLength: number;
  solvedAt: string;
}

export interface NestedCompositionData {
  id: string;
  name: string;
  composition: CompositionSettings;
  tracks: TimelineTrack[];
  clips: TimelineClip[];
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
  /** Preview-only proxy; final export continues to read the original src. */
  proxyId?: string;
  proxySrc?: string;
  /** Editable vector family identity and current artwork colour. */
  graphicAssetPresetId?: string;
  graphicAssetKind?: 'icon' | 'png';
  graphicAssetColor?: string;
  is3D: boolean;
  /** Layer switches mirror the AE timeline: omitted means enabled/unlocked/not soloed. */
  enabled?: boolean;
  locked?: boolean;
  solo?: boolean;
  /** Transform-based directional motion blur, rendered in preview and export. */
  motionBlur?: boolean;
  parentId?: string | null;
  blendMode: BlendMode;
  trackMatte?: TrackMatteMode;
  /** Explicit visual layer used as this clip's alpha/luma matte. Omitted = nearest visible track above. */
  trackMatteSourceId?: string;
  speed?: number; // 0.01 .. 100 (default 1)
  speedRamp?: SpeedRampPoint[];
  reversed?: boolean;
  maintainAudioPitch?: boolean;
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
  colorGraph?: ColorNodeGraph;
  precompData?: NestedCompositionData;
  contentAwareFill?: ContentAwareFillSettings;
  cameraTrackSolution?: CameraTrackSolution;
  mask?: LayerMask;
  /** Click-to-isolate Roto Brush alpha frames, persisted with the clip. */
  rotoBrush?: RotoBrushData;
  /** Editable, source-frame paint / clone / eraser strokes. */
  paintStrokes?: PaintStroke[];
  colorGrade?: ColorWheelGrade;
  trackData?: MotionTrackData;
  /** Optional Pen/Vector path that drives this layer's position over its timeline duration. */
  motionPath?: MotionPathData;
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

export type AudioFxId = 'bass' | 'treble' | 'delay' | 'flange' | 'highPass' | 'lowPass' | 'modulator' | 'parametricEq' | 'eqFrequency' | 'reverb' | 'tone' | 'backwards';

export interface TimelineTrack {
  id: string;
  name: string;
  kind: TrackKind;
  muted: boolean;
  solo: boolean;
  locked: boolean;
  visible: boolean;
  /** Premiere-style edit target; undefined in older projects means enabled. */
  targeted?: boolean;
  /** Sync Lock ripples this track when an edit removes time on a synced track. */
  syncLocked?: boolean;
  height: number;
  /** Fairlight mixer properties */
  volumeDb?: number; // -36 .. +12 dB
  pan?: number; // -1 .. +1
  eqLow?: number; // -12 .. +12 dB
  eqMid?: number; // -12 .. +12 dB
  eqHigh?: number; // -12 .. +12 dB
  compressor?: boolean;
  /** Live Web Audio track FX controls. Values are normalized percentages except cutoff frequencies. */
  audioFx?: Partial<Record<AudioFxId, number>>;
}

export type TimelineTransitionStyle =
  | 'cross-dissolve' | 'dip-black' | 'dip-white' | 'wipe' | 'push' | 'zoom'
  | 'whip' | 'spin' | 'glitch' | 'flash' | 'film-burn' | 'blur-dissolve'
  | 'iris' | 'radial' | 'tile-shatter' | 'card-flip-3d';
export type TimelineTransitionDirection =
  | 'left' | 'right' | 'up' | 'down'
  | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'center';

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
  backgroundGradient?: GradientFill;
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
    | 'Transition'
    | 'Audio';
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
  | 'Textures'
  | 'Icon Sets'
  | 'PNG Assets';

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
  /** Subject topic for browsing large, individually named asset libraries. */
  assetSubcategory?: string;
  sfxPreset?: SfxPresetName;
  /** Real bundled sound file path; when present this is played as media, not synthesized. */
  audioAssetUrl?: string;
  audioAssetDuration?: number;
  audioAssetLicense?: string;
  audioAssetSource?: string;
  /** Explicit two-clip edit-point renderer used by transition-library presets. */
  transitionStyle?: TimelineTransitionStyle;
  basePresetId?: string;
  effectType?: EffectType;
  effectParams?: Record<string, number>;
  lutName?: string;
  lutStrength?: number;
  lutMood?: 'cinema' | 'commercial' | 'documentary' | 'music-video' | 'wedding' | 'sci-fi' | 'travel' | 'tech';
  /** ID of a deterministic procedural material texture from the built-in texture library. */
  texturePresetId?: string;
  /** Deterministic transparent vector-style PNG icon preset. */
  iconPresetId?: string;
  /** Deterministic opaque zigzag-gradient artwork preset (legacy field name retained for saved-project compatibility). */
  pngAssetPresetId?: string;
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
  compositionStack?: CompositionStackEntry[];
  /** Shared editable 3D scene used by Scene3DStudio and Timeline Orbit preview. */
  sharedSceneDocument?: string;
}

export interface CompositionStackEntry {
  composition: CompositionSettings;
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  markers?: TimelineMarker[];
  workArea?: WorkAreaRange;
  parentClipId: string;
}
