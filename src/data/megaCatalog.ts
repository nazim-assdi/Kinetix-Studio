import {
  ColorWheelGrade,
  EffectType,
  EasingType,
  MotionPresetItem,
  ParticleLayerProps,
  PresetPackVendor,
  ShapeLayerProps,
  TimelineTransitionStyle,
} from '../types/editor';
import { MOTION_PRESET_PACKS } from './motionPresets';
import { COLOR_PALETTES } from './colorPalettes';
import { TEXT_ANIMATORS } from './textAnimators';
import { EXTENDED_LIBRARY } from './extendedLibrary';
import { PROCEDURAL_TEXTURE_CATALOG } from './textureLibrary';
import { GRAPHIC_ICON_CATALOG, GRADIENT_ARTWORK_CATALOG } from './graphicAssetLibrary';

export interface DaVinciLutPreset {
  id: string;
  name: string;
  grade: Omit<ColorWheelGrade, 'enabled'>;
}

export const DEFAULT_COLOR_GRADE: ColorWheelGrade = {
  enabled: false,
  lift: { r: 0, g: 0, b: 0, luma: 0 },
  gamma: { r: 0, g: 0, b: 0, luma: 0 },
  gain: { r: 0, g: 0, b: 0, luma: 0 },
  offset: { r: 0, g: 0, b: 0, luma: 0 },
  exposureStops: 0,
  pivot: 0.5,
  hue: 0,
  vibrance: 0,
  colorBoost: 0,
  midtoneDetail: 0,
  temp: 0,
  tint: 0,
  contrast: 100,
  saturation: 100,
  blacks: 0,
  whites: 0,
  dehaze: 0,
  clarity: 0,
  sharpenAmount: 0,
  curveBlacks: 0,
  curveMidtones: 0,
  curveWhites: 0,
  vignetteAmount: 0,
  vignetteMidpoint: 50,
  vignetteFeather: 70,
  vignetteRoundness: 0,
  inputLut: 'None',
  look: 'None',
  lookIntensity: 100,
  fadedFilm: 0,
  creativeSaturation: 100,
  shadowTint: { r: 0, g: 0, b: 0, luma: 0 },
  highlightTint: { r: 0, g: 0, b: 0, luma: 0 },
  lumetriCurves: {
    hueVsSat: [0, 0, 0, 0, 0],
    hueVsHue: [0, 0, 0, 0, 0],
    hueVsLuma: [0, 0, 0, 0, 0],
    lumaVsSat: [0, 0, 0, 0, 0],
    satVsSat: [0, 0, 0, 0, 0],
  },
  hslSecondary: {
    enabled: false,
    hueCenter: 45,
    hueWidth: 45,
    hueShift: 0,
    saturation: 0,
    luminance: 0,
    softness: 35,
    saturationCenter: 50,
    saturationWidth: 100,
    luminanceCenter: 50,
    luminanceWidth: 100,
    denoise: 0,
    blur: 0,
    correctionTint: { r: 0, g: 0, b: 0, luma: 0 },
    correctionTemp: 0,
    correctionTintShift: 0,
    correctionContrast: 0,
    correctionSharpen: 0,
    correctionSaturation: 0,
  },
  rgbCurves: {
    master: { shadows: 0, midtones: 0, highlights: 0 },
    red: { shadows: 0, midtones: 0, highlights: 0 },
    green: { shadows: 0, midtones: 0, highlights: 0 },
    blue: { shadows: 0, midtones: 0, highlights: 0 },
  },
  lut: 'Rec.709 Neutral',
};

