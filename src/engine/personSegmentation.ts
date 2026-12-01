import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';

export const PERSON_SEGMENTATION_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/1/selfie_segmenter.tflite';
export const PERSON_SEGMENTATION_WASM_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm';

export interface PersonConfidenceFrame {
  timestampMs: number;
  width: number;
  height: number;
  confidence: Float32Array;
}

export interface PersonSegmentationProvider {
  readonly id: string;
  readonly delegate: 'GPU' | 'CPU';
  segmentVideoFrame(video: HTMLVideoElement, timestampMs: number): Promise<PersonConfidenceFrame>;
  close(): void;
}

export interface MediaPipePersonProviderOptions {
  modelAssetPath?: string;
  wasmRoot?: string;
  delegate?: 'GPU' | 'CPU' | 'auto';
}

export interface MatteFrame {
  frameIndex: number;
  timestampMs: number;
  width: number;
  height: number;
  /** 8-bit alpha matte, 0 = background and 255 = foreground person. */
  alpha: Uint8Array;
}

export interface PersonMatteFrameSink {
  writeFrame(frame: MatteFrame): Promise<void>;
}

export interface SegmentVideoOptions {
  fps: number;
  durationSeconds?: number;
  /** Absolute source-media time at the start of the selected timeline clip. */
  sourceStartSeconds?: number;
  /** Positive constant source playback rate. Reverse and speed ramps are not supported. */
  sourceRate?: number;
  lowThreshold?: number;
  highThreshold?: number;
  /** Blend prior-frame alpha only inside uncertain confidence edges (0..0.5). */
  temporalStability?: number;
  invert?: boolean;
  signal?: AbortSignal;
  onProgress?: (completedFrames: number, totalFrames: number, timestampMs: number) => void;
}

function copyConfidenceMask(mask: { width: number; height: number; getAsFloat32Array: () => Float32Array }): Float32Array {
  const values = mask.getAsFloat32Array();
  return new Float32Array(values);
}

/**
 * Runs MediaPipe's on-device video segmenter. The selfie model emits
 * background/person classes; class 1 is the foreground-person confidence mask.
 * GPU initialisation is attempted first, with a CPU fallback for older systems.
 */
export async function createMediaPipePersonSegmentationProvider(
  options: MediaPipePersonProviderOptions = {}
): Promise<PersonSegmentationProvider> {
  const wasmRoot = options.wasmRoot ?? PERSON_SEGMENTATION_WASM_URL;
  const modelAssetPath = options.modelAssetPath ?? PERSON_SEGMENTATION_MODEL_URL;
  const vision = await FilesetResolver.forVisionTasks(wasmRoot);
  const requested = options.delegate ?? 'auto';
  const delegates: Array<'GPU' | 'CPU'> = requested === 'auto' ? ['GPU', 'CPU'] : [requested];
  let segmenter: ImageSegmenter | null = null;
  let activeDelegate: 'GPU' | 'CPU' | null = null;
  let lastTimestamp = -1;

  let lastError: unknown;
  for (const delegate of delegates) {
    try {
      segmenter = await ImageSegmenter.createFromOptions(vision, {
        baseOptions: { modelAssetPath, delegate },
        runningMode: 'VIDEO',
        outputCategoryMask: false,
        outputConfidenceMasks: true,
      });
      activeDelegate = delegate;
      break;
    } catch (error) {
      lastError = error;
    }
  }
  if (!segmenter || !activeDelegate) {
    throw new Error('Person segmentation could not initialise on GPU or CPU: ' + (lastError instanceof Error ? lastError.message : String(lastError ?? 'unknown error')));
  }

  const labels = segmenter.getLabels().map((label) => label.toLowerCase());
  const personIndex = labels.findIndex((label) => label === 'person' || label.includes('person'));
  // The pinned selfie model defines background at index 0 and person at index 1.
  const resolvedPersonIndex = personIndex >= 0 ? personIndex : labels.length >= 2 ? 1 : 0;
  let closed = false;

  return {
    id: 'mediapipe-selfie-person-segmenter',
    delegate: activeDelegate,
    async segmentVideoFrame(video, timestampMs) {
      if (closed || !segmenter) throw new Error('The person segmentation provider is closed.');
      if (!Number.isFinite(timestampMs) || timestampMs < 0 || timestampMs <= lastTimestamp) {
        throw new Error('Video segmentation timestamps must be finite, non-negative and strictly increasing.');
      }
      if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || video.videoWidth < 1 || video.videoHeight < 1) {
        throw new Error('The selected video frame is not decoded yet.');
      }
      lastTimestamp = timestampMs;
      return await new Promise<PersonConfidenceFrame>((resolve, reject) => {
        try {
          segmenter?.segmentForVideo(video, timestampMs, (result) => {
            const mask = result.confidenceMasks?.[resolvedPersonIndex];
            if (!mask) {
              reject(new Error('The segmentation model did not return a person confidence mask.'));
              return;
            }
            const confidence = copyConfidenceMask(mask);
            if (confidence.length !== mask.width * mask.height) {
              reject(new Error('The segmentation model returned an invalid confidence-mask size.'));
              return;
            }
            resolve({ timestampMs, width: mask.width, height: mask.height, confidence });
          });
        } catch (error) {
          reject(error);
        }
      });
    },
    close() {
      if (closed) return;
      closed = true;
      segmenter?.close();
      segmenter = null;
    },
  };
}

