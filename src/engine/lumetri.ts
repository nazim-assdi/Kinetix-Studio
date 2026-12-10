import type { ColorWheelChannel, ColorWheelGrade, HslSecondaryGrade, LumetriRgbCurves, LumetriSecondaryCurves } from '../types/editor';

/** Returns a grade only while the Lumetri master switch is enabled. */
export function resolveActiveColorGrade(grade?: ColorWheelGrade | null): ColorWheelGrade | null {
  return grade?.enabled ? grade : null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const x = clamp((value - edge0) / Math.max(0.0001, edge1 - edge0), 0, 1);
  return x * x * (3 - 2 * x);
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const lightness = (max + min) / 2;
  if (delta < 0.000001) return [0, 0, lightness];
  const saturation = delta / (1 - Math.abs(2 * lightness - 1));
  let hue = 0;
  if (max === r) hue = ((g - b) / delta) % 6;
  else if (max === g) hue = (b - r) / delta + 2;
  else hue = (r - g) / delta + 4;
  return [((hue * 60) + 360) % 360, saturation, lightness];
}

function hslToRgb(hue: number, saturation: number, lightness: number): [number, number, number] {
  const h = ((hue % 360) + 360) % 360;
  const s = clamp(saturation, 0, 1);
  const l = clamp(lightness, 0, 1);
  const chroma = (1 - Math.abs(2 * l - 1)) * s;
  const sector = h / 60;
  const x = chroma * (1 - Math.abs((sector % 2) - 1));
  let rgb: [number, number, number];
  if (sector < 1) rgb = [chroma, x, 0];
  else if (sector < 2) rgb = [x, chroma, 0];
  else if (sector < 3) rgb = [0, chroma, x];
  else if (sector < 4) rgb = [0, x, chroma];
  else if (sector < 5) rgb = [x, 0, chroma];
  else rgb = [chroma, 0, x];
  const offset = l - chroma / 2;
  return [(rgb[0] + offset) * 255, (rgb[1] + offset) * 255, (rgb[2] + offset) * 255];
}

/**
 * Applies a feathered HSL secondary selection to RGBA pixels in-place.
 * Hue is circular (0° and 360° are identical); luminance and saturation are
 * changed only where the selected hue range is strong.
 */
