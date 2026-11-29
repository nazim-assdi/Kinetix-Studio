import { registerEffectPlugin } from './effectPlugins';
import type { EffectPluginEffect, EffectPluginFrame, EffectPluginParameter } from './effectPlugins';

type Params = Readonly<Record<string, number>>;
type PixelPass = (r: number, g: number, b: number, a: number, x: number, y: number, pixels: Uint8ClampedArray, width: number, height: number) => [number, number, number, number];
const clamp = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, Number.isFinite(v) ? v : min));
const p = (values: Params, key: string, fallback = 0): number => Number.isFinite(values[key]) ? values[key] : fallback;
const unit = (v: number): number => clamp(v, 0, 1);
const smooth = (a: number, b: number, x: number): number => {
  const t = unit((x - a) / Math.max(0.0001, b - a));
  return t * t * (3 - 2 * t);
};
const noise = (x: number, y: number, seed = 0): number => {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
};
function parameter(id: string, label: string, defaultValue: number, min: number, max: number, step = 0.1): EffectPluginParameter {
  return { id, label, defaultValue, min, max, step };
}
function makeEffect(
  id: string,
  name: string,
  category: EffectPluginEffect['category'],
  description: string,
  parameters: EffectPluginParameter[],
  render: EffectPluginEffect['render']
): EffectPluginEffect {
  return { id, name, category, description, parameters, render };
}
function copy(input: HTMLCanvasElement, output: CanvasRenderingContext2D): void {
  output.drawImage(input, 0, 0, output.canvas.width, output.canvas.height);
}
function withPixels(
  input: HTMLCanvasElement,
  output: CanvasRenderingContext2D,
  pass: PixelPass,
  maxEdge = 720
): void {
  try {
    const scale = Math.min(1, maxEdge / Math.max(input.width, input.height, 1));
    const sample = document.createElement('canvas');
    sample.width = Math.max(1, Math.round(input.width * scale));
    sample.height = Math.max(1, Math.round(input.height * scale));
    const ctx = sample.getContext('2d', { willReadFrequently: true });
    if (!ctx) { copy(input, output); return; }
    ctx.drawImage(input, 0, 0, sample.width, sample.height);
    const image = ctx.getImageData(0, 0, sample.width, sample.height);
    const source = new Uint8ClampedArray(image.data);
    for (let y = 0; y < sample.height; y++) {
      for (let x = 0; x < sample.width; x++) {
        const i = (y * sample.width + x) * 4;
        const result = pass(source[i], source[i + 1], source[i + 2], source[i + 3], x, y, source, sample.width, sample.height);
        image.data[i] = clamp(result[0], 0, 255);
        image.data[i + 1] = clamp(result[1], 0, 255);
        image.data[i + 2] = clamp(result[2], 0, 255);
        image.data[i + 3] = clamp(result[3], 0, 255);
      }
    }
    ctx.putImageData(image, 0, 0);
    output.drawImage(sample, 0, 0, output.canvas.width, output.canvas.height);
  } catch {
    copy(input, output);
  }
}
function drawAlphaMask(
  input: HTMLCanvasElement,
  output: CanvasRenderingContext2D,
  frame: EffectPluginFrame,
  alphaAt: (x: number, y: number, luma: number) => number
): void {
  withPixels(input, output, (r, g, b, a, x, y) => {
    const luma = r * 0.2126 + g * 0.7152 + b * 0.0722;
    const ax = x / Math.max(1, Math.round(frame.width * Math.min(1, 720 / Math.max(frame.width, frame.height))));
    const ay = y / Math.max(1, Math.round(frame.height * Math.min(1, 720 / Math.max(frame.width, frame.height))));
    return [r, g, b, a * unit(alphaAt(ax, ay, luma))];
  });
}
function parametricColor(r: number, g: number, b: number, warmth: number, tint: number): [number, number, number] {
  return [r + warmth * 0.35, g + tint * 0.35, b - warmth * 0.35];
}

