import type { RotoAiMode } from '../types/editor';
type RotoMatteModelMode = Exclude<RotoAiMode, 'temporal'>;

export type RotoAiDevice = 'webgpu' | 'wasm';
type RotoAiBackend = RotoAiDevice | 'loading' | 'idle';

interface RotoAiImage {
  data: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
  channels?: number;
}
interface GeneralSegmentationResult {
  mask?: RotoAiImage;
}
type PipelineOutput = RotoAiImage | GeneralSegmentationResult;
type RotoAiPipeline = (image: HTMLCanvasElement) => Promise<PipelineOutput[]>;

const pipelinePromises: Record<RotoMatteModelMode, Promise<RotoAiPipeline> | null> = {
  person: null,
  general: null,
};
const activeBackends: Record<RotoMatteModelMode, RotoAiBackend> = {
  person: 'idle',
  general: 'idle',
};

function modelDetails(mode: RotoMatteModelMode): { task: 'background-removal' | 'image-segmentation'; model: string } {
  return mode === 'person'
    ? { task: 'background-removal', model: 'Xenova/modnet' }
    : { task: 'image-segmentation', model: 'Ko033/isnet-general-use-onnx' };
}

async function loadPipeline(mode: RotoMatteModelMode, device: RotoAiDevice): Promise<RotoAiPipeline> {
  const transformers = await import('@huggingface/transformers');
  transformers.env.useBrowserCache = true;
  transformers.env.allowRemoteModels = true;
  const details = modelDetails(mode);
  const segmenter = await transformers.pipeline(details.task, details.model, {
    device,
    dtype: 'q8',
  });
  return segmenter as unknown as RotoAiPipeline;
}

async function getPipeline(mode: RotoMatteModelMode): Promise<RotoAiPipeline> {
  if (pipelinePromises[mode]) return pipelinePromises[mode]!;

  activeBackends[mode] = 'loading';
  pipelinePromises[mode] = (async () => {
    const canTryWebGpu = typeof navigator !== 'undefined' && 'gpu' in navigator;
    if (canTryWebGpu) {
      try {
        const model = await loadPipeline(mode, 'webgpu');
        activeBackends[mode] = 'webgpu';
        return model;
      } catch (error) {
        console.warn(mode + ' Roto AI WebGPU is unavailable; switching to WASM CPU.', error);
      }
    }
    const model = await loadPipeline(mode, 'wasm');
    activeBackends[mode] = 'wasm';
    return model;
  })().catch((error) => {
    activeBackends[mode] = 'idle';
    pipelinePromises[mode] = null;
    throw error;
  });
  return pipelinePromises[mode]!;
}

/** True after the selected pretrained AI model is ready for local inference. */
export function isRotoMatteModelModelReady(mode: RotoAiMode): boolean {
  return activeBackends[mode] === 'webgpu' || activeBackends[mode] === 'wasm';
}

export function getRotoAiBackend(mode: RotoMatteModelMode): RotoAiBackend {
  return activeBackends[mode];
}

/** Bilinear alpha resize preserves soft hair and motion-blur edges. */
export function resizeRotoAlphaMask(
  source: Uint8Array,
  sourceWidth: number,
  sourceHeight: number,
  width: number,
  height: number,
): Uint8Array {
  if (sourceWidth < 1 || sourceHeight < 1 || source.length < sourceWidth * sourceHeight) {
    throw new Error('The AI Roto Brush returned an incomplete alpha mask.');
  }
  const output = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const py = Math.max(0, Math.min(sourceHeight - 1, (y + 0.5) * sourceHeight / height - 0.5));
    const y0 = Math.floor(py), y1 = Math.min(sourceHeight - 1, y0 + 1), ty = py - y0;
    for (let x = 0; x < width; x++) {
      const px = Math.max(0, Math.min(sourceWidth - 1, (x + 0.5) * sourceWidth / width - 0.5));
      const x0 = Math.floor(px), x1 = Math.min(sourceWidth - 1, x0 + 1), tx = px - x0;
      const top = source[y0 * sourceWidth + x0] * (1 - tx) + source[y0 * sourceWidth + x1] * tx;
      const bottom = source[y1 * sourceWidth + x0] * (1 - tx) + source[y1 * sourceWidth + x1] * tx;
      output[y * width + x] = Math.round(top * (1 - ty) + bottom * ty);
    }
  }
  return output;
}