export const DAVINCI_LUTS: DaVinciLutPreset[] = [
  {
    id: 'lut_neutral',
    name: 'Rec.709 Neutral',
    grade: {
      lift: { r: 0, g: 0, b: 0, luma: 0 },
      gamma: { r: 0, g: 0, b: 0, luma: 0 },
      gain: { r: 0, g: 0, b: 0, luma: 0 },
      temp: 0,
      tint: 0,
      contrast: 100,
      saturation: 100,
      lut: 'Rec.709 Neutral',
    },
  },
  {
    id: 'lut_teal_orange',
    name: 'Teal & Orange Blockbuster',
    grade: {
      lift: { r: -0.25, g: 0.08, b: 0.35, luma: -6 },
      gamma: { r: 0.14, g: 0.04, b: -0.1, luma: 2 },
      gain: { r: 0.32, g: 0.12, b: -0.22, luma: 6 },
      temp: 12,
      tint: -4,
      contrast: 122,
      saturation: 118,
      lut: 'Teal & Orange Blockbuster',
    },
  },
  {
    id: 'lut_kodak_2383',
    name: 'Kodak 2383 Film Print',
    grade: {
      lift: { r: 0.08, g: -0.04, b: 0.12, luma: -8 },
      gamma: { r: 0.12, g: 0.06, b: -0.08, luma: 4 },
      gain: { r: 0.24, g: 0.16, b: -0.14, luma: 8 },
      temp: 16,
      tint: 4,
      contrast: 128,
      saturation: 106,
      lut: 'Kodak 2383 Film Print',
    },
  },
  {
    id: 'lut_fuji_eterna',
    name: 'Fuji Eterna Soft Cinema',
    grade: {
      lift: { r: -0.08, g: 0.1, b: 0.14, luma: 6 },
      gamma: { r: -0.04, g: 0.08, b: 0.04, luma: 2 },
      gain: { r: 0.1, g: 0.08, b: -0.05, luma: -4 },
      temp: -8,
      tint: 6,
      contrast: 92,
      saturation: 88,
      lut: 'Fuji Eterna Soft Cinema',
    },
  },
  {
    id: 'lut_bleach_bypass',
    name: 'Silver Bleach Bypass',
    grade: {
      lift: { r: -0.05, g: -0.05, b: 0.08, luma: -16 },
      gamma: { r: 0, g: 0, b: 0, luma: -4 },
      gain: { r: 0.1, g: 0.1, b: 0.12, luma: 14 },
      temp: -10,
      tint: 0,
      contrast: 148,
      saturation: 52,
      lut: 'Silver Bleach Bypass',
    },
  },
  {
    id: 'lut_cyber_neon',
    name: 'Cyberpunk Neon Grade',
    grade: {
      lift: { r: -0.22, g: -0.08, b: 0.42, luma: -8 },
      gamma: { r: 0.22, g: -0.18, b: 0.28, luma: 4 },
      gain: { r: -0.1, g: 0.28, b: 0.35, luma: 8 },
      temp: -28,
      tint: 26,
      contrast: 132,
      saturation: 146,
      lut: 'Cyberpunk Neon Grade',
    },
  },
  {
    id: 'lut_noir_mono',
    name: 'Noir Monochrome 35mm',
    grade: {
      lift: { r: 0, g: 0, b: 0, luma: -14 },
      gamma: { r: 0, g: 0, b: 0, luma: 0 },
      gain: { r: 0, g: 0, b: 0, luma: 12 },
      temp: 0,
      tint: 0,
      contrast: 142,
      saturation: 0,
      lut: 'Noir Monochrome 35mm',
    },
  },
];

