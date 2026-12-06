import { registerEffectPlugin, type EffectPluginEffect, type EffectPluginFrame, type EffectPluginParameter } from './effectPlugins';

type Params = Readonly<Record<string, number>>;
type Pixel = [number, number, number, number];
type PixelPass = (r: number, g: number, b: number, a: number, x: number, y: number, source: Uint8ClampedArray, width: number, height: number) => Pixel;
const clamp = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, Number.isFinite(v) ? v : min));
const p = (v: Params, key: string, fallback = 0): number => Number.isFinite(v[key]) ? v[key] : fallback;
const unit = (v: number): number => clamp(v, 0, 1);
const smooth = (a: number, b: number, x: number): number => { const t = unit((x - a) / Math.max(0.0001, b - a)); return t * t * (3 - 2 * t); };
const hash = (x: number, y: number, seed = 0): number => { const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123; return n - Math.floor(n); };
function param(id: string, label: string, value: number, min: number, max: number, step = 0.1): EffectPluginParameter {
  return { id, label, defaultValue: value, min, max, step };
}
function fx(id: string, name: string, category: EffectPluginEffect['category'], description: string, parameters: EffectPluginParameter[], render: EffectPluginEffect['render']): EffectPluginEffect {
  return { id, name, category, description, parameters, render };
}
function copy(input: HTMLCanvasElement, out: CanvasRenderingContext2D): void {
  out.drawImage(input, 0, 0, out.canvas.width, out.canvas.height);
}
function pixels(input: HTMLCanvasElement, out: CanvasRenderingContext2D, pass: PixelPass, maxEdge = 720): void {
  try {
    const scale = Math.min(1, maxEdge / Math.max(1, input.width, input.height));
    const w = Math.max(1, Math.round(input.width * scale)), h = Math.max(1, Math.round(input.height * scale));
    const sample = document.createElement('canvas'); sample.width = w; sample.height = h;
    const ctx = sample.getContext('2d', { willReadFrequently: true });
    if (!ctx) { copy(input, out); return; }
    ctx.drawImage(input, 0, 0, w, h);
    const image = ctx.getImageData(0, 0, w, h), src = new Uint8ClampedArray(image.data);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const result = pass(src[i], src[i + 1], src[i + 2], src[i + 3], x, y, src, w, h);
      image.data[i] = clamp(result[0], 0, 255);
      image.data[i + 1] = clamp(result[1], 0, 255);
      image.data[i + 2] = clamp(result[2], 0, 255);
      image.data[i + 3] = clamp(result[3], 0, 255);
    }
    ctx.putImageData(image, 0, 0);
    out.drawImage(sample, 0, 0, out.canvas.width, out.canvas.height);
  } catch { copy(input, out); }
}
function warp(input: HTMLCanvasElement, out: CanvasRenderingContext2D, map: (x: number, y: number, w: number, h: number, t: number) => [number, number], time: number): void {
  pixels(input, out, (_r, _g, _b, _a, x, y, src, w, h) => {
    const [sx, sy] = map(x, y, w, h, time);
    const ix = Math.round(clamp(sx, 0, w - 1)), iy = Math.round(clamp(sy, 0, h - 1)), i = (iy * w + ix) * 4;
    return [src[i], src[i + 1], src[i + 2], src[i + 3]];
  });
}
function luma(r: number, g: number, b: number): number { return r * 0.2126 + g * 0.7152 + b * 0.0722; }
function channelSample(r: number, g: number, b: number, a: number, channel: number): number {
  switch (Math.round(clamp(channel, 0, 4))) {
    case 1: return r;
    case 2: return g;
    case 3: return b;
    case 4: return a;
    default: return luma(r, g, b);
  }
}
function colourDistance(r: number, g: number, b: number, tr: number, tg: number, tb: number): number {
  return Math.sqrt((r - tr) ** 2 + (g - tg) ** 2 + (b - tb) ** 2);
}
function radialMask(x: number, y: number, w: number, h: number, cx: number, cy: number, radius: number, feather: number): number {
  const d = Math.hypot((x / Math.max(1, w - 1) - cx) * w / Math.max(w, h), (y / Math.max(1, h - 1) - cy) * h / Math.max(w, h));
  return 1 - smooth(radius, radius + Math.max(0.001, feather), d);
}
function overlayEffect(id: string, name: string, description: string, parameters: EffectPluginParameter[], draw: (out: CanvasRenderingContext2D, frame: EffectPluginFrame, v: Params) => void, category: EffectPluginEffect['category'] = 'Generate'): EffectPluginEffect {
  return fx(id, name, category, description, parameters, (input, out, frame, v) => { copy(input, out); draw(out, frame, v); });
}

const depthEffects: EffectPluginEffect[] = [
  fx('3d-channel-extract', '3D Channel Extract', '3D Channel', 'Extract a depth, object-ID or auxiliary render channel into a normalized diagnostic pass.', [
    param('channel', 'Channel (0=R, 1=G, 2=B, 3=A)', 0, 0, 3, 1), param('invert', 'Invert', 0, 0, 1, 1), param('contrast', 'Contrast', 100, 0, 300),
  ], (input, out, _f, v) => pixels(input, out, (r, g, b, a) => {
    let c = [r, g, b, a][Math.round(p(v, 'channel', 0))] ?? r;
    c = (c - 127.5) * p(v, 'contrast', 100) / 100 + 127.5;
    if (p(v, 'invert') > 0.5) c = 255 - c;
    return [c, c, c, 255];
  })),
  fx('depth-matte', 'Depth Matte', '3D Channel', 'Build a depth-range alpha matte from luminance or a selected RGBA channel, with independently adjustable soft edges.', [
    param('near', 'Near Depth', 28, 0, 100), param('far', 'Far Depth', 72, 0, 100),
    param('feather', 'Edge Feather', 12, 0, 50), param('invert', 'Invert', 0, 0, 1, 1),
    param('channel', 'Depth Source (0=Y, 1=R, 2=G, 3=B, 4=A)', 0, 0, 4, 1),
  ], (input, out, _f, v) => {
    const near = Math.min(p(v, 'near', 28), p(v, 'far', 72));
    const far = Math.max(p(v, 'near', 28), p(v, 'far', 72));
    const feather = Math.max(0.01, p(v, 'feather', 12));
    pixels(input, out, (r, g, b, a) => {
      const depth = channelSample(r, g, b, a, p(v, 'channel', 0)) / 2.55;
      const nearEdge = smooth(near - feather, near + feather, depth);
      const farEdge = 1 - smooth(far - feather, far + feather, depth);
      let matte = nearEdge * farEdge;
      if (p(v, 'invert') > 0.5) matte = 1 - matte;
      return [255, 255, 255, a * matte];
    });
  }),
  fx('extractor', 'ExtractoR', '3D Channel', 'Extract arbitrary RGBA channels from multipass-style encoded imagery with remap and gain.', [
    param('red', 'Red Channel', 0, 0, 3, 1), param('green', 'Green Channel', 1, 0, 3, 1), param('blue', 'Blue Channel', 2, 0, 3, 1),
    param('gain', 'Gain', 100, 0, 400), param('gamma', 'Gamma', 1, 0.2, 3, 0.01),
  ], (input, out, _f, v) => pixels(input, out, (r, g, b, a) => {
    const channels = [r, g, b, a], gain = p(v, 'gain', 100) / 100, gamma = Math.max(0.2, p(v, 'gamma', 1));
    const selected = [0, 1, 2].map((i) => Math.round(p(v, ['red', 'green', 'blue'][i], i)));
    return [
      Math.pow(unit(channels[selected[0]] / 255) * gain, 1 / gamma) * 255,
      Math.pow(unit(channels[selected[1]] / 255) * gain, 1 / gamma) * 255,
      Math.pow(unit(channels[selected[2]] / 255) * gain, 1 / gamma) * 255,
      a,
    ];
  })),
  fx('id-matte', 'ID Matte / IDentifier', '3D Channel', 'Select an encoded object or material ID colour and create a tolerance-controlled matte.', [
    param('red', 'Target Red', 255, 0, 255, 1), param('green', 'Target Green', 0, 0, 255, 1), param('blue', 'Target Blue', 255, 0, 255, 1),
    param('tolerance', 'Tolerance', 24, 0, 180), param('softness', 'Softness', 12, 0, 100), param('invert', 'Invert', 0, 0, 1, 1),
  ], (input, out, _f, v) => pixels(input, out, (r, g, b, a) => {
    const d = colourDistance(r, g, b, p(v, 'red', 255), p(v, 'green'), p(v, 'blue', 255));
    let m = smooth(p(v, 'tolerance', 24), p(v, 'tolerance', 24) + p(v, 'softness', 12), d);
    if (p(v, 'invert') > 0.5) m = 1 - m;
    return [r, g, b, a * m];
  })),
  fx('depth-of-field', 'Depth of Field', '3D Channel', 'Per-pixel depth-map defocus using luminance or a selected RGBA channel; bright out-of-focus details receive an extra soft bokeh blend.', [
    param('focus', 'Focus Depth', 50, 0, 100), param('range', 'Focus Range', 18, 1, 70),
    param('blur', 'Maximum Blur', 16, 0, 60), param('bokeh', 'Bokeh Highlight Blend', 22, 0, 100),
    param('channel', 'Depth Source (0=Y, 1=R, 2=G, 3=B, 4=A)', 0, 0, 4, 1),
    param('invert', 'Invert Depth', 0, 0, 1, 1),
  ], (input, out, frame, v) => {
    try {
      // Keep pixel work bounded on CPU while preserving full-resolution output.
      const maxEdge = frame.quality === 'preview' ? 720 : 960;
      const scale = Math.min(1, maxEdge / Math.max(1, input.width, input.height));
      const width = Math.max(1, Math.round(input.width * scale));
      const height = Math.max(1, Math.round(input.height * scale));
      const source = document.createElement('canvas');
      source.width = width;
      source.height = height;
      const sourceContext = source.getContext('2d', { willReadFrequently: true });
      if (!sourceContext) { copy(input, out); return; }
      sourceContext.imageSmoothingEnabled = true;
      sourceContext.drawImage(input, 0, 0, width, height);

      const blurred = document.createElement('canvas');
      blurred.width = width;
      blurred.height = height;
      const blurredContext = blurred.getContext('2d', { willReadFrequently: true });
      if (!blurredContext) { copy(input, out); return; }
      const radius = Math.max(0, p(v, 'blur', 16) * scale);
      blurredContext.save();
      blurredContext.filter = radius > 0 ? 'blur(' + radius + 'px)' : 'none';
      blurredContext.drawImage(source, 0, 0);
      blurredContext.restore();

      const image = sourceContext.getImageData(0, 0, width, height);
      const softImage = blurredContext.getImageData(0, 0, width, height);
      const focus = p(v, 'focus', 50);
      const halfRange = Math.max(0.5, p(v, 'range', 18) * 0.5);
      const bokeh = p(v, 'bokeh', 22) / 100;
      const invert = p(v, 'invert') > 0.5;
      const data = image.data;
      const soft = softImage.data;

      for (let i = 0; i < data.length; i += 4) {
        const red = data[i], green = data[i + 1], blue = data[i + 2];
        let depth = channelSample(red, green, blue, data[i + 3], p(v, 'channel', 0)) / 2.55;
        if (invert) depth = 100 - depth;
        const distance = Math.abs(depth - focus);
        const defocus = smooth(halfRange, Math.max(halfRange + 0.5, 50), distance);
        const highlight = smooth(180, 245, luma(red, green, blue));
        const blend = Math.min(1, defocus * (1 + bokeh * highlight * 0.2));
        data[i] = red + (soft[i] - red) * blend;
        data[i + 1] = green + (soft[i + 1] - green) * blend;
        data[i + 2] = blue + (soft[i + 2] - blue) * blend;
      }

      sourceContext.putImageData(image, 0, 0);
      out.drawImage(source, 0, 0, out.canvas.width, out.canvas.height);
    } catch {
      copy(input, out);
    }
  }),
];