const timeEffects: EffectPluginEffect[] = [
  makeEffect('frame-strobe', 'Frame Strobe', 'Time', 'Animatable frame flash gate for rhythmic stutter and music-video accents.', [
    parameter('frequency', 'Frequency', 8, 1, 60), parameter('duty', 'Visible Duty', 100, 1, 100),
    parameter('phase', 'Phase', 0, 0, 360),
  ], (input, out, frame, v) => {
    const phase = (frame.time * p(v, 'frequency', 8) * 360 + p(v, 'phase', 0)) % 360;
    if (phase > p(v, 'duty', 100) * 3.6) return;
    copy(input, out);
  }),
  makeEffect('offset-echo-trails', 'Offset Echo Trails', 'Time', 'Creates stylized offset image ghosts; animate delay, spread and decay for motion accents.', [
    parameter('offset_x', 'Offset X', 12, -120, 120), parameter('offset_y', 'Offset Y', 4, -120, 120),
    parameter('copies', 'Copies', 4, 1, 12, 1), parameter('decay', 'Decay', 35, 0, 90),
  ], (input, out, frame, v) => {
    copy(input, out);
    const count = Math.round(p(v, 'copies', 4));
    for (let i = count; i >= 1; i--) {
      out.save();
      out.globalAlpha = Math.pow(1 - p(v, 'decay', 35) / 100, i) * 0.7;
      out.globalCompositeOperation = 'screen';
      const drift = Math.sin(frame.time * 1.7 + i) * 2;
      out.drawImage(input, p(v, 'offset_x', 12) * i + drift, p(v, 'offset_y', 4) * i, frame.width, frame.height);
      out.restore();
    }
  }),
  makeEffect('rolling-scan-slice', 'Rolling Scan Slice', 'Time', 'Slices and offsets horizontal bands with an animated rolling phase.', [
    parameter('amount', 'Amount', 28, 0, 120), parameter('bands', 'Bands', 12, 2, 48, 1),
    parameter('speed', 'Speed', 2, 0, 20), parameter('direction', 'Direction', 1, -1, 1),
  ], (input, out, frame, v) => {
    copy(input, out);
    const bands = Math.round(p(v, 'bands', 12)), h = frame.height / bands;
    const tick = frame.time * p(v, 'speed', 2);
    for (let i = 0; i < bands; i++) {
      const y = i * h, shift = Math.sin(tick * 2 + i * 1.71) * p(v, 'amount', 28) * p(v, 'direction', 1);
      out.drawImage(input, 0, y, frame.width, Math.ceil(h), shift, y, frame.width, Math.ceil(h));
    }
  }),
  makeEffect('temporal-smear', 'Temporal Smear', 'Time', 'Directional multi-exposure smear for fast action and kinetic transitions.', [
    parameter('distance', 'Distance', 22, 0, 180), parameter('angle', 'Angle', 0, -180, 180),
    parameter('samples', 'Samples', 7, 2, 16, 1), parameter('opacity', 'Opacity', 40, 0, 100),
  ], (input, out, frame, v) => {
    copy(input, out);
    const n = Math.round(p(v, 'samples', 7)), a = p(v, 'angle', 0) * Math.PI / 180;
    for (let i = 1; i <= n; i++) {
      out.save(); out.globalAlpha = p(v, 'opacity', 40) / 100 / (n + 1);
      out.globalCompositeOperation = 'screen';
      out.drawImage(input, Math.cos(a) * p(v, 'distance', 22) * i / n, Math.sin(a) * p(v, 'distance', 22) * i / n, frame.width, frame.height);
      out.restore();
    }
  }),
  makeEffect('time-warp-ripple', 'Time Warp Ripple', 'Time', 'Animated scanline refraction for temporal glitch and speed-ramp accents.', [
    parameter('amount', 'Amount', 9, 0, 42), parameter('frequency', 'Frequency', 24, 1, 90),
    parameter('speed', 'Speed', 5, 0, 30),
  ], (input, out, frame, v) => {
    const scale = Math.min(1, 720 / Math.max(frame.width, frame.height));
    const w = Math.max(1, Math.round(frame.width * scale)), h = Math.max(1, Math.round(frame.height * scale));
    const src = document.createElement('canvas'); src.width = w; src.height = h;
    const sctx = src.getContext('2d'); if (!sctx) { copy(input, out); return; }
    sctx.drawImage(input, 0, 0, w, h); out.clearRect(0, 0, frame.width, frame.height);
    const slice = Math.max(1, Math.round(h / 120));
    for (let y = 0; y < h; y += slice) {
      const dx = Math.sin(y * p(v, 'frequency', 24) / h + frame.time * p(v, 'speed', 5)) * p(v, 'amount', 9) * scale;
      out.drawImage(src, 0, y, w, slice, dx / scale, y / scale, frame.width, slice / scale + 1);
    }
  }),
  makeEffect('frame-flicker', 'Frame Flicker', 'Time', 'Animated exposure pulses and irregular shutter flicker.', [
    parameter('amount', 'Amount', 18, 0, 100), parameter('frequency', 'Frequency', 9, 0.2, 40),
    parameter('randomness', 'Randomness', 45, 0, 100),
  ], (input, out, frame, v) => {
    const tick = Math.floor(frame.time * p(v, 'frequency', 9));
    const wave = Math.sin(frame.time * p(v, 'frequency', 9) * Math.PI * 2);
    const rand = noise(tick, 7, 2) - 0.5;
    const brightness = 100 + (wave * 0.5 + rand * p(v, 'randomness', 45) / 100) * p(v, 'amount', 18);
    out.save(); out.filter = 'brightness(' + clamp(brightness, 10, 300) + '%)'; copy(input, out); out.restore();
  }),
];

