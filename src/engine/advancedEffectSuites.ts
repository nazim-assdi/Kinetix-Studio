import {
  EffectPluginEffect,
  EffectPluginParameter,
  EffectPluginFrame,
  registerEffectPlugin,
} from './effectPlugins';

type Params = Readonly<Record<string, number>>;
type PixelMapper = (x: number, y: number, width: number, height: number, time: number) => [number, number];
type PixelAdjuster = (r: number, g: number, b: number, a: number, x: number, y: number, time: number) => [number, number, number, number];

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, Number.isFinite(value) ? value : min));
const value = (params: Params, key: string, fallback = 0): number =>
  Number.isFinite(params[key]) ? params[key] : fallback;
const unit = (v: number): number => clamp(v, 0, 1);
const hash = (x: number, y: number, t: number): number => {
  const n = Math.sin(x * 127.1 + y * 311.7 + t * 74.7) * 43758.5453123;
  return n - Math.floor(n);
};

function parameter(id: string, label: string, defaultValue: number, min: number, max: number, step = 0.1): EffectPluginParameter {
  return { id, label, defaultValue, min, max, step };
}
function effect(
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
const pixelSampleCanvases = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>();
function sampleCanvas(input: HTMLCanvasElement, quality: EffectPluginFrame['quality'] = 'preview', maxPreviewEdge = 720): HTMLCanvasElement {
  const maxEdge = quality === 'final' ? Math.max(input.width, input.height, 1) : maxPreviewEdge;
  const scale = Math.min(1, maxEdge / Math.max(input.width, input.height, 1));
  let canvas = pixelSampleCanvases.get(input);
  if (!canvas) {
    canvas = document.createElement('canvas');
    pixelSampleCanvases.set(input, canvas);
  }
  const sampleWidth = Math.max(1, Math.round(input.width * scale));
  const sampleHeight = Math.max(1, Math.round(input.height * scale));
  if (canvas.width !== sampleWidth) canvas.width = sampleWidth;
  if (canvas.height !== sampleHeight) canvas.height = sampleHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (ctx) ctx.drawImage(input, 0, 0, sampleWidth, sampleHeight);
  return canvas;
}
function processPixels(input: HTMLCanvasElement, output: CanvasRenderingContext2D, adjust: PixelAdjuster, frame?: EffectPluginFrame): void {
  try {
    const sample = sampleCanvas(input, frame?.quality ?? 'preview');
    const ctx = sample.getContext('2d', { willReadFrequently: true });
    if (!ctx) { copy(input, output); return; }
    const image = ctx.getImageData(0, 0, sample.width, sample.height);
    const d = image.data;
    for (let y = 0; y < sample.height; y++) {
      for (let x = 0; x < sample.width; x++) {
        const i = (y * sample.width + x) * 4;
        const next = adjust(d[i], d[i + 1], d[i + 2], d[i + 3], x, y, frame?.time ?? 0);
        d[i] = clamp(next[0], 0, 255);
        d[i + 1] = clamp(next[1], 0, 255);
        d[i + 2] = clamp(next[2], 0, 255);
        d[i + 3] = clamp(next[3], 0, 255);
      }
    }
    ctx.putImageData(image, 0, 0);
    output.drawImage(sample, 0, 0, output.canvas.width, output.canvas.height);
  } catch {
    copy(input, output);
  }
}
function warpPixels(
  input: HTMLCanvasElement,
  output: CanvasRenderingContext2D,
  frame: EffectPluginFrame,
  mapper: PixelMapper
): void {
  try {
    const sample = sampleCanvas(input, frame.quality);
    const ctx = sample.getContext('2d', { willReadFrequently: true });
    if (!ctx) { copy(input, output); return; }
    const source = ctx.getImageData(0, 0, sample.width, sample.height);
    const result = ctx.createImageData(sample.width, sample.height);
    const w = sample.width, h = sample.height;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const [mappedX, mappedY] = mapper(x, y, w, h, frame.time);
        const sx = clamp(Math.round(mappedX), 0, w - 1);
        const sy = clamp(Math.round(mappedY), 0, h - 1);
        const from = (sy * w + sx) * 4;
        const to = (y * w + x) * 4;
        result.data[to] = source.data[from];
        result.data[to + 1] = source.data[from + 1];
        result.data[to + 2] = source.data[from + 2];
        result.data[to + 3] = source.data[from + 3];
      }
    }
    ctx.putImageData(result, 0, 0);
    output.drawImage(sample, 0, 0, output.canvas.width, output.canvas.height);
  } catch {
    copy(input, output);
  }
}
function radialOverlay(
  output: CanvasRenderingContext2D,
  frame: EffectPluginFrame,
  x: number,
  y: number,
  radius: number,
  color: string,
  alpha: number,
  composite: GlobalCompositeOperation = 'screen'
): void {
  const gradient = output.createRadialGradient(x, y, 0, x, y, Math.max(1, radius));
  gradient.addColorStop(0, color.replace('{a}', String(unit(alpha))));
  gradient.addColorStop(1, color.replace('{a}', '0'));
  output.save();
  output.globalCompositeOperation = composite;
  output.fillStyle = gradient;
  output.fillRect(0, 0, frame.width, frame.height);
  output.restore();
}
function pixelEffect(
  input: HTMLCanvasElement,
  output: CanvasRenderingContext2D,
  levels: number,
  mode: 'posterize' | 'mono' | 'edge' = 'posterize',
  frame?: EffectPluginFrame,
): void {
  processPixels(input, output, (r, g, b, a, x, y) => {
    const luma = r * 0.2126 + g * 0.7152 + b * 0.0722;
    if (mode === 'mono') return [luma, luma, luma, a];
    if (mode === 'edge') {
      const quantized = Math.round(luma / 32) * 32;
      const line = clamp(Math.abs(luma - quantized) * 7, 0, 255);
      return [line, line, line, a];
    }
    const step = 255 / Math.max(2, levels - 1);
    return [Math.round(r / step) * step, Math.round(g / step) * step, Math.round(b / step) * step, a];
  }, frame);
}

