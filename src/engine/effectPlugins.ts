import type { EffectDefinition, EffectItem } from '../types/editor';

/**
 * Kinetix Effect Plug-in SDK.
 *
 * Plug-ins are compiled, reviewed TypeScript modules bundled with the desktop
 * application. The SDK deliberately does not eval downloaded JavaScript or load
 * arbitrary native DLLs from the renderer process.
 */
export const KINETIX_EFFECT_SDK_VERSION = '1.0.0';

export interface EffectPluginParameter {
  id: string;
  label: string;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  unit?: string;
}

export interface EffectPluginFrame {
  width: number;
  height: number;
  time: number;
  quality: 'preview' | 'final';
}

export interface EffectPluginEffect {
  id: string;
  name: string;
  category: EffectDefinition['category'];
  description: string;
  parameters: EffectPluginParameter[];
  render: (
    input: HTMLCanvasElement,
    output: CanvasRenderingContext2D,
    frame: EffectPluginFrame,
    params: Readonly<Record<string, number>>
  ) => void;
}

export interface EffectPluginDefinition {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  effects: EffectPluginEffect[];
}

const plugins = new Map<string, EffectPluginDefinition>();

function validatePlugin(plugin: EffectPluginDefinition): void {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(plugin.id) || plugin.id.length > 64) {
    throw new Error('Plug-in id must be a lowercase kebab-case identifier.');
  }
  if (!plugin.name.trim() || !plugin.version.trim() || !plugin.author.trim()) {
    throw new Error('Plug-in name, version and author are required.');
  }
  if (!Array.isArray(plugin.effects) || plugin.effects.length === 0 || plugin.effects.length > 64) {
    throw new Error('A plug-in must provide between 1 and 64 effects.');
  }
  const ids = new Set<string>();
  for (const effect of plugin.effects) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(effect.id) || ids.has(effect.id)) {
      throw new Error('Effect ids must be unique lowercase kebab-case identifiers.');
    }
    ids.add(effect.id);
    if (!effect.name.trim() || !effect.description.trim() || typeof effect.render !== 'function') {
      throw new Error('Each plug-in effect needs a name, description and render function.');
    }
    const parameterIds = new Set<string>();
    for (const parameter of effect.parameters) {
      if (!/^[a-z][a-z0-9_]*$/.test(parameter.id) || parameterIds.has(parameter.id)) {
        throw new Error('Effect parameter ids must be unique safe identifiers.');
      }
      parameterIds.add(parameter.id);
      if (
        !Number.isFinite(parameter.min) ||
        !Number.isFinite(parameter.max) ||
        !Number.isFinite(parameter.step) ||
        !Number.isFinite(parameter.defaultValue) ||
        parameter.min > parameter.max ||
        parameter.step <= 0 ||
        parameter.defaultValue < parameter.min ||
        parameter.defaultValue > parameter.max
      ) {
        throw new Error('Invalid numeric parameter range in effect: ' + effect.id + '/' + parameter.id);
      }
    }
  }
}

/** Register a trusted, compiled effect extension and receive an unregister handle. */
export function registerEffectPlugin(plugin: EffectPluginDefinition): () => void {
  validatePlugin(plugin);
  if (plugins.has(plugin.id)) throw new Error('Plug-in already registered: ' + plugin.id);
  plugins.set(plugin.id, plugin);
  return () => {
    if (plugins.get(plugin.id) === plugin) plugins.delete(plugin.id);
  };
}

export function listRegisteredEffectPlugins(): Array<Pick<EffectPluginDefinition, 'id' | 'name' | 'version' | 'author' | 'description'>> {
  return [...plugins.values()].map(({ id, name, version, author, description }) => ({
    id, name, version, author, description,
  }));
}

export function getRegisteredEffectPlugin(pluginId: string): EffectPluginDefinition | undefined {
  return plugins.get(pluginId);
}

