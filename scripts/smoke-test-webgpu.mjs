import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { createServer } from 'vite';
import electronExecutable from 'electron';

const executable = typeof electronExecutable === 'string'
  ? electronExecutable
  : electronExecutable?.default;
if (!executable) throw new Error('Could not resolve the Electron executable for the WebGPU smoke test.');

const server = await createServer({
  configFile: false,
  root: process.cwd(),
  logLevel: 'error',
  server: {
    host: '127.0.0.1',
    port: 0,
    strictPort: false,
  },
});
let child;
try {
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === 'string') throw new Error('Vite did not expose an HTTP port.');
  const targetUrl = 'http://127.0.0.1:' + address.port + '/scripts/gpu-webgpu-smoke.html';
  child = spawn(executable, [
    resolve('scripts/gpu-webgpu-smoke-main.cjs'),
    targetUrl,
  ], {
    stdio: 'inherit',
    windowsHide: true,
    env: {
      ...process.env,
      ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
    },
  });

  const exitCode = await new Promise((resolveExit, reject) => {
    const timeout = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('Electron WebGPU smoke test timed out after 45 seconds.'));
    }, 45_000);
    child.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once('close', (code, signal) => {
      clearTimeout(timeout);
      if (signal) reject(new Error('Electron WebGPU smoke test terminated by ' + signal + '.'));
      else resolveExit(code ?? 1);
    });
  });
  if (exitCode !== 0) throw new Error('Electron WebGPU smoke test failed with exit code ' + exitCode + '.');
} finally {
  if (child && child.exitCode === null) child.kill();
  await server.close();
}
