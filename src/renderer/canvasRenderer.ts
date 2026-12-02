import {
  BlendMode,
  ColorWheelGrade,
  CompositionSettings,
  EffectItem,
  LayerMask,
  SourceInfo,
  PathPoint,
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
} from '../engine/math3d';
import { evaluateClipMask, evaluateClipTransform, getClipLocalTime, getClipSpeedAtLocalTime, getClipTimelineTime, interpolateKeyframes } from '../engine/keyframes';
import { evaluateExpressionValue, evaluateExpressionAsync } from '../engine/expressions';
import type { ExpressionRuntimeHost } from '../engine/expressions';
import { layerPointToComp, compPointToLayer, layerVectorToComp, compVectorToLayer } from '../engine/expressionProjection';
import { createTextDocument, normalizeTextDocument, getTextCharacterStyle, getTextParagraphStyle } from '../engine/textDocument';
import { invertMatrix4, transformDirection3, transformPoint3 } from '../engine/matrix4';
import { evaluateEffectParamValue, evaluateEffectStackAtTime } from '../engine/effectKeyframes';
import { findAdjacentOutgoingClip, getTransitionProgress } from '../engine/transitions';
import { getTextAnimatorDefinition } from '../data/textAnimators';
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
import type { MatteFrame } from '../engine/personSegmentation';
import { getPersonMatteFrame } from '../engine/personMatteStore';
import { evaluateVectorMaskGraph } from '../engine/vectorMasks';
import { createExpressionSampleRuntime, enterExpressionSample } from '../engine/expressionSampleRuntime';
import type { ExpressionSampleRuntime } from '../engine/expressionSampleRuntime';

export interface ExpressionTextCacheEntry {
  status: 'pending' | 'resolved';
  value?: unknown;
  promise?: Promise<void>;
  expression: string;
  frame: number;
}

export type NativeOfxParameterValue = number | boolean | string | number[];

export type NativeOfxRenderInputFrame = {
  clipName: string;
  timeSeconds: number;
  width: number;
  height: number;
  pixelAspect?: number;
  rgba: ArrayBuffer | Uint8Array;
};

export type NativeOfxRenderRequest = {
  identifier: string;
  context?: string;
  inputFrames?: NativeOfxRenderInputFrame[];
  width: number;
  height: number;
  fps: number;
  timeSeconds: number;
  pixelAspect?: number;
  parameters?: Record<string, NativeOfxParameterValue>;
  rgba: ArrayBuffer | Uint8Array;
};

export type NativeOfxRenderResult = {
  width: number;
  height: number;
  format: 'RGBA8';
  rgba: ArrayBuffer;
};

export type NativeOfxRenderer = (request: NativeOfxRenderRequest) => Promise<NativeOfxRenderResult>;


export interface MediaCache {
  images: Map<string, HTMLImageElement>;
  videos: Map<string, HTMLVideoElement>;
  scratch: Map<string, HTMLCanvasElement>;
  /** Async Source Text expression results keyed by clip/expression/frame. */
  expressionText: Map<string, ExpressionTextCacheEntry>;
  /** Private video elements used by renderer-backed sampleImage calls; never seek the active preview videos. */
  expressionSampleVideos: Map<string, Map<string, HTMLVideoElement>>;
  /** Decoded image elements used by renderer-backed sampleImage calls, including hidden source layers. */
  expressionSampleImages: Map<string, Map<string, HTMLImageElement>>;
  /** Serializes async sample seeks per target/mode so concurrent expressions cannot race one decoder. */
  expressionSampleQueues: Map<string, Promise<void>>;
  /** Shared recursion/cycle budget for nested renderer-backed sampleImage calls. */
  expressionSampleRuntime?: ExpressionSampleRuntime;
  /** Native OpenFX frame renderer supplied by the Electron preload bridge. */
  nativeOfxRenderer?: NativeOfxRenderer;
  /** Completed native OFX RGBA8 outputs, keyed by effect/time/input pixels/parameters. */
  nativeOfxFrames: Map<string, { width: number; height: number; pixels: Uint8ClampedArray }>;
  /** In-flight native OFX per-frame helper requests. */
  nativeOfxPending: Map<string, Promise<void>>;
  /** Failed frame keys are remembered so broken vendor effects do not create repaint loops. */
  nativeOfxFailed: Set<string>;
  /** Composition rate passed into the native OFX frame context. */
  nativeOfxFps?: number;
  /** Last renderer callback used to repaint after a native OFX frame completes. */
  nativeOfxOnReady?: () => void;
  /** Scene identity for invalidating private expression-sampling media after edits. */
  expressionSampleScene?: {
    composition: CompositionSettings;
    clips: TimelineClip[];
    tracks: TimelineTrack[];
  };
  /** Small in-memory window around the playhead; full sequences remain in IndexedDB. */
  personMatteFrames: Map<string, Map<number, MatteFrame>>;
  /** Sequence revision associated with each clip's cached matte-frame window. */
  personMatteRevisions: Map<string, number>;
}