const transitionEffects: EffectPluginEffect[] = [
  makeEffect('luma-wipe', 'Luma Wipe', 'Transition', 'Reveals footage through image luminance with a feathered, animatable progress control.', [
    parameter('progress', 'Progress', 100, 0, 100), parameter('feather', 'Feather', 18, 0, 100),
    parameter('invert', 'Invert', 0, 0, 1, 1),
  ], (input, out, frame, v) => {
    const progress = p(v, 'progress', 100) / 100, feather = p(v, 'feather', 18) * 2.55;
    drawAlphaMask(input, out, frame, (_x, _y, luma) => {
      const l = p(v, 'invert', 0) > 0.5 ? 255 - luma : luma;
      if (progress >= 1) return 1;
      if (progress <= 0) return 0;
      return smooth(255 * (1 - progress) - feather, 255 * (1 - progress) + feather, l);
    });
  }),
  makeEffect('iris-reveal', 'Iris Reveal', 'Transition', 'Circular aperture reveal with centre and feather controls.', [
    parameter('progress', 'Progress', 100, 0, 100), parameter('center_x', 'Center X', 50, 0, 100),
    parameter('center_y', 'Center Y', 50, 0, 100), parameter('feather', 'Feather', 3, 0, 20),
  ], (input, out, frame, v) => {
    const progress = p(v, 'progress', 100) / 100;
    const cx = p(v, 'center_x', 50) / 100, cy = p(v, 'center_y', 50) / 100;
    const maxR = Math.max(Math.hypot(cx, cy), Math.hypot(1 - cx, cy), Math.hypot(cx, 1 - cy), Math.hypot(1 - cx, 1 - cy));
    const radius = maxR * p(v, 'progress', 100) / 100, feather = p(v, 'feather', 3) / 100;
    if (progress >= 1) { copy(input, out); return; }
    if (progress <= 0) return;
    drawAlphaMask(input, out, frame, (x, y) => 1 - smooth(radius - feather, radius + feather, Math.hypot(x - cx, y - cy)));
  }),
  makeEffect('radial-clock-wipe', 'Radial Clock Wipe', 'Transition', 'Clock-style angular reveal with an adjustable start angle.', [
    parameter('progress', 'Progress', 100, 0, 100), parameter('angle', 'Start Angle', -90, -180, 180),
    parameter('feather', 'Feather', 5, 0, 40),
  ], (input, out, frame, v) => {
    const start = (p(v, 'angle', -90) + 180) * Math.PI / 180, progress = p(v, 'progress', 100) / 100;
    const feather = p(v, 'feather', 5) * Math.PI / 180;
    if (progress >= 1) { copy(input, out); return; }
    if (progress <= 0) return;
    drawAlphaMask(input, out, frame, (x, y) => {
      const angle = (Math.atan2(y - 0.5, x - 0.5) + Math.PI * 2) % (Math.PI * 2);
      const relative = (angle - start + Math.PI * 2) % (Math.PI * 2);
      return 1 - smooth(progress * Math.PI * 2, progress * Math.PI * 2 + feather, relative);
    });
  }),
  makeEffect('shutter-reveal', 'Shutter Reveal', 'Transition', 'Mechanical slat reveal with adjustable count, direction and progress.', [
    parameter('progress', 'Progress', 100, 0, 100), parameter('slats', 'Slats', 12, 2, 48, 1),
    parameter('direction', 'Direction', 0, 0, 1, 1), parameter('feather', 'Feather', 2, 0, 12),
  ], (input, out, frame, v) => {
    const count = Math.round(p(v, 'slats', 12)), progress = p(v, 'progress', 100) / 100;
    const dir = p(v, 'direction', 0) > 0.5;
    if (progress >= 1) { copy(input, out); return; }
    if (progress <= 0) return;
    drawAlphaMask(input, out, frame, (x, y) => {
      const pos = (dir ? x : y) * count;
      if (progress >= 1) return 1;
      if (progress <= 0) return 0;
      const phase = pos - Math.floor(pos);
      const travel = progress * (1 + p(v, 'feather', 2) / 100);
      return 1 - smooth(travel - 0.02, travel + 0.02, phase);
    });
  }),
  makeEffect('pixel-dissolve', 'Pixel Dissolve', 'Transition', 'Deterministic pixel dissolve with animatable scale and noise seed.', [
    parameter('progress', 'Progress', 100, 0, 100), parameter('cell', 'Cell Size', 6, 1, 40, 1),
    parameter('softness', 'Softness', 4, 0, 30), parameter('seed', 'Seed', 1, 0, 1000, 1),
  ], (input, out, frame, v) => {
    const progress = p(v, 'progress', 100) / 100, cell = Math.max(1, p(v, 'cell', 6));
    const softness = p(v, 'softness', 4) / 100;
    drawAlphaMask(input, out, frame, (x, y) => {
      const n = noise(Math.floor(x * frame.width / cell), Math.floor(y * frame.height / cell), p(v, 'seed', 1));
      if (progress >= 1) return 1;
      if (progress <= 0) return 0;
      return smooth(n - softness, n + softness, progress);
    });
  }),
  makeEffect('checker-reveal', 'Checkerboard Reveal', 'Transition', 'Checker cell reveal with independently animated progress and tile density.', [
    parameter('progress', 'Progress', 100, 0, 100), parameter('columns', 'Columns', 18, 2, 80, 1),
    parameter('rows', 'Rows', 10, 2, 60, 1), parameter('softness', 'Softness', 0.08, 0, 0.5),
  ], (input, out, frame, v) => {
    const cols = Math.round(p(v, 'columns', 18)), rows = Math.round(p(v, 'rows', 10)), progress = p(v, 'progress', 100) / 100;
    drawAlphaMask(input, out, frame, (x, y) => {
      const ix = Math.min(cols - 1, Math.floor(x * cols)), iy = Math.min(rows - 1, Math.floor(y * rows));
      const n = ((ix + iy) % 2) * 0.45 + noise(ix, iy, 5) * 0.55;
      if (progress >= 1) return 1;
      if (progress <= 0) return 0;
      return smooth(n - p(v, 'softness', 0.08), n + p(v, 'softness', 0.08), progress);
    });
  }),
  makeEffect('film-burn-transition', 'Film Burn Transition', 'Transition', 'Warm film-burn reveal with edge position, glow and animatable progress.', [
    parameter('progress', 'Progress', 100, 0, 100), parameter('warmth', 'Warmth', 75, 0, 100),
    parameter('spread', 'Spread', 22, 1, 100), parameter('edge_glow', 'Edge Glow', 60, 0, 100),
  ], (input, out, frame, v) => {
    const progress = p(v, 'progress', 100) / 100, spread = p(v, 'spread', 22) / 100;
    if (progress >= 1) { copy(input, out); return; }
    if (progress <= 0) return;
    drawAlphaMask(input, out, frame, (x, y) => 1 - smooth(progress - spread, progress + spread, x * 0.7 + y * 0.3));
    out.save(); out.globalCompositeOperation = 'screen'; out.globalAlpha = p(v, 'edge_glow', 60) / 220;
    out.fillStyle = p(v, 'warmth', 75) > 50 ? '#FF7C35' : '#FFC56C';
    const edge = frame.width * spread * 0.4; out.filter = 'blur(' + Math.max(1, edge * 0.08) + 'px)';
    out.fillRect(frame.width * progress - edge, 0, edge * 2, frame.height); out.restore();
  }),
  makeEffect('zoom-flash-transition', 'Zoom Flash Transition', 'Transition', 'Animated zoom snap and optical flash for energetic edits.', [
    parameter('progress', 'Progress', 100, 0, 100), parameter('zoom', 'Zoom', 22, 0, 100),
    parameter('flash', 'Flash', 32, 0, 100), parameter('blur', 'Blur', 12, 0, 80),
  ], (input, out, frame, v) => {
    const t = p(v, 'progress', 100) / 100, scale = 1 + (1 - t) * p(v, 'zoom', 22) / 100;
    const w = frame.width * scale, h = frame.height * scale;
    out.save(); out.globalAlpha = smooth(0, 0.14, t);
    out.filter = 'blur(' + (1 - t) * p(v, 'blur', 12) + 'px)';
    out.drawImage(input, (frame.width - w) / 2, (frame.height - h) / 2, w, h); out.restore();
    out.save(); out.globalCompositeOperation = 'screen'; out.globalAlpha = (1 - t) * p(v, 'flash', 32) / 130;
    out.fillStyle = '#FFFFFF'; out.fillRect(0, 0, frame.width, frame.height); out.restore();
  }),
];

