import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KINETIX_OFX_PROTOCOL_VERSION,
  canRenderNativeOfxPlugin,
  validateNativeOfxHandshake,
  validateSharedImagePlane,
} from './nativeOfxProtocol';
import { confidenceMaskToAlpha, stabilizePersonMatteAlpha, warpPreviousPersonMatteWithOpticalFlow } from './personSegmentation';
import { applyMatteBrushStroke } from './matteEditing';
import { compileGpuRenderGraph, selectGpuBackend, type GpuRenderNode } from '../renderer/gpuRenderGraph';
import { resolveSimpleImageGpuPreview } from '../renderer/gpuPreviewEligibility';
import type { TimelineClip, TimelineTrack } from '../types/editor';

const validHandshake = {
  protocolVersion: KINETIX_OFX_PROTOCOL_VERSION,
  hostName: 'Kinetix OFX Host',
  hostBuild: '0.3.0',
  platform: 'win32',
  architecture: 'x64',
  openFxApiVersions: ['1.4', '1.5'],
  controlTransport: 'jsonl-stdio',
  imageTransport: 'temporary-file',
  capabilities: {
    pixelFormats: ['RGBA8'],
    contexts: ['filter', 'transition'],
    tiles: false,
    multiResolution: false,
    temporalAccess: true,
    multithreadedRender: false,
    gpuRender: false,
  },
};

test('native OFX handshake validates protocol and rejects mismatched transport', () => {
  assert.equal(validateNativeOfxHandshake(validHandshake).ok, true);
  assert.equal(validateNativeOfxHandshake({ ...validHandshake, protocolVersion: 99 }).ok, false);
  assert.equal(validateNativeOfxHandshake({ ...validHandshake, imageTransport: 'raw-pointers' }).ok, false);
});

test('native OFX binary needs an approved descriptor before rendering', () => {
  const descriptor = {
    identifier: 'com.example:sample-effect',
    label: 'Example Effect',
    vendor: 'Example Vendor',
    version: { major: 1, minor: 0, patch: 0 },
    api: 'OfxImageEffectPluginAPI',
    apiVersion: 1,
    contexts: ['filter'],
    pixelFormats: ['RGBA8'],
    parameters: [],
    binarySha256: 'a'.repeat(64),
    trustedByUser: true,
  };
  assert.equal(canRenderNativeOfxPlugin(validateNativeOfxHandshake(validHandshake), descriptor), true);
  assert.equal(canRenderNativeOfxPlugin(validateNativeOfxHandshake(validHandshake), { ...descriptor, trustedByUser: false }), false);
});

test('shared image-plane contract checks stride and allocation bounds', () => {
  const plane = { handle: 'kinetix_shm_0001', byteOffset: 0, byteLength: 4096, width: 16, height: 16, rowStrideBytes: 64, pixelFormat: 'RGBA8' };
  assert.equal(validateSharedImagePlane(plane), true);
  assert.equal(validateSharedImagePlane({ ...plane, byteLength: 100 }), false);
});

test('person confidence becomes a bounded, soft 8-bit alpha matte', () => {
  assert.deepEqual(
    [...confidenceMaskToAlpha(new Float32Array([0, 0.35, 0.5, 0.65, 1]))],
    [0, 0, 128, 255, 255]
  );
  assert.deepEqual(
    [...confidenceMaskToAlpha(new Float32Array([0, 1]), 0.25, 0.75, true)],
    [255, 0]
  );
  assert.throws(() => confidenceMaskToAlpha(new Float32Array([0]), 0.8, 0.2), /thresholds/);
});

function node(id: string, kind: GpuRenderNode['kind'], inputs: string[], outputId: string): GpuRenderNode {
  return { id, kind, inputs, output: { id: outputId, width: 1920, height: 1080, format: 'rgba8unorm' } };
}

test('GPU graph compiles dependencies in order and calculates texture lifetimes', () => {
  const graph = [
    node('output', 'output', ['composite-texture'], 'final-texture'),
    node('composite', 'composite', ['effect-texture'], 'composite-texture'),
    node('effect', 'effect', ['source-texture'], 'effect-texture'),
    node('source', 'source', [], 'source-texture'),
  ];
  const compiled = compileGpuRenderGraph(graph, 'output');
  assert.deepEqual(compiled.orderedNodes.map((item) => item.id), ['source', 'effect', 'composite', 'output']);
  assert.equal(compiled.width, 1920);
  assert.equal(compiled.resourceLifetimes.find((item) => item.resourceId === 'source-texture')?.lastUse, 1);
});

