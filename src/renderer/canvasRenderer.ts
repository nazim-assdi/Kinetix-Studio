import {
  BlendMode,
  ColorWheelGrade,
  CompositionSettings,
  EffectItem,
  GradientFill,
  LayerMask,
  RotoBrushFrame,
  PathPoint,
  PaintStroke,
  TimelineClip,
  TimelineTrack,
  ToolMode,
  ViewportCameraAngle,
  ViewportOrbitState,
} from '../types/editor';
import {
  applyLumaMatteToPixels,
  CameraViewState,
  computeAnchorScreenCenter,
  computeLightShading,
  projectLayerPointThroughCamera,
  projectLayerThroughCamera,
  quaternionFromEuler,
  resolveCameraViewState,
  resolveWorldTransform,
  rotateVector3,
  createPolygonalApertureKernel,
  sampleGoboImageMask,
} from '../engine/math3d';
import { evaluateClipMask, evaluateClipTransform, getClipLocalTime, getClipSpeedAtLocalTime, getClipTimelineTime, sampleMotionPath } from '../engine/keyframes';
import { evaluateEffectStackAtTime, isEffectActiveAtTime } from '../engine/effectKeyframes';
import { evaluateColorNodeGraph } from '../engine/colorGraph';
import { findAdjacentOutgoingClip, getTransitionProgress } from '../engine/transitions';
import { shouldRenderVisualLayer, shouldUseCameraLayer, shouldUseLightLayer } from '../engine/layerSwitches';
import { getTextAnimatorDefinition } from '../data/textAnimators';
import { evaluateTextAnimatorProperty, evaluateTextAnimatorColor, evaluateTextAnimatorWeights, evaluateTextContentAtTime, evaluateTextTrimPathValue, mixTextColor } from '../engine/textAnimator';
import { applyCubeLutToCanvas } from '../engine/lut';
import {
  applyHslSecondaryToPixels,
  applyLumetriBuiltInLookToPixels,
  applyLumetriCreativeToPixels,
  applyLumetriRgbCurvesToPixels,
  applyLumetriSecondaryCurvesToPixels,
  applyLumetriSharpenToPixels,
  resolveActiveColorGrade,
} from '../engine/lumetri';
import { renderRegisteredPluginEffect } from '../engine/effectPlugins';
import { draw3DCardFlipTransition } from './transition3d';
import { applyKeyingToPixels, applySpillSuppressToPixels } from '../engine/keying';
import { decodeRotoAlpha, processRotoAlpha } from '../engine/rotoBrush';
import { StableFluidVolumeSimulation, type VolumeEmitterSettings } from '../engine/volumetricFluid3d';
import { getText3DPreviewAspect, Text3DAnimatorRenderer } from '../engine/text3dAnimatorRenderer';
import { applyContentAwareFill } from '../engine/contentAwareFill';
import { normalizeTrimIntervals, traceAlphaContours, type TextOutlineContour } from '../engine/textOutline';
import { shouldIncludeLayerRenderClip } from '../engine/layerRender';
import { getRealtimeEffectPreviewSize, getRealtimePlaybackScale } from './realtimePreview';

interface TextFluidPreviewCache {
  signature: string;
  mode: 'fire' | 'smoke';
  solver: StableFluidVolumeSimulation;
  settings: VolumeEmitterSettings;
  lastTime: number;
  alphaMask: Uint8Array;
  imageData: ImageData;
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D;
  maskWidth: number;
  maskHeight: number;
}

type NativeOpenFxOverlayCommand = {
  kind: 'primitive' | 'text';
  primitive?: number;
  points?: Array<[number, number]>;
  text?: string;
  position?: [number, number];
  alignment?: number;
  colour: [number, number, number, number];
  lineWidth: number;
  stipple: number;
};

export interface MediaCache {
  images: Map<string, HTMLImageElement>;
  videos: Map<string, HTMLVideoElement>;
  scratch: Map<string, HTMLCanvasElement>;
  textFluidPreviews: Map<string, TextFluidPreviewCache>;
  rotoBrushMasks: Map<string, { signature: string; alpha: string; canvas: HTMLCanvasElement }>;
  textPathCaches: Map<string, { signature: string; path: SVGPathElement; length: number; midpoint: DOMPoint }>;
  textOutlineCaches: Map<string, { signature: string; contours: TextOutlineContour[]; totalLength: number; scale: number }>;
  text3DRenderer: Text3DAnimatorRenderer;
  /** CPU-rendered OpenFX frames and API-independent OverlayInteractV2 preview commands. */
  nativeOpenFxFrames: Map<string, ImageData>;
  nativeOpenFxOverlays: Map<string, NativeOpenFxOverlayCommand[]>;
  nativeOpenFxPending: Set<string>;
  nativeOpenFxFailed: Set<string>;
  nativeOpenFxPromises: Map<string, Promise<void>>;
  nativeOpenFxErrors: Map<string, string>;
  nativeOpenFxLastError: string;
  nativeOpenFxFrameReady?: () => void;
  nativeOpenFxRenderEnabled: boolean;
  nativeOpenFxFrameContext: { fps: number; duration: number };
}

export function createMediaCache(): MediaCache {
  return {
    images: new Map(),
    videos: new Map(),
    scratch: new Map(),
    textFluidPreviews: new Map(),
    rotoBrushMasks: new Map(),
    textPathCaches: new Map(),
    textOutlineCaches: new Map(),
    text3DRenderer: new Text3DAnimatorRenderer(),
    nativeOpenFxFrames: new Map(),
    nativeOpenFxOverlays: new Map(),
    nativeOpenFxPending: new Set(),
    nativeOpenFxFailed: new Set(),
    nativeOpenFxPromises: new Map(),
    nativeOpenFxErrors: new Map(),
    nativeOpenFxLastError: '',
    nativeOpenFxRenderEnabled: false,
    nativeOpenFxFrameContext: { fps: 30, duration: 1 },
  };
}

