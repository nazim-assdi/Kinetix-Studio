import {
  AnimatableProperty,
  EasingType,
  Keyframe,
  LayerMask,
  MotionPathData,
  PathPoint,
  TimelineClip,
  TransformState,
} from '../types/editor';
import { clamp } from './timecode';
import { evaluateExpression } from './expressions';

export interface MotionPathSample {
  x: number;
  y: number;
  tangentX: number;
  tangentY: number;
  rotation: number;
}

function cubicPoint(p0: PathPoint, p1: PathPoint, u: number) {
  const p0x = p0.x, p0y = p0.y;
  const p3x = p1.x, p3y = p1.y;
  const p1x = p0.handleOutX ?? p0x;
  const p1y = p0.handleOutY ?? p0y;
  const p2x = p1.handleInX ?? p3x;
  const p2y = p1.handleInY ?? p3y;
  const v = 1 - u;
  return {
    x: v * v * v * p0x + 3 * v * v * u * p1x + 3 * v * u * u * p2x + u * u * u * p3x,
    y: v * v * v * p0y + 3 * v * v * u * p1y + 3 * v * u * u * p2y + u * u * u * p3y,
  };
}

function cubicTangent(p0: PathPoint, p1: PathPoint, u: number) {
  const p0x = p0.x, p0y = p0.y;
  const p3x = p1.x, p3y = p1.y;
  const p1x = p0.handleOutX ?? p0x;
  const p1y = p0.handleOutY ?? p0y;
  const p2x = p1.handleInX ?? p3x;
  const p2y = p1.handleInY ?? p3y;
  const v = 1 - u;
  return {
    x: 3 * v * v * (p1x - p0x) + 6 * v * u * (p2x - p1x) + 3 * u * u * (p3x - p2x),
    y: 3 * v * v * (p1y - p0y) + 6 * v * u * (p2y - p1y) + 3 * u * u * (p3y - p2y),
  };
}

/** Samples a cubic Pen/Vector path by arc length so travel speed is even along the curve. */
export function sampleMotionPath(path: MotionPathData, progress: number): MotionPathSample | null {
  const points = path.points;
  if (!points || points.length < 2) return null;
  const segmentCount = points.length - 1 + (path.closed ? 1 : 0);
  const segments: { from: PathPoint; to: PathPoint; samples: { u: number; distance: number }[]; length: number }[] = [];
  let totalLength = 0;
  const sampleSteps = 32;

  for (let index = 0; index < segmentCount; index++) {
    const from = points[index];
    const to = points[(index + 1) % points.length];
    const samples = [{ u: 0, distance: 0 }];
    let previous = cubicPoint(from, to, 0);
    let length = 0;
    for (let step = 1; step <= sampleSteps; step++) {
      const u = step / sampleSteps;
      const current = cubicPoint(from, to, u);
      length += Math.hypot(current.x - previous.x, current.y - previous.y);
      samples.push({ u, distance: length });
      previous = current;
    }
    segments.push({ from, to, samples, length });
    totalLength += length;
  }

  if (totalLength <= 0.000001) {
    const first = points[0];
    return { x: first.x, y: first.y, tangentX: 1, tangentY: 0, rotation: 0 };
  }

  const targetDistance = Math.max(0, Math.min(1, progress)) * totalLength;
  let traversed = 0;
  let chosen = segments[segments.length - 1];
  let localDistance = chosen.length;
  for (const segment of segments) {
    if (targetDistance <= traversed + segment.length) {
      chosen = segment;
      localDistance = targetDistance - traversed;
      break;
    }
    traversed += segment.length;
  }

  let low = 0, high = chosen.samples.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (chosen.samples[middle].distance < localDistance) low = middle + 1;
    else high = middle;
  }
  const upper = chosen.samples[low];
  const lower = chosen.samples[Math.max(0, low - 1)];
  const span = upper.distance - lower.distance;
  const blend = span > 0 ? (localDistance - lower.distance) / span : 0;
  const u = lower.u + (upper.u - lower.u) * blend;
  const position = cubicPoint(chosen.from, chosen.to, u);
  let tangent = cubicTangent(chosen.from, chosen.to, u);
  if (Math.hypot(tangent.x, tangent.y) < 0.000001) {
    tangent = { x: chosen.to.x - chosen.from.x, y: chosen.to.y - chosen.from.y };
  }
  const magnitude = Math.hypot(tangent.x, tangent.y) || 1;
  tangent.x /= magnitude;
  tangent.y /= magnitude;
  return {
    ...position,
    tangentX: tangent.x,
    tangentY: tangent.y,
    rotation: Math.atan2(tangent.y, tangent.x) * 180 / Math.PI,
  };
}

