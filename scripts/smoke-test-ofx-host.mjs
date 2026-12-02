import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const helperPath = path.resolve(process.argv[2] ?? '');
if (!process.argv[2]) throw new Error('Pass the built native OFX helper path.');

const child = spawn(helperPath, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
let buffer = '';
let stderr = '';
child.stderr.on('data', (chunk) => { stderr = (stderr + String(chunk)).slice(-8000); });

function request(id, method, payload = {}) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Native OFX smoke test timed out on ' + method + ': ' + stderr));
    }, 20_000);
    const onData = (chunk) => {
      buffer += String(chunk);
      let at = buffer.indexOf('\n');
      while (at >= 0) {
        const line = buffer.slice(0, at).trim();
        buffer = buffer.slice(at + 1);
        at = buffer.indexOf('\n');
        if (!line) continue;
        let result;
        try { result = JSON.parse(line); } catch { continue; }
        if (result.id !== id) continue;
        cleanup();
        if (!result.ok) reject(new Error(result.error?.message ?? 'Native OFX helper returned an error'));
        else resolve(result.result);
        return;
      }
    };
    const onError = (error) => { cleanup(); reject(error); };
    const onClose = (code) => { cleanup(); reject(new Error('Native OFX helper exited unexpectedly (' + code + '): ' + stderr)); };
    function cleanup() {
      clearTimeout(timer);
      child.stdout.off('data', onData);
      child.off('error', onError);
      child.off('close', onClose);
    }
    child.stdout.on('data', onData);
    child.once('error', onError);
    child.once('close', onClose);
    child.stdin.write(JSON.stringify({ id, method, ...payload }) + '\n');
  });
}

const tempDir = await mkdtemp(path.join(os.tmpdir(), 'kinetix-ofx-smoke-'));
const width = 8;
const height = 4;
const inputPath = path.join(tempDir, 'input.rgba');
const outputPath = path.join(tempDir, 'output.rgba');
const fromPath = path.join(tempDir, 'source-from.rgba');
const fromNextPath = path.join(tempDir, 'source-from-next.rgba');
const toPath = path.join(tempDir, 'source-to.rgba');
const toNextPath = path.join(tempDir, 'source-to-next.rgba');
const transitionOutputPath = path.join(tempDir, 'transition-output.rgba');
const persistentTransitionOutputPath = path.join(tempDir, 'transition-output-persistent.rgba');
const input = Buffer.alloc(width * height * 4);
for (let pixel = 0; pixel < width * height; pixel++) {
  input[pixel * 4] = 10;
  input[pixel * 4 + 1] = 20;
  input[pixel * 4 + 2] = 30;
  input[pixel * 4 + 3] = 40;
}
await writeFile(inputPath, input);
const sourceFrom = Buffer.alloc(width * height * 4);
const sourceFromNext = Buffer.alloc(width * height * 4);
const sourceTo = Buffer.alloc(width * height * 4);
const sourceToNext = Buffer.alloc(width * height * 4);
for (let pixel = 0; pixel < width * height; pixel++) {
  sourceFrom.set([20, 40, 60, 255], pixel * 4);
  sourceFromNext.set([60, 80, 100, 255], pixel * 4);
  sourceTo.set([100, 120, 140, 255], pixel * 4);
  sourceToNext.set([140, 160, 180, 255], pixel * 4);
}
await writeFile(fromPath, sourceFrom);
await writeFile(fromNextPath, sourceFromNext);
await writeFile(toPath, sourceTo);
await writeFile(toNextPath, sourceToNext);