function srgbToLinearChannel(value: number): number {
  const c = clamp(value, 0, 1);
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function linearToSrgbChannel(value: number): number {
  const c = clamp(value, 0, 1);
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}
const ZERO_WHEEL: ColorWheelChannel = { r: 0, g: 0, b: 0, luma: 0 };
function hasWheelAdjustment(channel?: ColorWheelChannel): boolean {
  return Boolean(channel && [channel.r, channel.g, channel.b, channel.luma].some((v) => Math.abs(v) > 0.001));
}

/** Detects whether the primary correction stage has any active controls. */
export function hasLumetriPrimaryAdjustments(grade: ColorWheelGrade): boolean {
  return Math.abs((grade.exposureStops ?? 0)) > 0.001 ||
    Math.abs((grade.contrast ?? 100) - 100) > 0.001 ||
    Math.abs((grade.saturation ?? 100) - 100) > 0.001 ||
    Math.abs(grade.temp ?? 0) > 0.001 ||
    Math.abs(grade.tint ?? 0) > 0.001 ||
    Math.abs((grade.pivot ?? 0.5) - 0.5) > 0.001 ||
    Math.abs(grade.hue ?? 0) > 0.001 ||
    Math.abs(grade.vibrance ?? 0) > 0.001 ||
    Math.abs(grade.colorBoost ?? 0) > 0.001 ||
    Math.abs((grade.creativeSaturation ?? 100) - 100) > 0.001 ||
    Math.abs(grade.shadows ?? 0) > 0.001 ||
    Math.abs(grade.highlights ?? 0) > 0.001 ||
    Math.abs(grade.whites ?? 0) > 0.001 ||
    Math.abs(grade.blacks ?? 0) > 0.001 ||
    Math.abs(grade.clarity ?? 0) > 0.001 ||
    Math.abs(grade.dehaze ?? 0) > 0.001 ||
    Math.abs(grade.curveBlacks ?? 0) > 0.001 ||
    Math.abs(grade.curveMidtones ?? 0) > 0.001 ||
    Math.abs(grade.curveWhites ?? 0) > 0.001 ||
    hasWheelAdjustment(grade.lift) || hasWheelAdjustment(grade.gamma) ||
    hasWheelAdjustment(grade.gain) || hasWheelAdjustment(grade.offset);
}

/** Applies primary controls in linear light, after any input/camera LUT. */
export function applyLumetriPrimaryGradeToPixels(pixels: Uint8ClampedArray, grade: ColorWheelGrade): void {
  if (!grade.enabled || !hasLumetriPrimaryAdjustments(grade)) return;
  const lift = grade.lift ?? ZERO_WHEEL;
  const gamma = grade.gamma ?? ZERO_WHEEL;
  const gain = grade.gain ?? ZERO_WHEEL;
  const offset = grade.offset ?? ZERO_WHEEL;
  const exposure = Math.pow(2, clamp(grade.exposureStops ?? 0, -5, 5));
  const temperature = clamp(grade.temp ?? 0, -100, 100) / 100 * 0.16;
  // Positive tint moves toward magenta; negative tint moves toward green.
  const tint = clamp(grade.tint ?? 0, -100, 100) / 100 * 0.11;
  const contrast = clamp((grade.contrast ?? 100) + (grade.clarity ?? 0) * 0.48 +
    (grade.dehaze ?? 0) * 0.62 + (grade.curveMidtones ?? 0) * 0.45, 0, 300) / 100;
  const pivot = clamp(grade.pivot ?? 0.5, 0.05, 0.95);
  const saturation = clamp(((grade.saturation ?? 100) + (grade.vibrance ?? 0) * 0.55 +
    (grade.colorBoost ?? 0) * 0.35 + (grade.dehaze ?? 0) * 0.12) *
    ((grade.creativeSaturation ?? 100) / 100), 0, 300) / 100;
  const hueShift = grade.hue ?? 0;
  const tonal = {
    shadows: clamp(grade.shadows ?? 0, -100, 100) / 100 * 0.16,
    highlights: clamp(grade.highlights ?? 0, -100, 100) / 100 * 0.16,
    whites: clamp(grade.whites ?? 0, -100, 100) / 100 * 0.16,
    blacks: clamp(grade.blacks ?? 0, -100, 100) / 100 * 0.16,
    curveBlacks: clamp(grade.curveBlacks ?? 0, -100, 100) / 100 * 0.12,
    curveWhites: clamp(grade.curveWhites ?? 0, -100, 100) / 100 * 0.12,
  };
  const wheel = [
    [lift.r, gamma.r, gain.r, offset.r],
    [lift.g, gamma.g, gain.g, offset.g],
    [lift.b, gamma.b, gain.b, offset.b],
  ];
  const redGain = Math.pow(2, temperature + tint * 0.35);
  const greenGain = Math.pow(2, -tint);
  const blueGain = Math.pow(2, -temperature + tint * 0.35);

  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] === 0) {
      pixels[i] = pixels[i + 1] = pixels[i + 2] = 0;
      continue;
    }
    const red = srgbToLinearChannel(pixels[i] / 255) * redGain * exposure;
    const green = srgbToLinearChannel(pixels[i + 1] / 255) * greenGain * exposure;
    const blue = srgbToLinearChannel(pixels[i + 2] / 255) * blueGain * exposure;
    const y = clamp(0.2126 * red + 0.7152 * green + 0.0722 * blue, 0, 1);
    const shadowWeight = 1 - smoothstep(0.04, 0.62, y);
    const midWeight = smoothstep(0.04, 0.38, y) * (1 - smoothstep(0.62, 0.96, y));
    const highlightWeight = smoothstep(0.32, 0.94, y);
    const whiteWeight = smoothstep(0.66, 0.99, y);
    const blackWeight = 1 - smoothstep(0.015, 0.32, y);
    const lumaWheel = lift.luma * 0.14 * shadowWeight + gamma.luma * 0.14 * midWeight +
      gain.luma * 0.14 * highlightWeight + offset.luma * 0.14;
    const rgb = [red, green, blue];
    for (let channel = 0; channel < 3; channel++) {
      const [liftValue, gammaValue, gainValue, offsetValue] = wheel[channel];
      let value = rgb[channel];
      value += liftValue * 0.18 * shadowWeight * (1 - value);
      value += gammaValue * 0.14 * midWeight;
      value += gainValue * 0.18 * highlightWeight * value;
      value += offsetValue * 0.14 + lumaWheel;
      value += tonal.shadows * shadowWeight + tonal.highlights * highlightWeight;
      value += tonal.whites * whiteWeight + tonal.blacks * blackWeight;
      value += tonal.curveBlacks * blackWeight + tonal.curveWhites * whiteWeight;
      rgb[channel] = clamp((value - pivot) * contrast + pivot, 0, 1);
    }
    const luma = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    for (let channel = 0; channel < 3; channel++) {
      rgb[channel] = clamp(luma + (rgb[channel] - luma) * saturation, 0, 1);
    }
    const sr = linearToSrgbChannel(rgb[0]);
    const sg = linearToSrgbChannel(rgb[1]);
    const sb = linearToSrgbChannel(rgb[2]);
    if (Math.abs(hueShift) > 0.001) {
      const [h, s, l] = rgbToHsl(sr, sg, sb);
      const mapped = hslToRgb(h + hueShift, s, l);
      pixels[i] = clamp(Math.round(mapped[0]), 0, 255);
      pixels[i + 1] = clamp(Math.round(mapped[1]), 0, 255);
      pixels[i + 2] = clamp(Math.round(mapped[2]), 0, 255);
    } else {
      pixels[i] = clamp(Math.round(sr * 255), 0, 255);
      pixels[i + 1] = clamp(Math.round(sg * 255), 0, 255);
      pixels[i + 2] = clamp(Math.round(sb * 255), 0, 255);
    }
  }
}