export function getClipTimelineTime(clip: TimelineClip, globalTime: number): number {
  return clamp(globalTime - clip.start, 0, clip.duration);
}

/** Converts Adobe-style Speed percentage to the stored playback-rate multiplier. */
export function speedDurationPercentToPlaybackRate(percent: number): number {
  const safePercent = Number.isFinite(percent) ? clamp(percent, 1, 10000) : 100;
  return clamp(safePercent / 100, 0.01, 100);
}

/** Converts the stored playback-rate multiplier to an Adobe-style Speed percentage. */
export function playbackRateToSpeedDurationPercent(rate: number): number {
  const safeRate = Number.isFinite(rate) ? clamp(rate, 0.01, 100) : 1;
  return Math.round(safeRate * 100);
}

function smoothStepIntegral(progress: number): number {
  const t = clamp(progress, 0, 1);
  return t * t * t - 0.5 * t * t * t * t;
}

/** Returns instantaneous playback speed at a clip-local timeline time. */
export function getClipSpeedAtLocalTime(clip: TimelineClip, localTime: number): number {
  const points = [...(clip.speedRamp ?? [])]
    .filter((point) => Number.isFinite(point.time) && Number.isFinite(point.speed))
    .map((point) => ({
      ...point,
      time: clamp(point.time, 0, clip.duration),
      speed: clamp(point.speed, 0.01, 100),
    }))
    .sort((a, b) => a.time - b.time);
  if (points.length === 0) return clamp(clip.speed ?? 1, 0.01, 100);

  const baseSpeed = clamp(clip.speed ?? 1, 0.01, 100);
  const byTime = new Map<number, number>([[0, baseSpeed], [clip.duration, baseSpeed]]);
  points.forEach((point) => byTime.set(point.time, point.speed));
  const anchors = [...byTime.entries()]
    .map(([time, speed]) => ({ time, speed }))
    .sort((a, b) => a.time - b.time);

  const t = clamp(localTime, 0, clip.duration);
  if (t <= anchors[0].time) return anchors[0].speed;
  for (let index = 0; index < anchors.length - 1; index++) {
    const a = anchors[index];
    const b = anchors[index + 1];
    if (t <= b.time) {
      const u = (t - a.time) / Math.max(0.000001, b.time - a.time);
      const eased = u * u * (3 - 2 * u);
      return a.speed + (b.speed - a.speed) * eased;
    }
  }
  return anchors[anchors.length - 1].speed;
}

/** Exact integral of the smoothstep speed curve; output is source-media elapsed seconds. */
export function getClipSourceElapsedTime(clip: TimelineClip, timelineTime: number): number {
  const t = clamp(timelineTime, 0, clip.duration);
  const points = [...(clip.speedRamp ?? [])]
    .filter((point) => Number.isFinite(point.time) && Number.isFinite(point.speed))
    .map((point) => ({
      ...point,
      time: clamp(point.time, 0, clip.duration),
      speed: clamp(point.speed, 0.01, 100),
    }))
    .sort((a, b) => a.time - b.time);
  const baseSpeed = clamp(clip.speed ?? 1, 0.01, 100);
  if (points.length === 0) return t * baseSpeed;

  const byTime = new Map<number, number>([[0, baseSpeed], [clip.duration, baseSpeed]]);
  points.forEach((point) => byTime.set(point.time, point.speed));
  const anchors = [...byTime.entries()]
    .map(([time, speed]) => ({ time, speed }))
    .sort((a, b) => a.time - b.time);
  let elapsed = 0;
  for (let index = 0; index < anchors.length - 1; index++) {
    const a = anchors[index];
    const b = anchors[index + 1];
    if (t <= a.time) break;
    const span = b.time - a.time;
    if (span <= 0) continue;
    const end = Math.min(t, b.time);
    const u = (end - a.time) / span;
    elapsed += span * (
      a.speed * u + (b.speed - a.speed) * smoothStepIntegral(u)
    );
    if (t <= b.time) break;
  }
  if (t > anchors[anchors.length - 1].time) {
    elapsed += (t - anchors[anchors.length - 1].time) * anchors[anchors.length - 1].speed;
  }
  return elapsed;
}