function buildMegaCatalog(): MotionPresetItem[] {
  const items: MotionPresetItem[] = [
    // Ensure core curated packs carry SFX presets for transitions
    ...MOTION_PRESET_PACKS.map((sourceItem) => {
      const item: MotionPresetItem = { ...sourceItem, vendor: 'FX' };
      if (item.id === 'whip_pan_transition') {
        return { ...item, sfxPreset: 'sfx-whoosh' as const };
      }
      if (item.id === 'zoom_punch_transition') {
        return { ...item, sfxPreset: 'sfx-boom' as const };
      }
      if (item.id === 'glitch_flicker_in') {
        return { ...item, sfxPreset: 'sfx-glitch' as const };
      }
      if (item.id === 'film_burn_flash') {
        return { ...item, sfxPreset: 'sfx-shimmer' as const };
      }
      return item;
    }),
  ];

  const vendors: PresetPackVendor[] = ['FX'];

  // 1. Transition Pack: 13 distinct renderers × 9 directions × 4 timing/intensity tiers = 468 variants.
  const transitionBases: {
    prefix: string;
    basePresetId: string;
    transitionStyle: TimelineTransitionStyle;
    sfxPreset: 'sfx-whoosh' | 'sfx-glitch' | 'sfx-boom' | 'sfx-shimmer';
    accentColor: string;
  }[] = [
    { prefix: 'Whip Pan Blur', basePresetId: 'whip_pan_transition', transitionStyle: 'whip', sfxPreset: 'sfx-whoosh', accentColor: '#EC4899' },
    { prefix: 'Zoom Punch', basePresetId: 'zoom_punch_transition', transitionStyle: 'zoom', sfxPreset: 'sfx-boom', accentColor: '#F59E0B' },
    { prefix: 'Cyber Glitch Cut', basePresetId: 'glitch_flicker_in', transitionStyle: 'glitch', sfxPreset: 'sfx-glitch', accentColor: '#F43F5E' },
    { prefix: 'Directional Wipe', basePresetId: 'film_burn_flash', transitionStyle: 'wipe', sfxPreset: 'sfx-shimmer', accentColor: '#38BDF8' },
    { prefix: '3D Card Flip', basePresetId: 'flip_3d_in', transitionStyle: 'card-flip-3d', sfxPreset: 'sfx-whoosh', accentColor: '#8B5CF6' },
    { prefix: 'Cinematic Spin Roll', basePresetId: 'spin_roll_transition', transitionStyle: 'spin', sfxPreset: 'sfx-whoosh', accentColor: '#A78BFA' },
    { prefix: 'Impact Push', basePresetId: 'kinetic_scale_drop', transitionStyle: 'push', sfxPreset: 'sfx-boom', accentColor: '#6366F1' },
    { prefix: 'Iris Reveal', basePresetId: 'iris_reveal_transition', transitionStyle: 'iris', sfxPreset: 'sfx-shimmer', accentColor: '#A78BFA' },
    { prefix: 'Radial Sweep', basePresetId: 'radial_wipe_transition', transitionStyle: 'radial', sfxPreset: 'sfx-whoosh', accentColor: '#22D3EE' },
    { prefix: 'Prism Flash Burst', basePresetId: 'prism_flash_transition', transitionStyle: 'flash', sfxPreset: 'sfx-shimmer', accentColor: '#FBBF24' },
    { prefix: 'Film Burn Dissolve', basePresetId: 'film_burn_transition', transitionStyle: 'film-burn', sfxPreset: 'sfx-shimmer', accentColor: '#F97316' },
    { prefix: 'Soft Focus Dissolve', basePresetId: 'soft_focus_dissolve_transition', transitionStyle: 'blur-dissolve', sfxPreset: 'sfx-whoosh', accentColor: '#93C5FD' },
    { prefix: 'Digital Tile Shatter', basePresetId: 'digital_tile_shatter_transition', transitionStyle: 'tile-shatter', sfxPreset: 'sfx-glitch', accentColor: '#A3E635' },
  ];
  const directions: { label: string; value: NonNullable<MotionPresetItem['motionVariant']>['direction'] }[] = [
    { label: 'From Left', value: 'left' },
    { label: 'From Right', value: 'right' },
    { label: 'From Top', value: 'up' },
    { label: 'From Bottom', value: 'down' },
    { label: 'Top Left', value: 'top-left' },
    { label: 'Top Right', value: 'top-right' },
    { label: 'Bottom Left', value: 'bottom-left' },
    { label: 'Bottom Right', value: 'bottom-right' },
    { label: 'Center Reveal', value: 'center' },
  ];
  const intensities = [
    { label: 'Soft', value: 0.65, duration: 0.85 },
    { label: 'Medium', value: 0.9, duration: 0.65 },
    { label: 'Hard', value: 1.2, duration: 0.48 },
    { label: 'Turbo', value: 1.55, duration: 0.32 },
  ];

  let seq = 1;
  for (const tb of transitionBases) {
    for (const dir of directions) {
      for (const inten of intensities) {
        const vendor = vendors[seq % vendors.length];
        items.push({
          id: `mega_tr_${seq}`,
          name: `${tb.prefix} · ${dir.label} · ${inten.label}`,
          vendor,
          category: 'Transition',
          description: `Distinct ${dir.label.toLowerCase()} transition · ${inten.label.toLowerCase()} intensity · ${inten.duration.toFixed(2)}s timing with synced ${tb.sfxPreset.replace('sfx-', '').toUpperCase()} SFX.`,
          accentColor: tb.accentColor,
          sfxPreset: tb.sfxPreset,
          basePresetId: tb.basePresetId,
          transitionStyle: tb.transitionStyle,
          motionVariant: { direction: dir.value, intensity: inten.value, duration: inten.duration },
        });
        seq++;
      }
    }
  }

  // 2. Real motion variants: every direction, curve and duration changes applied keyframes.
  const animBases: { prefix: string; basePresetId: string; color: string }[] = [
    { prefix: 'Elastic Bounce', basePresetId: 'elastic_pop_in', color: '#3B82F6' },
    { prefix: 'Overshoot Glide', basePresetId: 'smooth_slide_in', color: '#3B82F6' },
    { prefix: '3D Twist Flip', basePresetId: 'flip_3d_in', color: '#8B5CF6' },
    { prefix: 'Kinetic Slam', basePresetId: 'kinetic_scale_drop', color: '#6366F1' },
    { prefix: 'Parallax Drift', basePresetId: 'parallax_float', color: '#0EA5E9' },
    { prefix: 'Fade Lift', basePresetId: 'fade_lift_in', color: '#38BDF8' },
    { prefix: 'Cinematic Zoom', basePresetId: 'zoom_reveal', color: '#60A5FA' },
    { prefix: 'Spin & Settle', basePresetId: 'spin_reveal', color: '#A78BFA' },
    { prefix: '3D Vertical Flip', basePresetId: 'flip_x_reveal', color: '#8B5CF6' },
    { prefix: 'Rubber Pop', basePresetId: 'rubber_pop', color: '#F472B6' },
    { prefix: 'Dynamic Tilt', basePresetId: 'tilt_settle', color: '#F59E0B' },
  ];
  const speeds = [
    { label: '0.30s Snap', duration: 0.30, intensity: 0.75 },
    { label: '0.50s Snappy', duration: 0.50, intensity: 0.9 },
    { label: '0.80s Smooth', duration: 0.80, intensity: 1 },
    { label: '1.20s Cinema', duration: 1.20, intensity: 1.18 },
    { label: '1.60s Dreamy', duration: 1.60, intensity: 1.35 },
  ];
  const curves: { label: string; easing: EasingType }[] = [
    { label: 'Linear', easing: 'linear' },
    { label: 'Ease In', easing: 'ease-in' },
    { label: 'Ease Out', easing: 'ease-out' },
    { label: 'Ease In Out', easing: 'ease-in-out' },
    { label: 'Elastic', easing: 'elastic' },
    { label: 'Overshoot', easing: 'overshoot' },
    { label: 'Bezier', easing: 'bezier' },
  ];
  const animationDirections = directions.slice(0, 8);
  for (const ab of animBases) {
    for (const sp of speeds) {
      for (const cv of curves) {
        for (const dir of animationDirections) {
          const intensity = sp.intensity * (cv.easing === 'elastic' || cv.easing === 'overshoot' ? 1.08 : 1);
          items.push({
            id: `mega_an_${seq}`,
            name: `${ab.prefix} · ${dir.label} · ${cv.label} · ${sp.label}`,
            vendor: vendors[seq % vendors.length],
            category: 'Animation',
            description: `Applies a ${dir.label.toLowerCase()} motion rig with ${cv.label.toLowerCase()} interpolation, ${sp.duration.toFixed(2)}s timing and ${intensity.toFixed(2)}x motion strength.`,
            accentColor: ab.color,
            basePresetId: ab.basePresetId,
            motionVariant: {
              direction: dir.value,
              intensity,
              duration: sp.duration,
              easing: cv.easing,
              ...(cv.easing === 'bezier' ? { bezier: [0.16, 1, 0.3, 1] as [number, number, number, number] } : {}),
            },
          });
          seq++;
        }
      }
    }
  }

  // 3. Effects Presets (240 curated looks with distinct renderer parameters)
  const fxSpecs: {
    title: string;
    effectType: EffectType;
    effectTypes?: EffectType[];
    variants: string[];
    tiers: string[];
    makeParams: (vIdx: number, tIdx: number) => Record<string, number>;
  }[] = [
    {
      title: 'Optical Blur',
      effectType: 'blur',
      effectTypes: ['glow', 'fastboxblur', 'blur', 'directionalblur', 'halation'],
      variants: ['Dreamy Mist', 'Macro Defocus', 'Gaussian Soft', 'Directional Streak', 'Bokeh Halation'],
      tiers: ['Subtle', 'Medium', 'Heavy', 'Extreme'],
      makeParams: (v, t): Record<string, number> => {
        const strength = 4 + t * 5;
        if (v === 0) return { intensity: 24 + t * 16, radius: 10 + strength * 2, hue: 205 };
        if (v === 1) return { radius: 5 + strength * 1.5, iterations: 2 + t };
        if (v === 2) return { radius: 2 + strength };
        if (v === 3) return { amount: 8 + t * 12, angle: 20 + t * 22 };
        return { intensity: 22 + t * 15, spread: 10 + strength * 2 };
      },
    },
    {
      title: 'Directional Shutter Blur',
      effectType: 'motionblur',
      variants: ['Horizontal Shutter', 'Whip Pan', 'Vertical Streak', 'Diagonal Rush', 'Velocity Smear'],
      tiers: ['Light', 'Fast', 'Hyper', 'Warp'],
      makeParams: (v, t) => ({ amount: 10 + v * 4 + t * 12, angle: [0, 0, 90, 42, -28][v] + (t - 1.5) * 4 }),
    },
    {
      title: 'Cinema Halation Glow',
      effectType: 'glow',
      variants: ['Pro-Mist 1/4', 'Pro-Mist 1/2', 'Cyber Bloom', 'Solar Flare', 'Neon Halo'],
      tiers: ['Soft', 'Balanced', 'Radiant', 'Overdrive'],
      makeParams: (v, t) => ({
        intensity: 20 + t * 16 + v * 6,
        radius: 10 + t * 7 + v * 2,
        hue: [215, 32, 285, 42, 178][v],
        mode: v,
      }),
    },
    {
      title: 'Chromatic Prism',
      effectType: 'chromatic',
      variants: ['Anamorphic Fringe', 'VHS Split', 'Optic Edge', 'Cyber Prism', 'Lens Dispersion'],
      tiers: ['Micro', 'Crisp', 'Wide', 'Chaos'],
      makeParams: (v, t) => ({ shift: 2 + v * 2 + t * 4 }),
    },
    {
      title: 'Digital Glitch Matrix',
      effectType: 'glitch',
      variants: ['Data Mosh', 'Scanline Tear', 'Signal Loss', 'Cyber Corrupt', 'Frame Jitter'],
      tiers: ['Pulse', 'Burst', 'Heavy', 'Overload'],
      makeParams: (v, t) => ({ amount: 15 + t * 15, slices: 4 + v * 3 + t * 2 }),
    },
    {
      title: '35mm Film Emulsion',
      effectType: 'filmgrain',
      variants: ['Kodak 500T', '16mm Grit', 'Super 8mm', 'Fine Archival', 'ISO 3200'],
      tiers: ['Fine', 'Organic', 'Coarse', 'Raw'],
      makeParams: (v, t) => ({ amount: 8 + t * 12 + v * 3, size: 0.8 + (t % 3) * 0.9, seed: v * 19 + t * 7 }),
    },
    {
      title: 'Anamorphic Flare Rig',
      effectType: 'lensflare',
      variants: ['Blue Streak', 'Warm Sunset', 'Sci-Fi Horizon', 'Studio Key', 'Prism Halo'],
      tiers: ['Low', 'Medium', 'Bright', 'Blaze'],
      makeParams: (v, t) => ({
        brightness: 28 + t * 17,
        x: 18 + v * 16,
        y: 20 + (t * 15),
        hue: [212, 34, 185, 48, 292][v],
        streak: 35 + v * 11 + t * 4,
        streakAngle: [0, 8, -4, 90, 25][v],
        streakWidth: 70 + (v % 3) * 35,
      }),
    },
    {
      title: 'Fluid Wave Distort',
      effectType: 'wavewarp',
      variants: ['Liquid Ripple', 'Heat Shimmer', 'Flag Flutter', 'Underwater', 'Warp Pulse'],
      tiers: ['Gentle', 'Flow', 'Turbulent', 'Storm'],
      makeParams: (v, t) => ({ height: 5 + t * 6, width: 20 + v * 10, speed: 2 + t * 2 }),
    },
    {
      title: 'Vignette Optics',
      effectType: 'vignette',
      variants: ['35mm Falloff', 'Anamorphic Oval', 'Dark Tunnel', 'Soft Frame', 'Spotlight'],
      tiers: ['25%', '50%', '75%', '95%'],
      makeParams: (v, t) => ({
        amount: 18 + t * 21,
        softness: [78, 62, 30, 92, 48][v] + t * 1.5,
        centerX: 50 + [0, 0, 0, 0, -14][v],
        centerY: [50, 50, 50, 50, 38][v],
        oval: [100, 158, 92, 122, 72][v],
        rotation: [0, 0, 0, -12, 0][v],
      }),
    },
    {
      title: 'Split-Tone Grade',
      effectType: 'tint',
      variants: ['Golden Hour', 'Arctic Blue', 'Amber Dusk', 'Teal Wash', 'Sunset Rose'],
      tiers: ['Light', 'Rich', 'Deep', 'Bold'],
      makeParams: (v, t) => ({
        warmth: v === 1 || v === 3 ? -40 - t * 8 : 30 + t * 8,
        hue: [38, 202, 24, 174, 345][v],
        amount: 16 + t * 14,
      }),
    },
    {
      title: 'Drop Shadow Depth',
      effectType: 'dropshadow',
      variants: ['Floating Card', 'Long Cast', 'Soft Ambient', 'Hard Cutout', '3D Lift'],
      tiers: ['Near', 'Mid', 'Far', 'Deep'],
      makeParams: (v, t) => ({ blur: 10 + t * 8, distance: 6 + v * 4 + t * 5, opacity: 55 + t * 10 }),
    },
    {
      title: 'Posterize Graphic',
      effectType: 'posterize',
      variants: ['Pop Art', 'Comic Ink', 'Retro 8-Bit', 'Screenprint', 'Duotone Cut'],
      tiers: ['12-Step', '8-Step', '5-Step', '3-Step'],
      makeParams: (v, t) => ({
        levels: [12, 8, 6, 5, 9][v] - Math.min(3, t),
        mode: v,
        dither: [0.04, 0.02, 0, 0.12, 0][v] + t * 0.02,
        hue: [0, 12, 0, 45, 292][v],
      }),
    },
  ];

  for (const spec of fxSpecs) {
    spec.variants.forEach((variant, vIdx) => {
      spec.tiers.forEach((tier, tIdx) => {
        const vendor = vendors[seq % vendors.length];
        items.push({
          id: `mega_fx_${seq}`,
          name: `${spec.title} · ${variant} (${tier})`,
          vendor,
          category: 'Effects',
          description: `${vendor} live shader preset (${spec.effectType}).`,
          accentColor: '#8B5CF6',
          effectType: spec.effectTypes?.[vIdx] ?? spec.effectType,
          effectParams: spec.makeParams(vIdx, tIdx),
        });
        seq++;
      });
    });
  }

  // 4. DaVinci color looks: strength and mood are applied to the grade, not just the label.
  const lutMoods: { label: string; id: NonNullable<MotionPresetItem['lutMood']> }[] = [
    { label: 'Cinema', id: 'cinema' }, { label: 'Commercial', id: 'commercial' },
    { label: 'Documentary', id: 'documentary' }, { label: 'Music Video', id: 'music-video' },
    { label: 'Wedding', id: 'wedding' }, { label: 'Sci-Fi', id: 'sci-fi' },
    { label: 'Travel', id: 'travel' }, { label: 'Tech', id: 'tech' },
  ];
  for (const lut of DAVINCI_LUTS) {
    for (const mood of lutMoods) {
      for (const strength of [{ label: '50%', value: 0.5 }, { label: '75%', value: 0.75 }, { label: '100%', value: 1 }]) {
        items.push({
          id: `mega_lut_${seq}`,
          name: `${lut.name} · ${mood.label} ${strength.label}`,
          vendor: vendors[seq % vendors.length],
          category: 'Color LUT',
          description: `${mood.label} look · ${strength.label} grade mix · ${lut.name} color-wheel profile.`,
          accentColor: '#F59E0B',
          lutName: lut.name,
          lutMood: mood.id,
          lutStrength: strength.value,
        });
        seq++;
      }
    }
  }

  // Curated 3D rig entries stay single-instance; avoid fake edition duplicates.
  return items;
}