function sampleFivePointCurve(values: number[] | undefined, position: number): number {
  if (!values?.length) return 0;
  const safe = Array.from({ length: 5 }, (_, index) => Number.isFinite(values[index]) ? values[index] : 0);
  const normalized = clamp(position, 0, 1) * 4;
  const index = Math.min(3, Math.floor(normalized));
  const t = normalized - index;
  return safe[index] + (safe[index + 1] - safe[index]) * t;
}

/** Hue, luma and saturation secondary curves. Each curve uses five evenly spaced control points. */
export function applyLumetriSecondaryCurvesToPixels(
  pixels: Uint8ClampedArray,
  curves: LumetriSecondaryCurves
): void {
  const entries = [curves.hueVsSat, curves.hueVsHue, curves.hueVsLuma, curves.lumaVsSat, curves.satVsSat];
  if (entries.every((values) => !values?.some((value) => Math.abs(value) > 0.01))) return;

  for (let index = 0; index < pixels.length; index += 4) {
    if (pixels[index + 3] === 0) continue;
    let [hue, saturation, lightness] = rgbToHsl(
      pixels[index] / 255,
      pixels[index + 1] / 255,
      pixels[index + 2] / 255
    );
    const huePosition = hue / 360;
    const hueSat = sampleFivePointCurve(curves.hueVsSat, huePosition) / 100;
    const hueHue = sampleFivePointCurve(curves.hueVsHue, huePosition);
    const hueLuma = sampleFivePointCurve(curves.hueVsLuma, huePosition) / 100 * 0.3;
    const lumaSat = sampleFivePointCurve(curves.lumaVsSat, lightness) / 100;
    const satSat = sampleFivePointCurve(curves.satVsSat, saturation) / 100;
    saturation = clamp(saturation * (1 + hueSat + lumaSat + satSat), 0, 1);
    lightness = clamp(lightness + hueLuma, 0, 1);
    const mapped = hslToRgb(hue + hueHue, saturation, lightness);
    pixels[index] = clamp(Math.round(mapped[0]), 0, 255);
    pixels[index + 1] = clamp(Math.round(mapped[1]), 0, 255);
    pixels[index + 2] = clamp(Math.round(mapped[2]), 0, 255);
  }
}

