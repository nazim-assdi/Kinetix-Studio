import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { createEffectInstance, EFFECT_LIBRARY } from './timelineOps';
import { createTimelineTransition } from './transitions';
import { MEGA_CATALOG } from '../data/megaCatalog';
import type { EffectItem, TimelineClip, TimelineTrack } from '../types/editor';
import { renderRegisteredPluginEffect, listRegisteredEffectPlugins } from './effectPlugins';

import { createMediaCache, renderCompositionFrame, settleNativeOpenFxFrame } from '../renderer/canvasRenderer';

const mediaDir = resolve(process.env.KINETIX_QA_MEDIA_DIR ?? 'artifacts/visual-qa-media');
const reportPath = resolve(process.env.KINETIX_QA_REPORT_PATH ?? 'artifacts/effect-visual-qa-report.json');
const report: {
  startedAt: string;
  finishedAt?: string;
  sources: Record<string, unknown>;
  catalogue: Record<string, unknown>;
  renderResults: Array<Record<string, unknown>>;
  stacks: Array<Record<string, unknown>>;
} = {
  startedAt: new Date().toISOString(),
  sources: {},
  catalogue: {},
  renderResults: [],
  stacks: [],
};

Object.defineProperty(globalThis, 'document', {
  configurable: true,
  writable: true,
  value: {
    createElement(tagName: string) {
      if (tagName.toLowerCase() !== 'canvas') throw new Error('Visual QA only supports canvas elements.');
      return makeCanvas(1, 1);
    },
    createElementNS(_namespace: string, tagName: string) {
      if (tagName.toLowerCase() !== 'path') throw new Error('Visual QA only supports SVG path elements.');
      let data = '';
      return {
        setAttribute(name: string, value: string) { if (name === 'd') data = value; },
        getTotalLength() { return data ? 1000 : 0; },
        getPointAtLength(distance: number) {
          const safe = Math.max(0, Math.min(1000, distance));
          return { x: safe, y: 220 + Math.sin(safe / 105) * 58 };
        },
      };
    },
  },
});

interface QA2dContext {
  getImageData(x: number, y: number, width: number, height: number): { data: Uint8ClampedArray };
  drawImage(image: unknown, ...coordinates: number[]): void;
}
interface CanvasLike {
  width: number;
  height: number;
  getContext(contextId: string, options?: unknown): QA2dContext;
}
function makeCanvas(width: number, height: number): CanvasLike {
  return createCanvas(width, height) as unknown as CanvasLike;
}

function sha256(bytes: Uint8Array | Uint8ClampedArray): string {
  return createHash('sha256').update(Buffer.from(Array.from(bytes))).digest('hex');
}

function pixelMetrics(canvas: CanvasLike) {
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  let alphaPixels = 0;
  let sumLuma = 0;
  let sumLumaSquared = 0;
  let checksum = 0;
  for (let i = 0; i < image.data.length; i += 4) {
    const r = image.data[i], g = image.data[i + 1], b = image.data[i + 2], a = image.data[i + 3];
    if (a > 8) alphaPixels++;
    const luma = r * 0.2126 + g * 0.7152 + b * 0.0722;
    sumLuma += luma;
    sumLumaSquared += luma * luma;
    checksum = (checksum + r * 3 + g * 5 + b * 7 + a * 11) >>> 0;
  }
  const count = canvas.width * canvas.height;
  const mean = sumLuma / count;
  return {
    width: canvas.width,
    height: canvas.height,
    opaqueCoverage: Number((alphaPixels / count).toFixed(5)),
    meanLuma: Number(mean.toFixed(3)),
    lumaDeviation: Number(Math.sqrt(Math.max(0, sumLumaSquared / count - mean * mean)).toFixed(3)),
    checksum,
    pixelSha256: sha256(image.data),
  };
}

async function loadSource(filename: string): Promise<CanvasLike> {
  const path = resolve(mediaDir, filename);
  const imageBytes = readFileSync(path);
  const image = await loadImage(imageBytes);
  const canvas = makeCanvas(image.width, image.height);
  canvas.getContext('2d').drawImage(image, 0, 0);
  return canvas;
}

function renderPlugin(
  item: EffectItem,
  input: CanvasLike,
  time: number,
  quality: 'preview' | 'final' = 'final'
): CanvasLike {
  const output = makeCanvas(input.width, input.height);
  const context = output.getContext('2d');
  const handled = renderRegisteredPluginEffect(
    item,
    input as unknown as HTMLCanvasElement,
    context as unknown as CanvasRenderingContext2D,
    { width: input.width, height: input.height, time, quality }
  );
  assert.equal(handled, true, 'Renderer did not resolve ' + item.pluginId + '/' + item.pluginEffectId);
  return output;
}