const depthEffects: EffectPluginEffect[] = [
  makeEffect('depth-channel-extract', 'Depth / Channel Extract', '3D Channel', 'Extracts a selected RGB or alpha channel into a monochrome depth-style pass.', [
    parameter('channel', 'Channel (0=R, 1=G, 2=B, 3=A)', 0, 0, 3, 1),
    parameter('invert', 'Invert', 0, 0, 1, 1), parameter('contrast', 'Contrast', 100, 0, 300),
  ], (input, out, _frame, v) => {
    const channel = Math.round(p(v, 'channel', 0)), invert = p(v, 'invert', 0) > 0.5;
    withPixels(input, out, (r, g, b, a) => {
      let value = [r, g, b, a][channel] ?? r;
      value = (value - 127.5) * p(v, 'contrast', 100) / 100 + 127.5;
      if (invert) value = 255 - value;
      return [value, value, value, 255];
    });
  }),
  makeEffect('depth-fog', 'Depth Fog', '3D Channel', 'Simulated depth haze based on image luminance with colour and density controls.', [
    parameter('amount', 'Fog Amount', 32, 0, 100), parameter('near', 'Near Point', 28, 0, 100),
    parameter('far', 'Far Point', 78, 0, 100), parameter('warmth', 'Fog Warmth', 12, -100, 100),
  ], (input, out, _frame, v) => {
    withPixels(input, out, (r, g, b, a) => {
      const l = (r * 0.2126 + g * 0.7152 + b * 0.0722) / 2.55;
      const t = smooth(p(v, 'near', 28), p(v, 'far', 78), l) * p(v, 'amount', 32) / 100;
      const fog = p(v, 'warmth', 12) >= 0 ? [210 + p(v, 'warmth', 12) * 0.25, 220, 232 - p(v, 'warmth', 12) * 0.3] : [160, 195 - p(v, 'warmth', 12) * 0.3, 235];
      return [r + (fog[0] - r) * t, g + (fog[1] - g) * t, b + (fog[2] - b) * t, a];
    });
  }),
  makeEffect('depth-colorize', 'Depth Colorize', '3D Channel', 'Maps luminance depth to a cinematic cool-to-warm gradient.', [
    parameter('strength', 'Strength', 72, 0, 100), parameter('midpoint', 'Midpoint', 50, 0, 100),
    parameter('hue_shift', 'Hue Shift', 0, -100, 100),
  ], (input, out, _frame, v) => {
    withPixels(input, out, (r, g, b, a) => {
      const d = unit((r * 0.2126 + g * 0.7152 + b * 0.0722) / 255);
      const t = unit(d + p(v, 'hue_shift', 0) / 250);
      const cool = [25, 90, 190], warm = [255, 188, 74], mid = [115, 80, 190];
      const base = t < p(v, 'midpoint', 50) / 100
        ? cool.map((c, i) => c + (mid[i] - c) * (t / Math.max(0.01, p(v, 'midpoint', 50) / 100)))
        : mid.map((c, i) => c + (warm[i] - c) * ((t - p(v, 'midpoint', 50) / 100) / Math.max(0.01, 1 - p(v, 'midpoint', 50) / 100)));
      const s = p(v, 'strength', 72) / 100;
      return [r + (base[0] - r) * s, g + (base[1] - g) * s, b + (base[2] - b) * s, a];
    });
  }),
  makeEffect('normal-map-relight', 'Normal Map Relight', '3D Channel', 'Derives a lightweight luminance normal and applies directional relighting.', [
    parameter('light_x', 'Light X', 50, 0, 100), parameter('light_y', 'Light Y', 30, 0, 100),
    parameter('strength', 'Strength', 65, 0, 200), parameter('ambient', 'Ambient', 38, 0, 100),
  ], (input, out, _frame, v) => {
    withPixels(input, out, (r, g, b, a, x, y, pixels, width, height) => {
      const lum = (xx: number, yy: number) => {
        const sx = clamp(xx, 0, width - 1), sy = clamp(yy, 0, height - 1), i = (sy * width + sx) * 4;
        return (pixels[i] * 0.2126 + pixels[i + 1] * 0.7152 + pixels[i + 2] * 0.0722) / 255;
      };
      const nx = (lum(x - 1, y) - lum(x + 1, y)) * 3;
      const ny = (lum(x, y - 1) - lum(x, y + 1)) * 3;
      const nz = 1;
      const lx = p(v, 'light_x', 50) / 50 - 1, ly = p(v, 'light_y', 30) / 50 - 1, lz = 0.9;
      const dot = unit((nx * lx + ny * ly + nz * lz) / (Math.hypot(nx, ny, nz) * Math.hypot(lx, ly, lz) + 0.001));
      const light = p(v, 'ambient', 38) / 100 + dot * p(v, 'strength', 65) / 100;
      return [r * light, g * light, b * light, a];
    });
  }),
  makeEffect('depth-edge-relief', 'Depth Edge Relief', '3D Channel', 'Embosses luminance depth boundaries for a sculpted dimensional pass.', [
    parameter('amount', 'Amount', 68, 0, 180), parameter('angle', 'Light Angle', 135, 0, 360),
    parameter('softness', 'Softness', 1.5, 0, 12),
  ], (input, out, _frame, v) => {
    copy(input, out);
    out.save(); out.globalCompositeOperation = 'overlay';
    out.globalAlpha = p(v, 'amount', 68) / 120;
    out.filter = 'contrast(' + (100 + p(v, 'amount', 68)) + '%) blur(' + p(v, 'softness', 1.5) + 'px)';
    out.drawImage(input, Math.cos(p(v, 'angle', 135) * Math.PI / 180) * 2, Math.sin(p(v, 'angle', 135) * Math.PI / 180) * 2, out.canvas.width, out.canvas.height);
    out.restore();
  }),
  makeEffect('focus-plane-defocus', 'Focus Plane Defocus', '3D Channel', 'Adjustable focus-plane defocus for compositing and depth-style lens treatment.', [
    parameter('blur', 'Blur', 8, 0, 60), parameter('focus', 'Focus Bias', 50, 0, 100),
    parameter('bloom', 'Highlight Bloom', 18, 0, 100),
  ], (input, out, frame, v) => {
    out.save(); out.filter = 'blur(' + p(v, 'blur', 8) * (1 - p(v, 'focus', 50) / 180) + 'px)';
    copy(input, out); out.restore();
    out.save(); out.globalCompositeOperation = 'screen'; out.globalAlpha = p(v, 'bloom', 18) / 180;
    out.filter = 'blur(' + Math.max(1, p(v, 'blur', 8) * 1.6) + 'px)';
    out.drawImage(input, 0, 0, frame.width, frame.height); out.restore();
  }),
  makeEffect('depth-highlight-map', 'Depth Highlight Map', '3D Channel', 'Highlights bright or dark depth bands with a selectable range and feather.', [
    parameter('center', 'Range Center', 55, 0, 100), parameter('width', 'Range Width', 26, 1, 100),
    parameter('strength', 'Strength', 55, 0, 100), parameter('invert', 'Invert', 0, 0, 1, 1),
  ], (input, out, _frame, v) => {
    withPixels(input, out, (r, g, b, a) => {
      let t = 1 - Math.min(1, Math.abs((r * 0.2126 + g * 0.7152 + b * 0.0722) / 2.55 - p(v, 'center', 55)) / Math.max(1, p(v, 'width', 26)));
      if (p(v, 'invert', 0) > 0.5) t = 1 - t;
      const mix = t * p(v, 'strength', 55) / 100;
      return [r + (255 - r) * mix, g + (230 - g) * mix, b + (120 - b) * mix, a];
    });
  }),
];