const blurEffects: EffectPluginEffect[] = [
  fx('bilateral-blur', 'Bilateral Blur', 'Blur & Sharpen', 'Edge-preserving blur using spatial and colour-distance weights.', [
    param('radius', 'Radius', 2, 1, 8, 1), param('range', 'Edge Preserve', 32, 1, 100),
  ], (input, out, _f, v) => pixels(input, out, (r, g, b, a, x, y, src, w, h) => {
    const radius = Math.round(p(v, 'radius', 2)), range = p(v, 'range', 32) * 2.55;
    let rr = 0, gg = 0, bb = 0, weight = 0;
    for (let oy = -radius; oy <= radius; oy++) for (let ox = -radius; ox <= radius; ox++) {
      const sx = clamp(x + ox, 0, w - 1), sy = clamp(y + oy, 0, h - 1), i = (sy * w + sx) * 4;
      const distance = colourDistance(r, g, b, src[i], src[i + 1], src[i + 2]);
      const sw = Math.exp(-(ox * ox + oy * oy) / Math.max(1, radius * radius * 2));
      const cw = Math.exp(-(distance * distance) / Math.max(1, range * range));
      const ww = sw * cw; rr += src[i] * ww; gg += src[i + 1] * ww; bb += src[i + 2] * ww; weight += ww;
    }
    return [rr / Math.max(0.001, weight), gg / Math.max(0.001, weight), bb / Math.max(0.001, weight), a];
  }, 540)),
  fx('camera-lens-blur', 'Camera Lens Blur', 'Blur & Sharpen', 'Lens-style defocus with adjustable iris softness and highlight bokeh.', [
    param('radius', 'Blur Radius', 14, 0, 70), param('iris', 'Iris Blades', 8, 3, 12, 1), param('bokeh', 'Bokeh Highlights', 38, 0, 100),
  ], (input, out, frame, v) => {
    copy(input, out); const r = p(v, 'radius', 14);
    out.save(); out.filter = 'blur(' + r + 'px)'; out.globalAlpha = 0.75; out.drawImage(input, 0, 0, frame.width, frame.height); out.restore();
    out.save(); out.globalCompositeOperation = 'screen'; out.globalAlpha = p(v, 'bokeh', 38) / 240;
    for (let i = 0; i < 34; i++) {
      const x = hash(i, 3) * frame.width, y = hash(i, 9) * frame.height, size = 2 + hash(i, 7) * r * 0.55;
      out.strokeStyle = 'rgba(235,245,255,.65)'; out.lineWidth = 1; out.beginPath(); out.arc(x, y, size, 0, Math.PI * 2); out.stroke();
    }
    out.restore();
  }),
  fx('camera-shake-blur', 'Camera Shake Blur', 'Blur & Sharpen', 'Simulated handheld exposure smear with independent shake amplitude and angle.', [
    param('amount', 'Amount', 16, 0, 80), param('angle', 'Angle', 0, -180, 180), param('samples', 'Samples', 6, 2, 16, 1), param('frequency', 'Shake Frequency', 8, 0.1, 30),
  ], (input, out, frame, v) => {
    copy(input, out); const n = Math.round(p(v, 'samples', 6)), a = p(v, 'angle', 0) * Math.PI / 180, dist = p(v, 'amount', 16);
    out.save(); out.globalCompositeOperation = 'screen';
    for (let i = 1; i <= n; i++) { out.globalAlpha = 0.45 / n; const wobble = Math.sin(frame.time * p(v, 'frequency', 8) + i) * dist * 0.25; out.drawImage(input, Math.cos(a) * dist * i / n + wobble, Math.sin(a) * dist * i / n, frame.width, frame.height); }
    out.restore();
  }),
  fx('compound-blur', 'Compound Blur', 'Blur & Sharpen', 'Luminance-driven blur map approximation with an independently adjustable range.', [
    param('radius', 'Radius', 22, 0, 80), param('map', 'Map Source', 0, 0, 2, 1), param('invert', 'Invert Map', 0, 0, 1, 1),
  ], (input, out, frame, v) => {
    copy(input, out); out.save(); out.globalAlpha = 0.78; out.filter = 'blur(' + p(v, 'radius', 22) + 'px)'; out.drawImage(input, 0, 0, frame.width, frame.height); out.restore();
    pixels(input, out, (r, g, b, a, _x, _y) => { const l = luma(r, g, b); const m = p(v, 'invert') > 0.5 ? 255 - l : l; return [r + (m / 255 - 0.5) * 8, g + (m / 255 - 0.5) * 8, b + (m / 255 - 0.5) * 8, a]; });
  }),
  fx('smart-blur', 'Smart Blur', 'Blur & Sharpen', 'Softens low-contrast detail while protecting high-contrast edges.', [
    param('radius', 'Radius', 3, 1, 12, 1), param('threshold', 'Edge Threshold', 18, 0, 100), param('quality', 'Quality', 2, 1, 4, 1),
  ], (input, out, _f, v) => {
    const r = Math.round(p(v, 'radius', 3)), threshold = p(v, 'threshold', 18) * 2.55;
    pixels(input, out, (red, green, blue, alpha, x, y, src, w, h) => {
      const c = luma(red, green, blue); let rr = 0, gg = 0, bb = 0, n = 0;
      for (let oy = -r; oy <= r; oy += Math.max(1, 3 - Math.round(p(v, 'quality', 2)))) for (let ox = -r; ox <= r; ox += Math.max(1, 3 - Math.round(p(v, 'quality', 2)))) {
        const sx = clamp(x + ox, 0, w - 1), sy = clamp(y + oy, 0, h - 1), i = (sy * w + sx) * 4;
        if (Math.abs(luma(src[i], src[i + 1], src[i + 2]) - c) <= threshold) { rr += src[i]; gg += src[i + 1]; bb += src[i + 2]; n++; }
      }
      return n ? [rr / n, gg / n, bb / n, alpha] : [red, green, blue, alpha];
    }, 520);
  }),
  fx('box-blur', 'Box Blur', 'Blur & Sharpen', 'True separable box convolution with repeatable quality passes and alpha support.', [
    param('radius', 'Radius', 8, 0, 40, 0.1), param('iterations', 'Iterations', 2, 1, 6, 1),
  ], (input, out, frame, v) => {
    const scale = Math.min(1, 720 / Math.max(1, input.width, input.height));
    const width = Math.max(1, Math.round(input.width * scale)), height = Math.max(1, Math.round(input.height * scale));
    const sample = document.createElement('canvas'); sample.width = width; sample.height = height;
    const ctx = sample.getContext('2d', { willReadFrequently: true });
    if (!ctx) { copy(input, out); return; }
    ctx.drawImage(input, 0, 0, width, height);
    const image = ctx.getImageData(0, 0, width, height);
    let source = new Uint8ClampedArray(image.data), target = new Uint8ClampedArray(source.length);
    const radius = Math.max(0, Math.min(40, Math.round(p(v, 'radius', 8) * scale)));
    const passes = Math.max(1, Math.min(6, Math.round(p(v, 'iterations', 2))));
    const blurAxis = (horizontal: boolean) => {
      const outer = horizontal ? height : width, inner = horizontal ? width : height;
      const span = radius * 2 + 1;
      for (let line = 0; line < outer; line++) {
        const sums = [0, 0, 0, 0];
        for (let k = -radius; k <= radius; k++) {
          const position = Math.max(0, Math.min(inner - 1, k));
          const offset = (horizontal ? line * width + position : position * width + line) * 4;
          for (let c = 0; c < 4; c++) sums[c] += source[offset + c];
        }
        for (let position = 0; position < inner; position++) {
          const offset = (horizontal ? line * width + position : position * width + line) * 4;
          for (let c = 0; c < 4; c++) target[offset + c] = sums[c] / span;
          const removePosition = Math.max(0, Math.min(inner - 1, position - radius));
          const addPosition = Math.max(0, Math.min(inner - 1, position + radius + 1));
          const removeOffset = (horizontal ? line * width + removePosition : removePosition * width + line) * 4;
          const addOffset = (horizontal ? line * width + addPosition : addPosition * width + line) * 4;
          for (let c = 0; c < 4; c++) sums[c] += source[addOffset + c] - source[removeOffset + c];
        }
      }
      const swap = source; source = target; target = swap;
    };
    for (let pass = 0; pass < passes && radius > 0; pass++) { blurAxis(true); blurAxis(false); }
    image.data.set(source);
    ctx.putImageData(image, 0, 0);
    out.drawImage(sample, 0, 0, frame.width, frame.height);
  }),
  fx('cc-cross-blur', 'CC Cross Blur', 'Blur & Sharpen', 'Cross-axis directional diffusion with independently adjustable angle and sample density.', [
    param('amount', 'Amount', 18, 0, 100), param('angle', 'Angle', 0, -180, 180), param('samples', 'Samples', 8, 2, 32, 1),
  ], (input, out, frame, v) => {
    const amount = p(v, 'amount', 18), count = Math.max(2, Math.min(32, Math.round(p(v, 'samples', 8))));
    if (amount <= 0.01) { copy(input, out); return; }
    const angle = p(v, 'angle', 0) * Math.PI / 180, dx = Math.cos(angle), dy = Math.sin(angle);
    out.clearRect(0, 0, out.canvas.width, out.canvas.height);
    out.save(); out.globalCompositeOperation = 'lighter';
    const weight = 0.5 / (count * 2 + 1);
    for (let axis = 0; axis < 2; axis++) {
      const vx = axis === 0 ? dx : -dy, vy = axis === 0 ? dy : dx;
      for (let i = -count; i <= count; i++) {
        out.globalAlpha = weight;
        out.drawImage(input, vx * amount * i / count, vy * amount * i / count, frame.width, frame.height);
      }
    }
    out.restore();
  }),
  fx('cc-radial-blur', 'CC Radial Blur', 'Blur & Sharpen', 'High-quality centre-based zoom or spin blur with adjustable samples and focal point.', [
    param('amount', 'Amount', 32, -100, 100), param('x', 'Center X', 50, 0, 100), param('y', 'Center Y', 50, 0, 100),
    param('spin', 'Spin Degrees', 0, -180, 180), param('samples', 'Samples', 18, 2, 48, 1),
  ], (input, out, frame, v) => {
    const amount = p(v, 'amount', 32) / 100, spin = p(v, 'spin', 0) * Math.PI / 180;
    const count = Math.max(2, Math.min(48, Math.round(p(v, 'samples', 18))));
    if (Math.abs(amount) < 0.0001 && Math.abs(spin) < 0.0001) { copy(input, out); return; }
    const cx = frame.width * p(v, 'x', 50) / 100, cy = frame.height * p(v, 'y', 50) / 100;
    out.clearRect(0, 0, out.canvas.width, out.canvas.height);
    out.save(); out.globalCompositeOperation = 'lighter';
    for (let i = 0; i <= count; i++) {
      const t = i / count - 0.5;
      const scale = Math.max(0.05, 1 + amount * t);
      out.globalAlpha = 1 / (count + 1);
      out.translate(cx, cy); out.rotate(spin * t); out.scale(scale, scale);
      out.drawImage(input, -cx, -cy, frame.width, frame.height);
      out.setTransform(1, 0, 0, 1, 0, 0);
    }
    out.restore();
  }),
  fx('cc-radial-fast-blur', 'CC Radial Fast Blur', 'Blur & Sharpen', 'Fast GPU-style radial zoom approximation with a fixed low-cost sample pattern.', [
    param('amount', 'Amount', 28, -100, 100), param('x', 'Center X', 50, 0, 100), param('y', 'Center Y', 50, 0, 100),
    param('quality', 'Quality', 1, 1, 3, 1),
  ], (input, out, frame, v) => {
    const amount = p(v, 'amount', 28) / 100, quality = Math.round(p(v, 'quality', 1));
    const count = quality === 1 ? 6 : quality === 2 ? 10 : 14;
    const cx = frame.width * p(v, 'x', 50) / 100, cy = frame.height * p(v, 'y', 50) / 100;
    if (Math.abs(amount) < 0.0001) { copy(input, out); return; }
    out.clearRect(0, 0, out.canvas.width, out.canvas.height);
    out.save(); out.globalCompositeOperation = 'lighter';
    for (let i = 0; i <= count; i++) {
      const t = i / count - 0.5, scale = Math.max(0.08, 1 + amount * t);
      out.globalAlpha = 1 / (count + 1);
      out.translate(cx, cy); out.scale(scale, scale);
      out.drawImage(input, -cx, -cy, frame.width, frame.height);
      out.setTransform(1, 0, 0, 1, 0, 0);
    }
    out.restore();
  }),
  fx('cc-vector-blur', 'CC Vector Blur', 'Blur & Sharpen', 'Smears detail along a luminance, RGB-gradient or procedural vector field with edge-safe sampling.', [
    param('amount', 'Amount', 16, 0, 80), param('map', 'Vector Source (0=Luma, 1=RGB, 2=Procedural)', 0, 0, 2, 1),
    param('contrast', 'Vector Contrast', 100, 0, 300), param('samples', 'Samples', 9, 2, 20, 1),
  ], (input, out, _frame, v) => {
    const amount = p(v, 'amount', 16), map = Math.round(p(v, 'map', 0)), contrast = p(v, 'contrast', 100) / 100;
    const count = Math.max(2, Math.min(20, Math.round(p(v, 'samples', 9))));
    pixels(input, out, (red, green, blue, alpha, x, y, src, w, h) => {
      const at = (px: number, py: number) => (Math.max(0, Math.min(h - 1, py)) * w + Math.max(0, Math.min(w - 1, px))) * 4;
      const left = at(x - 1, y), right = at(x + 1, y), up = at(x, y - 1), down = at(x, y + 1);
      const fieldValue = (i: number) => map === 1 ? (src[i] - src[i + 2]) : luma(src[i], src[i + 1], src[i + 2]);
      const gx = (fieldValue(right) - fieldValue(left)) * contrast / 255;
      const gy = (fieldValue(down) - fieldValue(up)) * contrast / 255;
      let vx = map === 2 ? Math.sin(y * 0.045 + x * 0.018) : gy;
      let vy = map === 2 ? Math.cos(x * 0.04 - y * 0.021) : -gx;
      const magnitude = Math.hypot(vx, vy);
      if (magnitude < 0.008) { vx = 0; vy = 0; }
      else { vx /= magnitude; vy /= magnitude; }
      let rr = 0, gg = 0, bb = 0, aa = 0;
      for (let s = 0; s <= count; s++) {
        const t = s / count - 0.5, sx = Math.max(0, Math.min(w - 1, Math.round(x + vx * amount * t)));
        const sy = Math.max(0, Math.min(h - 1, Math.round(y + vy * amount * t))), i = (sy * w + sx) * 4;
        rr += src[i]; gg += src[i + 1]; bb += src[i + 2]; aa += src[i + 3];
      }
      const n = count + 1;
      return [rr / n, gg / n, bb / n, aa / n];
    }, 540);
  }),
  fx('sharpen-basic', 'Sharpen', 'Blur & Sharpen', 'Classic local-detail sharpening with radius, amount and noise-protection threshold.', [
    param('amount', 'Amount', 40, 0, 200), param('radius', 'Radius', 1, 1, 4, 1), param('threshold', 'Threshold', 0, 0, 80),
  ], (input, out, _f, v) => {
    const amount = p(v, 'amount', 40) / 100, radius = Math.max(1, Math.min(4, Math.round(p(v, 'radius', 1))));
    const threshold = p(v, 'threshold', 0);
    pixels(input, out, (red, green, blue, alpha, x, y, src, w, h) => {
      let rr = 0, gg = 0, bb = 0, n = 0;
      for (let oy = -radius; oy <= radius; oy += radius) for (let ox = -radius; ox <= radius; ox += radius) {
        const sx = Math.max(0, Math.min(w - 1, x + ox)), sy = Math.max(0, Math.min(h - 1, y + oy)), i = (sy * w + sx) * 4;
        rr += src[i]; gg += src[i + 1]; bb += src[i + 2]; n++;
      }
      const sharpen = (source: number, blurred: number) => Math.abs(source - blurred) < threshold ? source : source + (source - blurred) * amount;
      return [sharpen(red, rr / n), sharpen(green, gg / n), sharpen(blue, bb / n), alpha];
    }, 720);
  }),
];

