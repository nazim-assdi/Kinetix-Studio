import type { RotoBrushSeed } from '../types/editor';

export interface RotoSegmentationOptions {
  foregroundSeeds: RotoBrushSeed[];
  backgroundSeeds?: RotoBrushSeed[];
  maxDimension?: number;
  maxPixels?: number;
  iterations?: number;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

function srgbToLinear(value: number): number {
  const channel = value / 255;
  return channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
}

function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  const red = srgbToLinear(r), green = srgbToLinear(g), blue = srgbToLinear(b);
  const x = (red * 0.4124564 + green * 0.3575761 + blue * 0.1804375) / 0.95047;
  const y = red * 0.2126729 + green * 0.7151522 + blue * 0.072175;
  const z = (red * 0.0193339 + green * 0.119192 + blue * 0.9503041) / 1.08883;
  const f = (value: number) => value > 0.008856 ? Math.cbrt(value) : 7.787 * value + 16 / 116;
  const fx = f(x), fy = f(y), fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function squaredDistance(a: number[], b: number[]): number {
  const dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2];
  return dx * dx + dy * dy + dz * dz;
}

function fitColorModels(samples: number[][], maximum = 6): number[][] {
  if (samples.length === 0) return [[50, 0, 0]];
  const count = Math.min(maximum, samples.length);
  const centres: number[][] = [];
  centres.push(samples[0].slice());
  while (centres.length < count) {
    let best = samples[0], bestDistance = -1;
    for (let index = 0; index < samples.length; index += Math.max(1, Math.floor(samples.length / 8000))) {
      const point = samples[index];
      let nearest = Infinity;
      for (const centre of centres) nearest = Math.min(nearest, squaredDistance(point, centre));
      if (nearest > bestDistance) { bestDistance = nearest; best = point; }
    }
    centres.push(best.slice());
  }
  const assignment = new Int16Array(samples.length);
  for (let iteration = 0; iteration < 4; iteration++) {
    const sums = Array.from({ length: count }, () => [0, 0, 0, 0]);
    for (let index = 0; index < samples.length; index++) {
      const sample = samples[index];
      let best = 0, distance = Infinity;
      for (let c = 0; c < count; c++) {
        const next = squaredDistance(sample, centres[c]);
        if (next < distance) { distance = next; best = c; }
      }
      assignment[index] = best;
      sums[best][0] += sample[0]; sums[best][1] += sample[1]; sums[best][2] += sample[2]; sums[best][3]++;
    }
    for (let c = 0; c < count; c++) {
      if (sums[c][3] < 1) continue;
      centres[c][0] = sums[c][0] / sums[c][3];
      centres[c][1] = sums[c][1] / sums[c][3];
      centres[c][2] = sums[c][2] / sums[c][3];
    }
  }
  return centres;
}

class DinicGraph {
  readonly head: Int32Array;
  readonly to: Int32Array;
  readonly next: Int32Array;
  readonly capacity: Int32Array;
  private edgeCount = 0;
  private readonly level: Int32Array;
  private readonly iterator: Int32Array;
  private readonly queue: Int32Array;

  constructor(nodes: number, maximumEdges: number) {
    this.head = new Int32Array(nodes); this.head.fill(-1);
    this.level = new Int32Array(nodes);
    this.iterator = new Int32Array(nodes);
    this.queue = new Int32Array(nodes);
    this.to = new Int32Array(maximumEdges);
    this.next = new Int32Array(maximumEdges);
    this.capacity = new Int32Array(maximumEdges);
  }

  addDirected(from: number, to: number, capacity: number): void {
    if (this.edgeCount + 2 >= this.to.length) throw new Error('Roto Brush graph edge budget exceeded.');
    const edge = this.edgeCount;
    this.to[edge] = to; this.capacity[edge] = Math.max(0, Math.round(capacity));
    this.next[edge] = this.head[from]; this.head[from] = edge;
    this.to[edge + 1] = from; this.capacity[edge + 1] = 0;
    this.next[edge + 1] = this.head[to]; this.head[to] = edge + 1;
    this.edgeCount += 2;
  }

  addUndirected(a: number, b: number, capacity: number): void {
    this.addDirected(a, b, capacity);
    this.addDirected(b, a, capacity);
  }

  private buildLevels(source: number, sink: number): boolean {
    this.level.fill(-1);
    let read = 0, write = 0;
    this.queue[write++] = source; this.level[source] = 0;
    while (read < write) {
      const node = this.queue[read++];
      for (let edge = this.head[node]; edge >= 0; edge = this.next[edge]) {
        const target = this.to[edge];
        if (this.capacity[edge] <= 0 || this.level[target] >= 0) continue;
        this.level[target] = this.level[node] + 1;
        this.queue[write++] = target;
      }
    }
    return this.level[sink] >= 0;
  }