const immersiveEffects: EffectPluginEffect[] = [
  makeEffect('equirectangular-pan', '360° Equirectangular Pan', 'Immersive Video', 'Wrap-safe horizontal panorama pan for equirectangular footage.', [
    parameter('offset', 'Pan Offset', 0, -100, 100), parameter('zoom', 'Zoom', 100, 80, 160),
  ], (input, out, frame, v) => {
    const zoom = p(v, 'zoom', 100) / 100, w = frame.width * zoom, h = frame.height * zoom;
    const shift = ((p(v, 'offset', 0) / 100 * frame.width) % frame.width + frame.width) % frame.width;
    out.clearRect(0, 0, frame.width, frame.height);
    out.drawImage(input, shift, 0, frame.width - shift, frame.height, 0, 0, frame.width * (frame.width - shift) / frame.width, frame.height);
    if (shift > 0) out.drawImage(input, 0, 0, shift, frame.height, frame.width - shift, 0, shift, frame.height);
    if (zoom !== 1) {
      const tmp = document.createElement('canvas'); tmp.width = frame.width; tmp.height = frame.height;
      tmp.getContext('2d')?.drawImage(out.canvas, 0, 0);
      out.clearRect(0, 0, frame.width, frame.height);
      out.drawImage(tmp, (frame.width - w) / 2, (frame.height - h) / 2, w, h);
    }
  }),
  makeEffect('equirectangular-tilt', '360° Equirectangular Tilt', 'Immersive Video', 'Vertical panorama tilt with adjustable wrap and safe crop.', [
    parameter('offset', 'Tilt Offset', 0, -50, 50), parameter('scale', 'Scale', 100, 80, 160),
  ], (input, out, frame, v) => {
    const scale = p(v, 'scale', 100) / 100, w = frame.width * scale, h = frame.height * scale;
    const y = (frame.height - h) / 2 + p(v, 'offset', 0) / 100 * frame.height;
    out.drawImage(input, (frame.width - w) / 2, y, w, h);
  }),
  makeEffect('vr-horizon-level', 'VR Horizon Level', 'Immersive Video', 'Levels a horizon in panoramic footage with low-distortion rotation.', [
    parameter('angle', 'Level Angle', 0, -15, 15), parameter('scale', 'Scale', 104, 100, 125),
  ], (input, out, frame, v) => {
    const scale = p(v, 'scale', 104) / 100;
    out.save(); out.translate(frame.width / 2, frame.height / 2);
    out.rotate(p(v, 'angle', 0) * Math.PI / 180);
    out.scale(scale, scale); out.drawImage(input, -frame.width / 2, -frame.height / 2, frame.width, frame.height);
    out.restore();
  }),
  makeEffect('vr-seam-softener', 'VR Seam Softener', 'Immersive Video', 'Blends the left and right equirectangular seam to reduce visible stitching.', [
    parameter('width', 'Seam Width', 8, 1, 30), parameter('strength', 'Blend Strength', 70, 0, 100),
    parameter('offset', 'Seam Offset', 0, -20, 20),
  ], (input, out, frame, v) => {
    copy(input, out);
    const band = frame.width * p(v, 'width', 8) / 100, x = clamp(frame.width * p(v, 'offset', 0) / 100, -band, band);
    out.save(); out.globalAlpha = p(v, 'strength', 70) / 100;
    out.drawImage(input, 0, 0, band, frame.height, frame.width - band + x, 0, band, frame.height);
    out.drawImage(input, frame.width - band, 0, band, frame.height, 0 + x, 0, band, frame.height);
    out.restore();
  }),
  makeEffect('vr-spherical-vignette', 'VR Spherical Vignette', 'Immersive Video', 'Spherical lens falloff for immersive footage with independent edge softness.', [
    parameter('amount', 'Amount', 38, 0, 100), parameter('midpoint', 'Midpoint', 62, 0, 100),
    parameter('roundness', 'Roundness', 100, 30, 160),
  ], (input, out, frame, v) => {
    copy(input, out);
    const gradient = out.createRadialGradient(frame.width / 2, frame.height / 2, Math.min(frame.width, frame.height) * p(v, 'midpoint', 62) / 160, frame.width / 2, frame.height / 2, Math.max(frame.width, frame.height) * p(v, 'roundness', 100) / 130);
    gradient.addColorStop(0, 'rgba(0,0,0,0)'); gradient.addColorStop(1, 'rgba(0,0,0,' + p(v, 'amount', 38) / 100 + ')');
    out.fillStyle = gradient; out.fillRect(0, 0, frame.width, frame.height);
  }),
  makeEffect('vr-stereo-offset', 'VR Stereo Offset', 'Immersive Video', 'Creates a simple side-by-side stereo preview from a mono source.', [
    parameter('separation', 'Eye Separation', 12, 0, 60), parameter('mix', 'Mix', 100, 0, 100),
  ], (input, out, frame, v) => {
    copy(input, out);
    const d = p(v, 'separation', 12), mix = p(v, 'mix', 100) / 100;
    out.save(); out.globalAlpha = mix; out.drawImage(input, -d, 0, frame.width / 2, frame.height);
    out.drawImage(input, frame.width / 2 + d, 0, frame.width / 2, frame.height); out.restore();
  }),
];