test('GPU graph rejects missing resources and cycles', () => {
  assert.throws(() => compileGpuRenderGraph([node('output', 'output', ['missing'], 'final')], 'output'), /no producer/);
  const cyclic = [
    node('a', 'effect', ['b-texture'], 'a-texture'),
    node('b', 'effect', ['a-texture'], 'b-texture'),
    node('output', 'output', ['a-texture'], 'final'),
  ];
  assert.throws(() => compileGpuRenderGraph(cyclic, 'output'), /cycle/);
});

test('GPU timeline graph supports separate clip uploads, RGBA16F transitions and SDR tone mapping', () => {
  const graph = compileGpuRenderGraph([
    { id: 'final', kind: 'output', inputs: ['timeline-linear'], output: { id: 'final-sdr', width: 1920, height: 1080, format: 'rgba8unorm' }, parameters: { toneMap: 'aces' } },
    { id: 'timeline-composite', kind: 'composite', inputs: ['background-linear', 'transition-linear'], output: { id: 'timeline-linear', width: 1920, height: 1080, format: 'rgba16float' }, parameters: { blendMode: 'screen', opacity: 1 } },
    { id: 'transition', kind: 'transition', inputs: ['clip-a-linear', 'clip-b-linear'], output: { id: 'transition-linear', width: 1920, height: 1080, format: 'rgba16float' }, parameters: { transitionStyle: 'push', direction: 'left', mixAmount: 0.35 } },
    { id: 'background-linearize', kind: 'transform', inputs: ['background-rgba8'], output: { id: 'background-linear', width: 1920, height: 1080, format: 'rgba16float' }, parameters: { decodeSrgb: true } },
    { id: 'clip-a-linearize', kind: 'transform', inputs: ['clip-a-rgba8'], output: { id: 'clip-a-linear', width: 1920, height: 1080, format: 'rgba16float' }, parameters: { decodeSrgb: true } },
    { id: 'clip-b-linearize', kind: 'transform', inputs: ['clip-b-rgba8'], output: { id: 'clip-b-linear', width: 1920, height: 1080, format: 'rgba16float' }, parameters: { decodeSrgb: true } },
    { id: 'background', kind: 'source', inputs: [], output: { id: 'background-rgba8', width: 1920, height: 1080, format: 'rgba8unorm' } },
    { id: 'clip-a', kind: 'source', inputs: [], output: { id: 'clip-a-rgba8', width: 1920, height: 1080, format: 'rgba8unorm' } },
    { id: 'clip-b', kind: 'source', inputs: [], output: { id: 'clip-b-rgba8', width: 1920, height: 1080, format: 'rgba8unorm' } },
  ], 'final');
  assert.equal(graph.orderedNodes.at(-1)?.output.format, 'rgba8unorm');
  assert.ok(graph.orderedNodes.some((item) => item.id === 'transition' && item.output.format === 'rgba16float'));
  assert.ok(graph.orderedNodes.some((item) => item.id === 'timeline-composite' && item.parameters?.blendMode === 'screen'));
  assert.ok(graph.resourceLifetimes.some((item) => item.resourceId === 'clip-a-rgba8' && item.lastUse > item.firstUse));
  const order = graph.orderedNodes.map((item) => item.id);
  assert.ok(order.indexOf('background') < order.indexOf('background-linearize'));
  assert.ok(order.indexOf('background-linearize') < order.indexOf('clip-a'));
  assert.ok(order.indexOf('clip-a') < order.indexOf('clip-a-linearize'));
  assert.ok(order.indexOf('clip-a-linearize') < order.indexOf('clip-b'));
});

test('renderer backend selection only selects implemented GPU and CPU executors', () => {
  assert.equal(selectGpuBackend({ webgpu: true, webgl2: true }), 'webgpu');
  assert.equal(selectGpuBackend({ webgpu: false, webgl2: true }), 'canvas2d');
  assert.equal(selectGpuBackend({ webgpu: false, webgl2: false }), 'canvas2d');
});


test('temporal matte stabilisation blends only uncertain edge pixels', () => {
  const current = new Uint8Array([0, 100, 255]);
  const confidence = new Float32Array([0.1, 0.5, 0.9]);
  const previous = new Uint8Array([255, 0, 0]);
  assert.deepEqual(
    [...stabilizePersonMatteAlpha(current, confidence, previous, 0.35, 0.65, 0.5)],
    [0, 50, 255]
  );
  assert.deepEqual(
    [...stabilizePersonMatteAlpha(current, confidence, null, 0.35, 0.65, 0.5)],
    [0, 100, 255]
  );
  assert.throws(() => stabilizePersonMatteAlpha(current, confidence, previous, 0.9, 0.2), /thresholds/);
  assert.throws(() => stabilizePersonMatteAlpha(current, confidence, previous, 0.35, 0.65, 0.8), /between 0 and 0.5/);
});



