import {
  AnimatableProperty,
  EffectDefinition,
  EffectItem,
  EffectType,
  KeyframeMap,
  TimelineClip,
  TimelineTrack,
  SpeedRampPoint,
} from '../types/editor';
import { clamp } from './timecode';
import { getAnimatableBaseValue, getClipSourceElapsedTime, getClipSpeedAtLocalTime, interpolateKeyframes } from './keyframes';
import { getRegisteredPluginEffectDefinitions } from './effectPlugins';
import './advancedEffectSuites';
import './aeCategoryCoverageSuites';
import './aeMissingCategorySuites';

/**
 * Find an unlocked lane of the requested type with no clip intersecting the
 * requested time range. An explicit drop target is preferred only when it is
 * genuinely free; otherwise insertion falls back to another available lane.
 */
export function findAvailableTrackForInsertion(
  tracks: TimelineTrack[],
  clips: TimelineClip[],
  trackKind: 'video' | 'audio',
  start: number,
  duration: number,
  preferredTrackId?: string
): string | null {
  const safeStart = Math.max(0, Number.isFinite(start) ? start : 0);
  const safeDuration = Math.max(0.05, Number.isFinite(duration) ? duration : 0.05);
  const safeEnd = safeStart + safeDuration;
  const isAvailable = (track: TimelineTrack) =>
    track.kind === trackKind && !track.locked && !clips.some((clip) =>
      clip.trackId === track.id &&
      clip.start < safeEnd - 0.000001 &&
      clip.start + Math.max(0, clip.duration) > safeStart + 0.000001
    );

  const preferred = preferredTrackId
    ? tracks.find((track) => track.id === preferredTrackId)
    : undefined;
  if (preferred && isAvailable(preferred)) return preferred.id;
  return tracks.find(isAvailable)?.id ?? null;
}

/** Display order for the Kinetix After Effects-style effect categories. */
export const EFFECT_CATEGORY_ORDER = [
  '3D Channel', 'Blur & Sharpen', 'Color Correction', 'Distort', 'Generate',
  'Perspective', 'Simulation', 'Stylize', 'Keying', 'Matte', 'Noise & Grain',
  'Time', 'Transition', 'Audio', 'Channel', 'Text', 'Utility', 'Immersive Video',
] as const;