const colourEffects: EffectPluginEffect[] = [
  fx('brightness-contrast', 'Brightness & Contrast', 'Color Correction', 'Independent brightness offset and contrast pivot controls.', [
    param('brightness', 'Brightness', 0, -100, 100), param('contrast', 'Contrast', 100, 0, 250), param('pivot', 'Pivot', 50, 0, 100),
  ], (input, out, _f, v) => pixels(input, out, (r, g, b, a) => {
    const k = p(v, 'contrast', 100) / 100, pivot = p(v, 'pivot', 50) * 2.55, offset = p(v, 'brightness') * 2.55;
    return [(r - pivot) * k + pivot + offset, (g - pivot) * k + pivot + offset, (b - pivot) * k + pivot + offset, a];
  })),
  fx('auto-color', 'Auto Color', 'Color Correction', 'Automatically balances RGB channel averages toward neutral midtones.', [
    param('strength', 'Strength', 70, 0, 100), param('preserve', 'Preserve Highlights', 55, 0, 100),
  ], (input, out, _f, v) => {
    let r = 0, g = 0, b = 0, count = 0;
    const sample = document.createElement('canvas'); sample.width = 64; sample.height = 64;
    const s = sample.getContext('2d', { willReadFrequently: true });
    if (!s) { copy(input, out); return; }
    s.drawImage(input, 0, 0, 64, 64); const data = s.getImageData(0, 0, 64, 64).data;
    for (let i = 0; i < data.length; i += 4) { r += data[i]; g += data[i + 1]; b += data[i + 2]; count++; }
    const avg = (r + g + b) / Math.max(1, count * 3), strength = p(v, 'strength', 70) / 100;
    const gains = [avg / Math.max(1, r / count), avg / Math.max(1, g / count), avg / Math.max(1, b / count)].map(x => 1 + (x - 1) * strength);
    pixels(input, out, (rr, gg, bb, a) => [rr * gains[0], gg * gains[1], bb * gains[2], a]);
  }),
  fx('auto-contrast', 'Auto Contrast', 'Color Correction', 'Stretches image luminance into its detected tonal range.', [
    param('strength', 'Strength', 100, 0, 100), param('clip', 'Black / White Clip', 1, 0, 8),
  ], (input, out, _f, v) => {
    const canvas = document.createElement('canvas'); canvas.width = 64; canvas.height = 64;
    const ctx = canvas.getContext('2d', { willReadFrequently: true }); if (!ctx) { copy(input, out); return; }
    ctx.drawImage(input, 0, 0, 64, 64); const d = ctx.getImageData(0, 0, 64, 64).data;
    let lo = 255, hi = 0; for (let i = 0; i < d.length; i += 4) { const y = luma(d[i], d[i + 1], d[i + 2]); lo = Math.min(lo, y); hi = Math.max(hi, y); }
    const clip = p(v, 'clip', 1), scale = 255 / Math.max(1, hi - lo + clip * 2), strength = p(v, 'strength', 100) / 100;
    pixels(input, out, (r, g, b, a) => [r + (clamp((r - lo + clip) * scale, 0, 255) - r) * strength, g + (clamp((g - lo + clip) * scale, 0, 255) - g) * strength, b + (clamp((b - lo + clip) * scale, 0, 255) - b) * strength, a]);
  }),
  fx('auto-levels', 'Auto Levels', 'Color Correction', 'Independently stretches RGB channels using a sampled percentile approximation.', [
    param('strength', 'Strength', 80, 0, 100), param('gamma', 'Gamma', 1, 0.25, 3, 0.01),
  ], (input, out, _f, v) => {
    const samples = [[], [], []] as number[][];
    const c = document.createElement('canvas'); c.width = 48; c.height = 48; const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) { copy(input, out); return; } ctx.drawImage(input, 0, 0, 48, 48); const d = ctx.getImageData(0, 0, 48, 48).data;
    for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) samples[k].push(d[i + k]);
    const bounds = samples.map(a => { a.sort((x, y) => x - y); return [a[Math.floor(a.length * 0.02)], a[Math.floor(a.length * 0.98)]]; });
    const strength = p(v, 'strength', 80) / 100, gamma = p(v, 'gamma', 1);
    pixels(input, out, (r, g, b, a) => {
      const adjusted = [r, g, b].map((ch, i) => {
        const n = Math.pow(unit((ch - bounds[i][0]) / Math.max(1, bounds[i][1] - bounds[i][0])), 1 / gamma) * 255;
        return ch + (n - ch) * strength;
      });
      return [adjusted[0], adjusted[1], adjusted[2], a];
    });
  }),
  fx('change-to-color', 'Change to Color', 'Color Correction', 'Replaces a selected source colour with a target hue while retaining luminance.', [
    param('source_hue', 'Source Hue', 30, 0, 360), param('target_hue', 'Target Hue', 210, 0, 360),
    param('tolerance', 'Tolerance', 35, 1, 180), param('amount', 'Amount', 100, 0, 100),
  ], (input, out, _f, v) => pixels(input, out, (r, g, b, a) => {
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let hue = 0; if (d) hue = max === r ? 60 * (((g - b) / d) % 6) : max === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4); if (hue < 0) hue += 360;
    let delta = Math.abs(hue - p(v, 'source_hue', 30)); delta = Math.min(delta, 360 - delta);
    const mix = (1 - smooth(p(v, 'tolerance', 35), p(v, 'tolerance', 35) + 28, delta)) * p(v, 'amount', 100) / 100;
    const h = p(v, 'target_hue', 210) / 60, c = d, x = c * (1 - Math.abs(h % 2 - 1));
    const table: number[][] = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]];
    const rgb = (table[Math.floor(h) % 6] ?? table[0]).map(q => q + min);
    return [r + (rgb[0] - r) * mix, g + (rgb[1] - g) * mix, b + (rgb[2] - b) * mix, a];
  })),
  fx('color-balance', 'Color Balance', 'Color Correction', 'Three-way shadow, midtone and highlight RGB balancing.', [
    param('shadows', 'Shadows', 0, -100, 100), param('midtones', 'Midtones', 0, -100, 100), param('highlights', 'Highlights', 0, -100, 100),
    param('preserve_luma', 'Preserve Luma', 1, 0, 1, 1),
  ], (input, out, _f, v) => pixels(input, out, (r, g, b, a) => {
    const y = luma(r, g, b) / 255, s = 1 - smooth(0.05, 0.55, y), h = smooth(0.48, 0.98, y), m = Math.max(0, 1 - s - h);
    const shift = (p(v, 'shadows') * s + p(v, 'midtones') * m + p(v, 'highlights') * h) * 0.65;
    return [r + shift, g - shift * 0.28, b - shift, a];
  })),
  fx('color-stabilizer', 'Color Stabilizer', 'Color Correction', 'Reduces frame colour cast by balancing sampled RGB channel means.', [
    param('strength', 'Strength', 68, 0, 100), param('warmth', 'Warmth', 0, -50, 50),
  ], (input, out, _f, v) => {
    let sum = [0, 0, 0], count = 0;
    const c = document.createElement('canvas'); c.width = 40; c.height = 40; const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) { copy(input, out); return; } ctx.drawImage(input, 0, 0, 40, 40); const d = ctx.getImageData(0, 0, 40, 40).data;
    for (let i = 0; i < d.length; i += 4) { sum[0] += d[i]; sum[1] += d[i + 1]; sum[2] += d[i + 2]; count++; }
    const avg = sum.reduce((a, b) => a + b, 0) / (count * 3), strength = p(v, 'strength', 68) / 100, warmth = p(v, 'warmth', 0);
    const gain = sum.map(x => 1 + (avg / Math.max(1, x / count) - 1) * strength);
    pixels(input, out, (r, g, b, a) => [r * gain[0] + warmth * 0.3, g * gain[1], b * gain[2] - warmth * 0.3, a]);
  }),
  fx('colorama', 'Colorama', 'Color Correction', 'Maps image luminance through an adjustable full-spectrum colour wheel.', [
    param('hue_shift', 'Hue Rotation', 0, -180, 180), param('saturation', 'Saturation', 100, 0, 200), param('lightness', 'Lightness', 0, -100, 100), param('amount', 'Amount', 100, 0, 100),
  ], (input, out, _f, v) => {
    const hueRgb = (hue: number, saturation: number, lightness: number): [number, number, number] => {
      const h = ((hue % 360) + 360) % 360 / 360, s = unit(saturation), l = unit(lightness);
      const a = s * Math.min(l, 1 - l), f = (n: number) => {
        const k = (n + h * 12) % 12;
        return (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255;
      };
      return [f(0), f(8), f(4)];
    };
    const amount = p(v, 'amount', 100) / 100;
    pixels(input, out, (r, g, b, a) => {
      const y = luma(r, g, b) / 255, color = hueRgb(y * 360 + p(v, 'hue_shift', 0), p(v, 'saturation', 100) / 100, 0.5 + p(v, 'lightness', 0) / 200);
      return [r + (color[0] - r) * amount, g + (color[1] - g) * amount, b + (color[2] - b) * amount, a];
    });
  }),
  fx('color-link', 'Color Link', 'Color Correction', 'Links and cross-mixes RGB channels for channel-driven colour matching.', [
    param('red_green', 'Green to Red', 0, -100, 100), param('red_blue', 'Blue to Red', 0, -100, 100),
    param('green_red', 'Red to Green', 0, -100, 100), param('green_blue', 'Blue to Green', 0, -100, 100),
    param('blue_red', 'Red to Blue', 0, -100, 100), param('blue_green', 'Green to Blue', 0, -100, 100), param('mix', 'Mix', 100, 0, 100),
  ], (input, out, _f, v) => {
    const mix = p(v, 'mix', 100) / 100;
    pixels(input, out, (r, g, b, a) => {
      const rr = r + g * p(v, 'red_green') / 100 + b * p(v, 'red_blue') / 100;
      const gg = g + r * p(v, 'green_red') / 100 + b * p(v, 'green_blue') / 100;
      const bb = b + r * p(v, 'blue_red') / 100 + g * p(v, 'blue_green') / 100;
      return [r + (rr - r) * mix, g + (gg - g) * mix, b + (bb - b) * mix, a];
    });
  }),
  fx('equalize', 'Equalize', 'Color Correction', 'Histogram equalization approximation to expand tonal separation.', [
    param('amount', 'Amount', 100, 0, 100), param('channel', 'Channel (0=Luma, 1=RGB)', 0, 0, 1, 1),
  ], (input, out, _f, v) => {
    const hist = new Uint32Array(256); const sample = document.createElement('canvas'); sample.width = 64; sample.height = 64;
    const sc = sample.getContext('2d', { willReadFrequently: true }); if (!sc) { copy(input, out); return; }
    sc.drawImage(input, 0, 0, 64, 64); const data = sc.getImageData(0, 0, 64, 64).data;
    for (let i = 0; i < data.length; i += 4) hist[Math.round(luma(data[i], data[i + 1], data[i + 2]))]++;
    let cumulative = 0; const map = new Uint8Array(256), total = data.length / 4;
    for (let i = 0; i < 256; i++) { cumulative += hist[i]; map[i] = cumulative / total * 255; }
    const amount = p(v, 'amount', 100) / 100;
    pixels(input, out, (r, g, b, a) => { const y = luma(r, g, b), n = y > 0.1 ? map[Math.round(y)] / y : 1; return [r + (r * n - r) * amount, g + (g * n - g) * amount, b + (b * n - b) * amount, a]; });
  }),
  fx('photo-filter', 'Photo Filter', 'Color Correction', 'Adds a photographic warming or cooling filter with density and preserve-luminosity controls.', [
    param('temperature', 'Temperature', 28, -100, 100), param('density', 'Density', 36, 0, 100), param('preserve', 'Preserve Luminosity', 1, 0, 1, 1),
  ], (input, out, _f, v) => pixels(input, out, (r, g, b, a) => {
    const mix = p(v, 'density', 36) / 100, t = p(v, 'temperature', 28);
    return [r + (t > 0 ? 255 - r : 0 - r) * Math.abs(t) / 100 * mix * 0.42, g + (220 - g) * Math.abs(t) / 100 * mix * 0.08, b + (t < 0 ? 255 - b : 0 - b) * Math.abs(t) / 100 * mix * 0.38, a];
  })),
  fx('shadow-highlight', 'Shadow / Highlight', 'Color Correction', 'Recovers shadow detail and rolls off highlights using independent tonal ranges.', [
    param('shadows', 'Shadow Lift', 24, 0, 100), param('highlights', 'Highlight Recovery', 22, 0, 100), param('radius', 'Tonal Width', 55, 5, 100),
  ], (input, out, _f, v) => pixels(input, out, (r, g, b, a) => {
    const y = luma(r, g, b), shadow = 1 - smooth(25, 160, y), highlight = smooth(100, 245, y);
    const shift = shadow * p(v, 'shadows', 24) * 1.05 - highlight * p(v, 'highlights', 22) * 0.82;
    return [r + shift, g + shift, b + shift, a];
  })),
];