/** Source-media playback time, including speed ramps and reverse playback. */
export function getClipLocalTime(clip: TimelineClip, globalTime: number): number {
  const timelineTime = getClipTimelineTime(clip, globalTime);
  const sourceElapsed = getClipSourceElapsedTime(clip, timelineTime);
  const totalSourceElapsed = getClipSourceElapsedTime(clip, clip.duration);
  return clip.reversed
    ? Math.max(0, totalSourceElapsed - sourceElapsed)
    : sourceElapsed;
}

/**
 * Evaluates a cubic-bezier easing curve y(t) for x1, y1, x2, y2.
 */
export function solveCubicBezier(
  t: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const x = clamp(t, 0, 1);
  // Newton-Raphson approximation for parameter u where Bx(u) = x
  let u = x;
  for (let i = 0; i < 6; i++) {
    const inv = 1 - u;
    const bx = 3 * inv * inv * u * x1 + 3 * inv * u * u * x2 + u * u * u;
    const dbx =
      3 * inv * inv * x1 +
      6 * inv * u * (x2 - x1) +
      3 * u * u * (1 - x2);
    if (Math.abs(dbx) < 1e-5) break;
    u = clamp(u - (bx - x) / dbx, 0, 1);
  }
  const inv = 1 - u;
  return 3 * inv * inv * u * y1 + 3 * inv * u * u * y2 + u * u * u;
}

export function applyEasing(
  t: number,
  easing: EasingType,
  bezier?: [number, number, number, number]
): number {
  const x = clamp(t, 0, 1);
  switch (easing) {
    case 'ease-in':
      return x * x * x;
    case 'ease-out':
      return 1 - Math.pow(1 - x, 3);
    case 'ease-in-out':
      return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    case 'bezier':
      if (bezier) {
        return solveCubicBezier(x, bezier[0], bezier[1], bezier[2], bezier[3]);
      }
      return solveCubicBezier(x, 0.16, 1, 0.3, 1);
    case 'overshoot': {
      const c1 = 1.70158;
      const c3 = c1 + 1;
      return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
    }
    case 'elastic': {
      if (x === 0 || x === 1) return x;
      const c4 = (2 * Math.PI) / 3;
      return Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * c4) + 1;
    }
    case 'linear':
    default:
      return x;
  }
}

export function interpolateKeyframes(
  keyframes: Keyframe[] | undefined,
  localTime: number,
  fallbackValue: number
): number {
  if (!keyframes || keyframes.length === 0) {
    return fallbackValue;
  }

  const sorted = [...keyframes].sort((a, b) => a.time - b.time);

  if (localTime <= sorted[0].time) {
    return sorted[0].value;
  }
  const last = sorted[sorted.length - 1];
  if (localTime >= last.time) {
    return last.value;
  }

  for (let i = 0; i < sorted.length - 1; i++) {
    const k1 = sorted[i];
    const k2 = sorted[i + 1];
    if (localTime >= k1.time && localTime <= k2.time) {
      const span = k2.time - k1.time;
      if (span <= 1e-6) return k2.value;
      const progress = (localTime - k1.time) / span;
      const eased = applyEasing(progress, k1.easing, k1.bezier);
      return k1.value + (k2.value - k1.value) * eased;
    }
  }

  return fallbackValue;
}