function createPluginItem(pluginId: string, effectId: string): EffectItem {
  const type = 'plugin:' + pluginId + '/' + effectId;
  const item = createEffectInstance(type as never);
  assert.equal(item.pluginId, pluginId, 'Incorrect plug-in identity for ' + type);
  assert.equal(item.pluginEffectId, effectId, 'Incorrect effect identity for ' + type);
  return item;
}

test('3D Channel processors use selected source channels and depth-range controls', () => {
  const channelInput = makeCanvas(2, 1);
  const channelContext = channelInput.getContext('2d') as unknown as CanvasRenderingContext2D;
  channelContext.fillStyle = 'rgb(10, 20, 30)';
  channelContext.fillRect(0, 0, 1, 1);
  channelContext.fillStyle = 'rgb(40, 50, 60)';
  channelContext.fillRect(1, 0, 1, 1);
  const extract = createPluginItem('kinetix-ae-3d-channel', '3d-channel-extract');
  extract.params.channel = 2;
  const extracted = renderPlugin(extract, channelInput, 0);
  const extractedPixels = extracted.getContext('2d').getImageData(0, 0, 2, 1).data;
  assert.equal(extractedPixels[0], 30, 'Blue-channel extraction should map blue into grayscale.');
  assert.equal(extractedPixels[4], 60, 'Blue-channel extraction should preserve per-pixel variation.');

  const depthInput = makeCanvas(4, 1);
  const depthContext = depthInput.getContext('2d') as unknown as CanvasRenderingContext2D;
  [0, 100, 180, 255].forEach((value, index) => {
    depthContext.fillStyle = 'rgb(' + value + ',' + value + ',' + value + ')';
    depthContext.fillRect(index, 0, 1, 1);
  });
  const matte = createPluginItem('kinetix-ae-3d-channel', 'depth-matte');
  Object.assign(matte.params, { channel: 0, near: 25, far: 75, feather: 0, invert: 0 });
  const matteOutput = renderPlugin(matte, depthInput, 0);
  const mattePixels = matteOutput.getContext('2d').getImageData(0, 0, 4, 1).data;
  assert.ok(mattePixels[3] < 8 && mattePixels[15] < 8, 'Pixels outside the depth band should be transparent.');
  assert.ok(mattePixels[7] > 240 && mattePixels[11] > 240, 'Pixels inside the depth band should be opaque.');

  const focusInput = makeCanvas(64, 32);
  const focusContext = focusInput.getContext('2d') as unknown as CanvasRenderingContext2D;
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 64; x++) {
      const depth = x < 32 ? 128 : 255;
      const detail = (x + y) % 2 === 0 ? 0 : 255;
      focusContext.fillStyle = 'rgb(' + depth + ',' + detail + ',0)';
      focusContext.fillRect(x, y, 1, 1);
    }
  }
  const dof = createPluginItem('kinetix-ae-3d-channel', 'depth-of-field');
  Object.assign(dof.params, { channel: 1, focus: 50, range: 8, blur: 5, bokeh: 0, invert: 0 });
  const defocused = renderPlugin(dof, focusInput, 0);

  const greenDeviation = (canvas: CanvasLike, xStart: number, xEnd: number): number => {
    const pixels = canvas.getContext('2d').getImageData(0, 0, 64, 32).data;
    const values: number[] = [];
    for (let y = 5; y < 27; y++) for (let x = xStart; x < xEnd; x++) values.push(pixels[(y * 64 + x) * 4 + 1]);
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
  };
  const focusedDetail = greenDeviation(defocused, 4, 28);
  const defocusedDetail = greenDeviation(defocused, 36, 60);
  assert.ok(focusedDetail > defocusedDetail * 1.8, 'Focus Depth/Range must keep the focus band sharper than out-of-focus pixels.');
});