  private push(node: number, sink: number, flow: number): number {
    if (node === sink) return flow;
    for (let edge = this.iterator[node]; edge >= 0; edge = this.next[edge]) {
      this.iterator[node] = edge;
      const target = this.to[edge];
      if (this.capacity[edge] > 0 && this.level[target] === this.level[node] + 1) {
        const sent = this.push(target, sink, Math.min(flow, this.capacity[edge]));
        if (sent > 0) {
          this.capacity[edge] -= sent;
          this.capacity[edge ^ 1] += sent;
          return sent;
        }
      }
      this.iterator[node] = this.next[edge];
    }
    return 0;
  }

  maxFlow(source: number, sink: number): void {
    while (this.buildLevels(source, sink)) {
      this.iterator.set(this.head);
      while (this.push(source, sink, 0x3fffffff) > 0) { /* blocking flow */ }
    }
  }

  sourceReachable(source: number): Uint8Array {
    const reached = new Uint8Array(this.head.length);
    let read = 0, write = 0;
    this.queue[write++] = source; reached[source] = 1;
    while (read < write) {
      const node = this.queue[read++];
      for (let edge = this.head[node]; edge >= 0; edge = this.next[edge]) {
        const target = this.to[edge];
        if (this.capacity[edge] <= 0 || reached[target]) continue;
        reached[target] = 1;
        this.queue[write++] = target;
      }
    }
    return reached;
  }
}

function sampleSeedMask(
  seeds: RotoBrushSeed[],
  width: number,
  height: number,
  radius: number,
  radiusMultiplier = 1
): Uint8Array {
  const mask = new Uint8Array(width * height);
  const shortEdge = Math.min(width, height);
  for (const seed of seeds) {
    const cx = Math.round(clamp(seed.x, 0, 1) * (width - 1));
    const cy = Math.round(clamp(seed.y, 0, 1) * (height - 1));
    const seedRadius = seed.radius === undefined ? radius : seed.radius * shortEdge;
    const r = clamp(Math.round(seedRadius * radiusMultiplier), 2, Math.max(2, Math.round(shortEdge * 0.28)));
    for (let y = Math.max(0, cy - r); y <= Math.min(height - 1, cy + r); y++) {
      for (let x = Math.max(0, cx - r); x <= Math.min(width - 1, cx + r); x++) {
        const dx = x - cx, dy = y - cy;
        if (dx * dx + dy * dy <= r * r) mask[y * width + x] = 1;
      }
    }
  }
  return mask;
}

function minimumModelDistance(point: number[], models: number[][]): number {
  let best = Infinity;
  for (const model of models) best = Math.min(best, squaredDistance(point, model));
  return best;
}

/**
 * Seeded, contrast-sensitive graph-cut foreground extraction.
 * The operation is bounded to a small analysis image so it remains usable on
 * ordinary integrated GPUs / CPUs and 8 GB Windows machines.
 */