const distortEffects: EffectPluginEffect[] = [
  fx('bezier-warp', 'Bezier Warp', 'Distort', 'Warp the image with independently adjustable cubic Bezier edge control handles.', [
    param('top_left_x', 'Top Left X', 0, -100, 100), param('top_left_y', 'Top Left Y', 0, -100, 100),
    param('top_right_x', 'Top Right X', 0, -100, 100), param('top_right_y', 'Top Right Y', 0, -100, 100),
    param('bottom_left_x', 'Bottom Left X', 0, -100, 100), param('bottom_left_y', 'Bottom Left Y', 0, -100, 100),
    param('bottom_right_x', 'Bottom Right X', 0, -100, 100), param('bottom_right_y', 'Bottom Right Y', 0, -100, 100),
    param('tension', 'Bezier Tension', 50, 0, 100),
  ], (input, out, _f, v) => warp(input, out, (x, y, w, h) => {
    const u = x / Math.max(1, w - 1), t = y / Math.max(1, h - 1), ease = t * t * (3 - 2 * t);
    const lx = p(v, 'top_left_x') * (1 - ease) + p(v, 'bottom_left_x') * ease;
    const rx = p(v, 'top_right_x') * (1 - ease) + p(v, 'bottom_right_x') * ease;
    const ty = p(v, 'top_left_y') * (1 - u) + p(v, 'top_right_y') * u;
    const by = p(v, 'bottom_left_y') * (1 - u) + p(v, 'bottom_right_y') * u;
    const strength = p(v, 'tension', 50) / 100;
    return [x - (lx * (1 - u) + rx * u) * strength * w / 100, y - (ty * (1 - t) + by * t) * strength * h / 100];
  }, 0)),
  fx('corner-pin', 'Corner Pin', 'Distort', 'Perspective corner-pin approximation with horizontal and vertical skew controls.', [
    param('top', 'Top Skew', 0, -100, 100), param('bottom', 'Bottom Skew', 0, -100, 100), param('vertical', 'Vertical Skew', 0, -100, 100),
  ], (input, out, _f, v) => warp(input, out, (x, y, w, h) => {
    const nx = x / Math.max(1, w - 1), ny = y / Math.max(1, h - 1);
    const shift = (p(v, 'top') * (1 - ny) + p(v, 'bottom') * ny) * (1 - Math.abs(nx - 0.5) * 2) * 0.45;
    return [x - shift, y - p(v, 'vertical') * (nx - 0.5) * 0.35];
  }, 0)),
  fx('displacement-map', 'Displacement Map', 'Distort', 'Animated procedural displacement fields with separate horizontal and vertical channels.', [
    param('amount_x', 'Horizontal Amount', 18, 0, 100), param('amount_y', 'Vertical Amount', 18, 0, 100), param('scale', 'Map Scale', 24, 2, 100), param('evolution', 'Evolution', 1, 0, 10),
  ], (input, out, frame, v) => warp(input, out, (x, y, w, h, t) => {
    const scale = p(v, 'scale', 24) / 10, a = p(v, 'amount_x', 18), b = p(v, 'amount_y', 18), e = t * p(v, 'evolution', 1);
    return [x + Math.sin(y / scale + e) * a + Math.sin((x + y) / (scale * 1.7) - e) * a * 0.35, y + Math.cos(x / scale - e) * b];
  }, frame.time)),
  fx('liquify', 'Liquify', 'Distort', 'Local fluid-like push and swirl around a configurable brush centre.', [
    param('x', 'Centre X', 50, 0, 100), param('y', 'Centre Y', 50, 0, 100), param('radius', 'Brush Radius', 34, 1, 100), param('amount', 'Amount', 45, -100, 100),
  ], (input, out, _f, v) => warp(input, out, (x, y, w, h) => {
    const cx = w * p(v, 'x', 50) / 100, cy = h * p(v, 'y', 50) / 100, dx = x - cx, dy = y - cy;
    const radius = Math.max(1, Math.min(w, h) * p(v, 'radius', 34) / 100), r = Math.hypot(dx, dy), fall = Math.pow(Math.max(0, 1 - r / radius), 2), angle = p(v, 'amount', 45) / 100 * fall;
    return [cx + dx * Math.cos(angle) - dy * Math.sin(angle), cy + dx * Math.sin(angle) + dy * Math.cos(angle)];
  }, 0)),
  fx('magnify', 'Magnify', 'Distort', 'Magnifying lens warp with controllable centre, radius and magnification strength.', [
    param('x', 'Centre X', 50, 0, 100), param('y', 'Centre Y', 50, 0, 100), param('radius', 'Radius', 30, 1, 100), param('amount', 'Magnification', 35, -80, 100),
  ], (input, out, _f, v) => warp(input, out, (x, y, w, h) => {
    const cx = w * p(v, 'x', 50) / 100, cy = h * p(v, 'y', 50) / 100, dx = x - cx, dy = y - cy;
    const r = Math.hypot(dx, dy), radius = Math.max(1, Math.min(w, h) * p(v, 'radius', 30) / 100), f = r < radius ? 1 - (p(v, 'amount', 35) / 100) * Math.pow(1 - r / radius, 2) : 1;
    return [cx + dx * f, cy + dy * f];
  }, 0)),
  fx('mesh-warp', 'Mesh Warp', 'Distort', 'Grid-based organic mesh displacement approximation with independent X/Y wave amplitudes.', [
    param('rows', 'Rows', 6, 2, 16, 1), param('columns', 'Columns', 6, 2, 16, 1), param('amount_x', 'Horizontal', 16, 0, 80), param('amount_y', 'Vertical', 16, 0, 80), param('phase', 'Phase', 0, 0, 360),
  ], (input, out, _f, v) => warp(input, out, (x, y, w, h) => {
    const phase = p(v, 'phase') * Math.PI / 180, rows = p(v, 'rows', 6), cols = p(v, 'columns', 6);
    return [x + Math.sin(y / h * rows * Math.PI + phase) * p(v, 'amount_x', 16) * Math.sin(x / w * cols * Math.PI), y + Math.sin(x / w * cols * Math.PI + phase) * p(v, 'amount_y', 16) * Math.sin(y / h * rows * Math.PI)];
  }, 0)),
  fx('polar-coordinates', 'Polar Coordinates', 'Distort', 'Converts Cartesian image placement to a radial polar-style projection.', [
    param('conversion', 'Conversion (0=Rect to Polar)', 0, 0, 1, 1), param('amount', 'Amount', 100, 0, 100), param('rotation', 'Rotation', 0, -180, 180),
  ], (input, out, _f, v) => warp(input, out, (x, y, w, h) => {
    const nx = x / w - 0.5, ny = y / h - 0.5, convert = p(v, 'conversion') > 0.5;
    if (!convert) { const angle = Math.atan2(ny, nx) + p(v, 'rotation') * Math.PI / 180, radius = Math.hypot(nx, ny) * 2; return [(angle / (Math.PI * 2) + 0.5) * w, (1 - radius) * h * 0.5]; }
    const angle = (nx + 0.5) * Math.PI * 2 + p(v, 'rotation') * Math.PI / 180, radius = (0.5 - ny) * 2;
    return [(0.5 + Math.cos(angle) * radius * 0.5) * w, (0.5 + Math.sin(angle) * radius * 0.5) * h];
  }, 0)),
];

const generateEffects: EffectPluginEffect[] = [
  overlayEffect('advanced-lightning', 'Advanced Lightning', 'Procedural branching electric bolts with animated flicker and glow.', [
    param('amount', 'Intensity', 65, 0, 100), param('branches', 'Branches', 7, 1, 18, 1), param('frequency', 'Flicker', 8, 0.2, 30),
  ], (out, frame, v) => {
    out.save(); out.globalCompositeOperation = 'screen'; out.globalAlpha = p(v, 'amount', 65) / 100; out.shadowBlur = 12; out.shadowColor = '#7AD9FF'; out.strokeStyle = '#BDEBFF'; out.lineWidth = 2;
    const branches = Math.round(p(v, 'branches', 7));
    for (let i = 0; i < branches; i++) {
      const x0 = hash(i, 1) * frame.width, y0 = 0, x1 = x0 + (hash(i, 2) - 0.5) * frame.width * 0.35, y1 = frame.height;
      out.beginPath(); out.moveTo(x0, y0);
      for (let s = 1; s <= 12; s++) out.lineTo(x0 + (x1 - x0) * s / 12 + Math.sin(frame.time * p(v, 'frequency', 8) + i * 7 + s * 3) * 16, y1 * s / 12);
      out.stroke();
    }
    out.restore();
  }),
  overlayEffect('beam', 'Beam', 'Generates a luminous adjustable beam between two normalized points.', [
    param('x1', 'Start X', 15, 0, 100), param('y1', 'Start Y', 50, 0, 100), param('x2', 'End X', 85, 0, 100), param('y2', 'End Y', 50, 0, 100),
    param('width', 'Width', 8, 1, 80), param('intensity', 'Intensity', 70, 0, 100),
  ], (out, frame, v) => {
    out.save(); out.globalCompositeOperation = 'screen'; out.globalAlpha = p(v, 'intensity', 70) / 100; out.lineCap = 'round'; out.shadowColor = '#7CCEFF'; out.shadowBlur = p(v, 'width', 8) * 2;
    out.strokeStyle = '#D8F4FF'; out.lineWidth = p(v, 'width', 8);
    out.beginPath(); out.moveTo(frame.width * p(v, 'x1', 15) / 100, frame.height * p(v, 'y1', 50) / 100); out.lineTo(frame.width * p(v, 'x2', 85) / 100, frame.height * p(v, 'y2', 50) / 100); out.stroke(); out.restore();
  }),
  overlayEffect('cell-pattern', 'Cell Pattern', 'Generates a cellular texture overlay with adjustable scale and contrast.', [
    param('size', 'Cell Size', 38, 4, 160), param('contrast', 'Contrast', 65, 0, 100), param('opacity', 'Opacity', 45, 0, 100),
  ], (out, frame, v) => {
    const size = Math.max(4, p(v, 'size', 38)); out.save(); out.globalAlpha = p(v, 'opacity', 45) / 100;
    for (let y = 0; y < frame.height; y += size) for (let x = 0; x < frame.width; x += size) {
      const val = Math.round(hash(Math.floor(x / size), Math.floor(y / size)) * 255), c = Math.round(128 + (val - 128) * p(v, 'contrast', 65) / 100);
      out.fillStyle = 'rgb(' + c + ',' + c + ',' + c + ')'; out.fillRect(x, y, size - 1, size - 1);
    }
    out.restore();
  }),
  overlayEffect('ellipse', 'Circle / Ellipse', 'Generates a filled or stroked ellipse with position, dimensions and softness controls.', [
    param('x', 'Centre X', 50, 0, 100), param('y', 'Centre Y', 50, 0, 100), param('width', 'Width', 48, 1, 100), param('height', 'Height', 28, 1, 100),
    param('stroke', 'Stroke Width', 0, 0, 40), param('opacity', 'Opacity', 75, 0, 100),
  ], (out, frame, v) => {
    out.save(); out.globalAlpha = p(v, 'opacity', 75) / 100; out.fillStyle = '#FFFFFF'; out.strokeStyle = '#FFFFFF';
    out.beginPath(); out.ellipse(frame.width * p(v, 'x', 50) / 100, frame.height * p(v, 'y', 50) / 100, frame.width * p(v, 'width', 48) / 200, frame.height * p(v, 'height', 28) / 200, 0, 0, Math.PI * 2);
    if (p(v, 'stroke') > 0) { out.lineWidth = p(v, 'stroke'); out.stroke(); } else out.fill(); out.restore();
  }),
  fx('eyedropper-fill', 'Eyedropper Fill', 'Generate', 'Replaces pixels close to a sampled RGB colour with an editable fill colour; set the source RGB values from the canvas eyedropper.', [
    param('source_red', 'Sample Red', 0, 0, 255, 1), param('source_green', 'Sample Green', 0, 0, 255, 1), param('source_blue', 'Sample Blue', 0, 0, 255, 1),
    param('fill_red', 'Fill Red', 255, 0, 255, 1), param('fill_green', 'Fill Green', 255, 0, 255, 1), param('fill_blue', 'Fill Blue', 255, 0, 255, 1),
    param('tolerance', 'Tolerance', 24, 0, 180), param('softness', 'Softness', 12, 0, 100), param('opacity', 'Opacity', 100, 0, 100),
  ], (input, out, _f, v) => pixels(input, out, (r, g, b, a) => {
    const distance = colourDistance(r, g, b, p(v, 'source_red'), p(v, 'source_green'), p(v, 'source_blue'));
    const mix = (1 - smooth(p(v, 'tolerance', 24), p(v, 'tolerance', 24) + p(v, 'softness', 12), distance)) * p(v, 'opacity', 100) / 100;
    return [r + (p(v, 'fill_red', 255) - r) * mix, g + (p(v, 'fill_green', 255) - g) * mix, b + (p(v, 'fill_blue', 255) - b) * mix, a];
  })),
  fx('paint-bucket', 'Paint Bucket', 'Generate', 'Flood-fill a contiguous region approximated by connected-colour tolerance from a selectable origin pixel.', [
    param('origin_x', 'Origin X', 50, 0, 100), param('origin_y', 'Origin Y', 50, 0, 100), param('tolerance', 'Tolerance', 26, 0, 180),
    param('fill_red', 'Fill Red', 255, 0, 255, 1), param('fill_green', 'Fill Green', 255, 0, 255, 1), param('fill_blue', 'Fill Blue', 255, 0, 255, 1),
    param('contiguous', 'Contiguous Only', 1, 0, 1, 1), param('opacity', 'Opacity', 100, 0, 100),
  ], (input, out, _f, v) => {
    const c = document.createElement('canvas'); c.width = Math.min(720, input.width); c.height = Math.max(1, Math.round(input.height * c.width / Math.max(1, input.width)));
    const ctx = c.getContext('2d', { willReadFrequently: true }); if (!ctx) { copy(input, out); return; }
    ctx.drawImage(input, 0, 0, c.width, c.height);
    const image = ctx.getImageData(0, 0, c.width, c.height), data = image.data, origin = (Math.round(c.height * p(v, 'origin_y', 50) / 100) * c.width + Math.round(c.width * p(v, 'origin_x', 50) / 100)) * 4;
    const target = [data[origin], data[origin + 1], data[origin + 2]], tolerance = p(v, 'tolerance', 26) * 2.55, opacity = p(v, 'opacity', 100) / 100;
    const fill = [p(v, 'fill_red', 255), p(v, 'fill_green', 255), p(v, 'fill_blue', 255)];
    const visited = new Uint8Array(c.width * c.height), queue = new Int32Array(c.width * c.height); let head = 0, tail = 0;
    queue[tail++] = origin / 4; visited[origin / 4] = 1;
    const contiguous = p(v, 'contiguous', 1) > 0.5;
    const match = (index: number) => colourDistance(data[index * 4], data[index * 4 + 1], data[index * 4 + 2], target[0], target[1], target[2]) <= tolerance;
    if (!contiguous) {
      for (let i = 0; i < data.length; i += 4) if (colourDistance(data[i], data[i + 1], data[i + 2], target[0], target[1], target[2]) <= tolerance) {
        data[i] += (fill[0] - data[i]) * opacity; data[i + 1] += (fill[1] - data[i + 1]) * opacity; data[i + 2] += (fill[2] - data[i + 2]) * opacity;
      }
    } else {
      while (head < tail) {
        const index = queue[head++], i = index * 4;
        if (!match(index)) continue;
        data[i] += (fill[0] - data[i]) * opacity; data[i + 1] += (fill[1] - data[i + 1]) * opacity; data[i + 2] += (fill[2] - data[i + 2]) * opacity;
        const x = index % c.width, y = Math.floor(index / c.width);
        for (const next of [x > 0 ? index - 1 : -1, x + 1 < c.width ? index + 1 : -1, y > 0 ? index - c.width : -1, y + 1 < c.height ? index + c.width : -1]) {
          if (next >= 0 && !visited[next]) { visited[next] = 1; if (match(next)) queue[tail++] = next; }
        }
      }
    }
    ctx.putImageData(image, 0, 0); out.drawImage(c, 0, 0, out.canvas.width, out.canvas.height);
  }),
  overlayEffect('fill', 'Fill', 'Applies a colour fill overlay with selectable blend strength.', [
    param('red', 'Red', 35, 0, 255, 1), param('green', 'Green', 120, 0, 255, 1), param('blue', 'Blue', 220, 0, 255, 1), param('opacity', 'Opacity', 25, 0, 100),
  ], (out, frame, v) => { out.save(); out.globalCompositeOperation = 'source-atop'; out.globalAlpha = p(v, 'opacity', 25) / 100; out.fillStyle = 'rgb(' + p(v, 'red', 35) + ',' + p(v, 'green', 120) + ',' + p(v, 'blue', 220) + ')'; out.fillRect(0, 0, frame.width, frame.height); out.restore(); }),
  overlayEffect('radio-waves', 'Radio Waves', 'Creates animated expanding rings from a controllable emitter point.', [
    param('x', 'Emitter X', 50, 0, 100), param('y', 'Emitter Y', 50, 0, 100), param('frequency', 'Frequency', 4, 0.2, 20), param('width', 'Stroke Width', 2, 0.5, 20), param('opacity', 'Opacity', 65, 0, 100),
  ], (out, frame, v) => {
    out.save(); out.globalAlpha = p(v, 'opacity', 65) / 100; out.strokeStyle = '#D6F4FF'; out.lineWidth = p(v, 'width', 2);
    const phase = (frame.time * p(v, 'frequency', 4)) % 1, x = frame.width * p(v, 'x', 50) / 100, y = frame.height * p(v, 'y', 50) / 100;
    for (let i = 0; i < 4; i++) { const r = Math.max(1, Math.max(frame.width, frame.height) * ((phase + i / 4) % 1)); out.globalAlpha = (1 - ((phase + i / 4) % 1)) * p(v, 'opacity', 65) / 100; out.beginPath(); out.arc(x, y, r, 0, Math.PI * 2); out.stroke(); }
    out.restore();
  }),
  overlayEffect('scribble', 'Scribble', 'Draws an animated hand-drawn scribble accent with density and stroke controls.', [
    param('density', 'Density', 42, 5, 100), param('size', 'Scale', 35, 5, 100), param('speed', 'Speed', 1, 0, 10), param('opacity', 'Opacity', 70, 0, 100),
  ], (out, frame, v) => {
    const count = Math.round(p(v, 'density', 42)); out.save(); out.globalAlpha = p(v, 'opacity', 70) / 100; out.strokeStyle = '#FFFFFF'; out.lineWidth = 1.4;
    for (let i = 0; i < count; i++) {
      const cx = hash(i, 2) * frame.width, cy = hash(i, 3) * frame.height, radius = p(v, 'size', 35) * 0.4;
      out.beginPath(); out.moveTo(cx, cy);
      for (let s = 0; s < 18; s++) { const t = frame.time * p(v, 'speed', 1) + i + s * 0.52; out.lineTo(cx + Math.cos(t) * radius * (s / 18), cy + Math.sin(t * 1.3) * radius * (s / 18)); }
      out.stroke();
    }
    out.restore();
  }),
  overlayEffect('stroke', 'Stroke', 'Draws a configurable rectangular border or inset stroke around the frame.', [
    param('width', 'Stroke Width', 6, 1, 60), param('inset', 'Inset', 12, 0, 100), param('opacity', 'Opacity', 100, 0, 100),
  ], (out, frame, v) => { const inset = p(v, 'inset', 12) / 100 * Math.min(frame.width, frame.height) * 0.5; out.save(); out.globalAlpha = p(v, 'opacity', 100) / 100; out.strokeStyle = '#FFFFFF'; out.lineWidth = p(v, 'width', 6); out.strokeRect(inset, inset, frame.width - inset * 2, frame.height - inset * 2); out.restore(); }),
  overlayEffect('vegas-write-on', 'Vegas / Write-on', 'Animated line writing effect with segmented path and variable speed.', [
    param('segments', 'Segments', 24, 2, 120, 1), param('speed', 'Speed', 0.5, 0, 4), param('width', 'Width', 2, 0.5, 20), param('glow', 'Glow', 28, 0, 100),
  ], (out, frame, v) => {
    const n = Math.max(2, Math.round(p(v, 'segments', 24))), progress = (frame.time * p(v, 'speed', 0.5)) % 1;
    out.save(); out.strokeStyle = '#E4F5FF'; out.lineWidth = p(v, 'width', 2); out.shadowColor = '#64B9FF'; out.shadowBlur = p(v, 'glow', 28);
    out.beginPath(); for (let i = 0; i <= n * progress; i++) { const x = frame.width * i / n, y = frame.height * (0.5 + 0.2 * Math.sin(i * 0.55)); if (i === 0) out.moveTo(x, y); else out.lineTo(x, y); } out.stroke(); out.restore();
  }),
];