test('visual QA sources are real decoded footage and a 2:1 equirectangular frame', async () => {
  const ordinary = await loadSource('ordinary-footage.png');
  const ordinaryHd = await loadSource('ordinary-footage-1080p.png');
  const immersive = await loadSource('equirectangular-360.png');
  const immersiveHd = await loadSource('equirectangular-360-1920x960.png');
  assert.equal(ordinary.width, 640);
  assert.equal(ordinary.height, 360);
  assert.equal(ordinaryHd.width, 1920);
  assert.equal(ordinaryHd.height, 1080);
  assert.equal(immersive.width, 1024);
  assert.equal(immersive.height, 512);
  assert.equal(immersiveHd.width, 1920);
  assert.equal(immersiveHd.height, 960);
  assert.ok(Math.abs(immersive.width / immersive.height - 2) < 0.001);
  assert.ok(Math.abs(immersiveHd.width / immersiveHd.height - 2) < 0.001);
  const ordinaryMetrics = pixelMetrics(ordinary);
  const ordinaryHdMetrics = pixelMetrics(ordinaryHd);
  const immersiveMetrics = pixelMetrics(immersive);
  const immersiveHdMetrics = pixelMetrics(immersiveHd);
  assert.ok(ordinaryMetrics.lumaDeviation > 8, 'Ordinary footage frame must contain real image detail.');
  assert.ok(ordinaryHdMetrics.lumaDeviation > 8, 'Full-HD ordinary footage frame must contain real image detail.');
  assert.ok(immersiveMetrics.lumaDeviation > 8, '360 test frame must contain visible calibration detail.');
  assert.ok(immersiveHdMetrics.lumaDeviation > 8, 'Full-resolution 360 frame must contain visible calibration detail.');
  report.sources = {
    ordinary: { ...ordinaryMetrics, source: 'Big Buck Bunny 1080p 60fps 30s test clip; CC-BY-3.0' },
    ordinaryFullHd: ordinaryHdMetrics,
    immersive: { ...immersiveMetrics, source: 'Orion360 equirectangular 1024x512 calibration video frame' },
    immersiveFullHd: immersiveHdMetrics,
  };
});

test('2D to stereo depth conversion renders anaglyph, side-by-side and depth-map outputs', () => {
  const input = makeCanvas(96, 64);
  const context = input.getContext('2d') as unknown as CanvasRenderingContext2D;
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 96; x++) {
      const r = Math.round(20 + x * 2.1);
      const g = Math.round(30 + y * 2.2);
      const b = Math.round(210 - x * 1.4);
      context.fillStyle = 'rgb(' + r + ',' + g + ',' + b + ')';
      context.fillRect(x, y, 1, 1);
    }
  }
  const item = createPluginItem('kinetix-stereo-depth', '2d-to-stereo-3d');
  Object.assign(item.params, { parallax: 24, focus_x: 48, focus_y: 45, depth_bias: 8 });
  const anaglyph = renderPlugin(item, input, 0);
  const anaglyphMetrics = pixelMetrics(anaglyph);
  assert.ok(anaglyphMetrics.opaqueCoverage > 0.99);
  assert.notEqual(anaglyphMetrics.pixelSha256, pixelMetrics(input).pixelSha256);

  item.params.mode = 1;
  const sideBySide = renderPlugin(item, input, 0);
  const sideMetrics = pixelMetrics(sideBySide);
  assert.ok(sideMetrics.opaqueCoverage > 0.99);
  assert.notEqual(sideMetrics.pixelSha256, anaglyphMetrics.pixelSha256);

  item.params.mode = 2;
  const depthMap = renderPlugin(item, input, 0);
  const depthMetrics = pixelMetrics(depthMap);
  assert.ok(depthMetrics.opaqueCoverage > 0.99);
  assert.notEqual(depthMetrics.pixelSha256, sideMetrics.pixelSha256);
  report.renderResults.push({
    group: 'stereo-depth-conversion',
    anaglyph: anaglyphMetrics,
    sideBySide: sideMetrics,
    depthMap: depthMetrics,
  });
});

test('custom SVG text-on-path renders real glyph pixels and caches path geometry', () => {
  const track = {
    id: 'text_path_track', name: 'V1', kind: 'video' as const,
    muted: false, solo: false, locked: false, visible: true, height: 72,
  };
  const makeTextClip = (mode: 'none' | 'custom'): TimelineClip => ({
    id: 'text_path_' + mode,
    assetId: 'text_asset',
    trackId: track.id,
    name: 'Custom Path Title',
    kind: 'text',
    start: 0,
    duration: 4,
    sourceIn: 0,
    is3D: false,
    blendMode: 'normal',
    transform: { x: 0, y: 0, z: 0, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100 },
    keyframes: {},
    effects: [],
    volume: 100,
    fadeIn: 0,
    fadeOut: 0,
    colorLabel: '#3B82F6',
    textProps: {
      text: 'KINETIX PATH',
      fontSize: 68,
      fontFamily: 'Arial',
      color: '#FFFFFF',
      fontWeight: 700,
      letterSpacing: 2,
      lineHeight: 82,
      align: 'center',
      textPathMode: mode,
      textPathData: mode === 'custom' ? 'M 0 220 C 250 15 750 425 1000 220' : undefined,
      backgroundEnabled: false,
      strokeEnabled: false,
    },
  });
  const renderTitle = (mode: 'none' | 'custom') => {
    const canvas = makeCanvas(640, 360);
    const mediaCache = createMediaCache();
    const clip = makeTextClip(mode);
    renderCompositionFrame({
      canvas: canvas as unknown as HTMLCanvasElement,
      composition: { name: 'Text Path QA', width: 640, height: 360, fps: 30, duration: 4, backgroundColor: '#101010' },
      tracks: [track],
      clips: [clip],
      playheadTime: 1,
      selectedClipId: null,
      showSafeMargins: false,
      showTransparencyGrid: false,
      isPlaying: false,
      mediaCache,
      drawGizmo: false,
      quality: 'preview',
    });
    return { canvas, mediaCache, clip };
  };
  const straight = renderTitle('none');
  const curved = renderTitle('custom');
  const straightMetrics = pixelMetrics(straight.canvas);
  const curvedMetrics = pixelMetrics(curved.canvas);
  assert.ok(straightMetrics.opaqueCoverage > 0.02, 'Straight title should render visible glyph pixels.');
  assert.ok(curvedMetrics.opaqueCoverage > 0.02, 'Custom SVG path title should render visible glyph pixels.');
  assert.notEqual(curvedMetrics.pixelSha256, straightMetrics.pixelSha256, 'Curved glyph placement must change actual rendered pixels.');
  assert.ok(curved.mediaCache.textPathCaches.has(curved.clip.id), 'Custom SVG path geometry should be cached per text layer.');
  report.renderResults.push({
    group: 'custom-svg-text-path',
    straight: straightMetrics,
    curved: curvedMetrics,
    cachedPath: curved.mediaCache.textPathCaches.has(curved.clip.id),
  });
});