const opticsEffects: EffectPluginEffect[] = [
  effect('anamorphic-streak', 'Anamorphic Streak', 'Generate', 'Cinematic horizontal flare streak with animated source point.', [
    parameter('x', 'Source X', 50, 0, 100), parameter('y', 'Source Y', 38, 0, 100),
    parameter('intensity', 'Intensity', 65, 0, 150), parameter('length', 'Length', 90, 5, 200),
    parameter('softness', 'Softness', 22, 1, 100),
  ], (input, out, frame, p) => {
    copy(input, out);
    const x = frame.width * value(p, 'x', 50) / 100;
    const y = frame.height * value(p, 'y', 38) / 100;
    const radius = frame.height * value(p, 'softness', 22) / 100;
    out.save(); out.globalCompositeOperation = 'screen';
    out.globalAlpha = unit(value(p, 'intensity', 65) / 100);
    out.filter = 'blur(' + Math.max(1, radius * 0.2) + 'px)';
    out.fillStyle = '#B7DFFF';
    out.fillRect(x - frame.width * value(p, 'length', 90) / 200, y - 1, frame.width * value(p, 'length', 90) / 100, 2);
    out.restore();
  }),
  effect('diffusion-filter', 'Cinematic Diffusion', 'Blur & Sharpen', 'Soft highlight diffusion that retains the original image detail.', [
    parameter('radius', 'Radius', 16, 1, 80), parameter('strength', 'Strength', 42, 0, 100),
  ], (input, out, _frame, p) => {
    copy(input, out); out.save(); out.globalCompositeOperation = 'screen';
    out.globalAlpha = value(p, 'strength', 42) / 160; out.filter = 'blur(' + value(p, 'radius', 16) + 'px)';
    out.drawImage(input, 0, 0, out.canvas.width, out.canvas.height); out.restore();
  }),
  effect('bokeh-overlay', 'Bokeh Bloom', 'Generate', 'Animated optical bokeh circles with adjustable scale and density.', [
    parameter('amount', 'Amount', 42, 0, 100), parameter('size', 'Size', 34, 4, 120),
    parameter('density', 'Density', 28, 4, 90), parameter('drift', 'Drift', 16, 0, 100),
  ], (input, out, frame, p) => {
    copy(input, out); out.save(); out.globalCompositeOperation = 'screen';
    out.globalAlpha = value(p, 'amount', 42) / 160;
    const count = Math.round(value(p, 'density', 28));
    for (let i = 0; i < count; i++) {
      const x = (hash(i, 3, 0) * frame.width + Math.sin(frame.time * 0.35 + i) * value(p, 'drift', 16)) % frame.width;
      const y = hash(i, 9, 0) * frame.height;
      const r = value(p, 'size', 34) * (0.2 + hash(i, 17, 0) * 0.8);
      const g = out.createRadialGradient(x, y, r * 0.15, x, y, r);
      g.addColorStop(0, 'rgba(255,250,225,.24)'); g.addColorStop(0.6, 'rgba(180,220,255,.08)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      out.fillStyle = g; out.beginPath(); out.arc(x, y, r, 0, Math.PI * 2); out.fill();
    }
    out.restore();
  }),
  effect('light-wrap', 'Light Wrap', 'Stylize', 'Wraps blurred edge light around the source for cleaner composites.', [
    parameter('radius', 'Radius', 24, 1, 120), parameter('opacity', 'Opacity', 48, 0, 100),
    parameter('warmth', 'Warmth', 18, -100, 100),
  ], (input, out, _frame, p) => {
    copy(input, out); out.save(); out.globalCompositeOperation = 'screen';
    out.globalAlpha = value(p, 'opacity', 48) / 130; out.filter = 'blur(' + value(p, 'radius', 24) + 'px) saturate(130%)';
    out.drawImage(input, 0, 0, out.canvas.width, out.canvas.height); out.filter = 'none';
    out.globalAlpha = Math.abs(value(p, 'warmth', 18)) / 700;
    out.fillStyle = value(p, 'warmth', 18) >= 0 ? '#FF9B61' : '#72B9FF';
    out.fillRect(0, 0, out.canvas.width, out.canvas.height); out.restore();
  }),
  effect('film-light-leak', 'Film Light Leak', 'Stylize', 'Warm or cool film-burn light leak with animated sweep.', [
    parameter('amount', 'Amount', 38, 0, 100), parameter('position', 'Position', 18, 0, 100),
    parameter('color', 'Color Shift', 0, -100, 100), parameter('speed', 'Sweep Speed', 26, 0, 100),
  ], (input, out, frame, p) => {
    copy(input, out);
    const pos = (value(p, 'position', 18) / 100 + frame.time * value(p, 'speed', 26) / 400) % 1;
    const gradient = out.createLinearGradient(0, 0, frame.width, frame.height);
    const color = value(p, 'color', 0) >= 0 ? '255,125,56' : '73,158,255';
    gradient.addColorStop(0, 'rgba(' + color + ',0)'); gradient.addColorStop(pos, 'rgba(' + color + ',' + value(p, 'amount', 38) / 1700 + ')');
    gradient.addColorStop(Math.min(1, pos + 0.35), 'rgba(' + color + ',' + value(p, 'amount', 38) / 7000 + ')'); gradient.addColorStop(1, 'rgba(' + color + ',0)');
    out.save(); out.globalCompositeOperation = 'screen'; out.fillStyle = gradient; out.fillRect(0, 0, frame.width, frame.height); out.restore();
  }),
  effect('prism-fringe', 'Prism Fringe', 'Channel', 'Spectral edge separation with independent animated intensity.', [
    parameter('distance', 'Separation', 8, 0, 48), parameter('mix', 'Mix', 42, 0, 100),
    parameter('vertical', 'Vertical Bias', 0, -20, 20),
  ], (input, out, frame, p) => {
    copy(input, out); out.save(); out.globalCompositeOperation = 'screen'; out.globalAlpha = value(p, 'mix', 42) / 230;
    const d = value(p, 'distance', 8), v = value(p, 'vertical', 0);
    out.drawImage(input, -d, v, frame.width, frame.height); out.drawImage(input, d, -v, frame.width, frame.height); out.restore();
  }),
  effect('lens-vignette-glow', 'Lens Vignette Glow', 'Stylize', 'Soft center bloom combined with controllable optical edge falloff.', [
    parameter('glow', 'Glow', 32, 0, 100), parameter('vignette', 'Vignette', 30, 0, 100),
    parameter('radius', 'Glow Radius', 45, 5, 100),
  ], (input, out, frame, p) => {
    copy(input, out);
    radialOverlay(out, frame, frame.width / 2, frame.height / 2, Math.max(frame.width, frame.height) * value(p, 'radius', 45) / 100,
      'rgba(255,240,210,{a})', value(p, 'glow', 32) / 240);
    const g = out.createRadialGradient(frame.width / 2, frame.height / 2, frame.width * 0.18, frame.width / 2, frame.height / 2, Math.max(frame.width, frame.height) * 0.72);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,' + value(p, 'vignette', 30) / 135 + ')');
    out.fillStyle = g; out.fillRect(0, 0, frame.width, frame.height);
  }),
  effect('flare-orbs', 'Optical Flare Orbs', 'Generate', 'Lens flare orbs and concentric reflections from a movable light source.', [
    parameter('x', 'Source X', 72, 0, 100), parameter('y', 'Source Y', 42, 0, 100),
    parameter('intensity', 'Intensity', 55, 0, 100), parameter('scale', 'Scale', 1, 0.2, 3),
  ], (input, out, frame, p) => {
    copy(input, out); const x = frame.width * value(p, 'x', 72) / 100, y = frame.height * value(p, 'y', 42) / 100;
    const a = value(p, 'intensity', 55) / 100, s = value(p, 'scale', 1);
    out.save(); out.globalCompositeOperation = 'screen'; out.globalAlpha = a;
    radialOverlay(out, frame, x, y, 100 * s, 'rgba(255,245,215,{a})', a * 0.5);
    for (let i = 0; i < 5; i++) {
      const px = frame.width / 2 + (frame.width / 2 - x) * (i * 0.55 + 0.2);
      const py = frame.height / 2 + (frame.height / 2 - y) * (i * 0.55 + 0.2);
      radialOverlay(out, frame, px, py, (10 + i * 5) * s, 'rgba(140,190,255,{a})', a * 0.18);
    }
    out.restore();
  }),
];