export function evaluateClipTransform(
  clip: TimelineClip,
  globalTime: number
): TransformState {
  const localTime = getClipTimelineTime(clip, globalTime);
  const exp = clip.expressions ?? {};

  const evalProp = (
    prop: AnimatableProperty,
    baseVal: number,
    seedOffset: number
  ) => {
    const interpolated = interpolateKeyframes(
      clip.keyframes[prop],
      localTime,
      baseVal
    );
    const expr = exp[prop];
    if (!expr) return interpolated;
    const propertyKeyframes = clip.keyframes[prop] ?? [];
    const globalKeyframes = propertyKeyframes.map((keyframe) => ({
      time: clip.start + keyframe.time,
      value: keyframe.value,
    }));
    const frameDuration = 1 / 30;
    const sampleValueAtTime = (sampleTime: number) =>
      interpolateKeyframes(propertyKeyframes, sampleTime - clip.start, baseVal);
    const sampleVelocityAtTime = (sampleTime: number) => {
      const delta = Math.max(0.00001, frameDuration / 100);
      return (sampleValueAtTime(sampleTime + delta) - sampleValueAtTime(sampleTime - delta)) / (2 * delta);
    };
    return evaluateExpression(expr, {
      time: globalTime,
      localTime,
      duration: clip.duration,
      value: interpolated,
      seedOffset,
      frameDuration,
      keyframes: globalKeyframes,
      valueAtTime: sampleValueAtTime,
      velocityAtTime: sampleVelocityAtTime,
    });
  };

  const baseRotation = evalProp('rotation', clip.transform.rotation, 7.8);
  const uniformScale = evalProp('scale', clip.transform.scale, 6.4);
  // Axis-specific scale belongs to 3D layers. Older projects can retain
  // stale static scaleX/Y/Z values after returning to 2D; those must not
  // override Scale. Explicit axis keyframes/expressions remain authoritative.
  const usesAxisScale = clip.is3D || clip.kind === 'camera' || clip.kind === 'light' ||
    (['scaleX', 'scaleY', 'scaleZ'] as const).some((property) =>
      (clip.keyframes[property]?.length ?? 0) > 0 || Boolean(exp[property])
    );
  const motionPathSample = clip.motionPath?.points.length
    ? sampleMotionPath(clip.motionPath, clip.duration > 0 ? (globalTime - clip.start) / clip.duration : 0)
    : null;
  return {
    x: motionPathSample ? motionPathSample.x : evalProp('x', clip.transform.x, 1.1),
    y: motionPathSample ? motionPathSample.y : evalProp('y', clip.transform.y, 2.3),
    z: evalProp('z', clip.transform.z ?? 0, 3.7),
    anchorX: evalProp('anchorX', clip.transform.anchorX ?? 0, 4.1),
    anchorY: evalProp('anchorY', clip.transform.anchorY ?? 0, 5.2),
    anchorZ: evalProp('anchorZ', clip.transform.anchorZ ?? 0, 5.8),
    scale: uniformScale,
    scaleX: usesAxisScale ? evalProp('scaleX', clip.transform.scaleX ?? uniformScale, 6.8) : uniformScale,
    scaleY: usesAxisScale ? evalProp('scaleY', clip.transform.scaleY ?? uniformScale, 7.4) : uniformScale,
    scaleZ: usesAxisScale ? evalProp('scaleZ', clip.transform.scaleZ ?? uniformScale, 7.9) : uniformScale,
    rotation: motionPathSample && clip.motionPath?.autoOrient ? baseRotation + motionPathSample.rotation : baseRotation,
    rotationX: evalProp('rotationX', clip.transform.rotationX ?? 0, 8.5),
    rotationY: evalProp('rotationY', clip.transform.rotationY ?? 0, 9.9),
    orientationX: evalProp('orientationX', clip.transform.orientationX ?? 0, 10.3),
    orientationY: evalProp('orientationY', clip.transform.orientationY ?? 0, 10.8),
    orientationZ: evalProp('orientationZ', clip.transform.orientationZ ?? 0, 11.4),
    opacity: clamp(evalProp('opacity', clip.transform.opacity, 11.2), 0, 100),
    shapeWidth: evalProp('shapeWidth', clip.shapeProps?.width ?? 0, 12.1),
    shapeHeight: evalProp('shapeHeight', clip.shapeProps?.height ?? 0, 13.7),
    volume: clamp(evalProp('volume', clip.volume, 14.9), 0, 200),
  };
}

const DEFAULT_ANIMATABLE_MASK: LayerMask = {
  enabled: false,
  shape: 'rect',
  x: 0,
  y: 0,
  width: 65,
  height: 65,
  feather: 0,
  inverted: false,
  opacity: 100,
};

const MASK_ANIMATABLE_FIELDS: Partial<Record<AnimatableProperty, keyof LayerMask>> = {
  maskX: 'x',
  maskY: 'y',
  maskWidth: 'width',
  maskHeight: 'height',
  maskFeather: 'feather',
  maskOpacity: 'opacity',
};

export function getAnimatableBaseValue(clip: TimelineClip, prop: AnimatableProperty): number {
  if (prop === 'shapeWidth') return clip.shapeProps?.width ?? 0;
  if (prop === 'shapeHeight') return clip.shapeProps?.height ?? 0;
  if (prop === 'volume') return clip.volume;
  if (prop === 'scaleX' || prop === 'scaleY' || prop === 'scaleZ') {
    // Axis scale inherits uniform Scale until an axis-specific value exists.
    // The first stopwatch key must capture that visible value, not default to 0.
    const hasAxisChannel = clip.is3D || clip.kind === 'camera' || clip.kind === 'light' ||
      (['scaleX', 'scaleY', 'scaleZ'] as const).some((axis) =>
        (clip.keyframes[axis]?.length ?? 0) > 0 || Boolean(clip.expressions?.[axis])
      );
    if (!hasAxisChannel || clip.transform[prop] === undefined) {
      return clip.transform.scale ?? 100;
    }
    return clip.transform[prop] ?? clip.transform.scale ?? 100;
  }
  const maskField = MASK_ANIMATABLE_FIELDS[prop];
  if (maskField) {
    const value = clip.mask?.[maskField];
    return typeof value === 'number' ? value : DEFAULT_ANIMATABLE_MASK[maskField] as number;
  }
  return (clip.transform as unknown as Partial<Record<AnimatableProperty, number>>)[prop] ?? 0;
}