const utilityEffects: EffectPluginEffect[] = [
  makeEffect('alpha-channel-view', 'Alpha Channel View', 'Utility', 'Displays transparency as a monochrome diagnostic image.', [
    parameter('invert', 'Invert', 0, 0, 1, 1), parameter('background', 'Background', 0, 0, 255),
  ], (input, out, _frame, v) => {
    withPixels(input, out, (r, g, b, a) => {
      const alpha = p(v, 'invert', 0) > 0.5 ? 255 - a : a, bg = p(v, 'background', 0);
      return [bg + (255 - bg) * alpha / 255, bg + (255 - bg) * alpha / 255, bg + (255 - bg) * alpha / 255, 255];
    });
  }),
  makeEffect('broadcast-legalizer', 'Broadcast Legalizer', 'Utility', 'Clamps RGB values to a configurable legal video range.', [
    parameter('black', 'Black Level', 16, 0, 32), parameter('white', 'White Level', 235, 200, 255),
    parameter('chroma_limit', 'Chroma Limit', 100, 0, 150),
  ], (input, out, _frame, v) => {
    const lo = p(v, 'black', 16), hi = p(v, 'white', 235);
    withPixels(input, out, (r, g, b, a) => {
      const y = r * 0.2126 + g * 0.7152 + b * 0.0722, scale = p(v, 'chroma_limit', 100) / 100;
      return [clamp(y + (r - y) * scale, lo, hi), clamp(y + (g - y) * scale, lo, hi), clamp(y + (b - y) * scale, lo, hi), a];
    });
  }),
  makeEffect('gamma-correction', 'Gamma Correction', 'Utility', 'Applies a predictable gamma transfer curve for technical image correction.', [
    parameter('gamma', 'Gamma', 1, 0.2, 3, 0.01), parameter('lift', 'Lift', 0, -50, 50),
    parameter('gain', 'Gain', 100, 0, 200),
  ], (input, out, _frame, v) => {
    const inv = 1 / Math.max(0.2, p(v, 'gamma', 1)), lift = p(v, 'lift', 0) * 2.55, gain = p(v, 'gain', 100) / 100;
    withPixels(input, out, (r, g, b, a) => {
      const correct = (channel: number) => Math.pow(unit((channel + lift) / 255), inv) * 255 * gain;
      return [correct(r), correct(g), correct(b), a];
    });
  }),
  makeEffect('rgb-channel-isolate', 'RGB Channel Isolate', 'Utility', 'Displays one selected channel and suppresses all other channels.', [
    parameter('channel', 'Channel (0=R, 1=G, 2=B)', 0, 0, 2, 1), parameter('gain', 'Gain', 100, 0, 300),
    parameter('invert', 'Invert', 0, 0, 1, 1),
  ], (input, out, _frame, v) => {
    const channel = Math.round(p(v, 'channel', 0)), gain = p(v, 'gain', 100) / 100, invert = p(v, 'invert', 0) > 0.5;
    withPixels(input, out, (r, g, b, a) => {
      let value = [r, g, b][channel] * gain;
      if (invert) value = 255 - value;
      return [value, value, value, a];
    });
  }),
  makeEffect('luma-compressor', 'Luma Range Compressor', 'Utility', 'Compresses highlights and shadows into a controlled luminance range.', [
    parameter('black', 'Black Point', 0, -50, 50), parameter('white', 'White Point', 100, 50, 150),
    parameter('midtone', 'Midtone', 50, 10, 90),
  ], (input, out, _frame, v) => {
    const black = p(v, 'black', 0), white = p(v, 'white', 100), mid = p(v, 'midtone', 50) / 100;
    withPixels(input, out, (r, g, b, a) => {
      const l = (r * 0.2126 + g * 0.7152 + b * 0.0722) / 255;
      const x = unit((l * 100 - black) / Math.max(1, white - black));
      const curved = Math.pow(x, Math.log(0.5) / Math.log(Math.max(0.01, mid)));
      const ratio = l > 0.001 ? curved / l : 0;
      return [r * ratio, g * ratio, b * ratio, a];
    });
  }),
  makeEffect('chroma-gamut-compress', 'Chroma Gamut Compress', 'Utility', 'Reduces out-of-range saturation while preserving luminance.', [
    parameter('amount', 'Compression', 40, 0, 100), parameter('threshold', 'Threshold', 72, 0, 100),
    parameter('softness', 'Softness', 18, 0, 50),
  ], (input, out, _frame, v) => {
    withPixels(input, out, (r, g, b, a) => {
      const y = r * 0.2126 + g * 0.7152 + b * 0.0722;
      const chroma = Math.max(Math.abs(r - y), Math.abs(g - y), Math.abs(b - y));
      const t = smooth(p(v, 'threshold', 72) * 2.55, p(v, 'threshold', 72) * 2.55 + p(v, 'softness', 18) * 2.55, chroma);
      const factor = 1 - t * p(v, 'amount', 40) / 100;
      return [y + (r - y) * factor, y + (g - y) * factor, y + (b - y) * factor, a];
    });
  }),
];