const cameraEffects: EffectPluginEffect[] = [
  effect('camera-jitter', 'Camera Jitter', 'Distort', 'Procedural handheld camera shake with frequency and damping controls.', [
    parameter('amount', 'Amount', 8, 0, 80), parameter('frequency', 'Frequency', 6, 0.1, 30),
    parameter('rotation', 'Rotation', 0.4, 0, 5),
  ], (input, out, frame, p) => {
    const t = frame.time * value(p, 'frequency', 6) * Math.PI * 2, a = value(p, 'amount', 8);
    const dx = Math.sin(t) * a, dy = Math.cos(t * 1.31) * a * 0.6, angle = Math.sin(t * 0.72) * value(p, 'rotation', 0.4) * Math.PI / 180;
    out.save(); out.translate(frame.width / 2, frame.height / 2); out.rotate(angle);
    out.drawImage(input, -frame.width / 2 + dx, -frame.height / 2 + dy, frame.width, frame.height); out.restore();
  }),
  effect('radial-zoom', 'Radial Zoom Blur', 'Blur & Sharpen', 'Zoom-burst motion blur radiating from an adjustable anchor point.', [
    parameter('amount', 'Amount', 36, 0, 100), parameter('x', 'Center X', 50, 0, 100),
    parameter('y', 'Center Y', 50, 0, 100), parameter('samples', 'Samples', 8, 2, 20, 1),
  ], (input, out, frame, p) => {
    copy(input, out); const x = frame.width * value(p, 'x', 50) / 100, y = frame.height * value(p, 'y', 50) / 100;
    const samples = Math.round(value(p, 'samples', 8)), amount = value(p, 'amount', 36) / 100;
    out.save(); out.globalCompositeOperation = 'screen'; out.globalAlpha = amount / (samples * 2);
    for (let i = 1; i <= samples; i++) {
      const scale = 1 + amount * i / (samples * 12);
      const w = frame.width * scale, h = frame.height * scale;
      out.drawImage(input, x - (x / frame.width) * w, y - (y / frame.height) * h, w, h);
    }
    out.restore();
  }),
  effect('fisheye-projection', 'Fisheye Projection', 'Distort', 'Radial lens bulge or pinch with adjustable optical strength.', [
    parameter('amount', 'Amount', 35, -90, 90), parameter('scale', 'Scale', 100, 60, 140),
  ], (input, out, frame, p) => {
    const k = value(p, 'amount', 35) / 100, scale = value(p, 'scale', 100) / 100;
    warpPixels(input, out, frame, (x, y, w, h) => {
      const nx = (x / Math.max(1, w - 1) - 0.5) * 2, ny = (y / Math.max(1, h - 1) - 0.5) * 2;
      const r2 = nx * nx + ny * ny, factor = (1 + k * r2) / scale;
      return [w / 2 + nx * factor * w / 2, h / 2 + ny * factor * h / 2];
    });
  }),
  effect('pinch-tunnel', 'Pinch / Tunnel', 'Distort', 'Radial pinch and tunnel perspective distortion for stylized transitions.', [
    parameter('amount', 'Amount', 32, -80, 80), parameter('centerx', 'Center X', 50, 0, 100),
    parameter('centery', 'Center Y', 50, 0, 100),
  ], (input, out, frame, p) => {
    const amount = value(p, 'amount', 32) / 100, cx = value(p, 'centerx', 50) / 100, cy = value(p, 'centery', 50) / 100;
    warpPixels(input, out, frame, (x, y, w, h) => {
      const dx = x / w - cx, dy = y / h - cy, r = Math.hypot(dx, dy), f = 1 + amount * r;
      return [(cx + dx * f) * w, (cy + dy * f) * h];
    });
  }),
  effect('lens-ripple', 'Lens Ripple', 'Distort', 'Concentric lens ripple with animatable speed, phase and amplitude.', [
    parameter('amount', 'Amount', 12, 0, 60), parameter('frequency', 'Frequency', 18, 1, 60),
    parameter('speed', 'Speed', 3, 0, 20), parameter('centerx', 'Center X', 50, 0, 100),
    parameter('centery', 'Center Y', 50, 0, 100),
  ], (input, out, frame, p) => {
    const a = value(p, 'amount', 12), f = value(p, 'frequency', 18) / 100, s = value(p, 'speed', 3);
    const cx = value(p, 'centerx', 50) / 100, cy = value(p, 'centery', 50) / 100;
    warpPixels(input, out, frame, (x, y, w, h, t) => {
      const dx = x - cx * w, dy = y - cy * h, r = Math.hypot(dx, dy);
      const wave = Math.sin(r * f - t * s * 5) * a;
      const len = Math.max(1, r);
      return [x + dx / len * wave, y + dy / len * wave];
    });
  }),
  effect('rolling-shutter', 'Rolling Shutter', 'Distort', 'Time-dependent horizontal readout skew across frame scanlines.', [
    parameter('amount', 'Amount', 18, 0, 100), parameter('frequency', 'Frequency', 3, 0, 20),
    parameter('direction', 'Direction', 1, -1, 1),
  ], (input, out, frame, p) => {
    const h = frame.height, w = frame.width, bands = Math.max(24, Math.min(240, Math.round(h / 3)));
    out.clearRect(0, 0, w, h);
    for (let i = 0; i < bands; i++) {
      const y = Math.floor(i * h / bands), bh = Math.max(1, Math.ceil(h / bands));
      const dx = Math.sin(frame.time * value(p, 'frequency', 3) + i / bands * 5) * value(p, 'amount', 18) * value(p, 'direction', 1);
      out.drawImage(input, 0, y, w, bh, dx, y, w, bh);
    }
  }),
  effect('lens-breathing', 'Lens Breathing', 'Distort', 'Focus-pull lens breathing with scale and pulse control.', [
    parameter('amount', 'Amount', 3, 0, 20), parameter('frequency', 'Frequency', 1.2, 0, 10),
    parameter('phase', 'Phase', 0, -180, 180),
  ], (input, out, frame, p) => {
    const pulse = Math.sin(frame.time * value(p, 'frequency', 1.2) * Math.PI * 2 + value(p, 'phase', 0) * Math.PI / 180);
    const scale = 1 + pulse * value(p, 'amount', 3) / 100;
    const w = frame.width * scale, h = frame.height * scale;
    out.drawImage(input, (frame.width - w) / 2, (frame.height - h) / 2, w, h);
  }),
  effect('heat-distortion', 'Heat Haze', 'Distort', 'Animated horizontal heat refraction and atmospheric shimmer.', [
    parameter('amount', 'Amount', 8, 0, 40), parameter('frequency', 'Frequency', 22, 1, 80),
    parameter('speed', 'Speed', 4, 0, 20),
  ], (input, out, frame, p) => {
    const a = value(p, 'amount', 8), f = value(p, 'frequency', 22) / 80, s = value(p, 'speed', 4);
    warpPixels(input, out, frame, (x, y, w, h, t) => [x + Math.sin(y * f + t * s) * a, y]);
  }),
];