function getTextFluidPreview(
  mediaCache: MediaCache,
  clipId: string,
  text: string,
  fontFamily: string,
  fontWeight: number | string,
  fontSize: number,
  letterSpacing: number,
  localTime: number,
  mode: 'fire' | 'smoke',
): HTMLCanvasElement | null {
  const maskWidth = 96;
  const maskHeight = 48;
  const signature = [mode, text, fontFamily, fontWeight, fontSize, letterSpacing].join('|');
  let state = mediaCache.textFluidPreviews.get(clipId);
  if (!state || state.signature !== signature) {
    const maskCanvas = document.createElement('canvas');
    maskCanvas.width = maskWidth;
    maskCanvas.height = maskHeight;
    const maskContext = maskCanvas.getContext('2d', { willReadFrequently: true });
    if (!maskContext) return null;
    maskContext.clearRect(0, 0, maskWidth, maskHeight);
    const scale = Math.min((maskWidth - 6) / Math.max(1, fontSize * Math.max(1, text.length) * 0.62), (maskHeight - 8) / Math.max(1, fontSize * 1.5));
    const scaledFontSize = Math.max(4, fontSize * scale);
    maskContext.font = `${fontWeight} ${scaledFontSize}px "${fontFamily}", sans-serif`;
    maskContext.textAlign = 'center';
    maskContext.textBaseline = 'middle';
    maskContext.fillStyle = '#FFFFFF';
    if ('letterSpacing' in maskContext) {
      (maskContext as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${letterSpacing * scale}px`;
    }
    const lines = text.split('\n');
    const lineHeight = scaledFontSize * 1.18;
    lines.forEach((line, index) => {
      maskContext.fillText(line, maskWidth * 0.5, maskHeight * 0.5 + (index - (lines.length - 1) * 0.5) * lineHeight, maskWidth - 4);
    });
    const pixels = maskContext.getImageData(0, 0, maskWidth, maskHeight).data;
    const alphaMask = new Uint8Array(maskWidth * maskHeight);
    for (let i = 0; i < alphaMask.length; i++) alphaMask[i] = pixels[i * 4 + 3];
    const canvas = document.createElement('canvas');
    canvas.width = maskWidth;
    canvas.height = maskHeight;
    const context = canvas.getContext('2d');
    if (!context) return null;
    const solver = new StableFluidVolumeSimulation(14, 20, 10);
    solver.seedFromTextMask(alphaMask, maskWidth, maskHeight, mode);
    const settings: VolumeEmitterSettings = {
      mode,
      rise: mode === 'fire' ? 2.8 : 2.2,
      spread: 1,
      turbulence: mode === 'fire' ? 0.72 : 0.9,
      size: 1,
      density: 1,
      buoyancy: mode === 'fire' ? 3.4 : 1.35,
      dissipation: mode === 'fire' ? 1.12 : 0.72,
      vorticity: mode === 'fire' ? 0.8 : 1.25,
      particleCount: 0,
      gravity: 9.81,
      drag: 0.5,
      restitution: 0.2,
    };
    const imageData = context.createImageData(maskWidth, maskHeight);
    state = {
      signature, mode, solver, settings, lastTime: 0, alphaMask,
      imageData, canvas, context, maskWidth, maskHeight,
    };
    mediaCache.textFluidPreviews.set(clipId, state);
  }

  const targetTime = Math.max(0, Math.min(12, Number.isFinite(localTime) ? localTime : 0));
  if (targetTime + 0.025 < state.lastTime) {
    state.solver.seedFromTextMask(state.alphaMask, state.maskWidth, state.maskHeight, state.mode);
    state.lastTime = 0;
  }
  while (state.lastTime + 0.0005 < targetTime) {
    const delta = Math.min(0.05, targetTime - state.lastTime);
    state.solver.step(delta, state.settings);
    state.lastTime += delta;
  }
  state.solver.writeTextProjection(state.imageData.data, state.maskWidth, state.maskHeight, state.mode);
  state.context.putImageData(state.imageData, 0, 0);
  return state.canvas;
}

function applyPolygonalApertureBlur(
  source: HTMLCanvasElement,
  cache: MediaCache,
  cacheKey: string,
  radius: number,
  blades: number,
  rotationDegrees: number
): void {
  if (radius < 0.5 || blades < 3) return;
  // Cap scratch pixels to keep high-resolution 4K projects responsive on CPUs.
  const scale = Math.min(0.5, Math.sqrt(262144 / Math.max(1, source.width * source.height)));
  const outputWidth = Math.max(1, Math.ceil(source.width * scale));
  const outputHeight = Math.max(1, Math.ceil(source.height * scale));
  const output = getScratchCanvas(cache, cacheKey, outputWidth, outputHeight);
  const context = output.getContext('2d');
  if (!context) return;
  const samples = createPolygonalApertureKernel(radius, blades, rotationDegrees);
  context.save();
  context.globalCompositeOperation = 'lighter';
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'medium';
  for (const sample of samples) {
    context.globalAlpha = sample.weight;
    context.drawImage(
      source,
      sample.x * scale,
      sample.y * scale,
      outputWidth,
      outputHeight
    );
  }
  context.restore();
  const sourceContext = source.getContext('2d');
  if (!sourceContext) return;
  sourceContext.save();
  sourceContext.setTransform(1, 0, 0, 1, 0, 0);
  sourceContext.globalAlpha = 1;
  sourceContext.globalCompositeOperation = 'copy';
  sourceContext.clearRect(0, 0, source.width, source.height);
  sourceContext.drawImage(output, 0, 0, source.width, source.height);
  sourceContext.restore();
}

/** Applies a user's grayscale gobo image as a projected light cookie on the 2.5D layer. */
function applyImageGoboProjection(
  source: HTMLCanvasElement,
  cache: MediaCache,
  clip: TimelineClip,
  layerWorld: ReturnType<typeof resolveWorldTransform>,
  lights: TimelineClip[],
  allClips: TimelineClip[],
  globalTime: number,
  width: number,
  height: number
): void {
  const projectors = lights.filter((light) =>
    light.lightProps?.lightType === 'spot' &&
    (light.lightProps.goboImagePixels?.length ?? 0) > 0 &&
    (light.lightProps.goboImageWidth ?? 0) > 0 &&
    (light.lightProps.goboImageHeight ?? 0) > 0
  );
  if (projectors.length === 0 || clip.kind === 'camera' || clip.kind === 'light') return;
  // A bounded pixel budget avoids a full-resolution CPU lighting pass on 4K timelines.
  const sampleScale = Math.min(0.5, Math.sqrt(262144 / Math.max(1, width * height)));
  const outputWidth = Math.max(1, Math.ceil(width * sampleScale));
  const outputHeight = Math.max(1, Math.ceil(height * sampleScale));
  const overlay = getScratchCanvas(cache, `gobo-image-${clip.id}`, outputWidth, outputHeight);
  const overlayContext = overlay.getContext('2d');
  if (!overlayContext) return;
  overlayContext.drawImage(source, 0, 0, outputWidth, outputHeight);
  const original = overlayContext.getImageData(0, 0, outputWidth, outputHeight);
  const pixels = original.data;
  const overlayPixels = overlayContext.createImageData(outputWidth, outputHeight);
  const out = overlayPixels.data;
  const layerOrientation = layerWorld.orientation ?? quaternionFromEuler(layerWorld.rotationX, layerWorld.rotationY, layerWorld.rotation);
  const colorChannel = (hex: string, channel: number) => {
    const value = parseInt(hex.replace('#', ''), 16);
    return Number.isFinite(value) ? ((value >> (16 - channel * 8)) & 255) / 255 : 1;
  };
  const smooth = (edge0: number, edge1: number, value: number) => {
    const t = Math.max(0, Math.min(1, (value - edge0) / Math.max(0.00001, edge1 - edge0)));
    return t * t * (3 - 2 * t);
  };
  const goboSamples = projectors.map((light) => {
    const props = light.lightProps!;
    const world = resolveWorldTransform(light, allClips, globalTime);
    const position = { x: world.x, y: world.y, z: -420 + world.z };
    const orientation = world.orientation ?? quaternionFromEuler(world.rotationX, world.rotationY, world.rotation);
    const inverse = { x: -orientation.x, y: -orientation.y, z: -orientation.z, w: orientation.w };
    const cone = Math.max(0.01, Math.tan(Math.max(1, Math.min(179, props.coneAngle)) * Math.PI / 360));
    const feather = Math.max(0, Math.min(100, props.coneFeather ?? 25)) / 100;
    const outerCos = Math.cos(Math.max(1, Math.min(179, props.coneAngle)) * Math.PI / 360);
    const innerCos = Math.cos(Math.max(1, Math.min(179, props.coneAngle)) * Math.PI / 360 * (1 - feather * 0.72));
    const forward = rotateVector3({ x: 0, y: 0, z: 1 }, orientation);
    const mode = props.falloffMode ?? 'smooth';
    return {
      props, position, inverse, cone, outerCos, innerCos, forward, mode,
      red: colorChannel(props.useTemperature ? (props.temperatureKelvin && props.temperatureKelvin < 4200 ? '#FFB46A' : props.temperatureKelvin && props.temperatureKelvin > 6500 ? '#B7D5FF' : '#FFF0D4') : props.color, 0),
      green: colorChannel(props.useTemperature ? (props.temperatureKelvin && props.temperatureKelvin < 4200 ? '#FFB46A' : props.temperatureKelvin && props.temperatureKelvin > 6500 ? '#B7D5FF' : '#FFF0D4') : props.color, 1),
      blue: colorChannel(props.useTemperature ? (props.temperatureKelvin && props.temperatureKelvin < 4200 ? '#FFB46A' : props.temperatureKelvin && props.temperatureKelvin > 6500 ? '#B7D5FF' : '#FFF0D4') : props.color, 2),
    };
  });
  for (let y = 0; y < outputHeight; y++) {
    for (let x = 0; x < outputWidth; x++) {
      const index = (y * outputWidth + x) * 4;
      const sourceAlpha = pixels[index + 3] / 255;
      if (sourceAlpha <= 0.01) continue;
      const localPoint = {
        x: ((x + 0.5) * (width / outputWidth) - width / 2) * layerWorld.scale / 100,
        y: ((y + 0.5) * (height / outputHeight) - height / 2) * layerWorld.scale / 100,
        z: 0,
      };
      const offset = rotateVector3(localPoint, layerOrientation);
      const worldPoint = { x: layerWorld.x + offset.x, y: layerWorld.y + offset.y, z: layerWorld.z + offset.z };
      let red = 0; let green = 0; let blue = 0; let alpha = 0;
      for (const sample of goboSamples) {
        const vector = {
          x: worldPoint.x - sample.position.x,
          y: worldPoint.y - sample.position.y,
          z: worldPoint.z - sample.position.z,
        };
        const distance = Math.max(0.001, Math.hypot(vector.x, vector.y, vector.z));
        const cosine = (vector.x * sample.forward.x + vector.y * sample.forward.y + vector.z * sample.forward.z) / distance;
        const coneMask = smooth(sample.outerCos, sample.innerCos, cosine);
        if (coneMask <= 0 || cosine <= 0) continue;
        const local = rotateVector3(vector, sample.inverse);
        const depth = Math.max(0.001, local.z);
        const u = 0.5 + local.x / (2 * depth * sample.cone);
        const v = 0.5 - local.y / (2 * depth * sample.cone);
        if (u < 0 || u > 1 || v < 0 || v > 1) continue;
        const imageWidth = sample.props.goboImageWidth!;
        const imageHeight = sample.props.goboImageHeight!;
        const mask = sampleGoboImageMask(sample.props.goboImagePixels!, imageWidth, imageHeight, u, v);
        const falloff = sample.mode === 'none'
          ? 1
          : sample.mode === 'smooth'
            ? 1 / (1 + distance / 620)
            : Math.max(0, Math.min(2.5, 1 / Math.pow(Math.max(0.12, distance / 320), 2)));
        const power = Math.max(0, Math.min(1.5, sample.props.intensity / 100)) * falloff * coneMask * mask * 0.34;
        red += sample.red * power;
        green += sample.green * power;
        blue += sample.blue * power;
        alpha += power;
      }
      if (alpha <= 0.001) continue;
      out[index] = Math.round(Math.min(255, red * 255));
      out[index + 1] = Math.round(Math.min(255, green * 255));
      out[index + 2] = Math.round(Math.min(255, blue * 255));
      out[index + 3] = Math.round(Math.min(255, sourceAlpha * Math.min(0.85, alpha) * 255));
    }
  }
  overlayContext.putImageData(overlayPixels, 0, 0);
  const sourceContext = source.getContext('2d');
  if (!sourceContext) return;
  sourceContext.save();
  sourceContext.setTransform(1, 0, 0, 1, 0, 0);
  sourceContext.globalAlpha = 1;
  sourceContext.globalCompositeOperation = 'lighter';
  sourceContext.drawImage(overlay, 0, 0, width, height);
  sourceContext.restore();
}

function getScratchCanvas(
  cache: MediaCache,
  key: string,
  width: number,
  height: number
): HTMLCanvasElement {
  let c = cache.scratch.get(key);
  if (!c) {
    c = document.createElement('canvas');
    cache.scratch.set(key, c);
  }
  const tw = Math.max(1, Math.round(width));
  const th = Math.max(1, Math.round(height));
  if (c.width !== tw || c.height !== th) {
    c.width = tw;
    c.height = th;
  }
  const sctx = c.getContext('2d');
  if (sctx) {
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = 'high';
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.clearRect(0, 0, tw, th);
  }
  return c;
}

interface ScreenPoint2D {
  x: number;
  y: number;
}

function drawTexturedTriangle(
  ctx: CanvasRenderingContext2D,
  texture: HTMLCanvasElement,
  source: [ScreenPoint2D, ScreenPoint2D, ScreenPoint2D],
  destination: [ScreenPoint2D, ScreenPoint2D, ScreenPoint2D]
) {
  const [s1, s2, s3] = source;
  const [d1, d2, d3] = destination;
  const denominator =
    s1.x * (s2.y - s3.y) +
    s2.x * (s3.y - s1.y) +
    s3.x * (s1.y - s2.y);
  if (Math.abs(denominator) < 0.0001) return;

  const a = (d1.x * (s2.y - s3.y) + d2.x * (s3.y - s1.y) + d3.x * (s1.y - s2.y)) / denominator;
  const b = (d1.y * (s2.y - s3.y) + d2.y * (s3.y - s1.y) + d3.y * (s1.y - s2.y)) / denominator;
  const c = (d1.x * (s3.x - s2.x) + d2.x * (s1.x - s3.x) + d3.x * (s2.x - s1.x)) / denominator;
  const d = (d1.y * (s3.x - s2.x) + d2.y * (s1.x - s3.x) + d3.y * (s2.x - s1.x)) / denominator;
  const e = (
    d1.x * (s2.x * s3.y - s3.x * s2.y) +
    d2.x * (s3.x * s1.y - s1.x * s3.y) +
    d3.x * (s1.x * s2.y - s2.x * s1.y)
  ) / denominator;
  const f = (
    d1.y * (s2.x * s3.y - s3.x * s2.y) +
    d2.y * (s3.x * s1.y - s1.x * s3.y) +
    d3.y * (s1.x * s2.y - s2.x * s1.y)
  ) / denominator;

  // Separate affine triangle clips otherwise leave hairline gaps along the
  // perspective mesh diagonals. Expand the clip only (not the UV transform)
  // by a sub-pixel overlap so neighbouring triangles meet cleanly.
  const centerX = (d1.x + d2.x + d3.x) / 3;
  const centerY = (d1.y + d2.y + d3.y) / 3;
  const seamOverlap = 0.85;
  const expand = (point: ScreenPoint2D): ScreenPoint2D => {
    const dx = point.x - centerX;
    const dy = point.y - centerY;
    const length = Math.hypot(dx, dy) || 1;
    return { x: point.x + (dx / length) * seamOverlap, y: point.y + (dy / length) * seamOverlap };
  };
  const c1 = expand(d1);
  const c2 = expand(d2);
  const c3 = expand(d3);
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(c1.x, c1.y);
  ctx.lineTo(c2.x, c2.y);
  ctx.lineTo(c3.x, c3.y);
  ctx.closePath();
  ctx.clip();
  ctx.transform(a, b, c, d, e, f);
  ctx.drawImage(texture, 0, 0);
  ctx.restore();
}

/** Perspective-correctly maps a layer texture onto a subdivided 3D plane. */
function drawPerspectiveLayerPlane(
  ctx: CanvasRenderingContext2D,
  texture: HTMLCanvasElement,
  world: ReturnType<typeof resolveWorldTransform>,
  cameraClip: TimelineClip | null,
  clips: TimelineClip[],
  playheadTime: number,
  width: number,
  height: number,
  layerWidth: number,
  layerHeight: number,
  anchorX: number,
  anchorY: number,
  cameraState: CameraViewState,
  planeDepth = 0
) {
  const segments = 8;
  const left = width / 2 - layerWidth / 2 - anchorX;
  const top = height / 2 - layerHeight / 2 - anchorY;
  const cellW = layerWidth / segments;
  const cellH = layerHeight / segments;

  for (let row = 0; row < segments; row++) {
    for (let column = 0; column < segments; column++) {
      const sx0 = left + column * cellW;
      const sx1 = sx0 + cellW;
      const sy0 = top + row * cellH;
      const sy1 = sy0 + cellH;
      const project = (sx: number, sy: number) =>
        projectLayerPointThroughCamera(
          world,
          cameraClip,
          clips,
          playheadTime,
          width,
          height,
          sx - width / 2,
          sy - height / 2,
          planeDepth,
          cameraState
        );
      const p00 = project(sx0, sy0);
      const p10 = project(sx1, sy0);
      const p11 = project(sx1, sy1);
      const p01 = project(sx0, sy1);
      if (!p00.visible || !p10.visible || !p11.visible || !p01.visible) continue;

      drawTexturedTriangle(
        ctx,
        texture,
        [{ x: sx0, y: sy0 }, { x: sx1, y: sy0 }, { x: sx1, y: sy1 }],
        [p00, p10, p11]
      );
      drawTexturedTriangle(
        ctx,
        texture,
        [{ x: sx0, y: sy0 }, { x: sx1, y: sy1 }, { x: sx0, y: sy1 }],
        [p00, p11, p01]
      );
    }
  }
}

function gradientStopColor(stop: GradientFill['stops'][number]): string {
  const opacity = Math.max(0, Math.min(1, stop.opacity ?? 1));
  const hex = /^#([0-9a-f]{6})$/i.exec(stop.color);
  if (hex) {
    const channels = [0, 2, 4].map((offset) => Number.parseInt(hex[1].slice(offset, offset + 2), 16));
    return opacity < 0.999
      ? `rgba(${channels[0]}, ${channels[1]}, ${channels[2]}, ${opacity})`
      : stop.color;
  }
  const rgba = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(stop.color);
  if (rgba) {
    const alpha = Math.max(0, Math.min(1, Number(rgba[4] ?? 1) * opacity));
    return `rgba(${rgba[1]}, ${rgba[2]}, ${rgba[3]}, ${alpha})`;
  }
  return stop.color;
}

function createLayerGradient(
  ctx: CanvasRenderingContext2D,
  gradient: GradientFill,
  width: number,
  height: number
): CanvasGradient {
  const base = [...gradient.stops]
    .filter((stop) => Number.isFinite(stop.offset))
    .sort((a, b) => a.offset - b.offset)
    .map((stop) => ({ ...stop, offset: Math.max(0, Math.min(1, stop.offset)) }));
  const safeStops = base.length >= 2 ? base : [
    { offset: 0, color: base[0]?.color ?? '#38BDF8', opacity: base[0]?.opacity ?? 1 },
    { offset: 1, color: '#A78BFA', opacity: 1 },
  ];
  const reflected = gradient.type === 'reflected'
    ? [
        ...safeStops.map((stop) => ({ ...stop, offset: stop.offset * 0.5 })),
        ...[...safeStops].reverse().map((stop) => ({ ...stop, offset: 0.5 + (1 - stop.offset) * 0.5 })),
      ]
    : safeStops;
  const repeatCount = gradient.repeat ? Math.max(2, Math.min(16, Math.round(gradient.repeatCount ?? 4))) : 1;
  const stops = Array.from({ length: repeatCount }, (_, cycle) =>
    reflected.map((stop) => ({ ...stop, offset: (cycle + stop.offset) / repeatCount }))
  ).flat().sort((a, b) => a.offset - b.offset);
  const centerX = ((Math.max(0, Math.min(100, gradient.centerX ?? 50)) / 100) - 0.5) * width;
  const centerY = ((Math.max(0, Math.min(100, gradient.centerY ?? 50)) / 100) - 0.5) * height;
  const radians = (Number.isFinite(gradient.angle) ? gradient.angle : 0) * Math.PI / 180;
  const radius = Math.max(1, Math.hypot(width, height) * 0.5 * Math.max(1, Math.min(200, gradient.radius ?? 100)) / 100);

  let result: CanvasGradient;
  if (gradient.type === 'radial') {
    result = ctx.createRadialGradient(centerX, centerY, 0, centerX, centerY, radius);
  } else if (gradient.type === 'conic' && typeof ctx.createConicGradient === 'function') {
    result = ctx.createConicGradient(radians, centerX, centerY);
  } else {
    const halfLength = Math.max(1, (Math.abs(width * Math.cos(radians)) + Math.abs(height * Math.sin(radians))) / 2);
    result = ctx.createLinearGradient(
      centerX - Math.cos(radians) * halfLength,
      centerY - Math.sin(radians) * halfLength,
      centerX + Math.cos(radians) * halfLength,
      centerY + Math.sin(radians) * halfLength
    );
  }
  for (const stop of stops) {
    result.addColorStop(Math.max(0, Math.min(1, stop.offset)), gradientStopColor(stop));
  }
  return result;
}
function shadeHexColor(color: string, factor: number): string {
  const match = /^#?([0-9a-f]{6})$/i.exec(color);
  if (!match) return color;
  const value = Number.parseInt(match[1], 16);
  const r = Math.max(0, Math.min(255, Math.round(((value >> 16) & 255) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(((value >> 8) & 255) * factor)));
  const b = Math.max(0, Math.min(255, Math.round((value & 255) * factor)));
  return `rgb(${r}, ${g}, ${b})`;
}

/** Draws the actual side walls of an extruded 3D vector shape before its front plane. */
function drawExtrudedShapeSides(
  ctx: CanvasRenderingContext2D,
  world: ReturnType<typeof resolveWorldTransform>,
  clip: TimelineClip,
  clips: TimelineClip[],
  playheadTime: number,
  activeCamera: TimelineClip | null,
  cameraState: CameraViewState,
  width: number,
  height: number,
  anchorX: number,
  anchorY: number,
  depth: number
) {
  const props = clip.shapeProps;
  if (!props || Math.abs(depth) <= 0.01) return;
  const shapeTransform = evaluateClipTransform(clip, playheadTime);
  const shapeWidth = Math.max(1, shapeTransform.shapeWidth ?? props.width);
  const shapeHeight = Math.max(1, shapeTransform.shapeHeight ?? props.height);
  const halfW = shapeWidth / 2;
  const halfH = shapeHeight / 2;
  const left = -halfW, right = halfW, top = -halfH, bottom = halfH;
  const outline: ScreenPoint2D[] = [];
  const addPolygon = (points: ScreenPoint2D[]) => outline.push(...points);
  const regularPolygon = (count: number, innerRatio = 1) => {
    const radius = Math.min(halfW, halfH);
    return Array.from({ length: count }, (_, index) => {
      const angle = (index / count) * Math.PI * 2 - Math.PI / 2;
      const radial = innerRatio === 1 || index % 2 === 0 ? 1 : innerRatio;
      return { x: Math.cos(angle) * radius * radial, y: Math.sin(angle) * radius * radial };
    });
  };
  const cubic = (p0: ScreenPoint2D, p1: ScreenPoint2D, p2: ScreenPoint2D, p3: ScreenPoint2D, samples = 10) => {
    for (let index = 0; index <= samples; index++) {
      const t = index / samples, u = 1 - t;
      outline.push({
        x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
        y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
      });
    }
  };
  switch (props.shapeType) {
    case 'circle':
    case 'ring':
    case 'ellipse': {
      const rx = props.shapeType === 'ellipse' ? halfW : Math.min(halfW, halfH);
      const ry = props.shapeType === 'ellipse' ? halfH : Math.min(halfW, halfH);
      for (let index = 0; index < 48; index++) {
        const angle = (index / 48) * Math.PI * 2;
        outline.push({ x: Math.cos(angle) * rx, y: Math.sin(angle) * ry });
      }
      break;
    }
    case 'polygon': addPolygon(regularPolygon(Math.max(3, Math.min(32, Math.round(props.sides ?? 6))))); break;
    case 'triangle': addPolygon([{ x: 0, y: top }, { x: right, y: bottom }, { x: left, y: bottom }]); break;
    case 'diamond': addPolygon([{ x: 0, y: top }, { x: right, y: 0 }, { x: 0, y: bottom }, { x: left, y: 0 }]); break;
    case 'pentagon': addPolygon(regularPolygon(5)); break;
    case 'hexagon': addPolygon(regularPolygon(6)); break;
    case 'heptagon': addPolygon(regularPolygon(7)); break;
    case 'octagon': addPolygon(regularPolygon(8)); break;
    case 'star': addPolygon(regularPolygon(10, 0.43)); break;
    case 'star-6': addPolygon(regularPolygon(12, 0.48)); break;
    case 'burst': addPolygon(regularPolygon(24, 0.55)); break;
    case 'arrow': addPolygon([
      { x: left, y: -shapeHeight * 0.18 }, { x: shapeWidth * 0.08, y: -shapeHeight * 0.18 },
      { x: shapeWidth * 0.08, y: -shapeHeight * 0.42 }, { x: right, y: 0 },
      { x: shapeWidth * 0.08, y: shapeHeight * 0.42 }, { x: shapeWidth * 0.08, y: shapeHeight * 0.18 },
      { x: left, y: shapeHeight * 0.18 },
    ]); break;
    case 'chevron': addPolygon([
      { x: left, y: top }, { x: -shapeWidth * 0.12, y: top }, { x: right, y: 0 },
      { x: -shapeWidth * 0.12, y: bottom }, { x: left, y: bottom }, { x: shapeWidth * 0.05, y: 0 },
    ]); break;
    case 'cross':
    case 'plus': {
      const arm = props.shapeType === 'cross' ? 0.18 : 0.16;
      addPolygon([
        { x: -shapeWidth * arm, y: top }, { x: shapeWidth * arm, y: top },
        { x: shapeWidth * arm, y: -shapeHeight * arm }, { x: right, y: -shapeHeight * arm },
        { x: right, y: shapeHeight * arm }, { x: shapeWidth * arm, y: shapeHeight * arm },
        { x: shapeWidth * arm, y: bottom }, { x: -shapeWidth * arm, y: bottom },
        { x: -shapeWidth * arm, y: shapeHeight * arm }, { x: left, y: shapeHeight * arm },
        { x: left, y: -shapeHeight * arm }, { x: -shapeWidth * arm, y: -shapeHeight * arm },
      ]); break;
    }
    case 'minus': addPolygon([{ x: left, y: -shapeHeight * 0.16 }, { x: right, y: -shapeHeight * 0.16 }, { x: right, y: shapeHeight * 0.16 }, { x: left, y: shapeHeight * 0.16 }]); break;
    case 'trapezoid': addPolygon([{ x: -shapeWidth * 0.32, y: top }, { x: shapeWidth * 0.32, y: top }, { x: right, y: bottom }, { x: left, y: bottom }]); break;
    case 'parallelogram': addPolygon([{ x: -shapeWidth * 0.28, y: top }, { x: right, y: top }, { x: shapeWidth * 0.28, y: bottom }, { x: left, y: bottom }]); break;
    case 'speech-bubble': addPolygon([
      { x: left, y: top }, { x: right, y: top }, { x: right, y: shapeHeight * 0.24 },
      { x: shapeWidth * 0.12, y: shapeHeight * 0.24 }, { x: -shapeWidth * 0.04, y: bottom },
      { x: -shapeWidth * 0.08, y: shapeHeight * 0.24 }, { x: left, y: shapeHeight * 0.24 },
    ]); break;
    case 'lightning': addPolygon([
      { x: shapeWidth * 0.08, y: top }, { x: -shapeWidth * 0.28, y: shapeHeight * 0.08 },
      { x: -shapeWidth * 0.02, y: shapeHeight * 0.08 }, { x: -shapeWidth * 0.16, y: bottom },
      { x: shapeWidth * 0.3, y: -shapeHeight * 0.12 }, { x: shapeWidth * 0.04, y: -shapeHeight * 0.12 },
    ]); break;
    case 'heart':
      cubic({ x: 0, y: shapeHeight * 0.42 }, { x: -shapeWidth * 0.12, y: shapeHeight * 0.28 }, { x: -shapeWidth * 0.5, y: -shapeHeight * 0.02 }, { x: -shapeWidth * 0.46, y: -shapeHeight * 0.24 }, 8);
      cubic({ x: -shapeWidth * 0.46, y: -shapeHeight * 0.24 }, { x: -shapeWidth * 0.42, y: -shapeHeight * 0.54 }, { x: -shapeWidth * 0.08, y: -shapeHeight * 0.53 }, { x: 0, y: -shapeHeight * 0.28 }, 8);
      cubic({ x: 0, y: -shapeHeight * 0.28 }, { x: shapeWidth * 0.08, y: -shapeHeight * 0.53 }, { x: shapeWidth * 0.42, y: -shapeHeight * 0.54 }, { x: shapeWidth * 0.46, y: -shapeHeight * 0.24 }, 8);
      cubic({ x: shapeWidth * 0.46, y: -shapeHeight * 0.24 }, { x: shapeWidth * 0.5, y: -shapeHeight * 0.02 }, { x: shapeWidth * 0.12, y: shapeHeight * 0.28 }, { x: 0, y: shapeHeight * 0.42 }, 8);
      break;
    case 'cloud':
      cubic({ x: -shapeWidth * 0.38, y: shapeHeight * 0.22 }, { x: -shapeWidth * 0.57, y: shapeHeight * 0.08 }, { x: -shapeWidth * 0.49, y: -shapeHeight * 0.19 }, { x: -shapeWidth * 0.25, y: -shapeHeight * 0.2 }, 8);
      cubic({ x: -shapeWidth * 0.25, y: -shapeHeight * 0.2 }, { x: -shapeWidth * 0.18, y: -shapeHeight * 0.49 }, { x: shapeWidth * 0.2, y: -shapeHeight * 0.5 }, { x: shapeWidth * 0.28, y: -shapeHeight * 0.2 }, 8);
      cubic({ x: shapeWidth * 0.28, y: -shapeHeight * 0.2 }, { x: shapeWidth * 0.57, y: -shapeHeight * 0.22 }, { x: shapeWidth * 0.59, y: shapeHeight * 0.16 }, { x: shapeWidth * 0.34, y: shapeHeight * 0.25 }, 8);
      cubic({ x: shapeWidth * 0.34, y: shapeHeight * 0.25 }, { x: shapeWidth * 0.27, y: shapeHeight * 0.49 }, { x: -shapeWidth * 0.12, y: shapeHeight * 0.47 }, { x: -shapeWidth * 0.2, y: shapeHeight * 0.25 }, 8);
      cubic({ x: -shapeWidth * 0.2, y: shapeHeight * 0.25 }, { x: -shapeWidth * 0.28, y: shapeHeight * 0.28 }, { x: -shapeWidth * 0.34, y: shapeHeight * 0.27 }, { x: -shapeWidth * 0.38, y: shapeHeight * 0.22 }, 5);
      break;
    case 'rounded-rect': {
      const radius = Math.max(0, Math.min(props.cornerRadius || 28, Math.min(shapeWidth, shapeHeight) / 2));
      const corners: Array<{ cx: number; cy: number; start: number }> = [
        { cx: right - radius, cy: top + radius, start: -Math.PI / 2 },
        { cx: right - radius, cy: bottom - radius, start: 0 },
        { cx: left + radius, cy: bottom - radius, start: Math.PI / 2 },
        { cx: left + radius, cy: top + radius, start: Math.PI },
      ];
      corners.forEach((corner) => {
        for (let index = 0; index <= 6; index++) {
          const angle = corner.start + (index / 6) * Math.PI / 2;
          outline.push({ x: corner.cx + Math.cos(angle) * radius, y: corner.cy + Math.sin(angle) * radius });
        }
      });
      break;
    }
    case 'line': return;
    case 'rect':
    case 'lower-third':
    default: addPolygon([{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }]);
  }
  if (outline.length < 3) return;

  const project = (point: ScreenPoint2D, z: number) =>
    projectLayerPointThroughCamera(
      world,
      activeCamera,
      clips,
      playheadTime,
      width,
      height,
      point.x - anchorX,
      point.y - anchorY,
      z,
      cameraState
    );

  ctx.save();
  ctx.lineWidth = Math.max(0.8, Math.min(4, props.strokeWidth || 1));
  ctx.lineJoin = 'round';

  for (let index = 0; index < outline.length; index++) {
    const next = (index + 1) % outline.length;
    const a = outline[index];
    const b = outline[next];
    const backA = project(a, 0);
    const backB = project(b, 0);
    const frontA = project(a, depth);
    const frontB = project(b, depth);
    if (!backA.visible || !backB.visible || !frontA.visible || !frontB.visible) continue;

    const shade = 0.48 + (index % 5) * 0.065;
    ctx.fillStyle = props.sideColor ?? shadeHexColor(props.fillColor, shade);
    ctx.strokeStyle = shadeHexColor(props.strokeColor, 0.72);
    ctx.beginPath();
    ctx.moveTo(backA.x, backA.y);
    ctx.lineTo(backB.x, backB.y);
    ctx.lineTo(frontB.x, frontB.y);
    ctx.lineTo(frontA.x, frontA.y);
    ctx.closePath();
    ctx.fill();
    if (props.strokeWidth > 0) ctx.stroke();
  }

  const bevelSize = Math.max(0, Math.min(40, props.bevelSize ?? 0));
  if (bevelSize > 0) {
    const bevelPasses = Math.max(1, Math.min(8, Math.round(props.bevelSegments ?? 3)));
    const frontOutline = outline.map((point) => project(point, depth));
    if (frontOutline.every((point) => point.visible)) {
      for (let pass = bevelPasses; pass >= 1; pass--) {
        ctx.save();
        ctx.globalAlpha *= 0.14 + (pass / bevelPasses) * 0.28;
        ctx.strokeStyle = props.bevelColor ?? '#F8FAFC';
        ctx.lineWidth = Math.max(0.5, bevelSize * 2 * (pass / bevelPasses));
        ctx.lineJoin = 'round';
        ctx.beginPath();
        frontOutline.forEach((point, index) => index === 0 ? ctx.moveTo(point.x, point.y) : ctx.lineTo(point.x, point.y));
        ctx.closePath();
        ctx.stroke();
        ctx.restore();
      }
    }
  }
  ctx.restore();
}

function getFittedMediaSize(
  sourceWidth: number,
  sourceHeight: number,
  frameWidth: number,
  frameHeight: number,
  fitMode: 'contain' | 'cover' | 'stretch'
): { width: number; height: number } {
  if (fitMode === 'stretch') return { width: frameWidth, height: frameHeight };
  const scale = fitMode === 'cover'
    ? Math.max(frameWidth / Math.max(1, sourceWidth), frameHeight / Math.max(1, sourceHeight))
    : Math.min(frameWidth / Math.max(1, sourceWidth), frameHeight / Math.max(1, sourceHeight));
  return { width: sourceWidth * scale, height: sourceHeight * scale };
}

function drawFittedMedia(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  drawWidth: number,
  drawHeight: number,
  frameWidth: number,
  frameHeight: number,
  fitMode: 'contain' | 'cover' | 'stretch',
  fitPositionX = 50,
  fitPositionY = 50
): { width: number; height: number } {
  ctx.save();
  if (fitMode === 'cover') {
    ctx.beginPath();
    ctx.rect(-frameWidth / 2, -frameHeight / 2, frameWidth, frameHeight);
    ctx.clip();
  }
  const overflowX = Math.max(0, drawWidth - frameWidth);
  const overflowY = Math.max(0, drawHeight - frameHeight);
  const offsetX = (Math.max(0, Math.min(100, fitPositionX)) / 100 - 0.5) * overflowX;
  const offsetY = (Math.max(0, Math.min(100, fitPositionY)) / 100 - 0.5) * overflowY;
  ctx.drawImage(
    source,
    -drawWidth / 2 - offsetX,
    -drawHeight / 2 - offsetY,
    drawWidth,
    drawHeight
  );
  ctx.restore();
  return fitMode === 'contain'
    ? { width: drawWidth, height: drawHeight }
    : { width: frameWidth, height: frameHeight };
}

function getOrLoadImage(
  cache: MediaCache,
  src: string,
  onReady?: () => void
): HTMLImageElement | null {
  let img = cache.images.get(src);
  if (!img) {
    img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      onReady?.();
    };
    img.src = src;
    cache.images.set(src, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

function getOrLoadVideo(
  cache: MediaCache,
  src: string,
  localMediaTime: number,
  isPlaying: boolean,
  onReady?: () => void,
  playbackRate = 1,
  reversed = false
): HTMLVideoElement | null {
  let video = cache.videos.get(src);
  if (!video) {
    video = document.createElement('video');
    video.src = src;
    video.muted = true;
    video.playsInline = true;
    video.crossOrigin = 'anonymous';
    video.preload = 'auto';
    video.onloadeddata = () => {
      onReady?.();
    };
    cache.videos.set(src, video);
  }

  if (video.readyState >= 2) {
    const clampedTarget = Math.max(
      0,
      Math.min(video.duration || localMediaTime, localMediaTime)
    );
    if (reversed) {
      // HTMLVideoElement does not provide reliable negative playbackRate support.
      // Pause and seek to the exact reverse source time on every preview frame.
      if (!video.paused) video.pause();
      if (Math.abs(video.currentTime - clampedTarget) > 0.012) {
        video.currentTime = clampedTarget;
      }
    } else if (isPlaying) {
      video.playbackRate = Math.max(0.1, Math.min(8, playbackRate));
      if (video.paused) video.play().catch(() => {});
      if (Math.abs(video.currentTime - clampedTarget) > 0.22) {
        video.currentTime = clampedTarget;
      }
    } else {
      if (!video.paused) video.pause();
      if (Math.abs(video.currentTime - clampedTarget) > 0.04) {
        video.currentTime = clampedTarget;
      }
    }
    return video;
  }
  return null;
}

/**
 * Captures the selected image/video as it appears inside its local composition frame.
 * The bounded 512px analysis surface keeps interactive Roto Brush selection practical.
 */
export function captureClipFrameForRotoBrush(
  cache: MediaCache,
  clip: TimelineClip,
  composition: CompositionSettings,
  playheadTime: number,
  onMediaLoaded?: () => void
): HTMLCanvasElement | null {
  if (!clip.src || (clip.kind !== 'image' && clip.kind !== 'video')) return null;
  const localTime = getClipLocalTime(clip, playheadTime);
  let source: HTMLImageElement | HTMLVideoElement | null = null;
  let sourceWidth = 0, sourceHeight = 0;
  if (clip.kind === 'image') {
    const image = getOrLoadImage(cache, clip.src, onMediaLoaded);
    if (!image) return null;
    source = image;
    sourceWidth = image.naturalWidth;
    sourceHeight = image.naturalHeight;
  } else {
    const timelineLocal = Math.max(0, Math.min(clip.duration, playheadTime - clip.start));
    const video = getOrLoadVideo(
      cache,
      clip.src,
      clip.sourceIn + localTime,
      false,
      onMediaLoaded,
      getClipSpeedAtLocalTime(clip, timelineLocal),
      Boolean(clip.reversed)
    );
    if (!video || video.readyState < 2) return null;
    source = video;
    sourceWidth = video.videoWidth;
    sourceHeight = video.videoHeight;
  }
  if (!source || sourceWidth < 2 || sourceHeight < 2) return null;
  const analysisScale = Math.min(1, 512 / Math.max(composition.width, composition.height));
  const width = Math.max(2, Math.round(composition.width * analysisScale));
  const height = Math.max(2, Math.round(composition.height * analysisScale));
  const frame = getScratchCanvas(cache, 'roto-source-' + clip.id, width, height);
  const context = frame.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  const fitMode = composition.fitMode ?? 'contain';
  const fitted = getFittedMediaSize(sourceWidth, sourceHeight, width, height, fitMode);
  context.save();
  context.translate(width / 2, height / 2);
  drawFittedMedia(
    context,
    source,
    fitted.width,
    fitted.height,
    width,
    height,
    fitMode,
    composition.fitPositionX ?? 50,
    composition.fitPositionY ?? 50
  );
  context.restore();
  return frame;
}

function applyPaintStrokes(
  layerTexture: HTMLCanvasElement,
  cache: MediaCache,
  clip: TimelineClip,
  sourceTime: number,
  fps: number,
  width: number,
  height: number
): void {
  const strokes = clip.paintStrokes;
  if (!strokes?.length) return;
  const frameTolerance = 0.5 / Math.max(1, fps);
  const active = strokes.filter((stroke) => stroke.duration > 0
    ? sourceTime >= stroke.time - frameTolerance && sourceTime <= stroke.time + stroke.duration + frameTolerance
    : Math.abs(sourceTime - stroke.time) <= frameTolerance);
  if (!active.length) return;

  const paintCanvas = getScratchCanvas(cache, 'paint-overlay-' + clip.id, width, height);
  const context = paintCanvas.getContext('2d');
  if (!context) return;
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.globalAlpha = 1;
  context.globalCompositeOperation = 'source-over';
  context.filter = 'none';
  context.clearRect(0, 0, width, height);
  context.restore();
  const cloneStrokes = active.filter((stroke) => stroke.mode === 'clone' && stroke.cloneSource);
  let cloneSource: HTMLCanvasElement | null = null;
  if (cloneStrokes.length > 0) {
    cloneSource = getScratchCanvas(cache, 'paint-clone-source-' + clip.id, width, height);
    const cloneContext = cloneSource.getContext('2d');
    if (cloneContext) {
      cloneContext.clearRect(0, 0, width, height);
      cloneContext.drawImage(layerTexture, 0, 0, width, height);
    } else cloneSource = null;
  }

  const tracePath = (target: CanvasRenderingContext2D, points: PaintStroke['points']) => {
    if (!points.length) return;
    target.beginPath();
    target.moveTo(points[0].x * width, points[0].y * height);
    for (let index = 1; index < points.length; index++) {
      target.lineTo(points[index].x * width, points[index].y * height);
    }
  };

  for (const stroke of active) {
    const points = stroke.points.filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
    if (points.length === 0) continue;
    const lineWidth = Math.max(1, Math.min(width * 0.35, stroke.size * width));
    const opacity = Math.max(0, Math.min(1, stroke.opacity / 100));

    if (stroke.mode === 'clone' && cloneSource && stroke.cloneSource) {
      const first = points[0];
      const dx = (first.x - stroke.cloneSource.x) * width;
      const dy = (first.y - stroke.cloneSource.y) * height;
      const maskCanvas = getScratchCanvas(cache, 'paint-clone-mask-' + clip.id, width, height);
      const maskContext = maskCanvas.getContext('2d');
      const patchCanvas = getScratchCanvas(cache, 'paint-clone-patch-' + clip.id, width, height);
      const patchContext = patchCanvas.getContext('2d');
      if (!maskContext || !patchContext) continue;

      maskContext.clearRect(0, 0, width, height);
      maskContext.save();
      maskContext.lineCap = 'round';
      maskContext.lineJoin = 'round';
      maskContext.lineWidth = lineWidth;
      maskContext.strokeStyle = '#FFFFFF';
      maskContext.fillStyle = '#FFFFFF';
      tracePath(maskContext, points);
      maskContext.stroke();
      if (points.length === 1) {
        maskContext.beginPath();
        maskContext.arc(first.x * width, first.y * height, lineWidth / 2, 0, Math.PI * 2);
        maskContext.fill();
      }
      maskContext.restore();

      patchContext.clearRect(0, 0, width, height);
      patchContext.globalCompositeOperation = 'source-over';
      patchContext.drawImage(cloneSource, dx, dy, width, height);
      patchContext.globalCompositeOperation = 'destination-in';
      patchContext.drawImage(maskCanvas, 0, 0);
      patchContext.globalCompositeOperation = 'source-over';

      context.save();
      context.globalAlpha = opacity;
      context.globalCompositeOperation = 'source-over';
      context.drawImage(patchCanvas, 0, 0);
      context.restore();
      continue;
    }

    context.save();
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.lineWidth = lineWidth;
    context.globalAlpha = opacity;
    tracePath(context, points);
    if (stroke.mode === 'erase') {
      context.globalCompositeOperation = 'destination-out';
      context.strokeStyle = '#FFFFFF';
      context.fillStyle = '#FFFFFF';
    } else {
      context.globalCompositeOperation = 'source-over';
      context.strokeStyle = stroke.color || '#FFFFFF';
      context.fillStyle = stroke.color || '#FFFFFF';
    }
    context.stroke();
    if (points.length === 1) {
      context.beginPath();
      context.arc(points[0].x * width, points[0].y * height, lineWidth / 2, 0, Math.PI * 2);
      context.fill();
    }
    context.restore();
  }

  const layerContext = layerTexture.getContext('2d');
  if (layerContext) {
    layerContext.save();
    layerContext.setTransform(1, 0, 0, 1, 0, 0);
    layerContext.globalAlpha = 1;
    layerContext.globalCompositeOperation = 'source-over';
    layerContext.drawImage(paintCanvas, 0, 0, width, height);
    layerContext.restore();
  }
}

function applyRotoBrushMask(
  layerTexture: HTMLCanvasElement,
  cache: MediaCache,
  clip: TimelineClip,
  sourceTime: number,
  width: number,
  height: number
): void {
  const roto = clip.rotoBrush;
  if (!roto?.enabled || roto.frames.length === 0) return;
  const frames = [...roto.frames].sort((a, b) => a.time - b.time);
  let selected: RotoBrushFrame = frames[0];
  for (const frame of frames) {
    if (frame.time <= sourceTime + 0.0001) selected = frame;
    else break;
  }
  const signature = [
    selected.time, selected.width, selected.height, selected.alpha.length,
    roto.feather, roto.choke, roto.edgeContrast,
  ].join('|');
  let cached = cache.rotoBrushMasks.get(clip.id);
  if (!cached || cached.signature !== signature || cached.alpha !== selected.alpha) {
    const decoded = decodeRotoAlpha(selected.alpha);
    const expected = selected.width * selected.height;
    if (decoded.length < expected) return;
    const alpha = processRotoAlpha(
      decoded.subarray(0, expected),
      selected.width,
      selected.height,
      { feather: roto.feather, choke: roto.choke, edgeContrast: roto.edgeContrast }
    );
    const maskCanvas = document.createElement('canvas');
    maskCanvas.width = selected.width;
    maskCanvas.height = selected.height;
    const maskContext = maskCanvas.getContext('2d');
    if (!maskContext) return;
    const image = maskContext.createImageData(selected.width, selected.height);
    for (let index = 0; index < alpha.length; index++) {
      const pixel = index * 4;
      image.data[pixel] = 255;
      image.data[pixel + 1] = 255;
      image.data[pixel + 2] = 255;
      image.data[pixel + 3] = alpha[index];
    }
    maskContext.putImageData(image, 0, 0);
    cached = { signature, alpha: selected.alpha, canvas: maskCanvas };
    cache.rotoBrushMasks.set(clip.id, cached);
  }
  const context = layerTexture.getContext('2d');
  if (!context) return;
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.globalAlpha = 1;
  context.globalCompositeOperation = 'destination-in';
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(cached.canvas, 0, 0, width, height);
  context.restore();
}

/**
 * Awaits active image decode and video frame seeks before offline rendering/snapshot.
 */
export async function awaitMediaReadyForFrame(
  cache: MediaCache,
  clips: TimelineClip[],
  playheadTime: number,
  fps: number = 30
): Promise<void> {
  const transitionMediaIds = new Set<string>();
  for (const incoming of clips) {
    const transition = incoming.transitionIn;
    if (!transition) continue;
    const outgoing = findAdjacentOutgoingClip(clips, incoming, fps);
    if (!outgoing) continue;
    const halfDuration = transition.duration / 2;
    if (playheadTime < incoming.start - halfDuration || playheadTime > incoming.start + halfDuration) continue;
    transitionMediaIds.add(outgoing.id);
    transitionMediaIds.add(incoming.id);
  }

  const activeMediaClips = clips.filter((clip) =>
    (clip.kind === 'image' || clip.kind === 'video') &&
    Boolean(clip.src) &&
    ((playheadTime >= clip.start && playheadTime < clip.start + clip.duration) || transitionMediaIds.has(clip.id))
  );

  await Promise.all(activeMediaClips.map(async (clip) => {
    if (!clip.src) return;
    if (clip.kind === 'image') {
      let image = cache.images.get(clip.src);
      if (!image) {
        image = new Image();
        image.crossOrigin = 'anonymous';
        image.src = clip.src;
        cache.images.set(clip.src, image);
      }
      if (!image.complete) {
        await new Promise<void>((resolve, reject) => {
          let settled = false;
          const finish = (error?: Error) => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timer);
            image!.removeEventListener('load', onLoad);
            image!.removeEventListener('error', onError);
            error ? reject(error) : resolve();
          };
          const onLoad = () => finish();
          const onError = () => finish(new Error(`Could not decode image layer “${clip.name}” for render.`));
          const timer = window.setTimeout(() => finish(new Error(`Image layer “${clip.name}” did not finish loading for render.`)), 10000);
          image!.addEventListener('load', onLoad, { once: true });
          image!.addEventListener('error', onError, { once: true });
        });
      }
      if (!image.complete || image.naturalWidth < 1 || image.naturalHeight < 1) {
        throw new Error(`Image layer “${clip.name}” is unavailable or failed to decode. Re-link the source and render again.`);
      }
      return;
    }

    let video = cache.videos.get(clip.src);
    if (!video) {
      video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.crossOrigin = 'anonymous';
      video.preload = 'auto';
      video.src = clip.src;
      cache.videos.set(clip.src, video);
    }
    if (video.readyState < 2) {
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const cleanup = () => {
          window.clearTimeout(timer);
          video!.removeEventListener('loadeddata', onLoaded);
          video!.removeEventListener('error', onError);
        };
        const finish = (error?: Error) => {
          if (settled) return;
          settled = true;
          cleanup();
          error ? reject(error) : resolve();
        };
        const onLoaded = () => finish();
        const onError = () => finish(new Error(`Video layer “${clip.name}” could not be decoded for render.`));
        const timer = window.setTimeout(() => finish(new Error(`Video layer “${clip.name}” did not decode in time. Check its media file or create a proxy.`)), 10000);
        video!.addEventListener('loadeddata', onLoaded, { once: true });
        video!.addEventListener('error', onError, { once: true });
      });
    }
    if (video.readyState < 2 || video.videoWidth < 1 || video.videoHeight < 1) {
      throw new Error(`Video layer “${clip.name}” has no decoded frame. Re-link the source or transcode it to H.264 and try again.`);
    }

    if (!video.paused) video.pause();
    const target = Math.max(0, Math.min(Math.max(0, (video.duration || 0) - 0.0001),
      clip.sourceIn + getClipLocalTime(clip, playheadTime)));
    if (Math.abs(video.currentTime - target) > 0.015) {
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const cleanup = () => {
          window.clearTimeout(timer);
          video!.removeEventListener('seeked', onSeeked);
          video!.removeEventListener('error', onError);
        };
        const finish = (error?: Error) => {
          if (settled) return;
          settled = true;
          cleanup();
          error ? reject(error) : resolve();
        };
        const onSeeked = () => {
          if (video!.readyState >= 2 && Math.abs(video!.currentTime - target) <= 0.08) finish();
        };
        const onError = () => finish(new Error(`Video layer “${clip.name}” failed while seeking to ${target.toFixed(3)}s.`));
        const timer = window.setTimeout(() => finish(new Error(`Video layer “${clip.name}” could not seek to ${target.toFixed(3)}s. Try generating a proxy or transcoding the source.`)), 8000);
        video!.addEventListener('seeked', onSeeked);
        video!.addEventListener('error', onError, { once: true });
        try { video!.currentTime = target; }
        catch { finish(new Error(`Video layer “${clip.name}” could not seek to the requested frame.`)); }
      });
    }
    if (video.readyState < 2 || video.videoWidth < 1 || video.videoHeight < 1) {
      throw new Error(`Video layer “${clip.name}” has no usable frame at ${target.toFixed(3)}s.`);
    }
  }));
}

function toCompositeOp(mode: BlendMode): GlobalCompositeOperation {
  switch (mode) {
    case 'multiply':
      return 'multiply';
    case 'screen':
      return 'screen';
    case 'overlay':
      return 'overlay';
    case 'add':
      return 'lighter';
    case 'normal':
    default:
      return 'source-over';
  }
}

function buildFilterString(
  effects: EffectItem[],
  lightBrightness: number = 1,
  colorGrade?: ColorWheelGrade
): string {
  const filters: string[] = [];
  if (Math.abs(lightBrightness - 1) > 0.03) {
    filters.push(`brightness(${Math.round(lightBrightness * 100)}%)`);
  }

  if (colorGrade?.enabled) {
    const lumaShift =
      100 +
      colorGrade.lift.luma * 0.25 +
      colorGrade.gamma.luma * 0.35 +
      colorGrade.gain.luma * 0.4 +
      (colorGrade.highlights ?? 0) * 0.25 +
      (colorGrade.shadows ?? 0) * 0.2 +
      (colorGrade.whites ?? 0) * 0.3 +
      (colorGrade.blacks ?? 0) * 0.18 +
      (colorGrade.curveWhites ?? 0) * 0.18 +
      (colorGrade.curveBlacks ?? 0) * 0.12;
    const clarity = colorGrade.clarity ?? 0;
    const dehaze = colorGrade.dehaze ?? 0;
    const curveContrast =
      colorGrade.contrast +
      ((colorGrade.highlights ?? 0) - (colorGrade.shadows ?? 0)) * 0.35 +
      clarity * 0.48 +
      dehaze * 0.62 +
      (colorGrade.curveMidtones ?? 0) * 0.45;
    const exposureMultiplier = Math.pow(2, Math.max(-5, Math.min(5, colorGrade.exposureStops ?? 0)));
    const saturation = Math.max(0, Math.min(300, (colorGrade.saturation + (colorGrade.vibrance ?? 0) * 0.55 + (colorGrade.colorBoost ?? 0) * 0.35 + dehaze * 0.12) * ((colorGrade.creativeSaturation ?? 100) / 100)));
    const tempShift = (colorGrade.temp ?? 0) * 0.035;
    const tintShift = (colorGrade.tint ?? 0) * -0.025;
    const pivot = Math.max(0.1, Math.min(0.9, colorGrade.pivot ?? 0.5));
    const pivotContrast = 100 + (0.5 - pivot) * 22;
    filters.push(
      `brightness(${Math.max(8, Math.min(800, Math.round(lumaShift * exposureMultiplier)))}%) contrast(${Math.max(40, Math.round(curveContrast + pivotContrast - 100))}%) saturate(${Math.round(saturation)}%) hue-rotate(${Math.round((colorGrade.hue ?? 0) + tempShift + tintShift)}deg)`
    );
  }

  for (const fx of effects) {
    if (!fx.enabled) continue;
    if (fx.type === 'blur') {
      const r = Math.max(0, fx.params.radius ?? 0);
      if (r > 0) filters.push(`blur(${r}px)`);
    } else if (fx.type === 'sharpen') {
      const amt = Math.max(0, fx.params.amount ?? 35);
      filters.push(`contrast(${Math.round(100 + amt * 0.55)}%)`);
    } else if (fx.type === 'color') {
      const exp = fx.params.exposure ?? 100;
      const con = fx.params.contrast ?? 100;
      const sat = fx.params.saturation ?? 100;
      const hue = fx.params.hue ?? 0;
      filters.push(
        `brightness(${exp}%) contrast(${con}%) saturate(${sat}%) hue-rotate(${hue}deg)`
      );
    } else if (fx.type === 'hue_sat') {
      const hue = fx.params.hue ?? 0;
      const sat = fx.params.saturation ?? 100;
      const light = fx.params.lightness ?? 100;
      filters.push(`hue-rotate(${hue}deg) saturate(${sat}%) brightness(${light}%)`);
    }
  }
  return filters.length > 0 ? filters.join(' ') : 'none';
}

function traceLayerMaskPath(ctx: CanvasRenderingContext2D, mask: LayerMask, layerW: number, layerH: number) {
  const mw = Math.max(12, (mask.width / 100) * layerW);
  const mh = Math.max(12, (mask.height / 100) * layerH);
  const mx = (mask.x / 100) * layerW;
  const my = (mask.y / 100) * layerH;
  ctx.beginPath();
  if (mask.shape === 'ellipse') {
    ctx.ellipse(mx, my, mw / 2, mh / 2, 0, 0, Math.PI * 2);
  } else if (mask.shape === 'rounded-rect') {
    const radius = Math.max(4, Math.min(mw, mh) * 0.14);
    ctx.roundRect(mx - mw / 2, my - mh / 2, mw, mh, radius);
  } else {
    ctx.rect(mx - mw / 2, my - mh / 2, mw, mh);
  }
}

/** Applies a real alpha mask to the isolated layer texture; feather softens only the mask boundary. */
function applyFeatheredLayerMask(
  layerCanvas: HTMLCanvasElement,
  maskCanvas: HTMLCanvasElement,
  mask: LayerMask,
  layerW: number,
  layerH: number,
  maskTransform: DOMMatrix
) {
  const maskCtx = maskCanvas.getContext('2d');
  const layerCtx = layerCanvas.getContext('2d');
  if (!maskCtx || !layerCtx) return;

  maskCtx.save();
  maskCtx.setTransform(1, 0, 0, 1, 0, 0);
  maskCtx.globalCompositeOperation = 'source-over';
  maskCtx.filter = 'none';
  // Scratch canvases are reused between frames. Clear the previous alpha before drawing.
  maskCtx.clearRect(0, 0, layerW, layerH);
  if (mask.inverted) {
    maskCtx.fillStyle = '#FFFFFF';
    maskCtx.fillRect(0, 0, layerW, layerH);
  }
  maskCtx.setTransform(maskTransform);
  maskCtx.globalCompositeOperation = mask.inverted ? 'destination-out' : 'source-over';
  const feather = Math.max(0, Math.min(120, mask.feather));
  maskCtx.filter = feather > 0 ? `blur(${feather}px)` : 'none';
  maskCtx.fillStyle = '#FFFFFF';
  traceLayerMaskPath(maskCtx, mask, layerW, layerH);
  maskCtx.fill();
  maskCtx.restore();

  if (mask.opacity < 100) {
    maskCtx.save();
    maskCtx.setTransform(1, 0, 0, 1, 0, 0);
    maskCtx.globalCompositeOperation = 'destination-in';
    maskCtx.globalAlpha = Math.max(0, Math.min(1, mask.opacity / 100));
    maskCtx.fillStyle = '#FFFFFF';
    maskCtx.fillRect(0, 0, layerW, layerH);
    maskCtx.restore();
  }

  layerCtx.save();
  layerCtx.setTransform(1, 0, 0, 1, 0, 0);
  layerCtx.globalCompositeOperation = 'destination-in';
  layerCtx.drawImage(maskCanvas, 0, 0);
  layerCtx.restore();
}

function applyDaVinciToneOverlay(
  ctx: CanvasRenderingContext2D,
  grade: ColorWheelGrade,
  baseW: number,
  baseH: number
) {
  if (!grade.enabled) return;

  // Lift (Shadows) + Gain (Highlights) + Temp/Tint wash
  const liftR = Math.max(0, Math.min(255, Math.round(128 + grade.lift.r * 110)));
  const liftG = Math.max(0, Math.min(255, Math.round(128 + grade.lift.g * 110)));
  const liftB = Math.max(0, Math.min(255, Math.round(128 + grade.lift.b * 110)));
  const liftStrength = Math.min(
    0.45,
    Math.hypot(grade.lift.r, grade.lift.g, grade.lift.b) * 0.42
  );
  if (liftStrength > 0.01) {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = liftStrength * 0.55;
    ctx.fillStyle = `rgb(${liftR}, ${liftG}, ${liftB})`;
    ctx.fillRect(-baseW / 2, -baseH / 2, baseW, baseH);
    ctx.restore();
  }

  const gammaR = Math.max(0, Math.min(255, Math.round(128 + grade.gamma.r * 120 + grade.temp * 0.6)));
  const gammaG = Math.max(0, Math.min(255, Math.round(128 + grade.gamma.g * 120 - grade.tint * 0.5)));
  const gammaB = Math.max(0, Math.min(255, Math.round(128 + grade.gamma.b * 120 - grade.temp * 0.6)));
  const gammaStrength = Math.min(
    0.45,
    (Math.hypot(grade.gamma.r, grade.gamma.g, grade.gamma.b) +
      Math.abs(grade.temp) / 140 +
      Math.abs(grade.tint) / 140) *
      0.38
  );
  if (gammaStrength > 0.01) {
    ctx.save();
    ctx.globalCompositeOperation = 'overlay';
    ctx.globalAlpha = gammaStrength;
    ctx.fillStyle = `rgb(${gammaR}, ${gammaG}, ${gammaB})`;
    ctx.fillRect(-baseW / 2, -baseH / 2, baseW, baseH);
    ctx.restore();
  }

  const gainR = Math.max(0, Math.min(255, Math.round(128 + grade.gain.r * 125)));
  const gainG = Math.max(0, Math.min(255, Math.round(128 + grade.gain.g * 125)));
  const gainB = Math.max(0, Math.min(255, Math.round(128 + grade.gain.b * 125)));
  const gainStrength = Math.min(
    0.45,
    Math.hypot(grade.gain.r, grade.gain.g, grade.gain.b) * 0.4
  );
  if (gainStrength > 0.01) {
    ctx.save();
    ctx.globalCompositeOperation = 'soft-light';
    ctx.globalAlpha = gainStrength;
    ctx.fillStyle = `rgb(${gainR}, ${gainG}, ${gainB})`;
    ctx.fillRect(-baseW / 2, -baseH / 2, baseW, baseH);
    ctx.restore();
  }

  const offset = grade.offset ?? { r: 0, g: 0, b: 0, luma: 0 };
  const offsetStrength = Math.min(0.32, (Math.hypot(offset.r, offset.g, offset.b) + Math.abs(offset.luma) / 100) * 0.25);
  if (offsetStrength > 0.005) {
    const r = Math.max(0, Math.min(255, Math.round(128 + offset.r * 115 + offset.luma * 0.7)));
    const g = Math.max(0, Math.min(255, Math.round(128 + offset.g * 115 + offset.luma * 0.7)));
    const b = Math.max(0, Math.min(255, Math.round(128 + offset.b * 115 + offset.luma * 0.7)));
    ctx.save();
    ctx.globalCompositeOperation = 'soft-light';
    ctx.globalAlpha = offsetStrength;
    ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
    ctx.fillRect(-baseW / 2, -baseH / 2, baseW, baseH);
    ctx.restore();
  }

  const detail = Math.max(-100, Math.min(100, grade.midtoneDetail ?? 0));
  if (Math.abs(detail) > 1) {
    ctx.save();
    ctx.globalCompositeOperation = detail > 0 ? 'overlay' : 'soft-light';
    ctx.globalAlpha = Math.abs(detail) / 700;
    ctx.fillStyle = detail > 0 ? '#FFFFFF' : '#808080';
    ctx.fillRect(-baseW / 2, -baseH / 2, baseW, baseH);
    ctx.restore();
  }

  // Lumetri-style optical vignette with independent midpoint, feather and roundness.
  const vignetteAmount = Math.max(-100, Math.min(100, grade.vignetteAmount ?? 0));
  if (Math.abs(vignetteAmount) > 0.5) {
    const midpoint = Math.max(0.05, Math.min(0.95, (grade.vignetteMidpoint ?? 50) / 100));
    const feather = Math.max(0.05, Math.min(1, (grade.vignetteFeather ?? 70) / 100));
    const roundness = Math.max(0.45, Math.min(1.8, 1 + (grade.vignetteRoundness ?? 0) / 125));
    const outerRadius = Math.hypot(baseW / (2 * roundness), baseH / 2) * 1.12;
    const innerRadius = outerRadius * Math.max(0.05, Math.min(0.92, midpoint - (feather * 0.12)));
    ctx.save();
    ctx.scale(roundness, 1);
    const vignette = ctx.createRadialGradient(0, 0, innerRadius, 0, 0, outerRadius);
    if (vignetteAmount > 0) {
      vignette.addColorStop(0, 'rgba(0,0,0,0)');
      vignette.addColorStop(1, `rgba(0,0,0,${Math.abs(vignetteAmount) / 100 * 0.92})`);
      ctx.globalCompositeOperation = 'multiply';
    } else {
      vignette.addColorStop(0, 'rgba(255,255,255,0)');
      vignette.addColorStop(1, `rgba(255,255,255,${Math.abs(vignetteAmount) / 100 * 0.72})`);
      ctx.globalCompositeOperation = 'screen';
    }
    ctx.fillStyle = vignette;
    ctx.fillRect(-baseW / 2 / roundness, -baseH / 2, baseW / roundness, baseH);
    ctx.restore();
  }
}

function applyPixelPostEffect(
  ctx: CanvasRenderingContext2D,
  mediaCache: MediaCache,
  width: number,
  height: number,
  type: 'invert' | 'threshold' | 'solarize' | 'emboss' | 'edges',
  params: Record<string, number>
) {
  const scale = Math.min(1, 1280 / Math.max(1, width), 720 / Math.max(1, height));
  const sw = Math.max(1, Math.round(width * scale));
  const sh = Math.max(1, Math.round(height * scale));
  const key = `pixelpass_${type}`;
  const buffer = getScratchCanvas(mediaCache, key, sw, sh);
  const bctx = buffer.getContext('2d', { willReadFrequently: true });
  if (!bctx) return;
  bctx.drawImage(ctx.canvas, 0, 0, sw, sh);
  const image = bctx.getImageData(0, 0, sw, sh);
  const data = image.data;
  // Invert, threshold and solarize only read the current pixel. Avoid copying
  // the entire frame for these point operations; neighborhood filters retain
  // an immutable source snapshot so edges do not smear across adjacent pixels.
  const source = type === 'emboss' || type === 'edges' ? new Uint8ClampedArray(data) : data;
  const strength = Math.max(0, Math.min(100, params.strength ?? 65)) / 100;
  const threshold = Math.max(0, Math.min(255, params.level ?? params.threshold ?? 128));
  const angle = ((params.angle ?? 135) * Math.PI) / 180;
  const offsetX = Math.round(Math.cos(angle));
  const offsetY = Math.round(Math.sin(angle));
  const luma = (r: number, g: number, b: number) => r * 0.2126 + g * 0.7152 + b * 0.0722;
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const i = (y * sw + x) * 4;
      if (source[i + 3] === 0) continue;
      if (type === 'invert') {
        data[i] = 255 - source[i]; data[i + 1] = 255 - source[i + 1]; data[i + 2] = 255 - source[i + 2];
      } else if (type === 'threshold') {
        const level = luma(source[i], source[i + 1], source[i + 2]) >= threshold ? 255 : 0;
        data[i] = level; data[i + 1] = level; data[i + 2] = level;
      } else if (type === 'solarize') {
        for (let channel = 0; channel < 3; channel++) {
          const value = source[i + channel];
          data[i + channel] = value >= threshold ? 255 - value : value;
        }
      } else if (type === 'emboss') {
        const nx = Math.max(0, Math.min(sw - 1, x - offsetX));
        const ny = Math.max(0, Math.min(sh - 1, y - offsetY));
        const neighbour = (ny * sw + nx) * 4;
        for (let channel = 0; channel < 3; channel++) {
          const relief = 128 + (source[i + channel] - source[neighbour + channel]) * (0.5 + strength);
          data[i + channel] = Math.max(0, Math.min(255, relief));
        }
      } else {
        const left = (y * sw + Math.max(0, x - 1)) * 4;
        const right = (y * sw + Math.min(sw - 1, x + 1)) * 4;
        const up = (Math.max(0, y - 1) * sw + x) * 4;
        const down = (Math.min(sh - 1, y + 1) * sw + x) * 4;
        const horizontal = Math.abs(luma(source[right], source[right + 1], source[right + 2]) - luma(source[left], source[left + 1], source[left + 2]));
        const vertical = Math.abs(luma(source[down], source[down + 1], source[down + 2]) - luma(source[up], source[up + 1], source[up + 2]));
        const edge = Math.max(0, Math.min(255, (horizontal + vertical) * (0.65 + strength * 1.6)));
        const result = params.invert === 1 ? 255 - edge : edge;
        data[i] = result; data[i + 1] = result; data[i + 2] = result;
      }
    }
  }
  bctx.putImageData(image, 0, 0);
  ctx.save();
  ctx.clearRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = type !== 'edges' && type !== 'threshold';
  ctx.drawImage(buffer, 0, 0, width, height);
  ctx.restore();
}


type AdvancedEffectType =
  | 'fastboxblur' | 'directionalblur' | 'channelblur' | 'unsharpmask' | 'crossblur'
  | 'blackwhite' | 'exposure' | 'vibrance' | 'duotone' | 'channelmixer'
  | 'bulge' | 'spherize' | 'twirl' | 'ripple' | 'offset' | 'kaleidoscope'
  | 'turbulentdisplace' | 'fourcolorgradient' | 'checkerboard' | 'grid' | 'lightsweep'
  | 'edgeglow' | 'noise' | 'fractalnoise' | 'scanlines' | 'halftone'
  | 'filmdamage' | 'vhs' | 'lensdistortion' | 'bevelalpha' | 'channelshift' | 'mattechoker'
  | 'spill_suppress';

function renderAdvancedPixelEffect(
  ctx: CanvasRenderingContext2D,
  mediaCache: MediaCache,
  width: number,
  height: number,
  fx: EffectItem,
  time: number,
  quality: 'preview' | 'final'
): boolean {
  const supported: AdvancedEffectType[] = [
    'blackwhite', 'exposure', 'vibrance', 'duotone', 'channelmixer',
    'noise', 'scanlines', 'halftone', 'channelshift', 'bevelalpha', 'mattechoker', 'spill_suppress',
  ];
  if (!supported.includes(fx.type as AdvancedEffectType)) return false;
  const scale = quality === 'final' ? 1 : Math.min(1, 960 / Math.max(1, width), 540 / Math.max(1, height));
  const sw = Math.max(1, Math.round(width * scale));
  const sh = Math.max(1, Math.round(height * scale));
  const scratch = getScratchCanvas(mediaCache, 'advanced-pixels-' + fx.type, sw, sh);
  const work = scratch.getContext('2d', { willReadFrequently: true });
  if (!work) return true;
  work.drawImage(ctx.canvas, 0, 0, sw, sh);
  const image = work.getImageData(0, 0, sw, sh);
  // Only spatial effects need an immutable neighbor/sample buffer. Point
  // effects can safely mutate ImageData in place and avoid a full-frame copy.
  const needsSourceSnapshot = ['spill_suppress', 'halftone', 'channelshift', 'mattechoker', 'bevelalpha'].includes(fx.type);
  const source = needsSourceSnapshot ? new Uint8ClampedArray(image.data) : image.data;
  const data = image.data;
  const p = fx.params;
  const luma = (i: number) => source[i] * 0.2126 + source[i + 1] * 0.7152 + source[i + 2] * 0.0722;
  if (fx.type === 'spill_suppress') {
    applySpillSuppressToPixels(data, source, p);
    work.putImageData(image, 0, 0);
    ctx.save();
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(scratch, 0, 0, width, height);
    ctx.restore();
    return true;
  }
  const hueColor = (hue: number): number[] => {
    const h = ((hue % 360) + 360) % 360 / 60;
    const x = 1 - Math.abs(h % 2 - 1);
    const rgb = h < 1 ? [1, x, 0] : h < 2 ? [x, 1, 0] : h < 3 ? [0, 1, x] : h < 4 ? [0, x, 1] : h < 5 ? [x, 0, 1] : [1, 0, x];
    return rgb.map((v) => v * 255);
  };
  const low = hueColor(p.hue1 ?? 220);
  const high = hueColor(p.hue2 ?? 35);
  const amount = Math.max(0, Math.min(100, p.amount ?? 35)) / 100;
  const offsets = [
    [p.redX ?? 2, p.redY ?? 0],
    [p.greenX ?? 0, p.greenY ?? 0],
    [p.blueX ?? -2, p.blueY ?? 0],
  ];
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const i = (y * sw + x) * 4;
      if (source[i + 3] === 0) continue;
      const r = source[i], g = source[i + 1], b = source[i + 2];
      if (fx.type === 'blackwhite') {
        const wr = p.red ?? 40, wg = p.green ?? 60, wb = p.blue ?? 20;
        const value = (r * wr + g * wg + b * wb) / Math.max(1, wr + wg + wb);
        data[i] = data[i + 1] = data[i + 2] = value;
      } else if (fx.type === 'exposure') {
        const gain = Math.pow(2, Math.max(-10, Math.min(10, p.stops ?? 0)));
        const offset = (p.offset ?? 0) * 255;
        const gamma = Math.max(0.1, Math.min(4, p.gamma ?? 1));
        for (let channel = 0; channel < 3; channel++) {
          const value = Math.max(0, Math.min(1, source[i + channel] / 255 * gain + offset / 255));
          data[i + channel] = Math.pow(value, 1 / gamma) * 255;
        }
      } else if (fx.type === 'vibrance') {
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        const saturation = max === 0 ? 0 : (max - min) / max;
        const value = luma(i);
        const boost = 1 + ((p.amount ?? 35) / 100) * (1 - saturation);
        for (let channel = 0; channel < 3; channel++) data[i + channel] = value + (source[i + channel] - value) * boost;
      } else if (fx.type === 'duotone') {
        const t = luma(i) / 255;
        const blend = Math.max(0, Math.min(1, (p.amount ?? 100) / 100));
        for (let channel = 0; channel < 3; channel++) {
          const mapped = low[channel] * (1 - t) + high[channel] * t;
          data[i + channel] = source[i + channel] * (1 - blend) + mapped * blend;
        }
      } else if (fx.type === 'channelmixer') {
        data[i] = r * (p.red ?? 100) / 100;
        data[i + 1] = g * (p.green ?? 100) / 100;
        data[i + 2] = b * (p.blue ?? 100) / 100;
      } else if (fx.type === 'noise') {
        const seed = Math.sin((i * 0.00073 + time * 19.13) * 12.9898) * 43758.5453;
        const grain = ((seed - Math.floor(seed)) * 2 - 1) * ((p.amount ?? 14) * 1.25);
        for (let channel = 0; channel < 3; channel++) {
          data[i + channel] = source[i + channel] + (p.monochrome === 1 ? grain : grain * (0.6 + channel * 0.2));
        }
      } else if (fx.type === 'scanlines') {
        const spacing = Math.max(2, Math.round(p.spacing ?? 4));
        if (y % spacing === 0) {
          const factor = 1 - Math.max(0, Math.min(1, (p.opacity ?? 25) / 100)) * 0.78;
          data[i] = r * factor; data[i + 1] = g * factor; data[i + 2] = b * factor;
        }
      } else if (fx.type === 'halftone') {
        const cell = Math.max(2, Math.round((p.size ?? 5) * scale));
        const sx = Math.max(0, Math.min(sw - 1, Math.floor(x / cell) * cell + Math.floor(cell / 2)));
        const sy = Math.max(0, Math.min(sh - 1, Math.floor(y / cell) * cell + Math.floor(cell / 2)));
        const sample = (sy * sw + sx) * 4;
        const radius = (1 - luma(sample) / 255) * cell * 0.48 * Math.max(0.1, p.contrast ?? 1);
        const angle = (p.angle ?? 45) * Math.PI / 180;
        const dx = x - sx, dy = y - sy;
        const rx = dx * Math.cos(angle) - dy * Math.sin(angle);
        const ry = dx * Math.sin(angle) + dy * Math.cos(angle);
        const dot = Math.hypot(rx, ry) <= radius ? 0 : 255;
        data[i] = data[i + 1] = data[i + 2] = dot;
      } else if (fx.type === 'channelshift') {
        for (let channel = 0; channel < 3; channel++) {
          const sx = Math.max(0, Math.min(sw - 1, x - Math.round(offsets[channel][0] * scale)));
          const sy = Math.max(0, Math.min(sh - 1, y - Math.round(offsets[channel][1] * scale)));
          data[i + channel] = source[(sy * sw + sx) * 4 + channel];
        }
      } else if (fx.type === 'mattechoker' || fx.type === 'bevelalpha') {
        const left = (y * sw + Math.max(0, x - 1)) * 4 + 3;
        const right = (y * sw + Math.min(sw - 1, x + 1)) * 4 + 3;
        const up = (Math.max(0, y - 1) * sw + x) * 4 + 3;
        const down = (Math.min(sh - 1, y + 1) * sw + x) * 4 + 3;
        if (fx.type === 'mattechoker') {
          const edge = (p.amount ?? 6) >= 0
            ? Math.min(source[left], source[right], source[up], source[down])
            : Math.max(source[left], source[right], source[up], source[down]);
          data[i + 3] = Math.max(0, Math.min(255, edge + (p.softness ?? 2) * 3));
        } else {
          const shade = Math.max(-90, Math.min(90, (source[left] - source[right] + source[up] - source[down]) * (p.depth ?? 8) / 80));
          data[i] = r + shade; data[i + 1] = g + shade; data[i + 2] = b + shade;
        }
      }
    }
  }
  work.putImageData(image, 0, 0);
  ctx.save();
  ctx.clearRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = fx.type !== 'halftone' && fx.type !== 'scanlines';
  ctx.drawImage(scratch, 0, 0, width, height);
  ctx.restore();
  return true;
}

function renderAdvancedWarpEffect(
  ctx: CanvasRenderingContext2D,
  mediaCache: MediaCache,
  width: number,
  height: number,
  fx: EffectItem,
  time: number,
  quality: 'preview' | 'final'
): boolean {
  const supported: AdvancedEffectType[] = ['bulge', 'spherize', 'twirl', 'ripple', 'offset', 'kaleidoscope', 'turbulentdisplace', 'lensdistortion'];
  if (!supported.includes(fx.type as AdvancedEffectType)) return false;
  const scale = quality === 'final' ? 1 : Math.min(1, 800 / Math.max(1, width), 450 / Math.max(1, height));
  const sw = Math.max(1, Math.round(width * scale));
  const sh = Math.max(1, Math.round(height * scale));
  const scratch = getScratchCanvas(mediaCache, 'advanced-warp-' + fx.type, sw, sh);
  const work = scratch.getContext('2d', { willReadFrequently: true });
  if (!work) return true;
  work.drawImage(ctx.canvas, 0, 0, sw, sh);
  const src = work.getImageData(0, 0, sw, sh).data;
  const out = work.createImageData(sw, sh);
  const dst = out.data, p = fx.params;
  const cx = (p.x ?? 50) / 100 * sw;
  const cy = (p.y ?? 50) / 100 * sh;
  const radiusMax = Math.max(1, Math.min(sw, sh) * ((p.radius ?? 40) / 100));
  const sample = (sx: number, sy: number, target: number) => {
    const ix = Math.max(0, Math.min(sw - 1, Math.round(sx)));
    const iy = Math.max(0, Math.min(sh - 1, Math.round(sy)));
    const at = (iy * sw + ix) * 4;
    dst[target] = src[at]; dst[target + 1] = src[at + 1];
    dst[target + 2] = src[at + 2]; dst[target + 3] = src[at + 3];
  };
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      let sx = x, sy = y;
      const dx = x - cx, dy = y - cy;
      const radius = Math.hypot(dx, dy);
      const normalized = radius / radiusMax;
      if (fx.type === 'offset') {
        sx = (x - (p.x ?? 0) / 100 * sw + sw) % sw;
        sy = (y - (p.y ?? 0) / 100 * sh + sh) % sh;
      } else if (fx.type === 'twirl' && normalized < 1) {
        const angle = (p.angle ?? 60) * Math.PI / 180 * (1 - normalized) * (1 - normalized);
        sx = cx + dx * Math.cos(angle) + dy * Math.sin(angle);
        sy = cy - dx * Math.sin(angle) + dy * Math.cos(angle);
      } else if ((fx.type === 'bulge' || fx.type === 'spherize') && normalized < 1) {
        const strength = (p.amount ?? 35) / 100;
        const factor = fx.type === 'bulge'
          ? 1 - strength * (1 - normalized) * (1 - normalized) * 0.75
          : 1 - strength * (1 - normalized * normalized) * 0.55;
        sx = cx + dx * factor; sy = cy + dy * factor;
      } else if (fx.type === 'ripple') {
        const displacement = Math.sin(normalized * (p.frequency ?? 6) * Math.PI - time * (p.speed ?? 2)) * (p.amount ?? 18) * scale;
        sx -= dx / Math.max(1, radius) * displacement;
        sy -= dy / Math.max(1, radius) * displacement;
      } else if (fx.type === 'turbulentdisplace') {
        const amount = (p.amount ?? 18) * scale;
        const size = Math.max(2, (p.size ?? 60) * scale);
        sx += (Math.sin(y / size + time * (p.speed ?? 1) * 2) + Math.cos(x / (size * 0.73) - time)) * amount;
        sy += (Math.cos(x / size + time * (p.speed ?? 1) * 1.7) + Math.sin(y / (size * 0.61) + time)) * amount;
      } else if (fx.type === 'lensdistortion') {
        const radial = radius / Math.max(1, Math.hypot(sw, sh) * 0.55);
        const factor = 1 + (p.amount ?? 25) / 100 * radial * radial * 0.65;
        sx = cx + dx / Math.max(0.2, factor); sy = cy + dy / Math.max(0.2, factor);
      } else if (fx.type === 'kaleidoscope') {
        const segments = Math.max(2, Math.round(p.segments ?? 8));
        const wedge = Math.PI * 2 / segments;
        let angle = Math.atan2(dy, dx) - (p.rotation ?? 0) * Math.PI / 180;
        angle = ((angle % wedge) + wedge) % wedge;
        if (angle > wedge / 2) angle = wedge - angle;
        sx = cx + Math.cos(angle) * radius; sy = cy + Math.sin(angle) * radius;
      }
      sample(sx, sy, (y * sw + x) * 4);
    }
  }
  work.putImageData(out, 0, 0);
  ctx.save();
  ctx.clearRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(scratch, 0, 0, width, height);
  ctx.restore();
  return true;
}

function drawNativeOpenFxOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  commands: NativeOpenFxOverlayCommand[]
): void {
  const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
  const toCanvasY = (value: number) => height - value;
  const dashPatterns: number[][] = [[], [1, 3], [8, 6], [8, 3, 2, 3], [2, 3, 8, 3]];
  for (const command of commands) {
    const [red, green, blue, alpha] = command.colour;
    const rgba = `rgba(${Math.round(clamp01(red) * 255)}, ${Math.round(clamp01(green) * 255)}, ${Math.round(clamp01(blue) * 255)}, ${clamp01(alpha)})`;
    ctx.save();
    ctx.strokeStyle = rgba;
    ctx.fillStyle = rgba;
    ctx.lineWidth = Math.max(0, Math.min(64, command.lineWidth));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.setLineDash(dashPatterns[command.stipple] ?? []);
    if (command.kind === 'text' && command.position && command.text !== undefined) {
      const alignment = command.alignment ?? 0x11;
      ctx.textAlign = (alignment & 0x03) === 0x02 ? 'right' : (alignment & 0x03) === 0x03 ? 'center' : 'left';
      ctx.textBaseline = (alignment & 0x0c) === 0x04 ? 'top'
        : (alignment & 0x0c) === 0x08 ? 'bottom'
          : (alignment & 0x10) === 0x10 ? 'alphabetic' : 'middle';
      ctx.fillText(command.text, command.position[0], toCanvasY(command.position[1]));
      ctx.restore();
      continue;
    }
    const points = command.points ?? [];
    if (points.length < 2) { ctx.restore(); continue; }
    const point = (index: number) => [points[index][0], toCanvasY(points[index][1])] as const;
    const primitive = command.primitive ?? -1;
    ctx.beginPath();
    if (primitive === 0) {
      for (let index = 0; index + 1 < points.length; index += 2) {
        const a = point(index); const b = point(index + 1);
        ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
      }
      ctx.stroke();
    } else if (primitive === 1 || primitive === 2) {
      const first = point(0); ctx.moveTo(first[0], first[1]);
      for (let index = 1; index < points.length; index++) {
        const p = point(index); ctx.lineTo(p[0], p[1]);
      }
      if (primitive === 2) ctx.closePath();
      ctx.stroke();
    } else if (primitive === 3 || primitive === 5) {
      const a = point(0); const b = point(1);
      const x = Math.min(a[0], b[0]); const y = Math.min(a[1], b[1]);
      const w = Math.abs(b[0] - a[0]); const h = Math.abs(b[1] - a[1]);
      if (primitive === 3) {
        ctx.rect(x, y, w, h);
        ctx.fill();
      } else {
        ctx.ellipse(x + w / 2, y + h / 2, Math.max(0.5, w / 2), Math.max(0.5, h / 2), 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    } else if (primitive === 4) {
      const first = point(0); ctx.moveTo(first[0], first[1]);
      for (let index = 1; index < points.length; index++) {
        const p = point(index); ctx.lineTo(p[0], p[1]);
      }
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }
}

function applyAdvancedPostEffect(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  fx: EffectItem,
  time: number,
  mediaCache: MediaCache,
  quality: 'preview' | 'final',
  auxiliaryInputs: Array<{ clipName: string; bytes: Uint8Array }> = [],
  realtimePreview = false
): boolean {
  const type = fx.type as AdvancedEffectType;
  if (fx.nativeOpenFx?.identifier) {
    const input = getScratchCanvas(mediaCache, 'native-openfx-input-' + fx.id, width, height);
    const inputContext = input.getContext('2d', { willReadFrequently: true });
    if (!inputContext) return true;
    inputContext.drawImage(ctx.canvas, 0, 0, width, height);
    const pixels = inputContext.getImageData(0, 0, width, height);
    let signature = 2166136261;
    const stride = Math.max(1, Math.floor(pixels.data.length / 1024));
    for (let index = 0; index < pixels.data.length; index += stride) {
      signature ^= pixels.data[index];
      signature = Math.imul(signature, 16777619);
    }
    const parameterSignature = Object.keys(fx.params).sort()
      .map((key) => key + '=' + String(fx.params[key]))
      .join(',');
    const auxiliarySignature = auxiliaryInputs.map((input) => {
      let hash = 2166136261;
      const stride = Math.max(1, Math.floor(input.bytes.length / 512));
      for (let index = 0; index < input.bytes.length; index += stride) {
        hash ^= input.bytes[index];
        hash = Math.imul(hash, 16777619);
      }
      return input.clipName + ':' + (hash >>> 0);
    }).join(',');
    const cacheKey = [
      fx.id, width, height, Math.round(time * 1000), signature >>> 0, parameterSignature, auxiliarySignature,
    ].join('|');
    const cached = mediaCache.nativeOpenFxFrames.get(cacheKey);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.filter = 'none';
    ctx.clearRect(0, 0, width, height);
    if (cached) {
      ctx.putImageData(cached, 0, 0);
      // OverlayInteractV2 is an editor viewport aid, not part of rendered/exported pixels.
      if (quality === 'preview') {
        drawNativeOpenFxOverlay(ctx, width, height, mediaCache.nativeOpenFxOverlays.get(cacheKey) ?? []);
      }
    } else {
      // Keep the native source image visible while the isolated worker renders.
      ctx.drawImage(input, 0, 0, width, height);
      const bridge = typeof window !== 'undefined' ? window.kinetixDesktop : undefined;
      if (
        bridge?.renderOpenFxFrame &&
        mediaCache.nativeOpenFxRenderEnabled &&
        !mediaCache.nativeOpenFxPending.has(cacheKey) &&
        !mediaCache.nativeOpenFxFailed.has(cacheKey)
      ) {
        mediaCache.nativeOpenFxPending.add(cacheKey);
        const frameContext = mediaCache.nativeOpenFxFrameContext;
        const frameBytes = new Uint8Array(pixels.data);
        const renderPromise = bridge.renderOpenFxFrame({
          identifier: fx.nativeOpenFx.identifier,
          instanceId: fx.id,
          width,
          height,
          fps: frameContext.fps,
          duration: frameContext.duration,
          time: Math.max(0, Math.min(frameContext.duration, time)),
          bytes: frameBytes,
          params: fx.params,
          context: fx.nativeOpenFx.context ?? 'OfxImageEffectContextFilter',
          inputs: auxiliaryInputs.map((input) => ({
            clipName: input.clipName,
            bytes: new Uint8Array(input.bytes),
          })),
        }).then((frameResult) => {
          if (!frameResult || frameResult.bytes.byteLength !== width * height * 4 ||
              !Array.isArray(frameResult.overlay) || frameResult.overlay.length > 512) {
            throw new Error('Native OpenFX frame/overlay response mismatch.');
          }
          const output = new ImageData(new Uint8ClampedArray(frameResult.bytes), width, height);
          mediaCache.nativeOpenFxFrames.set(cacheKey, output);
          mediaCache.nativeOpenFxOverlays.set(cacheKey, frameResult.overlay);
          mediaCache.nativeOpenFxFailed.delete(cacheKey);
          mediaCache.nativeOpenFxErrors.delete(cacheKey);
          while (mediaCache.nativeOpenFxFrames.size > 8) {
            const oldest = mediaCache.nativeOpenFxFrames.keys().next().value;
            if (oldest === undefined) break;
            mediaCache.nativeOpenFxFrames.delete(oldest);
            mediaCache.nativeOpenFxOverlays.delete(oldest);
          }
          mediaCache.nativeOpenFxFrameReady?.();
        }).catch((error) => {
          const message = error instanceof Error ? error.message : 'Native OpenFX frame render failed.';
          mediaCache.nativeOpenFxFailed.add(cacheKey);
          mediaCache.nativeOpenFxErrors.set(cacheKey, message);
          mediaCache.nativeOpenFxLastError = message;
          while (mediaCache.nativeOpenFxFailed.size > 24) {
            const oldest = mediaCache.nativeOpenFxFailed.values().next().value;
            if (oldest === undefined) break;
            mediaCache.nativeOpenFxFailed.delete(oldest);
            mediaCache.nativeOpenFxErrors.delete(oldest);
          }
          console.warn('Native OpenFX frame render failed:', error);
          mediaCache.nativeOpenFxFrameReady?.();
        }).finally(() => {
          mediaCache.nativeOpenFxPending.delete(cacheKey);
          mediaCache.nativeOpenFxPromises.delete(cacheKey);
        });
        mediaCache.nativeOpenFxPromises.set(cacheKey, renderPromise);
      }
    }
    ctx.restore();
    return true;
  }
  if (fx.pluginId && fx.pluginEffectId) {
    const input = getScratchCanvas(mediaCache, 'plugin-input-' + fx.id, width, height);
    const inputContext = input.getContext('2d');
    if (!inputContext) return true;
    inputContext.drawImage(ctx.canvas, 0, 0, width, height);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.filter = 'none';
    ctx.clearRect(0, 0, width, height);
    const rendered = renderRegisteredPluginEffect(fx, input, ctx, { width, height, time, quality });
    if (!rendered) ctx.drawImage(input, 0, 0, width, height);
    ctx.restore();
    return true;
  }
  if (renderAdvancedPixelEffect(ctx, mediaCache, width, height, fx, time, quality)) return true;
  if (renderAdvancedWarpEffect(ctx, mediaCache, width, height, fx, time, quality)) return true;
  const p = fx.params;
  const sourceCanvas = (key: string) => {
    const canvas = getScratchCanvas(mediaCache, key, width, height);
    const sourceCtx = canvas.getContext('2d');
    if (sourceCtx) sourceCtx.drawImage(ctx.canvas, 0, 0, width, height);
    return canvas;
  };
  if (type === 'fastboxblur' || type === 'directionalblur' || type === 'crossblur' || type === 'channelblur' || type === 'unsharpmask') {
    const source = sourceCanvas('advanced-blur-' + type);
    ctx.save();
    if (type === 'fastboxblur') {
      ctx.clearRect(0, 0, width, height);
      const passes = Math.max(1, Math.min(realtimePreview ? 4 : 8, Math.round(p.iterations ?? 2)));
      ctx.filter = 'blur(' + (Math.max(0, p.radius ?? 12) / Math.sqrt(passes)) + 'px)';
      for (let index = 0; index < passes; index++) ctx.drawImage(source, 0, 0);
    } else if (type === 'directionalblur' || type === 'crossblur') {
      ctx.clearRect(0, 0, width, height);
      const passes = type === 'crossblur' ? (realtimePreview ? 6 : 14) : (realtimePreview ? 8 : 18);
      const angle = (p.angle ?? 0) * Math.PI / 180;
      ctx.globalAlpha = 1 / passes;
      for (let index = 0; index < passes; index++) {
        const distance = (index / (passes - 1) - 0.5) * Math.max(0, p.amount ?? 18);
        const dx = Math.cos(angle) * distance, dy = Math.sin(angle) * distance;
        ctx.drawImage(source, dx, dy);
        if (type === 'crossblur') ctx.drawImage(source, -dy, dx);
      }
      ctx.globalAlpha = 1;
    } else if (type === 'channelblur') {
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = 0.34;
      const red = Math.max(0, p.red ?? 3), green = Math.max(0, p.green ?? 0), blue = Math.max(0, p.blue ?? 3);
      ctx.filter = 'blur(' + red + 'px)'; ctx.drawImage(source, -red * 0.25, 0);
      ctx.filter = 'blur(' + green + 'px)'; ctx.drawImage(source, 0, 0);
      ctx.filter = 'blur(' + blue + 'px)'; ctx.drawImage(source, blue * 0.25, 0);
    } else {
      ctx.filter = 'contrast(' + (100 + Math.max(0, p.amount ?? 65) * 0.5) + '%)';
      ctx.drawImage(source, 0, 0);
    }
    ctx.restore();
    return true;
  }
  if (type === 'fourcolorgradient') {
    const colors = ['rgba(255,72,72,0.9)', 'rgba(60,130,255,0.9)', 'rgba(90,220,160,0.9)', 'rgba(245,190,70,0.9)'];
    const points = [[0, 0], [width, 0], [0, height], [width, height]];
    ctx.save(); ctx.globalCompositeOperation = 'soft-light';
    ctx.globalAlpha = Math.max(0, Math.min(1, (p.blend ?? 70) / 100));
    for (let index = 0; index < 4; index++) {
      const point = points[index];
      const gradient = ctx.createRadialGradient(point[0], point[1], 0, point[0], point[1], Math.max(width, height) * 0.85);
      gradient.addColorStop(0, colors[index]); gradient.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gradient; ctx.fillRect(0, 0, width, height);
    }
    ctx.restore(); return true;
  }
  if (type === 'checkerboard' || type === 'grid') {
    const size = Math.max(4, p.size ?? 40);
    ctx.save(); ctx.globalAlpha = Math.max(0, Math.min(1, (p.opacity ?? 50) / 100)); ctx.fillStyle = '#FFFFFF';
    if (type === 'checkerboard') {
      for (let y = 0; y < height; y += size) for (let x = 0; x < width; x += size) {
        if (((Math.floor(x / size) + Math.floor(y / size)) & 1) === 0) ctx.fillRect(x, y, size, size);
      }
    } else {
      const line = Math.max(1, p.lineWidth ?? 1);
      for (let x = 0; x < width; x += size) ctx.fillRect(x, 0, line, height);
      for (let y = 0; y < height; y += size) ctx.fillRect(0, y, width, line);
    }
    ctx.restore(); return true;
  }
  if (type === 'lightsweep') {
    const intensity = Math.max(0, Math.min(2, (p.intensity ?? 65) / 100));
    const position = ((p.position ?? 50) + (p.speed ?? 0) * time * 10) / 100;
    const span = Math.max(2, Math.min(100, p.width ?? 20)) / 100 * Math.max(width, height);
    ctx.save(); ctx.translate(width * position, height / 2); ctx.rotate((p.angle ?? 0) * Math.PI / 180);
    const beam = ctx.createLinearGradient(-span, 0, span, 0);
    beam.addColorStop(0, 'rgba(255,255,255,0)'); beam.addColorStop(0.45, 'rgba(255,255,255,' + (intensity * 0.08) + ')');
    beam.addColorStop(0.5, 'rgba(255,255,255,' + (intensity * 0.75) + ')'); beam.addColorStop(0.55, 'rgba(255,255,255,' + (intensity * 0.08) + ')'); beam.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.globalCompositeOperation = 'screen'; ctx.fillStyle = beam; ctx.fillRect(-span, -height, span * 2, height * 2);
    ctx.restore(); return true;
  }
  if (type === 'edgeglow') {
    const source = sourceCanvas('advanced-edgeglow');
    ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = Math.max(0, Math.min(2, (p.intensity ?? 55) / 100));
    ctx.filter = 'blur(' + Math.max(1, p.radius ?? 12) + 'px)'; ctx.drawImage(source, 0, 0); ctx.restore(); return true;
  }
  if (type === 'fractalnoise') {
    const side = 128;
    const noiseCanvas = getScratchCanvas(mediaCache, 'advanced-fractal-noise', side, side);
    const noiseCtx = noiseCanvas.getContext('2d');
    if (noiseCtx) {
      const image = noiseCtx.createImageData(side, side);
      const contrast = Math.max(0, Math.min(300, p.contrast ?? 120)) / 100;
      const brightness = (p.brightness ?? 0) / 100;
      const scale = Math.max(2, p.scale ?? 80);
      for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
        let value = 0, total = 0;
        for (let octave = 0; octave < 4; octave++) {
          const frequency = (2 ** octave) / (scale / 80);
          const seed = Math.sin((x * frequency + time * (p.evolution ?? 1) + octave * 33) * 12.9898 + y * 78.233) * 43758.5453;
          value += (seed - Math.floor(seed)) / (2 ** octave); total += 1 / (2 ** octave);
        }
        const value8 = Math.max(0, Math.min(255, ((value / total - 0.5) * contrast + 0.5 + brightness) * 255));
        const i = (y * side + x) * 4;
        image.data[i] = image.data[i + 1] = image.data[i + 2] = value8; image.data[i + 3] = 255;
      }
      noiseCtx.putImageData(image, 0, 0);
      ctx.save(); ctx.globalCompositeOperation = 'soft-light'; ctx.globalAlpha = 0.48; ctx.drawImage(noiseCanvas, 0, 0, width, height); ctx.restore();
    }
    return true;
  }
  if (type === 'filmdamage' || type === 'vhs') {
    const source = sourceCanvas('advanced-analog-' + type);
    const amount = Math.max(0, Math.min(100, p.amount ?? 30)) / 100;
    ctx.save();
    if (type === 'vhs') {
      const tracking = Math.max(0, Math.min(100, p.tracking ?? 35)) / 100;
      const lines = 3 + Math.round(tracking * 12);
      for (let index = 0; index < lines; index++) {
        const y = ((Math.sin(time * 1.7 + index * 7.3) + 1) / 2) * height;
        const bandHeight = Math.max(2, height * (0.002 + tracking * 0.006));
        const dx = Math.sin(time * 12 + index * 4.1) * amount * 28;
        ctx.drawImage(source, 0, y, width, bandHeight, dx, y, width, bandHeight);
      }
      ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = (p.colorBleed ?? 30) / 300; ctx.drawImage(source, amount * 4, 0);
    } else {
      ctx.globalAlpha = amount * (p.flicker ?? 0.15); ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, width, height);
      ctx.globalAlpha = 0.4 * (p.scratches ?? 0.4);
      for (let index = 0; index < 5; index++) {
        const x = (Math.sin(time * 2 + index * 19) * 0.5 + 0.5) * width;
        ctx.fillRect(x, 0, 1 + amount * 2, height);
      }
      ctx.globalAlpha = 0.45 * (p.dust ?? 0.5);
      for (let index = 0; index < 80; index++) {
        const x = (Math.sin(index * 91.7 + time * 2) * 0.5 + 0.5) * width;
        const y = (Math.cos(index * 47.3 + time * 3) * 0.5 + 0.5) * height;
        ctx.fillRect(x, y, 1 + index % 3, 1 + index % 2);
      }
    }
    ctx.restore(); return true;
  }
  return false;
}

function applyPostOverlays(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  effects: EffectItem[],
  time: number,
  mediaCache: MediaCache,
  quality: 'preview' | 'realtime' | 'final' = 'preview',
  resolveNativeInputs?: (effect: EffectItem) => Array<{ clipName: string; bytes: Uint8Array }>,
  skipNativeOpenFx = false,
  realtimePass = false
) {
  if (quality === 'realtime') {
    const activeEffectCount = effects.filter((effect) =>
      effect.enabled && !(skipNativeOpenFx && effect.nativeOpenFx?.identifier)
    ).length;
    if (activeEffectCount === 0) return;
    const targetCanvas = ctx.canvas;
    const targetWidth = targetCanvas.width;
    const targetHeight = targetCanvas.height;
    const previewSize = getRealtimeEffectPreviewSize(targetWidth, targetHeight, activeEffectCount);
    if (previewSize.width !== targetWidth || previewSize.height !== targetHeight) {
      const previewCanvas = getScratchCanvas(
        mediaCache,
        `realtime-effect-stack-${targetWidth}x${targetHeight}`,
        previewSize.width,
        previewSize.height
      );
      const previewContext = previewCanvas.getContext('2d');
      if (!previewContext) return;
      previewContext.save();
      previewContext.setTransform(1, 0, 0, 1, 0, 0);
      previewContext.globalAlpha = 1;
      previewContext.globalCompositeOperation = 'copy';
      previewContext.imageSmoothingEnabled = true;
      previewContext.imageSmoothingQuality = 'medium';
      previewContext.drawImage(targetCanvas, 0, 0, previewSize.width, previewSize.height);
      previewContext.restore();
      applyPostOverlays(
        previewContext,
        previewSize.width,
        previewSize.height,
        effects,
        time,
        mediaCache,
        'preview',
        undefined,
        true,
        true
      );
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'copy';
      ctx.filter = 'none';
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'medium';
      ctx.clearRect(0, 0, targetWidth, targetHeight);
      ctx.drawImage(previewCanvas, 0, 0, targetWidth, targetHeight);
      ctx.restore();
      return;
    }
    // Small compositions can run the same realtime policy without allocating
    // an additional downscaled surface.
    applyPostOverlays(ctx, width, height, effects, time, mediaCache, 'preview', undefined, true, true);
    return;
  }
  for (const fx of effects) {
    if (!fx.enabled || (skipNativeOpenFx && fx.nativeOpenFx?.identifier)) continue;
    const auxiliaryInputs = fx.nativeOpenFx?.identifier ? (resolveNativeInputs?.(fx) ?? []) : [];
    if (applyAdvancedPostEffect(ctx, width, height, fx, time, mediaCache, quality, auxiliaryInputs, realtimePass)) continue;

    if (fx.type === 'invert') {
      applyPixelPostEffect(ctx, mediaCache, width, height, 'invert', fx.params);
    } else if (fx.type === 'mirror') {
      const snap = getScratchCanvas(mediaCache, 'mirror_snap', width, height);
      const sctx = snap.getContext('2d');
      if (sctx) {
        sctx.drawImage(ctx.canvas, 0, 0, width, height);
        ctx.save();
        ctx.clearRect(0, 0, width, height);
        ctx.translate(width, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(snap, 0, 0);
        ctx.restore();
      }
    } else if (fx.type === 'threshold' || fx.type === 'solarize' || fx.type === 'emboss' || fx.type === 'edges') {
      applyPixelPostEffect(ctx, mediaCache, width, height, fx.type, fx.params);
    } else if (fx.type === 'radialblur') {
      const snap = getScratchCanvas(mediaCache, 'radial_blur_snap', width, height);
      const sctx = snap.getContext('2d');
      if (sctx) {
        sctx.drawImage(ctx.canvas, 0, 0, width, height);
        const cx = ((fx.params.x ?? 50) / 100) * width;
        const cy = ((fx.params.y ?? 50) / 100) * height;
        const amount = Math.max(0, Math.min(100, fx.params.amount ?? 24)) / 100;
        ctx.save();
        ctx.clearRect(0, 0, width, height);
        ctx.globalAlpha = 0.72;
        ctx.drawImage(snap, 0, 0);
        ctx.translate(cx, cy);
        for (let pass = 1; pass <= (realtimePass ? 5 : 8); pass++) {
          ctx.globalAlpha = 0.075;
          const scale = 1 + amount * pass * 0.012;
          ctx.save();
          ctx.scale(scale, scale);
          ctx.drawImage(snap, -cx, -cy);
          ctx.restore();
        }
        ctx.restore();
      }
    } else if (fx.type === 'motionblur') {
      const snap = getScratchCanvas(mediaCache, 'motion-blur-' + fx.id, width, height);
      const sourceContext = snap.getContext('2d');
      if (sourceContext) {
        sourceContext.save();
        sourceContext.setTransform(1, 0, 0, 1, 0, 0);
        sourceContext.clearRect(0, 0, width, height);
        sourceContext.drawImage(ctx.canvas, 0, 0, width, height);
        sourceContext.restore();
        const amount = Math.max(0, Math.min(100, fx.params.amount ?? 24));
        const radians = (fx.params.angle ?? 0) * Math.PI / 180;
        const dx = Math.cos(radians) * amount;
        const dy = Math.sin(radians) * amount;
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, width, height);
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 1;
        ctx.drawImage(snap, 0, 0);
        const passes = realtimePass
          ? Math.max(3, Math.min(9, Math.round(3 + amount / 16)))
          : Math.max(5, Math.min(17, Math.round(5 + amount / 8)));
        for (let index = 0; index < passes; index++) {
          const offset = index / Math.max(1, passes - 1) - 0.5;
          ctx.globalAlpha = 0.075 + 0.075 * (1 - Math.abs(offset) * 2);
          ctx.drawImage(snap, dx * offset, dy * offset);
        }
        ctx.restore();
      }
    } else if (fx.type === 'glow') {
      const snap = getScratchCanvas(mediaCache, 'post-glow-' + fx.id, width, height);
      const sourceContext = snap.getContext('2d');
      if (sourceContext) {
        sourceContext.save();
        sourceContext.setTransform(1, 0, 0, 1, 0, 0);
        sourceContext.clearRect(0, 0, width, height);
        sourceContext.drawImage(ctx.canvas, 0, 0, width, height);
        sourceContext.restore();
        const intensity = Math.max(0, Math.min(2, (fx.params.intensity ?? 45) / 100));
        const radius = Math.max(0, Math.min(96, fx.params.radius ?? 18));
        const hue = ((fx.params.hue ?? 215) % 360 + 360) % 360;
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.globalAlpha = Math.min(1, intensity * 0.72);
        ctx.filter = `blur(${Math.max(1, radius)}px)`;
        ctx.drawImage(snap, 0, 0);
        ctx.filter = 'none';
        const colorPass = Math.min(0.5, intensity * 0.18);
        if (colorPass > 0.001) {
          ctx.globalCompositeOperation = 'color';
          ctx.globalAlpha = colorPass;
          ctx.fillStyle = `hsl(${hue} 86% 64%)`;
          ctx.fillRect(0, 0, width, height);
        }
        ctx.restore();
      }
    } else if (fx.type === 'vignette') {
      const amount = Math.min(1, Math.max(0, (fx.params.amount ?? 50) / 100));
      const softness = Math.min(1, Math.max(0.1, (fx.params.softness ?? 65) / 100));
      const centerX = (Math.max(0, Math.min(100, fx.params.centerX ?? 50)) / 100) * width;
      const centerY = (Math.max(0, Math.min(100, fx.params.centerY ?? 50)) / 100) * height;
      const oval = Math.max(0.35, Math.min(2, (fx.params.oval ?? 100) / 100));
      const rotation = (fx.params.rotation ?? 0) * Math.PI / 180;
      const outerRadius = Math.hypot(width, height) * 0.54;
      const innerRadius = outerRadius * (0.25 + softness * 0.45);
      ctx.save();
      ctx.translate(centerX, centerY);
      ctx.rotate(rotation);
      ctx.scale(oval, 1);
      const grad = ctx.createRadialGradient(0, 0, innerRadius, 0, 0, outerRadius);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, `rgba(0,0,0,${amount * 0.9})`);
      ctx.fillStyle = grad;
      ctx.fillRect(-centerX, -centerY, width, height);
      ctx.restore();
    } else if (fx.type === 'tint') {
      const amt = Math.min(0.6, (fx.params.amount ?? 35) / 100);
      const warmth = fx.params.warmth ?? 25;
      const hue = ((fx.params.hue ?? (warmth >= 0 ? 38 : 202)) % 360 + 360) % 360;
      ctx.save();
      ctx.globalCompositeOperation = 'color';
      ctx.fillStyle = `hsla(${hue}, 76%, 53%, ${amt})`;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    } else if (fx.type === 'chromatic') {
      const shift = fx.params.shift ?? 4;
      if (shift > 0) {
        const snap = getScratchCanvas(mediaCache, 'postfx_snap', width, height);
        const sctx = snap.getContext('2d');
        if (sctx) {
          sctx.drawImage(ctx.canvas, 0, 0, width, height);
          ctx.save();
          ctx.globalCompositeOperation = 'screen';
          ctx.globalAlpha = 0.28;
          ctx.drawImage(snap, -shift, 0);
          ctx.drawImage(snap, shift, 0);
          ctx.restore();
        }
      }
    } else if (fx.type === 'glitch') {
      const amount = fx.params.amount ?? 25;
      const slices = Math.max(2, Math.round(fx.params.slices ?? 8));
      const snap = getScratchCanvas(mediaCache, 'postfx_snap', width, height);
      const sctx = snap.getContext('2d');
      if (sctx) {
        sctx.drawImage(ctx.canvas, 0, 0, width, height);
        ctx.save();
        for (let i = 0; i < slices; i++) {
          const seed = Math.sin(time * 24 + i * 17.3);
          const sy = Math.floor(((seed + 1) / 2) * Math.max(1, height - 24));
          const sh = Math.max(6, Math.round((6 + (i % 4) * 7) * (height / 720)));
          const dx = Math.round(Math.cos(time * 31 + i * 9.1) * (amount * 0.8));
          ctx.drawImage(snap, 0, sy, width, sh, dx, sy, width, sh);
        }
        ctx.restore();
      }
    } else if (fx.type === 'wavewarp') {
      const h = fx.params.height ?? 10;
      const w = Math.max(10, fx.params.width ?? 35);
      const spd = fx.params.speed ?? 4;
      const snap = getScratchCanvas(mediaCache, 'postfx_snap', width, height);
      const sctx = snap.getContext('2d');
      if (sctx) {
        sctx.drawImage(ctx.canvas, 0, 0, width, height);
        ctx.save();
        const bandH = Math.max(8, Math.round(height / 72));
        for (let y = 0; y < height; y += bandH) {
          const dx = Math.sin(y / w + time * spd) * h;
          const bh = Math.min(bandH, height - y);
          ctx.drawImage(snap, 0, y, width, bh, dx, y, width, bh);
        }
        ctx.restore();
      }
    } else if (fx.type === 'lensflare') {
      const bright = Math.max(0, Math.min(2, (fx.params.brightness ?? 65) / 100));
      const fxX = ((fx.params.x ?? 50) / 100) * width;
      const fxY = ((fx.params.y ?? 35) / 100) * height;
      const hue = ((fx.params.hue ?? 215) % 360 + 360) % 360;
      const streak = Math.max(0, Math.min(100, fx.params.streak ?? 65)) / 100;
      const streakAngle = (fx.params.streakAngle ?? 0) * Math.PI / 180;
      const streakWidth = Math.max(0.2, Math.min(2.5, (fx.params.streakWidth ?? 100) / 100));
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const radius = Math.max(8, width * 0.35);
      const radial = ctx.createRadialGradient(fxX, fxY, 2, fxX, fxY, radius);
      radial.addColorStop(0, `hsla(${hue}, 100%, 88%, ${Math.min(1, 0.9 * bright)})`);
      radial.addColorStop(0.25, `hsla(${(hue + 76) % 360}, 88%, 66%, ${Math.min(0.8, 0.38 * bright)})`);
      radial.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = radial;
      ctx.fillRect(0, 0, width, height);

      ctx.translate(fxX, fxY);
      ctx.rotate(streakAngle);
      const halfLength = Math.max(width, height) * 0.72;
      const beam = ctx.createLinearGradient(-halfLength, 0, halfLength, 0);
      beam.addColorStop(0, `hsla(${hue}, 95%, 72%, 0)`);
      beam.addColorStop(0.48, `hsla(${hue}, 95%, 82%, ${0.18 * bright * streak})`);
      beam.addColorStop(0.5, `hsla(${hue}, 95%, 95%, ${0.78 * bright * streak})`);
      beam.addColorStop(0.52, `hsla(${hue}, 95%, 82%, ${0.18 * bright * streak})`);
      beam.addColorStop(1, `hsla(${hue}, 95%, 72%, 0)`);
      ctx.fillStyle = beam;
      ctx.fillRect(-halfLength, -Math.max(1, height * 0.0028 * streakWidth), halfLength * 2,
        Math.max(2, height * 0.0056 * streakWidth));
      ctx.restore();
    } else if (fx.type === 'filmgrain') {
      const amt = Math.min(0.3, (fx.params.amount ?? 18) / 250);
      const size = Math.max(2, fx.params.size ?? 2);
      ctx.save();
      ctx.fillStyle = `rgba(255,255,255,${amt})`;
      const seed = fx.params.seed ?? 0;
      for (let i = 0; i < 180; i++) {
        const gx = ((Math.sin(i * 91.7 + time * 17 + seed * 3.17) + 1) * 0.5) * width;
        const gy = ((Math.cos(i * 47.3 + time * 29 + seed * 5.31) + 1) * 0.5) * height;
        ctx.fillRect(gx, gy, size, size);
      }
      ctx.restore();
    } else if (fx.type === 'halation') {
      const intensity = Math.min(0.65, (fx.params.intensity ?? 40) / 100);
      const snap = getScratchCanvas(mediaCache, 'postfx_snap', width, height);
      const sctx = snap.getContext('2d');
      if (sctx) {
        sctx.drawImage(ctx.canvas, 0, 0, width, height);
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.globalAlpha = intensity * 0.65;
        ctx.filter = `blur(${Math.max(4, Math.round(fx.params.spread ?? 20))}px)`;
        ctx.drawImage(snap, 0, 0);
        ctx.filter = 'none';
        ctx.fillStyle = `rgba(239, 68, 68, ${intensity * 0.25})`;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      }
    } else if (fx.type === 'pixelate') {
      const block = Math.max(4, Math.min(48, Math.round(fx.params.size ?? 12)));
      const sw = Math.max(8, Math.floor(width / block));
      const sh = Math.max(6, Math.floor(height / block));
      const tmp = getScratchCanvas(mediaCache, 'pixelate_tmp', sw, sh);
      const tctx = tmp.getContext('2d');
      if (tctx) {
        tctx.drawImage(ctx.canvas, 0, 0, sw, sh);
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(tmp, 0, 0, width, height);
        ctx.restore();
      }
    } else if (fx.type === 'posterize') {
      const source = getScratchCanvas(mediaCache, 'posterize-' + fx.id, width, height);
      const sourceContext = source.getContext('2d', { willReadFrequently: true });
      if (sourceContext) {
        sourceContext.save();
        sourceContext.setTransform(1, 0, 0, 1, 0, 0);
        sourceContext.clearRect(0, 0, width, height);
        sourceContext.drawImage(ctx.canvas, 0, 0, width, height);
        sourceContext.restore();
        const image = sourceContext.getImageData(0, 0, width, height);
        const pixels = image.data;
        const levels = Math.max(2, Math.min(32, Math.round(fx.params.levels ?? 6)));
        const mode = Math.max(0, Math.min(4, Math.round(fx.params.mode ?? 0)));
        const dither = Math.max(0, Math.min(1, (fx.params.dither ?? 0) / 100));
        const hue = ((fx.params.hue ?? 0) % 360 + 360) % 360;
        const step = 255 / Math.max(1, levels - 1);
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const index = (y * width + x) * 4;
            const alpha = pixels[index + 3];
            if (alpha === 0) continue;
            const noise = (Math.sin((x + 1) * 12.9898 + (y + 1) * 78.233 + mode * 31.7) * 43758.5453) % 1;
            const offset = noise * 255 * dither;
            let red = pixels[index], green = pixels[index + 1], blue = pixels[index + 2];
            if (mode === 4) {
              const luma = red * 0.2126 + green * 0.7152 + blue * 0.0722;
              const value = Math.round(Math.max(0, Math.min(255, luma + offset)) / step) * step;
              red = green = blue = value;
            } else if (mode === 1) {
              red = Math.round(Math.max(0, Math.min(255, red + offset)) / step) * step;
              green = Math.round(Math.max(0, Math.min(255, green - offset * 0.35)) / step) * step;
              blue = Math.round(Math.max(0, Math.min(255, blue + offset * 0.55)) / step) * step;
            } else {
              red = Math.round(Math.max(0, Math.min(255, red + offset)) / step) * step;
              green = Math.round(Math.max(0, Math.min(255, green + offset)) / step) * step;
              blue = Math.round(Math.max(0, Math.min(255, blue + offset)) / step) * step;
            }
            if (mode === 2) {
              red = Math.min(255, red * 1.04);
              blue *= 0.86;
            } else if (mode === 3) {
              const warm = Math.sin((x / Math.max(1, width - 1)) * Math.PI) * 0.12;
              red *= 1 - warm;
              blue = Math.min(255, blue + 26 * warm);
            }
            if (hue !== 0) {
              const tint = hue / 360;
              red = Math.min(255, red + Math.sin(tint * Math.PI * 2) * 7);
              green = Math.min(255, green + Math.sin((tint + 1 / 3) * Math.PI * 2) * 7);
              blue = Math.min(255, blue + Math.sin((tint + 2 / 3) * Math.PI * 2) * 7);
            }
            pixels[index] = red;
            pixels[index + 1] = green;
            pixels[index + 2] = blue;
          }
        }
        ctx.putImageData(image, 0, 0);
      }
    }
  }
}

function applyKeyingToSource(
  cache: MediaCache,
  source: HTMLImageElement | HTMLVideoElement,
  w: number,
  h: number,
  effect: EffectItem,
  quality: 'preview' | 'realtime' | 'final'
): HTMLCanvasElement {
  const maxPixels = quality === 'final' ? 8_388_608 : quality === 'realtime' ? 230_400 : 1_048_576;
  const scale = Math.min(1, Math.sqrt(maxPixels / Math.max(1, w * h)));
  const bw = Math.max(1, Math.round(w * scale));
  const bh = Math.max(1, Math.round(h * scale));
  const workCanvas = getScratchCanvas(cache, 'keying-process-' + effect.type, bw, bh);
  const work = workCanvas.getContext('2d', { willReadFrequently: true });
  if (!work) return workCanvas;
  const preBlur = Math.max(0, Math.min(8, effect.params.preBlur ?? 0));
  work.filter = preBlur > 0 ? 'blur(' + (preBlur * scale).toFixed(2) + 'px)' : 'none';
  work.drawImage(source, 0, 0, bw, bh);
  work.filter = 'none';
  const image = work.getImageData(0, 0, bw, bh);
  applyKeyingToPixels(image.data, bw, bh, effect.params, effect.type === 'lumakey' ? 'luma' : 'chroma');
  work.putImageData(image, 0, 0);
  if (bw === Math.round(w) && bh === Math.round(h)) return workCanvas;
  const output = getScratchCanvas(cache, 'keying-output-' + effect.type, Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
  const outputContext = output.getContext('2d');
  if (outputContext) {
    outputContext.clearRect(0, 0, output.width, output.height);
    outputContext.imageSmoothingEnabled = true;
    outputContext.imageSmoothingQuality = quality === 'final' ? 'high' : 'medium';
    outputContext.drawImage(workCanvas, 0, 0, output.width, output.height);
  }
  return output;
}

function drawVectorPathPoints(
  ctx: CanvasRenderingContext2D,
  points: PathPoint[],
  closed: boolean,
  trimStart: number,
  trimEnd: number
) {
  if (points.length < 2) return;
  const totalPts = points.length;
  const startIdx = Math.floor((trimStart / 100) * (totalPts - 1));
  const endIdx = Math.max(
    startIdx + 1,
    Math.ceil((trimEnd / 100) * (totalPts - 1))
  );

  ctx.beginPath();
  ctx.moveTo(points[startIdx].x, points[startIdx].y);
  for (let i = startIdx + 1; i <= Math.min(endIdx, totalPts - 1); i++) {
    const prev = points[i - 1];
    const curr = points[i];
    if (
      prev.handleOutX !== undefined &&
      prev.handleOutY !== undefined &&
      curr.handleInX !== undefined &&
      curr.handleInY !== undefined
    ) {
      ctx.bezierCurveTo(
        prev.handleOutX,
        prev.handleOutY,
        curr.handleInX,
        curr.handleInY,
        curr.x,
        curr.y
      );
    } else {
      ctx.lineTo(curr.x, curr.y);
    }
  }
  if (closed && trimStart <= 1 && trimEnd >= 99) {
    const last = points[totalPts - 1];
    const first = points[0];
    if (
      last.handleOutX !== undefined && last.handleOutY !== undefined &&
      first.handleInX !== undefined && first.handleInY !== undefined
    ) {
      ctx.bezierCurveTo(last.handleOutX, last.handleOutY, first.handleInX, first.handleInY, first.x, first.y);
    }
    ctx.closePath();
  }
}

type ShapePoint = { x: number; y: number };

function traceVectorShape(
  ctx: CanvasRenderingContext2D,
  shapeType: NonNullable<TimelineClip['shapeProps']>['shapeType'],
  width: number,
  height: number,
  cornerRadius: number,
  sides = 6
) {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const l = -w / 2;
  const r = w / 2;
  const t = -h / 2;
  const b = h / 2;
  const polygon = (points: ShapePoint[]) => {
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
    ctx.closePath();
  };
  const regularPolygon = (count: number, innerRatio = 1) => {
    const radius = Math.min(w, h) / 2;
    const points: ShapePoint[] = [];
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 - Math.PI / 2;
      points.push({
        x: Math.cos(a) * radius * (innerRatio === 1 ? 1 : (i % 2 === 0 ? 1 : innerRatio)),
        y: Math.sin(a) * radius * (innerRatio === 1 ? 1 : (i % 2 === 0 ? 1 : innerRatio)),
      });
    }
    return points;
  };

  ctx.beginPath();
  switch (shapeType) {
    case 'circle':
      ctx.ellipse(0, 0, Math.min(w, h) / 2, Math.min(w, h) / 2, 0, 0, Math.PI * 2);
      break;
    case 'ellipse':
      ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
      break;
    case 'ring':
      ctx.ellipse(0, 0, Math.min(w, h) / 2, Math.min(w, h) / 2, 0, 0, Math.PI * 2);
      break;
    case 'polygon':
      polygon(regularPolygon(Math.max(3, Math.min(24, Math.round(sides)))));
      break;
    case 'triangle':
      polygon([{ x: 0, y: t }, { x: r, y: b }, { x: l, y: b }]);
      break;
    case 'diamond':
      polygon([{ x: 0, y: t }, { x: r, y: 0 }, { x: 0, y: b }, { x: l, y: 0 }]);
      break;
    case 'pentagon':
      polygon(regularPolygon(5));
      break;
    case 'hexagon':
      polygon(regularPolygon(6));
      break;
    case 'heptagon':
      polygon(regularPolygon(7));
      break;
    case 'octagon':
      polygon(regularPolygon(8));
      break;
    case 'star':
      polygon(regularPolygon(10, 0.43));
      break;
    case 'star-6':
      polygon(regularPolygon(12, 0.48));
      break;
    case 'burst':
      polygon(regularPolygon(24, 0.55));
      break;
    case 'heart':
      ctx.moveTo(0, h * 0.42);
      ctx.bezierCurveTo(-w * 0.12, h * 0.28, -w * 0.5, -h * 0.02, -w * 0.46, -h * 0.24);
      ctx.bezierCurveTo(-w * 0.42, -h * 0.54, -w * 0.08, -h * 0.53, 0, -h * 0.28);
      ctx.bezierCurveTo(w * 0.08, -h * 0.53, w * 0.42, -h * 0.54, w * 0.46, -h * 0.24);
      ctx.bezierCurveTo(w * 0.5, -h * 0.02, w * 0.12, h * 0.28, 0, h * 0.42);
      ctx.closePath();
      break;
    case 'arrow':
      polygon([
        { x: l, y: -h * 0.18 }, { x: w * 0.08, y: -h * 0.18 },
        { x: w * 0.08, y: -h * 0.42 }, { x: r, y: 0 },
        { x: w * 0.08, y: h * 0.42 }, { x: w * 0.08, y: h * 0.18 },
        { x: l, y: h * 0.18 },
      ]);
      break;
    case 'chevron':
      polygon([
        { x: l, y: t }, { x: -w * 0.12, y: t }, { x: r, y: 0 },
        { x: -w * 0.12, y: b }, { x: l, y: b }, { x: w * 0.05, y: 0 },
      ]);
      break;
    case 'cross':
      polygon([
        { x: -w * 0.18, y: t }, { x: w * 0.18, y: t },
        { x: w * 0.18, y: -h * 0.18 }, { x: r, y: -h * 0.18 },
        { x: r, y: h * 0.18 }, { x: w * 0.18, y: h * 0.18 },
        { x: w * 0.18, y: b }, { x: -w * 0.18, y: b },
        { x: -w * 0.18, y: h * 0.18 }, { x: l, y: h * 0.18 },
        { x: l, y: -h * 0.18 }, { x: -w * 0.18, y: -h * 0.18 },
      ]);
      break;
    case 'plus':
      polygon([
        { x: -w * 0.16, y: t }, { x: w * 0.16, y: t },
        { x: w * 0.16, y: -h * 0.16 }, { x: r, y: -h * 0.16 },
        { x: r, y: h * 0.16 }, { x: w * 0.16, y: h * 0.16 },
        { x: w * 0.16, y: b }, { x: -w * 0.16, y: b },
        { x: -w * 0.16, y: h * 0.16 }, { x: l, y: h * 0.16 },
        { x: l, y: -h * 0.16 }, { x: -w * 0.16, y: -h * 0.16 },
      ]);
      break;
    case 'minus':
      polygon([{ x: l, y: -h * 0.16 }, { x: r, y: -h * 0.16 }, { x: r, y: h * 0.16 }, { x: l, y: h * 0.16 }]);
      break;
    case 'trapezoid':
      polygon([{ x: -w * 0.32, y: t }, { x: w * 0.32, y: t }, { x: r, y: b }, { x: l, y: b }]);
      break;
    case 'parallelogram':
      polygon([{ x: -w * 0.28, y: t }, { x: r, y: t }, { x: w * 0.28, y: b }, { x: l, y: b }]);
      break;
    case 'speech-bubble':
      polygon([
        { x: l, y: t }, { x: r, y: t }, { x: r, y: h * 0.24 },
        { x: w * 0.12, y: h * 0.24 }, { x: -w * 0.04, y: b },
        { x: -w * 0.08, y: h * 0.24 }, { x: l, y: h * 0.24 },
      ]);
      break;
    case 'cloud':
      ctx.moveTo(-w * 0.38, h * 0.22);
      ctx.bezierCurveTo(-w * 0.57, h * 0.08, -w * 0.49, -h * 0.19, -w * 0.25, -h * 0.2);
      ctx.bezierCurveTo(-w * 0.18, -h * 0.49, w * 0.2, -h * 0.5, w * 0.28, -h * 0.2);
      ctx.bezierCurveTo(w * 0.57, -h * 0.22, w * 0.59, h * 0.16, w * 0.34, h * 0.25);
      ctx.bezierCurveTo(w * 0.27, h * 0.49, -w * 0.12, h * 0.47, -w * 0.2, h * 0.25);
      ctx.closePath();
      break;
    case 'lightning':
      polygon([
        { x: w * 0.08, y: t }, { x: -w * 0.28, y: h * 0.08 },
        { x: -w * 0.02, y: h * 0.08 }, { x: -w * 0.16, y: b },
        { x: w * 0.3, y: -h * 0.12 }, { x: w * 0.04, y: -h * 0.12 },
      ]);
      break;
    case 'line':
      ctx.moveTo(l, b);
      ctx.lineTo(r, t);
      break;
    case 'rounded-rect':
      ctx.roundRect(l, t, w, h, Math.max(0, Math.min(cornerRadius || 28, Math.min(w, h) / 2)));
      break;
    case 'rect':
    case 'lower-third':
    default:
      ctx.rect(l, t, w, h);
      break;
  }
}

export interface RenderOptions {
  canvas: HTMLCanvasElement;
  composition: CompositionSettings;
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  playheadTime: number;
  selectedClipId: string | null;
  showSafeMargins: boolean;
  showTransparencyGrid: boolean;
  showWireframes?: boolean;
  cameraAngle?: ViewportCameraAngle;
  penDraftPoints?: PathPoint[];
  isPlaying: boolean;
  mediaCache: MediaCache;
  onMediaLoaded?: () => void;
  drawGizmo?: boolean;
  activeTool?: ToolMode;
  /** Preview backing-store scale; capped to avoid excessive GPU/CPU memory use. */
  renderScale?: number;
  /** Final export keeps spatial effects at full output resolution; preview stays CPU-friendly. */
  quality?: 'preview' | 'final';
  /** Draw transform-based motion trails for clips with motionBlur enabled. */
  motionBlurEnabled?: boolean;
  motionBlurAngle?: number;
  motionBlurSamples?: number;
  viewportOrbit?: ViewportOrbitState;
  /** Extra editable stage around the sequence frame, in composition pixels. Preview only. */
  previewOverflow?: number;
  /** Internal recursion guard for nested compositions. */
  recursionDepth?: number;
  /** Render only one timeline layer while retaining its camera, matte and parent dependencies. */
  renderOnlyClipId?: string | null;
}

export interface BoundingBox {
  clipId: string;
  cx: number;
  cy: number;
  width: number;
  height: number;
  rotationRad: number;
}

function renderOrthographic3DView(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  angle: Exclude<ViewportCameraAngle, 'active'>,
  tracks: TimelineTrack[],
  clips: TimelineClip[],
  playheadTime: number,
  selectedClipId: string | null,
  orbit: ViewportOrbitState = { yaw: 34, pitch: 24, zoom: 1, panX: 0, panY: 0 }
) {
  ctx.fillStyle = '#0D0F14';
  ctx.fillRect(0, 0, width, height);

  if (angle !== 'orbit') {
    // Fine grid plus stronger major divisions for the orthographic views.
    ctx.lineWidth = 1;
    const step = 32;
    for (let x = 0; x <= width; x += step) {
      const major = Math.abs(x - width / 2) % 256 === 0;
      ctx.strokeStyle = major ? 'rgba(148,163,184,0.16)' : 'rgba(255,255,255,0.045)';
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke();
    }
    for (let y = 0; y <= height; y += step) {
      const major = Math.abs(y - height / 2) % 256 === 0;
      ctx.strokeStyle = major ? 'rgba(148,163,184,0.16)' : 'rgba(255,255,255,0.045)';
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
    }
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = 'rgba(248,113,113,0.72)';
    ctx.beginPath(); ctx.moveTo(0, height / 2); ctx.lineTo(width, height / 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(74,222,128,0.72)';
    ctx.beginPath(); ctx.moveTo(width / 2, 0); ctx.lineTo(width / 2, height); ctx.stroke();
    ctx.fillStyle = '#FCA5A5'; ctx.font = '600 11px "JetBrains Mono", monospace'; ctx.fillText('X', width - 18, height / 2 - 8);
    ctx.fillStyle = '#86EFAC'; ctx.fillText('Y', width / 2 + 8, 16);
  }

  const activeTracks = new Set(
    tracks.filter((track) => track.kind === 'video' && track.visible).map((track) => track.id)
  );
  const activeClips = clips.filter(
    (clip) =>
      activeTracks.has(clip.trackId) &&
      (clip.kind === 'camera' ? shouldUseCameraLayer(clip, clips) : clip.kind === 'light' ? shouldUseLightLayer(clip, clips) : shouldRenderVisualLayer(clip, clips)) &&
      playheadTime >= clip.start &&
      playheadTime <= clip.start + clip.duration
  );
  const scale = 0.42;

  const projectPoint = (point: { x: number; y: number; z: number }) => {
    if (angle === 'orbit') {
      const yaw = (orbit.yaw * Math.PI) / 180;
      const pitch = (Math.max(-82, Math.min(82, orbit.pitch)) * Math.PI) / 180;
      const dx = point.x - orbit.panX;
      const dy = point.y - orbit.panY;
      const dz = point.z;
      const yawX = dx * Math.cos(yaw) - dz * Math.sin(yaw);
      const yawZ = dx * Math.sin(yaw) + dz * Math.cos(yaw);
      const pitchY = dy * Math.cos(pitch) - yawZ * Math.sin(pitch);
      const pitchZ = dy * Math.sin(pitch) + yawZ * Math.cos(pitch);
      const cameraDistance = 2400;
      const perspective = cameraDistance / Math.max(420, cameraDistance + pitchZ);
      const orbitScale = scale * Math.max(0.2, Math.min(15, orbit.zoom)) * perspective;
      return { x: width / 2 + yawX * orbitScale, y: height / 2 + pitchY * orbitScale };
    }
    if (angle === 'top') {
      return { x: width / 2 + point.x * scale, y: height / 2 + point.z * scale };
    }
    if (angle === 'front') {
      return { x: width / 2 + point.x * scale, y: height / 2 + point.y * scale };
    }
    return { x: width / 2 + point.z * scale, y: height / 2 + point.y * scale };
  };

  if (angle === 'orbit') {
    // Perspective floor grid gives the free-orbit view an actual spatial horizon.
    const floorY = orbit.panY + 260;
    const extent = 1800;
    const divisions = 24;
    for (let index = -divisions; index <= divisions; index++) {
      const offset = (index / divisions) * extent;
      const major = index % 4 === 0;
      ctx.strokeStyle = major ? 'rgba(148,163,184,0.22)' : 'rgba(148,163,184,0.09)';
      ctx.lineWidth = major ? 1.2 : 0.7;
      const x1 = projectPoint({ x: -extent, y: floorY, z: offset });
      const x2 = projectPoint({ x: extent, y: floorY, z: offset });
      const z1 = projectPoint({ x: offset, y: floorY, z: -extent });
      const z2 = projectPoint({ x: offset, y: floorY, z: extent });
      ctx.beginPath(); ctx.moveTo(x1.x, x1.y); ctx.lineTo(x2.x, x2.y); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(z1.x, z1.y); ctx.lineTo(z2.x, z2.y); ctx.stroke();
    }
    const axisStart = projectPoint({ x: -extent, y: floorY, z: 0 });
    const axisEnd = projectPoint({ x: extent, y: floorY, z: 0 });
    ctx.strokeStyle = 'rgba(248,113,113,0.85)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(axisStart.x, axisStart.y); ctx.lineTo(axisEnd.x, axisEnd.y); ctx.stroke();
    const zStart = projectPoint({ x: 0, y: floorY, z: -extent });
    const zEnd = projectPoint({ x: 0, y: floorY, z: extent });
    ctx.strokeStyle = 'rgba(96,165,250,0.85)';
    ctx.beginPath(); ctx.moveTo(zStart.x, zStart.y); ctx.lineTo(zEnd.x, zEnd.y); ctx.stroke();
    ctx.fillStyle = '#FCA5A5'; ctx.font = '600 11px "JetBrains Mono", monospace'; ctx.fillText('X', axisEnd.x - 14, axisEnd.y - 8);
    ctx.fillStyle = '#93C5FD'; ctx.fillText('Z', zEnd.x + 6, zEnd.y - 6);
  }

  for (const clip of activeClips) {
    const world = resolveWorldTransform(clip, clips, playheadTime);
    const isSelected = clip.id === selectedClipId;
    const orientation = world.orientation ?? quaternionFromEuler(world.rotationX, world.rotationY, world.rotation);
    const anchorOffset = rotateVector3({ x: 0, y: 0, z: -(world.anchorZ ?? 0) }, orientation);
    const origin = { x: world.x + anchorOffset.x, y: world.y + anchorOffset.y, z: world.z + anchorOffset.z };

    ctx.save();
    if (clip.kind === 'camera') {
      const props = clip.cameraProps;
      let cameraOrientation = orientation;
      if (props?.useTarget) {
        const cameraPosition = { x: origin.x, y: origin.y, z: -900 + origin.z };
        const direction = {
          x: props.lookAtX - cameraPosition.x,
          y: props.lookAtY - cameraPosition.y,
          z: props.lookAtZ - cameraPosition.z,
        };
        const yaw = Math.atan2(direction.x, direction.z) * 180 / Math.PI;
        const pitch = -Math.atan2(direction.y, Math.max(0.0001, Math.hypot(direction.x, direction.z))) * 180 / Math.PI;
        cameraOrientation = quaternionFromEuler(pitch, yaw, world.rotation);
      }
      const cameraOrigin = { x: origin.x, y: origin.y, z: -900 + origin.z };
      const distance = 420;
      const focal = Math.max(8, props?.focalLength ?? 35);
      const sensorWidth = Math.max(18, props?.sensorWidth ?? 36);
      const halfW = Math.tan((sensorWidth / (2 * focal))) * distance;
      const halfH = halfW / Math.max(0.1, width / height);
      const corners = [
        { x: -halfW, y: -halfH, z: distance },
        { x: halfW, y: -halfH, z: distance },
        { x: halfW, y: halfH, z: distance },
        { x: -halfW, y: halfH, z: distance },
      ].map((point) => {
        const rotated = rotateVector3(point, cameraOrientation);
        return { x: cameraOrigin.x + rotated.x, y: cameraOrigin.y + rotated.y, z: cameraOrigin.z + rotated.z };
      });
      const screenOrigin = projectPoint(cameraOrigin);
      const screenCorners = corners.map(projectPoint);

      ctx.strokeStyle = isSelected ? '#FBBF24' : '#F59E0B';
      ctx.fillStyle = 'rgba(245, 158, 11, 0.12)';
      ctx.lineWidth = isSelected ? 2.5 : 1.5;
      ctx.beginPath();
      screenCorners.forEach((point, index) => {
        if (index === 0) ctx.moveTo(point.x, point.y);
        else ctx.lineTo(point.x, point.y);
      });
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      screenCorners.forEach((point) => {
        ctx.beginPath();
        ctx.moveTo(screenOrigin.x, screenOrigin.y);
        ctx.lineTo(point.x, point.y);
        ctx.stroke();
      });
      ctx.fillStyle = '#FCD34D';
      ctx.beginPath();
      ctx.arc(screenOrigin.x, screenOrigin.y, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = '600 12px "JetBrains Mono", monospace';
      ctx.fillText('CAM', screenOrigin.x + 10, screenOrigin.y - 8);
    } else if (clip.kind === 'light') {
      const color = clip.lightProps?.color ?? '#93C5FD';
      const lightOrigin = projectPoint(origin);
      const forward = rotateVector3({ x: 0, y: 0, z: 1 }, orientation);
      const side = rotateVector3({ x: 1, y: 0, z: 0 }, orientation);
      const up = rotateVector3({ x: 0, y: 1, z: 0 }, orientation);
      const reach = 180;
      const spread = clip.lightProps?.lightType === 'spot' ? 65 : 24;
      const endPoints = [
        { x: origin.x + forward.x * reach + side.x * spread + up.x * spread, y: origin.y + forward.y * reach + side.y * spread + up.y * spread, z: origin.z + forward.z * reach + side.z * spread + up.z * spread },
        { x: origin.x + forward.x * reach - side.x * spread + up.x * spread, y: origin.y + forward.y * reach - side.y * spread + up.y * spread, z: origin.z + forward.z * reach - side.z * spread + up.z * spread },
        { x: origin.x + forward.x * reach - side.x * spread - up.x * spread, y: origin.y + forward.y * reach - side.y * spread - up.y * spread, z: origin.z + forward.z * reach - side.z * spread - up.z * spread },
        { x: origin.x + forward.x * reach + side.x * spread - up.x * spread, y: origin.y + forward.y * reach + side.y * spread - up.y * spread, z: origin.z + forward.z * reach + side.z * spread - up.z * spread },
      ].map(projectPoint);
      ctx.strokeStyle = isSelected ? '#FFFFFF' : color;
      ctx.fillStyle = color;
      ctx.lineWidth = isSelected ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.arc(lightOrigin.x, lightOrigin.y, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(endPoints[0].x, endPoints[0].y);
      endPoints.slice(1).forEach((point) => ctx.lineTo(point.x, point.y));
      ctx.closePath();
      ctx.globalAlpha = 0.18;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.stroke();
      ctx.beginPath();
      endPoints.forEach((point) => {
        ctx.moveTo(lightOrigin.x, lightOrigin.y);
        ctx.lineTo(point.x, point.y);
      });
      ctx.stroke();
      ctx.font = '600 11px "JetBrains Mono", monospace';
      ctx.fillText('LIGHT', lightOrigin.x + 10, lightOrigin.y + 4);
    } else if (clip.kind !== 'audio') {
      const shapeTransform = clip.kind === 'shape' ? evaluateClipTransform(clip, playheadTime) : null;
      const baseW = clip.shapeProps
        ? (shapeTransform?.shapeWidth ?? clip.shapeProps.width)
        : clip.kind === 'text' ? Math.max(180, (clip.textProps?.text.length ?? 12) * (clip.textProps?.fontSize ?? 28) * 0.62) : 180;
      const baseH = clip.shapeProps
        ? (shapeTransform?.shapeHeight ?? clip.shapeProps.height)
        : clip.kind === 'text' ? Math.max(48, (clip.textProps?.fontSize ?? 28) * 1.5) : 100;
      const halfW = baseW * (world.scaleX ?? world.scale) / 200;
      const halfH = baseH * (world.scaleY ?? world.scale) / 200;
      const projectLocalPoint = (local: { x: number; y: number; z: number }) => {
        const rotated = rotateVector3(local, orientation);
        return projectPoint({
          x: origin.x + rotated.x,
          y: origin.y + rotated.y,
          z: origin.z + rotated.z,
        });
      };
      const localCorners = [
        { x: -halfW, y: -halfH }, { x: halfW, y: -halfH },
        { x: halfW, y: halfH }, { x: -halfW, y: halfH },
      ];
      const planeCorners = localCorners.map((point) => projectLocalPoint({ ...point, z: 0 }));
      const extrusion = clip.is3D && clip.kind === 'shape'
        ? Math.max(0, Math.min(2000, (clip.shapeProps?.depth ?? 0) * (world.scaleZ ?? world.scale) / 100))
        : 0;

      if (extrusion > 0) {
        const front = localCorners.map((point) => projectLocalPoint({ ...point, z: -extrusion / 2 }));
        const rear = localCorners.map((point) => projectLocalPoint({ ...point, z: extrusion / 2 }));
        // Rear cap, four shaded side faces, then the front cap.
        ctx.fillStyle = 'rgba(91, 74, 155, 0.16)';
        ctx.strokeStyle = 'rgba(167,139,250,0.58)';
        ctx.lineWidth = isSelected ? 2 : 1;
        ctx.beginPath();
        rear.forEach((point, index) => index === 0 ? ctx.moveTo(point.x, point.y) : ctx.lineTo(point.x, point.y));
        ctx.closePath(); ctx.fill(); ctx.stroke();
        for (let index = 0; index < 4; index++) {
          const next = (index + 1) % 4;
          ctx.fillStyle = index % 2 === 0 ? 'rgba(139,92,246,0.20)' : 'rgba(96,80,168,0.25)';
          ctx.beginPath();
          ctx.moveTo(front[index].x, front[index].y);
          ctx.lineTo(front[next].x, front[next].y);
          ctx.lineTo(rear[next].x, rear[next].y);
          ctx.lineTo(rear[index].x, rear[index].y);
          ctx.closePath(); ctx.fill(); ctx.stroke();
        }
        ctx.fillStyle = 'rgba(139, 92, 246, 0.16)';
        ctx.beginPath();
        front.forEach((point, index) => index === 0 ? ctx.moveTo(point.x, point.y) : ctx.lineTo(point.x, point.y));
        ctx.closePath(); ctx.fill(); ctx.stroke();
      } else {
        ctx.strokeStyle = isSelected ? '#3B82F6' : clip.is3D ? '#A78BFA' : '#64748B';
        ctx.fillStyle = clip.is3D ? 'rgba(139, 92, 246, 0.08)' : 'rgba(100, 116, 139, 0.04)';
        ctx.lineWidth = isSelected ? 2.5 : 1.5;
        ctx.beginPath();
        planeCorners.forEach((point, index) => {
          if (index === 0) ctx.moveTo(point.x, point.y);
          else ctx.lineTo(point.x, point.y);
        });
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      const labelPoint = projectPoint({ x: origin.x + 10, y: origin.y - 10, z: origin.z });
      ctx.fillStyle = isSelected ? '#93C5FD' : '#9BA1AD';
      ctx.font = '500 11px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(clip.name.slice(0, 16), labelPoint.x, labelPoint.y);
    }

    if (isSelected) {
      const axisOrigin = projectPoint(origin);
      const axisLength = 132;
      const axes = [
        { label: 'X', color: '#F87171', vector: rotateVector3({ x: 1, y: 0, z: 0 }, orientation) },
        { label: 'Y', color: '#4ADE80', vector: rotateVector3({ x: 0, y: 1, z: 0 }, orientation) },
        { label: 'Z', color: '#60A5FA', vector: rotateVector3({ x: 0, y: 0, z: 1 }, orientation) },
      ];
      ctx.save();
      ctx.lineCap = 'round';
      axes.forEach((axis) => {
        const end = projectPoint({
          x: origin.x + axis.vector.x * axisLength,
          y: origin.y + axis.vector.y * axisLength,
          z: origin.z + axis.vector.z * axisLength,
        });
        ctx.strokeStyle = axis.color;
        ctx.fillStyle = axis.color;
        ctx.lineWidth = 2.8;
        ctx.beginPath(); ctx.moveTo(axisOrigin.x, axisOrigin.y); ctx.lineTo(end.x, end.y); ctx.stroke();
        const angleRad = Math.atan2(end.y - axisOrigin.y, end.x - axisOrigin.x);
        ctx.beginPath();
        ctx.moveTo(end.x, end.y);
        ctx.lineTo(end.x - Math.cos(angleRad - 0.45) * 10, end.y - Math.sin(angleRad - 0.45) * 10);
        ctx.lineTo(end.x - Math.cos(angleRad + 0.45) * 10, end.y - Math.sin(angleRad + 0.45) * 10);
        ctx.closePath(); ctx.fill();
        ctx.font = '700 11px "JetBrains Mono", monospace';
        ctx.fillText(axis.label, end.x + 5, end.y - 5);
      });
      ctx.fillStyle = '#F8FAFC';
      ctx.beginPath(); ctx.arc(axisOrigin.x, axisOrigin.y, 4, 0, Math.PI * 2); ctx.fill();

      if (angle === 'orbit') {
        // Per-axis rotation rings: red X, green Y and blue Z, matching the 3D Studio gizmo.
        const axisX = rotateVector3({ x: 1, y: 0, z: 0 }, orientation);
        const axisY = rotateVector3({ x: 0, y: 1, z: 0 }, orientation);
        const axisZ = rotateVector3({ x: 0, y: 0, z: 1 }, orientation);
        const rotationRings = [
          { label: 'X', color: '#F87171', u: axisY, v: axisZ },
          { label: 'Y', color: '#4ADE80', u: axisZ, v: axisX },
          { label: 'Z', color: '#60A5FA', u: axisX, v: axisY },
        ];
        const rotationRadius = 104;
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        rotationRings.forEach((ring) => {
          ctx.beginPath();
          for (let step = 0; step <= 72; step++) {
            const theta = (step / 72) * Math.PI * 2;
            const point = projectPoint({
              x: origin.x + (ring.u.x * Math.cos(theta) + ring.v.x * Math.sin(theta)) * rotationRadius,
              y: origin.y + (ring.u.y * Math.cos(theta) + ring.v.y * Math.sin(theta)) * rotationRadius,
              z: origin.z + (ring.u.z * Math.cos(theta) + ring.v.z * Math.sin(theta)) * rotationRadius,
            });
            if (step === 0) ctx.moveTo(point.x, point.y);
            else ctx.lineTo(point.x, point.y);
          }
          ctx.strokeStyle = ring.color;
          ctx.globalAlpha = 0.82;
          ctx.lineWidth = 2.1;
          ctx.stroke();
          const labelPoint = projectPoint({
            x: origin.x + ring.u.x * rotationRadius,
            y: origin.y + ring.u.y * rotationRadius,
            z: origin.z + ring.u.z * rotationRadius,
          });
          ctx.globalAlpha = 1;
          ctx.fillStyle = ring.color;
          ctx.font = '700 11px "JetBrains Mono", monospace';
          ctx.fillText(ring.label, labelPoint.x + 4, labelPoint.y - 4);
        });
        ctx.restore();
      }
      ctx.restore();
    }
    ctx.restore();
  }
}

/**
 * Render a frame repeatedly until each native OFX effect in the applied stack
 * has finished. Later filters therefore receive the actual output of earlier
 * filters. Used by offline export; preview remains asynchronous.
 */
export async function settleNativeOpenFxFrame(
  mediaCache: MediaCache,
  renderFrame: () => void,
  maxPasses = 12
): Promise<void> {
  for (let pass = 0; pass < maxPasses; pass += 1) {
    mediaCache.nativeOpenFxLastError = '';
    renderFrame();
    const pending = [...mediaCache.nativeOpenFxPromises.values()];
    if (pending.length === 0) {
      if (mediaCache.nativeOpenFxLastError) {
        throw new Error(mediaCache.nativeOpenFxLastError);
      }
      // This redraw consumed every ready cached native output without queuing
      // another effect, so the canvas now contains the completed effect stack.
      return;
    }
    await Promise.all(pending);
    if (mediaCache.nativeOpenFxLastError) {
      throw new Error(mediaCache.nativeOpenFxLastError);
    }
    // The next pass is required to composite the newly completed frame and,
    // for stacked OFX filters, discover the next filter's updated input.
  }
  throw new Error('Native OpenFX effect stack did not settle within 12 passes.');
}

export function renderCompositionFrame(options: RenderOptions): BoundingBox | null {
  const {
    canvas,
    composition,
    tracks,
    clips,
    playheadTime,
    selectedClipId,
    showSafeMargins,
    showTransparencyGrid,
    showWireframes = false,
    cameraAngle = 'active',
    penDraftPoints = [],
    isPlaying,
    mediaCache,
    onMediaLoaded,
    drawGizmo = true,
    activeTool = 'select',
    renderScale = 1,
    quality: renderQuality = 'preview',
    motionBlurEnabled = false,
    motionBlurAngle = 180,
    motionBlurSamples = 4,
    viewportOrbit = { yaw: 34, pitch: 24, zoom: 1, panX: 0, panY: 0 },
    previewOverflow = 0,
    recursionDepth = 0,
    renderOnlyClipId = null,
  } = options;

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  mediaCache.nativeOpenFxFrameContext = {
    fps: Math.max(1, Math.min(120, composition.fps || 30)),
    duration: Math.max(0.1, Math.min(3600, composition.duration || 1)),
  };
  mediaCache.nativeOpenFxRenderEnabled = !isPlaying;
  mediaCache.nativeOpenFxFrameReady = onMediaLoaded;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const { width, height } = composition;
  const requestedScale = isPlaying && renderQuality === 'preview'
    ? getRealtimePlaybackScale(width, height, renderScale)
    : Math.max(0.35, Math.min(1.5, renderScale));
  const effectQuality = isPlaying && renderQuality === 'preview' ? 'realtime' : renderQuality;
  const overflow = Math.max(0, Math.min(640, Math.round(previewOverflow)));
  const stageWidth = width + overflow * 2;
  const stageHeight = height + overflow * 2;
  const maxBackingPixels = 16_777_216;
  const safeScale = Math.min(
    requestedScale,
    Math.sqrt(maxBackingPixels / Math.max(1, stageWidth * stageHeight)),
    8192 / Math.max(1, stageWidth),
    8192 / Math.max(1, stageHeight)
  );
  const backingWidth = Math.max(1, Math.round(stageWidth * safeScale));
  const backingHeight = Math.max(1, Math.round(stageHeight * safeScale));
  if (canvas.width !== backingWidth || canvas.height !== backingHeight) {
    canvas.width = backingWidth;
    canvas.height = backingHeight;
  }
  const scaleX = canvas.width / stageWidth;
  const scaleY = canvas.height / stageHeight;
  // Canvas resizing resets drawing state. Clear the full padded stage, then
  // translate the sequence origin inward so off-frame layers stay visible.
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(scaleX, 0, 0, scaleY, overflow * scaleX, overflow * scaleY);

  if (cameraAngle !== 'active') {
    renderOrthographic3DView(
      ctx,
      width,
      height,
      cameraAngle,
      tracks,
      clips,
      playheadTime,
      selectedClipId,
      viewportOrbit
    );
    return null;
  }

  if (overflow > 0) {
    // Neutral pasteboard surface outside the export frame; layers remain editable here.
    ctx.fillStyle = '#252A33';
    ctx.fillRect(-overflow, -overflow, stageWidth, stageHeight);
  }
  if (!showTransparencyGrid) {
    if (composition.backgroundGradient) {
      ctx.save();
      ctx.translate(width / 2, height / 2);
      ctx.fillStyle = createLayerGradient(ctx, composition.backgroundGradient, width, height);
      ctx.fillRect(-width / 2, -height / 2, width, height);
      ctx.restore();
    } else {
      ctx.fillStyle = composition.backgroundColor || '#090A0D';
      ctx.fillRect(0, 0, width, height);
    }
  }

  const videoTracks = [...tracks].filter((t) => t.kind === 'video').reverse();
  const hasSoloVideo = videoTracks.some((t) => t.solo);
  const visibleTrackIds = new Set(
    videoTracks
      .filter((t) => t.visible && (!hasSoloVideo || t.solo))
      .map((t) => t.id)
  );

  // Active Camera and active Lights at playheadTime
  const activeCamera =
    clips.find(
      (c) =>
        c.kind === 'camera' &&
        shouldUseCameraLayer(c, clips) &&
        visibleTrackIds.has(c.trackId) &&
        playheadTime >= c.start &&
        playheadTime <= c.start + c.duration
    ) ?? null;

  const activeLights = clips.filter(
    (c) =>
      c.kind === 'light' &&
      shouldUseLightLayer(c, clips) &&
      visibleTrackIds.has(c.trackId) &&
      playheadTime >= c.start &&
      playheadTime <= c.start + c.duration
  );

  // Resolve edit-point transitions only when both neighbouring clips still touch.
  const activeTransitions: {
    id: string;
    outgoing: TimelineClip;
    incoming: TimelineClip;
    transition: NonNullable<TimelineClip['transitionIn']>;
    progress: number;
  }[] = [];
  for (const incoming of clips) {
    const transition = incoming.transitionIn;
    if (!transition || !shouldRenderVisualLayer(incoming, clips) || !visibleTrackIds.has(incoming.trackId)) continue;
    const outgoing = findAdjacentOutgoingClip(clips, incoming, composition.fps);
    if (!outgoing || !shouldRenderVisualLayer(outgoing, clips)) continue;
    const halfDuration = transition.duration / 2;
    if (playheadTime < incoming.start - halfDuration || playheadTime > incoming.start + halfDuration) continue;
    activeTransitions.push({
      id: incoming.id,
      outgoing,
      incoming,
      transition,
      progress: getTransitionProgress(transition, incoming.start, playheadTime),
    });
  }
  const transitionByClipId = new Map<string, (typeof activeTransitions)[number]>();
  const transitionClipIds = new Set<string>();
  activeTransitions.forEach((pair) => {
    transitionByClipId.set(pair.outgoing.id, pair);
    transitionByClipId.set(pair.incoming.id, pair);
    transitionClipIds.add(pair.outgoing.id);
    transitionClipIds.add(pair.incoming.id);
  });
  const renderOnlyTransitionId = renderOnlyClipId
    ? transitionByClipId.get(renderOnlyClipId)?.id ?? null
    : null;

  const activeCameraView = resolveCameraViewState(activeCamera, clips, playheadTime, width, height);

  let selectedBox: BoundingBox | null = null;

  // Resolve a concrete matte source for each target clip. Empty tracks and
  // dedicated camera/light tracks are skipped, so a matte on V3 can drive a
  // target on V1 even when V2 has no active clip at the playhead.
  const consumedMatteIds = new Set<string>();
  const matteSourceByTargetId = new Map<string, TimelineClip>();
  const trackOrderTopToBottom = tracks.filter((t) => t.kind === 'video');
  const isMatteRenderable = (candidate: TimelineClip) =>
    candidate.kind !== 'camera' &&
    candidate.kind !== 'light' &&
    candidate.kind !== 'audio' &&
    candidate.kind !== 'adjustment' &&
    candidate.kind !== 'null';

  for (let targetTrackIndex = 0; targetTrackIndex < trackOrderTopToBottom.length; targetTrackIndex++) {
    const targetTrack = trackOrderTopToBottom[targetTrackIndex];
    if (!visibleTrackIds.has(targetTrack.id)) continue;
    const targets = clips.filter((candidate) =>
      candidate.trackId === targetTrack.id &&
      shouldRenderVisualLayer(candidate, clips) &&
      candidate.trackMatte &&
      candidate.trackMatte !== 'none' &&
      playheadTime >= candidate.start &&
      playheadTime <= candidate.start + candidate.duration
    );
    for (const target of targets) {
      let selectedSource: TimelineClip | undefined;
      if (target.trackMatteSourceId) {
        const linkedSource = clips.find((candidate) =>
          candidate.id === target.trackMatteSourceId &&
          candidate.id !== target.id &&
          visibleTrackIds.has(candidate.trackId) &&
          shouldRenderVisualLayer(candidate, clips) &&
          isMatteRenderable(candidate) &&
          playheadTime >= candidate.start &&
          playheadTime <= candidate.start + candidate.duration
        );
        if (linkedSource) selectedSource = linkedSource;
      } else {
        // Automatic mode keeps the classic nearest-visual-track-above workflow.
        for (let sourceTrackIndex = targetTrackIndex - 1; sourceTrackIndex >= 0; sourceTrackIndex--) {
          const sourceTrack = trackOrderTopToBottom[sourceTrackIndex];
          if (!visibleTrackIds.has(sourceTrack.id)) continue;
          const candidates = clips.filter((candidate) =>
            candidate.trackId === sourceTrack.id &&
            shouldRenderVisualLayer(candidate, clips) &&
            isMatteRenderable(candidate) &&
            playheadTime >= candidate.start &&
            playheadTime <= candidate.start + candidate.duration
          );
          if (candidates.length === 0) continue;
          candidates.sort((a, b) => {
            const overlap = (candidate: TimelineClip) =>
              Math.max(0, Math.min(candidate.start + candidate.duration, target.start + target.duration) -
                Math.max(candidate.start, target.start));
            const overlapDelta = overlap(b) - overlap(a);
            if (Math.abs(overlapDelta) > 0.0001) return overlapDelta;
            return Math.abs(a.start - target.start) - Math.abs(b.start - target.start);
          });
          selectedSource = candidates[0];
          break;
        }
      }
      if (selectedSource) {
        matteSourceByTargetId.set(target.id, selectedSource);
        consumedMatteIds.add(selectedSource.id);
      }
    }
  }

  const drawSingleClipToContext = (
    targetCtx: CanvasRenderingContext2D,
    clip: TimelineClip,
    ignoreBlendMode: boolean = false,
    transitionAlpha: number = 1,
    skipNativeOpenFx: boolean = false
  ): BoundingBox | null => {
    const evaluatedMask = evaluateClipMask(clip, playheadTime);
    const world = resolveWorldTransform(clip, clips, playheadTime);
    let cx = width / 2 + world.x;
    let cy = height / 2 + world.y;
    let effScaleX = world.scale / 100;
    let effScaleY = world.scale / 100;
    let skewX = 0;
    let projection: ReturnType<typeof projectLayerThroughCamera> | null = null;

    if (clip.is3D) {
      projection = projectLayerThroughCamera(
        world,
        activeCamera,
        clips,
        playheadTime,
        width,
        height
      );
      if (!projection.visible) return null;
      cx = projection.screenX;
      cy = projection.screenY;
      effScaleX = projection.perspectiveScale * projection.scaleX;
      effScaleY = projection.perspectiveScale * projection.scaleY;
      skewX = projection.skewX;
    }

    const shading = clip.is3D
      ? computeLightShading(world, activeLights, clips, playheadTime)
      : { brightnessFactor: 1, tintColor: '#ffffff', tintAlpha: 0 };

    const rotRad = projection?.rotationRad ?? (world.rotation * Math.PI) / 180;
    const clipLocalTime = getClipTimelineTime(clip, playheadTime);
  const evaluatedEffects = evaluateEffectStackAtTime(clip.effects, clipLocalTime).filter((effect) =>
    isEffectActiveAtTime(effect, clipLocalTime, clip.duration)
  );

    if (clip.kind === 'null') {
      if (drawGizmo && (clip.id === selectedClipId || showWireframes)) {
        targetCtx.save();
        targetCtx.translate(cx, cy);
        targetCtx.rotate(rotRad);
        targetCtx.strokeStyle = clip.id === selectedClipId ? '#F59E0B' : '#94A3B8';
        targetCtx.lineWidth = 2;
        targetCtx.strokeRect(-45, -45, 90, 90);
        targetCtx.beginPath();
        targetCtx.moveTo(-45, -45);
        targetCtx.lineTo(45, 45);
        targetCtx.moveTo(45, -45);
        targetCtx.lineTo(-45, 45);
        targetCtx.stroke();
        targetCtx.restore();
      }
      return null;
    }

    const ax = world.anchorX ?? 0;
    const ay = world.anchorY ?? 0;
    const layerTexture = getScratchCanvas(mediaCache, `layer-${clip.id}`, width, height);
    const renderCtx = layerTexture.getContext('2d') ?? targetCtx;

    renderCtx.save();
    renderCtx.setTransform(1, 0, 0, 1, 0, 0);
    // Each layer renders independently. Blend mode is applied once when it is composited.
    renderCtx.globalCompositeOperation = 'source-over';
    renderCtx.globalAlpha = clip.is3D
      ? 1
      : Math.max(0, Math.min(1, world.opacity / 100));
    renderCtx.filter = 'none';
    renderCtx.shadowBlur = 0;
    let baseFilter = buildFilterString(
      evaluatedEffects,
      shading.brightnessFactor,
      clip.colorGrade
    );
    let polygonalBokehRadius = 0;
    let polygonalBokehBlades = 0;
    let polygonalBokehRotation = 0;
    // Depth-of-field is evaluated from camera-space depth, not screen-space distance.
    if (projection && activeCamera?.cameraProps?.depthOfField) {
      const camera = activeCamera.cameraProps;
      const focusDistance = Math.max(1, activeCameraView.focusDistance ?? camera.focusDistance ?? 900);
      const aperture = Math.max(0.7, Math.min(32, camera.aperture || 2.8));
      const blurStrength = Math.max(0, camera.dofBlurStrength ?? 1);
      const defocus = Math.min(
        32,
        Math.abs(projection.depthZ - focusDistance) / focusDistance * (2.8 / aperture) * 6 * blurStrength
      );
      if (defocus > 0.25) {
        const iris = camera.irisShape ?? 'circle';
        const bladeCounts = { hexagon: 6, octagon: 8, decagon: 10, dodecagon: 12 } as const;
        if (iris !== 'circle') {
          polygonalBokehRadius = defocus;
          polygonalBokehBlades = bladeCounts[iris];
          polygonalBokehRotation = camera.irisRotation ?? 0;
        } else {
          baseFilter = baseFilter === 'none'
            ? `blur(${defocus.toFixed(2)}px)`
            : `${baseFilter} blur(${defocus.toFixed(2)}px)`;
        }
      }
    }
    // Mask feather is applied to a separate alpha surface below, never to the artwork itself.
    renderCtx.filter = baseFilter;

    const glowFx = evaluatedEffects.find((f) => f.enabled && f.type === 'glow');
    const shadowFx = evaluatedEffects.find((f) => f.enabled && f.type === 'dropshadow');
    if (glowFx) {
      renderCtx.shadowColor = 'rgba(96, 165, 250, 0.8)';
      renderCtx.shadowBlur =
        (glowFx.params.radius ?? 16) * ((glowFx.params.intensity ?? 50) / 50);
    } else if (shadowFx) {
      const op = (shadowFx.params.opacity ?? 70) / 100;
      renderCtx.shadowColor = `rgba(0, 0, 0, ${op})`;
      renderCtx.shadowBlur = shadowFx.params.blur ?? 16;
      renderCtx.shadowOffsetX = (shadowFx.params.distance ?? 10) * 0.5;
      renderCtx.shadowOffsetY = shadowFx.params.distance ?? 10;
    }

    if (clip.is3D) {
      // Render the source layer in its own local plane. Camera projection and
      // world rotation/scale are applied later by the perspective mesh.
      renderCtx.translate(width / 2, height / 2);
    } else {
      renderCtx.translate(cx, cy);
      renderCtx.rotate(rotRad);
      if (skewX !== 0) {
        renderCtx.transform(1, 0, skewX, 1, 0, 0);
      }
      renderCtx.scale(effScaleX, effScaleY);
    }
    if (ax !== 0 || ay !== 0) {
      renderCtx.translate(-ax, -ay);
    }

    const maskTransform = evaluatedMask?.enabled ? renderCtx.getTransform() : null;

    let baseW = width;
    let baseH = height;
    let renderedEditableMesh3D = false;
    const keyingFx = evaluatedEffects.find((f) => f.enabled && (f.type === 'chromakey' || f.type === 'lumakey'));
    const localPlayT = getClipLocalTime(clip, playheadTime);

    if (clip.kind === 'precomp' && clip.precompData && recursionDepth < 6) {
      const nested = clip.precompData;
      baseW = nested.composition.width;
      baseH = nested.composition.height;
      const nestedCanvas = getScratchCanvas(
        mediaCache,
        `precomp-render-${clip.id}`,
        nested.composition.width,
        nested.composition.height
      );
      renderCompositionFrame({
        canvas: nestedCanvas,
        composition: nested.composition,
        tracks: nested.tracks,
        clips: nested.clips,
        playheadTime: Math.max(0, Math.min(nested.composition.duration, localPlayT)),
        selectedClipId: null,
        showSafeMargins: false,
        showTransparencyGrid: false,
        isPlaying,
        mediaCache,
        onMediaLoaded,
        drawGizmo: false,
        activeTool: 'select',
        renderScale: 1,
        quality: renderQuality,
        motionBlurEnabled,
        motionBlurAngle,
        motionBlurSamples,
        recursionDepth: recursionDepth + 1,
      });
      renderCtx.drawImage(nestedCanvas, -baseW / 2, -baseH / 2, baseW, baseH);
    } else if (clip.kind === 'precomp' && clip.precompData) {
      baseW = 360;
      baseH = 200;
      renderCtx.fillStyle = '#1E293B';
      renderCtx.fillRect(-baseW / 2, -baseH / 2, baseW, baseH);
      renderCtx.fillStyle = '#FCA5A5';
      renderCtx.font = '12px sans-serif';
      renderCtx.textAlign = 'center';
      renderCtx.fillText('Nested composition depth limit reached', 0, 0);
    } else if (clip.kind === 'solid' && clip.solidProps) {
      baseW = clip.solidProps.width;
      baseH = clip.solidProps.height;
      renderCtx.fillStyle = clip.solidProps.gradient
        ? createLayerGradient(renderCtx, clip.solidProps.gradient, baseW, baseH)
        : clip.solidProps.color;
      renderCtx.fillRect(-baseW / 2, -baseH / 2, baseW, baseH);
    } else if (clip.kind === 'image' && clip.src) {
      const img = getOrLoadImage(mediaCache, clip.src, onMediaLoaded);
      if (img) {
        const fitMode = composition.fitMode ?? 'contain';
        const mediaSize = getFittedMediaSize(
          img.naturalWidth,
          img.naturalHeight,
          width,
          height,
          fitMode
        );
        if (keyingFx) {
          const keyed = applyKeyingToSource(
            mediaCache,
            img,
            mediaSize.width,
            mediaSize.height,
            keyingFx,
            effectQuality
          );
          const fitted = drawFittedMedia(
            renderCtx,
            keyed,
            mediaSize.width,
            mediaSize.height,
            width,
            height,
            fitMode,
            composition.fitPositionX ?? 50,
            composition.fitPositionY ?? 50
          );
          baseW = fitted.width;
          baseH = fitted.height;
        } else {
          const fitted = drawFittedMedia(
            renderCtx,
            img,
            mediaSize.width,
            mediaSize.height,
            width,
            height,
            fitMode,
            composition.fitPositionX ?? 50,
            composition.fitPositionY ?? 50
          );
          baseW = fitted.width;
          baseH = fitted.height;
        }
      }
    } else if (clip.kind === 'video' && clip.src) {
      const mediaTime = clip.sourceIn + localPlayT;
      const timelineLocalT = Math.max(0, Math.min(clip.duration, playheadTime - clip.start));
      const mediaSpeed = getClipSpeedAtLocalTime(clip, timelineLocalT);
      const video = getOrLoadVideo(
        mediaCache,
        clip.src,
        mediaTime,
        isPlaying,
        onMediaLoaded,
        mediaSpeed,
        Boolean(clip.reversed)
      );
      if (video) {
        const fitMode = composition.fitMode ?? 'contain';
        const mediaSize = getFittedMediaSize(
          video.videoWidth || width,
          video.videoHeight || height,
          width,
          height,
          fitMode
        );
        if (keyingFx) {
          const keyed = applyKeyingToSource(
            mediaCache,
            video,
            mediaSize.width,
            mediaSize.height,
            keyingFx,
            effectQuality
          );
          const fitted = drawFittedMedia(
            renderCtx,
            keyed,
            mediaSize.width,
            mediaSize.height,
            width,
            height,
            fitMode,
            composition.fitPositionX ?? 50,
            composition.fitPositionY ?? 50
          );
          baseW = fitted.width;
          baseH = fitted.height;
        } else {
          const fitted = drawFittedMedia(
            renderCtx,
            video,
            mediaSize.width,
            mediaSize.height,
            width,
            height,
            fitMode,
            composition.fitPositionX ?? 50,
            composition.fitPositionY ?? 50
          );
          baseW = fitted.width;
          baseH = fitted.height;
        }
      }
    } else if (clip.kind === 'text' && clip.textProps) {
      const tp = clip.textProps;
      const localT = localPlayT;
      const sourceText = evaluateTextContentAtTime(tp.text, tp.contentKeyframes, localT);
      const anim = tp.animator ?? 'none';
      let renderText = sourceText;
      let animOffsetX = 0, animOffsetY = 0;
      let animScale = 1, animScaleX = 1, animScaleY = 1, animRotation = 0;
      let animBlur = 0, animTracking = 0, animStrokeWidth = 0;
      let animShadowColor = '';
      let animShadowBlur = 0;
      let animExtrusionDepth = 0;
      let animExtrusionColor = '';
      let animGradientPreset = 0;
      let animRevealMode = 0;
      let characterMode = 0;
      let characterProgress = 1;
      let digitalOverlay = 0;
      let retroOverlay = 0;
      let socialStyle = 0;
      let markerProgress = 0;
      let cursorVisible = false;
      const advancedAnimator = getTextAnimatorDefinition(tp.animator);
      const namedAnimator = advancedAnimator?.id.startsWith('textfx-') ? advancedAnimator : undefined;
      const usesTrue3DText = namedAnimator?.family === 'dimensional';
      const animatorDuration = Math.max(0.12, tp.animatorDuration ?? advancedAnimator?.duration ?? 0.65);
      const animatorStrength = Math.max(0, Math.min(2, (tp.animatorIntensity ?? 100) / 100));
      const activeTextAnimators = (tp.animatorLayers ?? []).filter((layer) => layer.enabled);
      const evaluatedTextAnimators = activeTextAnimators.map((layer) => {
        const properties: Record<string, number | string> = { ...layer.properties };
        Object.keys(layer.properties).forEach((rawProperty) => {
          const property = rawProperty as keyof typeof layer.properties;
          const current = layer.properties[property];
          if (typeof current === 'number') {
            const animated = evaluateTextAnimatorProperty(layer, property as import('../types/editor').TextAnimatorNumericProperty, localT);
            if (animated !== undefined) properties[property] = animated;
          } else if (property === 'fillColor' || property === 'strokeColor') {
            const animated = evaluateTextAnimatorColor(layer, property, localT);
            if (animated !== undefined) properties[property] = animated;
          }
        });
        return {
          layer,
          properties,
          weights: evaluateTextAnimatorWeights(renderText, layer.selector, localT),
        };
      });
      const trimPathEnabled = Boolean(tp.trimPath?.enabled);
      const trimStart = trimPathEnabled
        ? evaluateTextTrimPathValue(tp.trimPath?.keyframes?.start, localT, tp.trimPath?.start ?? 0)
        : 0;
      const trimEnd = trimPathEnabled
        ? evaluateTextTrimPathValue(tp.trimPath?.keyframes?.end, localT, tp.trimPath?.end ?? 100)
        : 100;
      const trimOffset = trimPathEnabled
        ? evaluateTextTrimPathValue(tp.trimPath?.keyframes?.offset, localT, tp.trimPath?.offset ?? 0)
        : 0;
      const progress = Math.max(0, Math.min(1, localT / animatorDuration));
      const eased = 1 - Math.pow(1 - progress, 3);
      const smoothProgress = (value: number) => {
        const t = Math.max(0, Math.min(1, value));
        return t * t * (3 - 2 * t);
      };
      const glyphs = '01#@%&XZ<>[]{}$%';
      if (anim === 'typewriter') {
        const revealDur = Math.min(2.2, Math.max(0.4, clip.duration * 0.45));
        const chars = Math.max(1, Math.floor(Math.min(1, localT / revealDur) * sourceText.length));
        renderText = sourceText.slice(0, chars);
      } else if (anim === 'slide-up') {
        const p = Math.min(1, localT / 0.55);
        animOffsetY = (1 - (1 - Math.pow(1 - p, 3))) * 34;
        renderCtx.globalAlpha *= 1 - Math.pow(1 - p, 3);
      } else if (anim === 'word-pop') {
        const p = Math.min(1, localT / 0.45);
        animScale = 0.78 + 0.22 * (1 - Math.pow(1 - p, 3));
      } else if (anim === 'glitch-decode' && localT < 0.9) {
        const settled = Math.floor((localT / 0.9) * sourceText.length);
        renderText = sourceText.split('').map((ch, idx) =>
          idx <= settled || ch === ' ' ? ch : glyphs[Math.floor((localT * 40 + idx * 7) % glyphs.length)]
        ).join('');
      }

      if (advancedAnimator && !namedAnimator) {
        const amount = advancedAnimator.intensity;
        switch (advancedAnimator.family) {
          case 'fade-rise': animOffsetY = (1 - eased) * 56 * amount; renderCtx.globalAlpha *= eased; break;
          case 'fade-drop': animOffsetY = -(1 - eased) * 56 * amount; renderCtx.globalAlpha *= eased; break;
          case 'scale-pop': animScale = 0.28 + eased * 0.72; renderCtx.globalAlpha *= eased; break;
          case 'rotate-reveal': animRotation = (1 - eased) * 0.35 * amount; animScale = 0.85 + eased * 0.15; renderCtx.globalAlpha *= eased; break;
          case 'tracking-reveal': animTracking = (1 - eased) * 24 * amount; renderCtx.globalAlpha *= eased; break;
          case 'soft-blur': animBlur = (1 - eased) * 18 * amount; renderCtx.globalAlpha *= eased; break;
          case 'wave-in': animOffsetY = (1 - eased) * 38 * amount + Math.sin(localT * 12 + advancedAnimator.variant) * (1 - eased) * 13; renderCtx.globalAlpha *= eased; break;
          case 'bounce-in': {
            const bounce = 1 + Math.sin(progress * Math.PI * 3) * (1 - progress) * 0.16 * amount;
            animScale = Math.max(0.1, eased * bounce); animOffsetY = (1 - eased) * 46 * amount; renderCtx.globalAlpha *= eased; break;
          }
          case 'typewriter': renderText = sourceText.slice(0, Math.max(0, Math.floor(progress * sourceText.length))); break;
          case 'glitch':
            if (progress < 1) {
              const settled = Math.floor(progress * sourceText.length);
              renderText = sourceText.split('').map((ch, idx) => idx < settled || ch === ' ' ? ch : glyphs[(idx * 7 + Math.floor(localT * 36) + advancedAnimator.variant) % glyphs.length]).join('');
            }
            break;
        }
      }

      if (namedAnimator) {
        const v = namedAnimator.variant;
        characterProgress = Math.max(0, Math.min(1, progress));
        switch (namedAnimator.family) {
          case 'entrance': {
            const exitStart = Math.max(animatorDuration, clip.duration - animatorDuration * 0.75);
            const exitProgress = smoothProgress((localT - exitStart) / Math.max(0.001, clip.duration - exitStart));
            switch (v) {
              case 1: renderCtx.globalAlpha *= eased * (1 - exitProgress); break;
              case 2: animOffsetX = -(1 - eased) * width * 0.42 * animatorStrength; renderCtx.globalAlpha *= eased; break;
              case 3: animOffsetX = (1 - eased) * width * 0.42 * animatorStrength; renderCtx.globalAlpha *= eased; break;
              case 4: animOffsetY = (1 - eased) * height * 0.35 * animatorStrength; renderCtx.globalAlpha *= eased; break;
              case 5: animOffsetY = -(1 - eased) * height * 0.35 * animatorStrength; renderCtx.globalAlpha *= eased; break;
              case 6: animScale = Math.max(0.001, eased) * animatorStrength; renderCtx.globalAlpha *= eased; break;
              case 7: animScale = Math.max(0.05, eased * (1 + Math.sin(progress * Math.PI * 3) * (1 - progress) * 0.24 * animatorStrength)); renderCtx.globalAlpha *= eased; break;
              case 8: animScale = Math.max(0.05, eased + Math.sin(progress * Math.PI * 5) * (1 - progress) * 0.18 * animatorStrength); animRotation = (1 - eased) * 0.12; renderCtx.globalAlpha *= eased; break;
              case 9: animScale = 0.45 + 0.55 * eased; renderCtx.globalAlpha *= eased; break;
              case 10: animScale = 1.7 - 0.7 * eased; renderCtx.globalAlpha *= eased; break;
              case 11: animBlur = (1 - eased) * 22 * animatorStrength; renderCtx.globalAlpha *= eased; break;
              case 12: animRevealMode = 1; break;
              case 13: animRevealMode = 2; break;
              case 14: animRevealMode = 3; break;
              case 15: animRevealMode = 4; break;
              case 16: animScaleX = 0.02 + 0.98 * eased; renderCtx.globalAlpha *= eased; break;
              case 17: animScaleY = 0.02 + 0.98 * eased; renderCtx.globalAlpha *= eased; break;
              case 18: animScale = Math.max(0.02, eased); animRotation = (1 - eased) * Math.PI * 1.6; renderCtx.globalAlpha *= eased; break;
              case 19: animRotation = (1 - eased) * Math.PI * 0.9; animOffsetX = -(1 - eased) * 80; renderCtx.globalAlpha *= eased; break;
              case 20: animOffsetX = -(1 - eased) * 160 * animatorStrength; animBlur = (1 - eased) * 10; renderCtx.globalAlpha *= eased; break;
              case 21: animOffsetY = -(1 - eased) * 130 * animatorStrength; animScale = 0.8 + 0.2 * eased + Math.sin(progress * Math.PI * 2) * (1 - progress) * 0.12; renderCtx.globalAlpha *= eased; break;
              case 22: animScale = Math.max(0.03, eased + Math.sin(progress * Math.PI * 4) * (1 - progress) * 0.22 * animatorStrength); renderCtx.globalAlpha *= eased; break;
              case 23: animScaleX = 0.35 + 0.65 * eased + Math.sin(progress * Math.PI) * (1 - progress) * 0.35; animScaleY = 1.35 - 0.35 * eased - Math.sin(progress * Math.PI) * (1 - progress) * 0.25; renderCtx.globalAlpha *= eased; break;
              case 24: animBlur = (1 - eased) * 26; renderCtx.globalAlpha *= eased; break;
              case 25: renderCtx.globalAlpha *= 1 - exitProgress; animBlur = exitProgress * 8; animOffsetY = exitProgress * -18; digitalOverlay = 1; break;
            }
            break;
          }
          case 'character': {
            characterMode = v;
            if (v === 1 || v === 2) {
              renderText = sourceText.slice(0, Math.floor(characterProgress * sourceText.length));
              cursorVisible = v === 2 && Math.floor(localT * 3) % 2 === 0;
              characterMode = 0;
            } else if (v === 3 || v === 4 || v === 14) {
              const settled = Math.floor(characterProgress * sourceText.length);
              renderText = sourceText.split('').map((ch, index) =>
                index < settled || ch === ' ' ? ch : glyphs[(index * 7 + Math.floor(localT * (v === 3 ? 22 : 47))) % glyphs.length]
              ).join('');
              characterMode = 0;
            } else if (v === 19) {
              const cycle = (localT % Math.max(0.5, animatorDuration * 2)) / Math.max(0.5, animatorDuration * 2);
              const amount = cycle < 0.62 ? cycle / 0.62 : 1 - (cycle - 0.62) / 0.38;
              renderText = sourceText.slice(0, Math.max(0, Math.floor(amount * sourceText.length)));
              characterMode = 0;
            } else if (v === 21 || v === 22) {
              animRevealMode = 1;
              animShadowColor = v === 21 ? '#D6B98C' : '#D9A7CF';
              animShadowBlur = v === 21 ? 2 : 5;
              characterMode = 0;
            } else if (v === 23) {
              animShadowColor = '#D2C5A0'; animShadowBlur = 7;
              characterMode = 1;
            } else if (v === 24) {
              markerProgress = characterProgress; characterMode = 0;
            }
            break;
          }
          case 'glitch-digital': {
            digitalOverlay = v;
            if (v === 3 || v === 17) {
              const flicker = 0.72 + 0.28 * Math.abs(Math.sin(localT * (v === 3 ? 17 : 29)));
              renderCtx.globalAlpha *= flicker;
              animShadowColor = v === 3 ? '#16F2B5' : '#00F0D0'; animShadowBlur = 20 * animatorStrength;
            } else if (v === 11) {
              renderCtx.globalAlpha *= Math.floor(localT * 9) % 5 === 0 ? 0.12 : 1;
            } else if (v === 24) {
              animOffsetX = Math.sin(localT * 64) * 3 * animatorStrength;
              animOffsetY = Math.cos(localT * 51) * 2 * animatorStrength;
            } else if (v === 25) {
              animScale = 0.25 + 0.75 * eased; animBlur = (1 - eased) * 12; renderCtx.globalAlpha *= eased;
            }
            break;
          }
          case 'dimensional': {
            animGradientPreset = v;
            animExtrusionDepth = v === 1 ? 32 : v === 10 ? 18 : 12;
            // The animator definition exposes a family-local variant (1–25), not its global ID.
            animExtrusionColor = v === 13 ? '#8B5A13' : v === 12 ? '#64748B' : v === 1 ? '#263548' : '#172554';
            if (v === 3 || v === 6) { animScaleX = 0.05 + 0.95 * eased; animRotation = (1 - eased) * Math.PI * 0.8; renderCtx.globalAlpha *= eased; }
            if (v === 7) { animScale = 1.5 - 0.5 * eased; renderCtx.globalAlpha *= eased; }
            if (v === 8) animBlur = (1 - eased) * 9;
            if (v === 14) { animShadowColor = '#BDEBFF'; animShadowBlur = 12; }
            if (v === 11 || v === 12) { animShadowColor = '#35E8FF'; animShadowBlur = 14; }
            if (v === 15) { animRotation = Math.sin(localT * 9) * 0.06; }
            if (v === 17 || v === 20 || v === 21 || v === 22) characterMode = 7;
            if (v === 18) { animScale = 1.45 - 0.45 * eased; renderCtx.globalAlpha *= eased; }
            if (v === 19) { animRotation = Math.sin(localT * 2.3) * 0.08; }
            if (v === 25) { animShadowColor = '#91F5FF'; animShadowBlur = 18; }
            break;
          }
          case 'glow-light': {
            const palette = ['#FFFFFF','#7DD3FC','#FF4FD8','#32F6FF','#FDE68A','#E0F2FE','#F8FAFC','#A7F3D0'];
            animShadowColor = v === 4 ? '#FF4FD8' : v === 17 ? '#A3FF12' : v === 25 ? '#FFB86B' : palette[(v - 1) % palette.length];
            animShadowBlur = (v === 5 ? 30 : 12 + (v % 7) * 3) * animatorStrength;
            if (v === 6 || v === 7 || v === 21) { animOffsetX = Math.sin(localT * 3) * 8; }
            if (v === 11 || v === 20) renderCtx.globalAlpha *= 0.72 + 0.28 * Math.abs(Math.sin(localT * 13));
            if (v === 13) { animShadowBlur *= 1.8; renderCtx.globalAlpha *= eased; }
            if (v === 22 || v === 23 || v === 24) animGradientPreset = 200 + v;
            digitalOverlay = v === 8 || v === 14 || v === 18 ? 6 : 0;
            break;
          }
          case 'organic': {
            if (v === 1 || v === 5 || v === 7 || v === 14 || v === 15 || v === 20 || v === 21) characterMode = 7;
            if (v === 2 || v === 19) { animShadowColor = '#F97316'; animShadowBlur = 16; animGradientPreset = 300 + v; }
            if (v === 3) { animShadowColor = '#FF6A00'; animShadowBlur = 23; }
            if (v === 4 || v === 11) animBlur = 2 + Math.abs(Math.sin(localT * 3)) * 3;
            if (v === 6 || v === 13) { animScaleX = 1 + Math.sin(localT * 2.7) * 0.06; animScaleY = 1 + Math.cos(localT * 2.4) * 0.04; }
            if (v === 8) { animShadowColor = '#CFFAFE'; animShadowBlur = 18; }
            if (v === 9 || v === 10 || v === 17 || v === 22 || v === 23) { animBlur = (1 - eased) * 13; renderCtx.globalAlpha *= eased; }
            if (v === 12) { animScale = 0.82 + Math.sin(localT * 8) * 0.08; }
            if (v === 16) { animRotation = Math.sin(localT * 2) * 0.035; animOffsetY = Math.sin(localT * 4) * 4; }
            if (v === 24) { animShadowColor = '#65A30D'; animShadowBlur = 18; }
            if (v === 25) { animShadowColor = '#38BDF8'; animShadowBlur = 24; }
            digitalOverlay = v === 2 || v === 3 || v === 8 || v === 10 || v === 19 || v === 23 ? 7 : 0;
            break;
          }
          case 'retro': {
            retroOverlay = v;
            if (v === 1 || v === 24 || v === 25) animGradientPreset = 400 + v;
            if (v === 1 || v === 14) { animShadowColor = '#F472B6'; animShadowBlur = 18; }
            if (v === 5 || v === 20 || v === 21) animStrokeWidth = 2;
            if (v === 7 || v === 11 || v === 15) animShadowColor = '#A16207';
            if (v === 8) animBlur = 0.35;
            if (v === 12 || v === 3 || v === 18) digitalOverlay = 8;
            break;
          }
          case 'social': {
            socialStyle = v;
            if (v === 1 || v === 3 || v === 4 || v === 5 || v === 13 || v === 15) {
              animScale = v === 1 ? 1.08 : 0.78 + 0.22 * eased;
              animOffsetY = (1 - eased) * 16;
              renderCtx.globalAlpha *= eased;
            }
            if (v === 2 || v === 18 || v === 19) markerProgress = characterProgress;
            if (v === 7 || v === 17) animOffsetX = -((localT * 85) % (width * 0.6));
            if (v === 9) { animShadowColor = '#C4F1FF'; animShadowBlur = 16; }
            if (v === 10) { animShadowColor = '#64748B'; animShadowBlur = 5; }
            if (v === 12) { const typed = Math.floor(characterProgress * sourceText.length); renderText = sourceText.slice(0, typed); cursorVisible = true; }
            if (v === 14) animScale = 1 + Math.sin(localT * 6) * 0.035;
            if (v === 20) animGradientPreset = 500;
            if (v === 21) characterMode = 7;
            if (v === 23) socialStyle = 23;
            if (v === 24 || v === 25) animShadowColor = '#38BDF8';
            break;
          }
        }
      }

      if (namedAnimator) {
        animScale = 1 + (animScale - 1) * animatorStrength;
        animScaleX = 1 + (animScaleX - 1) * animatorStrength;
        animScaleY = 1 + (animScaleY - 1) * animatorStrength;
        animOffsetX *= animatorStrength;
        animOffsetY *= animatorStrength;
        animRotation *= animatorStrength;
        animBlur *= animatorStrength;
        animTracking *= animatorStrength;
        animShadowBlur *= animatorStrength;
        animExtrusionDepth *= animatorStrength;
      }
      if (usesTrue3DText) {
        // These dimensional presets are rendered as actual Three.js geometry/camera moves below.
        // Disable the old flat Canvas transform so the rasterised 3D scene is not double-animated.
        animOffsetX = 0; animOffsetY = 0;
        animScale = 1; animScaleX = 1; animScaleY = 1; animRotation = 0;
        animBlur = 0; animTracking = 0; animShadowBlur = 0;
        animExtrusionDepth = 0; animRevealMode = 0; characterMode = 0;
        animGradientPreset = 0;
      }

      const fontStylePrefix = tp.fontStyle === 'italic' ? 'italic ' : '';
      renderCtx.font = [fontStylePrefix, tp.fontWeight, tp.fontSize + 'px', '"' + (tp.fontFamily ?? 'Plus Jakarta Sans') + '", sans-serif'].filter(Boolean).join(' ');
      renderCtx.textAlign = tp.align === 'justify' ? 'left' : tp.align;
      renderCtx.textBaseline = 'middle';
      if ('letterSpacing' in renderCtx) {
        (renderCtx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = String(tp.letterSpacing + animTracking) + 'px';
      }
      const textLines = renderText.split(/\r?\n/);
      const leadingPx = Math.max(1, Math.min(1200, tp.lineHeight ?? tp.fontSize * 1.22));
      const textPadding = Math.max(0, Math.min(500, tp.backgroundPadding ?? 16));
      const baselineShiftPx = Math.max(-1000, Math.min(1000, tp.baselineShift ?? 0));
      const widestLine = Math.max(0, ...textLines.map((line) => renderCtx.measureText(line).width));
      baseW = Math.max(120, widestLine + textPadding * 2);
      const safePathRadius = Math.max(80, Math.min(1200, tp.textPathRadius ?? 360));
      const safeWaveAmplitude = Math.max(0, Math.min(240, tp.textPathAmplitude ?? 24));
      const pathSagitta = tp.textPathMode === 'arc-up' || tp.textPathMode === 'arc-down'
        ? safePathRadius * (1 - Math.cos(Math.min(1.45, widestLine / (2 * safePathRadius))))
        : tp.textPathMode === 'wave' ? safeWaveAmplitude * 2 : 0;
      baseH = Math.max(48, textLines.length * leadingPx + textPadding * 2 + pathSagitta);

      renderCtx.save();
      renderCtx.translate(animOffsetX, animOffsetY);
      renderCtx.rotate(animRotation);
      renderCtx.scale(animScale * animScaleX, animScale * animScaleY);
      if (animBlur > 0) renderCtx.filter = 'blur(' + animBlur.toFixed(1) + 'px)';
      const drawTextLines = (targetCtx: CanvasRenderingContext2D, mode: 'fill' | 'stroke', offsetX = 0, offsetY = 0) => {
        const innerWidth = Math.max(1, baseW - textPadding * 2);
        textLines.forEach((line, index) => {
          const y = (index - (textLines.length - 1) / 2) * leadingPx - baselineShiftPx + offsetY;
          const justifyLine = tp.align === 'justify' && index < textLines.length - 1;
          if (tp.textPathMode && tp.textPathMode !== 'none' && !justifyLine) {
            const characters = Array.from(line);
            const previousTextAlign = targetCtx.textAlign;
            targetCtx.textAlign = 'center';
            const advances = characters.map((character) => Math.max(0, targetCtx.measureText(character).width + tp.letterSpacing));
            const lineWidth = Math.max(0, advances.reduce((sum, value) => sum + value, 0) - tp.letterSpacing);
            let cursor = -lineWidth / 2;
            const radius = Math.max(80, Math.min(1200, tp.textPathRadius ?? 360));
            const amplitude = Math.max(0, Math.min(240, tp.textPathAmplitude ?? 24));
            const maxAngle = Math.min(1.45, lineWidth / (2 * radius));
            const sagitta = radius * (1 - Math.cos(maxAngle));
            characters.forEach((character, characterIndex) => {
              const advance = advances[characterIndex] ?? tp.fontSize * 0.5;
              const centerX = cursor + advance / 2;
              const firstMargin = Math.max(-lineWidth, Math.min(lineWidth, tp.textPathFirstMargin ?? 0));
              const lastMargin = Math.max(-lineWidth, Math.min(lineWidth, tp.textPathLastMargin ?? 0));
              const usableLineWidth = Math.max(1, lineWidth - firstMargin - lastMargin);
              const pathDistance = ((centerX + lineWidth / 2) / Math.max(1, lineWidth)) * usableLineWidth + firstMargin;
              const pathCenterX = pathDistance - lineWidth / 2;
              let pathX = tp.textPathMode === 'custom' ? centerX : pathCenterX;
              let pathY = y;
              let rotation = 0;
              if (tp.textPathMode === 'custom' && tp.textPathData?.trim()) {
                try {
                  const signature = tp.textPathData.trim();
                  let cachedPath = mediaCache.textPathCaches.get(clip.id);
                  if (!cachedPath || cachedPath.signature !== signature) {
                    const svgPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
                    svgPath.setAttribute('d', signature);
                    const pathLength = svgPath.getTotalLength();
                    if (!Number.isFinite(pathLength) || pathLength <= 0 || pathLength > 100000) {
                      throw new Error('Custom text path is empty or exceeds its safe length.');
                    }
                    cachedPath = {
                      signature,
                      path: svgPath,
                      length: pathLength,
                      midpoint: svgPath.getPointAtLength(pathLength / 2),
                    };
                    mediaCache.textPathCaches.set(clip.id, cachedPath);
                  }
                  const fraction = Math.max(0, Math.min(1, 0.5 + centerX / Math.max(1, lineWidth)));
                  const firstMargin = Math.max(-cachedPath.length, Math.min(cachedPath.length, tp.textPathFirstMargin ?? 0));
                  const lastMargin = Math.max(-cachedPath.length, Math.min(cachedPath.length, tp.textPathLastMargin ?? 0));
                  const usablePathLength = Math.max(1, cachedPath.length - firstMargin - lastMargin);
                  const distance = Math.max(0, Math.min(cachedPath.length, firstMargin + fraction * usablePathLength));
                  const point = cachedPath.path.getPointAtLength(distance);
                  const tangentStep = Math.max(0.5, Math.min(2, cachedPath.length * 0.001));
                  const before = cachedPath.path.getPointAtLength(Math.max(0, distance - tangentStep));
                  const after = cachedPath.path.getPointAtLength(Math.min(cachedPath.length, distance + tangentStep));
                  const pathScale = lineWidth / cachedPath.length;
                  pathX = (point.x - cachedPath.midpoint.x) * pathScale;
                  pathY += (point.y - cachedPath.midpoint.y) * pathScale;
                  rotation = Math.atan2(after.y - before.y, after.x - before.x);
                } catch {
                  // Invalid SVG path data falls back to the straight baseline instead of breaking preview/render.
                  mediaCache.textPathCaches.delete(clip.id);
                }
              } else if (tp.textPathMode === 'arc-up' || tp.textPathMode === 'arc-down') {
                const angle = pathCenterX / radius;
                const direction = tp.textPathMode === 'arc-up' ? 1 : -1;
                pathY += direction * (radius * (1 - Math.cos(angle)) - sagitta / 2);
                rotation = direction * angle;
              } else if (tp.textPathMode === 'wave') {
                const wavelength = Math.max(80, Math.min(1600, tp.textPathRadius ?? 360));
                const phase = (pathCenterX / wavelength) * Math.PI * 2;
                pathY += Math.sin(phase) * amplitude;
                rotation = Math.atan2(amplitude * Math.PI * 2 * Math.cos(phase), wavelength);
              }
              targetCtx.save();
              targetCtx.translate(pathX + offsetX, pathY);
              targetCtx.rotate(rotation);
              if (mode === 'stroke') targetCtx.strokeText(character, 0, 0);
              else targetCtx.fillText(character, 0, 0);
              targetCtx.restore();
              cursor += advance;
            });
            targetCtx.textAlign = previousTextAlign;
            return;
          }
          if (justifyLine) {
            const words = line.trim().split(/\s+/).filter(Boolean);
            if (words.length > 1) {
              const widths = words.map((word) => targetCtx.measureText(word).width);
              const gap = Math.max(0, (innerWidth - widths.reduce((sum, width) => sum + width, 0)) / (words.length - 1));
              let cursorX = -baseW / 2 + textPadding + offsetX;
              targetCtx.textAlign = 'left';
              words.forEach((word, wordIndex) => {
                if (mode === 'stroke') targetCtx.strokeText(word, cursorX, y);
                else targetCtx.fillText(word, cursorX, y);
                cursorX += widths[wordIndex] + gap;
              });
              return;
            }
          }
          const lineAlign = tp.align === 'justify' ? 'left' : tp.align;
          targetCtx.textAlign = lineAlign;
          const x = lineAlign === 'left' ? -baseW / 2 + textPadding + offsetX
            : lineAlign === 'right' ? baseW / 2 - textPadding + offsetX : offsetX;
          if (mode === 'stroke') targetCtx.strokeText(line, x, y);
          else targetCtx.fillText(line, x, y);
        });
      };
      if (animRevealMode === 1 || animRevealMode === 2 || animRevealMode === 3 || animRevealMode === 4) {
        const reveal = animRevealMode === 1 ? eased : characterProgress;
        renderCtx.beginPath();
        if (animRevealMode === 1) {
          renderCtx.rect(-baseW / 2, -baseH / 2, baseW * reveal, baseH);
        } else if (animRevealMode === 2) {
          const half = baseW * 0.5 * reveal;
          renderCtx.rect(-half, -baseH / 2, half * 2, baseH);
        } else if (animRevealMode === 3) {
          renderCtx.rect(-baseW / 2, -baseH / 2, baseW * reveal, baseH * reveal);
        } else {
          const half = baseW * 0.5 * reveal;
          renderCtx.rect(-half, -baseH / 2, half, baseH);
          renderCtx.rect(0, -baseH / 2, half, baseH);
        }
        renderCtx.clip();
      }

      if (tp.backgroundEnabled !== false && (tp.backgroundColor || tp.backgroundGradient || socialStyle > 0)) {
        let bg = tp.backgroundColor ?? 'rgba(30, 41, 59, .86)';
        if (socialStyle === 9) bg = 'rgba(175, 225, 255, .30)';
        if (socialStyle === 10) bg = 'rgba(100, 116, 139, .18)';
        if (socialStyle === 11) bg = 'rgba(30, 41, 59, .94)';
        if (socialStyle === 13) bg = 'rgba(37, 99, 235, .92)';
        if (socialStyle === 4) bg = 'rgba(15, 23, 42, .92)';
        renderCtx.fillStyle = tp.backgroundGradient
          ? createLayerGradient(renderCtx, tp.backgroundGradient, baseW, baseH)
          : bg;
        const rx = -baseW / 2;
        renderCtx.beginPath();
        const radius = Math.max(0, Math.min(200, tp.backgroundRadius ?? (socialStyle === 11 ? 18 : 6)));
        renderCtx.roundRect(rx, -baseH / 2, baseW, baseH, radius);
        renderCtx.fill();
        if (socialStyle === 9 || socialStyle === 10) {
          renderCtx.strokeStyle = 'rgba(255,255,255,.5)';
          renderCtx.lineWidth = 1;
          renderCtx.stroke();
        }
      }
      if (markerProgress > 0) {
        renderCtx.save();
        renderCtx.globalAlpha = 0.42;
        renderCtx.fillStyle = '#FDE047';
        const rx = tp.align === 'left' ? -baseW / 2 : tp.align === 'right' ? -baseW / 2 : -baseW / 2;
        renderCtx.fillRect(rx, -tp.fontSize * 0.52, baseW * markerProgress, tp.fontSize * 1.05);
        renderCtx.restore();
      }

      let fillStyle: string | CanvasGradient = tp.fillGradient
        ? createLayerGradient(renderCtx, tp.fillGradient, baseW, baseH)
        : tp.color;
      if (animGradientPreset) {
        const gradient = renderCtx.createLinearGradient(-baseW / 2, -baseH / 2, baseW / 2, baseH / 2);
        if (animGradientPreset === 500) {
          gradient.addColorStop(0, '#22D3EE'); gradient.addColorStop(0.5, '#A78BFA'); gradient.addColorStop(1, '#F472B6');
        } else if (animGradientPreset >= 400) {
          gradient.addColorStop(0, '#F472B6'); gradient.addColorStop(0.5, '#38BDF8'); gradient.addColorStop(1, '#A78BFA');
        } else if (animGradientPreset >= 300) {
          gradient.addColorStop(0, '#FDE68A'); gradient.addColorStop(0.48, '#F97316'); gradient.addColorStop(1, '#991B1B');
        } else if (animGradientPreset >= 200) {
          gradient.addColorStop(0, '#FDE68A'); gradient.addColorStop(0.35, '#FB7185'); gradient.addColorStop(0.7, '#67E8F9'); gradient.addColorStop(1, '#A78BFA');
        } else if (animGradientPreset === 13) {
          gradient.addColorStop(0, '#FFF1A8'); gradient.addColorStop(0.5, '#D69E36'); gradient.addColorStop(1, '#6B3F13');
        } else {
          gradient.addColorStop(0, '#E2E8F0'); gradient.addColorStop(0.28, '#64748B'); gradient.addColorStop(0.52, '#FFFFFF'); gradient.addColorStop(0.8, '#475569'); gradient.addColorStop(1, '#CBD5E1');
        }
        fillStyle = gradient;
      }

      const extrusionDepth = Math.max(0, Math.min(2000, clip.is3D ? (tp.extrusionDepth ?? 24) : animExtrusionDepth));
      const extrusionAngle = (tp.extrusionAngle ?? 60) * Math.PI / 180;
      if (extrusionDepth > 0) {
        const steps = Math.min(72, Math.max(1, Math.ceil(extrusionDepth / 8)));
        renderCtx.fillStyle = animExtrusionColor || tp.extrusionColor || '#334155';
        renderCtx.shadowBlur = 0;
        for (let step = steps; step >= 1; step--) {
          const amount = extrusionDepth * (step / steps);
          drawTextLines(renderCtx, 'fill', amount * Math.cos(extrusionAngle), amount * Math.sin(extrusionAngle));
        }
      }

      if (digitalOverlay === 1 || digitalOverlay === 14) {
        renderCtx.save();
        renderCtx.globalAlpha *= 0.55;
        renderCtx.fillStyle = '#FF315C';
        renderCtx.fillText(renderText, -2 * animatorStrength, 0);
        renderCtx.fillStyle = '#39E7FF';
        renderCtx.fillText(renderText, 2 * animatorStrength, 0);
        renderCtx.restore();
      } else if (digitalOverlay === 5 || digitalOverlay === 15 || digitalOverlay === 22) {
        renderCtx.save();
        const bands = 7;
        for (let band = 0; band < bands; band++) {
          const y = -baseH / 2 + (band / bands) * baseH;
          const bandHeight = baseH / bands;
          renderCtx.save();
          renderCtx.beginPath(); renderCtx.rect(-baseW / 2, y, baseW, bandHeight); renderCtx.clip();
          renderCtx.globalAlpha = 0.7;
          renderCtx.translate(Math.sin(localT * 35 + band * 4) * (digitalOverlay === 22 ? 9 : 5), 0);
          renderCtx.fillStyle = '#D9F99D';
          renderCtx.fillText(renderText, 0, 0);
          renderCtx.restore();
        }
        renderCtx.restore();
      }

      const outlineWidth = Math.max(0, Math.min(24, (tp.strokeWidth ?? 0) + animStrokeWidth));
      if (trimPathEnabled && tp.trimPath) {
        const signature = [
          renderText, tp.fontFamily ?? 'Plus Jakarta Sans', tp.fontWeight, tp.fontStyle ?? 'normal',
          tp.fontSize, tp.letterSpacing + animTracking, tp.align, leadingPx, baselineShiftPx,
          tp.textPathMode ?? 'none', tp.textPathData ?? '', tp.textPathRadius ?? 0, tp.textPathAmplitude ?? 0,
          tp.textPathFirstMargin ?? 0, tp.textPathLastMargin ?? 0, baseW, baseH,
        ].join('|');
        let outline = mediaCache.textOutlineCaches.get(clip.id);
        if (!outline || outline.signature !== signature) {
          try {
          const outlineScale = Math.max(0.5, Math.min(3, 2048 / Math.max(1, baseW, baseH)));
          const outlineCanvas = document.createElement('canvas');
          outlineCanvas.width = Math.max(1, Math.ceil(baseW * outlineScale));
          outlineCanvas.height = Math.max(1, Math.ceil(baseH * outlineScale));
          const outlineCtx = outlineCanvas.getContext('2d', { willReadFrequently: true });
          if (outlineCtx) {
            outlineCtx.clearRect(0, 0, outlineCanvas.width, outlineCanvas.height);
            outlineCtx.font = renderCtx.font;
            outlineCtx.textAlign = tp.align === 'justify' ? 'left' : tp.align;
            outlineCtx.textBaseline = 'middle';
            if ('letterSpacing' in outlineCtx) {
              (outlineCtx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = String(tp.letterSpacing + animTracking) + 'px';
            }
            outlineCtx.save();
            outlineCtx.translate(outlineCanvas.width / 2, outlineCanvas.height / 2);
            outlineCtx.scale(outlineScale, outlineScale);
            outlineCtx.fillStyle = '#FFFFFF';
            outlineCtx.globalAlpha = 1;
            outlineCtx.shadowColor = 'rgba(0,0,0,0)';
            outlineCtx.shadowBlur = 0;
            outlineCtx.filter = 'none';
            drawTextLines(outlineCtx, 'fill');
            outlineCtx.restore();
            const pixels = outlineCtx.getImageData(0, 0, outlineCanvas.width, outlineCanvas.height).data;
            const alpha = new Uint8Array(outlineCanvas.width * outlineCanvas.height);
            for (let index = 0; index < alpha.length; index += 1) alpha[index] = pixels[index * 4 + 3];
            const contours = traceAlphaContours(alpha, outlineCanvas.width, outlineCanvas.height, 112).map((contour) => ({
              length: contour.length / outlineScale,
              points: contour.points.map((point) => ({
                x: (point.x - outlineCanvas.width / 2) / outlineScale,
                y: (point.y - outlineCanvas.height / 2) / outlineScale,
              })),
            }));
            outline = {
              signature,
              contours,
              totalLength: contours.reduce((sum, contour) => sum + contour.length, 0),
              scale: outlineScale,
            };
            mediaCache.textOutlineCaches.set(clip.id, outline);
            while (mediaCache.textOutlineCaches.size > 12) {
              const oldestClipId = mediaCache.textOutlineCaches.keys().next().value;
              if (!oldestClipId || oldestClipId === clip.id) break;
              mediaCache.textOutlineCaches.delete(oldestClipId);
            }
          }
          } catch {
            outline = undefined;
            mediaCache.textOutlineCaches.delete(clip.id);
          }
        }
        renderCtx.save();
        renderCtx.lineJoin = 'round';
        renderCtx.lineCap = 'round';
        renderCtx.lineWidth = Math.max(0.1, Math.min(48, tp.trimPath.strokeWidth));
        renderCtx.strokeStyle = tp.trimPath.strokeColor;
        if (outline && outline.totalLength > 0) {
          const intervals = normalizeTrimIntervals(trimStart, trimEnd, trimOffset)
            .map(([start, end]) => [start / 100 * outline!.totalLength, end / 100 * outline!.totalLength] as [number, number]);
          renderCtx.beginPath();
          let contourOffset = 0;
          for (const contour of outline.contours) {
            const points = contour.points;
            for (let pointIndex = 1; pointIndex < points.length; pointIndex += 1) {
              const first = points[pointIndex - 1];
              const second = points[pointIndex];
              const segmentLength = Math.hypot(second.x - first.x, second.y - first.y);
              if (segmentLength <= 0.0001) continue;
              const segmentStart = contourOffset;
              const segmentEnd = contourOffset + segmentLength;
              for (const [rangeStart, rangeEnd] of intervals) {
                const visibleStart = Math.max(segmentStart, rangeStart);
                const visibleEnd = Math.min(segmentEnd, rangeEnd);
                if (visibleEnd <= visibleStart) continue;
                const t0 = (visibleStart - segmentStart) / segmentLength;
                const t1 = (visibleEnd - segmentStart) / segmentLength;
                renderCtx.moveTo(first.x + (second.x - first.x) * t0, first.y + (second.y - first.y) * t0);
                renderCtx.lineTo(first.x + (second.x - first.x) * t1, first.y + (second.y - first.y) * t1);
              }
              contourOffset = segmentEnd;
            }
          }
          renderCtx.stroke();
        } else {
          drawTextLines(renderCtx, 'stroke');
        }
        renderCtx.restore();
      } else if (tp.strokeEnabled !== false && (outlineWidth > 0 || digitalOverlay === 19)) {
        renderCtx.lineJoin = 'round';
        renderCtx.lineWidth = outlineWidth > 0 ? outlineWidth : 1.5;
        renderCtx.strokeStyle = digitalOverlay === 19 ? '#38BDF8' : tp.strokeGradient
          ? createLayerGradient(renderCtx, tp.strokeGradient, baseW, baseH)
          : (tp.strokeColor ?? '#0F172A');
        drawTextLines(renderCtx, 'stroke');
      }

      const textBevelSize = clip.is3D ? Math.max(0, Math.min(24, tp.bevelSize ?? 0)) : 0;
      if (textBevelSize > 0) {
        const bevelPasses = Math.max(1, Math.min(8, Math.round(tp.bevelSegments ?? 3)));
        for (let pass = bevelPasses; pass >= 1; pass--) {
          renderCtx.save();
          renderCtx.globalAlpha *= 0.12 + (pass / bevelPasses) * 0.24;
          renderCtx.lineJoin = 'round';
          renderCtx.lineWidth = Math.max(0.5, textBevelSize * 2 * (pass / bevelPasses));
          renderCtx.strokeStyle = tp.bevelColor ?? '#F8FAFC';
          drawTextLines(renderCtx, 'stroke', -Math.cos(extrusionAngle) * textBevelSize * 0.25, -Math.sin(extrusionAngle) * textBevelSize * 0.25);
          renderCtx.restore();
        }
      }

      const userShadowActive = Boolean(tp.shadowEnabled) && (tp.shadowOpacity ?? 70) > 0;
      const requestedShadowColor = tp.shadowColor ?? '#000000';
      const shadowAlpha = Math.max(0, Math.min(100, tp.shadowOpacity ?? 70)) / 100;
      const hexShadow = requestedShadowColor.match(/^#([0-9a-f]{6})$/i);
      const shortHexShadow = requestedShadowColor.match(/^#([0-9a-f]{3})$/i);
      const rgbShadow = requestedShadowColor.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
      const resolvedShadowColor = hexShadow
        ? 'rgba(' + parseInt(hexShadow[1].slice(0, 2), 16) + ', ' + parseInt(hexShadow[1].slice(2, 4), 16) + ', ' + parseInt(hexShadow[1].slice(4, 6), 16) + ', ' + shadowAlpha + ')'
        : shortHexShadow
          ? 'rgba(' + parseInt(shortHexShadow[1][0] + shortHexShadow[1][0], 16) + ', ' + parseInt(shortHexShadow[1][1] + shortHexShadow[1][1], 16) + ', ' + parseInt(shortHexShadow[1][2] + shortHexShadow[1][2], 16) + ', ' + shadowAlpha + ')'
          : rgbShadow
            ? 'rgba(' + rgbShadow[1] + ', ' + rgbShadow[2] + ', ' + rgbShadow[3] + ', ' + shadowAlpha + ')'
            : requestedShadowColor;
      const shadowAngleRadians = (tp.shadowAngle ?? 45) * Math.PI / 180;
      const shadowDistance = Math.max(0, Math.min(1000, tp.shadowDistance ?? 6));
      renderCtx.shadowColor = userShadowActive ? resolvedShadowColor : (animShadowColor || 'rgba(0,0,0,0)');
      renderCtx.shadowBlur = userShadowActive ? Math.max(0, Math.min(500, tp.shadowBlur ?? 12)) : animShadowBlur;
      renderCtx.shadowOffsetX = userShadowActive ? Math.cos(shadowAngleRadians) * shadowDistance : 0;
      renderCtx.shadowOffsetY = userShadowActive ? Math.sin(shadowAngleRadians) * shadowDistance : 0;
      renderCtx.fillStyle = fillStyle;
      const useCharacterDrawing = characterMode >= 5 || evaluatedTextAnimators.length > 0;
      if (useCharacterDrawing) {
        const lines = renderText.split('\n');
        const lineHeight = leadingPx;
        const allGlyphCount = Math.max(1, [...renderText].filter((character) => character !== '\n').length);
        let glyphIndex = 0;
        renderCtx.textAlign = 'center';
        for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
          const chars = [...lines[lineIndex]];
          const widths = chars.map((character) => renderCtx.measureText(character).width + tp.letterSpacing);
          const lineWidth = widths.reduce((sum, value) => sum + value, 0);
          let x = tp.align === 'left' || tp.align === 'justify'
            ? -baseW / 2 + textPadding
            : tp.align === 'right' ? baseW / 2 - textPadding - lineWidth : -lineWidth / 2;
          for (let charIndex = 0; charIndex < chars.length; charIndex++) {
            let character = chars[charIndex];
            const widthOfCharacter = Math.max(1, widths[charIndex] - tp.letterSpacing);
            const wordIndex = lines[lineIndex].slice(0, charIndex).trim().split(/\s+/).filter(Boolean).length;
            const stagger = characterMode === 5 ? wordIndex / Math.max(1, lines[lineIndex].split(/\s+/).length) * 0.5 : characterMode === 6 ? lineIndex * 0.2 : glyphIndex / allGlyphCount * 0.55;
            const local = smoothProgress((characterProgress - stagger) / (characterMode === 6 ? 0.35 : 0.4));
            let gx = x + widthOfCharacter / 2;
            let gy = (lineIndex - (lines.length - 1) / 2) * lineHeight - baselineShiftPx;
            let rotation = 0, scaleX = 1, scaleY = 1, alpha = 1;
            let skew = 0, anchorX = 0, anchorY = 0, tracking = 0, lineSpacing = 0, glyphBlur = 0;
            let glyphFillColor: string | CanvasGradient = fillStyle;
            let customFillColor = false;
            let customStrokeColor = false;
            let glyphStrokeColor = tp.strokeColor ?? '#0F172A';
            let glyphStrokeWidth = outlineWidth;
            if (characterMode === 7) gy += Math.sin(localT * 6 + glyphIndex * 0.62) * tp.fontSize * 0.16 * animatorStrength;
            if (characterMode === 8) gy += Math.sin(localT * 8 + glyphIndex * 0.7) * (1 - local) * tp.fontSize * 0.18;
            if (characterMode === 9) gy -= (1 - local) * 44 * animatorStrength;
            if (characterMode === 10) { rotation = (1 - local) * Math.PI * 2; scaleX = Math.max(0.02, local); }
            if (characterMode === 11) gx += charIndex * (1 - local) * 14 * animatorStrength;
            if (characterMode === 12) gx -= charIndex * (1 - local) * 10 * animatorStrength;
            if (characterMode === 13) rotation = (1 - local) * (charIndex % 2 === 0 ? -1 : 1) * 1.3;
            if (characterMode === 15) { gy += (glyphIndex % 2 === 0 ? -1 : 1) * (1 - local) * 24; }
            if (characterMode === 16) alpha = local;
            if (characterMode === 17) { scaleX = 0.2 + 0.8 * local; scaleY = 1 + Math.sin(local * Math.PI) * 0.65; }
            if (characterMode === 18) scaleX = Math.max(0.02, local);
            if (characterMode === 20) { /* deterministic per-character palette below */ }
            if (characterMode === 25) { const beat = 0.5 + 0.5 * Math.sin(localT * 9 - glyphIndex * 0.45); gy -= beat * tp.fontSize * 0.12; scaleY = 0.92 + beat * 0.2; }

            for (const animator of evaluatedTextAnimators) {
              const weight = animator.weights[glyphIndex] ?? 0;
              if (weight <= 0) continue;
              const props = animator.properties;
              const read = (name: string): number | undefined => typeof props[name] === 'number' ? props[name] as number : undefined;
              const xOffset = read('positionX'); if (xOffset !== undefined) gx += xOffset * weight;
              const yOffset = read('positionY'); if (yOffset !== undefined) gy += yOffset * weight;
              const targetScale = read('scale'); if (targetScale !== undefined) {
                const factor = 1 + (targetScale / 100 - 1) * weight;
                scaleX *= factor; scaleY *= factor;
              }
              const rotate = read('rotation'); if (rotate !== undefined) rotation += rotate * Math.PI / 180 * weight;
              const skewValue = read('skew'); if (skewValue !== undefined) skew += skewValue * Math.PI / 180 * weight;
              const opacityValue = read('opacity'); if (opacityValue !== undefined) alpha *= 1 + (opacityValue / 100 - 1) * weight;
              const trackingValue = read('tracking'); if (trackingValue !== undefined) tracking += trackingValue * weight;
              const spacingValue = read('lineSpacing'); if (spacingValue !== undefined) lineSpacing += spacingValue * lineIndex * weight;
              const blurValue = read('blur'); if (blurValue !== undefined) glyphBlur = Math.max(glyphBlur, blurValue * weight);
              const anchorXValue = read('anchorX'); if (anchorXValue !== undefined) anchorX += anchorXValue * weight;
              const anchorYValue = read('anchorY'); if (anchorYValue !== undefined) anchorY += anchorYValue * weight;
              const strokeWidthValue = read('strokeWidth'); if (strokeWidthValue !== undefined) glyphStrokeWidth = Math.max(0, glyphStrokeWidth + strokeWidthValue * weight);
              if (typeof props.fillColor === 'string') {
                const baseColor = typeof glyphFillColor === 'string' ? glyphFillColor : tp.color;
                glyphFillColor = mixTextColor(baseColor, props.fillColor, weight);
                customFillColor = true;
              }
              if (typeof props.strokeColor === 'string') {
                glyphStrokeColor = mixTextColor(glyphStrokeColor, props.strokeColor, weight);
                customStrokeColor = true;
              }
              const offsetValue = read('characterOffset'); if (offsetValue !== undefined) {
                const code = character.codePointAt(0) ?? 32;
                character = String.fromCodePoint(Math.max(32, Math.min(0x10FFFF, code + Math.round(offsetValue * weight))));
              }
              const characterValue = read('characterValue'); if (characterValue !== undefined && weight >= 0.5) {
                character = String.fromCodePoint(Math.max(32, Math.min(0x10FFFF, Math.round(characterValue))));
              }
            }
            gy += lineSpacing;
            renderCtx.save();
            renderCtx.globalAlpha *= alpha * (characterMode === 5 || characterMode === 6 ? local : Math.max(0, local));
            renderCtx.translate(gx, gy);
            renderCtx.translate(anchorX, anchorY);
            renderCtx.rotate(rotation);
            if (Math.abs(skew) > 0.0001) renderCtx.transform(1, 0, Math.tan(skew), 1, 0, 0);
            renderCtx.scale(scaleX, scaleY);
            renderCtx.translate(-anchorX, -anchorY);
            const totalGlyphBlur = animBlur + glyphBlur;
            renderCtx.filter = totalGlyphBlur > 0 ? 'blur(' + Math.min(80, totalGlyphBlur).toFixed(2) + 'px)' : 'none';
            if (characterMode === 20) { glyphFillColor = `hsl(${(glyphIndex * 47 + Math.floor(localT * 120)) % 360} 94% 64%)`; customFillColor = true; }
            if (customFillColor) renderCtx.fillStyle = glyphFillColor;
            renderCtx.fillText(character, 0, 0);
            if (glyphStrokeWidth > 0 && (tp.strokeEnabled !== false || evaluatedTextAnimators.some((item) => typeof item.properties.strokeWidth === 'number' || typeof item.properties.strokeColor === 'string'))) {
              renderCtx.lineJoin = 'round';
              renderCtx.lineWidth = Math.min(48, glyphStrokeWidth);
              if (customStrokeColor) renderCtx.strokeStyle = glyphStrokeColor;
              renderCtx.strokeText(character, 0, 0);
            }
            renderCtx.restore();
            x += widths[charIndex] + tracking;
            glyphIndex++;
          }
        }
        renderCtx.textAlign = tp.align === 'justify' ? 'left' : tp.align;
      } else {
        drawTextLines(renderCtx, 'fill');
      }

      renderCtx.shadowColor = 'rgba(0,0,0,0)';
      renderCtx.shadowBlur = 0;
      renderCtx.shadowOffsetX = 0;
      renderCtx.shadowOffsetY = 0;
      if (cursorVisible) {
        const cursorWidth = renderCtx.measureText(renderText).width;
        const cursorX = tp.align === 'left' || tp.align === 'justify'
          ? -baseW / 2 + textPadding + cursorWidth + 3
          : tp.align === 'right' ? baseW / 2 - textPadding + 3 : cursorWidth / 2 + 3;
        renderCtx.save();
        renderCtx.fillStyle = tp.color;
        renderCtx.fillRect(cursorX, -tp.fontSize * 0.48, 2, tp.fontSize * 0.95);
        renderCtx.restore();
      }

      if (digitalOverlay === 6 || digitalOverlay === 7) {
        renderCtx.save();
        renderCtx.font = `12px monospace`;
        renderCtx.fillStyle = digitalOverlay === 6 ? '#A7F3D0' : '#FB923C';
        for (let i = 0; i < 20; i++) {
          const x = -baseW / 2 + ((i * 37 + Math.floor(localT * 80)) % Math.max(1, baseW));
          const y = -baseH / 2 + ((i * 19 + Math.floor(localT * 55)) % Math.max(1, baseH));
          renderCtx.globalAlpha = 0.45;
          renderCtx.fillText(digitalOverlay === 6 ? '✦' : '01', x, y);
        }
        renderCtx.restore();
      }
      if (digitalOverlay === 8 || retroOverlay === 12 || retroOverlay === 18) {
        renderCtx.save();
        renderCtx.fillStyle = 'rgba(12,18,30,.28)';
        for (let y = -baseH / 2; y < baseH / 2; y += 4) renderCtx.fillRect(-baseW / 2, y, baseW, 1);
        renderCtx.globalAlpha = 0.3;
        renderCtx.strokeStyle = '#E2E8F0';
        for (let i = 0; i < 9; i++) {
          const x = -baseW / 2 + ((i * 53 + localT * 20) % baseW);
          renderCtx.beginPath(); renderCtx.moveTo(x, -baseH / 2); renderCtx.lineTo(x - 3, baseH / 2); renderCtx.stroke();
        }
        renderCtx.restore();
      }
      if (digitalOverlay === 18) {
        renderCtx.save();
        renderCtx.strokeStyle = '#34D399'; renderCtx.lineWidth = 1.5;
        const x = baseW / 2 + 8, y = baseH / 2 + 8, size = 15;
        for (const sx of [-1,1]) for (const sy of [-1,1]) {
          renderCtx.beginPath(); renderCtx.moveTo(x + sx * size, y + sy * 3); renderCtx.lineTo(x + sx * size, y + sy * size); renderCtx.lineTo(x + sx * 3, y + sy * size); renderCtx.stroke();
        }
        renderCtx.restore();
      }
      if (digitalOverlay === 16 || digitalOverlay === 17) {
        renderCtx.save();
        renderCtx.strokeStyle = '#67E8F9'; renderCtx.lineWidth = 2;
        for (let bolt = 0; bolt < 3; bolt++) {
          renderCtx.beginPath();
          let x = -baseW / 2 + (bolt + 1) * baseW / 4;
          renderCtx.moveTo(x, -baseH / 2 - 12);
          for (let point = 1; point <= 6; point++) {
            x += Math.sin(localT * 31 + point * 5 + bolt) * 8;
            renderCtx.lineTo(x, -baseH / 2 + point * (baseH + 24) / 6);
          }
          renderCtx.stroke();
        }
        renderCtx.restore();
      }
      if (digitalOverlay === 4 || retroOverlay === 8) {
        renderCtx.save();
        renderCtx.globalAlpha = 0.75;
        for (let y = -baseH / 2; y < baseH / 2; y += 3) {
          renderCtx.fillStyle = y % 2 === 0 ? '#111827' : '#F8FAFC';
          renderCtx.fillRect(-baseW / 2, y, baseW, 1);
        }
        renderCtx.restore();
      }
      if (retroOverlay === 5 || retroOverlay === 20 || retroOverlay === 21) {
        renderCtx.save();
        renderCtx.fillStyle = 'rgba(15,23,42,.32)';
        for (let y = -baseH / 2; y < baseH / 2; y += 5) {
          for (let x = -baseW / 2; x < baseW / 2; x += 5) {
            renderCtx.beginPath(); renderCtx.arc(x, y, 0.8, 0, Math.PI * 2); renderCtx.fill();
          }
        }
        renderCtx.restore();
      }
      if (digitalOverlay === 1 || digitalOverlay === 3 || digitalOverlay === 17 || retroOverlay === 1 || socialStyle === 3) {
        renderCtx.save();
        renderCtx.globalAlpha = 0.3 + 0.18 * Math.abs(Math.sin(localT * 11));
        renderCtx.fillStyle = '#FFFFFF';
        renderCtx.fillRect(-baseW / 2, -baseH / 2, baseW, 1.5);
        renderCtx.restore();
      }
      if (socialStyle === 23) {
        renderCtx.save();
        renderCtx.fillStyle = '#38BDF8';
        renderCtx.fillRect(-baseW / 2, baseH / 2 + 8, baseW * progress, 3);
        renderCtx.restore();
      }
      if (socialStyle === 24 || socialStyle === 25) {
        renderCtx.save();
        renderCtx.strokeStyle = '#60A5FA'; renderCtx.lineWidth = 2;
        renderCtx.strokeRect(-baseW / 2 - 12, -baseH / 2 - 10, baseW + 24, baseH + 20);
        renderCtx.restore();
      }
      if (usesTrue3DText && namedAnimator) {
        const preview = mediaCache.text3DRenderer.render({
          clipId: clip.id,
          text: sourceText,
          variant: namedAnimator.variant,
          localTime: localT,
          duration: animatorDuration,
          intensity: animatorStrength,
          width: baseW,
          height: baseH,
          // Keep the 3D text source texture resolution fixed across animated frames.
          // The layer/world transform already applies animated scale after rasterisation;
          // feeding that changing scale back into the Three.js render size caused
          // 64px output-size steps and visible texture pumping during scale animation.
          outputScale: 1,
          fontSize: tp.fontSize,
          fontFamily: tp.fontFamily ?? 'Plus Jakarta Sans',
          color: tp.color,
          extrusionDepth: tp.extrusionDepth,
          onReady: onMediaLoaded,
        });
        if (preview) {
          const previewAspect = getText3DPreviewAspect(namedAnimator.variant, baseW, baseH);
          const previewWidth = Math.min(baseW, baseH * previewAspect);
          const previewHeight = previewWidth / previewAspect;
          renderCtx.clearRect(-baseW / 2 - 36, -baseH / 2 - 36, baseW + 72, baseH + 72);
          renderCtx.save();
          renderCtx.drawImage(preview, -previewWidth / 2, -previewHeight / 2, previewWidth, previewHeight);
          renderCtx.restore();
        }
      }
      if (namedAnimator?.family === 'organic' && (namedAnimator.variant === 3 || namedAnimator.variant === 4)) {
        const fluidMode = namedAnimator.variant === 3 ? 'fire' : 'smoke';
        const fluidCanvas = getTextFluidPreview(
          mediaCache, clip.id, sourceText, tp.fontFamily ?? 'Plus Jakarta Sans',
          tp.fontWeight, tp.fontSize, tp.letterSpacing, localT, fluidMode,
        );
        if (fluidCanvas) {
          renderCtx.save();
          renderCtx.globalCompositeOperation = fluidMode === 'fire' ? 'screen' : 'source-over';
          renderCtx.globalAlpha *= fluidMode === 'fire' ? 0.92 : 0.58;
          renderCtx.imageSmoothingEnabled = true;
          renderCtx.drawImage(fluidCanvas, -baseW / 2, -baseH / 2, baseW, baseH);
          renderCtx.restore();
        }
      }
      if (clip.is3D && (tp.animator ?? 'none') === 'none') {
        const editableText = mediaCache.text3DRenderer.renderEditableText({
          clipId: clip.id,
          text: sourceText,
          fontSize: tp.fontSize,
          lineHeight: tp.lineHeight,
          fontFamily: tp.fontFamily ?? 'Plus Jakarta Sans',
          fontWeight: tp.fontWeight,
          fontStyle: tp.fontStyle,
          fontAssetData: tp.fontAssetData,
          fontAssetName: tp.fontAssetName,
          color: tp.color,
          sideColor: tp.extrusionColor ?? '#334155',
          bevelColor: tp.bevelColor ?? '#F8FAFC',
          extrusionDepth: tp.extrusionDepth ?? 24,
          extrusionAngle: tp.extrusionAngle ?? 60,
          bevelSize: tp.bevelSize ?? 0,
          bevelSegments: tp.bevelSegments ?? 3,
          width: baseW,
          height: baseH,
          onReady: onMediaLoaded,
        });
        if (editableText) {
          renderCtx.save();
          renderCtx.clearRect(-baseW / 2 - 24, -baseH / 2 - 24, baseW + 48, baseH + 48);
          if (tp.backgroundEnabled !== false && tp.backgroundColor) {
            renderCtx.fillStyle = tp.backgroundColor;
            renderCtx.beginPath();
            renderCtx.roundRect(-baseW / 2, -baseH / 2, baseW, baseH, Math.max(0, Math.min(200, tp.backgroundRadius ?? 6)));
            renderCtx.fill();
          }
          renderCtx.drawImage(editableText, -baseW / 2, -baseH / 2, baseW, baseH);
          renderCtx.restore();
          renderedEditableMesh3D = true;
        }
      }
      renderCtx.restore();
    } else if (clip.kind === 'particles' && clip.particleProps) {
      const pp = clip.particleProps;
      baseW = width;
      baseH = height;
      const count = Math.min(240, Math.max(12, pp.count));
      const localT = Math.max(0, localPlayT);
      const seeded = (index: number, salt: number) => {
        let value = (Math.imul(index + 1, 0x9E3779B1) ^ Math.imul(salt + 17, 0x85EBCA77)) >>> 0;
        value = Math.imul(value ^ (value >>> 16), 0x7FEB352D);
        value = Math.imul(value ^ (value >>> 15), 0x846CA68B);
        return ((value ^ (value >>> 16)) >>> 0) / 4294967296;
      };
      for (let i = 0; i < count; i++) {
        const rx = seeded(i, 1);
        const ry = seeded(i, 2);
        const rz = seeded(i, 3);
        const rw = seeded(i, 4);
        const speed = Math.max(0.05, pp.speed);
        let lifetime = 4;
        let age = 0;
        let px = (rx - 0.5) * width;
        let py = (ry - 0.5) * height;
        let vx = 0, vy = 0, gravity = 0, rotation = rz * Math.PI * 2;
        let angularVelocity = (rw - 0.5) * 8;
        let fadeIn = 0.12, fadeOut = 0.28;

        if (pp.style === 'snow') {
          lifetime = 8.5;
          age = (localT + rz * lifetime) % lifetime;
          px = (rx - 0.5) * width;
          py = -height * 0.56 - ry * height * 0.72;
          vx = (rz - 0.5) * 13;
          vy = 8 + speed * 42 * (0.65 + rw * 0.7);
          gravity = 1.8;
          fadeOut = 0.55;
        } else if (pp.style === 'sparks') {
          lifetime = 1.7 + rz * 0.85;
          age = (localT + rw * lifetime) % lifetime;
          px = (rx - 0.5) * width * 0.26;
          py = height * 0.42 + ry * height * 0.12;
          vx = (rz - 0.5) * (42 + speed * 34);
          vy = -(45 + speed * (90 + rw * 80));
          gravity = 132;
          fadeOut = 0.38;
        } else if (pp.style === 'matrix') {
          lifetime = 5.4 + rz * 2.4;
          age = (localT + rw * lifetime) % lifetime;
          px = (Math.floor(rx * 32) / 32 - 0.5) * width;
          py = -height * 0.58 - ry * height * 0.85;
          vy = 34 + speed * (80 + rz * 75);
          fadeOut = 0.7;
        } else if (pp.style === 'confetti') {
          lifetime = 3.2 + rz * 1.4;
          age = (localT + rw * lifetime) % lifetime;
          px = (rx - 0.5) * width * 0.72;
          py = -height * 0.55 - ry * height * 0.55;
          vx = (rz - 0.5) * (32 + speed * 72);
          vy = -18 - rw * 34;
          gravity = 118;
          angularVelocity = (rw - 0.5) * (5 + speed * 8);
          fadeOut = 0.48;
        } else {
          lifetime = 7 + rz * 4;
          age = (localT + rw * lifetime) % lifetime;
          vx = (rz - 0.5) * 12;
          vy = (rw - 0.5) * 10;
          const drag = 0.62;
          const travel = (1 - Math.exp(-drag * age)) / drag;
          px += vx * travel;
          py += vy * travel;
          fadeOut = 0.8;
        }

        const ballistic = age;
        if (pp.style !== 'bokeh') {
          px += vx * ballistic;
          py += vy * ballistic + 0.5 * gravity * ballistic * ballistic;
        }
        const fade = Math.min(1, age / fadeIn, (lifetime - age) / fadeOut);
        if (fade <= 0.015 || px < -width * 0.62 || px > width * 0.62 || py < -height * 0.72 || py > height * 0.72) continue;
        const radius = pp.size * (0.45 + (i % 5) * 0.18);
        renderCtx.save();
        renderCtx.fillStyle = pp.color;
        renderCtx.globalAlpha *= Math.max(0, Math.min(1, fade)) * (pp.style === 'bokeh' ? 0.34 : pp.style === 'sparks' ? 0.92 : 0.78);
        if (pp.style === 'sparks') {
          renderCtx.strokeStyle = pp.color;
          renderCtx.lineWidth = Math.max(0.8, radius * 0.42);
          renderCtx.beginPath();
          renderCtx.moveTo(px - vx * 0.075, py - (vy + gravity * age) * 0.075);
          renderCtx.lineTo(px, py);
          renderCtx.stroke();
        }
        if (pp.style === 'confetti') {
          renderCtx.translate(px, py);
          renderCtx.rotate(rotation + angularVelocity * age);
          renderCtx.fillRect(-radius, -radius * 0.5, radius * 2, radius);
        } else if (pp.style === 'matrix') {
          renderCtx.fillRect(px, py, Math.max(2, radius * 0.6), radius * 3.2);
        } else {
          renderCtx.beginPath();
          renderCtx.arc(px, py, radius, 0, Math.PI * 2);
          renderCtx.fill();
        }
        renderCtx.restore();
      }
    } else if (clip.kind === 'visualizer' && clip.visualizerProps) {
      const vp = clip.visualizerProps;
      baseW = 580;
      baseH = 200;
      const bars = 40;
      const localT = localPlayT;
      if (vp.style === 'radial') {
        const baseR = 90;
        for (let i = 0; i < bars; i++) {
          const ang = (i / bars) * Math.PI * 2;
          const mag =
            (0.25 + 0.75 * Math.abs(Math.sin(localT * 7 + i * 0.55) * Math.cos(localT * 3 + i * 0.25))) *
            75 *
            vp.sensitivity;
          renderCtx.strokeStyle = i % 2 === 0 ? vp.color : vp.accentColor;
          renderCtx.lineWidth = 4;
          renderCtx.beginPath();
          renderCtx.moveTo(Math.cos(ang) * baseR, Math.sin(ang) * baseR);
          renderCtx.lineTo(Math.cos(ang) * (baseR + mag), Math.sin(ang) * (baseR + mag));
          renderCtx.stroke();
        }
      } else {
        const barW = baseW / bars - 4;
        for (let i = 0; i < bars; i++) {
          const mag =
            (0.2 + 0.8 * Math.abs(Math.sin(localT * 8 + i * 0.48) * Math.cos(localT * 2.5 + i * 0.3))) *
            baseH *
            0.72 *
            vp.sensitivity;
          const bx = -baseW / 2 + i * (baseW / bars);
          renderCtx.fillStyle = i % 3 === 0 ? vp.accentColor : vp.color;
          renderCtx.beginPath();
          renderCtx.roundRect(bx, baseH / 2 - mag, barW, Math.max(6, mag), 2);
          renderCtx.fill();
        }
      }
    } else if (clip.kind === 'caption' && clip.captionProps) {
      const cp = clip.captionProps;
      const activeCue = cp.cues.find(
        (q) => localPlayT >= q.start && localPlayT <= q.end
      );
      baseW = 680;
      baseH = 72;
      if (activeCue) {
        const yPos = cp.position === 'bottom' ? height * 0.34 : 0;
        const maxTextWidth = Math.max(80, width - 120);
        renderCtx.font = `700 ${cp.fontSize}px "Plus Jakarta Sans", sans-serif`;
        renderCtx.textAlign = 'center';
        renderCtx.textBaseline = 'middle';

        const lines: string[] = [];
        for (const paragraph of activeCue.text.split(/\r?\n/)) {
          const words = paragraph.split(/\s+/).filter(Boolean);
          if (words.length === 0) {
            lines.push('');
            continue;
          }
          let line = '';
          for (const word of words) {
            const candidate = line ? `${line} ${word}` : word;
            if (line && renderCtx.measureText(candidate).width > maxTextWidth) {
              lines.push(line);
              line = word;
            } else {
              line = candidate;
            }
          }
          if (line) lines.push(line);
        }

        const visibleLines = lines.length > 0 ? lines : [''];
        const lineHeight = cp.fontSize * 1.28;
        const textWidth = Math.max(...visibleLines.map((line) => renderCtx.measureText(line).width));
        const boxW = Math.min(width - 48, Math.max(80, Math.min(maxTextWidth, textWidth) + 36));
        const boxH = visibleLines.length * lineHeight + 18;
        baseW = boxW;
        baseH = boxH;

        renderCtx.fillStyle = cp.bgColor;
        renderCtx.beginPath();
        renderCtx.roundRect(-boxW / 2, yPos - boxH / 2, boxW, boxH, 8);
        renderCtx.fill();
        renderCtx.fillStyle = cp.color;
        visibleLines.forEach((line, index) => {
          renderCtx.fillText(
            line,
            0,
            yPos + (index - (visibleLines.length - 1) / 2) * lineHeight,
            maxTextWidth
          );
        });
      }
    } else if (clip.kind === 'shape' && clip.shapeProps) {
      const sp = clip.shapeProps;
      const shapeTransform = evaluateClipTransform(clip, playheadTime);
      const shapeWidth = Math.max(1, shapeTransform.shapeWidth ?? sp.width);
      const shapeHeight = Math.max(1, shapeTransform.shapeHeight ?? sp.height);
      baseW = shapeWidth;
      baseH = shapeHeight;

      traceVectorShape(renderCtx, sp.shapeType, shapeWidth, shapeHeight, sp.cornerRadius, sp.sides);
      if (sp.shapeType !== 'ring' && sp.shapeType !== 'line' && (sp.fillGradient || sp.fillColor !== 'transparent')) {
        const layerAlpha = renderCtx.globalAlpha;
        renderCtx.globalAlpha = layerAlpha * Math.max(0, Math.min(100, sp.fillOpacity ?? 100)) / 100;
        renderCtx.fillStyle = sp.fillGradient ? createLayerGradient(renderCtx, sp.fillGradient, shapeWidth, shapeHeight) : sp.fillColor;
        renderCtx.fill();
        renderCtx.globalAlpha = layerAlpha;
      }
      if (sp.strokeWidth > 0) {
        renderCtx.strokeStyle = sp.strokeGradient ? createLayerGradient(renderCtx, sp.strokeGradient, shapeWidth, shapeHeight) : sp.strokeColor;
        renderCtx.lineWidth = sp.strokeWidth;
        if (sp.shapeType === 'ring') renderCtx.setLineDash([28, 12, 8, 12]);
        if (sp.shapeType === 'line') renderCtx.lineCap = 'round';
        renderCtx.stroke();
        renderCtx.setLineDash([]);
      }
      if (clip.is3D && (sp.depth ?? 0) > 0.01) {
        const editableShape = mediaCache.text3DRenderer.renderEditableShape({
          clipId: clip.id,
          shapeType: sp.shapeType,
          width: shapeWidth,
          height: shapeHeight,
          depth: sp.depth ?? 0,
          cornerRadius: sp.cornerRadius,
          sides: sp.sides,
          fillColor: sp.fillGradient ? sp.fillColor : sp.fillColor,
          sideColor: sp.sideColor ?? '#334155',
          bevelColor: sp.bevelColor ?? '#F8FAFC',
          bevelSize: sp.bevelSize ?? 0,
          bevelSegments: sp.bevelSegments ?? 3,
          strokeColor: sp.strokeColor,
          strokeWidth: sp.strokeWidth,
          onReady: onMediaLoaded,
        });
        if (editableShape) {
          renderCtx.save();
          renderCtx.clearRect(-shapeWidth / 2 - 24, -shapeHeight / 2 - 24, shapeWidth + 48, shapeHeight + 48);
          renderCtx.drawImage(editableShape, -shapeWidth / 2, -shapeHeight / 2, shapeWidth, shapeHeight);
          renderCtx.restore();
          renderedEditableMesh3D = true;
        }
      }
    } else if (clip.kind === 'path' && clip.pathProps) {
      const pp = clip.pathProps;
      baseW = 360;
      baseH = 260;
      if (pp.dashed) renderCtx.setLineDash([14, 10]);
      drawVectorPathPoints(renderCtx, pp.points, pp.closed, pp.trimStart, pp.trimEnd);
      if (pp.closed && (pp.fillGradient || pp.fillColor !== 'transparent')) {
        const layerAlpha = renderCtx.globalAlpha;
        renderCtx.globalAlpha = layerAlpha * Math.max(0, Math.min(100, pp.fillOpacity ?? 100)) / 100;
        renderCtx.fillStyle = pp.fillGradient ? createLayerGradient(renderCtx, pp.fillGradient, baseW, baseH) : pp.fillColor;
        renderCtx.fill();
        renderCtx.globalAlpha = layerAlpha;
      }
      if (pp.strokeWidth > 0) {
        renderCtx.strokeStyle = pp.strokeGradient ? createLayerGradient(renderCtx, pp.strokeGradient, baseW, baseH) : pp.strokeColor;
        renderCtx.lineWidth = pp.strokeWidth;
        renderCtx.lineCap = 'round';
        renderCtx.lineJoin = 'round';
        renderCtx.stroke();
      }
      renderCtx.setLineDash([]);
    }

    // Object removal is applied to the layer image before its Lumetri grade.
    if (clip.contentAwareFill?.enabled) {
      const fill = { ...clip.contentAwareFill };
      if (fill.followMotionTrack && clip.trackData?.points.length) {
        const trackPoints = [...clip.trackData.points].sort((a, b) => a.time - b.time);
        const localTime = getClipTimelineTime(clip, playheadTime);
        let before = trackPoints[0], after = trackPoints[trackPoints.length - 1];
        for (let index = 0; index < trackPoints.length - 1; index++) {
          if (localTime >= trackPoints[index].time && localTime <= trackPoints[index + 1].time) {
            before = trackPoints[index]; after = trackPoints[index + 1]; break;
          }
        }
        const span = Math.max(0.0001, after.time - before.time);
        const amount = Math.max(0, Math.min(1, (localTime - before.time) / span));
        fill.x += ((before.x + (after.x - before.x) * amount) - trackPoints[0].x) / Math.max(1, width) * 100;
        fill.y += ((before.y + (after.y - before.y) * amount) - trackPoints[0].y) / Math.max(1, height) * 100;
      }
      applyContentAwareFill(layerTexture, fill);
    }

    // Clear shadow & filter before DaVinci color wash and 3D light tint so halos never bleed
    renderCtx.shadowBlur = 0;
    renderCtx.shadowOffsetX = 0;
    renderCtx.shadowOffsetY = 0;
    renderCtx.shadowColor = 'transparent';
    renderCtx.filter = 'none';

    // One master switch controls the complete Lumetri stack. A disabled grade
    // must bypass imported LUTs and pixel-level passes as well as Basic Correction.
    const activeColorGrade = resolveActiveColorGrade(clip.colorGraph ? evaluateColorNodeGraph(clip.colorGraph, clip.colorGrade) : clip.colorGrade);
    const lutMaxPixels = effectQuality === 'realtime' ? 230_400 : Number.POSITIVE_INFINITY;
    if (activeColorGrade?.inputLutData) {
      // Camera/input transform is applied before the creative grade controls.
      applyCubeLutToCanvas(renderCtx.canvas, activeColorGrade.inputLutData, 100, lutMaxPixels);
    }
    if (activeColorGrade) {
      applyDaVinciToneOverlay(renderCtx, activeColorGrade, baseW, baseH);
    }
    if (activeColorGrade?.lutData) {
      // Apply the imported LUT to the layer's own pixels before alpha masking
      // and compositing, so it remains isolated to the selected clip.
      applyCubeLutToCanvas(renderCtx.canvas, activeColorGrade.lutData, 100, lutMaxPixels);
    }

    if (activeColorGrade?.lookLutData) {
      applyCubeLutToCanvas(renderCtx.canvas, activeColorGrade.lookLutData, activeColorGrade.lookIntensity ?? 100, lutMaxPixels);
    }

    const hslSecondary = activeColorGrade?.hslSecondary;
    const rgbCurves = activeColorGrade?.rgbCurves;
    const secondaryCurves = activeColorGrade?.lumetriCurves;
    const curveValues = rgbCurves ? [
      rgbCurves.master.shadows, rgbCurves.master.midtones, rgbCurves.master.highlights,
      rgbCurves.red.shadows, rgbCurves.red.midtones, rgbCurves.red.highlights,
      rgbCurves.green.shadows, rgbCurves.green.midtones, rgbCurves.green.highlights,
      rgbCurves.blue.shadows, rgbCurves.blue.midtones, rgbCurves.blue.highlights,
    ] : [];
    const hasRgbCurves = curveValues.some((value) => Math.abs(value) > 0.01);
    const secondaryCurveArrays: number[][] = secondaryCurves
      ? [secondaryCurves.hueVsSat, secondaryCurves.hueVsHue, secondaryCurves.hueVsLuma, secondaryCurves.lumaVsSat, secondaryCurves.satVsSat]
      : [];
    const hasSecondaryCurves = secondaryCurveArrays.some((values: number[]) => values.some((value: number) => Math.abs(value) > 0.01));
    const sharpenAmount = activeColorGrade?.sharpenAmount ?? 0;
    const fadedFilm = activeColorGrade?.fadedFilm ?? 0;
    const hasCreativeTint = Math.hypot(
      activeColorGrade?.shadowTint?.r ?? 0, activeColorGrade?.shadowTint?.g ?? 0, activeColorGrade?.shadowTint?.b ?? 0,
      activeColorGrade?.highlightTint?.r ?? 0, activeColorGrade?.highlightTint?.g ?? 0, activeColorGrade?.highlightTint?.b ?? 0
    ) > 0.001;
    const hasCreativeLook = Boolean(activeColorGrade?.look && activeColorGrade.look !== 'None' && !activeColorGrade.lookLutData && (activeColorGrade.lookIntensity ?? 100) > 0);
    if (hslSecondary?.enabled || hasRgbCurves || hasSecondaryCurves || sharpenAmount > 0.1 || fadedFilm > 0.1 || hasCreativeTint || hasCreativeLook) {
      // Read pixels once for the active Lumetri operations. During playback,
      // process a bounded 640x360 surface, then scale it back into the layer.
      // Paused preview and final export retain their full-resolution grade.
      const targetWidth = renderCtx.canvas.width;
      const targetHeight = renderCtx.canvas.height;
      const gradeSize = effectQuality === 'realtime'
        ? getRealtimeEffectPreviewSize(targetWidth, targetHeight, 2)
        : { width: targetWidth, height: targetHeight };
      const gradeIsScaled = gradeSize.width !== targetWidth || gradeSize.height !== targetHeight;
      const gradeCanvas = gradeIsScaled
        ? getScratchCanvas(mediaCache, 'realtime-lumetri-' + clip.id, gradeSize.width, gradeSize.height)
        : renderCtx.canvas;
      const gradeContext = gradeIsScaled ? gradeCanvas.getContext('2d', { willReadFrequently: true }) : renderCtx;
      if (gradeContext) {
        if (gradeIsScaled) gradeContext.drawImage(renderCtx.canvas, 0, 0, gradeSize.width, gradeSize.height);
        const image = gradeContext.getImageData(0, 0, gradeSize.width, gradeSize.height);
        if (rgbCurves && hasRgbCurves) applyLumetriRgbCurvesToPixels(image.data, rgbCurves);
        if (secondaryCurves && hasSecondaryCurves) applyLumetriSecondaryCurvesToPixels(image.data, secondaryCurves);
        if (hslSecondary?.enabled) applyHslSecondaryToPixels(image.data, hslSecondary, image.width, image.height);
        if (sharpenAmount > 0.1) applyLumetriSharpenToPixels(image.data, image.width, image.height, sharpenAmount);
        if (fadedFilm > 0.1 || hasCreativeTint) {
          applyLumetriCreativeToPixels(image.data, fadedFilm, activeColorGrade?.shadowTint, activeColorGrade?.highlightTint);
        }
        if (hasCreativeLook) applyLumetriBuiltInLookToPixels(image.data, activeColorGrade?.look ?? 'None', activeColorGrade?.lookIntensity ?? 100);
        gradeContext.putImageData(image, 0, 0);
        if (gradeIsScaled) {
          renderCtx.save();
          renderCtx.setTransform(1, 0, 0, 1, 0, 0);
          renderCtx.globalAlpha = 1;
          renderCtx.globalCompositeOperation = 'copy';
          renderCtx.filter = 'none';
          renderCtx.clearRect(0, 0, targetWidth, targetHeight);
          renderCtx.drawImage(gradeCanvas, 0, 0, targetWidth, targetHeight);
          renderCtx.restore();
        }
      }
    }

    if (shading.tintAlpha > 0.01) {
      renderCtx.globalCompositeOperation = 'overlay';
      renderCtx.globalAlpha = shading.tintAlpha;
      renderCtx.fillStyle = shading.tintColor;
      renderCtx.fillRect(-baseW / 2, -baseH / 2, baseW, baseH);
    }

    renderCtx.restore();

    if (polygonalBokehRadius > 0.25) {
      applyPolygonalApertureBlur(
        layerTexture,
        mediaCache,
        `dof-aperture-${clip.id}`,
        polygonalBokehRadius,
        polygonalBokehBlades,
        polygonalBokehRotation
      );
    }
    applyImageGoboProjection(layerTexture, mediaCache, clip, world, activeLights, clips, playheadTime, width, height);

    if (evaluatedEffects.some((effect) => effect.enabled)) {
      // The renderer owns both legacy post effects and the extensible native plug-in stack.
      applyPostOverlays(
        renderCtx, width, height, evaluatedEffects, playheadTime, mediaCache, effectQuality,
        (effect) => {
          const metadata = effect.nativeOpenFx;
          if (!metadata) return [];
          const auxiliaryClips = (metadata.clips ?? []).filter((input) =>
            !input.isOutput && input.name !== 'Source'
          );
          const frames: Array<{ clipName: string; bytes: Uint8Array }> = [];
          for (const input of auxiliaryClips.slice(0, 16)) {
            const surface = getScratchCanvas(
              mediaCache,
              'native-openfx-aux-' + effect.id + '-' + input.name,
              width,
              height
            );
            const surfaceContext = surface.getContext('2d', { willReadFrequently: true });
            if (!surfaceContext) continue;
            surfaceContext.save();
            surfaceContext.setTransform(1, 0, 0, 1, 0, 0);
            surfaceContext.globalAlpha = 1;
            surfaceContext.globalCompositeOperation = 'source-over';
            surfaceContext.filter = 'none';
            surfaceContext.clearRect(0, 0, width, height);

            const sourceId = metadata.inputConnections?.[input.name];
            // Preserve OFX optional-clip semantics: an unconnected optional input
            // remains disconnected, rather than becoming a connected transparent frame.
            if (!sourceId && input.isOptional) continue;
            const sourceClip = sourceId ? clips.find((candidate) => candidate.id === sourceId) : undefined;
            const isActive = Boolean(sourceClip &&
              sourceClip.id !== clip.id &&
              sourceClip.enabled !== false &&
              playheadTime >= sourceClip.start &&
              playheadTime < sourceClip.start + sourceClip.duration &&
              !['audio', 'camera', 'light', 'null'].includes(sourceClip.kind));
            if (sourceClip && isActive) {
              // Render the connected timeline layer using the same composition clock,
              // while skipping nested native OFX calls to prevent cyclic plug-in graphs.
              drawSingleClipToContext(surfaceContext, sourceClip, true, 1, true);
            }
            surfaceContext.restore();
            const image = surfaceContext.getImageData(0, 0, width, height);
            frames.push({ clipName: input.name, bytes: new Uint8Array(image.data) });
          }
          return frames;
        },
        skipNativeOpenFx || Boolean(isPlaying)
      );
    }

    applyPaintStrokes(layerTexture, mediaCache, clip, clip.sourceIn + localPlayT, composition.fps, width, height);

    if (clip.rotoBrush?.enabled) {
      applyRotoBrushMask(layerTexture, mediaCache, clip, clip.sourceIn + localPlayT, width, height);
    }

    if (evaluatedMask?.enabled && maskTransform) {
      const maskCanvas = getScratchCanvas(mediaCache, `mask-alpha-${clip.id}`, width, height);
      applyFeatheredLayerMask(layerTexture, maskCanvas, evaluatedMask, width, height, maskTransform);
    }

    // Per-layer directional shutter trail using the layer's animated transform.
    if (motionBlurEnabled && clip.motionBlur && !ignoreBlendMode && !skipNativeOpenFx &&
      !['audio', 'camera', 'light', 'null', 'adjustment'].includes(clip.kind)) {
      const shutterSpan = (Math.max(45, Math.min(360, motionBlurAngle)) / 360) / Math.max(1, composition.fps);
      const beforeTime = Math.max(clip.start, playheadTime - shutterSpan * 0.5);
      const afterTime = Math.min(clip.start + clip.duration, playheadTime + shutterSpan * 0.5);
      const beforeWorld = resolveWorldTransform(clip, clips, beforeTime);
      const afterWorld = resolveWorldTransform(clip, clips, afterTime);
      const deltaX = Math.max(-600, Math.min(600, afterWorld.x - beforeWorld.x));
      const deltaY = Math.max(-600, Math.min(600, afterWorld.y - beforeWorld.y));
      const deltaRotation = (afterWorld.rotation - beforeWorld.rotation) * Math.PI / 180;
      const beforeScale = Math.max(0.001, Math.abs(beforeWorld.scale));
      const scaleRatio = Math.max(0.25, Math.min(4, Math.abs(afterWorld.scale) / beforeScale));
      const travel = Math.hypot(deltaX, deltaY) + Math.abs(deltaRotation) * 16 + Math.abs(scaleRatio - 1) * 24;
      if (travel > 0.08) {
        const samples = isPlaying ? 2 : Math.max(2, Math.min(8, Math.round(motionBlurSamples)));
        const layerOpacity = clip.is3D ? Math.max(0, Math.min(1, world.opacity / 100)) : 1;
        const blurRadius = Math.max(0.35, Math.min(2.4, travel * 0.006));
        const blurPlaneDepth = renderedEditableMesh3D ? 0 : -(clip.kind === 'shape'
          ? clip.shapeProps?.depth ?? 0
          : clip.kind === 'text' ? clip.textProps?.extrusionDepth ?? 0 : 0);
        for (let sampleIndex = 0; sampleIndex < samples; sampleIndex++) {
          const shutterPosition = ((sampleIndex + 0.5) / samples - 0.5) * 0.92;
          if (Math.abs(shutterPosition) < 0.015) continue;
          targetCtx.save();
          targetCtx.globalCompositeOperation = toCompositeOp(clip.blendMode);
          targetCtx.globalAlpha = Math.max(0, Math.min(1, targetCtx.globalAlpha * layerOpacity * 0.16));
          targetCtx.filter = `blur(${blurRadius.toFixed(2)}px)`;
          targetCtx.translate(deltaX * shutterPosition, deltaY * shutterPosition);
          if (!clip.is3D && (Math.abs(deltaRotation) > 0.0001 || Math.abs(scaleRatio - 1) > 0.001)) {
            targetCtx.translate(cx, cy);
            targetCtx.rotate(deltaRotation * shutterPosition);
            const sampleScale = Math.max(0.25, Math.min(4, 1 + (scaleRatio - 1) * shutterPosition));
            targetCtx.scale(sampleScale, sampleScale);
            targetCtx.translate(-cx, -cy);
          }
          if (clip.is3D) {
            drawPerspectiveLayerPlane(targetCtx, layerTexture, world, activeCamera, clips, playheadTime,
              width, height, baseW, baseH, ax, ay, activeCameraView, blurPlaneDepth);
          } else {
            targetCtx.drawImage(layerTexture, 0, 0);
          }
          targetCtx.restore();
        }
      }
    }

    if (clip.is3D) {
      targetCtx.save();
      targetCtx.globalAlpha = Math.max(0, Math.min(1, world.opacity / 100)) * Math.max(0, Math.min(1, transitionAlpha));
      if (!ignoreBlendMode) {
        targetCtx.globalCompositeOperation = toCompositeOp(clip.blendMode);
      }
      // Camera sits on negative Z and looks toward +Z; negative local depth extends
      // the front surface toward the camera. Side faces use a positive depth magnitude.
      const shapeExtrusion = clip.kind === 'shape' && !renderedEditableMesh3D
        ? Math.max(0, Math.min(2000, clip.shapeProps?.depth ?? 0))
        : 0;
      const textExtrusion = clip.kind === 'text' && !renderedEditableMesh3D
        ? Math.max(0, Math.min(2000, clip.textProps?.extrusionDepth ?? 0))
        : 0;
      const planeDepth = -(shapeExtrusion || textExtrusion);

      if (clip.kind === 'shape' && shapeExtrusion > 0) {
        drawExtrudedShapeSides(
          targetCtx,
          world,
          clip,
          clips,
          playheadTime,
          activeCamera,
          activeCameraView,
          width,
          height,
          ax,
          ay,
          planeDepth
        );
      }

      // Text glyphs are kept as editable raster text on a perspective 3D plane.
      // A small stack of depth slices gives the title a visible solid body instead of a flat card.
      drawPerspectiveLayerPlane(
        targetCtx,
        layerTexture,
        world,
        activeCamera,
        clips,
        playheadTime,
        width,
        height,
        baseW,
        baseH,
        ax,
        ay,
        activeCameraView,
        planeDepth
      );
      targetCtx.restore();
    } else {
      targetCtx.save();
      if (!ignoreBlendMode) targetCtx.globalCompositeOperation = toCompositeOp(clip.blendMode);
      targetCtx.drawImage(layerTexture, 0, 0);
      targetCtx.restore();
    }

    const { screenCx, screenCy } = computeAnchorScreenCenter(
      cx,
      cy,
      ax,
      ay,
      effScaleX,
      effScaleY,
      rotRad,
      skewX
    );

    if (drawGizmo && clip.id === selectedClipId && evaluatedMask?.enabled && world.opacity > 0.01) {
      targetCtx.save();
      targetCtx.translate(cx, cy);
      targetCtx.rotate(rotRad);
      if (skewX !== 0) {
        targetCtx.transform(1, 0, skewX, 1, 0, 0);
      }
      targetCtx.scale(effScaleX, effScaleY);
      if (ax !== 0 || ay !== 0) {
        targetCtx.translate(-ax, -ay);
      }
      const mw = (evaluatedMask.width / 100) * width;
      const mh = (evaluatedMask.height / 100) * height;
      // Mask x/y are signed offsets from the layer center, in composition-percent units.
      const mx = (evaluatedMask.x / 100) * width;
      const my = (evaluatedMask.y / 100) * height;
      targetCtx.strokeStyle = '#F59E0B';
      targetCtx.lineWidth = 2;
      targetCtx.setLineDash([6, 4]);
      targetCtx.beginPath();
      if (evaluatedMask.shape === 'ellipse') {
        targetCtx.ellipse(mx, my, mw / 2, mh / 2, 0, 0, Math.PI * 2);
      } else if (evaluatedMask.shape === 'rounded-rect') {
        const radius = Math.max(4, Math.min(mw, mh) * 0.14);
        targetCtx.roundRect(mx - mw / 2, my - mh / 2, mw, mh, radius);
      } else {
        targetCtx.rect(mx - mw / 2, my - mh / 2, mw, mh);
      }
      targetCtx.stroke();
      targetCtx.setLineDash([]);
      targetCtx.fillStyle = '#FFFFFF';
      const maskHandle = 10 / Math.max(0.01, Math.min(Math.abs(effScaleX), Math.abs(effScaleY)));
      const maskHandles = [
        { x: -1, y: -1 }, { x: 0, y: -1 }, { x: 1, y: -1 },
        { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 },
        { x: -1, y: 1 }, { x: -1, y: 0 },
      ];
      for (const handle of maskHandles) {
        targetCtx.fillRect(
          mx + handle.x * mw / 2 - maskHandle / 2,
          my + handle.y * mh / 2 - maskHandle / 2,
          maskHandle,
          maskHandle
        );
      }
      targetCtx.restore();
    }

    if (drawGizmo && clip.id === selectedClipId && world.opacity > 0.01) {
      targetCtx.save();
      if (activeTool === 'pin') {
        // The pivot is the transform origin (cx/cy), not the visible layer center.
        targetCtx.strokeStyle = '#FBBF24';
        targetCtx.fillStyle = '#FDE68A';
        targetCtx.lineWidth = 2;
        targetCtx.beginPath();
        targetCtx.moveTo(cx - 15, cy);
        targetCtx.lineTo(cx + 15, cy);
        targetCtx.moveTo(cx, cy - 15);
        targetCtx.lineTo(cx, cy + 15);
        targetCtx.stroke();
        targetCtx.beginPath();
        targetCtx.arc(cx, cy, 6, 0, Math.PI * 2);
        targetCtx.fill();
        targetCtx.strokeStyle = '#111827';
        targetCtx.stroke();
        targetCtx.font = '600 10px "JetBrains Mono", monospace';
        targetCtx.fillStyle = '#FDE68A';
        targetCtx.fillText('PIVOT', cx + 11, cy - 10);
      } else {
        targetCtx.fillStyle = '#FDE68A';
        targetCtx.strokeStyle = '#111827';
        targetCtx.lineWidth = 2;
        targetCtx.beginPath();
        targetCtx.arc(screenCx, screenCy, 5, 0, Math.PI * 2);
        targetCtx.fill();
        targetCtx.stroke();
      }
      targetCtx.restore();
    }

    if (
      drawGizmo &&
      clip.id === selectedClipId &&
      (clip.kind === 'text' || clip.kind === 'shape') &&
      activeTool === 'select' &&
      world.opacity > 0.01
    ) {
      if (clip.is3D) {
        const frontDepth = clip.kind === 'shape'
          ? -(clip.shapeProps?.depth ?? 0)
          : -(clip.textProps?.extrusionDepth ?? 0);
        const localCorners = [
          { x: -baseW / 2 - ax, y: -baseH / 2 - ay },
          { x: baseW / 2 - ax, y: -baseH / 2 - ay },
          { x: baseW / 2 - ax, y: baseH / 2 - ay },
          { x: -baseW / 2 - ax, y: baseH / 2 - ay },
        ];
        const projected = localCorners.map((point) =>
          projectLayerPointThroughCamera(
            world, activeCamera, clips, playheadTime, width, height,
            point.x, point.y, frontDepth, activeCameraView
          )
        );
        if (projected.every((point) => point.visible)) {
          const mid = (a: number, b: number) => (a + b) * 0.5;
          const handles = [
            projected[0],
            { x: mid(projected[0].x, projected[1].x), y: mid(projected[0].y, projected[1].y) },
            projected[1],
            { x: mid(projected[1].x, projected[2].x), y: mid(projected[1].y, projected[2].y) },
            projected[2],
            { x: mid(projected[2].x, projected[3].x), y: mid(projected[2].y, projected[3].y) },
            projected[3],
            { x: mid(projected[3].x, projected[0].x), y: mid(projected[3].y, projected[0].y) },
          ];
          const center = {
            x: projected.reduce((sum, point) => sum + point.x, 0) / 4,
            y: projected.reduce((sum, point) => sum + point.y, 0) / 4,
          };
          const topMid = handles[1];
          const outwardX = topMid.x - center.x;
          const outwardY = topMid.y - center.y;
          const outwardLength = Math.max(0.001, Math.hypot(outwardX, outwardY));
          const rotateDistance = 34 / Math.max(0.35, scaleX);
          const rotatePoint = {
            x: topMid.x + outwardX / outwardLength * rotateDistance,
            y: topMid.y + outwardY / outwardLength * rotateDistance,
          };
          const handleSize = 9 / Math.max(0.35, scaleX);
          targetCtx.save();
          targetCtx.strokeStyle = '#60A5FA';
          targetCtx.lineWidth = 1.5 / Math.max(0.35, scaleX);
          targetCtx.setLineDash([5 / Math.max(0.35, scaleX), 4 / Math.max(0.35, scaleX)]);
          targetCtx.beginPath();
          targetCtx.moveTo(projected[0].x, projected[0].y);
          for (let index = 1; index < projected.length; index++) targetCtx.lineTo(projected[index].x, projected[index].y);
          targetCtx.closePath();
          targetCtx.stroke();
          targetCtx.setLineDash([]);
          targetCtx.fillStyle = '#F8FAFC';
          targetCtx.strokeStyle = '#2563EB';
          targetCtx.lineWidth = 1.5 / Math.max(0.35, scaleX);
          handles.forEach((point) => {
            targetCtx.fillRect(point.x - handleSize / 2, point.y - handleSize / 2, handleSize, handleSize);
            targetCtx.strokeRect(point.x - handleSize / 2, point.y - handleSize / 2, handleSize, handleSize);
          });
          targetCtx.strokeStyle = '#F59E0B';
          targetCtx.beginPath();
          targetCtx.moveTo(topMid.x, topMid.y);
          targetCtx.lineTo(rotatePoint.x, rotatePoint.y);
          targetCtx.stroke();
          targetCtx.beginPath();
          targetCtx.arc(rotatePoint.x, rotatePoint.y, 6 / Math.max(0.35, scaleX), 0, Math.PI * 2);
          targetCtx.fillStyle = '#FBBF24';
          targetCtx.fill();
          targetCtx.stroke();
          targetCtx.restore();
        }
      } else {
        targetCtx.save();
        targetCtx.translate(cx, cy);
        targetCtx.rotate(rotRad);
        if (skewX !== 0) targetCtx.transform(1, 0, skewX, 1, 0, 0);
        targetCtx.scale(effScaleX, effScaleY);
        if (ax !== 0 || ay !== 0) targetCtx.translate(-ax, -ay);
        const boxX = -baseW / 2;
        const boxY = -baseH / 2;
        targetCtx.strokeStyle = '#60A5FA';
        targetCtx.lineWidth = 1.5 / Math.max(0.01, Math.min(Math.abs(effScaleX), Math.abs(effScaleY)));
        targetCtx.setLineDash([5, 4]);
        targetCtx.strokeRect(boxX, boxY, baseW, baseH);
        targetCtx.setLineDash([]);
        const handleSize = 9 / Math.max(0.01, Math.min(Math.abs(effScaleX), Math.abs(effScaleY)));
        targetCtx.fillStyle = '#F8FAFC';
        targetCtx.strokeStyle = '#2563EB';
        targetCtx.lineWidth = 1.5 / Math.max(0.01, Math.min(Math.abs(effScaleX), Math.abs(effScaleY)));
        const handles: ShapePoint[] = [
          { x: boxX, y: boxY }, { x: 0, y: boxY }, { x: -boxX, y: boxY },
          { x: -boxX, y: 0 }, { x: -boxX, y: -boxY }, { x: 0, y: -boxY },
          { x: boxX, y: -boxY }, { x: boxX, y: 0 },
        ];
        handles.forEach((point) => {
          targetCtx.fillRect(point.x - handleSize / 2, point.y - handleSize / 2, handleSize, handleSize);
          targetCtx.strokeRect(point.x - handleSize / 2, point.y - handleSize / 2, handleSize, handleSize);
        });
        const rotateY = boxY - 34 / Math.max(0.01, Math.abs(effScaleY));
        targetCtx.strokeStyle = '#F59E0B';
        targetCtx.beginPath();
        targetCtx.moveTo(0, boxY);
        targetCtx.lineTo(0, rotateY);
        targetCtx.stroke();
        targetCtx.beginPath();
        targetCtx.arc(0, rotateY, 6 / Math.max(0.01, Math.min(Math.abs(effScaleX), Math.abs(effScaleY))), 0, Math.PI * 2);
        targetCtx.fillStyle = '#FBBF24';
        targetCtx.fill();
        targetCtx.stroke();
        targetCtx.restore();
      }
    }

    if (drawGizmo && clip.id === selectedClipId && clip.is3D && world.opacity > 0.01) {
      const anchorOffsetX = screenCx - cx;
      const anchorOffsetY = screenCy - cy;
      const axes = [
        { label: 'X', x: 120, y: 0, z: 0, color: '#F87171' },
        { label: 'Y', x: 0, y: 120, z: 0, color: '#4ADE80' },
        { label: 'Z', x: 0, y: 0, z: 120, color: '#60A5FA' },
      ];
      targetCtx.save();
      targetCtx.lineWidth = 3;
      targetCtx.font = '700 12px "JetBrains Mono", monospace';
      for (const axis of axes) {
        const tip = projectLayerPointThroughCamera(
          world,
          activeCamera,
          clips,
          playheadTime,
          width,
          height,
          axis.x,
          axis.y,
          axis.z,
          activeCameraView
        );
        if (!tip.visible) continue;
        const tx = tip.x + anchorOffsetX;
        const ty = tip.y + anchorOffsetY;
        targetCtx.strokeStyle = axis.color;
        targetCtx.fillStyle = axis.color;
        targetCtx.beginPath();
        targetCtx.moveTo(screenCx, screenCy);
        targetCtx.lineTo(tx, ty);
        targetCtx.stroke();
        targetCtx.beginPath();
        targetCtx.arc(tx, ty, 4, 0, Math.PI * 2);
        targetCtx.fill();
        targetCtx.fillText(axis.label, tx + 6, ty - 6);
      }
      targetCtx.restore();
    }

    if (drawGizmo && clip.id === selectedClipId && clip.trackData) {
      const td = clip.trackData;
      targetCtx.save();
      if (td.points.length > 1) {
        targetCtx.strokeStyle = 'rgba(20, 184, 166, 0.75)';
        targetCtx.lineWidth = 2;
        targetCtx.beginPath();
        td.points.forEach((pt, idx) => {
          const px = width / 2 + pt.x;
          const py = height / 2 + pt.y;
          if (idx === 0) targetCtx.moveTo(px, py);
          else targetCtx.lineTo(px, py);
        });
        targetCtx.stroke();
      }
      const tx = screenCx + td.targetX * effScaleX;
      const ty = screenCy + td.targetY * effScaleY;
      targetCtx.strokeStyle = '#14B8A6';
      targetCtx.lineWidth = 2;
      targetCtx.strokeRect(tx - 16, ty - 16, 32, 32);
      targetCtx.beginPath();
      targetCtx.moveTo(tx - 24, ty);
      targetCtx.lineTo(tx + 24, ty);
      targetCtx.moveTo(tx, ty - 24);
      targetCtx.lineTo(tx, ty + 24);
      targetCtx.stroke();
      targetCtx.restore();
    }

    if (showWireframes && clip.is3D) {
      targetCtx.save();
      targetCtx.translate(screenCx, screenCy);
      targetCtx.rotate(rotRad);
      targetCtx.strokeStyle = 'rgba(167, 139, 250, 0.45)';
      targetCtx.lineWidth = 1;
      targetCtx.strokeRect(
        (-baseW * Math.abs(effScaleX)) / 2,
        (-baseH * Math.abs(effScaleY)) / 2,
        baseW * Math.abs(effScaleX),
        baseH * Math.abs(effScaleY)
      );
      targetCtx.restore();
    }

    if (clip.id === selectedClipId) {
      return {
        clipId: clip.id,
        cx: screenCx,
        cy: screenCy,
        width: Math.abs(baseW * effScaleX),
        height: Math.abs(baseH * effScaleY),
        rotationRad: rotRad,
      };
    }
    return null;
  };

  for (const track of videoTracks) {
    if (!visibleTrackIds.has(track.id)) continue;

    const activeClips = clips.filter(
      (c) =>
        c.trackId === track.id &&
        c.kind !== 'camera' &&
        c.kind !== 'light' &&
        c.kind !== 'audio' &&
        shouldRenderVisualLayer(c, clips) &&
        !consumedMatteIds.has(c.id) &&
        shouldIncludeLayerRenderClip(
          c.id,
          renderOnlyClipId,
          transitionByClipId.get(c.id)?.id ?? null,
          renderOnlyTransitionId
        ) &&
        ((playheadTime >= c.start && playheadTime <= c.start + c.duration) || transitionClipIds.has(c.id))
    );

    // Sort 3D clips back-to-front within track if multiple 3D layers share track
    activeClips.sort((a, b) => {
      if (!a.is3D && !b.is3D) return 0;
      const wa = resolveWorldTransform(a, clips, playheadTime);
      const wb = resolveWorldTransform(b, clips, playheadTime);
      return wb.z - wa.z;
    });

    const renderedTransitionIds = new Set<string>();
    const drawTransitionParticipant = (
      clip: TimelineClip,
      alpha: number,
      offsetX = 0,
      offsetY = 0,
      scale = 1,
      revealRect?: { x: number; y: number; width: number; height: number },
      rotation = 0,
      blur = 0
    ) => {
      ctx.save();
      if (revealRect) {
        ctx.beginPath();
        ctx.rect(revealRect.x, revealRect.y, revealRect.width, revealRect.height);
        ctx.clip();
      }
      if (offsetX !== 0 || offsetY !== 0 || scale !== 1 || rotation !== 0) {
        ctx.beginPath();
        ctx.rect(0, 0, width, height);
        ctx.clip();
        ctx.translate(width / 2 + offsetX, height / 2 + offsetY);
        if (rotation !== 0) ctx.rotate(rotation);
        ctx.scale(scale, scale);
        ctx.translate(-width / 2, -height / 2);
      }
      if (blur > 0.01) ctx.filter = 'blur(' + Math.min(48, blur).toFixed(2) + 'px)';
      const boundedAlpha = Math.max(0, Math.min(1, alpha));
      ctx.globalAlpha = boundedAlpha;
      const box = drawSingleClipToContext(ctx, clip, false, boundedAlpha);
      ctx.restore();
      if (box) selectedBox = box;
    };

    const drawClippedParticipant = (
      clip: TimelineClip,
      alpha: number,
      buildClipPath: () => void,
      offsetX = 0,
      offsetY = 0,
      scale = 1,
      rotation = 0,
      blur = 0
    ) => {
      ctx.save();
      ctx.beginPath();
      buildClipPath();
      ctx.clip();
      drawTransitionParticipant(clip, alpha, offsetX, offsetY, scale, undefined, rotation, blur);
      ctx.restore();
    };

    const transitionDirectionVectors = {
      left: { x: -1, y: 0 },
      right: { x: 1, y: 0 },
      up: { x: 0, y: -1 },
      down: { x: 0, y: 1 },
      'top-left': { x: -0.7071, y: -0.7071 },
      'top-right': { x: 0.7071, y: -0.7071 },
      'bottom-left': { x: -0.7071, y: 0.7071 },
      'bottom-right': { x: 0.7071, y: 0.7071 },
      center: { x: 0, y: 0 },
    } as const;

    const drawEditPointTransition = (pair: (typeof activeTransitions)[number]) => {
      const { outgoing, incoming, transition, progress } = pair;
      const p = Math.max(0, Math.min(1, progress));
      const direction = transition.direction;
      const vector = transitionDirectionVectors[direction];
      const strength = Math.max(0.5, Math.min(1.8, transition.intensity));
      const centerX = width / 2;
      const centerY = height / 2;
      const maxRadius = Math.hypot(centerX, centerY);
      const crossDissolve = (blur = 0) => {
        drawTransitionParticipant(outgoing, 1, 0, 0, 1, undefined, 0, blur);
        drawTransitionParticipant(incoming, p, 0, 0, 1, undefined, 0, blur);
      };

      if (transition.style === 'dip-black' || transition.style === 'dip-white') {
        if (p < 0.5) drawTransitionParticipant(outgoing, 1);
        else drawTransitionParticipant(incoming, 1);
        const veilAlpha = p < 0.5 ? p * 2 : (1 - p) * 2;
        if (veilAlpha > 0.001) {
          ctx.save();
          ctx.globalAlpha = veilAlpha;
          ctx.fillStyle = transition.style === 'dip-white' ? '#FFFFFF' : '#000000';
          ctx.fillRect(0, 0, width, height);
          ctx.restore();
        }
        return;
      }

      if (transition.style === 'wipe') {
        drawTransitionParticipant(outgoing, 1);
        if (p <= 0) return;
        if (direction === 'left' || direction === 'right' || direction === 'up' || direction === 'down') {
          const revealRect = direction === 'right'
            ? { x: width * (1 - p), y: 0, width: width * p, height }
            : direction === 'up'
              ? { x: 0, y: 0, width, height: height * p }
              : direction === 'down'
                ? { x: 0, y: height * (1 - p), width, height: height * p }
                : { x: 0, y: 0, width: width * p, height };
          drawTransitionParticipant(incoming, 1, 0, 0, 1, revealRect);
          return;
        }
        if (direction === 'center') {
          drawClippedParticipant(incoming, 1, () => {
            ctx.arc(centerX, centerY, maxRadius * p, 0, Math.PI * 2);
          });
          return;
        }
        const k = p * 2;
        let points: Array<[number, number]> = k <= 1
          ? [[0, 0], [k, 0], [0, k]]
          : [[0, 0], [1, 0], [1, k - 1], [k - 1, 1], [0, 1]];
        if (direction.includes('right')) points = points.map(([x, y]): [number, number] => [1 - x, y]);
        if (direction.includes('bottom')) points = points.map(([x, y]): [number, number] => [x, 1 - y]);
        drawClippedParticipant(incoming, 1, () => {
          ctx.moveTo(points[0][0] * width, points[0][1] * height);
          points.slice(1).forEach(([x, y]) => ctx.lineTo(x * width, y * height));
          ctx.closePath();
        });
        return;
      }

      if (transition.style === 'iris') {
        const originX = vector.x < 0 ? 0 : vector.x > 0 ? width : centerX;
        const originY = vector.y < 0 ? 0 : vector.y > 0 ? height : centerY;
        const irisRadius = Math.max(
          Math.hypot(originX, originY),
          Math.hypot(width - originX, originY),
          Math.hypot(originX, height - originY),
          Math.hypot(width - originX, height - originY)
        );
        drawTransitionParticipant(outgoing, 1);
        if (p > 0) drawClippedParticipant(incoming, 1, () => {
          ctx.arc(originX, originY, irisRadius * p, 0, Math.PI * 2);
        });
        return;
      }

      if (transition.style === 'radial') {
        drawTransitionParticipant(outgoing, 1);
        if (p > 0) {
          const startAngles = {
            left: Math.PI, right: 0, up: -Math.PI / 2, down: Math.PI / 2,
            'top-left': -Math.PI * 3 / 4, 'top-right': -Math.PI / 4,
            'bottom-left': Math.PI * 3 / 4, 'bottom-right': Math.PI / 4, center: -Math.PI / 2,
          } as const;
          const startAngle = startAngles[direction];
          drawClippedParticipant(incoming, 1, () => {
            ctx.moveTo(centerX, centerY);
            ctx.arc(centerX, centerY, maxRadius, startAngle, startAngle + Math.PI * 2 * p);
            ctx.closePath();
          });
        }
        return;
      }

      if (transition.style === 'push' || transition.style === 'whip') {
        const motionBlur = transition.style === 'whip' ? Math.sin(Math.PI * p) * 14 * strength : 0;
        if (direction === 'center') {
          drawTransitionParticipant(outgoing, 1, 0, 0, 1 + 0.08 * p, undefined, 0, motionBlur);
          drawTransitionParticipant(incoming, p, 0, 0, 0.68 + 0.32 * p, undefined, 0, motionBlur);
          return;
        }
        const travelX = width * (transition.style === 'whip' ? 1.15 : 1) * strength;
        const travelY = height * (transition.style === 'whip' ? 1.15 : 1) * strength;
        const incomingX = vector.x * travelX * (1 - p);
        const incomingY = vector.y * travelY * (1 - p);
        const outgoingX = -vector.x * travelX * p;
        const outgoingY = -vector.y * travelY * p;
        drawTransitionParticipant(outgoing, 1, outgoingX, outgoingY, 1, undefined, 0, motionBlur);
        drawTransitionParticipant(incoming, 1, incomingX, incomingY, 1, undefined, 0, motionBlur);
        return;
      }

      if (transition.style === 'zoom') {
        const startScale = Math.max(0.58, 0.92 - (strength - 1) * 0.12);
        const drift = Math.min(width, height) * 0.07 * strength;
        drawTransitionParticipant(
          outgoing, 1, -vector.x * drift * p, -vector.y * drift * p,
          1 + 0.08 * p * strength
        );
        drawTransitionParticipant(
          incoming, p, vector.x * drift * (1 - p), vector.y * drift * (1 - p),
          startScale + (1 - startScale) * p
        );
        return;
      }

      if (transition.style === 'card-flip-3d') {
        const outgoingSurface = getScratchCanvas(mediaCache, 'transition-cardflip-' + outgoing.id, width, height);
        const incomingSurface = getScratchCanvas(mediaCache, 'transition-cardflip-' + incoming.id, width, height);
        const outgoingSurfaceContext = outgoingSurface.getContext('2d');
        const incomingSurfaceContext = incomingSurface.getContext('2d');
        if (outgoingSurfaceContext && incomingSurfaceContext) {
          outgoingSurfaceContext.save();
          outgoingSurfaceContext.setTransform(1, 0, 0, 1, 0, 0);
          outgoingSurfaceContext.clearRect(0, 0, width, height);
          drawSingleClipToContext(outgoingSurfaceContext, outgoing, false, 1);
          outgoingSurfaceContext.restore();

          incomingSurfaceContext.save();
          incomingSurfaceContext.setTransform(1, 0, 0, 1, 0, 0);
          incomingSurfaceContext.clearRect(0, 0, width, height);
          drawSingleClipToContext(incomingSurfaceContext, incoming, false, 1);
          incomingSurfaceContext.restore();

          draw3DCardFlipTransition(ctx, outgoingSurface, incomingSurface, width, height, p, direction, strength);
          if (selectedClipId === outgoing.id || selectedClipId === incoming.id) {
            const selected = selectedClipId === incoming.id ? incoming : outgoing;
            selectedBox = {
              clipId: selected.id,
              cx: width / 2 + selected.transform.x,
              cy: height / 2 + selected.transform.y,
              width,
              height,
              rotationRad: 0,
            };
          }
        } else {
          crossDissolve();
        }
        return;
      }

      if (transition.style === 'spin') {
        const spinSign = vector.x + vector.y < 0 ? -1 : 1;
        const turn = Math.PI * 1.35 * strength;
        const drift = Math.min(width, height) * 0.08 * strength;
        drawTransitionParticipant(
          outgoing, 1 - p * 0.35, -vector.x * drift * p, -vector.y * drift * p,
          1 - 0.2 * p, undefined, -spinSign * turn * p
        );
        drawTransitionParticipant(
          incoming, p, vector.x * drift * (1 - p), vector.y * drift * (1 - p),
          0.58 + 0.42 * p, undefined, spinSign * turn * (1 - p)
        );
        return;
      }

      if (transition.style === 'glitch') {
        drawTransitionParticipant(outgoing, 1);
        const bands = 18;
        const offsetLimit = Math.max(8, Math.min(width, height) * 0.12 * strength);
        for (let index = 0; index < bands; index++) {
          const thresholdSeed = Math.sin((index + 1) * 127.1 + 311.7) * 43758.5453;
          const threshold = thresholdSeed - Math.floor(thresholdSeed);
          const start = threshold * 0.82;
          if (p < start) continue;
          const local = Math.max(0, Math.min(1, (p - start) / Math.max(0.001, 1 - start)));
          const bandHeight = height / bands + 1;
          const offsetX = (vector.x !== 0 ? vector.x : (index % 2 === 0 ? 1 : -1) * 0.35)
            * offsetLimit * (1 - local) * (index % 2 === 0 ? 1 : -0.55);
          const offsetY = vector.y * offsetLimit * (1 - local) * (index % 3 === 0 ? 1 : -0.3);
          const y = index * height / bands;
          drawClippedParticipant(incoming, 1, () => {
            ctx.rect(0, y, width, bandHeight);
          }, offsetX, offsetY, 1, 0, (1 - local) * 2);
        }
        return;
      }

      if (transition.style === 'flash') {
        crossDissolve();
        const flashAlpha = Math.max(0, Math.min(0.92, Math.sin(Math.PI * p) * 0.72 * strength));
        if (flashAlpha > 0.001) {
          const flashVector = direction === 'center' ? { x: 1, y: 1 } : vector;
          const flash = ctx.createLinearGradient(
            flashVector.x < 0 ? width : 0, flashVector.y < 0 ? height : 0,
            flashVector.x > 0 ? width : 0, flashVector.y > 0 ? height : 0
          );
          flash.addColorStop(0, 'rgba(255,255,255,0.16)');
          flash.addColorStop(0.44, 'rgba(255,255,255,0.9)');
          flash.addColorStop(0.56, 'rgba(255,255,255,1)');
          flash.addColorStop(1, 'rgba(255,255,255,0.12)');
          ctx.save();
          ctx.globalCompositeOperation = 'screen';
          ctx.globalAlpha = flashAlpha;
          ctx.fillStyle = flash;
          ctx.fillRect(0, 0, width, height);
          ctx.restore();
        }
        return;
      }

      if (transition.style === 'film-burn') {
        crossDissolve();
        const burnAlpha = Math.max(0, Math.min(0.85, Math.sin(Math.PI * p) * 0.58 * strength));
        if (burnAlpha > 0.001) {
          const burnVector = direction === 'center' ? { x: 1, y: 1 } : vector;
          const gradient = ctx.createLinearGradient(
            burnVector.x < 0 ? width : 0, burnVector.y < 0 ? height : 0,
            burnVector.x > 0 ? width : 0, burnVector.y > 0 ? height : 0
          );
          gradient.addColorStop(0, 'rgba(255,45,8,0)');
          gradient.addColorStop(0.34, 'rgba(255,95,18,0.72)');
          gradient.addColorStop(0.62, 'rgba(255,204,74,0.9)');
          gradient.addColorStop(1, 'rgba(255,235,180,0)');
          ctx.save();
          ctx.globalCompositeOperation = 'screen';
          ctx.globalAlpha = burnAlpha;
          ctx.fillStyle = gradient;
          ctx.fillRect(0, 0, width, height);
          ctx.restore();
        }
        return;
      }

      if (transition.style === 'blur-dissolve') {
        const blur = Math.sin(Math.PI * p) * 20 * strength;
        const drift = Math.min(width, height) * 0.035 * strength;
        drawTransitionParticipant(
          outgoing, 1, -vector.x * drift * p, -vector.y * drift * p,
          1 + 0.025 * p, undefined, 0, blur
        );
        drawTransitionParticipant(
          incoming, p, vector.x * drift * (1 - p), vector.y * drift * (1 - p),
          0.96 + 0.04 * p, undefined, 0, blur
        );
        return;
      }

      if (transition.style === 'tile-shatter') {
        drawTransitionParticipant(outgoing, 1);
        const columns = 8;
        const rows = 6;
        const tileWidth = width / columns;
        const tileHeight = height / rows;
        const offset = Math.min(width, height) * 0.045 * strength;
        for (let row = 0; row < rows; row++) {
          for (let column = 0; column < columns; column++) {
            const seed = Math.sin((column + 1) * 127.1 + (row + 1) * 311.7 + 17) * 43758.5453;
            const order = seed - Math.floor(seed);
            if (p < order) continue;
            const local = Math.max(0, Math.min(1, (p - order) / Math.max(0.001, 1 - order)));
            const x = column * tileWidth;
            const y = row * tileHeight;
            drawClippedParticipant(incoming, 1, () => {
              ctx.rect(x, y, tileWidth + 1, tileHeight + 1);
            },
            vector.x * offset * (1 - local),
            vector.y * offset * (1 - local),
            0.94 + 0.06 * local,
            (1 - local) * 0.05,
            (1 - local) * 1.6);
          }
        }
        return;
      }

      // A true alpha cross-dissolve: the outgoing image remains underneath while
      // the incoming image is composited over it from transparent to opaque.
      drawTransitionParticipant(outgoing, 1);
      drawTransitionParticipant(incoming, p);
    };

    for (const clip of activeClips) {
      const transitionPair = transitionByClipId.get(clip.id);
      if (transitionPair) {
        if (renderedTransitionIds.has(transitionPair.id)) continue;
        renderedTransitionIds.add(transitionPair.id);
        drawEditPointTransition(transitionPair);
        continue;
      }

      if (clip.kind === 'adjustment') {
        const adjustmentLocalTime = getClipTimelineTime(clip, playheadTime);
        const adjustmentEffects = evaluateEffectStackAtTime(clip.effects, adjustmentLocalTime).filter((effect) =>
          isEffectActiveAtTime(effect, adjustmentLocalTime, clip.duration)
        );
        const filterStr = buildFilterString(adjustmentEffects);
        if (filterStr !== 'none') {
          const temp = getScratchCanvas(mediaCache, 'adjustment_tmp', width, height);
          const tctx = temp.getContext('2d');
          if (tctx) {
            tctx.filter = filterStr;
            tctx.drawImage(canvas, 0, 0);
            tctx.filter = 'none';
            ctx.clearRect(0, 0, width, height);
            ctx.drawImage(temp, 0, 0);
          }
        }
        applyPostOverlays(ctx, width, height, adjustmentEffects, playheadTime, mediaCache, effectQuality, undefined, Boolean(isPlaying));
        continue;
      }

      if (clip.trackMatte && clip.trackMatte !== 'none') {
        const matteClip = matteSourceByTargetId.get(clip.id);

        if (matteClip) {
          const layerBuf = getScratchCanvas(mediaCache, 'matte_layer', width, height);
          const lctx = layerBuf.getContext('2d');
          const maskBuf = getScratchCanvas(mediaCache, 'matte_mask', width, height);
          const mctx = maskBuf.getContext('2d');

          if (lctx && mctx) {
            const box = drawSingleClipToContext(lctx, clip, true);
            if (box) selectedBox = box;
            drawSingleClipToContext(mctx, matteClip, true);

            if (clip.trackMatte === 'luma') {
              const targetImg = lctx.getImageData(0, 0, width, height);
              const matteImg = mctx.getImageData(0, 0, width, height);
              applyLumaMatteToPixels(targetImg.data, matteImg.data);
              lctx.putImageData(targetImg, 0, 0);
            } else {
              lctx.save();
              lctx.globalCompositeOperation =
                clip.trackMatte === 'alpha-inverted' ? 'destination-out' : 'destination-in';
              lctx.drawImage(maskBuf, 0, 0);
              lctx.restore();
            }

            ctx.save();
            ctx.globalCompositeOperation = toCompositeOp(clip.blendMode);
            ctx.drawImage(layerBuf, 0, 0);
            ctx.restore();
            continue;
          }
        }
        if (clip.trackMatteSourceId) continue;
      }

      const box = drawSingleClipToContext(ctx, clip, false);
      if (box) selectedBox = box;
    }
  }

  // Dim the pasteboard outside the export frame without hiding off-frame layers.
  if (overflow > 0) {
    ctx.save();
    ctx.fillStyle = 'rgba(5, 8, 14, 0.48)';
    ctx.fillRect(-overflow, -overflow, stageWidth, overflow);
    ctx.fillRect(-overflow, height, stageWidth, overflow);
    ctx.fillRect(-overflow, 0, overflow, height);
    ctx.fillRect(width, 0, overflow, height);
    ctx.restore();
  }

  // Motion Path guide: dotted travel path, timing samples, Bézier handles and current position.
  const motionClip = selectedClipId ? clips.find((clip) => clip.id === selectedClipId) : null;
  const motionPath = motionClip?.motionPath;
  if (motionClip && motionPath?.points.length && motionPath.points.length >= 2) {
    ctx.save();
    ctx.translate(width / 2, height / 2);
    ctx.strokeStyle = '#67D7F5';
    ctx.lineWidth = 2;
    ctx.setLineDash([7, 6]);
    drawVectorPathPoints(ctx, motionPath.points, motionPath.closed, 0, 100);
    ctx.stroke();
    ctx.setLineDash([]);
    motionPath.points.forEach((point) => {
      for (const handle of [
        { x: point.handleInX, y: point.handleInY },
        { x: point.handleOutX, y: point.handleOutY },
      ]) {
        if (handle.x === undefined || handle.y === undefined) continue;
        ctx.beginPath();
        ctx.moveTo(point.x, point.y);
        ctx.lineTo(handle.x, handle.y);
        ctx.strokeStyle = 'rgba(103, 215, 245, 0.78)';
        ctx.lineWidth = 1.25;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(handle.x, handle.y, 5, 0, Math.PI * 2);
        ctx.fillStyle = '#D7F8FF';
        ctx.fill();
        ctx.strokeStyle = '#0891B2';
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(point.x, point.y, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#F8FAFC';
      ctx.fill();
      ctx.strokeStyle = '#0891B2';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    });
    for (let index = 1; index < 12; index++) {
      const sample = sampleMotionPath(motionPath, index / 12);
      if (!sample) continue;
      ctx.beginPath();
      ctx.arc(sample.x, sample.y, 2.4, 0, Math.PI * 2);
      ctx.fillStyle = '#BAE6FD';
      ctx.fill();
    }
    const progress = motionClip.duration > 0
      ? Math.max(0, Math.min(1, (playheadTime - motionClip.start) / motionClip.duration))
      : 0;
    const current = sampleMotionPath(motionPath, progress);
    if (current) {
      ctx.beginPath();
      ctx.arc(current.x, current.y, 7, 0, Math.PI * 2);
      ctx.fillStyle = '#FBBF24';
      ctx.fill();
      ctx.strokeStyle = '#0F172A';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.restore();
  }

  // Pen Tool Interactive Path Draft Overlay
  if (penDraftPoints.length > 0) {
    ctx.save();
    ctx.translate(width / 2, height / 2);
    ctx.strokeStyle = '#3B82F6';
    ctx.lineWidth = 3;
    drawVectorPathPoints(ctx, penDraftPoints, false, 0, 100);
    ctx.stroke();

    // Show tangent handles while a Bézier point is being shaped.
    penDraftPoints.forEach((pt) => {
      for (const handle of [
        { x: pt.handleInX, y: pt.handleInY },
        { x: pt.handleOutX, y: pt.handleOutY },
      ]) {
        if (handle.x === undefined || handle.y === undefined) continue;
        ctx.strokeStyle = 'rgba(96, 165, 250, 0.75)';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y);
        ctx.lineTo(handle.x, handle.y);
        ctx.stroke();
        ctx.fillStyle = '#BFDBFE';
        ctx.beginPath();
        ctx.arc(handle.x, handle.y, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    });

    if (penDraftPoints.length >= 2) {
      const first = penDraftPoints[0];
      ctx.beginPath();
      ctx.arc(first.x, first.y, 12, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.75)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    penDraftPoints.forEach((pt, idx) => {
      ctx.fillStyle = idx === 0 ? '#F59E0B' : '#FFFFFF';
      ctx.strokeStyle = '#3B82F6';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.rect(pt.x - 5, pt.y - 5, 10, 10);
      ctx.fill();
      ctx.stroke();
    });
    ctx.restore();
  }

  if (showSafeMargins) {
    ctx.save();
    ctx.strokeStyle = 'rgba(230, 232, 236, 0.28)';
    ctx.lineWidth = 1;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(width * 0.05, height * 0.05, width * 0.9, height * 0.9);
    ctx.strokeRect(width * 0.1, height * 0.1, width * 0.8, height * 0.8);
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(width / 2 - 12, height / 2);
    ctx.lineTo(width / 2 + 12, height / 2);
    ctx.moveTo(width / 2, height / 2 - 12);
    ctx.lineTo(width / 2, height / 2 + 12);
    ctx.stroke();
    ctx.restore();
  }

  // A final snapshot keeps TypeScript's narrowing stable after transition
  // render callbacks, which may update selectedBox while drawing both sides.
  const finalSelectedBox = selectedBox;
  const selectedBoxClip = finalSelectedBox
    ? clips.find((clip) => clip.id === finalSelectedBox.clipId)
    : null;
  const selectedBoxOpacity = selectedBoxClip ? resolveWorldTransform(selectedBoxClip, clips, playheadTime).opacity : 100;
  if (drawGizmo && finalSelectedBox && selectedBoxOpacity > 0.01) {
    ctx.save();
    ctx.translate(finalSelectedBox.cx, finalSelectedBox.cy);
    ctx.rotate(finalSelectedBox.rotationRad);
    const hw = finalSelectedBox.width / 2;
    const hh = finalSelectedBox.height / 2;

    ctx.strokeStyle = '#3B82F6';
    ctx.lineWidth = 2;
    ctx.strokeRect(-hw, -hh, finalSelectedBox.width, finalSelectedBox.height);

    const corners = [
      [-hw, -hh],
      [hw, -hh],
      [hw, hh],
      [-hw, hh],
    ];
    for (const [x, y] of corners) {
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = '#3B82F6';
      ctx.lineWidth = 2;
      ctx.fillRect(x - 5, y - 5, 10, 10);
      ctx.strokeRect(x - 5, y - 5, 10, 10);
    }

    ctx.beginPath();
    ctx.arc(0, 0, 5, 0, Math.PI * 2);
    ctx.strokeStyle = '#3B82F6';
    ctx.stroke();
    ctx.restore();
  }

  if (overflow > 0) {
    // Dashed sequence boundary distinguishes the export frame from the
    // surrounding editable workspace area.
    ctx.save();
    ctx.strokeStyle = 'rgba(226,232,240,0.88)';
    ctx.lineWidth = Math.max(1.5, 2 / safeScale);
    ctx.setLineDash([Math.max(5, 8 / safeScale), Math.max(4, 6 / safeScale)]);
    ctx.strokeRect(0, 0, width, height);
    ctx.restore();
  }

  return finalSelectedBox;
}