test('catalogue registers 203 bundled plug-in effects across 29 suites', () => {
  const bundled = EFFECT_LIBRARY.filter((definition) => Boolean(definition.pluginId));
  const native = EFFECT_LIBRARY.filter((definition) => !definition.pluginId);
  const plugins = listRegisteredEffectPlugins();
  assert.equal(native.length, 59);
  assert.equal(bundled.length, 203);
  assert.equal(EFFECT_LIBRARY.length, 262);
  assert.equal(plugins.length, 29);
  assert.equal(new Set(bundled.map((effect) => String(effect.pluginId) + '/' + String(effect.pluginEffectId ?? effect.type) )).size, 203);
  assert.ok(bundled.every((effect) => effect.pluginId && effect.pluginEffectId && Object.keys(effect.defaultParams).length > 0));
  report.catalogue = {
    totalEffects: EFFECT_LIBRARY.length,
    nativeEffects: native.length,
    bundledPluginEffects: bundled.length,
    bundledSuites: plugins.map((plugin) => ({ id: plugin.id, name: plugin.name, effectCount: bundled.filter((effect) => effect.pluginId === plugin.id).length })),
  };
});

test('every bundled plug-in renders against an actual ordinary-footage frame', async () => {
  const source = await loadSource('ordinary-footage.png');
  const definitions = EFFECT_LIBRARY.filter((definition) => Boolean(definition.pluginId));
  const results: Array<Record<string, unknown>> = [];
  for (const definition of definitions) {
    const item = createEffectInstance(definition.type);
    if (Object.prototype.hasOwnProperty.call(item.params, 'progress')) item.params.progress = 55;
    const started = performance.now();
    const output = renderPlugin(item, source, 0.375, 'final');
    const elapsedMs = Number((performance.now() - started).toFixed(2));
    const metrics = pixelMetrics(output);
    assert.ok(metrics.opaqueCoverage > 0.001, definition.name + ' produced an empty/transparent frame.');
    assert.ok(metrics.lumaDeviation > 0.01 || metrics.meanLuma > 0.01, definition.name + ' produced a blank frame.');
    results.push({
      pluginId: definition.pluginId,
      effectId: definition.pluginEffectId,
      name: definition.name,
      category: definition.category,
      elapsedMs,
      ...metrics,
    });
  }
  assert.equal(results.length, 203);
  report.renderResults = results;
});