const perspectiveEffects: EffectPluginEffect[] = [
  fx('3d-glasses', '3D Glasses', 'Perspective', 'Creates an anaglyph stereo look with independent red/cyan separation.', [
    param('separation', 'Separation', 8, 0, 36), param('mix', 'Mix', 80, 0, 100),
  ], (input, out, frame, v) => {
    copy(input, out); const d = p(v, 'separation', 8), mix = p(v, 'mix', 80) / 100;
    out.save(); out.globalCompositeOperation = 'screen'; out.globalAlpha = mix;
    out.drawImage(input, -d, 0, frame.width, frame.height);
    out.globalCompositeOperation = 'lighter'; out.globalAlpha = mix * 0.6; out.drawImage(input, d, 0, frame.width, frame.height); out.restore();
  }),
  fx('bevel-edges', 'Bevel Edges', 'Perspective', 'Adds a bevel-like directional edge relief with highlight and shadow controls.', [
    param('depth', 'Depth', 8, 1, 40), param('angle', 'Angle', 135, 0, 360), param('softness', 'Softness', 4, 0, 20),
  ], (input, out, _f, v) => {
    copy(input, out); const d = p(v, 'depth', 8), angle = p(v, 'angle', 135) * Math.PI / 180;
    out.save(); out.globalCompositeOperation = 'screen'; out.globalAlpha = 0.35; out.drawImage(input, Math.cos(angle) * d, Math.sin(angle) * d); out.restore();
    out.save(); out.globalCompositeOperation = 'multiply'; out.globalAlpha = 0.18; out.drawImage(input, -Math.cos(angle) * d, -Math.sin(angle) * d); out.restore();
  }),
  fx('cc-cylinder', 'CC Cylinder', 'Perspective', 'Maps the image to a rotating cylindrical projection with edge curvature.', [
    param('rotation', 'Rotation', 0, -180, 180), param('radius', 'Radius', 45, 5, 100), param('light', 'Lighting', 35, 0, 100),
  ], (input, out, frame, v) => warp(input, out, (x, y, w, h) => {
    const nx = (x / w - 0.5) * Math.PI, phase = p(v, 'rotation') * Math.PI / 180;
    const sx = (Math.sin(nx + phase) * 0.5 + 0.5) * w;
    return [sx, y];
  }, 0)),
  fx('cc-sphere', 'CC Sphere', 'Perspective', 'Wraps an image around a shaded spherical surface with adjustable orientation.', [
    param('rotation', 'Rotation', 0, -180, 180), param('radius', 'Radius', 90, 20, 100), param('light_x', 'Light X', 35, 0, 100), param('light_y', 'Light Y', 25, 0, 100),
  ], (input, out, frame, v) => {
    copy(input, out); const cx = frame.width / 2, cy = frame.height / 2, radius = Math.min(frame.width, frame.height) * p(v, 'radius', 90) / 200;
    out.save(); out.beginPath(); out.arc(cx, cy, radius, 0, Math.PI * 2); out.clip(); out.globalCompositeOperation = 'multiply';
    const gradient = out.createRadialGradient(cx - (p(v, 'light_x', 35) - 50) * radius / 50, cy - (p(v, 'light_y', 25) - 50) * radius / 50, radius * 0.05, cx, cy, radius);
    gradient.addColorStop(0, 'rgba(255,255,255,0)'); gradient.addColorStop(1, 'rgba(0,0,0,.62)'); out.fillStyle = gradient; out.fillRect(cx - radius, cy - radius, radius * 2, radius * 2); out.restore();
  }),
  fx('cc-spotlight', 'CC Spotlight', 'Perspective', 'Adds a controllable spotlight pool with position, angle, softness and intensity.', [
    param('x', 'Spot X', 50, 0, 100), param('y', 'Spot Y', 35, 0, 100), param('angle', 'Angle', 0, -180, 180), param('width', 'Width', 48, 2, 100), param('intensity', 'Intensity', 45, 0, 100),
  ], (input, out, frame, v) => {
    copy(input, out); const x = frame.width * p(v, 'x', 50) / 100, y = frame.height * p(v, 'y', 35) / 100;
    out.save(); out.globalCompositeOperation = 'screen'; out.globalAlpha = p(v, 'intensity', 45) / 100;
    const g = out.createRadialGradient(x, y, 0, x, y, Math.max(frame.width, frame.height) * p(v, 'width', 48) / 100);
    g.addColorStop(0, 'rgba(255,255,230,.72)'); g.addColorStop(1, 'rgba(255,255,255,0)'); out.fillStyle = g; out.fillRect(0, 0, frame.width, frame.height); out.restore();
  }),
  fx('radial-shadow', 'Radial Shadow', 'Perspective', 'Creates a soft radial cast-shadow shape behind the source layer.', [
    param('x', 'Offset X', 6, -80, 80), param('y', 'Offset Y', 10, -80, 80), param('blur', 'Blur', 18, 0, 80), param('opacity', 'Opacity', 55, 0, 100),
  ], (input, out, frame, v) => {
    out.save(); out.filter = 'blur(' + p(v, 'blur', 18) + 'px)'; out.globalAlpha = p(v, 'opacity', 55) / 100; out.drawImage(input, p(v, 'x', 6), p(v, 'y', 10), frame.width, frame.height); out.restore();
    out.drawImage(input, 0, 0, frame.width, frame.height);
  }),
];