export function getRegisteredPluginEffectDefinitions(): EffectDefinition[] {
  const definitions: EffectDefinition[] = [];
  for (const plugin of plugins.values()) {
    for (const effect of plugin.effects) {
      const defaultParams: Record<string, number> = {};
      const parameterRanges: NonNullable<EffectDefinition['parameterRanges']> = {};
      for (const parameter of effect.parameters) {
        defaultParams[parameter.id] = parameter.defaultValue;
        parameterRanges[parameter.id] = {
          min: parameter.min,
          max: parameter.max,
          step: parameter.step,
        };
      }
      definitions.push({
        type: ('plugin:' + plugin.id + '/' + effect.id) as EffectDefinition['type'],
        name: effect.name,
        category: effect.category,
        description: plugin.name + ' · ' + effect.description,
        defaultParams,
        pluginId: plugin.id,
        pluginEffectId: effect.id,
        parameterRanges,
      });
    }
  }
  return definitions;
}

/** Run an extension effect using only validated animatable numeric parameters. */
export function renderRegisteredPluginEffect(
  item: EffectItem,
  input: HTMLCanvasElement,
  output: CanvasRenderingContext2D,
  frame: EffectPluginFrame
): boolean {
  if (!item.pluginId || !item.pluginEffectId) return false;
  const plugin = plugins.get(item.pluginId);
  const effect = plugin?.effects.find((candidate) => candidate.id === item.pluginEffectId);
  if (!effect) return false;
  const params: Record<string, number> = {};
  for (const parameter of effect.parameters) {
    const raw = item.params[parameter.id] ?? parameter.defaultValue;
    const safe = Number.isFinite(raw) ? raw : parameter.defaultValue;
    params[parameter.id] = Math.max(parameter.min, Math.min(parameter.max, safe));
  }
  effect.render(input, output, frame, params);
  return true;
}

function makePlugin(
  id: string,
  name: string,
  author: string,
  description: string,
  effects: EffectPluginEffect[]
): EffectPluginDefinition {
  return { id, name, author, description, version: '1.0.0', effects };
}

function parameter(
  id: string,
  label: string,
  defaultValue: number,
  min: number,
  max: number,
  step = 0.1
): EffectPluginParameter {
  return { id, label, defaultValue, min, max, step };
}