export function createMediaCache(): MediaCache {
  return {
    images: new Map(),
    videos: new Map(),
    scratch: new Map(),
    expressionText: new Map(),
    expressionSampleVideos: new Map(),
    expressionSampleImages: new Map(),
    expressionSampleQueues: new Map(),
    nativeOfxFrames: new Map(),
    nativeOfxPending: new Map(),
    nativeOfxFailed: new Set(),
    personMatteFrames: new Map(),
    personMatteRevisions: new Map(),
  };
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

/** Approximates a projective layer plane by subdividing it into affine texture triangles. */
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
  planeDepth = 0,
  perspectiveQuality: 'preview' | 'balanced' | 'master' = 'preview',
  composition?: CompositionSettings
) {
  // A single affine triangle cannot represent perspective-correct interpolation.
  // Higher offline tiers subdivide the plane more densely to prevent visible
  // diagonal seams and stretched texture patches in exported 3D layers.
  const maxDimension = Math.max(width, height);
  const segments = perspectiveQuality === 'master'
    ? Math.max(16, Math.min(28, Math.ceil(maxDimension / 144)))
    : perspectiveQuality === 'balanced'
      ? Math.max(12, Math.min(20, Math.ceil(maxDimension / 192)))
      : 8;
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
          cameraState,
          composition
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
  depth: number,
  composition?: CompositionSettings,
  runtimeHost?: ExpressionRuntimeHost
) {
  const props = clip.shapeProps;
  if (!props || Math.abs(depth) <= 0.01) return;
  const shapeTransform = evaluateClipTransform(clip, playheadTime, clips, new Set(), composition, runtimeHost);
  const shapeWidth = Math.max(1, shapeTransform.shapeWidth ?? props.width);
  const shapeHeight = Math.max(1, shapeTransform.shapeHeight ?? props.height);
  const halfW = shapeWidth / 2;
  const halfH = shapeHeight / 2;
  const outline: ScreenPoint2D[] = [];

  if (props.shapeType === 'circle' || props.shapeType === 'ring') {
    const count = 48;
    const radiusX = halfW;
    const radiusY = halfH;
    for (let index = 0; index < count; index++) {
      const angle = (index / count) * Math.PI * 2;
      outline.push({ x: Math.cos(angle) * radiusX, y: Math.sin(angle) * radiusY });
    }
  } else if (props.shapeType === 'polygon') {
    const sides = Math.max(3, Math.min(32, Math.round(props.sides ?? 6)));
    for (let index = 0; index < sides; index++) {
      const angle = (index / sides) * Math.PI * 2 - Math.PI / 2;
      outline.push({ x: Math.cos(angle) * halfW, y: Math.sin(angle) * halfH });
    }
  } else {
    outline.push(
      { x: -halfW, y: -halfH },
      { x: halfW, y: -halfH },
      { x: halfW, y: halfH },
      { x: -halfW, y: halfH }
    );
  }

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
      cameraState,
      composition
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

    const edgeX = b.x - a.x;
    const edgeY = b.y - a.y;
    const edgeLength = Math.hypot(edgeX, edgeY) || 1;
    // Light the side wall from its actual edge direction. The old index-based
    // five-step shade cycle created artificial repeating vertical bands.
    const normalX = edgeY / edgeLength;
    const normalY = -edgeX / edgeLength;
    const lightAmount = Math.max(0, normalX * -0.45 + normalY * -0.7);
    const shade = 0.4 + Math.min(0.48, lightAmount * 0.48);
    ctx.fillStyle = shadeHexColor(props.fillColor, shade);
    ctx.beginPath();
    ctx.moveTo(backA.x, backA.y);
    ctx.lineTo(backB.x, backB.y);
    ctx.lineTo(frontB.x, frontB.y);
    ctx.lineTo(frontA.x, frontA.y);
    ctx.closePath();
    ctx.fill();
  }

  // Stroke the rear silhouette once, not every tessellated side face. Per-face
  // strokes drew dozens of internal seams on circles and extruded polygons.
  if (props.strokeWidth > 0) {
    const backOutline = outline.map((point) => project(point, 0));
    if (backOutline.every((point) => point.visible)) {
      ctx.strokeStyle = shadeHexColor(props.strokeColor, 0.72);
      ctx.beginPath();
      ctx.moveTo(backOutline[0].x, backOutline[0].y);
      for (let index = 1; index < backOutline.length; index++) {
        ctx.lineTo(backOutline[index].x, backOutline[index].y);
      }
      ctx.closePath();
      ctx.stroke();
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


function applyPersonMatteToLayer(
  cache: MediaCache,
  layerTexture: HTMLCanvasElement,
  clip: TimelineClip,
  frame: MatteFrame,
  width: number,
  height: number,
  fitMode: 'contain' | 'cover' | 'stretch',
  fitPositionX = 50,
  fitPositionY = 50
): void {
  if (!clip.personMatte || frame.alpha.length !== frame.width * frame.height) return;
  const rawMask = getScratchCanvas(cache, 'person-matte-raw-' + clip.id, frame.width, frame.height);
  const rawContext = rawMask.getContext('2d', { willReadFrequently: true });
  if (!rawContext) return;
  const pixels = rawContext.createImageData(frame.width, frame.height);
  for (let index = 0; index < frame.alpha.length; index++) {
    const offset = index * 4;
    pixels.data[offset] = 255;
    pixels.data[offset + 1] = 255;
    pixels.data[offset + 2] = 255;
    pixels.data[offset + 3] = frame.alpha[index];
  }
  rawContext.putImageData(pixels, 0, 0);

  const fittedMask = getScratchCanvas(cache, 'person-matte-fitted-' + clip.id, width, height);
  const fittedContext = fittedMask.getContext('2d');
  if (!fittedContext) return;
  fittedContext.save();
  fittedContext.translate(width / 2, height / 2);
  drawFittedMedia(
    fittedContext,
    rawMask,
    frame.width,
    frame.height,
    width,
    height,
    fitMode,
    fitPositionX,
    fitPositionY
  );
  fittedContext.restore();

  const layerContext = layerTexture.getContext('2d');
  if (!layerContext) return;
  layerContext.save();
  layerContext.setTransform(1, 0, 0, 1, 0, 0);
  layerContext.globalCompositeOperation = 'destination-in';
  layerContext.globalAlpha = 1;
  layerContext.drawImage(fittedMask, 0, 0, width, height);
  layerContext.restore();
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
 * Applies the same supported layer color-grade stages used by the Canvas renderer
 * to the temporary expression sample patch. This keeps postEffect samples aligned
 * with the rendered layer without invoking a second full composition render.
 */
function applyExpressionSampleColorGrade(context: CanvasRenderingContext2D, clip: TimelineClip): void {
  const grade = resolveActiveColorGrade(clip.colorGrade);
  if (!grade) return;
  const canvas = context.canvas;
  if (grade.inputLutData) applyCubeLutToCanvas(canvas, grade.inputLutData);
  context.save();
  context.translate(canvas.width / 2, canvas.height / 2);
  applyDaVinciToneOverlay(context, grade, canvas.width, canvas.height);
  context.restore();
  if (grade.lutData) applyCubeLutToCanvas(canvas, grade.lutData);
  if (grade.lookLutData) applyCubeLutToCanvas(canvas, grade.lookLutData, grade.lookIntensity ?? 100);

  const hslSecondary = grade.hslSecondary;
  const rgbCurves = grade.rgbCurves;
  const secondaryCurves = grade.lumetriCurves;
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
  const hasSecondaryCurves = secondaryCurveArrays.some((values) => values.some((value) => Math.abs(value) > 0.01));
  const sharpenAmount = grade.sharpenAmount ?? 0;
  const fadedFilm = grade.fadedFilm ?? 0;
  const hasCreativeTint = Math.hypot(
    grade.shadowTint?.r ?? 0, grade.shadowTint?.g ?? 0, grade.shadowTint?.b ?? 0,
    grade.highlightTint?.r ?? 0, grade.highlightTint?.g ?? 0, grade.highlightTint?.b ?? 0
  ) > 0.001;
  const hasCreativeLook = Boolean(grade.look && grade.look !== 'None' && !grade.lookLutData && (grade.lookIntensity ?? 100) > 0);
  if (hslSecondary?.enabled || hasRgbCurves || hasSecondaryCurves || sharpenAmount > 0.1 ||
      fadedFilm > 0.1 || hasCreativeTint || hasCreativeLook) {
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    if (rgbCurves && hasRgbCurves) applyLumetriRgbCurvesToPixels(image.data, rgbCurves);
    if (secondaryCurves && hasSecondaryCurves) applyLumetriSecondaryCurvesToPixels(image.data, secondaryCurves);
    if (hslSecondary?.enabled) applyHslSecondaryToPixels(image.data, hslSecondary, image.width, image.height);
    if (sharpenAmount > 0.1) applyLumetriSharpenToPixels(image.data, image.width, image.height, sharpenAmount);
    if (fadedFilm > 0.1 || hasCreativeTint) {
      applyLumetriCreativeToPixels(image.data, fadedFilm, grade.shadowTint, grade.highlightTint);
    }
    if (hasCreativeLook) applyLumetriBuiltInLookToPixels(image.data, grade.look ?? 'None', grade.lookIntensity ?? 100);
    context.putImageData(image, 0, 0);
  }
}

/**
 * Bridges the sandboxed AE-style expression host to real decoded media and the active camera.
 * sampleImage() returns normalized RGBA; sampleImageAsync() awaits decode/seek for offline scripts.
 */
export function createExpressionRuntimeHost(
  cache: MediaCache,
  clips: TimelineClip[],
  composition: CompositionSettings,
  tracks?: TimelineTrack[]
): ExpressionRuntimeHost {
  const clipById = (id: string) => clips.find((clip) => clip.id === id);
  // Use the same visible/solo video-track rule as renderCompositionFrame.
  const videoTracks = tracks?.filter((track) => track.kind === 'video') ?? [];
  const hasSoloVideo = videoTracks.some((track) => track.solo);
  const visibleTrackIds = tracks
    ? new Set(videoTracks.filter((track) => track.visible && (!hasSoloVideo || track.solo)).map((track) => track.id))
    : undefined;
  const activeCameraAt = (time: number) => clips.find((clip) =>
    clip.kind === 'camera' &&
    (!visibleTrackIds || visibleTrackIds.has(clip.trackId)) &&
    time >= clip.start && time <= clip.start + clip.duration
  ) ?? null;
  const hostSamplingStack = new Set<string>();
  let runtimeHost: ExpressionRuntimeHost;
  const sourceInfo = (clip: TimelineClip): SourceInfo => clip.sourceInfo ?? {
    name: clip.name,
    width: 0,
    height: 0,
    duration: clip.duration,
    frameRate: composition.fps,
    pixelAspect: 1,
    displayStartTime: 0,
    hasVideo: clip.kind === 'video' || clip.kind === 'image',
    hasAudio: clip.kind === 'video' || clip.kind === 'audio',
    sourceType: clip.kind === 'video' ? 'video' : clip.kind === 'image' ? 'still' : clip.kind === 'audio' ? 'audio' : clip.kind === 'text' ? 'text' : clip.kind === 'shape' ? 'shape' : 'generated',
  };
  const cameraAt = (time: number) => resolveCameraViewState(
    activeCameraAt(time), clips, time, composition.width, composition.height, composition
  );

  const getImageElement = (clip: TimelineClip, time: number): HTMLImageElement | HTMLVideoElement | null => {
    if (!clip.src) return null;
    if (clip.kind === 'image') return getOrLoadImage(cache, clip.src);
    if (clip.kind === 'video') {
      const localTime = getClipLocalTime(clip, time);
      const sourceTime = clip.sourceIn + localTime;
      const video = getOrLoadVideo(
        cache, clip.src, sourceTime, false, undefined,
        getClipSpeedAtLocalTime(clip, localTime),
        clip.reversed
      );
      return video;
    }
    return null;
  };

  // The async decoder is separate from the preview path so normal frame rendering never blocks.
  const getImageElementAsync = async (clip: TimelineClip, time: number) => {
    if (!clip.src) return null;
    if (clip.kind === 'image') {
      let image = cache.images.get(clip.src);
      if (!image) {
        image = new Image();
        image.crossOrigin = 'anonymous';
        image.src = clip.src;
        cache.images.set(clip.src, image);
      }
      if (!image.complete) {
        await new Promise<void>((resolve) => {
          const done = () => resolve();
          image.addEventListener('load', done, { once: true });
          image.addEventListener('error', done, { once: true });
          setTimeout(done, 5000);
        });
      }
      return image.complete && image.naturalWidth > 0 ? image : null;
    }
    if (clip.kind !== 'video') return null;
    let video = cache.videos.get(clip.src);
    if (!video) {
      video = document.createElement('video');
      video.src = clip.src;
      video.muted = true;
      video.playsInline = true;
      video.crossOrigin = 'anonymous';
      video.preload = 'auto';
      cache.videos.set(clip.src, video);
    }
    if (video.readyState < 2) {
      await new Promise<void>((resolve) => {
        const done = () => resolve();
        video.addEventListener('loadeddata', done, { once: true });
        video.addEventListener('error', done, { once: true });
        setTimeout(done, 7000);
      });
    }
    if (video.readyState < 2) return null;
    if (!video.paused) video.pause();
    const local = getClipLocalTime(clip, time);
    const target = Math.max(0, Math.min(video.duration || local, clip.sourceIn + local));
    if (Math.abs(video.currentTime - target) > 0.02) {
      await new Promise<void>((resolve) => {
        const done = () => resolve();
        video.addEventListener('seeked', done, { once: true });
        video.currentTime = target;
        setTimeout(done, 3000);
      });
    }
    return video.readyState >= 2 && !video.seeking ? video : null;
  };

  const sampleElement = (
    clip: TimelineClip,
    element: CanvasImageSource,
    point: number[],
    radius: number[],
    postEffect: boolean,
    time: number
  ) => {
    const dimensions = element as HTMLImageElement & HTMLVideoElement;
    const sourceWidth = dimensions.videoWidth || dimensions.naturalWidth || sourceInfo(clip).width || 1;
    const sourceHeight = dimensions.videoHeight || dimensions.naturalHeight || sourceInfo(clip).height || 1;
    const px = Number(point[0] ?? 0);
    const py = Number(point[1] ?? 0);
    const rx = Math.max(0, Math.min(64, Number(radius[0] ?? 0.5)));
    const ry = Math.max(0, Math.min(64, Number(radius[1] ?? radius[0] ?? 0.5)));
    if (![px, py, rx, ry].every(Number.isFinite)) return [0, 0, 0, 0];
    const effects = postEffect
      ? evaluateEffectStackAtTime(clip.effects ?? [], getClipTimelineTime(clip, time))
      : [];
    const blurPadding = postEffect ? Math.max(0, ...effects.filter((fx) => fx.enabled).map((fx) => {
      if (fx.type === 'blur') return Number(fx.params.radius ?? 0);
      if (fx.type === 'motionblur') return Number(fx.params.amount ?? 0) * 0.22;
      if (fx.type === 'glow') return Number(fx.params.radius ?? 16);
      if (fx.type === 'dropshadow') return Number(fx.params.blur ?? 16) + Number(fx.params.distance ?? 10);
      return 0;
    })) : 0;
    const padding = Math.max(0, Math.min(80, Math.ceil(blurPadding)));
    const sourceX = Math.max(0, Math.min(sourceWidth - 1, Math.floor(px - rx - padding)));
    const sourceY = Math.max(0, Math.min(sourceHeight - 1, Math.floor(py - ry - padding)));
    const sourceRight = Math.min(sourceWidth, Math.ceil(px + rx + padding));
    const sourceBottom = Math.min(sourceHeight, Math.ceil(py + ry + padding));
    const sourceW = Math.max(1, sourceRight - sourceX);
    const sourceH = Math.max(1, sourceBottom - sourceY);
    const canvas = getScratchCanvas(cache, 'expression-sample-' + clip.id, sourceW, sourceH);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return [0, 0, 0, 0];
    context.save();
    context.filter = postEffect ? buildFilterString(effects, 1, clip.colorGrade) : 'none';
    if (postEffect) {
      const glowFx = effects.find((fx) => fx.enabled && fx.type === 'glow');
      const shadowFx = effects.find((fx) => fx.enabled && fx.type === 'dropshadow');
      if (glowFx) {
        context.shadowColor = 'rgba(96, 165, 250, 0.8)';
        context.shadowBlur = (glowFx.params.radius ?? 16) * ((glowFx.params.intensity ?? 50) / 50);
      } else if (shadowFx) {
        context.shadowColor = 'rgba(0, 0, 0, ' + Math.max(0, Math.min(1, (shadowFx.params.opacity ?? 70) / 100)) + ')';
        context.shadowBlur = shadowFx.params.blur ?? 16;
        context.shadowOffsetX = (shadowFx.params.distance ?? 10) * 0.5;
        context.shadowOffsetY = shadowFx.params.distance ?? 10;
      }
    }
    try {
      context.drawImage(element, sourceX, sourceY, sourceW, sourceH, 0, 0, canvas.width, canvas.height);
      if (postEffect) applyExpressionSampleColorGrade(context, clip);

      const sampleLeft = Math.max(0, Math.min(canvas.width - 1, Math.floor(px - rx - sourceX)));
      const sampleTop = Math.max(0, Math.min(canvas.height - 1, Math.floor(py - ry - sourceY)));
      const sampleRight = Math.min(canvas.width, Math.max(sampleLeft + 1, Math.ceil(px + rx - sourceX)));
      const sampleBottom = Math.min(canvas.height, Math.max(sampleTop + 1, Math.ceil(py + ry - sourceY)));
      const pixels = context.getImageData(sampleLeft, sampleTop, sampleRight - sampleLeft, sampleBottom - sampleTop).data;
      let red = 0, green = 0, blue = 0, alpha = 0, count = 0;
      for (let index = 0; index < pixels.length; index += 4) {
        red += pixels[index]; green += pixels[index + 1]; blue += pixels[index + 2]; alpha += pixels[index + 3]; count++;
      }
      const divisor = Math.max(1, count * 255);
      return [red / divisor, green / divisor, blue / divisor, alpha / divisor];
    } catch {
      // Tainted/unsupported cross-origin media safely returns transparent black.
      return [0, 0, 0, 0];
    } finally {
      context.restore();
    }
  };

  const sample = (clipId: string, point: number[], radius: number[], postEffect: boolean, time: number) => {
    const clip = clipById(clipId);
    if (!clip) return [0, 0, 0, 0];
    const element = getImageElement(clip, time);
    return element && !(element instanceof HTMLVideoElement && element.seeking)
      ? sampleElement(clip, element, point, radius, postEffect, time)
      : [0, 0, 0, 0];
  };

  runtimeHost = {
    getSourceInfo: (clipId) => {
      const clip = clipById(clipId);
      return clip ? sourceInfo(clip) : undefined;
    },
    getActiveCameraId: (time) => activeCameraAt(time)?.id,
    sampleImage: sample,
    sampleImageAsync: async (clipId, point, radius, postEffect, time) => {
      const clip = clipById(clipId);
      if (!clip) return [0, 0, 0, 0];
      const element = await getImageElementAsync(clip, time);
      return element ? sampleElement(clip, element, point, radius, postEffect, time) : [0, 0, 0, 0];
    },
    toComp: (clipId, point, time, matrix) => {
      const camera = cameraAt(time);
      if (clipById(clipId)?.is3D) {
        return layerPointToComp(matrix, point, camera, composition.width, composition.height);
      }
      const local = transformPoint3(matrix, { x: point[0] ?? 0, y: point[1] ?? 0, z: point[2] ?? 0 });
      return [local.x + composition.width / 2, local.y + composition.height / 2, local.z];
    },
    fromComp: (clipId, point, time, matrix) => {
      const camera = cameraAt(time);
      if (clipById(clipId)?.is3D) {
        return compPointToLayer(matrix, point, camera, composition.width, composition.height);
      }
      const inverse = invertMatrix4(matrix);
      if (!inverse) return [Number.NaN, Number.NaN, Number.NaN];
      const local = transformPoint3(inverse, {
        x: Number(point[0] ?? composition.width / 2) - composition.width / 2,
        y: Number(point[1] ?? composition.height / 2) - composition.height / 2,
        z: Number(point[2] ?? 0),
      });
      return [local.x, local.y, local.z];
    },
    toCompVec: (clipId, vector, time, matrix) => {
      const camera = cameraAt(time);
      if (clipById(clipId)?.is3D) {
        return layerVectorToComp(matrix, vector, camera, composition.width, composition.height);
      }
      const v = transformDirection3(matrix, { x: vector[0] ?? 0, y: vector[1] ?? 0, z: vector[2] ?? 0 });
      return [v.x, v.y, v.z];
    },
    fromCompVec: (clipId, vector, time, matrix) => {
      const camera = cameraAt(time);
      if (clipById(clipId)?.is3D) {
        return compVectorToLayer(matrix, vector, camera, composition.width, composition.height);
      }
      const inverse = invertMatrix4(matrix);
      if (!inverse) return [Number.NaN, Number.NaN, Number.NaN];
      const v = transformDirection3(inverse, { x: vector[0] ?? 0, y: vector[1] ?? 0, z: vector[2] ?? 0 });
      return [v.x, v.y, v.z];
    },
    sampleLayerProperty: (clipId, property, time) => {
      const clip = clipById(clipId);
      if (!clip) return undefined;
      if (property.startsWith('controller:')) {
        const slider = clip.controllerSliders?.find((item) => item.id === property.slice(11));
        return slider && Number.isFinite(slider.value) ? slider.value : undefined;
      }
      const stackKey = clip.id + ':' + property;
      const fallback = Number((clip.transform as unknown as Record<string, number | undefined>)[property] ??
        (property === 'scaleX' || property === 'scaleY' || property === 'scaleZ' ? clip.transform.scale : undefined));
      if (hostSamplingStack.has(stackKey)) return Number.isFinite(fallback) ? fallback : undefined;
      hostSamplingStack.add(stackKey);
      try {
        const transform = evaluateClipTransform(clip, time, clips, new Set(hostSamplingStack), composition, runtimeHost);
        const value = (transform as unknown as Record<string, unknown>)[property];
        return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
      } finally {
        hostSamplingStack.delete(stackKey);
      }
    },
    sampleEffectProperty: (clipId, effectId, parameter, time) => {
      const clip = clipById(clipId);
      const effect = clip?.effects.find((candidate) => candidate.id === effectId);
      if (!clip || !effect || typeof effect.params[parameter] !== 'number') return undefined;
      const value = evaluateEffectParamValue(effect, parameter, getClipTimelineTime(clip, time));
      return Number.isFinite(value) ? value : undefined;
    },
    sampleNestedEffectProperty: (clipId, effectId, propertyId, time) => {
      const clip = clipById(clipId);
      const effect = clip?.effects.find((candidate) => candidate.id === effectId);
      if (!clip || !effect) return undefined;
      const findProperty = (groups: import('../types/editor').EffectPropertyGroup[]): import('../types/editor').EffectProperty | undefined => {
        for (const group of groups) {
          const found = group.properties?.find((property) => property.id === propertyId);
          if (found) return found;
          const nested = findProperty(group.groups ?? []);
          if (nested) return nested;
        }
        return undefined;
      };
      const property = findProperty(effect.propertyGroups ?? []);
      if (!property || typeof property.value !== 'number') return undefined;
      const value = interpolateKeyframes(property.keyframes, getClipTimelineTime(clip, time), property.value);
      return Number.isFinite(value) ? value : undefined;
    },
  };
  return runtimeHost;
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
    if (disableTransitions) break;
    const transition = incoming.transitionIn;
    if (!transition) continue;
    const outgoing = findAdjacentOutgoingClip(clips, incoming, fps);
    if (!outgoing) continue;
    const halfDuration = transition.duration / 2;
    if (playheadTime < incoming.start - halfDuration || playheadTime > incoming.start + halfDuration) continue;
    transitionMediaIds.add(outgoing.id);
    transitionMediaIds.add(incoming.id);
  }

  const activeMediaClips = clips.filter(
    (c) =>
      (c.kind === 'image' || c.kind === 'video') &&
      Boolean(c.src) &&
      ((playheadTime >= c.start && playheadTime <= c.start + c.duration) || transitionMediaIds.has(c.id))
  );

  await Promise.all(
    activeMediaClips.map(async (clip) => {
      if (!clip.src) return;
      if (clip.kind === 'image') {
        let img = cache.images.get(clip.src);
        if (!img) {
          img = new Image();
          img.crossOrigin = 'anonymous';
          img.src = clip.src;
          cache.images.set(clip.src, img);
        }
        if (!img.complete) {
          await new Promise<void>((resolve) => {
            const done = () => resolve();
            img!.addEventListener('load', done, { once: true });
            img!.addEventListener('error', done, { once: true });
            setTimeout(done, 1500);
          });
        }
      } else if (clip.kind === 'video') {
        let video = cache.videos.get(clip.src);
        if (!video) {
          video = document.createElement('video');
          video.src = clip.src;
          video.muted = true;
          video.playsInline = true;
          video.crossOrigin = 'anonymous';
          video.preload = 'auto';
          cache.videos.set(clip.src, video);
        }
        if (video.readyState < 2) {
          await new Promise<void>((resolve) => {
            const done = () => resolve();
            video!.addEventListener('loadeddata', done, { once: true });
            video!.addEventListener('error', done, { once: true });
            setTimeout(done, 2000);
          });
        }
        if (video.readyState >= 2) {
          if (!video.paused) video.pause();
          const target = Math.max(
            0,
            Math.min(
              video.duration || 0,
              clip.sourceIn + getClipLocalTime(clip, playheadTime)
            )
          );
          if (Math.abs(video.currentTime - target) > 0.03) {
            await new Promise<void>((resolve) => {
              const done = () => resolve();
              video!.addEventListener('seeked', done, { once: true });
              video!.currentTime = target;
              setTimeout(done, 450);
            });
          }
        }
      }
    })
  );
  const activeMatteClips = clips.filter((clip) =>
    clip.kind === 'video' &&
    clip.personMatte &&
    clip.personMatte.frameCount > 0 &&
    playheadTime >= clip.start &&
    playheadTime < clip.start + clip.duration
  );
  await Promise.all(activeMatteClips.map(async (clip) => {
    const matte = clip.personMatte;
    if (!matte) return;
    const revision = matte.revision ?? 0;
    if (cache.personMatteRevisions.get(clip.id) !== revision) {
      cache.personMatteFrames.set(clip.id, new Map());
      cache.personMatteRevisions.set(clip.id, revision);
    }
    let clipFrames = cache.personMatteFrames.get(clip.id);
    if (!clipFrames) {
      clipFrames = new Map();
      cache.personMatteFrames.set(clip.id, clipFrames);
    }
    const localTime = Math.max(0, Math.min(matte.durationSeconds, playheadTime - clip.start));
    const frameIndex = Math.max(0, Math.min(
      matte.frameCount - 1,
      Math.floor(localTime * matte.fps)
    ));
    if (clipFrames.has(frameIndex)) return;
    const frame = await getPersonMatteFrame(matte.id, frameIndex);
    if (!frame) {
      throw new Error(
        'The saved person matte frame ' + (frameIndex + 1) +
        ' is missing for clip "' + clip.name + '". Regenerate the matte before export.'
      );
    }
    clipFrames.set(frameIndex, frame);
    while (clipFrames.size > 24) {
      const oldest = clipFrames.keys().next().value;
      if (oldest === undefined) break;
      clipFrames.delete(oldest);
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
    } else if (fx.type === 'motionblur') {
      const amt = Math.max(0, fx.params.amount ?? 0);
      if (amt > 0) filters.push(`blur(${(amt * 0.22).toFixed(1)}px)`);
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
    } else if (fx.type === 'posterize') {
      const lv = Math.max(2, fx.params.levels ?? 6);
      const boost = 100 + (12 - Math.min(10, lv)) * 12;
      filters.push(`contrast(${boost}%)`);
    }
  }
  return filters.length > 0 ? filters.join(' ') : 'none';
}

function traceLayerMaskPath(ctx: CanvasRenderingContext2D, mask: LayerMask, layerW: number, layerH: number) {
  const mw = Math.max(12, (mask.width / 100) * layerW);
  const mh = Math.max(12, (mask.height / 100) * layerH);
  const mx = (mask.x / 100) * layerW;
  const my = (mask.y / 100) * layerH;
  const storedPaths = mask.paths?.length
    ? mask.paths
    : mask.points?.length
      ? [mask.points]
      : [];
  const paths = storedPaths.map((path) => path.map((point) => ({
    x: mx + (point.x / 100) * layerW,
    y: my + (point.y / 100) * layerH,
  })));
  ctx.beginPath();

  if (mask.shape === 'brush') {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(1, Math.min(300, mask.strokeWidth ?? 24));
    paths.forEach((path) => {
      if (!path.length) return;
      ctx.moveTo(path[0].x, path[0].y);
      if (path.length === 1) ctx.lineTo(path[0].x, path[0].y);
      else path.slice(1).forEach((point) => ctx.lineTo(point.x, point.y));
    });
    return;
  }

  if (mask.shape === 'pen' || mask.shape === 'lasso') {
    paths.filter((path) => path.length >= 3).forEach((path) => {
      ctx.moveTo(path[0].x, path[0].y);
      path.slice(1).forEach((point) => ctx.lineTo(point.x, point.y));
      ctx.closePath();
    });
    return;
  }

  if (mask.shape === 'line') {
    paths.filter((path) => path.length >= 2).forEach((path) => {
      const start = path[0];
      const end = path[path.length - 1];
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const length = Math.max(1, Math.hypot(dx, dy));
      const reach = Math.hypot(layerW, layerH) * 2;
      const nx = -dy / length;
      const ny = dx / length;
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(end.x, end.y);
      ctx.lineTo(end.x + nx * reach, end.y + ny * reach);
      ctx.lineTo(start.x + nx * reach, start.y + ny * reach);
      ctx.closePath();
    });
    return;
  }

  if (mask.shape === 'curve') {
    paths.filter((path) => path.length >= 2).forEach((path) => {
      const start = path[0];
      const end = path[path.length - 1];
      const middle = path.length >= 3
        ? path[Math.floor(path.length / 2)]
        : { x: (start.x + end.x) / 2 - (end.y - start.y) * 0.18, y: (start.y + end.y) / 2 + (end.x - start.x) * 0.18 };
      const startDx = middle.x - start.x;
      const startDy = middle.y - start.y;
      const endDx = end.x - middle.x;
      const endDy = end.y - middle.y;
      const startLength = Math.max(1, Math.hypot(startDx, startDy));
      const endLength = Math.max(1, Math.hypot(endDx, endDy));
      const reach = Math.hypot(layerW, layerH) * 2;
      ctx.moveTo(start.x, start.y);
      ctx.quadraticCurveTo(middle.x, middle.y, end.x, end.y);
      ctx.lineTo(end.x - (endDy / endLength) * reach, end.y + (endDx / endLength) * reach);
      ctx.lineTo(start.x - (startDy / startLength) * reach, start.y + (startDx / startLength) * reach);
      ctx.closePath();
    });
    return;
  }

  if (mask.shape === 'ellipse') {
    ctx.ellipse(mx, my, mw / 2, mh / 2, 0, 0, Math.PI * 2);
  } else if (mask.shape === 'rounded-rect') {
    const radius = Math.max(4, Math.min(mw, mh) * 0.14);
    ctx.roundRect(mx - mw / 2, my - mh / 2, mw, mh, radius);
  } else {
    ctx.rect(mx - mw / 2, my - mh / 2, mw, mh);
  }
}

/** One-dimensional sliding-window morphology, used twice for a fast separable grow/shrink. */
function filterMaskAlphaAxis(
  source: Uint8Array,
  target: Uint8Array,
  width: number,
  height: number,
  radius: number,
  dilate: boolean,
  horizontal: boolean
) {
  const length = horizontal ? width : height;
  const lineCount = horizontal ? height : width;
  const deque = new Int32Array(length + radius * 2 + 2);
  for (let line = 0; line < lineCount; line++) {
    let head = 0;
    let tail = 0;
    for (let position = -radius; position < length + radius; position++) {
      const samplePosition = Math.max(0, Math.min(length - 1, position));
      const sampleIndex = horizontal ? line * width + samplePosition : samplePosition * width + line;
      const sample = source[sampleIndex];
      while (tail > head) {
        const previousPosition = deque[tail - 1];
        const previousSamplePosition = Math.max(0, Math.min(length - 1, previousPosition));
        const previousIndex = horizontal ? line * width + previousSamplePosition : previousSamplePosition * width + line;
        const previous = source[previousIndex];
        if (dilate ? previous > sample : previous < sample) break;
        tail--;
      }
      deque[tail++] = position;
      const center = position - radius;
      const windowStart = center - radius;
      while (tail > head && deque[head] < windowStart) head++;
      if (center >= 0 && center < length && tail > head) {
        const extremePosition = Math.max(0, Math.min(length - 1, deque[head]));
        const outputIndex = horizontal ? line * width + center : center * width + line;
        const inputIndex = horizontal ? line * width + extremePosition : extremePosition * width + line;
        target[outputIndex] = source[inputIndex];
      }
    }
  }
}

/** Expands or contracts mask alpha without changing source artwork pixels. */
function applyMaskMorphology(maskCtx: CanvasRenderingContext2D, width: number, height: number, grow: number) {
  const radius = Math.min(12, Math.max(0, Math.round(Math.abs(grow))));
  if (radius === 0) return;
  const image = maskCtx.getImageData(0, 0, width, height);
  const alpha = new Uint8Array(width * height);
  for (let index = 0; index < alpha.length; index++) alpha[index] = image.data[index * 4 + 3];
  const horizontal = new Uint8Array(alpha.length);
  const result = new Uint8Array(alpha.length);
  const dilate = grow > 0;
  filterMaskAlphaAxis(alpha, horizontal, width, height, radius, dilate, true);
  filterMaskAlphaAxis(horizontal, result, width, height, radius, dilate, false);
  for (let index = 0; index < result.length; index++) image.data[index * 4 + 3] = result[index];
  maskCtx.putImageData(image, 0, 0);
}

/** Builds image-driven masks from source luminance/alpha; unavailable cross-origin pixels safely fall back to geometry. */
function applyProceduralLayerMask(
  layerCanvas: HTMLCanvasElement,
  maskCanvas: HTMLCanvasElement,
  mask: LayerMask,
  width: number,
  height: number
) {
  if (!mask.generator || mask.generator === 'none') return;
  const sourceCtx = layerCanvas.getContext('2d', { willReadFrequently: true });
  const maskCtx = maskCanvas.getContext('2d', { willReadFrequently: true });
  if (!sourceCtx || !maskCtx) return;
  try {
    const source = sourceCtx.getImageData(0, 0, width, height);
    const output = maskCtx.getImageData(0, 0, width, height);
    const amount = Math.max(0, Math.min(1, (mask.generatorAmount ?? 65) / 100));
    const sourceData = source.data;
    const outputData = output.data;
    const luminanceAt = (x: number, y: number) => {
      const sx = Math.max(0, Math.min(width - 1, x));
      const sy = Math.max(0, Math.min(height - 1, y));
      const offset = (sy * width + sx) * 4;
      return sourceData[offset] * 0.2126 + sourceData[offset + 1] * 0.7152 + sourceData[offset + 2] * 0.0722;
    };
    const seededNoise = (x: number, y: number) => {
      const value = Math.sin((x + 17) * 12.9898 + (y + 31) * 78.233) * 43758.5453;
      return value - Math.floor(value);
    };

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const offset = (y * width + x) * 4;
        const baseAlpha = outputData[offset + 3];
        if (baseAlpha === 0) continue;
        const luminance = luminanceAt(x, y);
        const left = luminanceAt(x - 2, y);
        const right = luminanceAt(x + 2, y);
        const up = luminanceAt(x, y - 2);
        const down = luminanceAt(x, y + 2);
        const neighborhood = (left + right + up + down) / 4;
        const gradient = Math.min(255, Math.hypot(right - left, down - up) * 0.5);
        const noise = seededNoise(x, y);
        let generated = 1;
        switch (mask.generator) {
          case 'cavity':
            generated = Math.max(0, Math.min(1, 0.5 + ((neighborhood - luminance) / 100)));
            break;
          case 'curvature':
            generated = Math.max(0, Math.min(1, gradient / 110));
            break;
          case 'ao':
            generated = Math.max(0, Math.min(1, 1 - luminance / 255));
            break;
          case 'normal':
            generated = Math.max(0, Math.min(1, 0.5 + ((down - up) / 255)));
            break;
          case 'noise':
            generated = noise;
            break;
          case 'alpha':
            generated = sourceData[offset + 3] / 255;
            break;
          case 'smart-dirt':
            generated = Math.max(0, Math.min(1, (1 - luminance / 255) * 0.72 + noise * 0.28));
            break;
          case 'smart-rust':
            generated = Math.max(0, Math.min(1, Math.max(0, (neighborhood - luminance) / 100) * 0.72 + noise * 0.28));
            break;
          case 'linear-field':
            generated = x / Math.max(1, width - 1);
            break;
          case 'radial-field': {
            const distance = Math.hypot(x - width / 2, y - height / 2);
            generated = Math.max(0, 1 - distance / Math.max(1, Math.hypot(width, height) / 2));
            break;
          }
        }
        const factor = 1 - amount + generated * amount;
        outputData[offset + 3] = Math.round(baseAlpha * factor * (sourceData[offset + 3] / 255));
      }
    }
    maskCtx.putImageData(output, 0, 0);
  } catch {
    // Cross-origin media may taint the canvas; keep the geometric mask usable.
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
  const maskCtx = maskCanvas.getContext('2d', { willReadFrequently: true });
  const layerCtx = layerCanvas.getContext('2d', { willReadFrequently: true });
  if (!maskCtx || !layerCtx) return;

  maskCtx.save();
  maskCtx.setTransform(1, 0, 0, 1, 0, 0);
  maskCtx.clearRect(0, 0, layerW, layerH);
  maskCtx.globalCompositeOperation = 'source-over';
  maskCtx.globalAlpha = 1;
  maskCtx.filter = 'none';
  if (mask.inverted) {
    maskCtx.fillStyle = '#FFFFFF';
    maskCtx.fillRect(0, 0, layerW, layerH);
  }
  maskCtx.setTransform(maskTransform);
  maskCtx.globalCompositeOperation = mask.inverted ? 'destination-out' : 'source-over';
  const feather = Math.max(0, Math.min(120, (mask.feather ?? 0) + (mask.smooth ?? 0)));
  maskCtx.filter = feather > 0 ? `blur(${feather}px)` : 'none';
  maskCtx.fillStyle = '#FFFFFF';
  maskCtx.strokeStyle = '#FFFFFF';
  traceLayerMaskPath(maskCtx, mask, layerW, layerH);
  if (mask.shape === 'brush' && ((mask.paths?.reduce((count, path) => count + path.length, 0) ?? mask.points?.length ?? 0) > 0)) maskCtx.stroke();
  else maskCtx.fill();
  maskCtx.restore();

  applyProceduralLayerMask(layerCanvas, maskCanvas, mask, layerW, layerH);
  if (mask.vectorGraph) {
    try {
      const image = maskCtx.getImageData(0, 0, layerW, layerH);
      for (let y = 0; y < layerH; y++) {
        for (let x = 0; x < layerW; x++) {
          const offset = (y * layerW + x) * 4;
          const vectorCoverage = evaluateVectorMaskGraph(
            mask.vectorGraph,
            (x + 0.5) / Math.max(1, layerW),
            (y + 0.5) / Math.max(1, layerH)
          );
          image.data[offset + 3] = Math.round(image.data[offset + 3] * vectorCoverage);
        }
      }
      maskCtx.putImageData(image, 0, 0);
    } catch {
      // Keep the last valid vector/raster mask surface if readback is unavailable.
    }
  }
  applyMaskMorphology(maskCtx, layerW, layerH, mask.grow ?? 0);

  const sharpen = Math.max(0, Math.min(100, mask.sharpen ?? 0));
  if (sharpen > 0) {
    try {
      const image = maskCtx.getImageData(0, 0, layerW, layerH);
      const contrast = 1 + sharpen / 24;
      for (let index = 3; index < image.data.length; index += 4) {
        const alpha = image.data[index] / 255;
        image.data[index] = Math.max(0, Math.min(255, Math.round((alpha - 0.5) * contrast * 255 + 127.5)));
      }
      maskCtx.putImageData(image, 0, 0);
    } catch {
      // Keep the last valid alpha surface if readback is blocked by browser security.
    }
  }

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
  const source = new Uint8ClampedArray(data);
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
  | 'filmdamage' | 'vhs' | 'lensdistortion' | 'bevelalpha' | 'channelshift' | 'mattechoker';

function renderAdvancedPixelEffect(
  ctx: CanvasRenderingContext2D,
  mediaCache: MediaCache,
  width: number,
  height: number,
  fx: EffectItem,
  time: number
): boolean {
  const supported: AdvancedEffectType[] = [
    'blackwhite', 'exposure', 'vibrance', 'duotone', 'channelmixer',
    'noise', 'scanlines', 'halftone', 'channelshift', 'bevelalpha', 'mattechoker',
  ];
  if (!supported.includes(fx.type as AdvancedEffectType)) return false;
  const scale = Math.min(1, 960 / Math.max(1, width), 540 / Math.max(1, height));
  const sw = Math.max(1, Math.round(width * scale));
  const sh = Math.max(1, Math.round(height * scale));
  const scratch = getScratchCanvas(mediaCache, 'advanced-pixels-' + fx.type, sw, sh);
  const work = scratch.getContext('2d', { willReadFrequently: true });
  if (!work) return true;
  work.drawImage(ctx.canvas, 0, 0, sw, sh);
  const image = work.getImageData(0, 0, sw, sh);
  const source = new Uint8ClampedArray(image.data);
  const data = image.data;
  const p = fx.params;
  const luma = (i: number) => source[i] * 0.2126 + source[i + 1] * 0.7152 + source[i + 2] * 0.0722;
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
  time: number
): boolean {
  const supported: AdvancedEffectType[] = ['bulge', 'spherize', 'twirl', 'ripple', 'offset', 'kaleidoscope', 'turbulentdisplace', 'lensdistortion'];
  if (!supported.includes(fx.type as AdvancedEffectType)) return false;
  const scale = Math.min(1, 800 / Math.max(1, width), 450 / Math.max(1, height));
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

function applyNativeOpenFxPostEffect(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  fx: EffectItem,
  time: number,
  mediaCache: MediaCache
): boolean {
  const identifier = fx.nativeOfxIdentifier;
  if (!identifier) return false;
  const renderer = mediaCache.nativeOfxRenderer;
  if (!renderer || width < 1 || height < 1 || width > 4096 || height > 4096) return true;

  let source: ImageData;
  try {
    source = ctx.getImageData(0, 0, width, height);
  } catch {
    // Cross-origin/tainted frames are not passed to native code.
    return true;
  }

  // Fingerprint the actual upstream pixels as well as effect/time/parameter state.
  // This makes cache entries safe when the source frame, an earlier effect, or a
  // keyframed OFX parameter changes while the clip ID remains stable.
  let hash = 2166136261;
  for (let index = 0; index < source.data.length; index++) {
    hash ^= source.data[index];
    hash = Math.imul(hash, 16777619);
  }
  const parameters: Record<string, NativeOfxParameterValue> = {};
  for (const [key, raw] of Object.entries(fx.params ?? {})) {
    if (/^[A-Za-z_][A-Za-z0-9_.:-]{0,127}$/.test(key) && Number.isFinite(raw)) {
      parameters[key] = raw;
    }
  }
  for (const [key, raw] of Object.entries(fx.nativeOfxVectorParams ?? {})) {
    if (/^[A-Za-z_][A-Za-z0-9_.:-]{0,127}$/.test(key) &&
        Array.isArray(raw) && raw.length >= 2 && raw.length <= 4 &&
        raw.every((component) => Number.isFinite(component))) {
      parameters[key] = raw.slice();
    }
  }
  const parameterKey = JSON.stringify(Object.keys(parameters).sort().map((key) => [key, parameters[key]]));
  const cacheKey = [
    fx.id, identifier, fx.nativeOfxContext ?? 'OfxImageEffectContextFilter', time.toFixed(5), width + 'x' + height,
    (hash >>> 0).toString(16), parameterKey,
  ].join('|');

  const cached = mediaCache.nativeOfxFrames.get(cacheKey);
  if (cached && cached.width === width && cached.height === height) {
    ctx.putImageData(new ImageData(new Uint8ClampedArray(cached.pixels), width, height), 0, 0);
    mediaCache.nativeOfxFrames.delete(cacheKey);
    mediaCache.nativeOfxFrames.set(cacheKey, cached);
    return true;
  }

  if (mediaCache.nativeOfxFailed.has(cacheKey)) return true;
  if (!mediaCache.nativeOfxPending.has(cacheKey)) {
    const input = source.data.slice().buffer;
    const request = renderer({
      identifier,
      context: fx.nativeOfxContext ?? 'OfxImageEffectContextFilter',
      width,
      height,
      fps: mediaCache.nativeOfxFps ?? 30,
      timeSeconds: Math.max(0, time),
      pixelAspect: 1,
      parameters,
      rgba: input,
    }).then((result) => {
      if (result.width !== width || result.height !== height ||
          result.format !== 'RGBA8' || result.rgba.byteLength !== width * height * 4) {
        throw new Error('The native OFX helper returned an invalid RGBA8 timeline frame.');
      }
      const pixels = new Uint8ClampedArray(result.rgba.slice(0));
      mediaCache.nativeOfxFrames.set(cacheKey, { width, height, pixels });
      while (mediaCache.nativeOfxFrames.size > 48) {
        const oldest = mediaCache.nativeOfxFrames.keys().next().value;
        if (!oldest) break;
        mediaCache.nativeOfxFrames.delete(oldest);
      }
    }).catch((error) => {
      // Keep the current frame unmodified when a plug-in rejects this frame.
      // The same frame is not retried continuously; a time/parameter/input change
      // generates a new cache key and allows a fresh render attempt.
      mediaCache.nativeOfxFailed.add(cacheKey);
      while (mediaCache.nativeOfxFailed.size > 96) {
        const oldest = mediaCache.nativeOfxFailed.values().next().value;
        if (!oldest) break;
        mediaCache.nativeOfxFailed.delete(oldest);
      }
      console.warn('[Kinetix OFX]', fx.name, error instanceof Error ? error.message : String(error));
    }).finally(() => {
      mediaCache.nativeOfxPending.delete(cacheKey);
      mediaCache.nativeOfxOnReady?.();
    });
    mediaCache.nativeOfxPending.set(cacheKey, request);
  }
  // While native rendering is in flight, preserve the last fully rendered input.
  // The preview/export wrapper re-renders as soon as the native frame is ready.
  return true;
}

function applyAdvancedPostEffect(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  fx: EffectItem,
  time: number,
  mediaCache: MediaCache,
  nativeTime = time
): boolean {
  if (fx.nativeOfxIdentifier) {
    return applyNativeOpenFxPostEffect(ctx, width, height, fx, nativeTime, mediaCache);
  }
  const type = fx.type as AdvancedEffectType;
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
    const rendered = renderRegisteredPluginEffect(fx, input, ctx, { width, height, time, quality: 'preview' });
    if (!rendered) ctx.drawImage(input, 0, 0, width, height);
    ctx.restore();
    return true;
  }
  if (renderAdvancedPixelEffect(ctx, mediaCache, width, height, fx, time)) return true;
  if (renderAdvancedWarpEffect(ctx, mediaCache, width, height, fx, time)) return true;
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
      const passes = Math.max(1, Math.min(8, Math.round(p.iterations ?? 2)));
      ctx.filter = 'blur(' + (Math.max(0, p.radius ?? 12) / Math.sqrt(passes)) + 'px)';
      for (let index = 0; index < passes; index++) ctx.drawImage(source, 0, 0);
    } else if (type === 'directionalblur' || type === 'crossblur') {
      ctx.clearRect(0, 0, width, height);
      const passes = type === 'crossblur' ? 14 : 18;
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
  nativeTime = time
) {
  for (const fx of effects) {
    if (!fx.enabled) continue;
    if (applyAdvancedPostEffect(ctx, width, height, fx, time, mediaCache, nativeTime)) continue;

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
        for (let pass = 1; pass <= 8; pass++) {
          ctx.globalAlpha = 0.075;
          const scale = 1 + amount * pass * 0.012;
          ctx.save();
          ctx.scale(scale, scale);
          ctx.drawImage(snap, -cx, -cy);
          ctx.restore();
        }
        ctx.restore();
      }
    } else if (fx.type === 'vignette') {
      const amount = Math.min(1, Math.max(0, (fx.params.amount ?? 50) / 100));
      const softness = Math.min(1, Math.max(0.1, (fx.params.softness ?? 65) / 100));
      const outerRadius = Math.hypot(width, height) * 0.54;
      const innerRadius = outerRadius * (0.25 + softness * 0.45);
      const grad = ctx.createRadialGradient(
        width / 2,
        height / 2,
        innerRadius,
        width / 2,
        height / 2,
        outerRadius
      );
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, `rgba(0,0,0,${amount * 0.9})`);
      ctx.save();
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    } else if (fx.type === 'tint') {
      const amt = Math.min(0.6, (fx.params.amount ?? 35) / 100);
      const warmth = fx.params.warmth ?? 25;
      ctx.save();
      ctx.globalCompositeOperation = 'color';
      ctx.fillStyle =
        warmth >= 0
          ? `rgba(245, 158, 11, ${amt})`
          : `rgba(56, 189, 248, ${amt})`;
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
      const bright = Math.min(1, (fx.params.brightness ?? 65) / 100);
      const fxX = ((fx.params.x ?? 50) / 100) * width;
      const fxY = ((fx.params.y ?? 35) / 100) * height;
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const radial = ctx.createRadialGradient(fxX, fxY, 2, fxX, fxY, width * 0.35);
      radial.addColorStop(0, `rgba(255, 240, 210, ${0.85 * bright})`);
      radial.addColorStop(0.25, `rgba(96, 165, 250, ${0.35 * bright})`);
      radial.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = radial;
      ctx.fillRect(0, 0, width, height);

      // Anamorphic horizontal streak
      const streak = ctx.createLinearGradient(0, fxY, width, fxY);
      streak.addColorStop(0, 'rgba(59,130,246,0)');
      streak.addColorStop(0.5, `rgba(147,197,253,${0.48 * bright})`);
      streak.addColorStop(1, 'rgba(59,130,246,0)');
      ctx.fillStyle = streak;
      ctx.fillRect(0, fxY - 4, width, 8);
      ctx.restore();
    } else if (fx.type === 'filmgrain') {
      const amt = Math.min(0.3, (fx.params.amount ?? 18) / 250);
      const size = Math.max(2, fx.params.size ?? 2);
      ctx.save();
      ctx.fillStyle = `rgba(255,255,255,${amt})`;
      for (let i = 0; i < 180; i++) {
        const gx = ((Math.sin(i * 91.7 + time * 17) + 1) * 0.5) * width;
        const gy = ((Math.cos(i * 47.3 + time * 29) + 1) * 0.5) * height;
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
    }
  }
}

function applyChromaKeyToSource(
  cache: MediaCache,
  source: HTMLImageElement | HTMLVideoElement,
  w: number,
  h: number,
  hueTargetDeg: number,
  tolerance: number,
  softness: number
): HTMLCanvasElement {
  const bw = Math.max(1, Math.min(640, Math.round(w)));
  const bh = Math.max(1, Math.min(360, Math.round(h)));
  const buf = getScratchCanvas(cache, 'chromakey_tmp', bw, bh);
  const bctx = buf.getContext('2d');
  if (!bctx) return buf;
  bctx.drawImage(source, 0, 0, bw, bh);
  const imgData = bctx.getImageData(0, 0, bw, bh);
  const d = imgData.data;
  const targetIsGreen = hueTargetDeg >= 75 && hueTargetDeg <= 170;
  const tol = Math.max(8, tolerance);
  const soft = Math.max(4, softness);

  for (let i = 0; i < d.length; i += 4) {
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    const diff = targetIsGreen
      ? g - Math.max(r, b)
      : b - Math.max(r, g);
    if (diff > tol) {
      d[i + 3] = 0;
    } else if (diff > tol - soft) {
      const alpha = Math.max(0, Math.min(1, (tol - diff) / soft));
      d[i + 3] = Math.round(d[i + 3] * alpha);
      if (targetIsGreen) d[i + 1] = Math.min(d[i + 1], Math.max(r, b) + 6);
    }
  }
  bctx.putImageData(imgData, 0, 0);
  return buf;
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
  /** Higher tessellation for offline output; interactive preview remains lightweight. */
  perspectiveQuality?: 'preview' | 'balanced' | 'master';
  viewportOrbit?: ViewportOrbitState;
  /** Extra editable stage around the sequence frame, in composition pixels. Preview only. */
  previewOverflow?: number;
  /** Internal-only recursion guard: nested sample renders use source sampling, not another full composite render. */
  expressionSamplingDisabled?: boolean;
  /** Internal-only clip filter; other clips remain available to expressions and parent transforms. */
  renderClipIds?: string[];
  /** Internal-only list of clips whose native effect/color-grade stack is bypassed for pre-effect sampling. */
  clipIdsWithoutEffects?: string[];
  /** Internal-only switch to render an isolated sample without replaying edit-point transitions. */
  disableTransitions?: boolean;
  /** Native OpenFX bridge, available in desktop builds after the user scans a trusted plug-in folder. */
  nativeOfxRenderer?: NativeOfxRenderer;
  /** Internal shared cycle/budget object for recursive sampleImage rendering. */
  expressionSampleRuntime?: ExpressionSampleRuntime;
  /** Immutable caller ancestry; separate per request to allow independent parallel sample calls. */
  expressionSamplePath?: string[];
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
  orbit: ViewportOrbitState = { yaw: 34, pitch: 24, zoom: 1, panX: 0, panY: 0 },
  composition?: CompositionSettings,
  runtimeHost?: ExpressionRuntimeHost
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
    const world = resolveWorldTransform(clip, clips, playheadTime, composition, runtimeHost);
    const isSelected = clip.id === selectedClipId;
    const orientation = world.orientation ?? quaternionFromEuler(world.rotationX, world.rotationY, world.rotation);
    const origin = { x: world.x, y: world.y, z: world.z };

    ctx.save();
    if (clip.kind === 'camera') {
      const props = clip.cameraProps;
      let cameraOrientation = orientation;
      if (props?.useTarget) {
        const cameraPosition = { x: world.x, y: world.y, z: -900 + world.z };
        const direction = {
          x: props.lookAtX - cameraPosition.x,
          y: props.lookAtY - cameraPosition.y,
          z: props.lookAtZ - cameraPosition.z,
        };
        const yaw = Math.atan2(direction.x, direction.z) * 180 / Math.PI;
        const pitch = -Math.atan2(direction.y, Math.max(0.0001, Math.hypot(direction.x, direction.z))) * 180 / Math.PI;
        cameraOrientation = quaternionFromEuler(pitch, yaw, world.rotation);
      }
      const cameraOrigin = { x: world.x, y: world.y, z: -900 + world.z };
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
      const shapeTransform = clip.kind === 'shape' ? evaluateClipTransform(clip, playheadTime, clips, new Set(), composition, runtimeHost) : null;
      const baseW = clip.shapeProps
        ? (shapeTransform?.shapeWidth ?? clip.shapeProps.width)
        : clip.kind === 'text' ? Math.max(180, (clip.textProps?.text.length ?? 12) * (clip.textProps?.fontSize ?? 28) * 0.62) : 180;
      const baseH = clip.shapeProps
        ? (shapeTransform?.shapeHeight ?? clip.shapeProps.height)
        : clip.kind === 'text' ? Math.max(48, (clip.textProps?.fontSize ?? 28) * 1.5) : 100;
      const halfW = baseW * world.scale / 200;
      const halfH = baseH * world.scale / 200;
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
        ? Math.max(0, Math.min(2000, (clip.shapeProps?.depth ?? 0) * world.scale / 100))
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
      ctx.restore();
    }
    ctx.restore();
  }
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
    viewportOrbit = { yaw: 34, pitch: 24, zoom: 1, panX: 0, panY: 0 },
    previewOverflow = 0,
    perspectiveQuality = 'preview',
    expressionSamplingDisabled = false,
    renderClipIds,
    clipIdsWithoutEffects = [],
    disableTransitions = false,
    nativeOfxRenderer,
    expressionSampleRuntime: inheritedSampleRuntime,
    expressionSamplePath: inheritedSamplePath = [],
  } = options;

  // Top-level frames own the lifecycle of private sample-video caches. Nested sample
  // renders share that private cache, but never share or seek active preview videos.
  const sampleRuntime = inheritedSampleRuntime ?? createExpressionSampleRuntime();
  if (nativeOfxRenderer) mediaCache.nativeOfxRenderer = nativeOfxRenderer;
  mediaCache.nativeOfxFps = composition.fps;
  if (onMediaLoaded) mediaCache.nativeOfxOnReady = onMediaLoaded;
  if (!expressionSamplingDisabled && !inheritedSampleRuntime) {
    mediaCache.expressionSampleRuntime = sampleRuntime;
    const previousScene = mediaCache.expressionSampleScene;
    const sceneMatches = previousScene &&
      previousScene.composition === composition &&
      previousScene.clips.length === clips.length &&
      previousScene.clips.every((clip, index) => clip === clips[index]) &&
      previousScene.tracks.length === tracks.length &&
      previousScene.tracks.every((track, index) => track === tracks[index]);
    if (!sceneMatches) {
      for (const videoMap of mediaCache.expressionSampleVideos.values()) {
        for (const video of videoMap.values()) {
          try {
            video.pause();
            video.removeAttribute('src');
            video.load();
          } catch {
            // A detached or already-disposed sample decoder is safe to discard.
          }
        }
      }
      mediaCache.expressionSampleVideos.clear();
      mediaCache.expressionSampleImages.clear();
      mediaCache.expressionSampleQueues.clear();
      mediaCache.expressionSampleScene = {
        composition,
        clips: [...clips],
        tracks: [...tracks],
      };
    }
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const { width, height } = composition;
  const expressionHost = createExpressionRuntimeHost(mediaCache, clips, composition, tracks);
  const renderClipIdSet = renderClipIds ? new Set(renderClipIds) : null;
  const effectSuppressionSet = new Set(clipIdsWithoutEffects);
  type RenderedExpressionSampleFrame = {
    canvas: HTMLCanvasElement;
    cache: MediaCache;
    target: TimelineClip;
    clips: TimelineClip[];
    renderClipIds: string[];
    mediaClips: TimelineClip[];
  };
  const renderedExpressionSampleFrames = new Map<string, RenderedExpressionSampleFrame>();

  const renderExpressionSampleFrame = (
    clipId: string,
    sampleTime: number,
    postEffect: boolean,
    waitForMedia: boolean
  ): RenderedExpressionSampleFrame | null => {
    const target = clips.find((clip) => clip.id === clipId);
    if (!target || target.kind === 'camera' || target.kind === 'light' || target.kind === 'audio') return null;
    const stackKey = clipId + ':' + sampleTime.toFixed(5);
    const cacheKey = (waitForMedia ? 'async:' : 'sync:') + stackKey + ':' + (postEffect ? 'post' : 'pre');

    const videoTracksForSample = tracks.filter((track) => track.kind === 'video');
    const targetTrackIndex = videoTracksForSample.findIndex((track) => track.id === target.trackId);
    if (targetTrackIndex < 0) return null;
    const activeAtSampleTime = (clip: TimelineClip) =>
      sampleTime >= clip.start && sampleTime <= clip.start + clip.duration;

    const renderIds = new Set<string>();
    if (target.kind === 'adjustment') {
      // An adjustment layer has no independent pixels: sample the composite beneath it
      // and apply this adjustment plus lower adjustments in the normal render order.
      for (const clip of clips) {
        const trackIndex = videoTracksForSample.findIndex((track) => track.id === clip.trackId);
        if (trackIndex >= targetTrackIndex && trackIndex >= 0 && activeAtSampleTime(clip) &&
            clip.kind !== 'camera' && clip.kind !== 'light' && clip.kind !== 'audio') {
          renderIds.add(clip.id);
        }
      }
    } else {
      renderIds.add(target.id);
      // Isolate the requested layer, but keep adjustment layers above it because
      // they are part of the visible rendered result at that layer's stack position.
      if (postEffect) {
        for (const clip of clips) {
          const trackIndex = videoTracksForSample.findIndex((track) => track.id === clip.trackId);
          if (clip.kind === 'adjustment' && trackIndex >= 0 && trackIndex < targetTrackIndex && activeAtSampleTime(clip)) {
            renderIds.add(clip.id);
          }
        }
      }
      // Transitions are intentionally suppressed in an isolated layer sample. The
      // target's own source/effects are sampled, not its neighbouring edit-point clip.
    }

    // Keep all clips in the nested scene so expressions, parenting, camera and lights
    // can resolve references; renderClipIds limits which visual layers are actually drawn.
    const sampleTarget = target.kind === 'adjustment'
      ? target
      : { ...target, blendMode: 'normal' as const };
    const sampleClips = clips.map((clip) => clip.id === target.id ? sampleTarget : clip);
    const matteTrack = target.trackMatte && target.trackMatte !== 'none'
      ? videoTracksForSample[Math.max(0, targetTrackIndex - 1)]
      : undefined;
    const sceneMedia = sampleClips.filter((clip) =>
      renderIds.has(clip.id) ||
      (matteTrack && clip.trackId === matteTrack.id &&
        clip.kind !== 'camera' && clip.kind !== 'light' && clip.kind !== 'adjustment' &&
        activeAtSampleTime(clip))
    );
    const mediaClips = sceneMedia.filter((clip) =>
      (clip.kind === 'image' || clip.kind === 'video') && activeAtSampleTime(clip)
    );
    const cached = renderedExpressionSampleFrames.get(cacheKey);
    if (cached) return cached;

    const sampleCanvas = document.createElement('canvas');
    const sampleCache = createMediaCache();
    // Keep decoded source images per sampled layer/effect mode so first-time hidden
    // source loads survive the repaint triggered by onMediaLoaded.
    const sampleImageCacheKey = clipId + ':' + (postEffect ? 'post' : 'pre');
    let privateImages = mediaCache.expressionSampleImages.get(sampleImageCacheKey);
    if (!privateImages) {
      privateImages = new Map(mediaCache.images);
      mediaCache.expressionSampleImages.set(sampleImageCacheKey, privateImages);
    } else {
      mediaCache.expressionSampleImages.delete(sampleImageCacheKey);
      mediaCache.expressionSampleImages.set(sampleImageCacheKey, privateImages);
    }
    sampleCache.images = privateImages;

    // Keep one isolated decoder pool per sampled layer/effect mode, not per frame.
    // A moving sampleTime can therefore seek these private videos without touching
    // the active preview element or repeatedly creating video decoders.
    const sampleVideoCacheKey = sampleImageCacheKey + '|' + (waitForMedia ? 'async' : 'sync');
    let privateVideos = mediaCache.expressionSampleVideos.get(sampleVideoCacheKey);
    if (!privateVideos) {
      privateVideos = new Map();
      mediaCache.expressionSampleVideos.set(sampleVideoCacheKey, privateVideos);
    } else {
      // Refresh insertion order for bounded LRU cleanup.
      mediaCache.expressionSampleVideos.delete(sampleVideoCacheKey);
      mediaCache.expressionSampleVideos.set(sampleVideoCacheKey, privateVideos);
    }
    sampleCache.videos = privateVideos;
    while (mediaCache.expressionSampleVideos.size > 24) {
      const oldestKey = mediaCache.expressionSampleVideos.keys().next().value;
      if (!oldestKey) break;
      const oldestVideos = mediaCache.expressionSampleVideos.get(oldestKey);
      mediaCache.expressionSampleVideos.delete(oldestKey);
      for (const video of oldestVideos?.values() ?? []) {
        try {
          video.pause();
          video.removeAttribute('src');
          video.load();
        } catch {
          // Ignore cleanup errors from disposed browser media elements.
        }
      }
      const oldestImageKey = oldestKey.split('|')[0];
      const hasSiblingVideoPool = [...mediaCache.expressionSampleVideos.keys()].some((key) =>
        key.startsWith(oldestImageKey + '|')
      );
      if (!hasSiblingVideoPool) mediaCache.expressionSampleImages.delete(oldestImageKey);
    }
    sampleCache.personMatteFrames = new Map(
      [...mediaCache.personMatteFrames.entries()].map(([id, frames]) => [id, new Map(frames)])
    );
    sampleCache.personMatteRevisions = new Map(mediaCache.personMatteRevisions);

    // Nested sample renders use their own frame buffers/media elements, but share
    // the expression recursion budget and native OFX caches with the parent render.
    sampleCache.expressionSampleRuntime = sampleRuntime;
    sampleCache.expressionSampleImages = mediaCache.expressionSampleImages;
    sampleCache.expressionSampleVideos = mediaCache.expressionSampleVideos;
    sampleCache.expressionSampleQueues = mediaCache.expressionSampleQueues;
    sampleCache.nativeOfxRenderer = mediaCache.nativeOfxRenderer;
    sampleCache.nativeOfxFrames = mediaCache.nativeOfxFrames;
    sampleCache.nativeOfxPending = mediaCache.nativeOfxPending;
    sampleCache.nativeOfxFailed = mediaCache.nativeOfxFailed;
    sampleCache.nativeOfxFps = mediaCache.nativeOfxFps;
    sampleCache.nativeOfxOnReady = mediaCache.nativeOfxOnReady;

    const renderOptions = () => ({
      canvas: sampleCanvas,
      composition,
      tracks,
      clips: sampleClips,
      playheadTime: sampleTime,
      selectedClipId: null,
      showSafeMargins: false,
      showTransparencyGrid: true,
      showWireframes: false,
      cameraAngle: 'active' as const,
      isPlaying: false,
      mediaCache: sampleCache,
      onMediaLoaded,
      drawGizmo: false,
      activeTool: 'select' as const,
      renderScale: 1,
      perspectiveQuality: 'preview' as const,
      nativeOfxRenderer: mediaCache.nativeOfxRenderer,
      expressionSampleRuntime: sampleRuntime,
      expressionSamplePath: [...inheritedSamplePath, clipId],
      expressionSamplingDisabled: false,
      renderClipIds: [...renderIds],
      clipIdsWithoutEffects: postEffect ? [] : [target.id],
      disableTransitions: true,
    });
    const render = () => renderCompositionFrame(renderOptions());
    const frame: RenderedExpressionSampleFrame = {
      canvas: sampleCanvas,
      cache: sampleCache,
      target,
      clips: sampleClips,
      renderClipIds: [...renderIds],
      mediaClips,
    };
    if (!waitForMedia) {
      render();
      renderedExpressionSampleFrames.set(cacheKey, frame);
    }
    return frame;
  };

  const sampleRenderedLayerPixels = (
    clipId: string,
    point: number[],
    radius: number[],
    sampleTime: number,
    frameCanvas: HTMLCanvasElement,
    samplingTarget: TimelineClip
  ): number[] => {
    const px = Number(point[0] ?? 0);
    const py = Number(point[1] ?? 0);
    const rx = Math.max(0, Math.min(64, Number(radius[0] ?? 0.5)));
    const ry = Math.max(0, Math.min(64, Number(radius[1] ?? radius[0] ?? 0.5)));
    if (![px, py, rx, ry].every(Number.isFinite)) return [0, 0, 0, 0];

    let centerX = width / 2 + px;
    let centerY = height / 2 + py;
    const sampleRadiusX = Math.max(0.5, rx);
    const sampleRadiusY = Math.max(0.5, ry);
    let regionLeft = centerX - sampleRadiusX;
    let regionTop = centerY - sampleRadiusY;
    let regionRight = centerX + sampleRadiusX;
    let regionBottom = centerY + sampleRadiusY;
    let worldMatrix: number[] | undefined;
    const isAdjustmentSample = samplingTarget.kind === 'adjustment';

    if (!isAdjustmentSample) {
      const world = resolveWorldTransform(samplingTarget, clips, sampleTime, composition, expressionHost);
      worldMatrix = world.matrix;
      const center = expressionHost.toComp?.(clipId, [px, py, 0], sampleTime, worldMatrix);
      const corners = [
        [px - sampleRadiusX, py - sampleRadiusY, 0], [px + sampleRadiusX, py - sampleRadiusY, 0],
        [px + sampleRadiusX, py + sampleRadiusY, 0], [px - sampleRadiusX, py + sampleRadiusY, 0],
      ].map((local) => expressionHost.toComp?.(clipId, local, sampleTime, worldMatrix) ?? []);
      if (!center || !Number.isFinite(center[0]) || !Number.isFinite(center[1]) ||
          corners.some((corner) => !Number.isFinite(corner[0]) || !Number.isFinite(corner[1]))) {
        return [0, 0, 0, 0];
      }
      centerX = center[0];
      centerY = center[1];
      regionLeft = Math.min(...corners.map((corner) => corner[0]));
      regionTop = Math.min(...corners.map((corner) => corner[1]));
      regionRight = Math.max(...corners.map((corner) => corner[0]));
      regionBottom = Math.max(...corners.map((corner) => corner[1]));
    }

    const left = Math.max(0, Math.floor(regionLeft));
    const top = Math.max(0, Math.floor(regionTop));
    const right = Math.min(width, Math.ceil(regionRight));
    const bottom = Math.min(height, Math.ceil(regionBottom));
    if (right <= left || bottom <= top) return [0, 0, 0, 0];

    try {
      const context = frameCanvas.getContext('2d', { willReadFrequently: true });
      if (!context) return [0, 0, 0, 0];
      const image = context.getImageData(left, top, right - left, bottom - top);
      let red = 0, green = 0, blue = 0, alpha = 0, count = 0;
      const pixelLimit = 262144;
      const stride = Math.max(1, Math.ceil(Math.sqrt((right - left) * (bottom - top) / pixelLimit)));
      for (let y = top; y < bottom; y += stride) {
        for (let x = left; x < right; x += stride) {
          const localX = x - left;
          const localY = y - top;
          if (!isAdjustmentSample) {
            const localPoint = expressionHost.fromComp?.(
              clipId,
              [x + 0.5, y + 0.5, 0],
              sampleTime,
              worldMatrix ?? []
            );
            if (!localPoint || !Number.isFinite(localPoint[0]) || !Number.isFinite(localPoint[1]) ||
                Math.abs(localPoint[0] - px) > Math.max(0.5, rx) ||
                Math.abs(localPoint[1] - py) > Math.max(0.5, ry)) continue;
          }
          const offset = (localY * image.width + localX) * 4;
          red += image.data[offset];
          green += image.data[offset + 1];
          blue += image.data[offset + 2];
          alpha += image.data[offset + 3];
          count++;
        }
      }
      if (count === 0) {
        const x = Math.max(left, Math.min(right - 1, Math.round(centerX)));
        const y = Math.max(top, Math.min(bottom - 1, Math.round(centerY)));
        const offset = ((y - top) * image.width + (x - left)) * 4;
        return [image.data[offset] / 255, image.data[offset + 1] / 255, image.data[offset + 2] / 255, image.data[offset + 3] / 255];
      }
      const divisor = count * 255;
      return [red / divisor, green / divisor, blue / divisor, alpha / divisor];
    } catch {
      return [0, 0, 0, 0];
    }
  };

  if (!expressionSamplingDisabled) {
    expressionHost.sampleRenderedLayerImage = (clipId, point, radius, postEffect, sampleTime) => {
      // A layer may be sampled by other layers, but the same target layer may not
      // recursively sample itself. A bounded depth/request budget still permits
      // useful chains such as A -> B -> C while rejecting A -> B -> A.
      const release = enterExpressionSample(sampleRuntime, clipId, inheritedSamplePath);
      if (!release) return [0, 0, 0, 0];
      try {
        const frame = renderExpressionSampleFrame(clipId, sampleTime, postEffect, false);
        return frame
          ? sampleRenderedLayerPixels(clipId, point, radius, sampleTime, frame.canvas, frame.target)
          : [0, 0, 0, 0];
      } finally {
        release();
      }
    };
    expressionHost.sampleRenderedLayerImageAsync = async (clipId, point, radius, postEffect, sampleTime) => {
      const release = enterExpressionSample(sampleRuntime, clipId, inheritedSamplePath);
      if (!release) return [0, 0, 0, 0];
      const queueKey = clipId + ':' + (postEffect ? 'post' : 'pre');
      const previous = mediaCache.expressionSampleQueues.get(queueKey) ?? Promise.resolve();
      const sample = async () => {
        const frame = renderExpressionSampleFrame(clipId, sampleTime, postEffect, true);
        if (!frame) return [0, 0, 0, 0];
        const sampleKey = 'async:' + clipId + ':' + sampleTime.toFixed(5) + ':' + (postEffect ? 'post' : 'pre');
        if (!renderedExpressionSampleFrames.has(sampleKey)) {
          await awaitMediaReadyForFrame(frame.cache, frame.mediaClips, sampleTime, composition.fps);
          // Render may schedule native OFX requests; async sampling waits for them,
          // then repeats the render until all native stages have reached a stable frame.
          for (let pass = 0; pass < 128; pass++) {
            renderCompositionFrame({
              canvas: frame.canvas,
              composition,
              tracks,
              clips: frame.clips,
              playheadTime: sampleTime,
              selectedClipId: null,
              showSafeMargins: false,
              showTransparencyGrid: true,
              showWireframes: false,
              cameraAngle: 'active',
              isPlaying: false,
              mediaCache: frame.cache,
              onMediaLoaded,
              drawGizmo: false,
              activeTool: 'select',
              renderScale: 1,
              perspectiveQuality: 'preview',
              nativeOfxRenderer: frame.cache.nativeOfxRenderer,
              expressionSampleRuntime: sampleRuntime,
              expressionSamplePath: [...inheritedSamplePath, clipId],
              expressionSamplingDisabled: false,
              renderClipIds: frame.renderClipIds,
              clipIdsWithoutEffects: postEffect ? [] : [clipId],
              disableTransitions: true,
            });
            const pendingNative = [...frame.cache.nativeOfxPending.values()];
            if (pendingNative.length === 0) break;
            await Promise.all(pendingNative);
          }
          renderedExpressionSampleFrames.set(sampleKey, frame);
        }
        return sampleRenderedLayerPixels(clipId, point, radius, sampleTime, frame.canvas, frame.target);
      };
      // One private decoder pool per target/mode is serialized; recursion is guarded
      // before entering the queue, so a same-layer cycle cannot deadlock this queue.
      const task = previous.then(sample, sample);
      const queueTail = task.then(() => undefined, () => undefined);
      mediaCache.expressionSampleQueues.set(queueKey, queueTail);
      try {
        return await task;
      } finally {
        if (mediaCache.expressionSampleQueues.get(queueKey) === queueTail) {
          mediaCache.expressionSampleQueues.delete(queueKey);
        }
        release();
      }
    };
  }
  const requestedScale = Math.max(0.35, Math.min(1.5, renderScale));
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
      viewportOrbit,
      composition,
      expressionHost
    );
    return null;
  }

  if (!showTransparencyGrid) {
    ctx.fillStyle = composition.backgroundColor || '#090A0D';
    ctx.fillRect(0, 0, width, height);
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
        visibleTrackIds.has(c.trackId) &&
        playheadTime >= c.start &&
        playheadTime <= c.start + c.duration
    ) ?? null;

  const activeLights = clips.filter(
    (c) =>
      c.kind === 'light' &&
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
    if (!transition || !visibleTrackIds.has(incoming.trackId)) continue;
    const outgoing = findAdjacentOutgoingClip(clips, incoming, composition.fps);
    if (!outgoing) continue;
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

  const activeCameraView = resolveCameraViewState(activeCamera, clips, playheadTime, width, height, composition);

  let selectedBox: BoundingBox | null = null;

  // Identify clips consumed as Track Mattes by the track directly below
  const consumedMatteIds = new Set<string>();
  const trackOrderTopToBottom = tracks.filter((t) => t.kind === 'video');
  for (let i = 0; i < trackOrderTopToBottom.length; i++) {
    const tr = trackOrderTopToBottom[i];
    if (!visibleTrackIds.has(tr.id)) continue;
    const mattedClips = clips.filter(
      (c) =>
        c.trackId === tr.id &&
        c.trackMatte &&
        c.trackMatte !== 'none' &&
        playheadTime >= c.start &&
        playheadTime <= c.start + c.duration
    );
    if (mattedClips.length > 0 && i > 0) {
      const matteTrackAbove = trackOrderTopToBottom[i - 1];
      const matteClipsAbove = clips.filter(
        (c) =>
          c.trackId === matteTrackAbove.id &&
          c.kind !== 'camera' &&
          c.kind !== 'light' &&
          c.kind !== 'adjustment' &&
          playheadTime >= c.start &&
          playheadTime <= c.start + c.duration
      );
      matteClipsAbove.forEach((mc) => consumedMatteIds.add(mc.id));
    }
  }

  const drawSingleClipToContext = (
    targetCtx: CanvasRenderingContext2D,
    clip: TimelineClip,
    ignoreBlendMode: boolean = false,
    transitionAlpha: number = 1
  ): BoundingBox | null => {
    const evaluatedMask = evaluateClipMask(clip, playheadTime);
    const world = resolveWorldTransform(clip, clips, playheadTime, composition, expressionHost);
    let cx = width / 2 + world.x;
    let cy = height / 2 + world.y;
    const m = world.matrix;
    const basisX = { x: m[0], y: m[1] };
    const basisY = { x: m[4], y: m[5] };
    let effScaleX = Math.hypot(basisX.x, basisX.y);
    const determinant2D = basisX.x * basisY.y - basisX.y * basisY.x;
    let effScaleY = effScaleX > 0.000001 ? determinant2D / effScaleX : Math.hypot(basisY.x, basisY.y);
    let skewX = 0;
    if (Math.abs(effScaleY) > 0.000001 && effScaleX > 0.000001) {
      const rotation = Math.atan2(basisX.y, basisX.x);
      skewX = (Math.cos(rotation) * basisY.x + Math.sin(rotation) * basisY.y) / effScaleY;
    }
    let projection: ReturnType<typeof projectLayerThroughCamera> | null = null;

    if (clip.is3D) {
      projection = projectLayerThroughCamera(
        world,
        activeCamera,
        clips,
        playheadTime,
        width,
        height,
        composition
      );
      if (!projection.visible) return null;
      cx = projection.screenX;
      cy = projection.screenY;
      effScaleX = projection.perspectiveScale * projection.scaleX;
      effScaleY = projection.perspectiveScale * projection.scaleY;
      skewX = projection.skewX;
    }

    const shading = clip.is3D
      ? computeLightShading(world, activeLights, clips, playheadTime, composition)
      : { brightnessFactor: 1, tintColor: '#ffffff', tintAlpha: 0 };

    const rotRad = projection?.rotationRad ?? Math.atan2(world.matrix[1], world.matrix[0]);
    const evaluatedEffects = effectSuppressionSet.has(clip.id)
      ? []
      : evaluateEffectStackAtTime(clip.effects, getClipTimelineTime(clip, playheadTime));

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
    // Depth-of-field is evaluated from camera-space depth, not screen-space distance.
    if (projection && activeCamera?.cameraProps?.depthOfField) {
      const camera = activeCamera.cameraProps;
      const focusDistance = Math.max(1, camera.focusDistance ?? 900);
      const aperture = Math.max(0.7, Math.min(32, camera.aperture || 2.8));
      // A wider aperture (lower f-number) produces stronger defocus.
      const defocus = Math.min(
        14,
        Math.abs(projection.depthZ - focusDistance) / focusDistance * (2.8 / aperture) * 6
      );
      if (defocus > 0.25) {
        baseFilter = baseFilter === 'none'
          ? `blur(${defocus.toFixed(2)}px)`
          : `${baseFilter} blur(${defocus.toFixed(2)}px)`;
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
      // Apply the exact 2D affine basis extracted from the full world Matrix4.
      renderCtx.transform(world.matrix[0], world.matrix[1], world.matrix[4], world.matrix[5], 0, 0);
    }
    if (ax !== 0 || ay !== 0) {
      renderCtx.translate(-ax, -ay);
    }

    const maskTransform = evaluatedMask?.enabled ? renderCtx.getTransform() : null;

    let baseW = width;
    let baseH = height;
    const chromaFx = evaluatedEffects.find((f) => f.enabled && f.type === 'chromakey');
    const localPlayT = getClipLocalTime(clip, playheadTime);

    if (clip.kind === 'solid' && clip.solidProps) {
      baseW = clip.solidProps.width;
      baseH = clip.solidProps.height;
      renderCtx.fillStyle = clip.solidProps.color;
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
        if (chromaFx) {
          const keyed = applyChromaKeyToSource(
            mediaCache,
            img,
            mediaSize.width,
            mediaSize.height,
            chromaFx.params.hueTarget ?? 120,
            chromaFx.params.tolerance ?? 42,
            chromaFx.params.softness ?? 16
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
        if (chromaFx) {
          const keyed = applyChromaKeyToSource(
            mediaCache,
            video,
            mediaSize.width,
            mediaSize.height,
            chromaFx.params.hueTarget ?? 120,
            chromaFx.params.tolerance ?? 42,
            chromaFx.params.softness ?? 16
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
      const originalTextProps = clip.textProps;
      const baseTextDocument = createTextDocument(originalTextProps, width, height);
      let evaluatedTextSource: unknown = baseTextDocument;
      const sourceExpression = originalTextProps.sourceTextExpression?.trim();
      if (sourceExpression) {
        const expressionContext = {
          time: playheadTime,
          localTime: localPlayT,
          duration: clip.duration,
          value: baseTextDocument,
          clip,
          allClips: clips,
          textDocument: baseTextDocument,
          composition: { width, height, duration: composition.duration, fps: composition.fps },
          host: expressionHost,
        };
        const isAsyncSourceText = /\bawait\b|\basync\s+function\b/.test(sourceExpression);
        if (isAsyncSourceText) {
          const frame = Math.round(playheadTime * Math.max(1, composition.fps));
          const cacheKey = clip.id + '::' + frame + '::' + sourceExpression;
          let cached = mediaCache.expressionText.get(cacheKey);
          if (!cached) {
            cached = { status: 'pending', expression: sourceExpression, frame };
            const entry = cached;
            entry.promise = evaluateExpressionAsync(sourceExpression, expressionContext)
              .then((value) => {
                if (mediaCache.expressionText.get(cacheKey) === entry) {
                  entry.status = 'resolved';
                  entry.value = value;
                  delete entry.promise;
                  while (mediaCache.expressionText.size > 256) {
                    const oldestKey = mediaCache.expressionText.keys().next().value;
                    if (!oldestKey) break;
                    // A stale in-flight result is harmless: its completion handler checks map identity.
                    mediaCache.expressionText.delete(oldestKey);
                  }
                  onMediaLoaded?.();
                }
              })
              .catch(() => {
                if (mediaCache.expressionText.get(cacheKey) === entry) {
                  entry.status = 'resolved';
                  entry.value = baseTextDocument;
                  delete entry.promise;
                  onMediaLoaded?.();
                }
              });
            mediaCache.expressionText.set(cacheKey, entry);
          }
          if (cached.status === 'resolved') evaluatedTextSource = cached.value ?? baseTextDocument;
        } else {
          evaluatedTextSource = evaluateExpressionValue(sourceExpression, expressionContext);
        }
      }
      const textDocument = normalizeTextDocument(evaluatedTextSource, originalTextProps);
      const tp = {
        ...originalTextProps,
        text: textDocument.text,
        fontFamily: textDocument.fontFamily,
        fontSize: textDocument.fontSize,
        fontWeight: textDocument.fontWeight,
        letterSpacing: textDocument.tracking,
        align: textDocument.justification === 'justify' ? 'left' as const : textDocument.justification,
        color: textDocument.fillColor,
        strokeColor: textDocument.strokeColor,
        strokeWidth: textDocument.applyStroke ? textDocument.strokeWidth : 0,
      };
      const localT = localPlayT;
      const anim = tp.animator ?? 'none';
      let renderText = tp.text;
      let animOffsetY = 0;
      let animScale = 1;
      let animRotation = 0;
      let animBlur = 0;
      let animTracking = 0;

      if (anim === 'typewriter') {
        const revealDur = Math.min(2.2, Math.max(0.4, clip.duration * 0.45));
        const chars = Math.max(
          1,
          Math.floor(Math.min(1, localT / revealDur) * tp.text.length)
        );
        renderText = tp.text.slice(0, chars);
      } else if (anim === 'slide-up') {
        const prog = Math.min(1, localT / 0.55);
        const ease = 1 - Math.pow(1 - prog, 3);
        animOffsetY = (1 - ease) * 34;
        renderCtx.globalAlpha *= ease;
      } else if (anim === 'word-pop') {
        const prog = Math.min(1, localT / 0.45);
        animScale = 0.78 + 0.22 * (1 - Math.pow(1 - prog, 3));
      } else if (anim === 'glitch-decode' && localT < 0.9) {
        const glyphs = '#@%&*01XZ';
        const settled = Math.floor((localT / 0.9) * tp.text.length);
        renderText = tp.text
          .split('')
          .map((ch, idx) =>
            idx <= settled || ch === ' '
              ? ch
              : glyphs[Math.floor((localT * 40 + idx * 7) % glyphs.length)]
          )
          .join('');
      }

      const advancedAnimator = getTextAnimatorDefinition(tp.animator);
      if (advancedAnimator) {
        const progress = Math.min(1, Math.max(0, localT / advancedAnimator.duration));
        const eased = 1 - Math.pow(1 - progress, 3);
        const amount = advancedAnimator.intensity;
        switch (advancedAnimator.family) {
          case 'fade-rise':
            animOffsetY = (1 - eased) * 56 * amount;
            renderCtx.globalAlpha *= eased;
            break;
          case 'fade-drop':
            animOffsetY = -(1 - eased) * 56 * amount;
            renderCtx.globalAlpha *= eased;
            break;
          case 'scale-pop':
            animScale = 0.28 + eased * 0.72;
            renderCtx.globalAlpha *= eased;
            break;
          case 'rotate-reveal':
            animRotation = (1 - eased) * 0.35 * amount;
            animScale = 0.85 + eased * 0.15;
            renderCtx.globalAlpha *= eased;
            break;
          case 'tracking-reveal':
            animTracking = (1 - eased) * 24 * amount;
            renderCtx.globalAlpha *= eased;
            break;
          case 'soft-blur':
            animBlur = (1 - eased) * 18 * amount;
            renderCtx.globalAlpha *= eased;
            break;
          case 'wave-in':
            animOffsetY = (1 - eased) * 38 * amount + Math.sin(localT * 12 + advancedAnimator.variant) * (1 - eased) * 13;
            renderCtx.globalAlpha *= eased;
            break;
          case 'bounce-in': {
            const bounce = 1 + Math.sin(progress * Math.PI * 3) * (1 - progress) * 0.16 * amount;
            animScale = Math.max(0.1, eased * bounce);
            animOffsetY = (1 - eased) * 46 * amount;
            renderCtx.globalAlpha *= eased;
            break;
          }
          case 'typewriter': {
            const chars = Math.max(0, Math.floor(progress * tp.text.length));
            renderText = tp.text.slice(0, chars);
            break;
          }
          case 'glitch': {
            if (progress < 1) {
              const glyphs = '01#@%&XZ';
              const settled = Math.floor(progress * tp.text.length);
              renderText = tp.text
                .split('')
                .map((character, index) =>
                  index < settled || character === ' '
                    ? character
                    : glyphs[(index * 7 + Math.floor(localT * 36) + advancedAnimator.variant) % glyphs.length]
                )
                .join('');
            }
            break;
          }
        }
      }

      renderCtx.font = `${textDocument.fontWeight} ${textDocument.fontSize}px "${textDocument.fontFamily}", sans-serif`;
      renderCtx.font = `${textDocument.fontWeight} ${textDocument.fontSize}px "${textDocument.fontFamily}", sans-serif`;
      renderCtx.textAlign = 'left';
      renderCtx.textBaseline = 'middle';
      const maxTextWidth = textDocument.boxText && textDocument.boxWidth > 0
        ? textDocument.boxWidth
        : Infinity;
      const textLines: { text: string; start: number }[] = [];
      let sourcePosition = 0;
      const rawLines = renderText.split(/\r?\n/);
      for (const rawLine of rawLines) {
        let currentLine = '';
        let lineStart = sourcePosition;
        for (let charIndex = 0; charIndex < rawLine.length; charIndex++) {
          const character = rawLine[charIndex];
          const candidate = currentLine + character;
          const candidateWidth = renderCtx.measureText(candidate).width +
            Math.max(0, candidate.length - 1) * textDocument.tracking;
          if (currentLine.length > 0 && candidateWidth > maxTextWidth) {
            textLines.push({ text: currentLine, start: lineStart });
            currentLine = character;
            lineStart = sourcePosition + charIndex;
          } else {
            currentLine = candidate;
          }
        }
        textLines.push({ text: currentLine, start: lineStart });
        sourcePosition += rawLine.length + 1;
      }
      const measuredWidth = Math.max(0, ...textLines.map((line) => renderCtx.measureText(line.text).width));
      const documentWidth = textDocument.boxText && textDocument.boxWidth > 0 ? textDocument.boxWidth : measuredWidth;
      baseW = Math.max(120, documentWidth + 40);
      baseH = Math.max(48, textLines.length * Math.max(1, textDocument.leading || textDocument.fontSize * 1.2) + 20);

      renderCtx.save();
      renderCtx.translate(0, animOffsetY);
      if (animRotation !== 0) renderCtx.rotate(animRotation);
      if (animScale !== 1) renderCtx.scale(animScale, animScale);
      if (animBlur > 0) renderCtx.filter = `blur(${animBlur.toFixed(1)}px)`;
      if (tp.backgroundColor) {
        renderCtx.fillStyle = tp.backgroundColor;
        const rx = tp.align === 'left' ? -16 : tp.align === 'right' ? -baseW + 16 : -baseW / 2;
        renderCtx.beginPath();
        renderCtx.roundRect(rx, -baseH / 2, baseW, baseH, 6);
        renderCtx.fill();
      }

      // Character and paragraph ranges are rendered independently, so the TextDocument remains editable.
      const lineHeight = Math.max(1, textDocument.leading || textDocument.fontSize * 1.2);
      const totalTextHeight = textLines.length * lineHeight;
      for (let lineIndex = 0; lineIndex < textLines.length; lineIndex++) {
        const lineLayout = textLines[lineIndex];
        const line = lineLayout.text;
        const paragraphStyle = getTextParagraphStyle(textDocument, lineLayout.start);
        const justify = paragraphStyle?.justification ?? textDocument.justification;
        const leftMargin = paragraphStyle?.leftMargin ?? 0;
        const rightMargin = paragraphStyle?.rightMargin ?? 0;
        const usableWidth = Math.max(1, (textDocument.boxText ? textDocument.boxWidth : baseW) - leftMargin - rightMargin);
        const firstIndent = paragraphStyle?.firstLineIndent ?? 0;
        let lineWidth = 0;
        for (let charIndex = 0; charIndex < line.length; charIndex++) {
          const style = getTextCharacterStyle(textDocument, lineLayout.start + charIndex);
          const fontSize = style.fontSize ?? textDocument.fontSize;
          const fontWeight = style.fontWeight ?? textDocument.fontWeight;
          const fontFamily = style.fontFamily ?? textDocument.fontFamily;
          renderCtx.font = `${style.fauxItalic ?? textDocument.fauxItalic ? 'italic ' : ''}${style.fauxBold ?? textDocument.fauxBold ? '700' : fontWeight} ${fontSize}px "${fontFamily}", sans-serif`;
          lineWidth += renderCtx.measureText(line[charIndex]).width + (style.tracking ?? textDocument.tracking) + animTracking;
        }
        lineWidth = Math.max(0, lineWidth - textDocument.tracking - animTracking);
        let penX = justify === 'center'
          ? -lineWidth / 2
          : justify === 'right'
            ? usableWidth / 2 - lineWidth - rightMargin + firstIndent
            : -usableWidth / 2 + leftMargin + firstIndent;
        const baselineY = -totalTextHeight / 2 + lineIndex * lineHeight + lineHeight / 2 + (paragraphStyle?.spaceBefore ?? 0);
        for (let charIndex = 0; charIndex < line.length; charIndex++) {
          const absoluteIndex = lineLayout.start + charIndex;
          const style = getTextCharacterStyle(textDocument, absoluteIndex);
          const sourceChar = line[charIndex];
          const isSmallCaps = Boolean(style.smallCaps ?? textDocument.smallCaps) &&
            sourceChar.toLocaleLowerCase() === sourceChar && sourceChar.toLocaleUpperCase() !== sourceChar;
          const char = style.allCaps || isSmallCaps ? sourceChar.toUpperCase() : sourceChar;
          const fontSize = (style.fontSize ?? textDocument.fontSize) * (isSmallCaps ? 0.8 : 1);
          const fontWeight = style.fontWeight ?? textDocument.fontWeight;
          const fontFamily = style.fontFamily ?? textDocument.fontFamily;
          const tracking = (style.tracking ?? textDocument.tracking) + animTracking;
          renderCtx.font = `${style.fauxItalic ?? textDocument.fauxItalic ? 'italic ' : ''}${style.fauxBold ?? textDocument.fauxBold ? '700' : fontWeight} ${fontSize}px "${fontFamily}", sans-serif`;
          const glyphWidth = renderCtx.measureText(char).width;
          const baselineShift = style.baselineShift ?? textDocument.baselineShift;
          if (textDocument.applyStroke && (style.strokeWidth ?? textDocument.strokeWidth) > 0) {
            renderCtx.lineJoin = 'round';
            renderCtx.lineWidth = style.strokeWidth ?? textDocument.strokeWidth;
            renderCtx.strokeStyle = style.strokeColor ?? textDocument.strokeColor;
            renderCtx.strokeText(char, penX, baselineY - baselineShift);
          }
          if (textDocument.applyFill) {
            renderCtx.fillStyle = style.fillColor ?? textDocument.fillColor;
            renderCtx.fillText(char, penX, baselineY - baselineShift);
            if (style.fauxBold ?? textDocument.fauxBold) renderCtx.fillText(char, penX + 0.45, baselineY - baselineShift);
          }
          if (style.underline || style.strikethrough) {
            renderCtx.strokeStyle = style.fillColor ?? textDocument.fillColor;
            renderCtx.lineWidth = Math.max(1, fontSize / 18);
            renderCtx.beginPath();
            const lineY = style.underline ? baselineY + fontSize * 0.12 : baselineY - fontSize * 0.3;
            renderCtx.moveTo(penX, lineY - baselineShift);
            renderCtx.lineTo(penX + glyphWidth, lineY - baselineShift);
            renderCtx.stroke();
          }
          penX += glyphWidth + tracking;
        }
      }

      // 3D text extrusion retains the legacy single-colour side pass.
      const extrusionDepth = clip.is3D ? Math.max(0, Math.min(2000, tp.extrusionDepth ?? 24)) : 0;
      if (extrusionDepth > 0) {
        const steps = Math.min(96, Math.max(1, Math.ceil(extrusionDepth / 8)));
        renderCtx.fillStyle = tp.extrusionColor ?? '#334155';
        for (let step = steps; step >= 1; step--) {
          const amount = extrusionDepth * (step / steps);
          renderCtx.fillText(renderText, amount * 0.34, amount * 0.58);
        }
      }
      renderCtx.restore();
    } else if (clip.kind === 'particles' && clip.particleProps) {
      const pp = clip.particleProps;
      baseW = width;
      baseH = height;
      const count = Math.min(240, Math.max(12, pp.count));
      const localT = localPlayT;
      for (let i = 0; i < count; i++) {
        const seedA = Math.sin(i * 12.9898 + 4.1414) * 43758.5453;
        const seedB = Math.cos(i * 78.233 + 1.732) * 28461.9183;
        const rx = seedA - Math.floor(seedA);
        const ry = seedB - Math.floor(seedB);

        let px = (rx - 0.5) * width;
        let py = (ry - 0.5) * height;
        const spd = pp.speed * 42;
        if (pp.style === 'snow') {
          py = (((ry * height + localT * spd) % height) - height / 2);
          px += Math.sin(localT * 2 + i) * 18;
        } else if (pp.style === 'sparks') {
          py = height / 2 - ((ry * height + localT * spd * 1.4) % height);
          px += Math.sin(localT * 3.5 + i * 0.7) * 26;
        } else if (pp.style === 'matrix') {
          px = (Math.floor(rx * 32) / 32 - 0.5) * width;
          py = (((ry * height + localT * spd * 1.8) % height) - height / 2);
        } else {
          px += Math.cos(localT * 0.9 + i) * 22;
          py += Math.sin(localT * 0.8 + i * 1.3) * 22;
        }

        const radius = pp.size * (0.45 + (i % 5) * 0.18);
        renderCtx.save();
        renderCtx.fillStyle = pp.color;
        renderCtx.globalAlpha *= pp.style === 'bokeh' ? 0.35 : 0.78;
        renderCtx.beginPath();
        if (pp.style === 'confetti') {
          renderCtx.translate(px, py);
          renderCtx.rotate(localT * 3 + i);
          renderCtx.fillRect(-radius, -radius * 0.5, radius * 2, radius);
        } else if (pp.style === 'matrix') {
          renderCtx.fillRect(px, py, Math.max(2, radius * 0.6), radius * 3.2);
        } else {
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
      const shapeTransform = evaluateClipTransform(clip, playheadTime, clips, new Set(), composition, expressionHost);
      const shapeWidth = Math.max(1, shapeTransform.shapeWidth ?? sp.width);
      const shapeHeight = Math.max(1, shapeTransform.shapeHeight ?? sp.height);
      baseW = shapeWidth;
      baseH = shapeHeight;

      traceVectorShape(renderCtx, sp.shapeType, shapeWidth, shapeHeight, sp.cornerRadius, sp.sides);
      if (sp.shapeType !== 'ring' && sp.shapeType !== 'line' && sp.fillColor !== 'transparent') {
        renderCtx.fillStyle = sp.fillColor;
        renderCtx.fill();
      }
      if (sp.strokeWidth > 0) {
        renderCtx.strokeStyle = sp.strokeColor;
        renderCtx.lineWidth = sp.strokeWidth;
        if (sp.shapeType === 'ring') renderCtx.setLineDash([28, 12, 8, 12]);
        if (sp.shapeType === 'line') renderCtx.lineCap = 'round';
        renderCtx.stroke();
        renderCtx.setLineDash([]);
      }
    } else if (clip.kind === 'path' && clip.pathProps) {
      const pp = clip.pathProps;
      baseW = 360;
      baseH = 260;
      if (pp.dashed) renderCtx.setLineDash([14, 10]);
      drawVectorPathPoints(renderCtx, pp.points, pp.closed, pp.trimStart, pp.trimEnd);
      if (pp.closed && pp.fillColor !== 'transparent') {
        renderCtx.fillStyle = pp.fillColor;
        renderCtx.fill();
      }
      if (pp.strokeWidth > 0) {
        renderCtx.strokeStyle = pp.strokeColor;
        renderCtx.lineWidth = pp.strokeWidth;
        renderCtx.lineCap = 'round';
        renderCtx.lineJoin = 'round';
        renderCtx.stroke();
      }
      renderCtx.setLineDash([]);
    }

    // Clear shadow & filter before DaVinci color wash and 3D light tint so halos never bleed
    renderCtx.shadowBlur = 0;
    renderCtx.shadowOffsetX = 0;
    renderCtx.shadowOffsetY = 0;
    renderCtx.shadowColor = 'transparent';
    renderCtx.filter = 'none';

    // One master switch controls the complete Lumetri stack. A disabled grade
    // must bypass imported LUTs and pixel-level passes as well as Basic Correction.
    const activeColorGrade = effectSuppressionSet.has(clip.id)
      ? undefined
      : resolveActiveColorGrade(clip.colorGrade);
    if (activeColorGrade?.inputLutData) {
      // Camera/input transform is applied before the creative grade controls.
      applyCubeLutToCanvas(renderCtx.canvas, activeColorGrade.inputLutData);
    }
    if (activeColorGrade) {
      applyDaVinciToneOverlay(renderCtx, activeColorGrade, baseW, baseH);
    }
    if (activeColorGrade?.lutData) {
      // Apply the imported LUT to the layer's own pixels before alpha masking
      // and compositing, so it remains isolated to the selected clip.
      applyCubeLutToCanvas(renderCtx.canvas, activeColorGrade.lutData);
    }

    if (activeColorGrade?.lookLutData) {
      applyCubeLutToCanvas(renderCtx.canvas, activeColorGrade.lookLutData, activeColorGrade.lookIntensity ?? 100);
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
      // Read pixels once for six curve families, HSL secondary, creative look and detail passes.
      const image = renderCtx.getImageData(0, 0, renderCtx.canvas.width, renderCtx.canvas.height);
      if (rgbCurves && hasRgbCurves) applyLumetriRgbCurvesToPixels(image.data, rgbCurves);
      if (secondaryCurves && hasSecondaryCurves) applyLumetriSecondaryCurvesToPixels(image.data, secondaryCurves);
      if (hslSecondary?.enabled) applyHslSecondaryToPixels(image.data, hslSecondary, image.width, image.height);
      if (sharpenAmount > 0.1) applyLumetriSharpenToPixels(image.data, image.width, image.height, sharpenAmount);
      if (fadedFilm > 0.1 || hasCreativeTint) {
        applyLumetriCreativeToPixels(image.data, fadedFilm, activeColorGrade?.shadowTint, activeColorGrade?.highlightTint);
      }
      if (hasCreativeLook) applyLumetriBuiltInLookToPixels(image.data, activeColorGrade?.look ?? 'None', activeColorGrade?.lookIntensity ?? 100);
      renderCtx.putImageData(image, 0, 0);
    }

    if (shading.tintAlpha > 0.01) {
      renderCtx.globalCompositeOperation = 'overlay';
      renderCtx.globalAlpha = shading.tintAlpha;
      renderCtx.fillStyle = shading.tintColor;
      renderCtx.fillRect(-baseW / 2, -baseH / 2, baseW, baseH);
    }

    renderCtx.restore();

    if (evaluatedEffects.some((effect) => effect.enabled)) {
      // The renderer owns both legacy post effects and the extensible native plug-in stack.
      applyPostOverlays(renderCtx, width, height, evaluatedEffects, playheadTime, mediaCache, localPlayT);
    }

    if (evaluatedMask?.enabled && maskTransform) {
      const maskCanvas = getScratchCanvas(mediaCache, `mask-alpha-${clip.id}`, width, height);
      applyFeatheredLayerMask(layerTexture, maskCanvas, evaluatedMask, width, height, maskTransform);
    }

    if (clip.kind === 'video' && clip.personMatte && clip.personMatte.frameCount > 0) {
      const localTimelineTime = Math.max(0, Math.min(clip.duration, playheadTime - clip.start));
      const frameIndex = Math.max(0, Math.min(
        clip.personMatte.frameCount - 1,
        Math.floor(localTimelineTime * clip.personMatte.fps)
      ));
      const frame = mediaCache.personMatteFrames.get(clip.id)?.get(frameIndex);
      if (frame) {
        applyPersonMatteToLayer(
          mediaCache,
          layerTexture,
          clip,
          frame,
          width,
          height,
          composition.fitMode ?? 'contain',
          composition.fitPositionX ?? 50,
          composition.fitPositionY ?? 50
        );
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
      const shapeExtrusion = clip.kind === 'shape'
        ? Math.max(0, Math.min(2000, clip.shapeProps?.depth ?? 0))
        : 0;
      const textExtrusion = clip.kind === 'text'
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
          planeDepth,
          composition,
          expressionHost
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
        planeDepth,
        perspectiveQuality,
        composition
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
      traceLayerMaskPath(targetCtx, evaluatedMask, width, height);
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
          activeCameraView,
          composition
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
        (!renderClipIdSet || renderClipIdSet.has(c.id)) &&
        c.kind !== 'camera' &&
        c.kind !== 'light' &&
        c.kind !== 'audio' &&
        !consumedMatteIds.has(c.id) &&
        ((playheadTime >= c.start && playheadTime <= c.start + c.duration) || transitionClipIds.has(c.id))
    );

    // Sort 3D clips back-to-front within track if multiple 3D layers share track
    activeClips.sort((a, b) => {
      if (!a.is3D && !b.is3D) return 0;
      const wa = resolveWorldTransform(a, clips, playheadTime, composition, expressionHost);
      const wb = resolveWorldTransform(b, clips, playheadTime, composition, expressionHost);
      return wb.z - wa.z;
    });

    const renderedTransitionIds = new Set<string>();
    const drawTransitionParticipant = (
      clip: TimelineClip,
      alpha: number,
      offsetX = 0,
      offsetY = 0,
      scale = 1,
      revealRect?: { x: number; y: number; width: number; height: number }
    ) => {
      ctx.save();
      if (revealRect) {
        ctx.beginPath();
        ctx.rect(revealRect.x, revealRect.y, revealRect.width, revealRect.height);
        ctx.clip();
      }
      if (offsetX !== 0 || offsetY !== 0 || scale !== 1) {
        ctx.beginPath();
        ctx.rect(0, 0, width, height);
        ctx.clip();
        ctx.translate(width / 2 + offsetX, height / 2 + offsetY);
        ctx.scale(scale, scale);
        ctx.translate(-width / 2, -height / 2);
      }
      const boundedAlpha = Math.max(0, Math.min(1, alpha));
      ctx.globalAlpha = boundedAlpha;
      const box = drawSingleClipToContext(ctx, clip, false, boundedAlpha);
      ctx.restore();
      if (box) selectedBox = box;
    };

    const drawEditPointTransition = (pair: (typeof activeTransitions)[number]) => {
      const { outgoing, incoming, transition, progress } = pair;
      const p = Math.max(0, Math.min(1, progress));
      const direction = transition.direction;
      const strength = Math.max(0.5, Math.min(1.8, transition.intensity));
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
        const revealWidth = width * p;
        const revealHeight = height * p;
        const revealRect = direction === 'right'
          ? { x: width - revealWidth, y: 0, width: revealWidth, height }
          : direction === 'up'
            ? { x: 0, y: height - revealHeight, width, height: revealHeight }
            : direction === 'down'
              ? { x: 0, y: 0, width, height: revealHeight }
              : { x: 0, y: 0, width: revealWidth, height };
        if (p > 0) drawTransitionParticipant(incoming, 1, 0, 0, 1, revealRect);
        return;
      }
      if (transition.style === 'push') {
        const travelX = width * strength;
        const travelY = height * strength;
        const incomingX = direction === 'left' ? -travelX * (1 - p) : direction === 'right' ? travelX * (1 - p) : 0;
        const outgoingX = direction === 'left' ? travelX * p : direction === 'right' ? -travelX * p : 0;
        const incomingY = direction === 'up' ? -travelY * (1 - p) : direction === 'down' ? travelY * (1 - p) : 0;
        const outgoingY = direction === 'up' ? travelY * p : direction === 'down' ? -travelY * p : 0;
        drawTransitionParticipant(outgoing, 1, outgoingX, outgoingY);
        drawTransitionParticipant(incoming, 1, incomingX, incomingY);
        return;
      }
      if (transition.style === 'zoom') {
        drawTransitionParticipant(outgoing, 1);
        const startScale = Math.max(0.72, 0.94 - (strength - 1) * 0.06);
        drawTransitionParticipant(incoming, p, 0, 0, startScale + (1 - startScale) * p);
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
        const adjustmentEffects = evaluateEffectStackAtTime(clip.effects, getClipTimelineTime(clip, playheadTime));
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
        applyPostOverlays(ctx, width, height, adjustmentEffects, playheadTime, mediaCache, getClipLocalTime(clip, playheadTime));
        continue;
      }

      if (clip.trackMatte && clip.trackMatte !== 'none') {
        const topIdx = trackOrderTopToBottom.findIndex((t) => t.id === track.id);
        const matteTrackAbove = topIdx > 0 ? trackOrderTopToBottom[topIdx - 1] : null;
        const matteClip = matteTrackAbove
          ? clips.find(
              (mc) =>
                mc.trackId === matteTrackAbove.id &&
                mc.kind !== 'camera' &&
                mc.kind !== 'light' &&
                mc.kind !== 'adjustment' &&
                playheadTime >= mc.start &&
                playheadTime <= mc.start + mc.duration
            )
          : undefined;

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
      }

      const box = drawSingleClipToContext(ctx, clip, false);
      if (box) selectedBox = box;
    }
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
  const selectedBoxOpacity = selectedBoxClip ? resolveWorldTransform(selectedBoxClip, clips, playheadTime, composition, expressionHost).opacity : 100;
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


/**
 * Deterministic/offline variant of the Canvas renderer. Native OpenFX filters are
 * asynchronous because vendor code runs in the isolated desktop helper process.
 * Render once, await all native stages (including nested sampleImage renders), and
 * replay until every supported filter has a cached output for this exact frame.
 */
export async function renderCompositionFrameAsync(options: RenderOptions): Promise<BoundingBox | null> {
  let selectedBox: BoundingBox | null = null;
  const maxPasses = 128;
  for (let pass = 0; pass < maxPasses; pass++) {
    selectedBox = renderCompositionFrame(options);
    const pending = [...options.mediaCache.nativeOfxPending.values()];
    if (pending.length === 0) return selectedBox;
    await Promise.all(pending);
  }
  const remaining = options.mediaCache.nativeOfxPending.size;
  if (remaining > 0) {
    throw new Error('Native OpenFX render graph did not settle after 128 passes. Check for a plug-in that changes its own input indefinitely.');
  }
  return selectedBox;
}