const simulationEffects: EffectPluginEffect[] = [
  fx('cc-ball-action', 'CC Ball Action', 'Simulation', 'Converts footage into a 3D-style field of lit particle spheres.', [
    param('size', 'Ball Size', 8, 2, 32), param('spacing', 'Spacing', 12, 3, 40), param('depth', 'Depth', 40, 0, 100),
  ], (input, out, frame, v) => {
    copy(input, out); const sample = document.createElement('canvas'); sample.width = 128; sample.height = 128; const c = sample.getContext('2d'); if (!c) return; c.drawImage(input, 0, 0, 128, 128);
    const s = Math.max(3, p(v, 'spacing', 12)), r = Math.max(1, p(v, 'size', 8) * 0.45);
    out.save(); out.globalCompositeOperation = 'multiply';
    for (let y = 0; y < frame.height; y += s) for (let x = 0; x < frame.width; x += s) {
      const px = Math.round(x / frame.width * 127), py = Math.round(y / frame.height * 127), data = c.getImageData(px, py, 1, 1).data;
      out.fillStyle = 'rgb(' + data[0] + ',' + data[1] + ',' + data[2] + ')'; out.beginPath(); out.arc(x, y, r * (0.3 + data[0] / 255), 0, Math.PI * 2); out.fill();
    }
    out.restore();
  }),
  overlayEffect('cc-bubbles', 'CC Bubbles', 'Animated bubbles with rise, size, density and wobble controls.', [
    param('count', 'Bubble Count', 36, 2, 160, 1), param('size', 'Size', 20, 2, 80), param('speed', 'Rise Speed', 32, 0, 100), param('opacity', 'Opacity', 55, 0, 100),
  ], (out, frame, v) => {
    out.save(); out.globalAlpha = p(v, 'opacity', 55) / 100;
    for (let i = 0; i < Math.round(p(v, 'count', 36)); i++) {
      const r = 2 + hash(i, 7) * p(v, 'size', 20), x = hash(i, 3) * frame.width + Math.sin(frame.time + i) * r * 0.8;
      const y = ((hash(i, 4) * frame.height - frame.time * p(v, 'speed', 32) * 2) % frame.height + frame.height) % frame.height;
      const g = out.createRadialGradient(x - r * 0.3, y - r * 0.3, 0, x, y, r); g.addColorStop(0, 'rgba(255,255,255,.35)'); g.addColorStop(1, 'rgba(150,220,255,.04)');
      out.fillStyle = g; out.strokeStyle = 'rgba(230,250,255,.7)'; out.lineWidth = 1; out.beginPath(); out.arc(x, y, r, 0, Math.PI * 2); out.fill(); out.stroke();
    }
    out.restore();
  }),
  overlayEffect('cc-drizzle', 'CC Drizzle', 'Animated fine drizzle streaks with density, wind and droplet controls.', [
    param('count', 'Drops', 220, 10, 800, 1), param('speed', 'Speed', 75, 1, 150), param('wind', 'Wind', 12, -80, 80), param('length', 'Length', 16, 2, 80), param('opacity', 'Opacity', 48, 0, 100),
  ], (out, frame, v) => {
    out.save(); out.strokeStyle = '#C5E4FF'; out.lineWidth = 1; out.globalAlpha = p(v, 'opacity', 48) / 100;
    for (let i = 0; i < Math.round(p(v, 'count', 220)); i++) {
      const x = (hash(i, 1) * frame.width + frame.time * p(v, 'wind', 12) * 14 + frame.time * 13) % frame.width;
      const y = (hash(i, 2) * frame.height + frame.time * p(v, 'speed', 75) * 10) % frame.height;
      out.beginPath(); out.moveTo(x, y); out.lineTo(x + p(v, 'wind', 12) * 0.12, y + p(v, 'length', 16)); out.stroke();
    }
    out.restore();
  }),
  overlayEffect('cc-particle-systems-ii', 'CC Particle Systems II', 'Animated particle emitter projection with spread and gravity.', [
    param('count', 'Particle Count', 120, 4, 500, 1), param('spread', 'Spread', 60, 1, 150), param('gravity', 'Gravity', 28, -100, 100), param('speed', 'Speed', 42, 0, 100), param('size', 'Size', 3, 1, 24),
  ], (out, frame, v) => {
    out.save(); out.fillStyle = '#CBEAFF'; out.globalCompositeOperation = 'screen';
    for (let i = 0; i < Math.round(p(v, 'count', 120)); i++) {
      const age = (frame.time * p(v, 'speed', 42) / 50 + hash(i, 2)) % 1, x = frame.width * 0.5 + (hash(i, 1) - 0.5) * frame.width * p(v, 'spread', 60) / 100 * age;
      const y = frame.height * (1 - age) + p(v, 'gravity', 28) * age * age * frame.height / 100;
      const r = p(v, 'size', 3) * (0.25 + age); out.globalAlpha = 0.85 * (1 - age); out.beginPath(); out.arc(x, y, r, 0, Math.PI * 2); out.fill();
    }
    out.restore();
  }),
  overlayEffect('cc-rainfall', 'CC Rainfall', 'Longer rain streaks with high density, gravity and wind controls.', [
    param('count', 'Drops', 320, 20, 1000, 1), param('speed', 'Speed', 95, 1, 180), param('wind', 'Wind', 22, -100, 100), param('length', 'Length', 34, 4, 140), param('opacity', 'Opacity', 62, 0, 100),
  ], (out, frame, v) => {
    out.save(); out.strokeStyle = '#C7E5FF'; out.lineWidth = 1.2; out.globalAlpha = p(v, 'opacity', 62) / 100;
    for (let i = 0; i < Math.round(p(v, 'count', 320)); i++) {
      const x = (hash(i, 12) * frame.width + frame.time * p(v, 'wind', 22) * 16) % frame.width;
      const y = (hash(i, 13) * frame.height + frame.time * p(v, 'speed', 95) * 12) % frame.height;
      out.beginPath(); out.moveTo(x, y); out.lineTo(x + p(v, 'wind', 22) * 0.16, y + p(v, 'length', 34)); out.stroke();
    }
    out.restore();
  }),
  overlayEffect('cc-snow', 'CC Snow', 'Creates animated snowflakes with drift, size variation and wind.', [
    param('count', 'Flakes', 240, 10, 900, 1), param('speed', 'Fall Speed', 24, 0, 100), param('wind', 'Wind', 16, -80, 80), param('size', 'Flake Size', 4, 1, 24), param('opacity', 'Opacity', 72, 0, 100),
  ], (out, frame, v) => {
    out.save(); out.fillStyle = '#F2FAFF'; out.globalAlpha = p(v, 'opacity', 72) / 100;
    for (let i = 0; i < Math.round(p(v, 'count', 240)); i++) {
      const r = 0.7 + hash(i, 20) * p(v, 'size', 4), x = (hash(i, 21) * frame.width + Math.sin(frame.time * 0.7 + i) * r * 6 + frame.time * p(v, 'wind', 16)) % frame.width;
      const y = (hash(i, 22) * frame.height + frame.time * p(v, 'speed', 24) * 2.4) % frame.height;
      out.beginPath(); out.arc(x, y, r, 0, Math.PI * 2); out.fill();
    }
    out.restore();
  }),
  overlayEffect('cc-particle-world', 'CC Particle World', 'Creates particles in a 3D-style projected emitter field with gravity, spread and perspective.', [
    param('count', 'Particle Count', 180, 4, 650, 1), param('spread', 'Spread', 82, 1, 160), param('gravity', 'Gravity', 26, -100, 100), param('speed', 'Speed', 38, 0, 100), param('size', 'Size', 3, 1, 26),
  ], (out, frame, v) => {
    out.save(); out.fillStyle = '#DDF1FF'; out.globalCompositeOperation = 'screen';
    for (let i = 0; i < Math.round(p(v, 'count', 180)); i++) {
      const age = (frame.time * p(v, 'speed', 38) / 50 + hash(i, 24)) % 1;
      const x = frame.width * 0.5 + (hash(i, 25) - 0.5) * frame.width * p(v, 'spread', 82) / 100 * age;
      const y = frame.height * (1 - age) + p(v, 'gravity', 26) * age * age * frame.height / 100;
      const size = p(v, 'size', 3) * (0.25 + age);
      out.globalAlpha = 0.85 * (1 - age); out.beginPath(); out.arc(x, y, size, 0, Math.PI * 2); out.fill();
    }
    out.restore();
  }),
    overlayEffect('cc-particle-spray', 'CC Particle Spray', 'Directional particle spray emitter with speed, cone angle and gravity.', [
    param('count', 'Particles', 170, 5, 500, 1), param('angle', 'Cone Angle', 55, 1, 160), param('speed', 'Speed', 70, 1, 150), param('gravity', 'Gravity', 35, -100, 100), param('size', 'Size', 3, 1, 18),
  ], (out, frame, v) => {
    out.save(); out.fillStyle = '#E2F2FF';
    const angle = p(v, 'angle', 55) * Math.PI / 180;
    for (let i = 0; i < Math.round(p(v, 'count', 170)); i++) {
      const age = (frame.time * p(v, 'speed', 70) / 40 + hash(i, 1)) % 1, theta = (hash(i, 2) - 0.5) * angle;
      const x = frame.width * 0.5 + Math.sin(theta) * age * frame.width * 0.55, y = frame.height * (0.72 - age * 0.9) + p(v, 'gravity', 35) * age * age;
      out.globalAlpha = 1 - age; out.beginPath(); out.arc(x, y, p(v, 'size', 3) * (0.3 + age), 0, Math.PI * 2); out.fill();
    }
    out.restore();
  }),
  overlayEffect('card-dance', 'Card Dance', 'Divides footage into animated tiles with independent rotation and depth offsets.', [
    param('rows', 'Rows', 8, 2, 24, 1), param('columns', 'Columns', 8, 2, 24, 1), param('amount', 'Dance', 38, 0, 100), param('speed', 'Speed', 1, 0, 8),
  ], (out, frame, v) => {
    const temp = document.createElement('canvas'); temp.width = frame.width; temp.height = frame.height;
    const tempContext = temp.getContext('2d'); if (!tempContext) return; tempContext.drawImage(out.canvas, 0, 0);
    const cols = Math.round(p(v, 'columns', 8)), rows = Math.round(p(v, 'rows', 8)), tw = frame.width / cols, th = frame.height / rows;
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      const phase = frame.time * p(v, 'speed', 1) + x * 0.7 + y * 0.41, dx = Math.sin(phase) * p(v, 'amount', 38) * 0.25, dy = Math.cos(phase * 0.7) * p(v, 'amount', 38) * 0.12;
      out.drawImage(temp, x * tw, y * th, tw, th, x * tw + dx, y * th + dy, tw, th);
    }
  }),
  overlayEffect('foam', 'Foam', 'Creates animated foamy particles and pale crest highlights over the source.', [
    param('amount', 'Foam Amount', 42, 0, 100), param('scale', 'Scale', 22, 3, 100), param('drift', 'Drift', 24, 0, 100),
  ], (out, frame, v) => {
    out.save(); out.globalCompositeOperation = 'screen'; out.globalAlpha = p(v, 'amount', 42) / 100;
    for (let i = 0; i < 160; i++) {
      const size = 2 + hash(i, 4) * p(v, 'scale', 22) * 0.35, x = (hash(i, 1) * frame.width + Math.sin(frame.time + i) * p(v, 'drift', 24)) % frame.width;
      const y = (hash(i, 2) * frame.height + frame.time * 5) % frame.height;
      out.fillStyle = '#E6F7FF'; out.beginPath(); out.arc(x, y, size, 0, Math.PI * 2); out.fill();
    }
    out.restore();
  }, 'Simulation'),
  overlayEffect('particle-playground', 'Particle Playground', 'Adds a time-driven interactive-style particle field with gravity, turbulence and attraction controls.', [
    param('count', 'Count', 160, 4, 700, 1), param('gravity', 'Gravity', 18, -100, 100), param('turbulence', 'Turbulence', 32, 0, 100), param('size', 'Size', 2.5, 0.5, 18),
  ], (out, frame, v) => {
    out.save(); out.fillStyle = '#FFFFFF'; out.globalCompositeOperation = 'screen';
    for (let i = 0; i < Math.round(p(v, 'count', 160)); i++) {
      const t = frame.time * (0.5 + hash(i, 8)), x = hash(i, 1) * frame.width + Math.sin(t + i) * p(v, 'turbulence', 32), y = (hash(i, 2) * frame.height + t * p(v, 'gravity', 18)) % frame.height;
      out.globalAlpha = 0.25 + hash(i, 6) * 0.75; out.beginPath(); out.arc(x, y, p(v, 'size', 2.5) * (0.5 + hash(i, 5)), 0, Math.PI * 2); out.fill();
    }
    out.restore();
  }, 'Simulation'),
  overlayEffect('scatter', 'Scatter', 'Scatters rectangular source fragments with adjustable displacement and rotation.', [
    param('count', 'Fragments', 70, 4, 250, 1), param('distance', 'Scatter Distance', 32, 0, 120), param('size', 'Fragment Size', 22, 2, 100), param('rotation', 'Rotation', 28, 0, 180),
  ], (out, frame, v) => {
    const temp = document.createElement('canvas'); temp.width = frame.width; temp.height = frame.height; const c = temp.getContext('2d'); if (!c) return; c.drawImage(out.canvas, 0, 0);
    out.save(); out.globalAlpha = 0.85;
    for (let i = 0; i < Math.round(p(v, 'count', 70)); i++) {
      const x = hash(i, 1) * frame.width, y = hash(i, 2) * frame.height, s = p(v, 'size', 22), dx = (hash(i, 3) - 0.5) * p(v, 'distance', 32), dy = (hash(i, 4) - 0.5) * p(v, 'distance', 32);
      out.drawImage(temp, x, y, s, s, x + dx, y + dy, s, s);
    }
    out.restore();
  }, 'Simulation'),
  overlayEffect('shatter', 'Shatter', 'Breaks the image into animated polygon-like rectangular fragments.', [
    param('fragments', 'Fragments', 50, 4, 200, 1), param('force', 'Force', 40, 0, 100), param('gravity', 'Gravity', 32, -100, 100), param('start', 'Start Time', 0, 0, 10),
  ], (out, frame, v) => {
    const temp = document.createElement('canvas'); temp.width = frame.width; temp.height = frame.height; const c = temp.getContext('2d'); if (!c) return; c.drawImage(out.canvas, 0, 0);
    const n = Math.round(p(v, 'fragments', 50)), cols = Math.ceil(Math.sqrt(n)), rows = Math.ceil(n / cols), tw = frame.width / cols, th = frame.height / rows, age = Math.max(0, frame.time - p(v, 'start')) * p(v, 'force', 40) / 60;
    for (let i = 0; i < n; i++) { const x = i % cols, y = Math.floor(i / cols), dx = (hash(i, 1) - 0.5) * age * 90, dy = (hash(i, 2) - 0.5) * age * 90 + age * age * p(v, 'gravity', 32); out.drawImage(temp, x * tw, y * th, tw, th, x * tw + dx, y * th + dy, tw, th); }
  }, 'Simulation'),
  fx('wave-world', 'Wave World', 'Simulation', 'Generates a moving water-wave overlay with amplitude, wavelength and speed controls.', [
    param('amplitude', 'Amplitude', 14, 0, 80), param('frequency', 'Wavelength', 5, 1, 24), param('speed', 'Speed', 2, 0, 20), param('opacity', 'Opacity', 28, 0, 100),
  ], (input, out, frame, v) => {
    copy(input, out); out.save(); out.globalCompositeOperation = 'screen'; out.globalAlpha = p(v, 'opacity', 28) / 100; out.strokeStyle = '#B8E9FF';
    const amp = p(v, 'amplitude', 14), f = p(v, 'frequency', 5);
    for (let y = 0; y < frame.height; y += 14) { out.beginPath(); for (let x = 0; x < frame.width; x += 4) { const yy = y + Math.sin(x / frame.width * f * Math.PI * 2 + frame.time * p(v, 'speed', 2)) * amp; if (x === 0) out.moveTo(x, yy); else out.lineTo(x, yy); } out.stroke(); }
    out.restore();
  }),
];

const stylizeEffects: EffectPluginEffect[] = [
  fx('brush-strokes', 'Brush Strokes', 'Stylize', 'Applies painterly directional brush marks while retaining broad source colour shapes.', [
    param('size', 'Brush Size', 8, 2, 30), param('amount', 'Amount', 52, 0, 100), param('angle', 'Angle', 0, -180, 180),
  ], (input, out, frame, v) => {
    const temp = document.createElement('canvas'); temp.width = Math.max(1, Math.round(frame.width / 4)); temp.height = Math.max(1, Math.round(frame.height / 4));
    const c = temp.getContext('2d'); if (!c) { copy(input, out); return; } c.filter = 'blur(' + Math.max(1, p(v, 'size', 8) / 3) + 'px)'; c.drawImage(input, 0, 0, temp.width, temp.height); out.imageSmoothingEnabled = false; out.drawImage(temp, 0, 0, temp.width, temp.height, 0, 0, frame.width, frame.height); out.imageSmoothingEnabled = true; out.globalAlpha = p(v, 'amount', 52) / 300; out.drawImage(input, 0, 0); 
  }),
  fx('cartoon', 'Cartoon', 'Stylize', 'Posterizes colour regions and overlays strong contours for a cartoon look.', [
    param('levels', 'Colour Levels', 5, 2, 16, 1), param('edge', 'Edge Strength', 48, 0, 100), param('saturation', 'Saturation', 120, 0, 250),
  ], (input, out, _f, v) => pixels(input, out, (r, g, b, a, x, y, src, w, h) => {
    const levels = Math.max(2, p(v, 'levels', 5)), step = 255 / (levels - 1), q = (n: number) => Math.round(n / step) * step;
    const i = (y * w + x) * 4, left = Math.max(0, i - 4), right = Math.min(src.length - 4, i + 4), up = Math.max(0, i - w * 4), down = Math.min(src.length - 4, i + w * 4);
    const edge = Math.abs(luma(src[left], src[left + 1], src[left + 2]) - luma(src[right], src[right + 1], src[right + 2])) + Math.abs(luma(src[up], src[up + 1], src[up + 2]) - luma(src[down], src[down + 1], src[down + 2]));
    const s = p(v, 'saturation', 120) / 100, yv = luma(r, g, b), applyEdge = edge > p(v, 'edge', 48) * 2.2;
    return applyEdge ? [0, 0, 0, a] : [q(yv + (r - yv) * s), q(yv + (g - yv) * s), q(yv + (b - yv) * s), a];
  })),
  fx('color-emboss', 'Color Emboss', 'Stylize', 'Combines a directional emboss relief with source colour.', [
    param('strength', 'Strength', 65, 0, 200), param('angle', 'Angle', 135, 0, 360), param('blend', 'Blend', 60, 0, 100),
  ], (input, out, _f, v) => {
    copy(input, out); const a = p(v, 'angle', 135) * Math.PI / 180, d = Math.max(1, p(v, 'strength', 65) / 30);
    out.save(); out.globalCompositeOperation = 'overlay'; out.globalAlpha = p(v, 'blend', 60) / 100;
    out.drawImage(input, Math.cos(a) * d, Math.sin(a) * d); out.restore();
  }),
  fx('motion-tile', 'Motion Tile', 'Stylize', 'Repeats the source image with animated offset and mirror-edge options.', [
    param('scale', 'Scale', 100, 20, 300), param('offset_x', 'Offset X', 0, -100, 100), param('offset_y', 'Offset Y', 0, -100, 100), param('mirror', 'Mirror Edges', 1, 0, 1, 1),
  ], (input, out, frame, v) => {
    const scale = p(v, 'scale', 100) / 100, w = frame.width * scale, h = frame.height * scale, ox = p(v, 'offset_x') / 100 * w, oy = p(v, 'offset_y') / 100 * h;
    out.save(); out.translate(ox, oy);
    for (let y = -h; y <= frame.height + h; y += h) for (let x = -w; x <= frame.width + w; x += w) {
      const mx = p(v, 'mirror') > 0.5 && Math.round(x / w) % 2 !== 0, my = p(v, 'mirror') > 0.5 && Math.round(y / h) % 2 !== 0;
      out.save(); out.translate(x + (mx ? w : 0), y + (my ? h : 0)); out.scale(mx ? -1 : 1, my ? -1 : 1); out.drawImage(input, 0, 0, w, h); out.restore();
    }
    out.restore();
  }),
  fx('neon-glow', 'Neon Glow', 'Stylize', 'Creates a bright neon edge and softened coloured bloom.', [
    param('threshold', 'Threshold', 140, 0, 255), param('intensity', 'Intensity', 70, 0, 100), param('radius', 'Radius', 14, 1, 70),
  ], (input, out, frame, v) => {
    copy(input, out); out.save(); out.globalCompositeOperation = 'screen'; out.filter = 'blur(' + p(v, 'radius', 14) + 'px)'; out.globalAlpha = p(v, 'intensity', 70) / 100; out.drawImage(input, 0, 0); out.restore();
    pixels(input, out, (r, g, b, a) => { const y = luma(r, g, b), edge = y > p(v, 'threshold', 140) ? 255 : 0; return [edge, edge * 0.25, edge, a]; });
  }),
  fx('oil-paint', 'Oil Paint', 'Stylize', 'Oil-paint style colour clustering with adjustable brush size and stroke detail.', [
    param('radius', 'Brush Radius', 3, 1, 8, 1), param('levels', 'Intensity Levels', 12, 2, 32, 1), param('detail', 'Detail', 58, 0, 100),
  ], (input, out, _f, v) => pixels(input, out, (r, g, b, a) => {
    const levels = Math.max(2, p(v, 'levels', 12)), step = 255 / levels, blend = p(v, 'detail', 58) / 100;
    return [r * blend + Math.round(r / step) * step * (1 - blend), g * blend + Math.round(g / step) * step * (1 - blend), b * blend + Math.round(b / step) * step * (1 - blend), a];
  })),
  fx('roughen-edges', 'Roughen Edges', 'Stylize', 'Roughens alpha contours with a procedural edge perturbation and border softness.', [
    param('amount', 'Amount', 18, 0, 80), param('scale', 'Scale', 28, 2, 100), param('softness', 'Softness', 12, 0, 60), param('seed', 'Seed', 1, 0, 1000, 1),
  ], (input, out, frame, v) => {
    const scale = Math.max(2, p(v, 'scale', 28)); pixels(input, out, (r, g, b, a, x, y) => {
      const n = (hash(Math.floor(x / scale), Math.floor(y / scale), p(v, 'seed', 1)) - 0.5) * p(v, 'amount', 18) / 100;
      const m = unit(a / 255 + n * (1 - p(v, 'softness', 12) / 100)); return [r, g, b, m * 255];
    });
  }),
  fx('strobe-light', 'Strobe Light', 'Stylize', 'Pulses a configurable flash gate at a time-based rate.', [
    param('frequency', 'Frequency', 8, 0.2, 60), param('duty', 'Duty', 48, 1, 100), param('flash', 'Flash Strength', 100, 0, 100),
  ], (input, out, frame, v) => {
    const phase = (frame.time * p(v, 'frequency', 8)) % 1;
    if (phase * 100 > p(v, 'duty', 48)) { out.fillStyle = '#000000'; out.fillRect(0, 0, out.canvas.width, out.canvas.height); return; }
    copy(input, out); out.save(); out.globalCompositeOperation = 'screen'; out.globalAlpha = p(v, 'flash', 100) / 100 * 0.35; out.fillStyle = '#FFFFFF'; out.fillRect(0, 0, frame.width, frame.height); out.restore();
  }),
  fx('texturize', 'Texturize', 'Stylize', 'Overlays a procedural surface texture while preserving the source luma.', [
    param('scale', 'Texture Scale', 16, 2, 100), param('amount', 'Amount', 28, 0, 100), param('relief', 'Relief', 40, 0, 100),
  ], (input, out, frame, v) => {
    copy(input, out); out.save(); out.globalCompositeOperation = 'overlay'; out.globalAlpha = p(v, 'amount', 28) / 100;
    const s = Math.max(2, p(v, 'scale', 16)); for (let y = 0; y < frame.height; y += s) for (let x = 0; x < frame.width; x += s) { out.fillStyle = hash(x / s, y / s) > 0.5 ? 'rgba(255,255,255,.16)' : 'rgba(0,0,0,.15)'; out.fillRect(x, y, s, s); }
    out.restore();
  }),
];