test('optical-flow matte propagation moves the prior alpha with measured frame motion', () => {
  const width = 96;
  const height = 64;
  const previousGray = new Uint8Array(width * height);
  let seed = 17;
  for (let index = 0; index < previousGray.length; index++) {
    seed = (seed * 48271) % 2147483647;
    previousGray[index] = seed & 0xff;
  }
  const currentGray = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sourceX = x - 3;
      const sourceY = y - 2;
      currentGray[y * width + x] =
        sourceX >= 0 && sourceX < width && sourceY >= 0 && sourceY < height
          ? previousGray[sourceY * width + sourceX]
          : 0;
    }
  }
  const previousAlpha = new Uint8Array(width * height);
  for (let y = 20; y < 30; y++) {
    for (let x = 30; x < 40; x++) previousAlpha[y * width + x] = 255;
  }

  const result = warpPreviousPersonMatteWithOpticalFlow(
    previousGray, currentGray, previousAlpha, width, height,
    { gridSpacing: 16, patchRadius: 3, maxDisplacement: 6, minMeanCorrelation: 0.18 }
  );
  assert.equal(result.sceneCut, false);
  assert.ok(result.meanCorrelation > 0.8);
  assert.ok(result.warpedAlpha);
  const warped = result.warpedAlpha!;
  assert.equal(warped[25 * width + 39], 255, 'foreground is carried to its new location');
  assert.equal(warped[25 * width + 30], 0, 'the old leading edge is cleared instead of leaving a trail');
});

test('optical-flow matte propagation resets on a scene cut', () => {
  const width = 96;
  const height = 64;
  const previousGray = new Uint8Array(width * height);
  const currentGray = new Uint8Array(width * height);
  let seed = 29;
  for (let index = 0; index < previousGray.length; index++) {
    seed = (seed * 48271) % 2147483647;
    previousGray[index] = seed & 0xff;
    currentGray[index] = 128;
  }
  const previousAlpha = new Uint8Array(width * height).fill(255);
  const result = warpPreviousPersonMatteWithOpticalFlow(
    previousGray, currentGray, previousAlpha, width, height
  );
  assert.equal(result.sceneCut, true);
  assert.equal(result.warpedAlpha, null);
});

test('manual matte brush adds and removes only pixels under its stroke', () => {
  const source = new Uint8Array(7 * 5);
  const added = applyMatteBrushStroke(source, 7, 5, [{ x: 3, y: 2 }], 3, 'add');
  assert.equal(added[2 * 7 + 3], 255);
  assert.equal(added[0], 0);
  assert.equal(source[2 * 7 + 3], 0);

  const erased = applyMatteBrushStroke(added, 7, 5, [{ x: 2, y: 2 }, { x: 4, y: 2 }], 2, 'erase');
  assert.equal(erased[2 * 7 + 3], 0);
  assert.equal(erased[0], 0);
  assert.equal(added[2 * 7 + 3], 255);
  assert.throws(() => applyMatteBrushStroke(source, 4, 5, [{ x: 0, y: 0 }], 4, 'add'), /dimensions/);
});


test('GPU preview enables only a single unmodified still image and rejects unsupported scenes', () => {
  const track = {
    id: 'video-1', name: 'V1', kind: 'video', muted: false, solo: false,
    locked: false, visible: true, height: 48,
  } as TimelineTrack;
  const image = {
    id: 'image-1', assetId: 'asset-1', trackId: 'video-1', name: 'Still',
    kind: 'image', start: 0, duration: 5, sourceIn: 0, src: 'image.png',
    is3D: false, blendMode: 'normal', transform: {
      x: 0, y: 0, z: 0, scale: 100, rotation: 0, rotationX: 0, rotationY: 0, opacity: 100,
    },
    keyframes: {}, effects: [], volume: 100, fadeIn: 0, fadeOut: 0, colorLabel: 'none',
  } as unknown as TimelineClip;
  assert.equal(resolveSimpleImageGpuPreview([track], [image], 1).supported, true);
  assert.equal(resolveSimpleImageGpuPreview([track], [image], 8).supported, false);
  assert.equal(resolveSimpleImageGpuPreview([track], [image, { ...image, id: 'image-2' }], 1).supported, false);
  assert.equal(resolveSimpleImageGpuPreview([track], [{ ...image, effects: [{ id: 'fx', name: 'Blur', type: 'blur', enabled: true, params: {} }] as unknown as TimelineClip['effects'] }], 1).supported, false);
  assert.equal(resolveSimpleImageGpuPreview([{ ...track, visible: false }], [image], 1).supported, false);
});
