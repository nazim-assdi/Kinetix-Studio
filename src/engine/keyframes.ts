import {
  AnimatableProperty,
  CompositionSettings,
  EasingType,
  Keyframe,
  LayerMask,
  TimelineClip,
  TransformState,
} from '../types/editor';
import { clamp } from './timecode';
import { evaluateExpression } from './expressions';
import type { ExpressionRuntimeHost } from './expressions';
import { createTextDocument } from './textDocument';
import { identityMatrix4, invertMatrix4, matrix4FromTransform, multiplyMatrix4, transformPoint3, transformDirection3 } from './matrix4';

export function getClipTimelineTime(clip: TimelineClip, globalTime: number): number {
  return clamp(globalTime - clip.start, 0, clip.duration);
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
      speed: clamp(point.speed, 0.1, 8),
    }))
    .sort((a, b) => a.time - b.time);
  if (points.length === 0) return clamp(clip.speed ?? 1, 0.1, 8);

  const baseSpeed = clamp(clip.speed ?? 1, 0.1, 8);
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
      speed: clamp(point.speed, 0.1, 8),
    }))
    .sort((a, b) => a.time - b.time);
  const baseSpeed = clamp(clip.speed ?? 1, 0.1, 8);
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
  return clip.reversed
    ? Math.max(0, clip.duration - sourceElapsed)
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
  clip: TimelineClip, globalTime: number, allClips?: TimelineClip[],
  evaluationStack: Set<string> = new Set(),
  composition?: CompositionSettings,
  runtimeHost?: ExpressionRuntimeHost
): TransformState {
  const localTime = getClipTimelineTime(clip, globalTime);
  const exp = clip.expressions ?? {};
  const evalProp = (prop: AnimatableProperty, baseVal: number, seedOffset: number): number => {
    const propertyKey = `${clip.id}:${prop}`;
    const interpolated = interpolateKeyframes(clip.keyframes[prop], localTime, baseVal);
    // Expression recursion reads the pre-expression value on re-entry, preventing dependency loops.
    if (evaluationStack.has(propertyKey)) return interpolated;
    evaluationStack.add(propertyKey);
    try {
      const sampleValueAtTime = (sampleTime: number) =>
        interpolateKeyframes(clip.keyframes[prop], getClipTimelineTime(clip, sampleTime), baseVal);
      const sampleEffectProperty = (sourceClipId: string, effectId: string, parameter: string, sampleTime: number) => {
        const sourceClip = allClips?.find((candidate) => candidate.id === sourceClipId);
        const effect = sourceClip?.effects.find((candidate) => candidate.id === effectId);
        if (!sourceClip || !effect) return undefined;
        return interpolateKeyframes(
          effect.keyframes?.[parameter],
          getClipTimelineTime(sourceClip, sampleTime),
          effect.params[parameter] ?? 0
        );
      };
      const sampleNestedEffectProperty = (sourceClipId: string, effectId: string, propertyId: string, sampleTime: number) => {
        const sourceClip = allClips?.find((candidate) => candidate.id === sourceClipId);
        const effect = sourceClip?.effects.find((candidate) => candidate.id === effectId);
        if (!sourceClip || !effect) return undefined;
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
        return interpolateKeyframes(
          property.keyframes,
          getClipTimelineTime(sourceClip, sampleTime),
          property.value
        );
      };
      const sampleLayerProperty = (sourceClipId: string, sourceProperty: string, sampleTime: number) => {
        const sourceClip = allClips?.find((candidate) => candidate.id === sourceClipId);
        if (!sourceClip) return undefined;
        if (sourceProperty.startsWith('controller:')) {
          return sourceClip.controllerSliders?.find((item) => item.id === sourceProperty.slice(11))?.value;
        }
        const sourceTransform = evaluateClipTransform(sourceClip, sampleTime, allClips, evaluationStack, composition, runtimeHost);
        if (sourceProperty === 'scale') return sourceTransform.scale;
        return (sourceTransform as unknown as Partial<Record<AnimatableProperty, number>>)[sourceProperty as AnimatableProperty];
      };
      const resolveLayerMatrix = (layerId: string, sampleTime: number) => {
        const chain: TimelineClip[] = [];
        const visited = new Set<string>();
        let layer = allClips?.find((candidate) => candidate.id === layerId);
        while (layer && !visited.has(layer.id)) {
          visited.add(layer.id);
          chain.push(layer);
          layer = layer.parentId ? allClips?.find((candidate) => candidate.id === layer!.parentId) : undefined;
        }
        let matrix = identityMatrix4();
        for (let index = chain.length - 1; index >= 0; index--) {
          const node = chain[index];
          if (node.parentOffsetMatrix?.length === 16) matrix = multiplyMatrix4(matrix, node.parentOffsetMatrix);
          else if (node.parentOffset) matrix = multiplyMatrix4(matrix, matrix4FromTransform(node.parentOffset));
          const nodeTransform = evaluateClipTransform(node, sampleTime, allClips, evaluationStack, composition, runtimeHost);
          matrix = multiplyMatrix4(matrix, matrix4FromTransform(nodeTransform));
        }
        return matrix;
      };
      const toWorld = (layerId: string, point: number[], sampleTime: number) => {
        const worldPoint = transformPoint3(resolveLayerMatrix(layerId, sampleTime), {
          x: Number(point[0] ?? 0), y: Number(point[1] ?? 0), z: Number(point[2] ?? 0),
        });
        return [worldPoint.x, worldPoint.y, worldPoint.z];
      };
      const fromWorld = (layerId: string, point: number[], sampleTime: number) => {
        const inverse = invertMatrix4(resolveLayerMatrix(layerId, sampleTime));
        if (!inverse) return point;
        const localPoint = transformPoint3(inverse, {
          x: Number(point[0] ?? 0), y: Number(point[1] ?? 0), z: Number(point[2] ?? 0),
        });
        return [localPoint.x, localPoint.y, localPoint.z];
      };
      const toWorldVec = (layerId: string, vector: number[], sampleTime: number) => {
        const v = transformDirection3(resolveLayerMatrix(layerId, sampleTime), {
          x: Number(vector[0] ?? 0), y: Number(vector[1] ?? 0), z: Number(vector[2] ?? 0),
        });
        return [v.x, v.y, v.z];
      };
      const fromWorldVec = (layerId: string, vector: number[], sampleTime: number) => {
        const inverse = invertMatrix4(resolveLayerMatrix(layerId, sampleTime));
        if (!inverse) return vector;
        const v = transformDirection3(inverse, {
          x: Number(vector[0] ?? 0), y: Number(vector[1] ?? 0), z: Number(vector[2] ?? 0),
        });
        return [v.x, v.y, v.z];
      };
      const toComp = (layerId: string, point: number[], sampleTime: number) => {
        const matrix = resolveLayerMatrix(layerId, sampleTime);
        return runtimeHost?.toComp?.(layerId, point, sampleTime, matrix) ?? (() => {
          const worldPoint = toWorld(layerId, point, sampleTime);
          return [worldPoint[0] + (composition?.width ?? 1920) / 2, worldPoint[1] + (composition?.height ?? 1080) / 2, worldPoint[2]];
        })();
      };
      const fromComp = (layerId: string, point: number[], sampleTime: number) => {
        const matrix = resolveLayerMatrix(layerId, sampleTime);
        return runtimeHost?.fromComp?.(layerId, point, sampleTime, matrix) ?? fromWorld(layerId, [
          Number(point[0] ?? 0) - (composition?.width ?? 1920) / 2,
          Number(point[1] ?? 0) - (composition?.height ?? 1080) / 2,
          Number(point[2] ?? 0),
        ], sampleTime);
      };
          const toCompVec = (layerId: string, vector: number[], sampleTime: number) =>
        runtimeHost?.toCompVec?.(layerId, vector, sampleTime, resolveLayerMatrix(layerId, sampleTime)) ?? vector;
      const fromCompVec = (layerId: string, vector: number[], sampleTime: number) =>
        runtimeHost?.fromCompVec?.(layerId, vector, sampleTime, resolveLayerMatrix(layerId, sampleTime)) ?? vector;
      const ownExpression = exp[prop];
      const ownValue = ownExpression ? evaluateExpression(ownExpression, {
        time: globalTime, localTime, duration: clip.duration, value: interpolated,
        seedOffset, property: prop, clip, allClips, keyframes: clip.keyframes[prop] ?? [],
        composition: composition ? { name: composition.name, width: composition.width, height: composition.height, duration: composition.duration, fps: composition.fps } : undefined,
        textDocument: clip.textProps ? createTextDocument(clip.textProps) : undefined,
        host: runtimeHost,
        activeCameraId: runtimeHost?.getActiveCameraId?.(globalTime),
        sampleValueAtTime, sampleLayerProperty, sampleEffectProperty, sampleNestedEffectProperty, toWorld, fromWorld, toComp, fromComp, toWorldVec, fromWorldVec,
      }) : interpolated;
      const link = clip.propertyLinks?.[prop];
      if (!link || link.enabled === false || !allClips?.length) return ownValue;
      const sourceClip = allClips.find((candidate) => candidate.id === link.sourceClipId);
      if (!sourceClip) return ownValue;
      let sourceValue: number | undefined;
      if (link.sourceProperty.startsWith('controller:')) {
        sourceValue = sourceClip.controllerSliders?.find((item) => item.id === link.sourceProperty.slice(11))?.value;
      } else {
        const sourceTransform = evaluateClipTransform(sourceClip, globalTime, allClips, evaluationStack, composition, runtimeHost);
        sourceValue = (sourceTransform as unknown as Partial<Record<AnimatableProperty, number>>)[link.sourceProperty as AnimatableProperty];
      }
      if (typeof sourceValue !== 'number' || !Number.isFinite(sourceValue)) return ownValue;
      return evaluateExpression(link.expression ?? 'source', {
        time: globalTime, localTime, duration: clip.duration, value: ownValue,
        source: sourceValue, seedOffset, property: prop, clip, allClips,
        keyframes: clip.keyframes[prop] ?? [],
        composition: composition ? { name: composition.name, width: composition.width, height: composition.height, duration: composition.duration, fps: composition.fps } : undefined,
        textDocument: clip.textProps ? createTextDocument(clip.textProps) : undefined,
        host: runtimeHost,
        activeCameraId: runtimeHost?.getActiveCameraId?.(globalTime),
        sampleValueAtTime, sampleLayerProperty, sampleEffectProperty, sampleNestedEffectProperty,
        toWorld, fromWorld, toComp, fromComp, toWorldVec, fromWorldVec,
      });
    } finally {
      evaluationStack.delete(propertyKey);
    }
  };

  return {
    x: evalProp('x', clip.transform.x, 1.1),
    y: evalProp('y', clip.transform.y, 2.3),
    z: evalProp('z', clip.transform.z ?? 0, 3.7),
    anchorX: evalProp('anchorX', clip.transform.anchorX ?? 0, 4.1),
    anchorY: evalProp('anchorY', clip.transform.anchorY ?? 0, 5.2),
    scale: evalProp('scale', clip.transform.scale, 6.4),
    scaleX: (clip.transform.scaleX !== undefined || clip.keyframes.scaleX?.length || exp.scaleX)
      ? evalProp('scaleX', clip.transform.scaleX ?? clip.transform.scale, 6.41)
      : evalProp('scale', clip.transform.scale, 6.4),
    scaleY: (clip.transform.scaleY !== undefined || clip.keyframes.scaleY?.length || exp.scaleY)
      ? evalProp('scaleY', clip.transform.scaleY ?? clip.transform.scale, 6.42)
      : evalProp('scale', clip.transform.scale, 6.4),
    scaleZ: (clip.transform.scaleZ !== undefined || clip.keyframes.scaleZ?.length || exp.scaleZ)
      ? evalProp('scaleZ', clip.transform.scaleZ ?? clip.transform.scale, 6.43)
      : evalProp('scale', clip.transform.scale, 6.4),
    shearXY: evalProp('shearXY', clip.transform.shearXY ?? 0, 6.51),
    shearXZ: evalProp('shearXZ', clip.transform.shearXZ ?? 0, 6.52),
    shearYZ: evalProp('shearYZ', clip.transform.shearYZ ?? 0, 6.53),
    rotation: evalProp('rotation', clip.transform.rotation, 7.8),
    rotationX: evalProp('rotationX', clip.transform.rotationX ?? 0, 8.5),
    rotationY: evalProp('rotationY', clip.transform.rotationY ?? 0, 9.9),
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
  generator: 'none',
  generatorAmount: 65,
  grow: 0,
  sharpen: 0,
  smooth: 0,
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
  if (prop === 'scaleX') return clip.transform.scaleX ?? clip.transform.scale;
  if (prop === 'scaleY') return clip.transform.scaleY ?? clip.transform.scale;
  if (prop === 'scaleZ') return clip.transform.scaleZ ?? clip.transform.scale;
  if (prop === 'shearXY' || prop === 'shearXZ' || prop === 'shearYZ') return clip.transform[prop] ?? 0;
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
  clip: TimelineClip, prop: AnimatableProperty, globalTime: number, allClips?: TimelineClip[], composition?: CompositionSettings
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
      const transform = evaluateClipTransform(clip, globalTime, allClips, new Set(), composition);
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
      points: nextMask.points,
      paths: nextMask.paths,
      strokeWidth: nextMask.strokeWidth,
      generator: nextMask.generator ?? 'none',
      generatorAmount: nextMask.generatorAmount ?? 65,
      grow: nextMask.grow ?? 0,
      sharpen: nextMask.sharpen ?? 0,
      smooth: nextMask.smooth ?? 0,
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
    updated = upsertAutoKeyframe(updated, prop, localTime, nextMask[field]);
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

/** Start keyframing on first edit by preserving the original value at frame zero. */
export function upsertAutoKeyframe(
  clip: TimelineClip,
  prop: AnimatableProperty,
  localTime: number,
  value: number
): TimelineClip {
  const time = clamp(localTime, 0, clip.duration);
  const hasKeys = (clip.keyframes[prop]?.length ?? 0) > 0;
  const seeded = !hasKeys && time > 0.000001
    ? upsertKeyframe(clip, prop, 0, getAnimatableBaseValue(clip, prop))
    : clip;
  return upsertKeyframe(seeded, prop, time, value);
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