test('shader preset catalogue renders visually distinct looks instead of label-only duplicates', () => {
  const width = 160;
  const height = 90;
  const track: TimelineTrack = {
    id: 'qa-shader-track', name: 'V1', kind: 'video',
    muted: false, solo: false, locked: false, visible: true, height: 72,
  };
  const composition = {
    name: 'Shader Preset Distinction QA', width, height, fps: 30, duration: 2,
    backgroundColor: '#080B12', fitMode: 'contain' as const,
  };
  const baseClip: TimelineClip = {
    id: 'qa-shader-source',
    assetId: 'qa-shader-source',
    trackId: track.id,
    name: 'Chromatic Test Pattern',
    kind: 'solid',
    start: 0,
    duration: 2,
    sourceIn: 0,
    is3D: false,
    blendMode: 'normal',
    transform: { x: 0, y: 0, z: 0, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100 },
    keyframes: {},
    effects: [],
    volume: 100,
    fadeIn: 0,
    fadeOut: 0,
    solidProps: {
      color: '#FFFFFF',
      width,
      height,
      gradient: {
        type: 'linear',
        angle: 24,
        stops: [
          { offset: 0, color: '#F43F5E' },
          { offset: 0.22, color: '#F59E0B' },
          { offset: 0.48, color: '#22C55E' },
          { offset: 0.72, color: '#0EA5E9' },
          { offset: 1, color: '#8B5CF6' },
        ],
      },
    },
    colorLabel: '#64748B',
  };
  const presets = MEGA_CATALOG.filter((item) => item.category === 'Effects');
  assert.ok(presets.length >= 220 && presets.length <= 240, 'The duplicate-free catalogue should retain at least 220 of its 240 curated shader looks.');
  const canvas = makeCanvas(width, height);
  const mediaCache = createMediaCache();
  const hashes = new Set<string>();
  for (const preset of presets) {
    assert.ok(preset.effectType, preset.name + ' must select a concrete renderer.');
    const effect = createEffectInstance(preset.effectType!);
    effect.id = 'qa_' + preset.id;
    effect.name = preset.name;
    effect.params = { ...effect.params, ...(preset.effectParams ?? {}) };
    renderCompositionFrame({
      canvas: canvas as unknown as HTMLCanvasElement,
      composition,
      tracks: [track],
      clips: [{ ...baseClip, id: 'qa_' + preset.id, effects: [effect] }],
      playheadTime: 0.8,
      selectedClipId: null,
      showSafeMargins: false,
      showTransparencyGrid: false,
      isPlaying: false,
      mediaCache,
      drawGizmo: false,
      quality: 'final',
    });
    const metrics = pixelMetrics(canvas);
    assert.ok(metrics.opaqueCoverage > 0.9, preset.name + ' should render a full frame.');
    assert.ok(metrics.lumaDeviation > 1, preset.name + ' should retain visible image detail.');
    hashes.add(metrics.pixelSha256);
    report.renderResults.push({
      group: 'shader-catalogue',
      presetId: preset.id,
      name: preset.name,
      effectType: preset.effectType,
      parameters: preset.effectParams,
      ...metrics,
    });
  }
  assert.ok(hashes.size > 180,
    'Effect catalogue must contain more than 180 visually distinct rendered looks, not only different card names.');
  report.stacks.push({
    label: 'shader-catalogue-visual-distinction',
    presetCount: presets.length,
    uniqueRenderedLooks: hashes.size,
  });
});

test('immersive 360 processors retain a valid equirectangular raster', async () => {
  const source = await loadSource('equirectangular-360.png');
  const ids = [
    'equirectangular-pan',
    'equirectangular-tilt',
    'vr-horizon-level',
    'vr-seam-softener',
    'vr-spherical-vignette',
    'vr-stereo-offset',
  ];
  const results: Array<Record<string, unknown>> = [];
  for (const effectId of ids) {
    const item = createPluginItem('kinetix-immersive-360', effectId);
    const parameterOverrides: Record<string, Record<string, number>> = {
      'equirectangular-pan': { offset: 12, zoom: 100 },
      'equirectangular-tilt': { offset: 8, scale: 110 },
      'vr-horizon-level': { angle: 5, scale: 110 },
      'vr-seam-softener': { width: 10, strength: 75, offset: 3 },
      'vr-spherical-vignette': { amount: 45, midpoint: 55, roundness: 100 },
      'vr-stereo-offset': { separation: 16, mix: 100 },
    };
    Object.assign(item.params, parameterOverrides[effectId]);
    const output = renderPlugin(item, source, 1.25);
    const metrics = pixelMetrics(output);
    assert.equal(output.width, 1024);
    assert.equal(output.height, 512);
    assert.ok(metrics.opaqueCoverage > 0.90, effectId + ' lost most of its panoramic image.');
    assert.ok(metrics.meanLuma > 0.01, effectId + ' returned a black panoramic frame.');
    results.push({ effectId, ...metrics });
  }
  report.renderResults.push(...results.map((result) => ({ group: '360-immersive', ...result })));
});

test('complex real-footage stack renders 10 effects without black frames or invalid pixels', async () => {
  const source = await loadSource('ordinary-footage.png');
  const stack = [
    ['kinetix-optics-pro', 'anamorphic-streak'],
    ['kinetix-optics-pro', 'diffusion-filter'],
    ['kinetix-camera-fx', 'heat-distortion'],
    ['kinetix-camera-fx', 'camera-jitter'],
    ['kinetix-film-lab', 'cinema-grain'],
    ['kinetix-glitch-lab', 'rgb-separation-pro'],
    ['kinetix-glitch-lab', 'signal-tear'],
    ['kinetix-particle-studio', 'spark-particles'],
    ['kinetix-matte-color', 'green-spill-suppressor'],
    ['kinetix-depth-studio', 'depth-fog'],
  ] as const;
  let current = source;
  const started = performance.now();
  for (const [pluginId, effectId] of stack) {
    current = renderPlugin(createPluginItem(pluginId, effectId), current, 0.875);
  }
  const elapsedMs = Number((performance.now() - started).toFixed(2));
  const metrics = pixelMetrics(current);
  assert.ok(metrics.opaqueCoverage > 0.85);
  assert.ok(metrics.lumaDeviation > 0.1);
  report.stacks.push({ label: 'ordinary-footage-10-effect-stack', effectCount: stack.length, elapsedMs, ...metrics });
});