const opticsEffects: EffectPluginEffect[] = [
  {
    id: 'anamorphic-bloom', name: 'Anamorphic Bloom', category: 'Stylize',
    description: 'Highlight bloom with wide cinematic horizontal spread.',
    parameters: [parameter('intensity', 'Intensity', 65, 0, 200), parameter('radius', 'Radius', 18, 1, 100), parameter('streak', 'Streak', 75, 0, 100)],
    render(input, output, frame, p) {
      output.drawImage(input, 0, 0);
      const intensity = Math.max(0, Math.min(2, p.intensity / 100));
      output.save();
      output.globalCompositeOperation = 'screen';
      output.globalAlpha = intensity * 0.55;
      output.filter = 'blur(' + p.radius + 'px)';
      output.drawImage(input, 0, 0);
      output.filter = 'none';
      output.globalAlpha = intensity * (p.streak / 100) * 0.32;
      output.fillStyle = '#B8DFFF';
      output.fillRect(0, frame.height * 0.49, frame.width, Math.max(1, frame.height * 0.012));
      output.restore();
    },
  },
  {
    id: 'prism-bloom', name: 'Prism Bloom', category: 'Stylize',
    description: 'Soft spectral bloom with RGB fringe accents.',
    parameters: [parameter('amount', 'Amount', 45, 0, 100), parameter('spread', 'Spread', 8, 0, 40)],
    render(input, output, frame, p) {
      output.drawImage(input, 0, 0);
      output.save();
      output.globalCompositeOperation = 'screen';
      output.globalAlpha = p.amount / 250;
      output.drawImage(input, -p.spread, 0);
      output.drawImage(input, p.spread, 0);
      output.globalAlpha = p.amount / 400;
      output.filter = 'blur(' + Math.max(1, p.spread) + 'px)';
      output.drawImage(input, 0, 0);
      output.restore();
    },
  },
  {
    id: 'volumetric-rays', name: 'Volumetric Rays', category: 'Generate',
    description: 'Radial light rays from an adjustable source point.',
    parameters: [parameter('x', 'Source X', 50, 0, 100), parameter('y', 'Source Y', 35, 0, 100), parameter('intensity', 'Intensity', 45, 0, 100)],
    render(input, output, frame, p) {
      output.drawImage(input, 0, 0);
      const x = frame.width * p.x / 100, y = frame.height * p.y / 100;
      const radius = Math.hypot(frame.width, frame.height) * 0.6;
      const ray = output.createRadialGradient(x, y, 1, x, y, radius);
      ray.addColorStop(0, 'rgba(255,246,220,' + (p.intensity / 100 * 0.48) + ')');
      ray.addColorStop(0.22, 'rgba(160,205,255,' + (p.intensity / 100 * 0.14) + ')');
      ray.addColorStop(1, 'rgba(0,0,0,0)');
      output.save();
      output.globalCompositeOperation = 'screen';
      output.fillStyle = ray;
      output.fillRect(0, 0, frame.width, frame.height);
      output.restore();
    },
  },
  {
    id: 'lens-dirt', name: 'Lens Dirt', category: 'Stylize',
    description: 'Subtle lens texture and optical flare specks.',
    parameters: [parameter('amount', 'Amount', 35, 0, 100), parameter('scale', 'Scale', 1, 0.2, 4)],
    render(input, output, frame, p) {
      output.drawImage(input, 0, 0);
      output.save();
      output.globalCompositeOperation = 'screen';
      output.globalAlpha = p.amount / 250;
      for (let i = 0; i < 34; i++) {
        const x = (Math.sin(i * 91.7) * 0.5 + 0.5) * frame.width;
        const y = (Math.cos(i * 47.3) * 0.5 + 0.5) * frame.height;
        const radius = (2 + (i % 5) * 2) * p.scale;
        const dirt = output.createRadialGradient(x, y, 0, x, y, radius);
        dirt.addColorStop(0, 'rgba(255,255,235,0.8)');
        dirt.addColorStop(1, 'rgba(255,255,255,0)');
        output.fillStyle = dirt;
        output.fillRect(x - radius, y - radius, radius * 2, radius * 2);
      }
      output.restore();
    },
  },
];