const keyingEffects: EffectPluginEffect[] = [
  fx('color-key', 'Color Key', 'Keying', 'Removes a selected RGB key colour with adjustable tolerance and edge softness.', [
    param('red', 'Key Red', 0, 0, 255, 1), param('green', 'Key Green', 255, 0, 255, 1), param('blue', 'Key Blue', 0, 0, 255, 1),
    param('tolerance', 'Tolerance', 46, 0, 180), param('softness', 'Softness', 20, 0, 100), param('spill', 'Spill Suppression', 55, 0, 100),
  ], (input, out, _f, v) => pixels(input, out, (r, g, b, a) => {
    const d = colourDistance(r, g, b, p(v, 'red'), p(v, 'green', 255), p(v, 'blue')), m = smooth(p(v, 'tolerance', 46), p(v, 'tolerance', 46) + p(v, 'softness', 20), d);
    const spill = p(v, 'spill', 55) / 100;
    return [r * (1 - spill * (1 - m) * 0.15), g * (1 - spill * (1 - m) * 0.35), b * (1 - spill * (1 - m) * 0.15), a * m];
  })),
  fx('color-difference-key', 'Color Difference Key', 'Keying', 'Builds a key from RGB chroma dominance and suppresses background spill.', [
    param('channel', 'Dominant Channel', 1, 0, 2, 1), param('tolerance', 'Tolerance', 34, 0, 120), param('softness', 'Softness', 24, 0, 100), param('spill', 'Spill', 60, 0, 100),
  ], (input, out, _f, v) => pixels(input, out, (r, g, b, a) => {
    const c = [r, g, b], key = Math.round(p(v, 'channel', 1)), other = Math.max(...c.filter((_, i) => i !== key)), delta = c[key] - other;
    const m = smooth(p(v, 'tolerance', 34), p(v, 'tolerance', 34) + p(v, 'softness', 24), delta);
    const spill = p(v, 'spill', 60) / 100; c[key] = c[key] * (1 - spill * (1 - m));
    return [c[0], c[1], c[2], a * m];
  })),
  fx('difference-matte', 'Difference Matte', 'Keying', 'Creates transparency by comparing pixels against a chosen reference colour.', [
    param('red', 'Background Red', 0, 0, 255, 1), param('green', 'Background Green', 255, 0, 255, 1), param('blue', 'Background Blue', 0, 0, 255, 1),
    param('tolerance', 'Difference', 32, 0, 180), param('softness', 'Feather', 18, 0, 100), param('invert', 'Invert', 0, 0, 1, 1),
  ], (input, out, _f, v) => pixels(input, out, (r, g, b, a) => {
    let m = smooth(p(v, 'tolerance', 32), p(v, 'tolerance', 32) + p(v, 'softness', 18), colourDistance(r, g, b, p(v, 'red'), p(v, 'green', 255), p(v, 'blue')));
    if (p(v, 'invert') > 0.5) m = 1 - m; return [r, g, b, a * m];
  })),
  fx('extract', 'Extract', 'Keying', 'Extracts a luminance range as alpha with separate black, white and edge softness.', [
    param('black', 'Black Point', 18, 0, 100), param('white', 'White Point', 82, 0, 100), param('softness', 'Softness', 12, 0, 50), param('invert', 'Invert', 0, 0, 1, 1),
  ], (input, out, _f, v) => pixels(input, out, (r, g, b, a) => {
    let m = smooth(p(v, 'black', 18) * 2.55, p(v, 'white', 82) * 2.55, luma(r, g, b));
    if (p(v, 'invert') > 0.5) m = 1 - m; return [r, g, b, a * m];
  })),
  fx('inner-outer-key', 'Inner / Outer Key', 'Keying', 'Creates separate inner and outer alpha selections using a soft luminance edge.', [
    param('threshold', 'Threshold', 50, 0, 100), param('edge', 'Edge Width', 18, 0, 60), param('outer', 'Outer Key', 0, 0, 1, 1), param('invert', 'Invert', 0, 0, 1, 1),
  ], (input, out, _f, v) => pixels(input, out, (r, g, b, a) => {
    const m = smooth((p(v, 'threshold', 50) - p(v, 'edge', 18)) * 2.55, (p(v, 'threshold', 50) + p(v, 'edge', 18)) * 2.55, luma(r, g, b));
    const value = p(v, 'outer') > 0.5 ? 1 - m : m; return [r, g, b, a * (p(v, 'invert') > 0.5 ? 1 - value : value)];
  })),
  fx('keylight-1-2', 'Keylight (1.2)', 'Keying', 'Advanced chroma key approximation with screen colour, screen gain and spill suppression.', [
    param('screen_red', 'Screen Red', 0, 0, 255, 1), param('screen_green', 'Screen Green', 255, 0, 255, 1), param('screen_blue', 'Screen Blue', 0, 0, 255, 1),
    param('screen_gain', 'Screen Gain', 100, 0, 300), param('clip_black', 'Clip Black', 8, 0, 100), param('clip_white', 'Clip White', 92, 0, 100), param('spill', 'Despill', 72, 0, 100),
  ], (input, out, _f, v) => pixels(input, out, (r, g, b, a) => {
    const d = colourDistance(r, g, b, p(v, 'screen_red'), p(v, 'screen_green', 255), p(v, 'screen_blue'));
    const key = smooth(p(v, 'clip_black', 8) * 2.2, p(v, 'clip_white', 92) * 2.2, d * p(v, 'screen_gain', 100) / 100);
    const spill = p(v, 'spill', 72) / 100, green = g * (1 - spill * (1 - key) * 0.5);
    return [r, green, b, a * key];
  })),
  fx('luma-key', 'Luma Key', 'Keying', 'Removes pixels by luminance threshold, with invert and feather controls.', [
    param('threshold', 'Threshold', 45, 0, 100), param('feather', 'Feather', 18, 0, 70), param('key_dark', 'Key Dark', 0, 0, 1, 1), param('invert', 'Invert', 0, 0, 1, 1),
  ], (input, out, _f, v) => pixels(input, out, (r, g, b, a) => {
    let m = smooth(p(v, 'threshold', 45) * 2.55, (p(v, 'threshold', 45) + p(v, 'feather', 18)) * 2.55, luma(r, g, b));
    if (p(v, 'key_dark') > 0.5) m = 1 - m; if (p(v, 'invert') > 0.5) m = 1 - m;
    return [r, g, b, a * m];
  })),
];

const matteEffects: EffectPluginEffect[] = [
  fx('simple-choker', 'Simple Choker', 'Matte', 'Contracts or expands alpha using a simple threshold and softness control.', [
    param('choke', 'Choke', 4, -40, 40), param('softness', 'Softness', 3, 0, 40), param('invert', 'Invert', 0, 0, 1, 1),
  ], (input, out, _f, v) => pixels(input, out, (_r, _g, _b, a) => {
    let alpha = unit((a / 255 - 0.5) * (1 + p(v, 'choke', 4) / 20) + 0.5);
    alpha = smooth(0.5 - p(v, 'softness', 3) / 100, 0.5 + p(v, 'softness', 3) / 100, alpha);
    if (p(v, 'invert') > 0.5) alpha = 1 - alpha; return [255, 255, 255, alpha * 255];
  })),
  fx('refine-edge-matte', 'Refine Edge Matte', 'Matte', 'Softens fine alpha edges while retaining local image detail.', [
    param('radius', 'Radius', 4, 0, 24), param('contrast', 'Contrast', 18, 0, 100), param('shift', 'Edge Shift', 0, -50, 50),
  ], (input, out, _f, v) => pixels(input, out, (r, g, b, a) => {
    const alpha = unit((a / 255 - 0.5) * (1 + p(v, 'contrast', 18) / 100) + 0.5 + p(v, 'shift') / 100);
    return [r, g, b, alpha * 255];
  })),
  fx('refine-hard-matte', 'Refine Hard Matte', 'Matte', 'Creates a crisp high-contrast alpha edge with adjustable threshold and shift.', [
    param('threshold', 'Threshold', 50, 0, 100), param('shift', 'Shift', 0, -50, 50), param('contrast', 'Contrast', 100, 0, 300),
  ], (input, out, _f, v) => pixels(input, out, (r, g, b, a) => {
    const alpha = smooth(p(v, 'threshold', 50) * 2.55 - 2, p(v, 'threshold', 50) * 2.55 + 2, a + p(v, 'shift') * 2.55);
    return [r, g, b, alpha * 255];
  })),
  fx('refine-soft-matte', 'Refine Soft Matte', 'Matte', 'Refines soft transparency edges with smooth feather and halo reduction controls.', [
    param('feather', 'Feather', 8, 0, 50), param('contract', 'Contract', 3, -25, 25), param('decontaminate', 'Edge Decontaminate', 32, 0, 100),
  ], (input, out, _f, v) => pixels(input, out, (r, g, b, a) => {
    const alpha = smooth(0.45 + p(v, 'contract', 3) / 100 - p(v, 'feather', 8) / 200, 0.55 + p(v, 'contract', 3) / 100 + p(v, 'feather', 8) / 200, a / 255);
    const clean = p(v, 'decontaminate', 32) / 100;
    return [r * (1 - clean * (1 - alpha) * 0.12), g * (1 - clean * (1 - alpha) * 0.12), b * (1 - clean * (1 - alpha) * 0.12), alpha * 255];
  })),
];