const filmEffects: EffectPluginEffect[] = [
  effect('cinema-grain', 'Cinema Grain', 'Noise & Grain', 'Fine animated film-grain texture with size and chroma controls.', [
    parameter('amount', 'Amount', 22, 0, 100), parameter('size', 'Grain Size', 1, 1, 6, 1),
    parameter('chroma', 'Color Grain', 18, 0, 100),
  ], (input, out, frame, p) => {
    const amount = value(p, 'amount', 22), chroma = value(p, 'chroma', 18);
    processPixels(input, out, (r, g, b, a, x, y) => {
      const n = (hash(Math.floor(x / value(p, 'size', 1)), Math.floor(y / value(p, 'size', 1)), Math.floor(frame.time * 24)) - 0.5) * amount * 1.8;
      const c = (hash(x + 91, y + 17, Math.floor(frame.time * 24)) - 0.5) * chroma * 0.5;
      return [r + n + c, g + n, b + n - c, a];
    }, frame);
  }),
  effect('exposure-flicker', 'Exposure Flicker', 'Noise & Grain', 'Animated exposure instability for projector and film-camera looks.', [
    parameter('amount', 'Amount', 18, 0, 100), parameter('frequency', 'Frequency', 8, 0, 30),
    parameter('randomness', 'Randomness', 35, 0, 100),
  ], (input, out, frame, p) => {
    const t = Math.floor(frame.time * Math.max(1, value(p, 'frequency', 8)));
    const flicker = Math.sin(frame.time * value(p, 'frequency', 8) * Math.PI * 2) * 0.5 + (hash(t, 7, 0) - 0.5) * value(p, 'randomness', 35) / 100;
    out.save(); out.filter = 'brightness(' + (100 + flicker * value(p, 'amount', 18)) + '%)';
    copy(input, out); out.restore();
  }),
  effect('gate-jitter', 'Film Gate Jitter', 'Distort', 'Subtle mechanical film-gate weave and frame instability.', [
    parameter('x', 'Horizontal', 2, 0, 20), parameter('y', 'Vertical', 1, 0, 20),
    parameter('frequency', 'Frequency', 2, 0.1, 12),
  ], (input, out, frame, p) => {
    const phase = frame.time * value(p, 'frequency', 2) * Math.PI * 2;
    const dx = Math.sin(phase) * value(p, 'x', 2), dy = Math.cos(phase * 1.31) * value(p, 'y', 1);
    out.drawImage(input, dx, dy, frame.width, frame.height);
  }),
  effect('film-scratches', 'Film Scratches & Dust', 'Noise & Grain', 'Procedural film scratches, dust and gate debris.', [
    parameter('amount', 'Amount', 46, 0, 100), parameter('scratches', 'Scratches', 24, 0, 100),
    parameter('dust', 'Dust', 32, 0, 100), parameter('flicker', 'Flicker', 10, 0, 100),
  ], (input, out, frame, p) => {
    copy(input, out); const amount = value(p, 'amount', 46) / 100;
    out.save(); out.globalCompositeOperation = 'screen';
    for (let i = 0; i < Math.round(value(p, 'scratches', 24) / 3); i++) {
      const x = hash(i, 13, Math.floor(frame.time * 8)) * frame.width;
      const h = frame.height * (0.15 + hash(i, 27, 0) * 0.8);
      out.globalAlpha = amount * 0.32; out.fillStyle = '#FFF3D6';
      out.fillRect(x, hash(i, 31, Math.floor(frame.time * 8)) * frame.height, 1 + hash(i, 4, 0) * 2, h * 0.15);
    }
    for (let i = 0; i < Math.round(value(p, 'dust', 32) / 1.7); i++) {
      const x = hash(i + 120, 3, Math.floor(frame.time * 12)) * frame.width;
      const y = hash(i + 120, 8, Math.floor(frame.time * 12)) * frame.height;
      out.globalAlpha = amount * 0.6; out.beginPath(); out.arc(x, y, 0.5 + hash(i, 6, 0) * 1.8, 0, Math.PI * 2); out.fill();
    }
    out.globalAlpha = amount * value(p, 'flicker', 10) / 300;
    out.fillStyle = '#FFE9C9'; out.fillRect(0, 0, frame.width, frame.height); out.restore();
  }),
  effect('red-halation', 'Red Halation', 'Noise & Grain', 'Highlight halation with warm red-orange bloom and adjustable spread.', [
    parameter('intensity', 'Intensity', 48, 0, 150), parameter('spread', 'Spread', 18, 1, 100),
    parameter('warmth', 'Warmth', 75, 0, 100),
  ], (input, out, frame, p) => {
    copy(input, out); out.save(); out.globalCompositeOperation = 'screen';
    out.globalAlpha = value(p, 'intensity', 48) / 180; out.filter = 'blur(' + value(p, 'spread', 18) + 'px)';
    out.drawImage(input, 0, 0, frame.width, frame.height); out.filter = 'none';
    out.globalAlpha = value(p, 'warmth', 75) / 600; out.fillStyle = '#FF4B27'; out.fillRect(0, 0, frame.width, frame.height); out.restore();
  }),
  effect('print-emulsion', 'Print Emulsion', 'Color Correction', 'Film print contrast, density and subtle warm emulsion response.', [
    parameter('contrast', 'Contrast', 118, 50, 180), parameter('density', 'Density', 8, -50, 50),
    parameter('saturation', 'Saturation', 92, 0, 160), parameter('warmth', 'Warmth', 12, -50, 50),
  ], (input, out, _frame, p) => {
    out.save(); out.filter = 'contrast(' + value(p, 'contrast', 118) + '%) saturate(' + value(p, 'saturation', 92) + '%) brightness(' + (100 - value(p, 'density', 8)) + '%)';
    copy(input, out); out.filter = 'none';
    out.globalCompositeOperation = 'screen'; out.globalAlpha = Math.abs(value(p, 'warmth', 12)) / 550;
    out.fillStyle = value(p, 'warmth', 12) >= 0 ? '#FFB477' : '#79B8FF'; out.fillRect(0, 0, out.canvas.width, out.canvas.height); out.restore();
  }),
  effect('soft-denoise', 'Soft Denoise', 'Blur & Sharpen', 'Light chroma-noise smoothing while preserving a crisp original blend.', [
    parameter('radius', 'Radius', 2, 0.2, 12), parameter('strength', 'Strength', 42, 0, 100),
  ], (input, out, _frame, p) => {
    copy(input, out); out.save(); out.globalCompositeOperation = 'source-over';
    out.globalAlpha = value(p, 'strength', 42) / 100; out.filter = 'blur(' + value(p, 'radius', 2) + 'px)';
    out.drawImage(input, 0, 0, out.canvas.width, out.canvas.height); out.restore();
  }),
  effect('detail-sharpen', 'Detail Sharpen', 'Blur & Sharpen', 'High-frequency crispness control for footage and graphics.', [
    parameter('amount', 'Amount', 35, 0, 150), parameter('radius', 'Radius', 2, 0, 12),
    parameter('threshold', 'Threshold', 8, 0, 60),
  ], (input, out, _frame, p) => {
    copy(input, out); out.save(); out.globalCompositeOperation = 'soft-light';
    out.globalAlpha = value(p, 'amount', 35) / 170; out.filter = 'contrast(' + (100 + value(p, 'amount', 35)) + '%) blur(' + value(p, 'radius', 2) / 2 + 'px)';
    out.drawImage(input, 0, 0, out.canvas.width, out.canvas.height); out.restore();
  }),
];