export function segmentRotoSubject(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: RotoSegmentationOptions
): Uint8Array {
  if (width < 2 || height < 2 || rgba.length < width * height * 4) {
    throw new Error('Roto Brush needs a readable image frame.');
  }
  if (!options.foregroundSeeds.length) {
    throw new Error('Click the subject once to create a foreground seed.');
  }
  const maximumDimension = clamp(Math.round(options.maxDimension ?? 256), 48, 288);
  // 32k analysis pixels stay bounded for 8 GB systems while preserving more
  // boundary detail than the old 18k-pixel matte.
  const maximumPixels = clamp(Math.round(options.maxPixels ?? 32000), 2304, 32768);
  const scale = Math.min(1, maximumDimension / Math.max(width, height), Math.sqrt(maximumPixels / (width * height)));
  const sw = Math.max(2, Math.round(width * scale));
  const sh = Math.max(2, Math.round(height * scale));
  const count = sw * sh;
  const labs = new Array<number[]>(count);
  const valid = new Uint8Array(count);
  for (let y = 0; y < sh; y++) {
    const sy = Math.min(height - 1, Math.floor((y + 0.5) * height / sh));
    for (let x = 0; x < sw; x++) {
      const sx = Math.min(width - 1, Math.floor((x + 0.5) * width / sw));
      const source = (sy * width + sx) * 4;
      const index = y * sw + x;
      labs[index] = rgbToLab(rgba[source], rgba[source + 1], rgba[source + 2]);
      valid[index] = rgba[source + 3] > 24 ? 1 : 0;
    }
  }

  const foregroundSeeds = sampleSeedMask(options.foregroundSeeds, sw, sh, 4);
  // A wider colour-only sample captures nearby hair/skin/clothing tones without
  // forcing that entire patch to foreground in the graph-cut constraints.
  const foregroundModelSeeds = sampleSeedMask(options.foregroundSeeds, sw, sh, 4, 3);
  const backgroundSeeds = sampleSeedMask(options.backgroundSeeds ?? [], sw, sh, 4);
  const borderSeeds = new Uint8Array(count);
  const borderWidth = Math.max(2, Math.round(Math.min(sw, sh) * 0.018));
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    if (x < borderWidth || y < borderWidth || x >= sw - borderWidth || y >= sh - borderWidth) borderSeeds[y * sw + x] = 1;
  }
  for (let i = 0; i < count; i++) {
    if (!valid[i]) borderSeeds[i] = 1;
    if (foregroundSeeds[i]) borderSeeds[i] = 0;
  }

  const collectModels = (labels: Uint8Array, wanted: number, fallback: number[][]) => {
    const samples: number[][] = [];
    const stride = Math.max(1, Math.floor(count / 6000));
    for (let i = 0; i < count; i += stride) {
      if (valid[i] && labels[i] === wanted) samples.push(labs[i]);
    }
    return samples.length >= 8 ? fitColorModels(samples, 6) : fallback;
  };

  const fgLabels = new Uint8Array(count);
  const bgLabels = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    fgLabels[i] = foregroundSeeds[i];
    bgLabels[i] = borderSeeds[i] || backgroundSeeds[i] ? 1 : 0;
  }
  const fgSamples: number[][] = [];
  const bgSamples: number[][] = [];
  for (let i = 0; i < count; i++) {
    if (foregroundModelSeeds[i] && valid[i]) fgSamples.push(labs[i]);
    if (bgLabels[i] && valid[i]) bgSamples.push(labs[i]);
  }
  if (fgSamples.length === 0) throw new Error('The clicked point is outside the visible foreground layer.');
  const fgInitial = fitColorModels(fgSamples, 6);
  const bgInitial = fitColorModels(bgSamples, 8);
  let fgModels = fgInitial, bgModels = bgInitial;
  let finalLabels = new Uint8Array(count);
  const source = count, sink = count + 1;
  const iterations = Math.max(1, Math.min(3, Math.round(options.iterations ?? 2)));

  // Contrast-sensitive edge weights (beta) are estimated from adjacent pixels.
  let differenceSum = 0, differenceCount = 0;
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    const index = y * sw + x;
    if (x + 1 < sw) { differenceSum += squaredDistance(labs[index], labs[index + 1]); differenceCount++; }
    if (y + 1 < sh) { differenceSum += squaredDistance(labs[index], labs[index + sw]); differenceCount++; }
  }
  const beta = 1 / Math.max(1, 2 * differenceSum / Math.max(1, differenceCount));
  const hard = 100000;

  for (let iteration = 0; iteration < iterations; iteration++) {
    // Each pixel gets a colour-likelihood cost and local edge-preserving smoothness.
    const graph = new DinicGraph(count + 2, count * 22 + 64);
    const fgDistance = new Float32Array(count);
    const bgDistance = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const point = labs[i];
      const df = minimumModelDistance(point, fgModels);
      const db = minimumModelDistance(point, bgModels);
      fgDistance[i] = df; bgDistance[i] = db;
      const fgCost = !valid[i] ? hard : Math.min(500, df / 110);
      const bgCost = !valid[i] ? 0 : Math.min(500, db / 110);
      const fgHard = foregroundSeeds[i] ? 0 : Math.round(fgCost * 10);
      const bgHard = (borderSeeds[i] || backgroundSeeds[i]) ? 0 : Math.round(bgCost * 10);
      graph.addDirected(source, i, foregroundSeeds[i] ? hard : bgHard);
      graph.addDirected(i, sink, (foregroundSeeds[i] ? 0 : hard * 0) + ((borderSeeds[i] || backgroundSeeds[i]) ? hard : fgHard));
    }
    const addPair = (a: number, b: number, distanceFactor = 1) => {
      const difference = squaredDistance(labs[a], labs[b]);
      const weight = (2.9 * Math.exp(-beta * difference)) / distanceFactor;
      graph.addUndirected(a, b, Math.max(1, Math.round(weight * 12)));
    };
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
      const index = y * sw + x;
      if (x + 1 < sw) addPair(index, index + 1);
      if (y + 1 < sh) addPair(index, index + sw);
      if (x + 1 < sw && y + 1 < sh) addPair(index, index + sw + 1, 1.414);
      if (x > 0 && y + 1 < sh) addPair(index, index + sw - 1, 1.414);
    }
    graph.maxFlow(source, sink);
    const reachable = graph.sourceReachable(source);
    for (let i = 0; i < count; i++) finalLabels[i] = reachable[i] && valid[i] ? 1 : 0;

    // Re-estimate foreground/background colour mixtures from the latest cut.
    if (iteration + 1 < iterations) {
      const nextFg = collectModels(finalLabels, 1, fgModels);
      const nextBg = collectModels(finalLabels, 0, bgModels);
      // Do not let an accidental tiny cut erase the original clicked colour model.
      fgModels = nextFg.length ? [...fgInitial, ...nextFg].slice(0, 12) : fgInitial;
      bgModels = nextBg.length ? nextBg : bgModels;
    }
  }

  // Expand the analysis matte with bilinear sampling so its boundary is
  // antialiased instead of becoming a blocky nearest-neighbour silhouette.
  const output = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const py = clamp((y + 0.5) * sh / height - 0.5, 0, sh - 1);
    const y0 = Math.floor(py), y1 = Math.min(sh - 1, y0 + 1), ty = py - y0;
    for (let x = 0; x < width; x++) {
      const px = clamp((x + 0.5) * sw / width - 0.5, 0, sw - 1);
      const x0 = Math.floor(px), x1 = Math.min(sw - 1, x0 + 1), tx = px - x0;
      const top = finalLabels[y0 * sw + x0] * (1 - tx) + finalLabels[y0 * sw + x1] * tx;
      const bottom = finalLabels[y1 * sw + x0] * (1 - tx) + finalLabels[y1 * sw + x1] * tx;
      output[y * width + x] = Math.round((top * (1 - ty) + bottom * ty) * 255);
    }
  }
  return output;
}