test('360° stack renders multiple immersive effects in sequence', async () => {
  const source = await loadSource('equirectangular-360.png');
  const stack = [
    ['kinetix-immersive-360', 'equirectangular-pan'],
    ['kinetix-immersive-360', 'vr-horizon-level'],
    ['kinetix-immersive-360', 'vr-seam-softener'],
    ['kinetix-immersive-360', 'vr-spherical-vignette'],
    ['kinetix-immersive-360', 'vr-stereo-offset'],
  ] as const;
  let current = source;
  const started = performance.now();
  for (const [pluginId, effectId] of stack) {
    current = renderPlugin(createPluginItem(pluginId, effectId), current, 1.75);
  }
  const elapsedMs = Number((performance.now() - started).toFixed(2));
  const metrics = pixelMetrics(current);
  assert.equal(current.width / current.height, 2);
  assert.ok(metrics.opaqueCoverage > 0.80);
  assert.ok(metrics.lumaDeviation > 0.1);
  report.stacks.push({ label: 'equirectangular-360-5-effect-stack', effectCount: stack.length, elapsedMs, ...metrics });
});

test('time-dependent effects render at distinct frame times', async () => {
  const source = await loadSource('ordinary-footage.png');
  const ids = [
    ['kinetix-camera-fx', 'camera-jitter'],
    ['kinetix-camera-fx', 'lens-breathing'],
    ['kinetix-camera-fx', 'heat-distortion'],
    ['kinetix-film-lab', 'cinema-grain'],
    ['kinetix-film-lab', 'film-scratches'],
    ['kinetix-time-studio', 'frame-flicker'],
    ['kinetix-particle-studio', 'starfield-generator'],
    ['kinetix-particle-studio', 'spark-particles'],
    ['kinetix-particle-studio', 'snow-generator'],
    ['kinetix-particle-studio', 'rain-generator'],
    ['kinetix-particle-studio', 'energy-rings'],
  ] as const;
  const results: Array<Record<string, unknown>> = [];
  for (const [pluginId, effectId] of ids) {
    const item = createPluginItem(pluginId, effectId);
    const first = pixelMetrics(renderPlugin(item, source, 0.125));
    const later = pixelMetrics(renderPlugin(item, source, 1.625));
    results.push({
      pluginId,
      effectId,
      frame0Checksum: first.checksum,
      frame1Checksum: later.checksum,
      animatedOutputChanged: first.pixelSha256 !== later.pixelSha256,
    });
  }
  assert.ok(results.some((result) => result.animatedOutputChanged), 'No time-dependent effect changed between frames.');
  report.renderResults.push(...results.map((result) => ({ group: 'temporal-sampling', ...result })));
});


test('Full-HD 1920x1080 footage survives a 10-effect finishing stack', async () => {
  const source = await loadSource('ordinary-footage-1080p.png');
  const stack = [
    ['kinetix-optics-pro', 'anamorphic-streak'],
    ['kinetix-optics-pro', 'diffusion-filter'],
    ['kinetix-camera-fx', 'heat-distortion'],
    ['kinetix-film-lab', 'cinema-grain'],
    ['kinetix-glitch-lab', 'rgb-separation-pro'],
    ['kinetix-particle-studio', 'spark-particles'],
    ['kinetix-matte-color', 'green-spill-suppressor'],
    ['kinetix-depth-studio', 'depth-fog'],
    ['kinetix-utility-pack', 'gamma-correction'],
    ['kinetix-text-motion', 'text-bevel-light'],
  ] as const;
  let current = source;
  const started = performance.now();
  for (const [pluginId, effectId] of stack) current = renderPlugin(createPluginItem(pluginId, effectId), current, 0.875);
  const elapsedMs = Number((performance.now() - started).toFixed(2));
  const metrics = pixelMetrics(current);
  assert.equal(current.width, 1920);
  assert.equal(current.height, 1080);
  assert.ok(metrics.opaqueCoverage > 0.85);
  assert.ok(metrics.lumaDeviation > 0.1);
  report.stacks.push({ label: 'full-hd-ordinary-10-effect-stack', effectCount: stack.length, elapsedMs, ...metrics });
});