try {
  console.log('[OFX smoke] handshake');
  const handshake = await request('ci-handshake', 'host.handshake');
  if (handshake.protocolVersion !== 1 || handshake.hostName !== 'Kinetix OFX Host') {
    throw new Error('The native OFX helper returned an incompatible handshake.');
  }
  if (!Array.isArray(handshake.openFxApiVersions) || !handshake.openFxApiVersions.includes('1.5')) {
    throw new Error('The native OFX helper did not advertise the pinned OpenFX API generation.');
  }
  console.log('[OFX smoke] OpenGL context:', {
    supported: handshake.capabilities?.gpuRender === true,
    hardwareAccelerated: handshake.capabilities?.gpuHardwareAcceleration === true,
    renderer: handshake.gpuRenderer ?? '',
  });

  const helperDir = path.dirname(helperPath);
  const pluginDirectory = path.resolve(helperDir, '..', 'test-plugins');
  console.log('[OFX smoke] scanning fixture:', pluginDirectory);
  const scan = await request('ci-scan', 'plugin.scan', { directories: [pluginDirectory] });
  console.log('[OFX smoke] scan result count:', Array.isArray(scan.plugins) ? scan.plugins.length : 'invalid');
  if (scan.discoveryOnly !== true || !Array.isArray(scan.plugins)) {
    throw new Error('The native OFX helper did not return a valid plug-in discovery result.');
  }
  const invertIdentifier = 'uk.co.thefoundry.OfxInvertExample';
  if (!scan.plugins.some((plugin) => plugin.identifier === invertIdentifier && plugin.contexts.includes('OfxImageEffectContextFilter'))) {
    throw new Error('The SDK did not discover the bundled OFX Invert test plug-in: ' + JSON.stringify(scan.plugins));
  }
  const gpuIdentifier = 'org.ntech.kinetix.OpenGLTextureCopyTest';
  const gpuDescriptor = scan.plugins.find((plugin) => plugin.identifier === gpuIdentifier);
  if (!gpuDescriptor || !gpuDescriptor.contexts.includes('OfxImageEffectContextFilter') ||
      !gpuDescriptor.gpuContexts?.includes('OfxImageEffectContextFilter')) {
    throw new Error('The OpenFX scanner did not report the GPU-enabled Filter fixture: ' + JSON.stringify(gpuDescriptor));
  }
  const transitionIdentifier = 'org.ntech.kinetix.TransitionBlendTest';
  const transitionDescriptor = scan.plugins.find((plugin) => plugin.identifier === transitionIdentifier);
  if (!transitionDescriptor || !transitionDescriptor.contexts.includes('OfxImageEffectContextTransition')) {
    throw new Error('The SDK did not discover the two-input Transition-context fixture: ' + JSON.stringify(scan.plugins));
  }
  if (!transitionDescriptor.parameters?.some((parameter) => parameter.name === 'Transition' && parameter.type === 'OfxParamTypeDouble')) {
    throw new Error('The scanner did not serialize the transition progress parameter schema.');
  }
  for (const format of ['RGBA8', 'RGBA16F', 'RGBA32F']) {
    if (!transitionDescriptor.pixelFormats?.includes(format)) {
      throw new Error('The scanner did not advertise ' + format + ' for the multi-depth Transition fixture.');
    }
  }

  console.log('[OFX smoke] rendering fixture:', invertIdentifier);
  const render = await request('ci-render', 'plugin.render', {
    directories: [pluginDirectory],
    identifier: invertIdentifier,
    inputPath,
    outputPath,
    width,
    height,
    fps: 30,
    timeSeconds: 0,
    pixelAspect: 1,
  });
  if (render.rendered !== true || render.width !== width || render.height !== height || render.format !== 'RGBA8') {
    throw new Error('The native OFX helper returned invalid render metadata: ' + JSON.stringify(render));
  }
  console.log('[OFX smoke] render metadata:', render);
  const output = await readFile(outputPath);
  if (output.byteLength !== input.byteLength) throw new Error('The native OFX render output has the wrong byte length.');
  for (let pixel = 0; pixel < width * height; pixel++) {
    const expected = [245, 235, 225, 215];
    for (let channel = 0; channel < 4; channel++) {
      const actual = output[pixel * 4 + channel];
      if (actual !== expected[channel]) {
        throw new Error('OpenFX pixel mismatch at pixel ' + pixel + ', channel ' + channel + ': expected ' + expected[channel] + ', got ' + actual);
      }
    }
  }

  console.log('[OFX smoke] rendering connected two-source transition:', transitionIdentifier);
  const transitionRender = await request('ci-transition', 'plugin.render', {
    directories: [pluginDirectory],
    identifier: transitionIdentifier,
    context: 'transition',
    inputs: [
      { name: 'SourceFrom', frames: [
        { timeSeconds: 0, inputPath: fromPath },
        { timeSeconds: 1, inputPath: fromNextPath },
      ] },
      { name: 'SourceTo', frames: [
        { timeSeconds: 0, inputPath: toPath },
        { timeSeconds: 1, inputPath: toNextPath },
      ] },
    ],
    parameters: { Transition: 0.25 },
    outputPath: transitionOutputPath,
    width,
    height,
    fps: 30,
    timeSeconds: 0.5,
    pixelAspect: 1,
  });
  if (transitionRender.rendered !== true || transitionRender.context !== 'transition') {
    throw new Error('The native OFX transition render returned invalid metadata: ' + JSON.stringify(transitionRender));
  }
  if (Math.abs(Number(transitionRender.transitionProgress) - 0.25) > 1e-6) {
    throw new Error('The native OFX host did not apply the requested 0.25 Transition parameter: ' + JSON.stringify(transitionRender));
  }
  const transitionOutput = await readFile(transitionOutputPath);
  for (let pixel = 0; pixel < width * height; pixel++) {
    const expected = [60, 80, 100, 255];
    for (let channel = 0; channel < 4; channel++) {
      const actual = transitionOutput[pixel * 4 + channel];
      if (actual !== expected[channel]) {
        throw new Error('OFX connected transition pixel mismatch at pixel ' + pixel + ', channel ' + channel + ': expected ' + expected[channel] + ', got ' + actual + '\\nNative helper stderr:\\n' + stderr);
      }
    }
  }

  console.log('[OFX smoke] re-rendering with the same persistent plug-in instance');
  const persistentRender = await request('ci-transition-persistent', 'plugin.render', {
    directories: [pluginDirectory],
    identifier: transitionIdentifier,
    context: 'transition',
    inputs: [
      { name: 'SourceFrom', frames: [
        { timeSeconds: 0, inputPath: fromPath },
        { timeSeconds: 1, inputPath: fromNextPath },
      ] },
      { name: 'SourceTo', frames: [
        { timeSeconds: 0, inputPath: toPath },
        { timeSeconds: 1, inputPath: toNextPath },
      ] },
    ],
    parameters: { Transition: 0.75 },
    outputPath: persistentTransitionOutputPath,
    width,
    height,
    fps: 30,
    timeSeconds: 0.5,
    pixelAspect: 1,
  });
  if (persistentRender.rendered !== true || persistentRender.context !== 'transition') {
    throw new Error('The persistent OpenFX session did not render the next frame: ' + JSON.stringify(persistentRender));
  }
  if (Math.abs(Number(persistentRender.transitionProgress) - 0.75) > 1e-6) {
    throw new Error('The persistent OpenFX instance did not accept the updated 0.75 Transition parameter: ' + JSON.stringify(persistentRender));
  }
  const persistentOutput = await readFile(persistentTransitionOutputPath);
  for (let pixel = 0; pixel < width * height; pixel++) {
    const expected = [100, 120, 140, 255];
    for (let channel = 0; channel < 4; channel++) {
      const actual = persistentOutput[pixel * 4 + channel];
      if (actual !== expected[channel]) {
        throw new Error('Persistent OFX transition pixel mismatch at pixel ' + pixel + ', channel ' + channel + ': expected ' + expected[channel] + ', got ' + actual);
      }
    }
  }

  const decodeHalf = (half) => {
    const sign = (half & 0x8000) ? -1 : 1;
    const exponent = (half >> 10) & 0x1f;
    const mantissa = half & 0x03ff;
    if (exponent === 0) return sign * Math.pow(2, -14) * (mantissa / 1024);
    if (exponent === 0x1f) return mantissa ? Number.NaN : sign * Infinity;
    return sign * Math.pow(2, exponent - 15) * (1 + mantissa / 1024);
  };

  for (const format of ['RGBA16F', 'RGBA32F']) {
    const depthOutputPath = path.join(tempDir, 'transition-' + format + '.rgba');
    console.log('[OFX smoke] verifying native ' + format + ' transition pixels');
    const depthRender = await request('ci-transition-' + format, 'plugin.render', {
      directories: [pluginDirectory],
      identifier: transitionIdentifier,
      context: 'transition',
      pixelFormat: format,
      inputs: [
        { name: 'SourceFrom', frames: [
          { timeSeconds: 0, inputPath: fromPath },
          { timeSeconds: 1, inputPath: fromNextPath },
        ] },
        { name: 'SourceTo', frames: [
          { timeSeconds: 0, inputPath: toPath },
          { timeSeconds: 1, inputPath: toNextPath },
        ] },
      ],
      parameters: { Transition: 0.25 },
      outputPath: depthOutputPath,
      width,
      height,
      fps: 30,
      timeSeconds: 0.5,
      pixelAspect: 1,
    });
    if (depthRender.rendered !== true || depthRender.format !== format || depthRender.context !== 'transition') {
      throw new Error('Native ' + format + ' rendering returned invalid metadata: ' + JSON.stringify(depthRender));
    }
    const depthOutput = await readFile(depthOutputPath);
    const bytesPerComponent = format === 'RGBA16F' ? 2 : 4;
    if (depthOutput.byteLength !== width * height * 4 * bytesPerComponent) {
      throw new Error(format + ' output buffer has the wrong byte length.');
    }
    const expected = [60 / 255, 80 / 255, 100 / 255, 1];
    for (let pixel = 0; pixel < width * height; pixel++) {
      for (let channel = 0; channel < 4; channel++) {
        const byteOffset = (pixel * 4 + channel) * bytesPerComponent;
        const actual = format === 'RGBA16F'
          ? decodeHalf(depthOutput.readUInt16LE(byteOffset))
          : depthOutput.readFloatLE(byteOffset);
        if (!Number.isFinite(actual) || Math.abs(actual - expected[channel]) > 0.002) {
          throw new Error(format + ' pixel mismatch at pixel ' + pixel + ', channel ' + channel +
            ': expected ' + expected[channel] + ', got ' + actual);
        }
      }
    }
  }

  const gpuOutputPath = path.join(tempDir, 'gpu-output.rgba');
  console.log('[OFX smoke] rendering through the OpenFX OpenGL suite');
  const gpuRender = await request('ci-gpu-render', 'plugin.render', {
    directories: [pluginDirectory],
    identifier: gpuIdentifier,
    inputPath,
    outputPath: gpuOutputPath,
    width,
    height,
    fps: 30,
    timeSeconds: 0,
    pixelAspect: 1,
  });
  if (gpuRender.rendered !== true || gpuRender.width !== width || gpuRender.height !== height) {
    throw new Error('The OpenFX GPU fixture did not render a valid frame: ' + JSON.stringify(gpuRender));
  }
  if (handshake.capabilities?.gpuRender === true && gpuRender.gpuRendered !== true) {
    throw new Error('The helper advertised OpenGL rendering, but the plugin did not complete a GPU render: ' + JSON.stringify(gpuRender));
  }
  if (gpuRender.gpuRendered === true && !String(gpuRender.gpuRenderer ?? '').length) {
    throw new Error('The GPU render result did not identify its OpenGL renderer.');
  }
  const gpuOutput = await readFile(gpuOutputPath);
  if (gpuOutput.byteLength !== input.byteLength) throw new Error('The OpenFX GPU output has the wrong byte length.');
  for (let pixel = 0; pixel < width * height; pixel++) {
    for (let channel = 0; channel < 4; channel++) {
      const offset = pixel * 4 + channel;
      if (gpuOutput[offset] !== input[offset]) {
        throw new Error('OpenFX GPU/CPU fixture pixel mismatch at pixel ' + pixel +
          ', channel ' + channel + ': expected ' + input[offset] + ', got ' + gpuOutput[offset]);
      }
    }
  }
  console.log('[OFX smoke] GPU fixture result:', gpuRender);

  const exited = once(child, 'close');
  const shutdown = await request('ci-shutdown', 'host.shutdown');
  if (shutdown.shutdown !== true) throw new Error('The native OFX helper did not acknowledge shutdown.');
  await Promise.race([
    exited,
    new Promise((_, reject) => setTimeout(() => reject(new Error('Native OFX helper did not exit after shutdown.')), 3000)),
  ]);
  process.stdout.write('Native OpenFX smoke test passed: handshake, OpenGL capability scan, GPU/CPU texture-copy fixture, descriptor/parameter scan, Filter render, connected SourceFrom/SourceTo Transition render, timestamp interpolation, persistent OFX instance reuse, progress updates and exact RGBA8/RGBA16F/RGBA32F pixels.\\n');
} catch (error) {
  child.kill();
  throw error;
} finally {
  await rm(tempDir, { recursive: true, force: true });
}