/** Converts model confidence into a soft-edged 8-bit matte without inventing data. */
export function confidenceMaskToAlpha(
  confidence: Float32Array,
  lowThreshold = 0.35,
  highThreshold = 0.65,
  invert = false
): Uint8Array {
  if (!Number.isFinite(lowThreshold) || !Number.isFinite(highThreshold) ||
      lowThreshold < 0 || highThreshold > 1 || highThreshold <= lowThreshold) {
    throw new Error('Matte thresholds must satisfy 0 <= low < high <= 1.');
  }
  const alpha = new Uint8Array(confidence.length);
  const span = highThreshold - lowThreshold;
  for (let i = 0; i < confidence.length; i++) {
    const raw = Number.isFinite(confidence[i]) ? Math.max(0, Math.min(1, confidence[i])) : 0;
    const normalized = Math.max(0, Math.min(1, (raw - lowThreshold) / span));
    const smooth = normalized * normalized * (3 - 2 * normalized);
    const foreground = Math.round(smooth * 255);
    alpha[i] = invert ? 255 - foreground : foreground;
  }
  return alpha;
}

/**
 * Stabilises uncertain edge pixels using the previous frame without carrying
 * confident foreground/background pixels forward. This reduces single-frame
 * confidence flicker, but does not motion-warp the matte and is not optical flow.
 */
export function stabilizePersonMatteAlpha(
  current: Uint8Array,
  confidence: Float32Array,
  previous: Uint8Array | null,
  lowThreshold = 0.35,
  highThreshold = 0.65,
  strength = 0.18
): Uint8Array {
  if (current.length !== confidence.length) {
    throw new Error('Current alpha and confidence arrays must have matching dimensions.');
  }
  if (!Number.isFinite(lowThreshold) || !Number.isFinite(highThreshold) ||
      lowThreshold < 0 || highThreshold > 1 || highThreshold <= lowThreshold) {
    throw new Error('Matte thresholds must satisfy 0 <= low < high <= 1.');
  }
  if (!Number.isFinite(strength) || strength < 0 || strength > 0.5) {
    throw new Error('Temporal matte stability must be between 0 and 0.5.');
  }
  if (!previous || strength === 0) return new Uint8Array(current);
  if (previous.length !== current.length) {
    throw new Error('Previous matte frame dimensions do not match the current frame.');
  }
  const output = new Uint8Array(current);
  const span = highThreshold - lowThreshold;
  for (let index = 0; index < current.length; index++) {
    const value = Number.isFinite(confidence[index])
      ? Math.max(0, Math.min(1, confidence[index]))
      : 0;
    const edgePosition = (value - lowThreshold) / span;
    if (edgePosition <= 0 || edgePosition >= 1) continue;
    const edgeWeight = 1 - Math.abs(edgePosition * 2 - 1);
    const blend = strength * edgeWeight;
    output[index] = Math.round(current[index] * (1 - blend) + previous[index] * blend);
  }
  return output;
}

export interface OpticalFlowMatteWarpResult {
  warpedAlpha: Uint8Array | null;
  meanCorrelation: number;
  sceneCut: boolean;
}

/**
 * Estimates coarse dense motion using local normalized cross-correlation on
 * the reduced-resolution segmentation frames, then backward-warps the prior
 * alpha matte into the current frame. Low-texture blocks are ignored and a
 * low mean correlation is treated as a scene cut rather than ghosted forward.
 *
 * This is a bounded CPU optical-flow approximation for matte propagation,
 * not a general-purpose full-resolution optical-flow solver.
 */