/**
 * Blends a pretrained AI matte with the brush-guided graph-cut and enforces
 * the centre of keep/remove strokes, leaving their outer edge soft.
 */
export function combineRotoAiMattes(
  aiAlpha: Uint8Array,
  guidedAlpha: Uint8Array,
  width: number,
  height: number,
  foregroundSeeds: RotoBrushSeed[] = [],
  backgroundSeeds: RotoBrushSeed[] = [],
): Uint8Array {
  const count = width * height;
  if (width < 1 || height < 1 || aiAlpha.length < count || guidedAlpha.length < count) {
    throw new Error('Cannot combine incomplete Roto Brush mattes.');
  }
  const output = new Uint8Array(count);
  for (let index = 0; index < count; index++) {
    output[index] = Math.round(aiAlpha[index] * 0.84 + guidedAlpha[index] * 0.16);
  }
  const shortEdge = Math.min(width, height);
  const applySeeds = (seeds: RotoBrushSeed[], foreground: boolean) => {
    for (const seed of seeds) {
      const cx = clamp(seed.x, 0, 1) * (width - 1);
      const cy = clamp(seed.y, 0, 1) * (height - 1);
      const radius = clamp((seed.radius ?? 0.02) * shortEdge * 0.58, 2, Math.max(2, shortEdge * 0.25));
      const inner = radius * 0.58;
      const left = Math.max(0, Math.floor(cx - radius));
      const right = Math.min(width - 1, Math.ceil(cx + radius));
      const top = Math.max(0, Math.floor(cy - radius));
      const bottom = Math.min(height - 1, Math.ceil(cy + radius));
      for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) {
        const distance = Math.hypot(x - cx, y - cy);
        if (distance > radius) continue;
        const index = y * width + x;
        const strength = distance <= inner ? 1 : 1 - (distance - inner) / Math.max(0.001, radius - inner);
        const target = foreground ? 255 : 0;
        output[index] = Math.round(output[index] * (1 - strength) + target * strength);
      }
    }
  };
  applySeeds(foregroundSeeds, true);
  applySeeds(backgroundSeeds, false);
  return output;
}