/** Creative faded-film and tonal tint wheels applied to rendered RGBA pixels. */
export function applyLumetriCreativeToPixels(
  pixels: Uint8ClampedArray,
  fadedFilm: number,
  shadowTint?: ColorWheelChannel,
  highlightTint?: ColorWheelChannel
): void {
  const fade = clamp(fadedFilm, 0, 100) / 100;
  const hasShadowTint = shadowTint && Math.hypot(shadowTint.r, shadowTint.g, shadowTint.b) > 0.001;
  const hasHighlightTint = highlightTint && Math.hypot(highlightTint.r, highlightTint.g, highlightTint.b) > 0.001;
  if (fade <= 0.001 && !hasShadowTint && !hasHighlightTint) return;

  for (let index = 0; index < pixels.length; index += 4) {
    if (pixels[index + 3] === 0) continue;
    const red = pixels[index] / 255;
    const green = pixels[index + 1] / 255;
    const blue = pixels[index + 2] / 255;
    const luma = red * 0.2126 + green * 0.7152 + blue * 0.0722;
    const shadowWeight = 1 - smoothstep(0.08, 0.68, luma);
    const highlightWeight = smoothstep(0.38, 0.94, luma);
    const channels = [red, green, blue];
    if (fade > 0.001) {
      for (let channel = 0; channel < 3; channel++) {
        channels[channel] += (0.12 - channels[channel] * 0.12) * fade;
      }
    }
    if (shadowTint) {
      channels[0] += shadowTint.r * shadowWeight * 0.12;
      channels[1] += shadowTint.g * shadowWeight * 0.12;
      channels[2] += shadowTint.b * shadowWeight * 0.12;
    }
    if (highlightTint) {
      channels[0] += highlightTint.r * highlightWeight * 0.12;
      channels[1] += highlightTint.g * highlightWeight * 0.12;
      channels[2] += highlightTint.b * highlightWeight * 0.12;
    }
    pixels[index] = clamp(Math.round(channels[0] * 255), 0, 255);
    pixels[index + 1] = clamp(Math.round(channels[1] * 255), 0, 255);
    pixels[index + 2] = clamp(Math.round(channels[2] * 255), 0, 255);
  }
}

/**
 * Applies a feathered HSL secondary key and its local correction in-place.
 * H/S/L key ranges, denoise and blur refine the selection without affecting
 * non-selected hues. Optional dimensions enable a localized unsharp pass.
 */
export function applyHslSecondaryToPixels(
  pixels: Uint8ClampedArray,
  settings: HslSecondaryGrade,
  width?: number,
  height?: number
): void {
  if (!settings.enabled) return;
  const center = ((settings.hueCenter % 360) + 360) % 360;
  const halfWidth = clamp(settings.hueWidth, 5, 180) / 2;
  const feather = Math.max(0.5, (clamp(settings.softness, 0, 100) + clamp(settings.blur ?? 0, 0, 100) * 0.65) / 100 * 40);
  const hueShift = clamp(settings.hueShift, -180, 180);
  const saturationShift = clamp(settings.saturation, -100, 100) / 100;
  const luminanceShift = clamp(settings.luminance, -100, 100) / 100 * 0.35;
  const saturationCenter = clamp(settings.saturationCenter ?? 50, 0, 100) / 100;
  const saturationHalfWidth = clamp(settings.saturationWidth ?? 100, 1, 100) / 200;
  const luminanceCenter = clamp(settings.luminanceCenter ?? 50, 0, 100) / 100;
  const luminanceHalfWidth = clamp(settings.luminanceWidth ?? 100, 1, 100) / 200;
  const denoise = clamp(settings.denoise ?? 0, 0, 100) / 100 * 0.22;
  const contrast = clamp(settings.correctionContrast ?? 0, -100, 100) / 100;
  const temp = clamp(settings.correctionTemp ?? 0, -100, 100) / 100 * 0.12;
  const tint = clamp(settings.correctionTintShift ?? 0, -100, 100) / 100 * 0.12;
  const correctionSat = clamp(settings.correctionSaturation ?? 0, -100, 100) / 100;
  const wheel = settings.correctionTint ?? { r: 0, g: 0, b: 0, luma: 0 };
  const weights = new Float32Array(pixels.length / 4);
  const source = (settings.correctionSharpen ?? 0) > 0 ? new Uint8ClampedArray(pixels) : null;

  for (let index = 0, pixel = 0; index < pixels.length; index += 4, pixel++) {
    if (pixels[index + 3] === 0) continue;
    const [hue, saturation, lightness] = rgbToHsl(
      pixels[index] / 255,
      pixels[index + 1] / 255,
      pixels[index + 2] / 255
    );
    const rawDistance = Math.abs(hue - center);
    const distance = Math.min(rawDistance, 360 - rawDistance);
    const hueWeight = 1 - smoothstep(halfWidth, halfWidth + feather, distance);
    const satWeight = saturationHalfWidth >= 0.5
      ? 1
      : 1 - smoothstep(saturationHalfWidth, saturationHalfWidth + 0.16, Math.abs(saturation - saturationCenter));
    const lumaWeight = luminanceHalfWidth >= 0.5
      ? 1
      : 1 - smoothstep(luminanceHalfWidth, luminanceHalfWidth + 0.16, Math.abs(lightness - luminanceCenter));
    const weight = hueWeight * satWeight * lumaWeight;
    if (weight <= denoise || weight <= 0.001) continue;
    weights[pixel] = weight;
    const mapped = hslToRgb(
      hue + hueShift * weight,
      saturation + (saturationShift + correctionSat) * weight * Math.max(0.25, 1 - saturationShift * 0.4),
      lightness + luminanceShift * weight
    );
    const red = mapped[0] / 255;
    const green = mapped[1] / 255;
    const blue = mapped[2] / 255;
    const corrected = [
      (red - 0.5) * (1 + contrast * 0.8) + 0.5 + temp + wheel.r * 0.1 + wheel.luma * 0.001,
      (green - 0.5) * (1 + contrast * 0.8) + 0.5 + tint * 0.45 + wheel.g * 0.1 + wheel.luma * 0.001,
      (blue - 0.5) * (1 + contrast * 0.8) + 0.5 - temp + tint * 0.2 + wheel.b * 0.1 + wheel.luma * 0.001,
    ];
    pixels[index] = clamp(Math.round(corrected[0] * 255), 0, 255);
    pixels[index + 1] = clamp(Math.round(corrected[1] * 255), 0, 255);
    pixels[index + 2] = clamp(Math.round(corrected[2] * 255), 0, 255);
  }

  const sharpen = clamp(settings.correctionSharpen ?? 0, 0, 100) / 100;
  if (source && sharpen > 0.001 && width && height && width * height === weights.length && width > 2 && height > 2) {
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const pixel = y * width + x;
        const weight = weights[pixel];
        if (weight <= 0.001) continue;
        const index = pixel * 4;
        const neighbors = [index - width * 4, index + width * 4, index - 4, index + 4];
        for (let channel = 0; channel < 3; channel++) {
          const blur = neighbors.reduce((sum, neighbor) => sum + source![neighbor + channel], 0) / 4;
          const sharpened = source![index + channel] + (source![index + channel] - blur) * sharpen * 1.15;
          pixels[index + channel] = clamp(Math.round(pixels[index + channel] + (sharpened - pixels[index + channel]) * weight), 0, 255);
        }
      }
    }
  }
}