export function warpPreviousPersonMatteWithOpticalFlow(
  previousGray: Uint8Array,
  currentGray: Uint8Array,
  previousAlpha: Uint8Array,
  width: number,
  height: number,
  options: {
    gridSpacing?: number;
    patchRadius?: number;
    maxDisplacement?: number;
    minMeanCorrelation?: number;
  } = {}
): OpticalFlowMatteWarpResult {
  const expected = width * height;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 16 || height < 16 ||
      previousGray.length !== expected || currentGray.length !== expected || previousAlpha.length !== expected) {
    throw new Error('Optical-flow matte inputs must be matching 2D frames of at least 16 × 16 pixels.');
  }
  const gridSpacing = Math.max(8, Math.min(32, Math.round(options.gridSpacing ?? 16)));
  const patchRadius = Math.max(2, Math.min(5, Math.round(options.patchRadius ?? 3)));
  const maxDisplacement = Math.max(1, Math.min(12, Math.round(options.maxDisplacement ?? 6)));
  const minMeanCorrelation = Math.max(-1, Math.min(1, options.minMeanCorrelation ?? 0.18));

  const gridX: number[] = [];
  const gridY: number[] = [];
  for (let y = patchRadius + maxDisplacement; y < height - patchRadius - maxDisplacement; y += gridSpacing) gridY.push(y);
  for (let x = patchRadius + maxDisplacement; x < width - patchRadius - maxDisplacement; x += gridSpacing) gridX.push(x);
  if (!gridX.length || !gridY.length) {
    return { warpedAlpha: null, meanCorrelation: -1, sceneCut: true };
  }

  const vectorsX = new Float32Array(gridX.length * gridY.length);
  const vectorsY = new Float32Array(gridX.length * gridY.length);
  const scores = new Float32Array(gridX.length * gridY.length);
  let scoreTotal = 0;
  let validBlocks = 0;
  const patchSize = (patchRadius * 2 + 1) ** 2;

  for (let gy = 0; gy < gridY.length; gy++) {
    const centerY = gridY[gy];
    for (let gx = 0; gx < gridX.length; gx++) {
      const centerX = gridX[gx];
      let currentMean = 0;
      let previousMeanReference = 0;
      let currentSquare = 0;
      for (let py = -patchRadius; py <= patchRadius; py++) {
        for (let px = -patchRadius; px <= patchRadius; px++) {
          const value = currentGray[(centerY + py) * width + centerX + px];
          currentMean += value;
          currentSquare += value * value;
        }
      }
      currentMean /= patchSize;
      const currentVariance = Math.max(0, currentSquare / patchSize - currentMean * currentMean);
      if (currentVariance < 3.5) continue;

      let bestScore = -1;
      let bestOffsetX = 0;
      let bestOffsetY = 0;
      for (let offsetY = -maxDisplacement; offsetY <= maxDisplacement; offsetY++) {
        for (let offsetX = -maxDisplacement; offsetX <= maxDisplacement; offsetX++) {
          const priorX = centerX + offsetX;
          const priorY = centerY + offsetY;
          let priorMean = 0;
          let covariance = 0;
          let priorSquare = 0;
          let currentCovariance = 0;
          for (let py = -patchRadius; py <= patchRadius; py++) {
            for (let px = -patchRadius; px <= patchRadius; px++) {
              priorMean += previousGray[(priorY + py) * width + priorX + px];
            }
          }
          priorMean /= patchSize;
          for (let py = -patchRadius; py <= patchRadius; py++) {
            for (let px = -patchRadius; px <= patchRadius; px++) {
              const current = currentGray[(centerY + py) * width + centerX + px] - currentMean;
              const prior = previousGray[(priorY + py) * width + priorX + px] - priorMean;
              covariance += current * prior;
              currentCovariance += current * current;
              priorSquare += prior * prior;
            }
          }
          const denominator = Math.sqrt(currentCovariance * priorSquare);
          const score = denominator > 0.0001 ? covariance / denominator : -1;
          if (score > bestScore) {
            bestScore = score;
            bestOffsetX = offsetX;
            bestOffsetY = offsetY;
          }
        }
      }

      const gridIndex = gy * gridX.length + gx;
      if (bestScore > -0.5) {
        // offset is (previous position - current position), which is the
        // backward sampling displacement used to fetch the prior alpha pixel.
        vectorsX[gridIndex] = bestOffsetX;
        vectorsY[gridIndex] = bestOffsetY;
        scores[gridIndex] = bestScore;
        scoreTotal += bestScore;
        validBlocks++;
      }
    }
  }

  const meanCorrelation = validBlocks ? scoreTotal / validBlocks : -1;
  if (!validBlocks || meanCorrelation < minMeanCorrelation) {
    return { warpedAlpha: null, meanCorrelation, sceneCut: true };
  }

  const warpedAlpha = new Uint8Array(expected);
  const interpolate = (x: number, y: number, values: Float32Array): number => {
    const gx = Math.max(0, Math.min(gridX.length - 1, (x - gridX[0]) / gridSpacing));
    const gy = Math.max(0, Math.min(gridY.length - 1, (y - gridY[0]) / gridSpacing));
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const x1 = Math.min(gridX.length - 1, x0 + 1);
    const y1 = Math.min(gridY.length - 1, y0 + 1);
    const tx = gx - x0;
    const ty = gy - y0;
    const a = values[y0 * gridX.length + x0];
    const b = values[y0 * gridX.length + x1];
    const c = values[y1 * gridX.length + x0];
    const d = values[y1 * gridX.length + x1];
    const top = a * (1 - tx) + b * tx;
    const bottom = c * (1 - tx) + d * tx;
    return top * (1 - ty) + bottom * ty;
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offsetX = interpolate(x, y, vectorsX);
      const offsetY = interpolate(x, y, vectorsY);
      const priorX = Math.max(0, Math.min(width - 1, Math.round(x + offsetX)));
      const priorY = Math.max(0, Math.min(height - 1, Math.round(y + offsetY)));
      warpedAlpha[y * width + x] = previousAlpha[priorY * width + priorX];
    }
  }
  return { warpedAlpha, meanCorrelation, sceneCut: false };
}