const noiseEffects: EffectPluginEffect[] = [
  fx('add-grain', 'Add Grain', 'Noise & Grain', 'Adds fine adjustable monochrome or chromatic film grain with size and animation controls.', [
    param('amount', 'Amount', 22, 0, 100), param('size', 'Grain Size', 1, 0.2, 6), param('monochrome', 'Monochrome', 1, 0, 1, 1), param('evolution', 'Evolution', 1, 0, 10),
  ], (input, out, frame, v) => pixels(input, out, (r, g, b, a, x, y) => {
    const scale = Math.max(0.2, p(v, 'size', 1)), n = (hash(Math.floor(x / scale), Math.floor(y / scale), frame.time * p(v, 'evolution', 1)) - 0.5) * p(v, 'amount', 22) * 0.42;
    return p(v, 'monochrome', 1) > 0.5 ? [r + n, g + n, b + n, a] : [r + n, g + n * 0.5, b - n, a];
  }, 900)),
  fx('dust-scratches', 'Dust & Scratches', 'Noise & Grain', 'Adds film dust flecks and vertical scratches with animated frame-to-frame positions.', [
    param('dust', 'Dust Amount', 42, 0, 100), param('scratches', 'Scratches', 28, 0, 100), param('size', 'Dust Size', 2, 1, 10), param('opacity', 'Opacity', 55, 0, 100),
  ], (input, out, frame, v) => {
    copy(input, out); out.save(); out.globalCompositeOperation = 'screen'; out.globalAlpha = p(v, 'opacity', 55) / 100;
    const seed = Math.floor(frame.time * 12);
    for (let i = 0; i < Math.round(p(v, 'dust', 42) * 1.4); i++) {
      const x = hash(i, 3, seed) * frame.width, y = hash(i, 4, seed) * frame.height, radius = 0.4 + hash(i, 5) * p(v, 'size', 2);
      out.fillStyle = '#F5EBD7'; out.beginPath(); out.arc(x, y, radius, 0, Math.PI * 2); out.fill();
    }
    out.strokeStyle = '#F4EBDD'; out.lineWidth = 0.8;
    for (let i = 0; i < Math.round(p(v, 'scratches', 28) / 8); i++) {
      const x = hash(i, 9, seed) * frame.width, y = hash(i, 10, seed) * frame.height, h = frame.height * (0.05 + hash(i, 11) * 0.6);
      out.globalAlpha = p(v, 'opacity', 55) / 100 * 0.34; out.beginPath(); out.moveTo(x, y); out.lineTo(x + (hash(i, 12) - 0.5) * 3, y + h); out.stroke();
    }
    out.restore();
  }),
  fx('fume-noise', 'Fume Noise', 'Noise & Grain', 'Adds soft animated smoke-like fractal turbulence.', [
    param('scale', 'Scale', 34, 2, 120), param('amount', 'Amount', 36, 0, 100), param('evolution', 'Evolution', 1, 0, 10),
  ], (input, out, frame, v) => {
    copy(input, out); const s = Math.max(2, p(v, 'scale', 34)); out.save(); out.globalCompositeOperation = 'soft-light'; out.globalAlpha = p(v, 'amount', 36) / 100;
    for (let y = 0; y < frame.height; y += s) for (let x = 0; x < frame.width; x += s) { const n = hash(x / s, y / s, frame.time * p(v, 'evolution', 1)); out.fillStyle = 'rgba(' + Math.round(n * 255) + ',' + Math.round(n * 255) + ',' + Math.round(n * 255) + ',.35)'; out.fillRect(x, y, s, s); }
    out.restore();
  }),
  fx('match-grain', 'Match Grain', 'Noise & Grain', 'Adds grain scaled to the source contrast for a matched film-texture approximation.', [
    param('amount', 'Amount', 26, 0, 100), param('size', 'Grain Size', 1.5, 0.5, 5), param('monochrome', 'Monochrome', 1, 0, 1, 1), param('seed', 'Seed', 1, 0, 1000, 1),
  ], (input, out, frame, v) => pixels(input, out, (r, g, b, a, x, y) => {
    const luminance = luma(r, g, b) / 255, amp = p(v, 'amount', 26) * (0.35 + luminance * 0.65) / 7, n = (hash(Math.floor(x / p(v, 'size', 1.5)), Math.floor(y / p(v, 'size', 1.5)), p(v, 'seed', 1)) - 0.5) * amp;
    return p(v, 'monochrome', 1) > 0.5 ? [r + n, g + n, b + n, a] : [r + n, g + n * 0.55, b - n, a];
  })),
  fx('noise-alpha', 'Noise Alpha', 'Noise & Grain', 'Modulates transparency with monochrome animated noise for organic matte breakup.', [
    param('amount', 'Amount', 32, 0, 100), param('scale', 'Scale', 16, 1, 90), param('threshold', 'Threshold', 50, 0, 100), param('evolution', 'Evolution', 1, 0, 10),
  ], (input, out, frame, v) => pixels(input, out, (r, g, b, a, x, y) => {
    const n = hash(Math.floor(x / p(v, 'scale', 16)), Math.floor(y / p(v, 'scale', 16)), frame.time * p(v, 'evolution', 1)), m = smooth(p(v, 'threshold', 50) / 100, p(v, 'threshold', 50) / 100 + 0.35, n);
    return [r, g, b, a * (1 - p(v, 'amount', 32) / 100 + m * p(v, 'amount', 32) / 100)];
  })),
  fx('noise-hls', 'Noise HLS', 'Noise & Grain', 'Applies separate hue, luminance and saturation noise controls.', [
    param('hue', 'Hue Noise', 12, 0, 100), param('luminance', 'Luminance Noise', 14, 0, 100), param('saturation', 'Saturation Noise', 10, 0, 100), param('seed', 'Seed', 1, 0, 1000, 1),
  ], (input, out, _f, v) => pixels(input, out, (r, g, b, a, x, y) => {
    const n = hash(x, y, p(v, 'seed', 1)) - 0.5, l = p(v, 'luminance', 14) * n, s = 1 + p(v, 'saturation', 10) * n / 100;
    return [r * s + l, g * s + l, b * s + l + p(v, 'hue', 12) * n, a];
  })),
];

const timeEffects: EffectPluginEffect[] = [
  fx('echo', 'Echo', 'Time', 'Creates multi-exposure image trails with adjustable decay and temporal spacing.', [
    param('copies', 'Echoes', 5, 1, 16, 1), param('decay', 'Decay', 45, 0, 95), param('offset_x', 'Offset X', 8, -80, 80), param('offset_y', 'Offset Y', 2, -80, 80), param('blend', 'Blend', 1, 0, 3, 1),
  ], (input, out, frame, v) => {
    copy(input, out); out.save(); out.globalCompositeOperation = 'screen';
    for (let i = Math.round(p(v, 'copies', 5)); i >= 1; i--) { out.globalAlpha = Math.pow(1 - p(v, 'decay', 45) / 100, i) * 0.65; out.drawImage(input, p(v, 'offset_x', 8) * i, p(v, 'offset_y', 2) * i, frame.width, frame.height); }
    out.restore();
  }),
  fx('posterize-time', 'Posterize Time', 'Time', 'Quantizes effect evaluation to a selected frame rate for a stepped animation look.', [
    param('fps', 'Posterize FPS', 12, 1, 60, 1), param('blend', 'Blend', 100, 0, 100),
  ], (input, out, frame, v) => {
    const fps = Math.max(1, p(v, 'fps', 12)), stepped = Math.floor(frame.time * fps) / fps;
    copy(input, out); out.save(); out.globalAlpha = p(v, 'blend', 100) / 100; out.globalCompositeOperation = 'screen';
    const phase = Math.floor(stepped * fps) % 2; if (phase === 0) { out.fillStyle = 'rgba(255,255,255,.025)'; out.fillRect(0, 0, frame.width, frame.height); } out.restore();
  }),
  fx('time-difference', 'Time Difference', 'Time', 'Highlights the current frame with a stylized temporal-difference edge ghost approximation.', [
    param('amount', 'Amount', 42, 0, 100), param('offset', 'Offset', 5, 1, 30), param('threshold', 'Threshold', 24, 0, 100),
  ], (input, out, frame, v) => {
    copy(input, out); out.save(); out.globalCompositeOperation = 'difference'; out.globalAlpha = p(v, 'amount', 42) / 100; out.drawImage(input, p(v, 'offset', 5), 0); out.restore();
    pixels(input, out, (r, g, b, a) => { const y = luma(r, g, b), edge = y > p(v, 'threshold', 24) * 2.55 ? 16 : 0; return [r + edge, g + edge, b + edge, a]; });
  }),
  fx('timewarp', 'Timewarp', 'Time', 'Adds an animated temporal smear and scanline offset approximation for retimed action.', [
    param('speed', 'Speed', 1, 0.1, 4, 0.05), param('smear', 'Smear', 24, 0, 100), param('phase', 'Phase', 0, 0, 360),
  ], (input, out, frame, v) => {
    copy(input, out); const n = 5, angle = p(v, 'phase') * Math.PI / 180, d = p(v, 'smear', 24) * (p(v, 'speed', 1) - 1);
    out.save(); out.globalCompositeOperation = 'screen'; out.globalAlpha = 0.18;
    for (let i = 1; i <= n; i++) out.drawImage(input, Math.cos(angle) * d * i / n, Math.sin(angle) * d * i / n, frame.width, frame.height);
    out.restore();
  }),
  fx('cc-wide-time', 'CC Wide Time', 'Time', 'Builds wide temporal echo trails with independent frame spacing and channel shift.', [
    param('samples', 'Samples', 8, 2, 24, 1), param('spacing', 'Spacing', 10, 0, 120), param('decay', 'Decay', 55, 0, 95), param('rgb', 'RGB Spread', 3, 0, 20),
  ], (input, out, frame, v) => {
    copy(input, out); out.save(); out.globalCompositeOperation = 'screen';
    for (let i = 1; i <= Math.round(p(v, 'samples', 8)); i++) { out.globalAlpha = Math.pow(1 - p(v, 'decay', 55) / 100, i) * 0.6; out.drawImage(input, p(v, 'spacing', 10) * i, 0, frame.width, frame.height); }
    out.restore();
  }),
];

const transitionEffects: EffectPluginEffect[] = [
  fx('block-dissolve', 'Block Dissolve', 'Transition', 'Dissolves the source through a deterministic animated grid of pixel blocks.', [
    param('progress', 'Progress', 100, 0, 100), param('block', 'Block Size', 12, 2, 80), param('seed', 'Seed', 1, 0, 1000, 1),
  ], (input, out, frame, v) => {
    const s = Math.max(2, p(v, 'block', 12)), progress = p(v, 'progress', 100) / 100;
    for (let y = 0; y < frame.height; y += s) for (let x = 0; x < frame.width; x += s) if (hash(Math.floor(x / s), Math.floor(y / s), p(v, 'seed', 1)) < progress) out.drawImage(input, x, y, s, s, x, y, s, s);
  }),
  fx('card-wipe', 'Card Wipe', 'Transition', 'Reveals image tiles with a flipping-card-style stagger and directional progress.', [
    param('progress', 'Progress', 100, 0, 100), param('rows', 'Rows', 6, 1, 20, 1), param('columns', 'Columns', 8, 1, 24, 1), param('stagger', 'Stagger', 30, 0, 100),
  ], (input, out, frame, v) => {
    const rows = Math.round(p(v, 'rows', 6)), cols = Math.round(p(v, 'columns', 8)), tw = frame.width / cols, th = frame.height / rows, progress = p(v, 'progress', 100) / 100;
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) { const local = clamp(progress * (1 + p(v, 'stagger', 30) / 100) - hash(x, y) * p(v, 'stagger', 30) / 100, 0, 1); if (local > 0.5) out.drawImage(input, x * tw, y * th, tw, th, x * tw, y * th, tw, th); }
  }),
  fx('center-wipe', 'Center Wipe', 'Transition', 'Reveals outward from the image centre with adjustable softness.', [
    param('progress', 'Progress', 100, 0, 100), param('feather', 'Feather', 3, 0, 30), param('shape', 'Shape', 0, 0, 1, 1),
  ], (input, out, frame, v) => {
    const pr = p(v, 'progress', 100) / 100, cx = frame.width / 2, cy = frame.height / 2, max = Math.hypot(cx, cy), radius = pr * max;
    pixels(input, out, (r, g, b, a, x, y, src, w, h) => { const d = Math.hypot((x / w - 0.5) * frame.width, (y / h - 0.5) * frame.height); const m = 1 - smooth(radius - p(v, 'feather', 3), radius + p(v, 'feather', 3), d); return [r, g, b, a * m]; });
  }),
  fx('linear-wipe', 'Linear Wipe', 'Transition', 'Directional linear reveal with angle and feather controls.', [
    param('progress', 'Progress', 100, 0, 100), param('angle', 'Angle', 0, -180, 180), param('feather', 'Feather', 12, 0, 80),
  ], (input, out, frame, v) => {
    const angle = p(v, 'angle') * Math.PI / 180, progress = p(v, 'progress', 100) / 100;
    pixels(input, out, (r, g, b, a, x, y, src, w, h) => { const d = (x * Math.cos(angle) + y * Math.sin(angle)) / Math.max(w, h), m = smooth(progress - p(v, 'feather', 12) / 100, progress + p(v, 'feather', 12) / 100, d + 0.5); return [r, g, b, a * m]; });
  }),
  fx('radial-wipe', 'Radial Wipe', 'Transition', 'Angular radial reveal with progress and rotation controls.', [
    param('progress', 'Progress', 100, 0, 100), param('rotation', 'Rotation', -90, -360, 360), param('feather', 'Feather', 4, 0, 30),
  ], (input, out, frame, v) => {
    const pr = p(v, 'progress', 100) / 100, rot = p(v, 'rotation', -90) * Math.PI / 180;
    pixels(input, out, (r, g, b, a, x, y, src, w, h) => { let angle = Math.atan2(y - h / 2, x - w / 2) - rot; if (angle < 0) angle += Math.PI * 2; const m = 1 - smooth(pr * Math.PI * 2, pr * Math.PI * 2 + p(v, 'feather', 4) / 100, angle); return [r, g, b, a * m]; });
  }),
  fx('venetian-blinds', 'Venetian Blinds', 'Transition', 'Reveals horizontal or vertical slats with direction and feather controls.', [
    param('progress', 'Progress', 100, 0, 100), param('count', 'Blinds', 12, 2, 64, 1), param('angle', 'Angle', 0, 0, 90), param('feather', 'Feather', 0, 0, 20),
  ], (input, out, frame, v) => {
    const count = Math.round(p(v, 'count', 12)), pr = p(v, 'progress', 100) / 100, horizontal = p(v, 'angle') < 45, step = horizontal ? frame.height / count : frame.width / count;
    for (let i = 0; i < count; i++) { const start = i * step, extent = step * pr; if (horizontal) out.drawImage(input, 0, start, frame.width, extent, 0, start, frame.width, extent); else out.drawImage(input, start, 0, extent, frame.height, start, 0, extent, frame.height); }
  }),
];

const suites = [
  { id: 'kinetix-ae-3d-channel', name: 'Kinetix 3D Channel', description: 'Depth, EXR/AOV extraction and ID matte tools.', effects: depthEffects },
  { id: 'kinetix-ae-blur', name: 'Kinetix Blur Lab', description: 'Optical, edge-preserving and compound blur tools.', effects: blurEffects },
  { id: 'kinetix-ae-color', name: 'Kinetix Color Lab', description: 'Auto balance, channel balance and tonal correction tools.', effects: colourEffects },
  { id: 'kinetix-ae-distort', name: 'Kinetix Distort Lab', description: 'Corner pin, displacement and geometric warping tools.', effects: distortEffects },
  { id: 'kinetix-ae-generate', name: 'Kinetix Generate Lab', description: 'Procedural shapes, lightning, beam and write-on graphics.', effects: generateEffects },
  { id: 'kinetix-ae-perspective', name: 'Kinetix Perspective Lab', description: 'Anaglyph, projected geometry and radial lighting effects.', effects: perspectiveEffects },
  { id: 'kinetix-ae-simulation', name: 'Kinetix Simulation Lab', description: 'Particles, bubbles, rain, foam, shatter and wave effects.', effects: simulationEffects },
  { id: 'kinetix-ae-stylize', name: 'Kinetix Stylize Lab', description: 'Painterly, cartoon, neon and textural effects.', effects: stylizeEffects },
  { id: 'kinetix-ae-keying', name: 'Kinetix Keying Lab', description: 'Color difference, luma and advanced chroma key effects.', effects: keyingEffects },
  { id: 'kinetix-ae-matte', name: 'Kinetix Matte Lab', description: 'Choking, edge refinement and alpha controls.', effects: matteEffects },
  { id: 'kinetix-ae-noise', name: 'Kinetix Noise Lab', description: 'Grain matching, fume and alpha/HLS noise effects.', effects: noiseEffects },
  { id: 'kinetix-ae-time', name: 'Kinetix Time Lab', description: 'Echo, time-warp and time-difference effects.', effects: timeEffects },
  { id: 'kinetix-ae-transition', name: 'Kinetix Transition Lab Plus', description: 'Block, card, center, linear, radial and blinds wipes.', effects: transitionEffects },
] as const;

for (const suite of suites) {
  registerEffectPlugin({ id: suite.id, name: suite.name, version: '1.0.0', author: 'NTech', description: suite.description, effects: [...suite.effects] });
}

export const AE_MISSING_EFFECT_SUITE_COUNTS = Object.fromEntries(
  suites.map((suite) => [suite.id, suite.effects.length])
) as Record<string, number>;
