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
    const executable = process.platform === 'win32' ? 'kinetix-ofx-scan.exe' : 'kinetix-ofx-scan';
    const builtPath = path.join('native/ofx-bridge/build/bin', executable);
    const targetPath = path.join('dist-electron/native', executable);
    await mkdir(path.dirname(targetPath), { recursive: true });
    await access(builtPath);
    await copyFile(builtPath, targetPath);
  }
}
