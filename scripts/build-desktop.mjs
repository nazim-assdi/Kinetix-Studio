import { build } from 'esbuild';
import { access, mkdir, copyFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

await mkdir('dist-electron', { recursive: true });
const shared = {
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  packages: 'external',
  external: ['electron'],
  sourcemap: false,
  minify: true,
};
await Promise.all([
  build({ ...shared, entryPoints: ['desktop/main.ts'], outfile: 'dist-electron/main.cjs' }),
  build({ ...shared, entryPoints: ['desktop/preload.ts'], outfile: 'dist-electron/preload.cjs' }),
]);

const cmake = spawnSync('cmake', [
  '-S', 'native/ofx-bridge',
  '-B', 'native/ofx-bridge/build',
  '-DCMAKE_BUILD_TYPE=Release',
], { encoding: 'utf8', windowsHide: true });
if (cmake.error || cmake.status !== 0) {
  const reason = cmake.error?.message || cmake.stderr || 'CMake configuration failed.';
  if (process.env.CI === 'true') throw new Error('Native OpenFX scanner build failed: ' + reason);
  console.warn('Native OpenFX discovery worker was not built. Install CMake to enable folder scanning:', reason);
} else {
  const compiled = spawnSync('cmake', [
    '--build', 'native/ofx-bridge/build',
    '--config', 'Release',
    '--parallel', '2',
  ], { encoding: 'utf8', windowsHide: true });
  if (compiled.error || compiled.status !== 0) {
    const reason = compiled.error?.message || compiled.stderr || 'Native scanner compilation failed.';
    if (process.env.CI === 'true') throw new Error('Native OpenFX scanner build failed: ' + reason);
    console.warn('Native OpenFX discovery worker could not be compiled:', reason);
  } else {
    const suffix = process.platform === 'win32' ? '.exe' : '';
    const outputDir = path.join('native/ofx-bridge/build/bin');
    const fixturePath = path.join('native/ofx-bridge/build/qa-plugins');
    const nativeTargetDir = path.join('dist-electron/native');
    await mkdir(nativeTargetDir, { recursive: true });

    const scannerPath = path.join(outputDir, 'kinetix-ofx-scan' + suffix);
    await access(scannerPath);
    const scanSmoke = spawnSync(scannerPath, [fixturePath], {
      encoding: 'utf8', windowsHide: true, timeout: 10000, maxBuffer: 1024 * 1024,
    });
    if (scanSmoke.error || scanSmoke.status !== 0) {
      throw new Error('Native OpenFX discovery smoke test failed: ' + (scanSmoke.error?.message || scanSmoke.stderr || 'unknown scanner error'));
    }
    const scanReport = JSON.parse(String(scanSmoke.stdout ?? ''));
    const scanFixtureFound = scanReport.scanOnly === true && Array.isArray(scanReport.plugins) &&
      scanReport.plugins.some((plugin) => plugin.identifier === 'org.ntech.kinetix.ofx.scanner-fixture');
    if (!scanFixtureFound) throw new Error('Native OFX discovery worker did not find its ABI fixture.');
    await copyFile(scannerPath, path.join(nativeTargetDir, 'kinetix-ofx-scan' + suffix));
    console.info('Native OFX scanner smoke test passed.');

    const renderHostPath = path.join(outputDir, 'kinetix-ofx-host' + suffix);
    await access(renderHostPath);
    const fixtureIdentifier = 'org.ntech.kinetix.ofx.cpu-invert-smoke-test';
    const describeSmoke = spawnSync(renderHostPath, ['--describe', fixturePath, fixtureIdentifier], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 20000,
      maxBuffer: 512 * 1024,
    });
    if (describeSmoke.error || describeSmoke.status !== 0) {
      const diagnostic = describeSmoke.stderr ? Buffer.from(describeSmoke.stderr).toString('utf8') : '';
      throw new Error('Native OpenFX descriptor smoke test failed: ' + (describeSmoke.error?.message || diagnostic || 'exit code ' + describeSmoke.status));
    }
    const descriptor = JSON.parse(String(describeSmoke.stdout ?? ''));
    if (descriptor.ok !== true || descriptor.identifier !== fixtureIdentifier || !Array.isArray(descriptor.parameters)) {
      throw new Error('Native OpenFX descriptor query returned an invalid parameter schema.');
    }
    const amountParameter = descriptor.parameters.find((parameter) => parameter.id === 'amount');
    if (!amountParameter || amountParameter.type !== 'OfxParamTypeDouble' ||
        amountParameter.defaultValue !== 1 || amountParameter.min !== 0 || amountParameter.max !== 1) {
      throw new Error('Native OpenFX descriptor query did not expose the fixture numeric amount parameter.');
    }
    const maskClip = descriptor.clips?.find((clip) => clip.name === 'Mask');
    if (!maskClip || maskClip.isOutput || !maskClip.isOptional || !maskClip.isMask) {
      throw new Error('Native OpenFX descriptor query did not expose the optional Mask input clip.');
    }
    console.info('Native OpenFX descriptor smoke test passed: numeric Amount control and optional Mask clip discovered.');

    const width = 2;
    const height = 2;
    const input = Buffer.from([
      10, 20, 30, 40, 50, 60, 70, 80,
      90, 100, 110, 120, 130, 140, 150, 160,
    ]);
    const renderSmoke = spawnSync(renderHostPath, [
      fixturePath,
      fixtureIdentifier,
      String(width), String(height), '30', '1', '0', '',
    ], {
      input,
      windowsHide: true,
      timeout: 30000,
      maxBuffer: width * height * 4 + 1024 * 1024,
    });
    if (renderSmoke.error || renderSmoke.status !== 0) {
      const diagnostic = renderSmoke.stderr ? Buffer.from(renderSmoke.stderr).toString('utf8') : '';
      throw new Error('Native OpenFX CPU render smoke test failed: ' + (renderSmoke.error?.message || diagnostic || 'exit code ' + renderSmoke.status));
    }
    const output = Buffer.from(renderSmoke.stdout ?? []);
    if (output.length !== input.length) {
      throw new Error('Native OpenFX CPU render returned ' + output.length + ' bytes; expected ' + input.length + '.');
    }
    const expected = Buffer.from(input.map((value, index) => index % 4 === 3 ? 255 - value : 255 - value));
    if (!output.equals(expected)) {
      throw new Error('Native OpenFX CPU render did not produce the expected inverted RGBA frame.');
    }

    const halfAmountSmoke = spawnSync(renderHostPath, [
      fixturePath,
      fixtureIdentifier,
      String(width), String(height), '30', '1', '0', 'amount=0.5',
    ], {
      input,
      windowsHide: true,
      timeout: 30000,
      maxBuffer: width * height * 4 + 1024 * 1024,
    });
    if (halfAmountSmoke.error || halfAmountSmoke.status !== 0) {
      const diagnostic = halfAmountSmoke.stderr ? Buffer.from(halfAmountSmoke.stderr).toString('utf8') : '';
      throw new Error('Native OpenFX parameter override render failed: ' + (halfAmountSmoke.error?.message || diagnostic || 'exit code ' + halfAmountSmoke.status));
    }
    const halfOutput = Buffer.from(halfAmountSmoke.stdout ?? []);
    const expectedHalf = Buffer.from(input.map((value) => Math.round(value * 0.5 + (255 - value) * 0.5)));
    if (!halfOutput.equals(expectedHalf)) {
      throw new Error('Native OpenFX numeric parameter override did not affect the rendered RGBA frame.');
    }
    console.info('Native OpenFX numeric parameter smoke test passed: Amount slider override changed pixel output.');

    // Exercise two requests through one long-lived worker process. The second
    // frame changes both timeline time and an Inspector parameter override.
    const firstFrameHeader = Buffer.from('30\t1\t0\t-\t0\t-\n', 'utf8');
    const secondFrameHeader = Buffer.from('30\t1\t0.5\tamount=0.5\t0\t-\n', 'utf8');
    const maskFrame = Buffer.alloc(input.length);
    for (let offset = 3; offset < maskFrame.length; offset += 4) maskFrame[offset] = 128;
    const maskFrameHeader = Buffer.from('30\t1\t0.75\tamount=1\t1\tMask\n', 'utf8');
    const maskedExpected = Buffer.from(input.map((value) => {
      const amount = 128 / 255;
      return Math.round(value * (1 - amount) + (255 - value) * amount);
    }));
    const persistentInput = Buffer.concat([
      firstFrameHeader, input,
      secondFrameHeader, input,
      maskFrameHeader, input, maskFrame,
    ]);
    const persistentSmoke = spawnSync(renderHostPath, [
      '--serve', fixturePath, fixtureIdentifier, String(width), String(height),
    ], {
      input: persistentInput,
      windowsHide: true,
      timeout: 60000,
      maxBuffer: persistentInput.length + 1024 * 1024,
    });
    if (persistentSmoke.error || persistentSmoke.status !== 0) {
      const diagnostic = persistentSmoke.stderr ? Buffer.from(persistentSmoke.stderr).toString('utf8') : '';
      throw new Error('Persistent native OpenFX worker smoke test failed: ' + (persistentSmoke.error?.message || diagnostic || 'exit code ' + persistentSmoke.status));
    }

    const persistentOutput = Buffer.from(persistentSmoke.stdout ?? []);
    let persistentOffset = 0;
    const readPersistentLine = () => {
      const newline = persistentOutput.indexOf(0x0a, persistentOffset);
      if (newline < 0) throw new Error('Persistent OpenFX worker omitted a protocol line.');
      const line = persistentOutput.subarray(persistentOffset, newline).toString('utf8').replace(/\r$/, '');
      persistentOffset = newline + 1;
      return line;
    };
    const readPersistentFrame = (expectedFrame, description) => {
      const response = readPersistentLine().split('\t');
      if (response[0] !== 'OK' || Number(response[1]) !== expectedFrame.length) {
        const diagnostic = Buffer.from(persistentSmoke.stderr ?? []).toString('utf8').slice(-3000);
        throw new Error('Persistent OpenFX worker returned an invalid ' + description +
          ' response: ' + JSON.stringify(response) + (diagnostic ? '\\n' + diagnostic : ''));
      }
      const end = persistentOffset + expectedFrame.length;
      if (end > persistentOutput.length) {
        throw new Error('Persistent OpenFX worker returned a truncated ' + description + ' frame.');
      }
      const actual = persistentOutput.subarray(persistentOffset, end);
      persistentOffset = end;
      if (!actual.equals(expectedFrame)) {
        throw new Error('Persistent OpenFX worker produced an incorrect ' + description + ' frame.');
      }
    };

    if (readPersistentLine() !== 'READY') {
      throw new Error('Persistent OpenFX worker did not complete its startup handshake.');
    }
    readPersistentFrame(expected, 'default-parameter');
    readPersistentFrame(expectedHalf, 'per-frame-parameter-override');
    readPersistentFrame(maskedExpected, 'named-auxiliary-mask-input');
    if (persistentOffset !== persistentOutput.length) {
      throw new Error('Persistent OpenFX worker emitted unexpected trailing protocol data.');
    }
    console.info('Persistent native OpenFX worker smoke test passed: sequential parameters and named auxiliary Mask input rendered.');

    await copyFile(renderHostPath, path.join(nativeTargetDir, 'kinetix-ofx-host' + suffix));
    console.info('Native OpenFX HostSupport render smoke test passed: real OFX filter rendered a 2×2 RGBA frame.');

    const ctestArgs = ['--test-dir', 'native/ofx-bridge/build', '--output-on-failure'];
    // Visual Studio is a multi-config generator; CTest needs the selected
    // configuration to resolve the Release executable in its test manifest.
    if (process.platform === 'win32') ctestArgs.push('-C', 'Release');
    const ctest = spawnSync('ctest', ctestArgs,
      { encoding: 'utf8', windowsHide: true, timeout: 60000 });
    if (ctest.error || ctest.status !== 0) throw new Error('Native C++ media-core tests failed: ' +
      (ctest.error?.message || ctest.stdout || ctest.stderr || 'unknown CTest error'));
    console.info('Native C++ media-core unit tests passed.');

    const mediaEnginePath = path.join(outputDir, 'kinetix-media-engine' + suffix);
    await access(mediaEnginePath);
    const planSmoke = spawnSync(mediaEnginePath, ['--plan', '1920', '1080', '24', '1', '1000000'],
      { encoding: 'utf8', windowsHide: true, timeout: 5000, maxBuffer: 64 * 1024 });
    if (planSmoke.error || planSmoke.status !== 0) throw new Error('Native media-engine plan smoke test failed: ' +
      (planSmoke.error?.message || planSmoke.stderr || 'unknown engine error'));
    const plan = JSON.parse(String(planSmoke.stdout ?? ''));
    if (plan.engine !== 'Kinetix Native Media Core' || plan.frameCount !== 24 ||
        plan.timeBaseNumerator !== 1 || plan.timeBaseDenominator !== 24 ||
        plan.audioSampleRate !== 48000 || plan.audioSampleFrames !== 48000 ||
        plan.rgbaFrameBytes !== 1920 * 1080 * 4) {
      throw new Error('Native media-engine plan smoke test returned invalid clock or buffer metadata.');
    }
    await copyFile(mediaEnginePath, path.join(nativeTargetDir, 'kinetix-media-engine' + suffix));
    console.info('Native C++ media engine plan smoke test passed and runtime copied for packaging.');
  }
}