test('1920x960 equirectangular 360 footage survives an immersive finishing stack', async () => {
  const source = await loadSource('equirectangular-360-1920x960.png');
  const stack = [
    ['kinetix-immersive-360', 'equirectangular-pan'],
    ['kinetix-immersive-360', 'vr-horizon-level'],
    ['kinetix-immersive-360', 'vr-seam-softener'],
    ['kinetix-immersive-360', 'vr-spherical-vignette'],
    ['kinetix-immersive-360', 'vr-stereo-offset'],
  ] as const;
  let current = source;
  const started = performance.now();
  for (const [pluginId, effectId] of stack) current = renderPlugin(createPluginItem(pluginId, effectId), current, 1.75);
  const elapsedMs = Number((performance.now() - started).toFixed(2));
  const metrics = pixelMetrics(current);
  assert.equal(current.width, 1920);
  assert.equal(current.height, 960);
  assert.equal(current.width / current.height, 2);
  assert.ok(metrics.opaqueCoverage > 0.80);
  assert.ok(metrics.lumaDeviation > 0.1);
  report.stacks.push({ label: 'full-hd-360-5-effect-stack', effectCount: stack.length, elapsedMs, ...metrics });
});

test('six text motion effects render with alpha on a transparent title source', () => {
  const source = makeCanvas(640, 360);
  const context = source.getContext('2d') as unknown as CanvasRenderingContext2D;
  context.clearRect(0, 0, 640, 360);
  context.font = 'bold 112px sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = '#FFFFFF';
  context.fillText('KINETIX', 320, 180);
  assert.ok(pixelMetrics(source).opaqueCoverage > 0.05, 'Synthetic title layer should contain glyph pixels.');
  const ids = [
    'type-reveal-matte',
    'text-caret-pulse',
    'text-outline-matte',
    'text-bevel-light',
    'kinetic-tracking',
    'title-shadow-extrude',
  ];
  for (const effectId of ids) {
    const item = createPluginItem('kinetix-text-motion', effectId);
    if (effectId === 'type-reveal-matte') item.params.progress = 55;
    if (effectId === 'text-caret-pulse') item.params.height = 72;
    const output = renderPlugin(item, source, 0.125);
    const metrics = pixelMetrics(output);
    assert.ok(metrics.opaqueCoverage > 0.001, effectId + ' produced no visible title pixels.');
    report.renderResults.push({ group: 'transparent-title', effectId, ...metrics });
  }
});