const glitchEffects: EffectPluginEffect[] = [
  effect('rgb-separation-pro', 'RGB Separation Pro', 'Channel', 'Independent RGB offset feel with animated channel displacement.', [
    parameter('distance', 'Distance', 10, 0, 60), parameter('angle', 'Angle', 0, -180, 180),
    parameter('mix', 'Mix', 55, 0, 100),
  ], (input, out, frame, p) => {
    copy(input, out); const d = value(p, 'distance', 10), a = value(p, 'angle', 0) * Math.PI / 180;
    out.save(); out.globalCompositeOperation = 'screen'; out.globalAlpha = value(p, 'mix', 55) / 180;
    out.drawImage(input, Math.cos(a) * d, Math.sin(a) * d, frame.width, frame.height);
    out.drawImage(input, -Math.cos(a) * d, -Math.sin(a) * d, frame.width, frame.height); out.restore();
  }),
  effect('crt-scanlines', 'CRT Scanlines', 'Stylize', 'Retro display scanlines with spacing, opacity and rolling phase.', [
    parameter('spacing', 'Spacing', 4, 2, 18, 1), parameter('opacity', 'Opacity', 28, 0, 100),
    parameter('roll', 'Roll Speed', 0.8, 0, 6),
  ], (input, out, frame, p) => {
    copy(input, out); out.save(); out.globalCompositeOperation = 'multiply';
    out.fillStyle = 'rgba(0,0,0,' + value(p, 'opacity', 28) / 100 + ')';
    const step = Math.max(2, Math.round(value(p, 'spacing', 4)));
    for (let y = Math.floor((frame.time * value(p, 'roll', 0.8) * 30) % step); y < frame.height; y += step) out.fillRect(0, y, frame.width, 1);
    out.restore();
  }),
  effect('block-corruption', 'Block Corruption', 'Distort', 'Digital block displacement and compression-style image corruption.', [
    parameter('amount', 'Amount', 38, 0, 100), parameter('blocksize', 'Block Size', 24, 4, 120),
    parameter('frequency', 'Frequency', 5, 0, 30),
  ], (input, out, frame, p) => {
    copy(input, out); const size = Math.max(4, value(p, 'blocksize', 24)), count = Math.round(value(p, 'amount', 38) / 4);
    const tick = Math.floor(frame.time * value(p, 'frequency', 5));
    for (let i = 0; i < count; i++) {
      const x = hash(i, 5, tick) * Math.max(1, frame.width - size), y = hash(i, 9, tick) * Math.max(1, frame.height - size);
      const dx = (hash(i, 13, tick) - 0.5) * size * 2;
      out.drawImage(input, x, y, size, size, x + dx, y, size, size);
    }
  }),
  effect('signal-tear', 'Signal Tear', 'Distort', 'Horizontal signal tears, offset bands and animated interference.', [
    parameter('amount', 'Amount', 35, 0, 100), parameter('bands', 'Bands', 7, 1, 30, 1),
    parameter('speed', 'Speed', 4, 0, 20),
  ], (input, out, frame, p) => {
    copy(input, out); const count = Math.round(value(p, 'bands', 7)), h = frame.height / Math.max(1, count);
    for (let i = 0; i < count; i++) {
      const y = hash(i, 6, Math.floor(frame.time * value(p, 'speed', 4))) * frame.height;
      const dx = (hash(i, 11, Math.floor(frame.time * value(p, 'speed', 4))) - 0.5) * value(p, 'amount', 35) * 2;
      out.drawImage(input, 0, y, frame.width, h * 0.45, dx, y, frame.width, h * 0.45);
    }
  }),
  effect('kaleidoscope-mirror', 'Kaleidoscope Mirror', 'Stylize', 'Multi-facet mirrored image repeat for abstract motion design.', [
    parameter('segments', 'Segments', 6, 2, 16, 1), parameter('rotation', 'Rotation', 0, -180, 180),
    parameter('scale', 'Scale', 100, 30, 180),
  ], (input, out, frame, p) => {
    copy(input, out);
    const n = Math.max(2, Math.round(value(p, 'segments', 6))), scale = value(p, 'scale', 100) / 100;
    out.save(); out.globalAlpha = 0.55; out.translate(frame.width / 2, frame.height / 2);
    for (let i = 0; i < n; i++) {
      out.save(); out.rotate(i * Math.PI * 2 / n + value(p, 'rotation', 0) * Math.PI / 180);
      if (i % 2) out.scale(-1, 1);
      out.scale(scale, scale); out.drawImage(input, -frame.width / 2, -frame.height / 2, frame.width, frame.height); out.restore();
    }
    out.restore();
  }),
  effect('comic-halftone', 'Comic Halftone', 'Stylize', 'Comic-book dot-screen texture with adjustable angle and cell size.', [
    parameter('size', 'Dot Size', 5, 2, 18, 1), parameter('strength', 'Strength', 48, 0, 100),
    parameter('angle', 'Angle', 25, -180, 180),
  ], (input, out, frame, p) => {
    copy(input, out); out.save(); out.globalCompositeOperation = 'multiply';
    out.globalAlpha = value(p, 'strength', 48) / 100; out.translate(frame.width / 2, frame.height / 2);
    out.rotate(value(p, 'angle', 25) * Math.PI / 180);
    const size = Math.max(2, value(p, 'size', 5));
    out.fillStyle = '#111111';
    for (let y = -frame.height; y < frame.height; y += size * 2) {
      for (let x = -frame.width; x < frame.width; x += size * 2) {
        out.beginPath(); out.arc(x, y, size * 0.42, 0, Math.PI * 2); out.fill();
      }
    }
    out.restore();
  }),
  effect('edge-drawing', 'Edge Drawing', 'Stylize', 'Monochrome line-art conversion with adjustable edge emphasis.', [
    parameter('levels', 'Edge Levels', 6, 2, 16, 1), parameter('contrast', 'Contrast', 145, 50, 250),
    parameter('invert', 'Invert', 0, 0, 1, 1),
  ], (input, out, frame, p) => {
    pixelEffect(input, out, Math.round(value(p, 'levels', 6)), 'edge', frame);
    out.save(); out.globalAlpha = value(p, 'contrast', 145) / 400;
    out.filter = 'contrast(' + value(p, 'contrast', 145) + '%)';
    out.drawImage(out.canvas, 0, 0); out.filter = 'none';
    if (value(p, 'invert', 0) > 0.5) { out.globalCompositeOperation = 'difference'; out.fillStyle = '#ffffff'; out.fillRect(0, 0, out.canvas.width, out.canvas.height); }
    out.restore();
  }),
  effect('neon-flicker', 'Neon Flicker', 'Stylize', 'Pulsing neon bloom with randomised animated intensity.', [
    parameter('intensity', 'Intensity', 70, 0, 200), parameter('radius', 'Radius', 12, 1, 80),
    parameter('frequency', 'Frequency', 2, 0, 20),
  ], (input, out, frame, p) => {
    copy(input, out); const pulse = 0.7 + 0.3 * Math.sin(frame.time * value(p, 'frequency', 2) * Math.PI * 2);
    out.save(); out.globalCompositeOperation = 'screen'; out.globalAlpha = value(p, 'intensity', 70) / 100 * pulse;
    out.filter = 'blur(' + value(p, 'radius', 12) + 'px) saturate(180%)'; out.drawImage(input, 0, 0); out.restore();
  }),
  effect('posterize-color', 'Color Posterize', 'Stylize', 'Color-channel quantisation for graphic, print and animation looks.', [
    parameter('levels', 'Levels', 6, 2, 32, 1), parameter('saturation', 'Saturation', 110, 0, 200),
  ], (input, out, frame, p) => {
    pixelEffect(input, out, Math.round(value(p, 'levels', 6)), 'posterize', frame);
    out.save(); out.filter = 'saturate(' + value(p, 'saturation', 110) + '%)';
    const c = document.createElement('canvas'); c.width = out.canvas.width; c.height = out.canvas.height;
    c.getContext('2d')?.drawImage(out.canvas, 0, 0); out.clearRect(0, 0, out.canvas.width, out.canvas.height);
    if (c.width) out.drawImage(c, 0, 0); out.restore();
  }),
  effect('pixel-mosaic', 'Pixel Mosaic', 'Stylize', 'Pixel-art mosaic with adjustable tile size and edge preservation.', [
    parameter('cell', 'Cell Size', 8, 2, 48, 1), parameter('blend', 'Blend', 100, 0, 100),
  ], (input, out, frame, p) => {
    const size = Math.max(2, Math.round(value(p, 'cell', 8)));
    const small = document.createElement('canvas'); small.width = Math.max(1, Math.ceil(frame.width / size)); small.height = Math.max(1, Math.ceil(frame.height / size));
    const ctx = small.getContext('2d'); if (!ctx) { copy(input, out); return; }
    ctx.drawImage(input, 0, 0, small.width, small.height); out.save(); out.imageSmoothingEnabled = false;
    out.globalAlpha = value(p, 'blend', 100) / 100; out.drawImage(small, 0, 0, frame.width, frame.height); out.restore();
  }),
];