function buildCreativeAssetLibrary(): MotionPresetItem[] {
  const items: MotionPresetItem[] = [];
  const shapes: { type: ShapeLayerProps['shapeType']; label: string; sides?: number }[] = [
    { type: 'rect', label: 'Rectangle' }, { type: 'rounded-rect', label: 'Rounded Rectangle' },
    { type: 'circle', label: 'Circle' }, { type: 'ellipse', label: 'Ellipse' }, { type: 'ring', label: 'Ring' },
    { type: 'polygon', label: 'Polygon', sides: 6 }, { type: 'triangle', label: 'Triangle' },
    { type: 'diamond', label: 'Diamond' }, { type: 'pentagon', label: 'Pentagon' }, { type: 'hexagon', label: 'Hexagon' },
    { type: 'heptagon', label: 'Heptagon' }, { type: 'octagon', label: 'Octagon' },
    { type: 'star', label: 'Five Point Star' }, { type: 'star-6', label: 'Six Point Star' },
    { type: 'burst', label: 'Sun Burst' }, { type: 'heart', label: 'Heart' }, { type: 'arrow', label: 'Arrow' },
    { type: 'chevron', label: 'Chevron' }, { type: 'cross', label: 'Cross' }, { type: 'plus', label: 'Plus' },
    { type: 'minus', label: 'Minus' }, { type: 'trapezoid', label: 'Trapezoid' },
    { type: 'parallelogram', label: 'Parallelogram' }, { type: 'speech-bubble', label: 'Speech Bubble' },
    { type: 'cloud', label: 'Cloud' }, { type: 'lightning', label: 'Lightning' },
    { type: 'line', label: 'Line' }, { type: 'lower-third', label: 'Lower Third' },
  ];
  const shapeStyles = [
    { id: 'solid', label: 'Solid Fill', strokeWidth: 2 },
    { id: 'outline', label: 'Outline', strokeWidth: 7 },
    { id: 'duotone', label: 'Duotone', strokeWidth: 4 },
  ] as const;
  let index = 1;
  for (const shape of shapes) {
    for (const palette of COLOR_PALETTES) {
      for (const style of shapeStyles) {
        const fillColor = style.id === 'outline' || shape.type === 'ring' || shape.type === 'line'
          ? 'transparent'
          : style.id === 'duotone' ? palette.colors[2] : palette.colors[0];
        const strokeColor = style.id === 'solid' ? palette.colors[2] : style.id === 'duotone' ? palette.colors[0] : palette.colors[3];
        items.push({
          id: `lib_shape_${index}`,
          name: `${shape.label} · ${palette.name} · ${style.label}`,
          vendor: 'FX',
          category: 'Shapes',
          description: `Editable vector ${shape.label.toLowerCase()} with ${style.label.toLowerCase()} styling. Resize, rotate, recolor and animate on the canvas.`,
          accentColor: palette.colors[2],
          assetTemplate: {
            kind: 'shape',
            duration: 8,
            defaultShape: {
              shapeType: shape.type,
              width: shape.type === 'line' ? 520 : shape.type === 'lower-third' ? 760 : 280,
              height: shape.type === 'line' ? 8 : shape.type === 'lower-third' ? 150 : 240,
              fillColor,
              strokeColor,
              strokeWidth: shapeStyles.find((entry) => entry.id === style.id)!.strokeWidth,
              cornerRadius: 22,
              sides: shape.sides ?? 6,
            },
          },
        });
        index++;
      }
    }
  }

  const titleStyles = [
    { label: 'Cinematic Main Title', text: 'YOUR STORY', fontSize: 84, fontWeight: 800, letterSpacing: 7, align: 'center' as const },
    { label: 'Minimal Subtitle', text: 'A NEW CHAPTER', fontSize: 36, fontWeight: 500, letterSpacing: 5, align: 'center' as const },
    { label: 'Bold Impact Title', text: 'MAKE IT COUNT', fontSize: 76, fontWeight: 900, letterSpacing: 1, align: 'center' as const },
    { label: 'Editorial Quote', text: '“A BETTER WAY”', fontSize: 58, fontWeight: 600, letterSpacing: 2, align: 'left' as const },
    { label: 'Broadcast Nameplate', text: 'NAME · TITLE', fontSize: 32, fontWeight: 700, letterSpacing: 3, align: 'left' as const },
  ];
  index = 1;
  COLOR_PALETTES.forEach((palette, paletteIndex) => {
    titleStyles.forEach((style, styleIndex) => {
      const animator = TEXT_ANIMATORS[(paletteIndex * titleStyles.length + styleIndex) % TEXT_ANIMATORS.length];
      items.push({
        id: `lib_title_${index}`,
        name: `${style.label} · ${palette.name}`,
        vendor: 'FX',
        category: 'Titles',
        description: `Ready-to-edit title layer with ${animator.name.toLowerCase()} text animation and ${palette.name.toLowerCase()} colors.`,
        accentColor: palette.colors[2],
        assetTemplate: {
          kind: 'text',
          duration: 6,
          defaultText: {
            text: style.text,
            fontSize: style.fontSize,
            color: palette.colors[0],
            fontWeight: style.fontWeight,
            letterSpacing: style.letterSpacing,
            align: style.align,
            backgroundColor: style.label === 'Broadcast Nameplate' ? palette.colors[1] : undefined,
            animator: animator.id,
          },
        },
      });
      index++;
    });
  });

  const particleStyles: ParticleLayerProps['style'][] = ['sparks', 'snow', 'bokeh', 'matrix', 'confetti'];
  const particleLevels = [
    { label: 'Sparse', count: 60, speed: 0.55, size: 3 },
    { label: 'Balanced', count: 140, speed: 1, size: 5 },
    { label: 'Dense', count: 240, speed: 1.45, size: 7 },
  ];
  index = 1;
  for (const palette of COLOR_PALETTES) {
    for (const particleStyle of particleStyles) {
      for (const level of particleLevels) {
        items.push({
          id: `lib_particle_${index}`,
          name: `${particleStyle[0].toUpperCase() + particleStyle.slice(1)} · ${palette.name} · ${level.label}`,
          vendor: 'FX',
          category: 'Particles',
          description: `${level.label} ${particleStyle} generator preset · ${level.count} particles · ${level.speed.toFixed(2)}x speed.`,
          accentColor: palette.colors[2],
          assetTemplate: {
            kind: 'particles',
            duration: 8,
            defaultParticles: {
              style: particleStyle,
              count: level.count,
              speed: level.speed,
              size: level.size,
              color: palette.colors[2],
            },
          },
        });
        index++;
      }
    }
  }

  const visualizerStyles = ['bars', 'radial', 'waveform'] as const;
  const sensitivities = [{ label: 'Soft', value: 0.7 }, { label: 'Punchy', value: 1.6 }];
  index = 1;
  for (const palette of COLOR_PALETTES) {
    for (const visualizerStyle of visualizerStyles) {
      for (const sensitivity of sensitivities) {
        items.push({
          id: `lib_visualizer_${index}`,
          name: `${visualizerStyle[0].toUpperCase() + visualizerStyle.slice(1)} Visualizer · ${palette.name} · ${sensitivity.label}`,
          vendor: 'FX',
          category: 'Visualizers',
          description: `Audio-reactive ${visualizerStyle} visualizer preset with ${sensitivity.label.toLowerCase()} sensitivity.`,
          accentColor: palette.colors[2],
          assetTemplate: {
            kind: 'visualizer',
            duration: 8,
            defaultVisualizer: {
              style: visualizerStyle,
              color: palette.colors[2],
              accentColor: palette.colors[4],
              sensitivity: sensitivity.value,
            },
          },
        });
        index++;
      }
    }
  }

  index = 1;
  COLOR_PALETTES.forEach((palette) => {
    palette.colors.forEach((color, colorIndex) => {
      items.push({
        id: `lib_background_${index}`,
        name: `${palette.name} · Background ${colorIndex + 1}`,
        vendor: 'FX',
        category: 'Backgrounds',
        description: `Full-frame solid matte from the ${palette.name.toLowerCase()} palette. Use as a background, card or color plate.`,
        accentColor: color,
        assetTemplate: {
          kind: 'solid',
          duration: 10,
          defaultSolid: { color, width: 1920, height: 1080 },
        },
      });
      index++;
    });
  });

  return items;
}

const rawMegaCatalog: MotionPresetItem[] = [
  ...buildMegaCatalog(),
  ...buildCreativeAssetLibrary(),
  ...EXTENDED_LIBRARY,
  ...PROCEDURAL_TEXTURE_CATALOG,
  ...GRAPHIC_ICON_CATALOG,
  ...GRADIENT_ARTWORK_CATALOG,
];

/** Remove duplicate shader presets while retaining genuinely different parameter variants. */
export const MEGA_CATALOG: MotionPresetItem[] = (() => {
  const seen = new Set<string>();
  return rawMegaCatalog.filter((item) => {
    if (item.category !== 'Effects' || !item.effectType) return true;
    const params = Object.entries(item.effectParams ?? {}).sort(([a], [b]) => a.localeCompare(b));
    const signature = `effect:${item.effectType}:${JSON.stringify(params)}`;
    if (seen.has(signature)) return false;
    seen.add(signature);
    return true;
  });
})();