/** Built-in creative looks used when no custom creative .cube LUT is loaded. */
export function applyLumetriBuiltInLookToPixels(
  pixels: Uint8ClampedArray,
  look: string,
  intensity: number
): void {
  const amount = clamp(intensity, 0, 100) / 100;
  if (!look || look === 'None' || amount <= 0.001) return;
  const normalized = look.toLowerCase();

  for (let index = 0; index < pixels.length; index += 4) {
    if (pixels[index + 3] === 0) continue;
    const source: [number, number, number] = [pixels[index] / 255, pixels[index + 1] / 255, pixels[index + 2] / 255];
    const luma = source[0] * 0.2126 + source[1] * 0.7152 + source[2] * 0.0722;
    let target: [number, number, number] = [...source];

    if (normalized.includes('teal') || normalized.includes('orange') || normalized.includes('blockbuster')) {
      const shadow = 1 - smoothstep(0.12, 0.62, luma);
      const highlight = smoothstep(0.42, 0.92, luma);
      target = [
        source[0] + highlight * 0.105 - shadow * 0.035,
        source[1] + highlight * 0.025 + shadow * 0.035,
        source[2] + shadow * 0.11 - highlight * 0.045,
      ];
    } else if (normalized.includes('noir') || normalized.includes('mono') || normalized.includes('black')) {
      const mono = luma;
      target = [mono, mono, mono];
    } else if (normalized.includes('bleach')) {
      const mono = luma;
      target = [
        source[0] * 0.35 + mono * 0.65,
        source[1] * 0.35 + mono * 0.65,
        source[2] * 0.35 + mono * 0.65,
      ].map((value) => (value - 0.5) * 1.42 + 0.5) as [number, number, number];
    } else if (normalized.includes('cyber') || normalized.includes('neon')) {
      const [hue, saturation, lightness] = rgbToHsl(...source);
      target = hslToRgb(hue + 14, saturation * 1.28, lightness).map((value) => value / 255) as [number, number, number];
    } else if (normalized.includes('eterna') || normalized.includes('soft')) {
      target = source.map((value, channel) => {
        const warm = channel === 0 ? 0.018 : channel === 2 ? -0.012 : 0;
        return (value - 0.5) * 0.84 + 0.5 + warm + 0.025;
      }) as [number, number, number];
    } else if (normalized.includes('vintage') || normalized.includes('fade')) {
      target = source.map((value, channel) => {
        const tint = channel === 0 ? 0.025 : channel === 2 ? -0.012 : 0.008;
        return value * 0.82 + 0.13 + tint;
      }) as [number, number, number];
    } else if (normalized.includes('kodak') || normalized.includes('film') || normalized.includes('print')) {
      const shadow = 1 - smoothstep(0.08, 0.58, luma);
      const highlight = smoothstep(0.45, 0.95, luma);
      target = [
        source[0] + shadow * 0.018 + highlight * 0.035,
        source[1] + shadow * 0.008 + highlight * 0.012,
        source[2] - shadow * 0.018 - highlight * 0.012,
      ].map((value) => (value - 0.5) * 1.08 + 0.5) as [number, number, number];
    }

    pixels[index] = clamp(Math.round((source[0] + (target[0] - source[0]) * amount) * 255), 0, 255);
    pixels[index + 1] = clamp(Math.round((source[1] + (target[1] - source[1]) * amount) * 255), 0, 255);
    pixels[index + 2] = clamp(Math.round((source[2] + (target[2] - source[2]) * amount) * 255), 0, 255);
  }
}