test('every bundled edit-point transition renders on an actual two-clip timeline', () => {
  const width = 160;
  const height = 90;
  const track: TimelineTrack = {
    id: 'qa-transition-track', name: 'V1', kind: 'video',
    muted: false, solo: false, locked: false, visible: true, height: 72,
  };
  const baseClip = (id: string, start: number, color: string): TimelineClip => ({
    id, assetId: id, trackId: track.id, name: id, kind: 'solid',
    start, duration: 2, sourceIn: 0, is3D: false, blendMode: 'normal',
    transform: { x: 0, y: 0, z: 0, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100 },
    keyframes: {}, effects: [], volume: 100, fadeIn: 0, fadeOut: 0,
    solidProps: { color, width, height }, colorLabel: '#64748B',
  });
  const outgoing = baseClip('qa-transition-outgoing', 0, '#E5484D');
  const incomingBase = baseClip('qa-transition-incoming', 2, '#1F9B82');
  const composition = {
    name: 'Transition Integration QA', width, height, fps: 30, duration: 4,
    backgroundColor: '#080B12', fitMode: 'contain' as const,
  };
  const canvas = makeCanvas(width, height);
  const mediaCache = createMediaCache();
  const referenceOutgoing = makeCanvas(width, height);
  const referenceIncoming = makeCanvas(width, height);
  const referenceOptions = {
    composition,
    tracks: [track],
    selectedClipId: null,
    showSafeMargins: false,
    showTransparencyGrid: false,
    isPlaying: false,
    mediaCache,
    drawGizmo: false,
    renderScale: 1,
    quality: 'final' as const,
  };
  renderCompositionFrame({ ...referenceOptions, canvas: referenceOutgoing as unknown as HTMLCanvasElement, clips: [outgoing], playheadTime: 1 });
  const outgoingHash = pixelMetrics(referenceOutgoing).pixelSha256;
  renderCompositionFrame({ ...referenceOptions, canvas: referenceIncoming as unknown as HTMLCanvasElement, clips: [incomingBase], playheadTime: 3 });
  const incomingHash = pixelMetrics(referenceIncoming).pixelSha256;
  const presets = MEGA_CATALOG.filter((item) => item.category === 'Transition');
  assert.ok(presets.length >= 460, 'All generated transition families must be present.');
  const testedStyles = new Set<string>();
  const testedDirections = new Set<string>();
  const outputHashes = new Set<string>();
  const representativeStyleHashes = new Map<string, string>();

  for (const item of presets) {
    const transition = createTimelineTransition(item, composition.fps);
    testedStyles.add(transition.style);
    testedDirections.add(transition.direction);
    const incoming: TimelineClip = {
      ...incomingBase,
      transitionIn: { ...transition, duration: Math.max(0.12, Math.min(1.2, transition.duration)) },
    };
    for (const phase of [0.28, 0.72]) {
      const playheadTime = incoming.start + (phase - 0.5) * incoming.transitionIn!.duration;
      renderCompositionFrame({
        canvas: canvas as unknown as HTMLCanvasElement,
        composition,
        tracks: [track],
        clips: [outgoing, incoming],
        playheadTime,
        selectedClipId: null,
        showSafeMargins: false,
        showTransparencyGrid: false,
        isPlaying: false,
        mediaCache,
        drawGizmo: false,
        renderScale: 1,
        quality: 'final',
      });
      const metrics = pixelMetrics(canvas);
      assert.ok(metrics.opaqueCoverage > 0.9, item.name + ' should fill the edit frame at phase ' + phase);
      assert.ok(metrics.pixelSha256.length === 64, item.name + ' should produce a complete pixel frame');
      assert.notEqual(metrics.pixelSha256, outgoingHash, item.name + ' must change the outgoing source frame');
      assert.notEqual(metrics.pixelSha256, incomingHash, item.name + ' must change the incoming source frame');
      outputHashes.add(metrics.pixelSha256);
      if (transition.direction === 'right' && Math.abs(transition.intensity - 0.9) < 0.0001 && phase === 0.28) {
        representativeStyleHashes.set(transition.style, metrics.pixelSha256);
      }
      report.renderResults.push({
        group: 'timeline-transition', presetId: item.id, name: item.name,
        style: transition.style, direction: transition.direction, phase, ...metrics,
      });
    }
  }

  assert.ok(testedStyles.has('card-flip-3d'), '3D Card Flip must use its own perspective renderer.');
  assert.ok(testedStyles.has('spin'), '2D Spin Roll remains a separate transition.');
  assert.equal(testedDirections.size, 9, 'All nine directions must be present in actual renderer tests.');
  assert.ok(outputHashes.size > 40, 'Transitions must produce visually distinct timeline frames.');
  assert.equal(representativeStyleHashes.size, 13, 'Every transition renderer needs a standard comparison frame.');
  assert.equal(new Set(representativeStyleHashes.values()).size, 13,
    'All 13 transition rendering families must create distinct frames at the same direction, intensity and phase.');
  report.stacks.push({
    label: 'edit-point-transition-renderer-regression',
    presetCount: presets.length,
    renderedFrames: presets.length * 2,
    transitionStyles: [...testedStyles].sort(),
    directions: [...testedDirections].sort(),
    uniqueOutputFrames: outputHashes.size,
  });
});

test('native OpenFX frame settling redraws the canvas after each ordered filter completes', async () => {
  const mediaCache = createMediaCache();
  let completedFilters = 0;
  let renderPasses = 0;
  const renderFrame = () => {
    renderPasses += 1;
    if (completedFilters >= 2) return;
    const filterIndex = completedFilters;
    const key = 'native-filter-' + filterIndex;
    const pending = Promise.resolve().then(() => {
      completedFilters += 1;
    }).finally(() => {
      mediaCache.nativeOpenFxPromises.delete(key);
    });
    mediaCache.nativeOpenFxPromises.set(key, pending);
  };

  await settleNativeOpenFxFrame(mediaCache, renderFrame);
  assert.equal(completedFilters, 2, 'Both serial native filters should complete.');
  assert.equal(renderPasses, 3, 'A final redraw must composite the last completed filter output.');
  assert.equal(mediaCache.nativeOpenFxPromises.size, 0);
});

test('native OpenFX frame settling rejects plugin render failures', async () => {
  const mediaCache = createMediaCache();
  const pending = Promise.resolve().then(() => {
    mediaCache.nativeOpenFxLastError = 'Fixture plug-in failed to render.';
  }).finally(() => {
    mediaCache.nativeOpenFxPromises.delete('broken-filter');
  });
  mediaCache.nativeOpenFxPromises.set('broken-filter', pending);

  await assert.rejects(
    settleNativeOpenFxFrame(mediaCache, () => undefined),
    /Fixture plug-in failed to render/
  );
});

after(() => {
  report.finishedAt = new Date().toISOString();
  report.renderResults.sort((a, b) => String(a.name ?? a.effectId).localeCompare(String(b.name ?? b.effectId)));
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, JSON.stringify(report, null, 2));
});