/** Returns the mask geometry and appearance evaluated at the current sequence time. */
export function evaluateClipMask(
  clip: TimelineClip,
  globalTime: number
): LayerMask | undefined {
  if (!clip.mask) return undefined;
  const localTime = getClipTimelineTime(clip, globalTime);
  return {
    ...clip.mask,
    x: interpolateKeyframes(clip.keyframes.maskX, localTime, clip.mask.x),
    y: interpolateKeyframes(clip.keyframes.maskY, localTime, clip.mask.y),
    width: Math.max(1, interpolateKeyframes(clip.keyframes.maskWidth, localTime, clip.mask.width)),
    height: Math.max(1, interpolateKeyframes(clip.keyframes.maskHeight, localTime, clip.mask.height)),
    feather: Math.max(0, interpolateKeyframes(clip.keyframes.maskFeather, localTime, clip.mask.feather)),
    opacity: clamp(interpolateKeyframes(clip.keyframes.maskOpacity, localTime, clip.mask.opacity), 0, 100),
  };
}

/** Reads any animatable numeric property, including mask properties, at sequence time. */
export function evaluateAnimatableValue(
  clip: TimelineClip,
  prop: AnimatableProperty,
  globalTime: number
): number {
  const mask = evaluateClipMask(clip, globalTime);
  switch (prop) {
    case 'maskX': return mask?.x ?? getAnimatableBaseValue(clip, prop);
    case 'maskY': return mask?.y ?? getAnimatableBaseValue(clip, prop);
    case 'maskWidth': return mask?.width ?? getAnimatableBaseValue(clip, prop);
    case 'maskHeight': return mask?.height ?? getAnimatableBaseValue(clip, prop);
    case 'maskFeather': return mask?.feather ?? getAnimatableBaseValue(clip, prop);
    case 'maskOpacity': return mask?.opacity ?? getAnimatableBaseValue(clip, prop);
    default: {
      const transform = evaluateClipTransform(clip, globalTime);
      return (transform as unknown as Partial<Record<AnimatableProperty, number>>)[prop]
        ?? getAnimatableBaseValue(clip, prop);
    }
  }
}

/**
 * Applies a full mask edit at sequence time. Numeric mask properties that have
 * an active stopwatch update a keyframe; non-animated properties remain static.
 */
export function updateMaskAtTime(
  clip: TimelineClip,
  nextMask: LayerMask,
  globalTime: number
): TimelineClip {
  const localTime = getClipTimelineTime(clip, globalTime);
  const currentMask = clip.mask ?? DEFAULT_ANIMATABLE_MASK;
  const evaluatedMask = evaluateClipMask(clip, globalTime) ?? currentMask;
  let updated: TimelineClip = {
    ...clip,
    mask: {
      ...currentMask,
      enabled: nextMask.enabled,
      shape: nextMask.shape,
      inverted: nextMask.inverted,
    },
  };

  const animatedFields = [
    ['maskX', 'x'],
    ['maskY', 'y'],
    ['maskWidth', 'width'],
    ['maskHeight', 'height'],
    ['maskFeather', 'feather'],
    ['maskOpacity', 'opacity'],
  ] as const;

  for (const [prop, field] of animatedFields) {
    const changed = Math.abs(nextMask[field] - evaluatedMask[field]) > 0.000001;
    if (!changed) continue;
    if ((updated.keyframes[prop]?.length ?? 0) > 0) {
      updated = upsertKeyframe(updated, prop, localTime, nextMask[field]);
    } else {
      updated = {
        ...updated,
        mask: { ...(updated.mask ?? currentMask), [field]: nextMask[field] },
      };
    }
  }
  return updated;
}