function toneCurveWeight(luma: number, channel: 'shadows' | 'midtones' | 'highlights'): number {
  if (channel === 'shadows') return 1 - smoothstep(0.08, 0.62, luma);
  if (channel === 'highlights') return smoothstep(0.38, 0.94, luma);
  return clamp(1 - Math.abs(luma - 0.5) / 0.48, 0, 1);
}

/** Applies Master + Red + Green + Blue Lumetri-style tonal curves in-place. */
export function applyLumetriRgbCurvesToPixels(
  pixels: Uint8ClampedArray,
  curves: LumetriRgbCurves
): void {
  const allValues = [
    curves.master.shadows, curves.master.midtones, curves.master.highlights,
    curves.red.shadows, curves.red.midtones, curves.red.highlights,
    curves.green.shadows, curves.green.midtones, curves.green.highlights,
    curves.blue.shadows, curves.blue.midtones, curves.blue.highlights,
  ];
  if (allValues.every((value) => Math.abs(value) < 0.01)) return;

  for (let index = 0; index < pixels.length; index += 4) {
    if (pixels[index + 3] === 0) continue;
    const red = pixels[index] / 255;
    const green = pixels[index + 1] / 255;
    const blue = pixels[index + 2] / 255;
    const luma = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    const shadowWeight = toneCurveWeight(luma, 'shadows');
    const midtoneWeight = toneCurveWeight(luma, 'midtones');
    const highlightWeight = toneCurveWeight(luma, 'highlights');
    const master = (
      curves.master.shadows * shadowWeight +
      curves.master.midtones * midtoneWeight +
      curves.master.highlights * highlightWeight
    ) * 0.0024;

    const channelDelta = (channel: 'red' | 'green' | 'blue') => (
      curves[channel].shadows * shadowWeight +
      curves[channel].midtones * midtoneWeight +
      curves[channel].highlights * highlightWeight
    ) * 0.0024;

    pixels[index] = clamp(Math.round((red + master + channelDelta('red')) * 255), 0, 255);
    pixels[index + 1] = clamp(Math.round((green + master + channelDelta('green')) * 255), 0, 255);
    pixels[index + 2] = clamp(Math.round((blue + master + channelDelta('blue')) * 255), 0, 255);
  }
}

/** Lightweight unsharp-mask pass for an explicitly enabled Lumetri sharpen control. */
export function applyLumetriSharpenToPixels(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  amount: number
): void {
  const strength = clamp(amount, 0, 100) / 100 * 1.15;
  if (strength <= 0.001 || width < 3 || height < 3) return;
  const source = new Uint8ClampedArray(pixels);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const index = (y * width + x) * 4;
      const up = index - width * 4;
      const down = index + width * 4;
      const left = index - 4;
      const right = index + 4;
      for (let channel = 0; channel < 3; channel++) {
        const blur = (source[up + channel] + source[down + channel] + source[left + channel] + source[right + channel]) * 0.25;
        pixels[index + channel] = clamp(Math.round(source[index + channel] + (source[index + channel] - blur) * strength), 0, 255);
      }
    }
  }
}