const analogEffects: EffectPluginEffect[] = [
  {
    id: 'film-halation-pro', name: 'Film Halation Pro', category: 'Noise & Grain',
    description: 'Red-orange highlight halation with controlled bloom.',
    parameters: [parameter('intensity', 'Intensity', 45, 0, 150), parameter('spread', 'Spread', 24, 0, 100)],
    render(input, output, frame, p) {
      output.drawImage(input, 0, 0);
      output.save();
      output.globalCompositeOperation = 'screen';
      output.globalAlpha = Math.min(0.8, p.intensity / 180);
      output.filter = 'blur(' + Math.max(2, p.spread) + 'px)';
      output.drawImage(input, 0, 0);
      output.filter = 'none';
      output.fillStyle = 'rgba(239,68,68,' + Math.min(0.22, p.intensity / 600) + ')';
      output.fillRect(0, 0, frame.width, frame.height);
      output.restore();
    },
  },
  {
    id: 'gate-weave', name: 'Gate Weave', category: 'Distort',
    description: 'Subtle analogue film gate movement over time.',
    parameters: [parameter('amount', 'Amount', 2, 0, 20), parameter('frequency', 'Frequency', 2, 0.1, 12)],
    render(input, output, frame, p) {
      const dx = Math.sin(frame.time * p.frequency * Math.PI * 2) * p.amount;
      const dy = Math.cos(frame.time * p.frequency * 1.37) * p.amount * 0.5;
      output.drawImage(input, 0, 0);
      output.save();
      output.globalAlpha = 0.18;
      output.drawImage(input, dx, dy);
      output.restore();
    },
  },
  {
    id: 'tape-tracking', name: 'Tape Tracking', category: 'Noise & Grain',
    description: 'Analogue tape tracking bands and horizontal instability.',
    parameters: [parameter('amount', 'Amount', 40, 0, 100), parameter('bands', 'Bands', 8, 1, 30, 1)],
    render(input, output, frame, p) {
      output.drawImage(input, 0, 0);
      const count = Math.max(1, Math.round(p.bands));
      const bandHeight = Math.max(2, frame.height / (count * 5));
      output.save();
      for (let i = 0; i < count; i++) {
        const y = ((Math.sin(frame.time * 2 + i * 7.3) + 1) * 0.5) * frame.height;
        const dx = Math.sin(frame.time * 11 + i * 4.3) * p.amount * 0.35;
        output.globalAlpha = 0.32;
        output.drawImage(input, 0, y, frame.width, bandHeight, dx, y, frame.width, bandHeight);
      }
      output.restore();
    },
  },
  {
    id: 'chroma-bleed', name: 'Chroma Bleed', category: 'Channel',
    description: 'Soft colour-channel smearing reminiscent of composite video.',
    parameters: [parameter('amount', 'Amount', 8, 0, 36), parameter('opacity', 'Opacity', 45, 0, 100)],
    render(input, output, frame, p) {
      output.drawImage(input, 0, 0);
      output.save();
      output.globalCompositeOperation = 'screen';
      output.globalAlpha = p.opacity / 300;
      output.drawImage(input, p.amount, 0);
      output.globalAlpha = p.opacity / 420;
      output.drawImage(input, -p.amount, 0);
      output.restore();
    },
  },
];

const designEffects: EffectPluginEffect[] = [
  {
    id: 'neon-outline', name: 'Neon Outline', category: 'Stylize',
    description: 'Bright coloured outer glow for graphic layers.',
    parameters: [parameter('intensity', 'Intensity', 70, 0, 200), parameter('radius', 'Radius', 10, 1, 80)],
    render(input, output, frame, p) {
      output.drawImage(input, 0, 0);
      output.save();
      output.globalCompositeOperation = 'screen';
      output.globalAlpha = p.intensity / 100;
      output.filter = 'blur(' + p.radius + 'px)';
      output.drawImage(input, 0, 0);
      output.filter = 'none';
      output.globalAlpha = Math.min(0.85, p.intensity / 130);
      output.fillStyle = 'rgba(65,220,255,0.22)';
      output.fillRect(0, 0, frame.width, frame.height);
      output.restore();
    },
  },
  {
    id: 'comic-ink', name: 'Comic Ink', category: 'Stylize',
    description: 'Graphic contrast and bold line treatment.',
    parameters: [parameter('contrast', 'Contrast', 145, 80, 260), parameter('saturation', 'Saturation', 135, 0, 250)],
    render(input, output, frame, p) {
      output.save();
      output.filter = 'contrast(' + p.contrast + '%) saturate(' + p.saturation + '%)';
      output.drawImage(input, 0, 0);
      output.restore();
      output.save();
      output.globalCompositeOperation = 'multiply';
      output.globalAlpha = 0.12;
      output.fillStyle = '#222222';
      output.fillRect(0, 0, frame.width, frame.height);
      output.restore();
    },
  },
  {
    id: 'print-dither', name: 'Print Dither', category: 'Stylize',
    description: 'Low-resolution print-style dithering with a threshold control.',
    parameters: [parameter('cell', 'Cell Size', 4, 1, 16, 1), parameter('contrast', 'Contrast', 1.25, 0.2, 3)],
    render(input, output, frame, p) {
      const cell = Math.max(1, Math.round(p.cell));
      const small = document.createElement('canvas');
      small.width = Math.max(1, Math.ceil(frame.width / cell));
      small.height = Math.max(1, Math.ceil(frame.height / cell));
      const smallCtx = small.getContext('2d');
      if (!smallCtx) { output.drawImage(input, 0, 0); return; }
      smallCtx.drawImage(input, 0, 0, small.width, small.height);
      const pixels = smallCtx.getImageData(0, 0, small.width, small.height);
      for (let i = 0; i < pixels.data.length; i += 4) {
        const y = (pixels.data[i] * 0.2126 + pixels.data[i + 1] * 0.7152 + pixels.data[i + 2] * 0.0722) / 255;
        const threshold = Math.max(0, Math.min(1, 0.5 + (y - 0.5) * p.contrast));
        const value = threshold > 0.5 ? 255 : 0;
        pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = value;
      }
      smallCtx.putImageData(pixels, 0, 0);
      output.imageSmoothingEnabled = false;
      output.drawImage(small, 0, 0, frame.width, frame.height);
      output.imageSmoothingEnabled = true;
    },
  },
  {
    id: 'spectral-split', name: 'Spectral Split', category: 'Channel',
    description: 'Controlled RGB fringe for stylized motion graphics.',
    parameters: [parameter('distance', 'Distance', 6, 0, 40), parameter('mix', 'Mix', 40, 0, 100)],
    render(input, output, frame, p) {
      output.drawImage(input, 0, 0);
      output.save();
      output.globalCompositeOperation = 'screen';
      output.globalAlpha = p.mix / 400;
      output.drawImage(input, -p.distance, 0);
      output.drawImage(input, p.distance, 0);
      output.restore();
    },
  },
];