export function upsertKeyframe(
  clip: TimelineClip,
  prop: AnimatableProperty,
  localTime: number,
  value: number,
  easing: EasingType = 'ease-in-out',
  // Only replace a keyframe at effectively the same timestamp. The old 40ms
  // window silently swallowed neighbouring-frame keys at 24/30/60fps.
  tolerance: number = 0.000001,
  bezier?: [number, number, number, number]
): TimelineClip {
  const clampedTime = clamp(Number(localTime.toFixed(6)), 0, clip.duration);
  const existing = [...(clip.keyframes[prop] ?? [])];
  const nearIdx = existing.findIndex((k) => Math.abs(k.time - clampedTime) <= tolerance);

  if (nearIdx >= 0) {
    existing[nearIdx] = {
      ...existing[nearIdx],
      value,
      ...(bezier ? { bezier, easing: 'bezier' } : {}),
    };
  } else {
    existing.push({
      id: `kf_${prop}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      time: clampedTime,
      value,
      easing,
      ...(bezier ? { bezier } : {}),
    });
  }

  existing.sort((a, b) => a.time - b.time);

  return {
    ...clip,
    keyframes: {
      ...clip.keyframes,
      [prop]: existing,
    },
  };
}

/** Move one existing keyframe without mutating the source clip. */
export function moveKeyframe(
  clip: TimelineClip,
  prop: AnimatableProperty,
  keyframeId: string,
  localTime: number,
  value: number
): TimelineClip {
  const existing = clip.keyframes[prop] ?? [];
  if (!existing.some((keyframe) => keyframe.id === keyframeId)) return clip;
  const clampedTime = clamp(Number(localTime.toFixed(4)), 0, clip.duration);
  const nextList = existing
    .map((keyframe) =>
      keyframe.id === keyframeId
        ? { ...keyframe, time: clampedTime, value }
        : keyframe
    )
    .sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
  return {
    ...clip,
    keyframes: { ...clip.keyframes, [prop]: nextList },
  };
}

export function togglePropertyKeyframing(
  clip: TimelineClip,
  prop: AnimatableProperty,
  localTime: number
): TimelineClip {
  const existing = clip.keyframes[prop];
  if (existing && existing.length > 0) {
    const frozenValue = interpolateKeyframes(
      existing,
      localTime,
      getAnimatableBaseValue(clip, prop)
    );
    const nextKeyframes = { ...clip.keyframes };
    delete nextKeyframes[prop];
    if (prop === 'shapeWidth' || prop === 'shapeHeight') {
      if (!clip.shapeProps) return { ...clip, keyframes: nextKeyframes };
      return {
        ...clip,
        shapeProps: {
          ...clip.shapeProps,
          [prop === 'shapeWidth' ? 'width' : 'height']: Number(frozenValue.toFixed(2)),
        },
        keyframes: nextKeyframes,
      };
    }
    if (prop === 'volume') {
      return { ...clip, volume: Number(frozenValue.toFixed(2)), keyframes: nextKeyframes };
    }
    const maskField = MASK_ANIMATABLE_FIELDS[prop];
    if (maskField) {
      const mask = clip.mask ?? DEFAULT_ANIMATABLE_MASK;
      return {
        ...clip,
        mask: { ...mask, [maskField]: Number(frozenValue.toFixed(2)) },
        keyframes: nextKeyframes,
      };
    }
    return {
      ...clip,
      transform: { ...clip.transform, [prop]: Number(frozenValue.toFixed(2)) },
      keyframes: nextKeyframes,
    };
  }

  return upsertKeyframe(
    clip,
    prop,
    localTime,
    getAnimatableBaseValue(clip, prop),
    'ease-in-out'
  );
}

export function removeKeyframeAtTime(
  clip: TimelineClip,
  prop: AnimatableProperty,
  keyframeId: string
): TimelineClip {
  const existing = clip.keyframes[prop] ?? [];
  const filtered = existing.filter((k) => k.id !== keyframeId);
  const nextKeyframes = { ...clip.keyframes };
  if (filtered.length === 0) {
    delete nextKeyframes[prop];
  } else {
    nextKeyframes[prop] = filtered;
  }
  return {
    ...clip,
    keyframes: nextKeyframes,
  };
}

export function updateKeyframeEasing(
  clip: TimelineClip,
  prop: AnimatableProperty,
  keyframeId: string,
  easing: EasingType,
  bezier?: [number, number, number, number]
): TimelineClip {
  const existing = clip.keyframes[prop] ?? [];
  return {
    ...clip,
    keyframes: {
      ...clip.keyframes,
      [prop]: existing.map((k) =>
        k.id === keyframeId ? { ...k, easing, bezier } : k
      ),
    },
  };
}
