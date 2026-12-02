const { app, BrowserWindow } = require('electron');

for (const [name, value] of [
  ['no-sandbox', undefined],
  ['disable-gpu-sandbox', undefined],
  ['disable-dev-shm-usage', undefined],
  ['enable-unsafe-webgpu', undefined],
  ['enable-unsafe-swiftshader', undefined],
  ['enable-features', 'Vulkan,WebGPUDeveloperFeatures'],
  ['use-angle', 'swiftshader'],
]) {
  app.commandLine.appendSwitch(name, value);
}

const targetUrl = process.argv[2];
let windowRef = null;
const finish = (code) => {
  try { windowRef?.destroy(); } catch {}
  app.exit(code);
};

app.whenReady().then(async () => {
  if (!targetUrl) throw new Error('Missing WebGPU smoke page URL.');
  windowRef = new BrowserWindow({
    show: false,
    width: 320,
    height: 240,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  await windowRef.loadURL(targetUrl);
  const result = await windowRef.webContents.executeJavaScript(
    'window.__GPU_SMOKE_PROMISE__',
    true
  );
  console.log('[WebGPU smoke]', JSON.stringify(result));
  if (result?.ok) finish(0);
  else if (result?.skipped) {
    console.log('[WebGPU smoke] SKIPPED:', result.reason);
    finish(0);
  } else {
    console.error('[WebGPU smoke] FAILED:', result?.error ?? 'No result returned.');
    finish(1);
  }
}).catch((error) => {
  console.error('[WebGPU smoke] Electron harness failed:', error);
  finish(1);
});