const particleEffects: EffectPluginEffect[] = [
  effect('starfield-generator', 'Starfield Generator', 'Generate', 'Layered procedural stars and subtle animated parallax twinkle.', [
    parameter('count', 'Star Count', 180, 10, 600, 1), parameter('size', 'Size', 2, 0.5, 8),
    parameter('twinkle', 'Twinkle', 55, 0, 100), parameter('speed', 'Drift Speed', 10, 0, 100),
  ], (input, out, frame, p) => {
    copy(input, out); out.save(); out.globalCompositeOperation = 'screen';
    const count = Math.round(value(p, 'count', 180));
    for (let i = 0; i < count; i++) {
      const x = (hash(i, 1, 0) * frame.width + frame.time * value(p, 'speed', 10) * (0.05 + hash(i, 2, 0))) % frame.width;
      const y = hash(i, 3, 0) * frame.height, twinkle = 0.35 + 0.65 * Math.abs(Math.sin(frame.time * (0.5 + hash(i, 4, 0) * 3) + i));
      out.globalAlpha = twinkle * value(p, 'twinkle', 55) / 100 + 0.2; out.fillStyle = '#EAF4FF';
      const s = value(p, 'size', 2) * (0.3 + hash(i, 5, 0) * 0.9);
      out.fillRect(x, y, s, s);
    }
    out.restore();
  }),
  effect('spark-particles', 'Spark Particles', 'Simulation', 'Glowing procedural sparks with upward drift and particle trails.', [
    parameter('count', 'Count', 70, 5, 300, 1), parameter('speed', 'Speed', 45, 0, 100),
    parameter('size', 'Size', 3, 1, 12), parameter('glow', 'Glow', 55, 0, 100),
  ], (input, out, frame, p) => {
    copy(input, out); out.save(); out.globalCompositeOperation = 'lighter';
    for (let i = 0; i < Math.round(value(p, 'count', 70)); i++) {
      const t = (frame.time * value(p, 'speed', 45) / 12 + hash(i, 2, 0) * frame.height) % frame.height;
      const x = hash(i, 7, 0) * frame.width + Math.sin(frame.time * 2 + i) * 15;
      const y = frame.height - t, r = value(p, 'size', 3) * (0.3 + hash(i, 8, 0));
      out.globalAlpha = value(p, 'glow', 55) / 100 * (1 - t / frame.height);
      radialOverlay(out, frame, x, y, r * 4, 'rgba(255,180,85,{a})', 0.55);
      out.fillStyle = '#FFDDA0'; out.fillRect(x, y, r, r);
    }
    out.restore();
  }),
  effect('snow-generator', 'Snowfall', 'Simulation', 'Depth-layered falling snow with wind and speed controls.', [
    parameter('count', 'Flakes', 160, 10, 600, 1), parameter('size', 'Size', 3, 0.5, 12),
    parameter('wind', 'Wind', 12, -100, 100), parameter('speed', 'Speed', 45, 0, 120),
  ], (input, out, frame, p) => {
    copy(input, out); out.save(); out.fillStyle = '#F4FAFF';
    for (let i = 0; i < Math.round(value(p, 'count', 160)); i++) {
      const depth = 0.25 + hash(i, 2, 0) * 0.75, y = (hash(i, 3, 0) * frame.height + frame.time * value(p, 'speed', 45) * depth) % frame.height;
      const x = (hash(i, 5, 0) * frame.width + frame.time * value(p, 'wind', 12) * depth * 2 + Math.sin(frame.time + i) * 8) % frame.width;
      out.globalAlpha = 0.25 + depth * 0.65; out.beginPath(); out.arc(x, y, value(p, 'size', 3) * depth, 0, Math.PI * 2); out.fill();
    }
    out.restore();
  }),
  effect('rain-generator', 'Rain Streaks', 'Simulation', 'Animated rain with wind, streak length and intensity controls.', [
    parameter('count', 'Drops', 260, 10, 900, 1), parameter('speed', 'Speed', 90, 10, 300),
    parameter('wind', 'Wind', 15, -100, 100), parameter('length', 'Length', 12, 2, 50),
  ], (input, out, frame, p) => {
    copy(input, out); out.save(); out.strokeStyle = 'rgba(190,215,245,.55)'; out.lineWidth = 1;
    for (let i = 0; i < Math.round(value(p, 'count', 260)); i++) {
      const y = (hash(i, 3, 0) * frame.height + frame.time * value(p, 'speed', 90) * 2) % frame.height;
      const x = (hash(i, 5, 0) * frame.width + frame.time * value(p, 'wind', 15) * 2) % frame.width;
      out.globalAlpha = 0.15 + hash(i, 8, 0) * 0.5; out.beginPath(); out.moveTo(x, y); out.lineTo(x + value(p, 'wind', 15) / 8, y + value(p, 'length', 12)); out.stroke();
    }
    out.restore();
  }),
  effect('dust-particles', 'Floating Dust', 'Simulation', 'Subtle floating dust particles and illuminated atmospheric specks.', [
    parameter('count', 'Count', 95, 5, 400, 1), parameter('size', 'Size', 2, 0.5, 10),
    parameter('drift', 'Drift', 22, 0, 100), parameter('opacity', 'Opacity', 40, 0, 100),
  ], (input, out, frame, p) => {
    copy(input, out); out.save(); out.fillStyle = '#FFEFD1';
    for (let i = 0; i < Math.round(value(p, 'count', 95)); i++) {
      const x = (hash(i, 2, 0) * frame.width + Math.sin(frame.time * 0.5 + i) * value(p, 'drift', 22)) % frame.width;
      const y = (hash(i, 4, 0) * frame.height + Math.cos(frame.time * 0.4 + i * 1.7) * value(p, 'drift', 22)) % frame.height;
      out.globalAlpha = value(p, 'opacity', 40) / 100 * (0.2 + hash(i, 7, 0) * 0.8);
      out.beginPath(); out.arc(x, y, value(p, 'size', 2) * hash(i, 9, 0), 0, Math.PI * 2); out.fill();
    }
    out.restore();
  }),
  effect('energy-rings', 'Energy Rings', 'Generate', 'Animated concentric energy rings with pulse, glow and speed controls.', [
    parameter('count', 'Rings', 7, 1, 24, 1), parameter('radius', 'Radius', 30, 5, 100),
    parameter('speed', 'Speed', 30, 0, 100), parameter('opacity', 'Opacity', 48, 0, 100),
  ], (input, out, frame, p) => {
    copy(input, out); out.save(); out.globalCompositeOperation = 'screen'; out.strokeStyle = '#76CFFF';
    const count = Math.round(value(p, 'count', 7)), maxR = Math.max(frame.width, frame.height) * value(p, 'radius', 30) / 100;
    for (let i = 0; i < count; i++) {
      const pulse = ((frame.time * value(p, 'speed', 30) / 100 + i / count) % 1);
      out.globalAlpha = value(p, 'opacity', 48) / 100 * (1 - pulse);
      out.lineWidth = 1 + (1 - pulse) * 3; out.beginPath();
      out.ellipse(frame.width / 2, frame.height / 2, maxR * pulse, maxR * pulse * 0.64, 0, 0, Math.PI * 2); out.stroke();
    }
    out.restore();
  }),
  effect('radial-tech-grid', 'Radial Tech Grid', 'Generate', 'A perspective radial grid overlay for HUD and sci-fi graphics.', [
    parameter('spacing', 'Spacing', 34, 8, 100), parameter('opacity', 'Opacity', 42, 0, 100),
    parameter('rotation', 'Rotation', 0, -180, 180), parameter('horizon', 'Horizon', 55, 0, 100),
  ], (input, out, frame, p) => {
    copy(input, out); out.save(); out.globalCompositeOperation = 'screen'; out.globalAlpha = value(p, 'opacity', 42) / 100;
    out.strokeStyle = '#46B9F4'; out.lineWidth = 1; out.translate(frame.width / 2, frame.height * value(p, 'horizon', 55) / 100);
    out.rotate(value(p, 'rotation', 0) * Math.PI / 180);
    const spacing = value(p, 'spacing', 34);
    for (let i = -12; i <= 12; i++) { out.beginPath(); out.moveTo(i * spacing, 0); out.lineTo(i * spacing * 5, frame.height); out.stroke(); }
    for (let i = 1; i <= 12; i++) { const y = i * i * spacing / 7; out.beginPath(); out.moveTo(-frame.width, y); out.lineTo(frame.width, y); out.stroke(); }
    out.restore();
  }),
  effect('gradient-ramp', 'Gradient Ramp', 'Generate', 'Two-point colour ramp overlay with animated angle and blend strength.', [
    parameter('angle', 'Angle', 0, -180, 180), parameter('opacity', 'Opacity', 38, 0, 100),
    parameter('scale', 'Scale', 100, 10, 200), parameter('shift', 'Shift', 0, -100, 100),
  ], (input, out, frame, p) => {
    copy(input, out); const a = value(p, 'angle', 0) * Math.PI / 180, s = frame.width * value(p, 'scale', 100) / 100;
    const cx = frame.width / 2 + Math.cos(a) * value(p, 'shift', 0) * 2, cy = frame.height / 2 + Math.sin(a) * value(p, 'shift', 0) * 2;
    const g = out.createLinearGradient(cx - Math.cos(a) * s / 2, cy - Math.sin(a) * s / 2, cx + Math.cos(a) * s / 2, cy + Math.sin(a) * s / 2);
    g.addColorStop(0, 'rgba(20,90,220,.55)'); g.addColorStop(0.5, 'rgba(120,70,220,.18)'); g.addColorStop(1, 'rgba(255,160,70,.55)');
    out.save(); out.globalCompositeOperation = 'overlay'; out.globalAlpha = value(p, 'opacity', 38) / 100; out.fillStyle = g; out.fillRect(0, 0, frame.width, frame.height); out.restore();
  }),
];