const stereoDepthEffects: EffectPluginEffect[] = [
  {
    id: '2d-to-stereo-3d',
    name: '2D → Stereo 3D Depth',
    category: 'Generate',
    description: 'Creates a lightweight synthetic depth estimate and converts flat footage to red/cyan anaglyph or side-by-side stereo. This is not AI segmentation.',
    parameters: [
      parameter('parallax', 'Parallax', 14, 0, 32, 1),
      parameter('focus_x', 'Focus X', 50, 0, 100, 1),
      parameter('focus_y', 'Focus Y', 46, 0, 100, 1),
      parameter('depth_bias', 'Depth Bias', 0, -100, 100, 1),
      parameter('mode', 'Output Mode (0 Anaglyph / 1 SBS / 2 Depth)', 0, 0, 2, 1),
    ],
    render(input, output, frame, p) {
      // Preview stays below 600k pixels; final export preserves Full HD detail while bounding 4K memory use.
      const sourcePixels = Math.max(1, frame.width * frame.height);
      const pixelBudget = frame.quality === 'final' ? 2_200_000 : 600_000;
      const scale = Math.min(1, Math.sqrt(pixelBudget / sourcePixels));
      const width = Math.max(1, Math.round(frame.width * scale));
      const height = Math.max(1, Math.round(frame.height * scale));
      const sourceCanvas = document.createElement('canvas');
      sourceCanvas.width = width;
      sourceCanvas.height = height;
      const sourceContext = sourceCanvas.getContext('2d', { willReadFrequently: true });
      if (!sourceContext) { output.drawImage(input, 0, 0); return; }
      sourceContext.drawImage(input, 0, 0, width, height);
      const source = sourceContext.getImageData(0, 0, width, height);
      const pixels = source.data;
      const depths = new Float32Array(width * height);
      const focusX = Math.max(0, Math.min(1, p.focus_x / 100));
      const focusY = Math.max(0, Math.min(1, p.focus_y / 100));
      const bias = Math.max(-1, Math.min(1, p.depth_bias / 100));
      const parallax = Math.max(0, Math.min(32, p.parallax)) * scale;
      const clamp = (value: number) => Math.max(0, Math.min(1, value));
      const lumaAt = (x: number, y: number) => {
        const offset = (Math.max(0, Math.min(height - 1, y)) * width + Math.max(0, Math.min(width - 1, x))) * 4;
        return (pixels[offset] * 0.2126 + pixels[offset + 1] * 0.7152 + pixels[offset + 2] * 0.0722) / 255;
      };
      for (let y = 0; y < height; y++) {
        const ny = (y / Math.max(1, height - 1) - focusY) * 2;
        for (let x = 0; x < width; x++) {
          const nx = (x / Math.max(1, width - 1) - focusX) * 2;
          const luma = lumaAt(x, y);
          const edge = Math.min(1, Math.abs(lumaAt(x + 1, y) - lumaAt(x - 1, y)) +
            Math.abs(lumaAt(x, y + 1) - lumaAt(x, y - 1)));
          const centerPrior = 1 - Math.min(1, Math.hypot(nx, ny) * 0.65);
          depths[y * width + x] = clamp(0.52 + (centerPrior - 0.5) * 0.28 +
            (0.5 - luma) * 0.12 + edge * 0.15 + bias * 0.25);
        }
      }
      const resultCanvas = document.createElement('canvas');
      resultCanvas.width = width;
      resultCanvas.height = height;
      const resultContext = resultCanvas.getContext('2d');
      if (!resultContext) { output.drawImage(input, 0, 0); return; }
      const result = resultContext.createImageData(width, height);
      const destination = result.data;
      const mode = Math.max(0, Math.min(2, Math.round(p.mode)));
      const half = Math.floor(width / 2);
      const readChannel = (x: number, y: number, channel: number) => {
        const safeX = Math.max(0, Math.min(width - 1, x));
        return pixels[(y * width + safeX) * 4 + channel];
      };
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const outputIndex = (y * width + x) * 4;
          const eyeX = mode === 1
            ? (x < half ? Math.min(width - 1, x * 2) : Math.min(width - 1, (x - half) * 2 + 1))
            : x;
          const disparity = (depths[y * width + eyeX] - 0.5) * parallax * 2;
          const leftX = Math.round(eyeX + disparity * 0.5);
          const rightX = Math.round(eyeX - disparity * 0.5);
          const originalAlpha = pixels[(eyeX + y * width) * 4 + 3];
          if (mode === 2) {
            const gray = Math.round(depths[eyeX + y * width] * 255);
            destination[outputIndex] = gray;
            destination[outputIndex + 1] = gray;
            destination[outputIndex + 2] = gray;
          } else if (mode === 1) {
            const useLeft = x < half;
            const sampleX = useLeft ? leftX : rightX;
            destination[outputIndex] = readChannel(sampleX, y, 0);
            destination[outputIndex + 1] = readChannel(sampleX, y, 1);
            destination[outputIndex + 2] = readChannel(sampleX, y, 2);
          } else {
            destination[outputIndex] = readChannel(leftX, y, 0);
            destination[outputIndex + 1] = readChannel(rightX, y, 1);
            destination[outputIndex + 2] = readChannel(rightX, y, 2);
          }
          destination[outputIndex + 3] = originalAlpha;
        }
      }
      resultContext.putImageData(result, 0, 0);
      output.drawImage(resultCanvas, 0, 0, frame.width, frame.height);
    },
  },
];

registerEffectPlugin(makePlugin('kinetix-optics', 'Kinetix Optics Suite', 'NTech', 'Cinematic bloom, prism, rays and lens treatments.', opticsEffects));
registerEffectPlugin(makePlugin('kinetix-analogue', 'Kinetix Analogue Suite', 'NTech', 'Film and tape-inspired image processing.', analogEffects));
registerEffectPlugin(makePlugin('kinetix-design', 'Kinetix Design FX', 'NTech', 'Stylized motion-graphics and print effects.', designEffects));
registerEffectPlugin(makePlugin('kinetix-stereo-depth', 'Kinetix Stereo Depth', 'NTech', 'Synthetic depth estimation and stereo image conversion.', stereoDepthEffects));