function makeCanvasFromRgba(rgba: Uint8ClampedArray, width: number, height: number): HTMLCanvasElement {
  const source = document.createElement('canvas');
  source.width = width;
  source.height = height;
  const context = source.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Could not create the AI Roto Brush input canvas.');
  context.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);

  // Keep input bounded for the 8 GB target machine. The general model's
  // processor performs its own 1024-square normalization from this preview.
  const scale = Math.min(1, 512 / Math.max(width, height));
  if (scale >= 1) return source;
  const resized = document.createElement('canvas');
  resized.width = Math.max(2, Math.round(width * scale));
  resized.height = Math.max(2, Math.round(height * scale));
  const resizedContext = resized.getContext('2d', { willReadFrequently: true });
  if (!resizedContext) throw new Error('Could not resize the AI Roto Brush input.');
  resizedContext.imageSmoothingEnabled = true;
  resizedContext.imageSmoothingQuality = 'high';
  resizedContext.drawImage(source, 0, 0, resized.width, resized.height);
  return resized;
}

function resolveOutput(mode: RotoAiMode, output: PipelineOutput[]): RotoAiImage {
  const first = output[0];
  if (!first) throw new Error('The pretrained Roto Brush model did not return a matte.');
  if (mode === 'general') {
    const mask = (first as GeneralSegmentationResult).mask;
    if (!mask) throw new Error('The general-object model did not expose its segmentation mask.');
    return mask;
  }
  return first as RotoAiImage;
}

function extractAlpha(image: RotoAiImage): Uint8Array {
  const channels = image.channels ?? 4;
  if (image.width < 1 || image.height < 1 || image.data.length < image.width * image.height * channels) {
    throw new Error('The pretrained Roto Brush model returned an invalid image.');
  }
  const alpha = new Uint8Array(image.width * image.height);
  for (let index = 0; index < alpha.length; index++) {
    const offset = index * channels;
    if (channels === 1) {
      alpha[index] = image.data[offset];
    } else if (channels >= 4) {
      alpha[index] = image.data[offset + 3];
    } else {
      alpha[index] = Math.round(
        image.data[offset] * 0.299 +
        image.data[offset + 1] * 0.587 +
        image.data[offset + 2] * 0.114,
      );
    }
  }
  return alpha;
}

async function runWithFallback(input: HTMLCanvasElement, mode: RotoMatteModelMode): Promise<RotoAiImage> {
  let model = await getPipeline(mode);
  try {
    return resolveOutput(mode, await model(input));
  } catch (error) {
    if (activeBackends[mode] !== 'webgpu') throw error;

    console.warn(mode + ' Roto AI WebGPU inference failed; retrying on WASM.', error);
    pipelinePromises[mode] = null;
    activeBackends[mode] = 'loading';
    model = await loadPipeline(mode, 'wasm');
    activeBackends[mode] = 'wasm';
    pipelinePromises[mode] = Promise.resolve(model);
    return resolveOutput(mode, await model(input));
  }
}

/**
 * Pretrained AI alpha matte for a video/image frame.
 * Person mode uses the 6.6 MB MODNet portrait model; general mode uses the
 * 45.9 MB q8 ISNet salient-object model. Both cache their weights after download.
 */
export async function segmentRotoAiMatteFromRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  mode: RotoMatteModelMode,
): Promise<{ alpha: Uint8Array; backend: RotoAiDevice }> {
  if (typeof document === 'undefined') throw new Error('AI Roto Brush requires the browser canvas runtime.');
  if (width < 2 || height < 2 || rgba.length < width * height * 4) {
    throw new Error('AI Roto Brush needs a readable frame.');
  }
  const input = makeCanvasFromRgba(rgba, width, height);
  const image = await runWithFallback(input, mode);
  const matte = extractAlpha(image);
  const alpha = image.width === width && image.height === height
    ? matte
    : resizeRotoAlphaMask(matte, image.width, image.height, width, height);
  const backend = activeBackends[mode];
  if (backend !== 'webgpu' && backend !== 'wasm') throw new Error('The AI Roto Brush model did not initialize.');
  return { alpha, backend };
}