const matteColorEffects: EffectPluginEffect[] = [
  effect('green-spill-suppressor', 'Green Spill Suppressor', 'Keying', 'Reduces green-screen spill in semi-transparent and edge pixels.', [
    parameter('amount', 'Amount', 55, 0, 100), parameter('threshold', 'Threshold', 18, 0, 100),
    parameter('despill', 'Despill Hue', 0, -100, 100),
  ], (input, out, frame, p) => {
    const amount = value(p, 'amount', 55) / 100, threshold = value(p, 'threshold', 18);
    processPixels(input, out, (r, g, b, a) => {
      const excess = Math.max(0, g - Math.max(r, b) - threshold);
      const reduction = excess * amount;
      return [r + reduction * 0.12, g - reduction, b + reduction * value(p, 'despill', 0) / 300, a];
    }, frame);
  }),
  effect('luma-alpha', 'Luma to Alpha', 'Matte', 'Converts image luminance into layer transparency for matte workflows.', [
    parameter('contrast', 'Contrast', 100, 0, 300), parameter('bias', 'Bias', 0, -100, 100),
    parameter('invert', 'Invert', 0, 0, 1, 1),
  ], (input, out, frame, p) => {
    processPixels(input, out, (r, g, b, a) => {
      let l = (r * 0.2126 + g * 0.7152 + b * 0.0722 - 127.5) * value(p, 'contrast', 100) / 100 + 127.5 + value(p, 'bias', 0) * 2.55;
      if (value(p, 'invert', 0) > 0.5) l = 255 - l;
      return [r, g, b, a * unit(l / 255)];
    }, frame);
  }),
  effect('edge-preserve', 'Edge Preserve', 'Matte', 'Detail-preserving edge contrast for alpha, key and compositing workflows.', [
    parameter('strength', 'Strength', 55, 0, 150), parameter('radius', 'Radius', 2, 1, 12),
    parameter('threshold', 'Threshold', 20, 0, 100),
  ], (input, out, _frame, p) => {
    copy(input, out); out.save(); out.globalCompositeOperation = 'overlay';
    out.globalAlpha = value(p, 'strength', 55) / 150;
    out.filter = 'contrast(' + (100 + value(p, 'strength', 55)) + '%)'; out.drawImage(input, 0, 0, out.canvas.width, out.canvas.height); out.restore();
  }),
  effect('film-deband', 'Film Deband', 'Noise & Grain', 'Subtle dither texture to soften visible tonal banding in gradients.', [
    parameter('amount', 'Amount', 14, 0, 50), parameter('size', 'Size', 1, 1, 4, 1),
  ], (input, out, frame, p) => {
    processPixels(input, out, (r, g, b, a, x, y) => {
      const noise = (hash(Math.floor(x / value(p, 'size', 1)), Math.floor(y / value(p, 'size', 1)), Math.floor(frame.time * 12)) - 0.5) * value(p, 'amount', 14);
      return [r + noise, g + noise, b + noise, a];
    }, frame);
  }),
  effect('chroma-neutralizer', 'Chroma Neutralizer', 'Color Correction', 'Controls chroma energy and neutralizes unwanted colour casts.', [
    parameter('saturation', 'Saturation', 75, 0, 150), parameter('warmth', 'Warmth', 0, -100, 100),
    parameter('tint', 'Tint', 0, -100, 100),
  ], (input, out, frame, p) => {
    const sat = value(p, 'saturation', 75) / 100, warm = value(p, 'warmth', 0), tint = value(p, 'tint', 0);
    processPixels(input, out, (r, g, b, a) => {
      const l = r * 0.2126 + g * 0.7152 + b * 0.0722;
      return [l + (r - l) * sat + warm * 0.45, l + (g - l) * sat + tint * 0.45, l + (b - l) * sat - warm * 0.45, a];
    }, frame);
  }),
  effect('shadow-highlight-recover', 'Shadow / Highlight Recovery', 'Color Correction', 'Lifts shadow detail and gently compresses highlights with separate controls.', [
    parameter('shadows', 'Shadows', 22, -100, 100), parameter('highlights', 'Highlights', -18, -100, 100),
    parameter('midtone', 'Midtone Contrast', 0, -100, 100),
  ], (input, out, frame, p) => {
    processPixels(input, out, (r, g, b, a) => {
      const l = (r * 0.2126 + g * 0.7152 + b * 0.0722) / 255;
      const shadow = value(p, 'shadows', 22) * (1 - l) * (1 - l) * 1.25;
      const highlight = value(p, 'highlights', -18) * l * l * 1.25;
      const contrast = (l - 0.5) * value(p, 'midtone', 0) * 0.01;
      const delta = shadow + highlight - contrast * 100;
      return [r + delta, g + delta, b + delta, a];
    }, frame);
  }),
];