function toGrayscaleBytes(image: ImageData): Uint8Array {
  const { data, width, height } = image;
  const gray = new Uint8Array(width * height);
  for (let index = 0; index < gray.length; index++) {
    const offset = index * 4;
    gray[index] = Math.round(data[offset] * 0.2126 + data[offset + 1] * 0.7152 + data[offset + 2] * 0.0722);
  }
  return gray;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Person segmentation was cancelled.', 'AbortError');
}

async function seekVideoFrame(video: HTMLVideoElement, timeSeconds: number, signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal);
  if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && Math.abs(video.currentTime - timeSeconds) < 0.0005) return;
  await new Promise<void>((resolve, reject) => {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      if (timeout) clearTimeout(timeout);
      video.removeEventListener('seeked', onDecoded);
      video.removeEventListener('loadeddata', onDecoded);
      video.removeEventListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
    };
    const onDecoded = () => {
      if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
      cleanup();
      resolve();
    };
    const onError = () => { cleanup(); reject(new Error('Could not decode the requested source video frame.')); };
    const onAbort = () => { cleanup(); reject(new DOMException('Person segmentation was cancelled.', 'AbortError')); };
    video.addEventListener('seeked', onDecoded);
    video.addEventListener('loadeddata', onDecoded);
    video.addEventListener('error', onError, { once: true });
    signal?.addEventListener('abort', onAbort, { once: true });
    timeout = setTimeout(() => {
      cleanup();
      reject(new Error('Timed out while decoding a source video frame for person segmentation.'));
    }, 15_000);
    try {
      video.currentTime = timeSeconds;
      if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
          Math.abs(video.currentTime - timeSeconds) < 0.0005) onDecoded();
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

/**
 * Deterministic offline pass: seek and segment every requested frame in order,
 * then stream each matte to a caller-owned sink (disk/IndexedDB). It deliberately
 * avoids retaining a full-resolution long-form matte sequence in RAM.
 */
export async function segmentVideoToPersonMattes(
  video: HTMLVideoElement,
  provider: PersonSegmentationProvider,
  sink: PersonMatteFrameSink,
  options: SegmentVideoOptions
): Promise<{ frameCount: number; fps: number; durationSeconds: number; width: number; height: number; matteWidth: number; matteHeight: number }> {
  const fps = Math.round(options.fps);
  const durationSeconds = options.durationSeconds ?? video.duration;
  const sourceStartSeconds = options.sourceStartSeconds ?? 0;
  const sourceRate = options.sourceRate ?? 1;
  if (!Number.isFinite(fps) || fps < 1 || fps > 60) throw new Error('Choose a segmentation frame rate between 1 and 60 FPS.');
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || !Number.isFinite(video.duration)) {
    throw new Error('The segmentation duration is invalid.');
  }
  if (!Number.isFinite(sourceStartSeconds) || sourceStartSeconds < 0 ||
      !Number.isFinite(sourceRate) || sourceRate <= 0 || sourceRate > 4) {
    throw new Error('Choose a valid positive source start time and constant playback rate.');
  }
  const finalSourceTime = sourceStartSeconds + Math.max(0, durationSeconds - 1 / fps) * sourceRate;
  if (sourceStartSeconds >= video.duration || finalSourceTime >= video.duration + 0.001) {
    throw new Error('The selected clip extends beyond the available source video frames.');
  }
  if (video.videoWidth < 1 || video.videoHeight < 1) throw new Error('The source video has no decoded dimensions.');
  const frameCount = Math.ceil(durationSeconds * fps - 1e-9);
  if (frameCount > 30_000) throw new Error('This segmentation pass exceeds 30,000 frames. Split the source into shorter sections.');
  const low = options.lowThreshold ?? 0.35;
  const high = options.highThreshold ?? 0.65;
  const temporalStability = options.temporalStability ?? 0.18;
  if (!Number.isFinite(temporalStability) || temporalStability < 0 || temporalStability > 0.5) {
    throw new Error('Temporal matte stability must be between 0 and 0.5.');
  }
  let matteWidth = 0;
  let matteHeight = 0;
  let previousAlpha: Uint8Array | null = null;
  let previousGray: Uint8Array | null = null;
  let flowCanvas: HTMLCanvasElement | null = null;
  let flowContext: CanvasRenderingContext2D | null = null;

  for (let frameIndex = 0; frameIndex < frameCount; frameIndex++) {
    throwIfAborted(options.signal);
    const timeSeconds = sourceStartSeconds + (frameIndex / fps) * sourceRate;
    const timestampMs = Math.round(timeSeconds * 1000);
    await seekVideoFrame(video, timeSeconds, options.signal);
    const result = await provider.segmentVideoFrame(video, timestampMs);
    if (result.timestampMs !== timestampMs || result.width < 1 || result.height < 1 ||
        result.confidence.length !== result.width * result.height) {
      throw new Error('The segmentation provider returned an invalid frame or timestamp.');
    }
    if (frameIndex === 0) {
      matteWidth = result.width;
      matteHeight = result.height;
      flowCanvas = document.createElement('canvas');
      flowCanvas.width = matteWidth;
      flowCanvas.height = matteHeight;
      flowContext = flowCanvas.getContext('2d', { willReadFrequently: true });
      if (!flowContext) throw new Error('Could not create the low-resolution optical-flow frame reader.');
    } else if (result.width !== matteWidth || result.height !== matteHeight) {
      throw new Error('The segmentation model changed matte dimensions mid-sequence.');
    }
    const rawAlpha = confidenceMaskToAlpha(result.confidence, low, high, options.invert ?? false);
    let motionWarpedPrevious: Uint8Array | null = null;
    if (temporalStability > 0 && previousAlpha && previousGray && flowContext && flowCanvas) {
      flowContext.drawImage(video, 0, 0, matteWidth, matteHeight);
      const currentGray = toGrayscaleBytes(flowContext.getImageData(0, 0, matteWidth, matteHeight));
      const flow = warpPreviousPersonMatteWithOpticalFlow(
        previousGray,
        currentGray,
        previousAlpha,
        matteWidth,
        matteHeight
      );
      if (!flow.sceneCut) motionWarpedPrevious = flow.warpedAlpha;
      previousGray = currentGray;
    } else if (flowContext && flowCanvas) {
      flowContext.drawImage(video, 0, 0, matteWidth, matteHeight);
      previousGray = toGrayscaleBytes(flowContext.getImageData(0, 0, matteWidth, matteHeight));
    }
    const alpha = stabilizePersonMatteAlpha(
      rawAlpha,
      result.confidence,
      motionWarpedPrevious,
      low,
      high,
      temporalStability
    );
    await sink.writeFrame({
      frameIndex,
      timestampMs,
      width: result.width,
      height: result.height,
      alpha,
    });
    previousAlpha = alpha;
    options.onProgress?.(frameIndex + 1, frameCount, timestampMs);
  }

  return { frameCount, fps, durationSeconds, width: video.videoWidth, height: video.videoHeight, matteWidth, matteHeight };
}