export const EFFECT_LIBRARY: EffectDefinition[] = [
  {
    type: 'blur',
    name: 'Gaussian Blur',
    category: 'Blur & Sharpen',
    description: 'Smooth optical blur with adjustable radius.',
    defaultParams: { radius: 8 },
  },
  {
    type: 'motionblur',
    name: 'Directional Motion Blur',
    category: 'Blur & Sharpen',
    description: 'High-speed shutter directional smear.',
    defaultParams: { amount: 24, angle: 0 },
  },
  {
    type: 'glow',
    name: 'Cinema Glow',
    category: 'Stylize',
    description: 'Soft highlight bloom and atmospheric halation.',
    defaultParams: { intensity: 45, radius: 18, hue: 215, mode: 0 },
  },
  {
    type: 'dropshadow',
    name: 'Drop Shadow',
    category: 'Stylize',
    description: 'Soft directional depth shadow behind layer.',
    defaultParams: { blur: 18, distance: 12, opacity: 70 },
  },
  {
    type: 'filmgrain',
    name: '35mm Film Grain',
    category: 'Stylize',
    description: 'Organic cinema emulsion grain texture.',
    defaultParams: { amount: 18, size: 2, seed: 0 },
  },
  {
    type: 'posterize',
    name: 'Posterize Levels',
    category: 'Stylize',
    description: 'Quantizes tonal steps for graphic look.',
    defaultParams: { levels: 6, mode: 0, dither: 0, hue: 0 },
  },
  {
    type: 'color',
    name: 'Lumetri Color',
    category: 'Color Correction',
    description: 'Exposure, contrast, saturation, and hue grading.',
    defaultParams: { exposure: 100, contrast: 112, saturation: 108, hue: 0 },
  },
  {
    type: 'hue_sat',
    name: 'Hue / Saturation',
    category: 'Color Correction',
    description: 'Master hue shift and color vibrance.',
    defaultParams: { hue: 0, saturation: 115, lightness: 100 },
  },
  {
    type: 'tint',
    name: 'Duotone Tint',
    category: 'Color Correction',
    description: 'Warm/cool cinematic split-tone wash.',
    defaultParams: { warmth: 25, amount: 35, hue: 38 },
  },
  {
    type: 'vignette',
    name: 'Edge Vignette',
    category: 'Color Correction',
    description: 'Optical lens falloff around frame perimeter.',
    defaultParams: { amount: 55, softness: 65, centerX: 50, centerY: 50, oval: 100, rotation: 0 },
  },
  {
    type: 'chromatic',
    name: 'Chromatic Aberration',
    category: 'Distort',
    description: 'Prismatic RGB channel separation on edges.',
    defaultParams: { shift: 6 },
  },
  {
    type: 'glitch',
    name: 'Digital Glitch',
    category: 'Distort',
    description: 'Horizontal scanline displacement slices.',
    defaultParams: { amount: 25, slices: 8 },
  },
  {
    type: 'wavewarp',
    name: 'Wave Warp',
    category: 'Distort',
    description: 'Fluid sinusoidal ripple distortion over time.',
    defaultParams: { height: 12, width: 35, speed: 4 },
  },
  {
    type: 'lensflare',
    name: 'Anamorphic Lens Flare',
    category: 'Generate',
    description: 'Horizontal anamorphic optical streak & flare.',
    defaultParams: { brightness: 65, x: 50, y: 35, hue: 215, streak: 65, streakAngle: 0, streakWidth: 100 },
  },
  {
    type: 'chromakey',
    name: 'Keylight Advanced',
    category: 'Keying',
    description: 'Screen-color keyer with chroma or RGB matching, custom RGB sampling, matte clipping, alpha shaping, edge feathering, matte choke, spill suppression and edge decontamination.',
    defaultParams: {
      hueTarget: 120, tolerance: 42, softness: 16, mode: 0,
      customColor: 0, keyRed: 0, keyGreen: 255, keyBlue: 0,
      matteChoke: 0, edgeFeather: 12, blackClip: 0, whiteClip: 100,
      alphaContrast: 100, alphaGamma: 1, alphaBias: 0,
      spillSuppression: 68, spillBalance: 50, edgeDecontaminate: 35,
      preBlur: 0,
    },
  },
  {
    type: 'lumakey',
    name: 'Luma Key',
    category: 'Keying',
    description: 'Key dark or bright regions by luminance with adjustable threshold, softness, matte clipping, alpha contrast, choke and edge feather.',
    defaultParams: {
      threshold: 32, keySide: 0, softness: 24, matteChoke: 0,
      edgeFeather: 10, blackClip: 0, whiteClip: 100,
      alphaContrast: 100, alphaGamma: 1, alphaBias: 0,
    },
  },
  {
    type: 'spill_suppress',
    name: 'Advanced Spill Suppressor',
    category: 'Keying',
    description: 'Reduce green or blue color contamination while preserving luminance and source alpha.',
    defaultParams: { hueTarget: 120, amount: 70, threshold: 18, edgeProtect: 55 },
  },
  {
    type: 'sharpen',
    name: 'Unsharp Mask / Crisp',
    category: 'Blur & Sharpen',
    description: 'Cinema contrast clarity & micro-detail edge boost.',
    defaultParams: { amount: 35 },
  },
  {
    type: 'pixelate',
    name: 'Mosaic Pixelate',
    category: 'Stylize',
    description: 'Retro / censor geometric pixel block grid.',
    defaultParams: { size: 12 },
  },
  {
    type: 'halation',
    name: '35mm Film Halation',
    category: 'Stylize',
    description: 'Warm red-orange analog highlight bloom halo.',
    defaultParams: { intensity: 40, spread: 24 },
  },
  {
    type: 'invert',
    name: 'Invert',
    category: 'Stylize',
    description: 'Invert RGB channels while retaining source alpha.',
    defaultParams: {},
  },
  {
    type: 'threshold',
    name: 'Luma Threshold',
    category: 'Stylize',
    description: 'Convert luminance into a hard black and white matte.',
    defaultParams: { level: 128 },
  },
  {
    type: 'solarize',
    name: 'Solarize',
    category: 'Color Correction',
    description: 'Invert highlights above a luminance threshold.',
    defaultParams: { threshold: 128 },
  },
  {
    type: 'emboss',
    name: 'Emboss',
    category: 'Stylize',
    description: 'Create directional raised relief from image detail.',
    defaultParams: { strength: 65, angle: 135 },
  },
  {
    type: 'edges',
    name: 'Find Edges',
    category: 'Stylize',
    description: 'Extract high contrast contours using a Sobel-style edge pass.',
    defaultParams: { strength: 75, invert: 0 },
  },
  {
    type: 'mirror',
    name: 'Mirror',
    category: 'Distort',
    description: 'Mirror a layer horizontally around its center axis.',
    defaultParams: {},
  },
  {
    type: 'radialblur',
    name: 'Radial Blur',
    category: 'Blur & Sharpen',
    description: 'Create a center-weighted zoom streak with an adjustable focal point.',
    defaultParams: { amount: 24, x: 50, y: 50 },
  },
  {
    type: 'fastboxblur', name: 'Fast Box Blur', category: 'Blur & Sharpen',
    description: 'Fast multi-pass box blur with separate radius and quality controls.',
    defaultParams: { radius: 12, iterations: 2 },
  },
  {
    type: 'directionalblur', name: 'Directional Blur', category: 'Blur & Sharpen',
    description: 'Directional streak blur with an animatable angle.',
    defaultParams: { amount: 18, angle: 0 },
  },
  {
    type: 'channelblur', name: 'Channel Blur', category: 'Blur & Sharpen',
    description: 'Independent red, green and blue channel blur.',
    defaultParams: { red: 3, green: 0, blue: 3 },
  },
  {
    type: 'unsharpmask', name: 'Unsharp Mask', category: 'Blur & Sharpen',
    description: 'Edge-aware crispness with amount, radius and threshold.',
    defaultParams: { amount: 65, radius: 2, threshold: 8 },
  },
  {
    type: 'crossblur', name: 'Cross Blur', category: 'Blur & Sharpen',
    description: 'Cross-axis optical blur for soft motion and diffusion.',
    defaultParams: { amount: 18, angle: 0 },
  },
  {
    type: 'blackwhite', name: 'Black & White', category: 'Color Correction',
    description: 'Channel-weighted monochrome conversion with red, green and blue mix.',
    defaultParams: { red: 40, green: 60, blue: 20 },
  },
  {
    type: 'exposure', name: 'Exposure', category: 'Color Correction',
    description: 'Exposure in stops with offset and gamma adjustment.',
    defaultParams: { stops: 0, offset: 0, gamma: 1 },
  },
  {
    type: 'vibrance', name: 'Vibrance', category: 'Color Correction',
    description: 'Selective saturation that protects already-saturated colors.',
    defaultParams: { amount: 35 },
  },
  {
    type: 'duotone', name: 'Duotone', category: 'Color Correction',
    description: 'Map luminance to two independently controlled color hues.',
    defaultParams: { amount: 100, hue1: 220, hue2: 35 },
  },
  {
    type: 'channelmixer', name: 'Channel Mixer', category: 'Channel',
    description: 'Cross-mix RGB channels for creative color remapping.',
    defaultParams: { red: 100, green: 100, blue: 100 },
  },
  {
    type: 'bulge', name: 'Bulge', category: 'Distort',
    description: 'Radial lens bulge with an animatable center and radius.',
    defaultParams: { amount: 35, radius: 35, x: 50, y: 50 },
  },
  {
    type: 'spherize', name: 'Spherize', category: 'Distort',
    description: 'Spherical lens distortion around a selectable center.',
    defaultParams: { amount: 40, x: 50, y: 50 },
  },
  {
    type: 'twirl', name: 'Twirl', category: 'Distort',
    description: 'Twist pixels around a controllable radial center.',
    defaultParams: { angle: 60, radius: 40, x: 50, y: 50 },
  },
  {
    type: 'ripple', name: 'Ripple', category: 'Distort',
    description: 'Animate concentric wave displacement from a point.',
    defaultParams: { amount: 18, frequency: 6, speed: 2 },
  },
  {
    type: 'offset', name: 'Offset', category: 'Distort',
    description: 'Translate image pixels horizontally and vertically with wraparound.',
    defaultParams: { x: 0, y: 0 },
  },
  {
    type: 'kaleidoscope', name: 'Kaleidoscope', category: 'Stylize',
    description: 'Reflect a configurable number of image wedges around the center.',
    defaultParams: { segments: 8, rotation: 0 },
  },
  {
    type: 'turbulentdisplace', name: 'Turbulent Displace', category: 'Distort',
    description: 'Organic animated displacement using layered sine fields.',
    defaultParams: { amount: 18, size: 60, speed: 1 },
  },
  {
    type: 'fourcolorgradient', name: '4-Color Gradient', category: 'Generate',
    description: 'Generate a four-corner blended color field over the source.',
    defaultParams: { blend: 70, rotation: 0 },
  },
  {
    type: 'checkerboard', name: 'Checkerboard', category: 'Generate',
    description: 'Overlay a configurable checkerboard pattern.',
    defaultParams: { size: 40, opacity: 60 },
  },
  {
    type: 'grid', name: 'Grid', category: 'Generate',
    description: 'Generate an adjustable grid overlay.',
    defaultParams: { size: 50, lineWidth: 1, opacity: 50 },
  },
  {
    type: 'lightsweep', name: 'Light Sweep', category: 'Generate',
    description: 'Animate a moving specular sweep across the layer.',
    defaultParams: { intensity: 65, position: 50, width: 20, angle: 0, speed: 0 },
  },
  {
    type: 'edgeglow', name: 'Edge Glow', category: 'Stylize',
    description: 'Neon edge bloom generated from detected source contours.',
    defaultParams: { intensity: 55, radius: 12, threshold: 150 },
  },
  {
    type: 'noise', name: 'Noise', category: 'Noise & Grain',
    description: 'Add controllable monochrome or chromatic sensor noise.',
    defaultParams: { amount: 14, monochrome: 1 },
  },
  {
    type: 'fractalnoise', name: 'Fractal Noise', category: 'Noise & Grain',
    description: 'Generate layered animated noise with contrast and scale.',
    defaultParams: { contrast: 120, brightness: 0, scale: 80, evolution: 1 },
  },
  {
    type: 'scanlines', name: 'Scan Lines', category: 'Noise & Grain',
    description: 'Overlay animated CRT scan lines.',
    defaultParams: { spacing: 4, opacity: 25 },
  },
  {
    type: 'halftone', name: 'Halftone', category: 'Stylize',
    description: 'Convert luminance into a configurable print-dot pattern.',
    defaultParams: { size: 5, angle: 45, contrast: 1 },
  },
  {
    type: 'filmdamage', name: 'Film Damage', category: 'Noise & Grain',
    description: 'Add dust, scratches, gate weave and analog flicker.',
    defaultParams: { amount: 28, scratches: 0.4, dust: 0.5, flicker: 0.15 },
  },
  {
    type: 'vhs', name: 'VHS Damage', category: 'Noise & Grain',
    description: 'Analog tape tracking, chroma bleed and scan noise.',
    defaultParams: { amount: 50, tracking: 35, noise: 35, colorBleed: 30 },
  },
  {
    type: 'lensdistortion', name: 'Lens Distortion', category: 'Distort',
    description: 'Barrel or pincushion lens distortion with edge compensation.',
    defaultParams: { amount: 25, zoom: 100 },
  },
  {
    type: 'bevelalpha', name: 'Bevel Alpha', category: 'Perspective',
    description: 'Create a directional bevel from the layer alpha silhouette.',
    defaultParams: { depth: 8, softness: 4 },
  },
  {
    type: 'channelshift', name: 'RGB Channel Shift', category: 'Channel',
    description: 'Offset red, green and blue channels independently.',
    defaultParams: { redX: 2, redY: 0, greenX: 0, greenY: 0, blueX: -2, blueY: 0 },
  },
  {
    type: 'mattechoker', name: 'Matte Choker', category: 'Matte',
    description: 'Contract or expand the layer alpha with edge softness.',
    defaultParams: { amount: 6, softness: 2 },
  },
  ...getRegisteredPluginEffectDefinitions(),
];