registerEffectPlugin({
  id: 'kinetix-optics-pro', name: 'Kinetix Optics Pro', version: '1.0.0', author: 'NTech',
  description: 'Lens, bloom, anamorphic and composite lighting effects.', effects: opticsEffects,
});
registerEffectPlugin({
  id: 'kinetix-camera-fx', name: 'Kinetix Camera FX', version: '1.0.0', author: 'NTech',
  description: 'Camera movement, lens distortion and optical motion effects.', effects: cameraEffects,
});
registerEffectPlugin({
  id: 'kinetix-film-lab', name: 'Kinetix Film Lab', version: '1.0.0', author: 'NTech',
  description: 'Film grain, gate, emulsion, restoration and print finishing.', effects: filmEffects,
});
registerEffectPlugin({
  id: 'kinetix-glitch-lab', name: 'Kinetix Glitch Lab', version: '1.0.0', author: 'NTech',
  description: 'Digital interference, stylized image processing and graphic looks.', effects: glitchEffects,
});
registerEffectPlugin({
  id: 'kinetix-particle-studio', name: 'Kinetix Particle Studio', version: '1.0.0', author: 'NTech',
  description: 'Procedural stars, particles, atmospheric overlays and design generators.', effects: particleEffects,
});
registerEffectPlugin({
  id: 'kinetix-matte-color', name: 'Kinetix Matte & Color', version: '1.0.0', author: 'NTech',
  description: 'Keying support, alpha workflows and finishing colour processors.', effects: matteColorEffects,
});

export const ADVANCED_EFFECT_SUITE_COUNTS = {
  'kinetix-optics-pro': opticsEffects.length,
  'kinetix-camera-fx': cameraEffects.length,
  'kinetix-film-lab': filmEffects.length,
  'kinetix-glitch-lab': glitchEffects.length,
  'kinetix-particle-studio': particleEffects.length,
  'kinetix-matte-color': matteColorEffects.length,
} as const;