const textEffects: EffectPluginEffect[] = [
  makeEffect('type-reveal-matte', 'Type Reveal Matte', 'Text', 'Animatable left-to-right reveal matte with feathered edge and offset.', [
    parameter('progress', 'Progress', 100, 0, 100), parameter('feather', 'Feather', 4, 0, 30),
    parameter('direction', 'Direction', 0, 0, 1, 1), parameter('offset', 'Offset', 0, -100, 100),
  ], (input, out, frame, v) => {
    const progress = p(v, 'progress', 100) / 100, feather = p(v, 'feather', 4) / 100, direction = p(v, 'direction', 0) > 0.5;
    if (progress >= 1) { copy(input, out); return; }
    if (progress <= 0) return;
    drawAlphaMask(input, out, frame, (x, y) => {
      const pos = (direction ? 1 - x : x) + p(v, 'offset', 0) / 100;
      return 1 - smooth(progress - feather, progress + feather, pos);
    });
  }),
  makeEffect('text-caret-pulse', 'Text Caret Pulse', 'Text', 'Adds an adjustable blinking caret for terminal and typewriter title designs.', [
    parameter('x', 'Caret X', 80, 0, 100), parameter('y', 'Caret Y', 50, 0, 100),
    parameter('height', 'Height', 24, 2, 100), parameter('frequency', 'Blink Rate', 2, 0.1, 10),
    parameter('opacity', 'Opacity', 100, 0, 100),
  ], (input, out, frame, v) => {
    copy(input, out);
    const on = Math.sin(frame.time * p(v, 'frequency', 2) * Math.PI * 2) > 0;
    if (!on) return;
    const x = frame.width * p(v, 'x', 80) / 100, y = frame.height * p(v, 'y', 50) / 100, h = frame.height * p(v, 'height', 24) / 100;
    out.save(); out.globalAlpha = p(v, 'opacity', 100) / 100; out.fillStyle = '#FFFFFF';
    out.fillRect(x, y - h / 2, Math.max(1, frame.width / 500), h); out.restore();
  }),
  makeEffect('text-outline-matte', 'Text Outline Matte', 'Text', 'Extracts high-contrast edges as a clean outline for titles and logo treatments.', [
    parameter('strength', 'Strength', 65, 0, 150), parameter('threshold', 'Threshold', 35, 0, 100),
    parameter('invert', 'Invert', 0, 0, 1, 1),
  ], (input, out, _frame, v) => {
    withPixels(input, out, (r, g, b, a, x, y, pixels, width, height) => {
      const lum = (xx: number, yy: number) => {
        const sx = clamp(xx, 0, width - 1), sy = clamp(yy, 0, height - 1), i = (sy * width + sx) * 4;
        return pixels[i] * 0.2126 + pixels[i + 1] * 0.7152 + pixels[i + 2] * 0.0722;
      };
      const edge = Math.abs(lum(x + 1, y) - lum(x - 1, y)) + Math.abs(lum(x, y + 1) - lum(x, y - 1));
      let amount = unit((edge - p(v, 'threshold', 35)) / 100) * p(v, 'strength', 65) / 100;
      if (p(v, 'invert', 0) > 0.5) amount = 1 - amount;
      return [r * amount, g * amount, b * amount, a * amount];
    });
  }),
  makeEffect('text-bevel-light', 'Text Bevel Light', 'Text', 'Adds a directional bevel highlight and relief shadow to title graphics.', [
    parameter('depth', 'Depth', 4, 0, 24), parameter('angle', 'Angle', 135, 0, 360),
    parameter('highlight', 'Highlight', 58, 0, 100), parameter('shadow', 'Shadow', 42, 0, 100),
  ], (input, out, frame, v) => {
    copy(input, out);
    const a = p(v, 'angle', 135) * Math.PI / 180, d = p(v, 'depth', 4);
    out.save(); out.globalCompositeOperation = 'screen'; out.globalAlpha = p(v, 'highlight', 58) / 160;
    out.drawImage(input, -Math.cos(a) * d, -Math.sin(a) * d, frame.width, frame.height); out.restore();
    out.save(); out.globalCompositeOperation = 'multiply'; out.globalAlpha = p(v, 'shadow', 42) / 180;
    out.drawImage(input, Math.cos(a) * d, Math.sin(a) * d, frame.width, frame.height); out.restore();
  }),
  makeEffect('kinetic-tracking', 'Kinetic Tracking Pulse', 'Text', 'Animates horizontal title tracking through a subtle scale and position pulse.', [
    parameter('amount', 'Amount', 14, 0, 80), parameter('frequency', 'Frequency', 1.2, 0, 12),
    parameter('phase', 'Phase', 0, -180, 180),
  ], (input, out, frame, v) => {
    const pulse = Math.sin(frame.time * p(v, 'frequency', 1.2) * Math.PI * 2 + p(v, 'phase', 0) * Math.PI / 180);
    const scale = 1 + pulse * p(v, 'amount', 14) / 500, w = frame.width * scale;
    out.drawImage(input, (frame.width - w) / 2, 0, w, frame.height);
  }),
  makeEffect('title-shadow-extrude', 'Title Shadow Extrude', 'Text', 'Builds a directional multi-step extrusion shadow for graphic text and logos.', [
    parameter('distance', 'Distance', 12, 0, 80), parameter('angle', 'Angle', 45, 0, 360),
    parameter('steps', 'Steps', 8, 1, 32, 1), parameter('opacity', 'Opacity', 65, 0, 100),
  ], (input, out, frame, v) => {
    const steps = Math.round(p(v, 'steps', 8)), a = p(v, 'angle', 45) * Math.PI / 180;
    out.save(); out.globalCompositeOperation = 'multiply';
    for (let i = steps; i >= 1; i--) {
      out.globalAlpha = p(v, 'opacity', 65) / 100 / steps;
      out.drawImage(input, Math.cos(a) * p(v, 'distance', 12) * i / steps, Math.sin(a) * p(v, 'distance', 12) * i / steps, frame.width, frame.height);
    }
    out.restore(); copy(input, out);
  }),
];