export function encodeRotoAlpha(alpha: Uint8Array): string {
  // PackBits-style RLE keeps long video sequences practical. Legacy base64
  // mattes remain readable by decodeRotoAlpha for existing project files.
  const packed: number[] = [];
  let index = 0;
  while (index < alpha.length) {
    let run = 1;
    while (index + run < alpha.length && alpha[index + run] === alpha[index] && run < 128) run++;
    if (run >= 3) {
      packed.push(0x80 | (run - 1), alpha[index]);
      index += run;
      continue;
    }

    const start = index;
    index += run;
    while (index < alpha.length && index - start < 128) {
      let nextRun = 1;
      while (index + nextRun < alpha.length && alpha[index + nextRun] === alpha[index] && nextRun < 3) nextRun++;
      if (nextRun >= 3) break;
      index += Math.min(nextRun, 128 - (index - start));
    }
    const length = index - start;
    packed.push(length - 1);
    for (let offset = start; offset < index; offset++) packed.push(alpha[offset]);
  }

  let binary = '';
  const chunk = 0x6000;
  for (let offset = 0; offset < packed.length; offset += chunk) {
    binary += String.fromCharCode(...packed.slice(offset, Math.min(packed.length, offset + chunk)));
  }
  return 'p1:' + btoa(binary);
}

export function decodeRotoAlpha(encoded: string): Uint8Array {
  if (!encoded.startsWith('p1:')) {
    const binary = atob(encoded);
    const output = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) output[index] = binary.charCodeAt(index);
    return output;
  }

  const binary = atob(encoded.slice(3));
  const packed = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) packed[index] = binary.charCodeAt(index);
  let read = 0, outputLength = 0;
  while (read < packed.length) {
    const control = packed[read++];
    const length = (control & 0x7f) + 1;
    if ((control & 0x80) !== 0) {
      if (read >= packed.length) throw new Error('Invalid compressed Roto Brush matte.');
      read++;
    } else {
      if (read + length > packed.length) throw new Error('Invalid compressed Roto Brush matte.');
      read += length;
    }
    outputLength += length;
    if (outputLength > 100_000_000) throw new Error('Compressed Roto Brush matte is too large.');
  }
  const output = new Uint8Array(outputLength);
  read = 0;
  let write = 0;
  while (read < packed.length) {
    const control = packed[read++];
    const length = (control & 0x7f) + 1;
    if ((control & 0x80) !== 0) {
      output.fill(packed[read++], write, write + length);
    } else {
      output.set(packed.subarray(read, read + length), write);
      read += length;
    }
    write += length;
  }
  return output;
}

/** Applies non-destructive matte choke, feather and edge-contrast controls. */
export function processRotoAlpha(
  source: Uint8Array,
  width: number,
  height: number,
  settings: { feather?: number; choke?: number; edgeContrast?: number } = {}
): Uint8Array {
  const count = Math.min(source.length, Math.max(0, width * height));
  const choke = clamp(settings.choke ?? 0, -12, 12);
  const feather = clamp(settings.feather ?? 1.2, 0, 16);
  const contrast = clamp(settings.edgeContrast ?? 1.2, 0.5, 3);
  let current = new Float32Array(count);
  for (let index = 0; index < count; index++) current[index] = source[index] / 255;

  if (Math.abs(choke) > 0.01 && width > 1 && height > 1) {
    const passes = Math.min(4, Math.max(1, Math.ceil(Math.abs(choke) / 3)));
    const dilate = choke < 0;
    let next = new Float32Array(count);
    for (let pass = 0; pass < passes; pass++) {
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const index = y * width + x;
        let value = dilate ? 0 : 1;
        for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
          const sx = x + ox, sy = y + oy;
          const sample = sx < 0 || sy < 0 || sx >= width || sy >= height ? 0 : current[sy * width + sx];
          value = dilate ? Math.max(value, sample) : Math.min(value, sample);
        }
        next[index] = value;
      }
      const swap = current; current = next; next = swap;
    }
  }

  if (feather > 0.01 && width > 2 && height > 2) {
    const radius = Math.max(1, Math.min(6, Math.round(feather / 2)));
    const horizontal = new Float32Array(count);
    const vertical = new Float32Array(count);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      let sum = 0, n = 0;
      for (let dx = -radius; dx <= radius; dx++) {
        const sx = x + dx;
        if (sx < 0 || sx >= width) continue;
        sum += current[y * width + sx]; n++;
      }
      horizontal[y * width + x] = sum / Math.max(1, n);
    }
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      let sum = 0, n = 0;
      for (let dy = -radius; dy <= radius; dy++) {
        const sy = y + dy;
        if (sy < 0 || sy >= height) continue;
        sum += horizontal[sy * width + x]; n++;
      }
      vertical[y * width + x] = sum / Math.max(1, n);
    }
    const blend = Math.min(0.82, feather / 20);
    for (let index = 0; index < count; index++) current[index] = current[index] * (1 - blend) + vertical[index] * blend;
  }

  const output = new Uint8Array(count);
  for (let index = 0; index < count; index++) {
    const shaped = clamp((current[index] - 0.5) * contrast + 0.5, 0, 1);
    output[index] = Math.round(shaped * 255);
  }
  return output;
}