/** Keep one live instance of each shader type on a clip. */
export function dedupeEffectStack(effects: EffectItem[] = []): EffectItem[] {
  const seen = new Set<EffectType>();
  const unique: EffectItem[] = [];
  for (const effect of effects) {
    if (!effect || seen.has(effect.type)) continue;
    seen.add(effect.type);
    unique.push(effect);
  }
  return unique;
}

export function createEffectInstance(type: EffectType): EffectItem {
  const def = EFFECT_LIBRARY.find((e) => e.type === type) ?? getRegisteredPluginEffectDefinitions().find((e) => e.type === type);
  if (!def) {
    throw new Error(`Unknown effect type: ${type}`);
  }
  return {
    id: `fx_${type}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    type: def.type,
    name: def.name,
    enabled: true,
    params: { ...def.defaultParams },
    ...(def.pluginId ? { pluginId: def.pluginId, pluginEffectId: def.pluginEffectId } : {}),
  };
}

/** Creates an independent audio companion for a video timeline clip. */
function sliceSpeedRamp(
  clip: TimelineClip,
  startTime: number,
  endTime: number,
  suffix: string,
): SpeedRampPoint[] | undefined {
  if (!clip.speedRamp) return undefined;
  if (clip.speedRamp.length === 0) return [];

  const start = Math.max(0, Math.min(clip.duration, startTime));
  const end = Math.max(start, Math.min(clip.duration, endTime));
  const findPoint = (time: number) => clip.speedRamp!
    .filter((point) => Math.abs(point.time - time) <= 0.001)
    .slice(-1)[0];
  const startPoint = findPoint(start);
  const endPoint = findPoint(end);
  const result: SpeedRampPoint[] = [
    startPoint
      ? { ...startPoint, time: 0 }
      : { id: `${clip.id}_speed_${suffix}_start`, time: 0, speed: getClipSpeedAtLocalTime(clip, start) },
    ...clip.speedRamp
      .filter((point) => point.time > start + 0.001 && point.time < end - 0.001)
      .map((point) => ({
        ...point,
        id: `${point.id}_${suffix}`,
        time: Number((point.time - start).toFixed(3)),
      })),
    endPoint
      ? { ...endPoint, time: Number((end - start).toFixed(3)) }
      : { id: `${clip.id}_speed_${suffix}_end`, time: Number((end - start).toFixed(3)), speed: getClipSpeedAtLocalTime(clip, end) },
  ];
  return result.sort((a, b) => a.time - b.time);
}

export function createCompanionAudioClip(
  videoClip: TimelineClip,
  audioTrackId: string,
  waveform: number[] = []
): TimelineClip {
  return {
    ...videoClip,
    id: `${videoClip.id}_audio`,
    trackId: audioTrackId,
    name: `${videoClip.name} · Audio`,
    kind: 'audio',
    is3D: false,
    parentId: null,
    blendMode: 'normal',
    transform: {
      x: 0, y: 0, z: 0, scale: 100, rotation: 0,
      rotationX: 0, rotationY: 0, opacity: 100,
    },
    keyframes: {},
    expressions: undefined,
    effects: [],
    fusionGraph: undefined,
    mask: undefined,
    colorGrade: undefined,
    volume: 100,
    fadeIn: 0,
    fadeOut: 0,
    textProps: undefined,
    shapeProps: undefined,
    pathProps: undefined,
    solidProps: undefined,
    cameraProps: undefined,
    lightProps: undefined,
    particleProps: undefined,
    visualizerProps: undefined,
    captionProps: undefined,
    waveform: [...waveform],
    synthPreset: undefined,
    transitionIn: undefined,
    colorLabel: '#14B8A6',
  };
}

export function splitClipAtTime(
  clip: TimelineClip,
  splitTime: number,
  minDuration: number = 0.1
): [TimelineClip, TimelineClip] | null {
  const offset = splitTime - clip.start;
  if (offset < minDuration || clip.duration - offset < minDuration) {
    return null;
  }

  const leftDuration = Number(offset.toFixed(3));
  const rightDuration = Number((clip.duration - leftDuration).toFixed(3));
  const sourceElapsedAtSplit = getClipSourceElapsedTime(clip, leftDuration);
  const totalSourceElapsed = getClipSourceElapsedTime(clip, clip.duration);
  const leftSpeedRamp = sliceSpeedRamp(clip, 0, leftDuration, 'split-left');
  const rightSpeedRamp = sliceSpeedRamp(clip, leftDuration, clip.duration, 'split-right');

  const sliceEffects = (segmentStart: number, segmentDuration: number, suffix: 'l' | 'r') => {
    const segmentEnd = segmentStart + segmentDuration;
    return clip.effects.map((effect) => {
      const hasRange = effect.startTime !== undefined || effect.endTime !== undefined;
      const sourceIn = effect.startTime ?? 0;
      const sourceOut = effect.endTime ?? clip.duration;
      const rangeIn = Math.max(0, sourceIn - segmentStart);
      const rangeOut = Math.min(segmentDuration, sourceOut - segmentStart);
      const inactive = rangeOut < rangeIn;
      const keyframes = effect.keyframes
        ? Object.fromEntries(Object.entries(effect.keyframes).map(([paramKey, frames]) => {
            const baseValue = effect.params[paramKey] ?? 0;
            const startValue = interpolateKeyframes(frames, segmentStart, baseValue);
            const endValue = interpolateKeyframes(frames, segmentEnd, baseValue);
            const sliced = [
              {
                id: `${effect.id}_${suffix}_${paramKey}_in`,
                time: 0,
                value: startValue,
                easing: 'linear' as const,
              },
              ...frames
                .filter((frame) => frame.time > segmentStart + 0.001 && frame.time < segmentEnd - 0.001)
                .map((frame) => ({
                  ...frame,
                  id: `${frame.id}_${suffix}`,
                  time: Number((frame.time - segmentStart).toFixed(3)),
                })),
              {
                id: `${effect.id}_${suffix}_${paramKey}_out`,
                time: segmentDuration,
                value: endValue,
                easing: 'linear' as const,
              },
            ];
            return [paramKey, sliced];
          }))
        : undefined;
      return {
        ...effect,
        id: suffix === 'r' ? `${effect.id}_r` : effect.id,
        params: { ...effect.params },
        ...(hasRange ? {
          startTime: inactive ? segmentDuration : Number(rangeIn.toFixed(3)),
          endTime: inactive ? 0 : Number(Math.max(rangeIn, rangeOut).toFixed(3)),
        } : {}),
        ...(keyframes ? { keyframes } : {}),
      };
    });
  };

  const leftKeyframes: KeyframeMap = {};
  const rightKeyframes: KeyframeMap = {};

  const props: AnimatableProperty[] = [
    'x',
    'y',
    'z',
    'scale',
    'rotation',
    'rotationX',
    'rotationY',
    'opacity',
    'maskX',
    'maskY',
    'maskWidth',
    'maskHeight',
    'maskFeather',
    'maskOpacity',
  ];

  for (const prop of props) {
    const kfs = clip.keyframes[prop];
    if (!kfs || kfs.length === 0) continue;

    const splitVal = Number(
      interpolateKeyframes(kfs, leftDuration, getAnimatableBaseValue(clip, prop)).toFixed(2)
    );

    const leftList = kfs
      .filter((k) => k.time < leftDuration - 0.001)
      .map((k) => ({ ...k }));
    leftList.push({
      id: `kf_${prop}_splitL_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      time: leftDuration,
      value: splitVal,
      easing: 'linear',
    });
    leftKeyframes[prop] = leftList;

    const rightList = [
      {
        id: `kf_${prop}_splitR_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        time: 0,
        value: splitVal,
        easing: 'ease-in-out' as const,
      },
      ...kfs
        .filter((k) => k.time > leftDuration + 0.001)
        .map((k) => ({
          ...k,
          id: `${k.id}_r`,
          time: Number((k.time - leftDuration).toFixed(3)),
        })),
    ];
    rightKeyframes[prop] = rightList;
  }

  const leftClip: TimelineClip = {
    ...clip,
    duration: leftDuration,
    sourceIn: clip.reversed
      ? Number((clip.sourceIn + Math.max(0, totalSourceElapsed - sourceElapsedAtSplit)).toFixed(3))
      : clip.sourceIn,
    speedRamp: leftSpeedRamp,
    keyframes: leftKeyframes,
    effects: sliceEffects(0, leftDuration, 'l'),
    fadeOut: Math.min(clip.fadeOut, leftDuration),
  };

  const rightClip: TimelineClip = {
    ...clip,
    id: `${clip.id}_cut_${Math.random().toString(36).slice(2, 6)}`,
    start: Number((clip.start + leftDuration).toFixed(3)),
    duration: rightDuration,
    sourceIn: clip.reversed
      ? clip.sourceIn
      : Number((clip.sourceIn + sourceElapsedAtSplit).toFixed(3)),
    speedRamp: rightSpeedRamp,
    keyframes: rightKeyframes,
    effects: sliceEffects(leftDuration, rightDuration, 'r'),
    // An edit-point transition belongs only to the original incoming cut.
    transitionIn: undefined,
    fadeIn: Math.min(clip.fadeIn, rightDuration),
  };

  return [leftClip, rightClip];
}

/** Splits every selected clip that crosses the same playhead time. Clips outside the edit point are left untouched. */
export function splitClipsAtTime(
  clips: TimelineClip[],
  clipIds: string[],
  splitTime: number,
  minDuration: number = 0.1
): { clips: TimelineClip[]; rightClipIds: string[]; splitCount: number } {
  const selectedIds = new Set(clipIds);
  const rightClipIds: string[] = [];
  let splitCount = 0;
  const nextClips = clips.flatMap((clip) => {
    if (!selectedIds.has(clip.id)) return [clip];
    const split = splitClipAtTime(clip, splitTime, minDuration);
    if (!split) return [clip];
    splitCount += 1;
    rightClipIds.push(split[1].id);
    return split;
  });
  return { clips: nextClips, rightClipIds, splitCount };
}

export function trimClipEdge(
  clip: TimelineClip,
  edge: 'left' | 'right',
  newEdgeTime: number,
  minDuration: number = 0.2
): TimelineClip {
  if (edge === 'right') {
    const nextDuration = Math.max(minDuration, Number((newEdgeTime - clip.start).toFixed(3)));
    const totalSourceElapsed = getClipSourceElapsedTime(clip, clip.duration);
    const retainedSourceElapsed = getClipSourceElapsedTime(clip, Math.min(clip.duration, nextDuration));
    const removedSourceElapsed = Math.max(0, totalSourceElapsed - retainedSourceElapsed);
    const nextSpeedRamp = nextDuration <= clip.duration
      ? sliceSpeedRamp(clip, 0, nextDuration, 'trim-right')
      : clip.speedRamp;
    const nextKeyframes: KeyframeMap = {};
    (Object.keys(clip.keyframes) as AnimatableProperty[]).forEach((prop) => {
      const list = clip.keyframes[prop];
      if (!list) return;
      nextKeyframes[prop] = list.map((k) => ({
        ...k,
        time: clamp(k.time, 0, nextDuration),
      }));
    });
    return {
      ...clip,
      duration: nextDuration,
      sourceIn: clip.reversed
        ? Math.max(0, Number((clip.sourceIn + removedSourceElapsed).toFixed(3)))
        : clip.sourceIn,
      speedRamp: nextSpeedRamp,
      keyframes: nextKeyframes,
    };
  }

  const maxStart = clip.start + clip.duration - minDuration;
  const clampedStart = clamp(Number(newEdgeTime.toFixed(3)), 0, maxStart);
  const delta = clampedStart - clip.start;
  const sourceDelta = delta > 0 ? getClipSourceElapsedTime(clip, delta) : delta;
  // Reverse clips play from their upper source bound down toward sourceIn.
  // A left trim keeps the lower bound fixed; forward clips advance sourceIn by
  // the integrated (not merely timeline) source elapsed time.
  const nextSourceIn = clip.reversed
    ? clip.sourceIn
    : Math.max(0, Number((clip.sourceIn + sourceDelta).toFixed(3)));
  const actualDelta = clip.reversed ? delta : (delta >= 0 ? delta : nextSourceIn - clip.sourceIn);
  const finalStart = Number((clip.start + actualDelta).toFixed(3));
  const nextDuration = Math.max(minDuration, Number((clip.duration - actualDelta).toFixed(3)));
  const nextSpeedRamp = actualDelta >= 0
    ? sliceSpeedRamp(clip, actualDelta, clip.duration, 'trim-left')
    : clip.speedRamp;

  const nextKeyframes: KeyframeMap = {};
  (Object.keys(clip.keyframes) as AnimatableProperty[]).forEach((prop) => {
    const list = clip.keyframes[prop];
    if (!list) return;
    nextKeyframes[prop] = list.map((k) => ({
      ...k,
      time: clamp(Number((k.time - actualDelta).toFixed(3)), 0, nextDuration),
    }));
  });

  return {
    ...clip,
    start: finalStart,
    duration: nextDuration,
    sourceIn: nextSourceIn,
    keyframes: nextKeyframes,
  };
}

/**
 * Premiere Pro-style Ripple Delete: removes target clip and pulls subsequent clips
 * on the same track earlier by the deleted clip's duration.
 */
export function rippleDeleteClip(
  clips: TimelineClip[],
  clipId: string,
  syncLockedTrackIds: string[] = []
): TimelineClip[] {
  const target = clips.find((c) => c.id === clipId);
  if (!target) return clips;
  const gap = target.duration;
  const rippleTrackIds = new Set([target.trackId, ...syncLockedTrackIds]);
  return clips
    .filter((c) => c.id !== clipId)
    .map((c) => {
      if (rippleTrackIds.has(c.trackId) && c.start >= target.start + target.duration - 0.005) {
        return {
          ...c,
          start: Math.max(0, Number((c.start - gap).toFixed(3))),
        };
      }
      return c;
    });
}

/**
 * Ripple-closes an empty range on one track. Later clips on that track move left;
 * other tracks remain in place so removing a gap does not unexpectedly desynchronise media.
 */
export function rippleDeleteGap(
  clips: TimelineClip[],
  trackId: string,
  gapStart: number,
  gapDuration: number,
  syncLockedTrackIds: string[] = []
): TimelineClip[] {
  const safeStart = Math.max(0, gapStart);
  const safeDuration = Math.max(0, gapDuration);
  if (safeDuration <= 0.0001) return clips;
  const gapEnd = safeStart + safeDuration;
  const rippleTrackIds = new Set([trackId, ...syncLockedTrackIds]);
  let changed = false;
  const next = clips.map((clip) => {
    if (!rippleTrackIds.has(clip.trackId) || clip.start < gapEnd - 0.001) return clip;
    changed = true;
    return {
      ...clip,
      start: Math.max(safeStart, Number((clip.start - safeDuration).toFixed(3))),
    };
  });
  return changed ? next : clips;
}

export function duplicateClip(clip: TimelineClip): TimelineClip {
  const uid = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  // Duplicate every nested layer object so editing the copy can never mutate its source.
  const cloned = typeof structuredClone === 'function'
    ? structuredClone(clip)
    : JSON.parse(JSON.stringify(clip)) as TimelineClip;
  return {
    ...cloned,
    id: `${cloned.id}_dup_${uid}`,
    name: `${cloned.name} Copy`,
    start: Number((cloned.start + cloned.duration + 0.1).toFixed(3)),
    effects: (cloned.effects ?? []).map((fx) => ({
      ...fx,
      id: `${fx.id}_dup_${uid}`,
      params: { ...fx.params },
      keyframes: fx.keyframes
        ? Object.fromEntries(Object.entries(fx.keyframes).map(([property, frames]) => [
            property,
            frames.map((frame) => ({ ...frame, id: `${frame.id}_dup_${uid}` })),
          ]))
        : undefined,
    })),
    keyframes: Object.fromEntries(
      Object.entries(cloned.keyframes ?? {}).map(([prop, list]) => [
        prop,
        (list ?? []).map((keyframe) => ({ ...keyframe, id: `${keyframe.id}_dup_${uid}` })),
      ])
    ),
    speedRamp: cloned.speedRamp?.map((point) => ({ ...point, id: `${point.id}_dup_${uid}` })),
    transitionIn: cloned.transitionIn
      ? { ...cloned.transitionIn, id: `${cloned.transitionIn.id}_dup_${uid}` }
      : undefined,
    expressions: cloned.expressions ? { ...cloned.expressions } : undefined,
  };
}

/** Paste copied timeline layers at the playhead while retaining relative offsets. */
export function pasteTimelineClipsAtTime(
  sourceClips: TimelineClip[],
  tracks: TimelineTrack[],
  playheadTime: number
): TimelineClip[] {
  if (sourceClips.length === 0) return [];
  const origin = Math.min(...sourceClips.map((clip) => clip.start));
  const safePlayhead = Math.max(0, Number.isFinite(playheadTime) ? playheadTime : 0);
  const destinationBySourceTrack = new Map<string, TimelineTrack>();
  const pastedBySourceId = new Map<string, string>();
  const pending: Array<{ source: TimelineClip; copy: TimelineClip }> = [];

  for (const source of sourceClips) {
    let destination = destinationBySourceTrack.get(source.trackId);
    if (!destination) {
      const sourceTrack = tracks.find((track) => track.id === source.trackId);
      const expectedKind = sourceTrack?.kind ?? (source.kind === 'audio' ? 'audio' : 'video');
      destination = sourceTrack && !sourceTrack.locked
        ? sourceTrack
        : tracks.find((track) => !track.locked && track.kind === expectedKind);
      if (!destination) continue;
      destinationBySourceTrack.set(source.trackId, destination);
    }
    const duplicated = duplicateClip(source);
    const copy = typeof structuredClone === 'function'
      ? structuredClone(duplicated)
      : JSON.parse(JSON.stringify(duplicated)) as TimelineClip;
    copy.trackId = destination.id;
    copy.start = Number(Math.max(0, safePlayhead + source.start - origin).toFixed(3));
    copy.locked = false;
    pastedBySourceId.set(source.id, copy.id);
    pending.push({ source, copy });
  }

  return pending.map(({ source, copy }) => ({
    ...copy,
    parentId: source.parentId ? pastedBySourceId.get(source.parentId) ?? null : source.parentId,
  }));
}

/**
 * Inserts a 2s Freeze Frame hold copy of the clip evaluated at playheadTime.
 */
export function freezeFrameClip(
  clip: TimelineClip,
  playheadTime: number,
  evaluatedTransform: TimelineClip['transform']
): TimelineClip {
  const uid = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const freezeTime = clamp(playheadTime - clip.start, 0, clip.duration);
  return {
    ...clip,
    id: `${clip.id}_freeze_${uid}`,
    name: `${clip.name} [Freeze]`,
    start: Number((clip.start + clip.duration + 0.05).toFixed(3)),
    duration: 2.0,
    sourceIn: Number((clip.sourceIn + freezeTime).toFixed(3)),
    speed: 0.25,
    transform: { ...evaluatedTransform },
    keyframes: {},
    effects: clip.effects.map((fx) => ({
      ...fx,
      id: `${fx.id}_fz_${uid}`,
      params: { ...fx.params },
    })),
  };
}