const suites = [
  { id: 'kinetix-time-studio', name: 'Kinetix Time Studio', description: 'Temporal stutter, scan, echo and smear effects.', effects: timeEffects },
  { id: 'kinetix-transition-lab', name: 'Kinetix Transition Lab', description: 'Keyframe-driven reveal, wipe, burn and zoom transitions.', effects: transitionEffects },
  { id: 'kinetix-depth-studio', name: 'Kinetix Depth Studio', description: 'Depth/channel extraction, relighting and defocus tools.', effects: depthEffects },
  { id: 'kinetix-immersive-360', name: 'Kinetix Immersive 360', description: 'Equirectangular and immersive video processing tools.', effects: immersiveEffects },
  { id: 'kinetix-utility-pack', name: 'Kinetix Utility Pack', description: 'Technical channel and broadcast finishing effects.', effects: utilityEffects },
  { id: 'kinetix-text-motion', name: 'Kinetix Text Motion', description: 'Kinetic title mattes, bevels, tracking and extrusions.', effects: textEffects },
] as const;

for (const suite of suites) {
  registerEffectPlugin({
    id: suite.id, name: suite.name, version: '1.0.0', author: 'NTech',
    description: suite.description, effects: [...suite.effects],
  });
}

export const AE_CATEGORY_COVERAGE_SUITE_COUNTS = Object.fromEntries(
  suites.map((suite) => [suite.id, suite.effects.length])
) as Record<string, number>;
