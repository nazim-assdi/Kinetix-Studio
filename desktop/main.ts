import { app, BrowserWindow, Menu, dialog, ipcMain, safeStorage, shell, sharedTexture } from 'electron';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { config as loadEnv } from 'dotenv';
import path from 'node:path';
import os from 'node:os';
import { parseNativeSharedTextureHandle } from './openfxInteropValidation';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { startServer } from '../server';

let localServer: Server | null = null;
let mainWindow: BrowserWindow | null = null;
let quitting = false;
let envGeminiApiKey = '';

type NativeOfxPluginRecord = {
  path: string;
  identifier: string;
  filterContextSupported?: boolean;
  api?: string;
  version?: string;
  contextsDescribed?: number;
  described?: boolean;
};
type NativeOfxServiceReply = {
  id?: string;
  ok?: boolean;
  result?: Record<string, unknown>;
  error?: { message?: string };
};
type NativeOfxPending = {
  resolve: (reply: NativeOfxServiceReply) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
};

let nativeOfxService: ReturnType<typeof spawn> | null = null;
let nativeOfxStdout = '';
let nativeOfxStderr = '';
const nativeOfxPending = new Map<string, NativeOfxPending>();
const trustedNativeOfxPlugins = new Map<string, NativeOfxPluginRecord>();

function rejectNativeOfxPending(reason: Error): void {
  for (const pending of nativeOfxPending.values()) {
    clearTimeout(pending.timeout);
    pending.reject(reason);
  }
  nativeOfxPending.clear();
}

function ensureNativeOfxService(): NonNullable<typeof nativeOfxService> {
  if (nativeOfxService && nativeOfxService.exitCode === null && !nativeOfxService.killed) {
    return nativeOfxService;
  }
  const helperPath = app.isPackaged
    ? path.join(process.resourcesPath, 'native', 'kinetix-gpu-host.exe')
    : path.resolve(process.cwd(), 'native', 'windows', 'bin', 'kinetix-gpu-host.exe');
  const child = spawn(helperPath, ['--ofx-service', String(process.pid)], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  nativeOfxService = child;
  nativeOfxStdout = '';
  nativeOfxStderr = '';
  child.stdout?.on('data', (chunk: Buffer | string) => {
    nativeOfxStdout += String(chunk);
    if (nativeOfxStdout.length > 8 * 1024 * 1024) {
      nativeOfxStdout = nativeOfxStdout.slice(-2 * 1024 * 1024);
    }
    let newline = nativeOfxStdout.indexOf('\n');
    while (newline >= 0) {
      const line = nativeOfxStdout.slice(0, newline).trim();
      nativeOfxStdout = nativeOfxStdout.slice(newline + 1);
      newline = nativeOfxStdout.indexOf('\n');
      if (!line) continue;
      let reply: NativeOfxServiceReply;
      try { reply = JSON.parse(line) as NativeOfxServiceReply; }
      catch { continue; }
      const id = typeof reply.id === 'string' ? reply.id : '';
      const pending = nativeOfxPending.get(id);
      if (!pending) continue;
      nativeOfxPending.delete(id);
      clearTimeout(pending.timeout);
      if (reply.ok !== true) {
        pending.reject(new Error(reply.error?.message ?? 'The native OpenFX service rejected the request.'));
      } else {
        pending.resolve(reply);
      }
    }
  });
  child.stderr?.on('data', (chunk: Buffer | string) => {
    nativeOfxStderr = (nativeOfxStderr + String(chunk)).slice(-16_000);
  });
  child.once('error', (error) => {
    if (nativeOfxService === child) nativeOfxService = null;
    rejectNativeOfxPending(error);
  });
  child.once('close', (code, signal) => {
    if (nativeOfxService === child) nativeOfxService = null;
    rejectNativeOfxPending(new Error(
      'The native OpenFX service stopped (code ' + String(code) + ', signal ' + String(signal) + '). ' + nativeOfxStderr.slice(-1200)
    ));
  });
  return child;
}

function sendNativeOfxRequest(
  request: Record<string, unknown>,
  timeoutMs = 120_000
): Promise<NativeOfxServiceReply> {
  const child = ensureNativeOfxService();
  const serviceInput = child.stdin;
  if (!serviceInput || child.exitCode !== null) {
    return Promise.reject(new Error('The native OpenFX service is not available.'));
  }
  const id = randomUUID();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      nativeOfxPending.delete(id);
      reject(new Error('The native OpenFX service timed out.'));
    }, timeoutMs);
    nativeOfxPending.set(id, { resolve, reject, timeout });
    try {
      serviceInput.write(JSON.stringify({ ...request, id }) + '\n');
    } catch (error) {
      nativeOfxPending.delete(id);
      clearTimeout(timeout);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}


const encryptedGeminiKeyPath = () => path.join(app.getPath('userData'), 'gemini-api-key.bin');

function runExecutable(command: string, args: string[], timeout = 8000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, {
      windowsHide: true,
      timeout,
      maxBuffer: 2 * 1024 * 1024,
      encoding: 'utf8',
    }, (error, stdout, stderr) => {
      const output = `${stdout ?? ''}\n${stderr ?? ''}`.trim();
      if (error) {
        reject(new Error(output || error.message));
        return;
      }
      resolve(output);
    });
  });
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function probeFfmpegHardware() {
  const bundled = app.isPackaged
    ? path.join(process.resourcesPath, 'ffmpeg', 'ffmpeg.exe')
    : path.resolve(process.cwd(), 'ffmpeg', 'ffmpeg.exe');
  const candidates = [
    process.env.KINETIX_FFMPEG_PATH?.trim(),
    bundled,
    'ffmpeg',
  ].filter((value): value is string => Boolean(value));
  for (const candidate of candidates) {
    try {
      const output = await runExecutable(candidate, ['-hide_banner', '-encoders'], 9000);
      const available = [
        'h264_nvenc', 'hevc_nvenc', 'av1_nvenc',
        'h264_amf', 'hevc_amf', 'av1_amf',
        'h264_qsv', 'hevc_qsv', 'av1_qsv',
      ].filter((encoder) => new RegExp(`\\b${encoder}\\b`).test(output));
      const preferred = ['h264_nvenc', 'h264_amf', 'h264_qsv'].find((encoder) => available.includes(encoder)) ?? null;
      return {
        available: true,
        executable: candidate,
        hardwareEncoders: available,
        preferredH264Encoder: preferred,
        softwareFallback: output.includes('libx264'),
      };
    } catch {
      // Try the next configured or PATH-resolved FFmpeg executable.
    }
  }
  return {
    available: false,
    executable: null,
    hardwareEncoders: [],
    preferredH264Encoder: null,
    softwareFallback: false,
    note: 'FFmpeg was not found. Install FFmpeg or set KINETIX_FFMPEG_PATH.',
  };
}

ipcMain.handle('kinetix:get-gpu-capabilities', async () => {
  const nativeDirectory = app.isPackaged
    ? path.join(process.resourcesPath, 'native')
    : path.resolve(process.cwd(), 'native', 'windows', 'bin');
  const nativeHostPath = path.join(nativeDirectory, 'kinetix-gpu-host.exe');
  const nativeBridgePath = path.join(nativeDirectory, 'kinetix_gpu_bridge.dll');
  let nativeGpu: Record<string, unknown> | null = null;
  try {
    const output = await runExecutable(nativeHostPath, ['--probe'], 7000);
    nativeGpu = JSON.parse(output) as Record<string, unknown>;
  } catch {
    nativeGpu = null;
  }
  const [nativeHostAvailable, nativeBridgeAvailable, ffmpeg] = await Promise.all([
    fileExists(nativeHostPath),
    fileExists(nativeBridgePath),
    probeFfmpegHardware(),
  ]);
  return {
    nativeHostAvailable,
    nativeBridgeAvailable,
    nativeGpu,
    ffmpeg,
    webGpuApiAvailable: null,
  };
});

ipcMain.handle('kinetix:scan-openfx-plugins', async (_event, requestedPath?: unknown) => {
  const nativeDirectory = app.isPackaged
    ? path.join(process.resourcesPath, 'native')
    : path.resolve(process.cwd(), 'native', 'windows', 'bin');
  const nativeHostPath = path.join(nativeDirectory, 'kinetix-gpu-host.exe');
  if (!(await fileExists(nativeHostPath))) {
    throw new Error('The Kinetix native host is not installed. Rebuild the Windows application with native components enabled.');
  }
  if (requestedPath !== undefined &&
      (typeof requestedPath !== 'string' || requestedPath.length > 4096)) {
    throw new Error('OpenFX plugin path must be a string under 4096 characters.');
  }
  const defaultPaths = [
    process.env.OFX_PLUGIN_PATH?.trim(),
    process.env.ProgramFiles ? path.join(process.env.ProgramFiles, 'Common Files', 'OFX', 'Plugins') : '',
    process.env.CommonProgramFiles ? path.join(process.env.CommonProgramFiles, 'OFX', 'Plugins') : '',
    process.env['ProgramFiles(x86)'] ? path.join(process.env['ProgramFiles(x86)'], 'Common Files', 'OFX', 'Plugins') : '',
  ].filter(Boolean);
  const searchPath = typeof requestedPath === 'string' && requestedPath.trim()
    ? requestedPath.trim()
    : defaultPaths.join(';');
  if (!searchPath) {
    return { ok: true, pluginBinariesScanned: 0, pluginsDescribed: 0, plugins: [], note: 'Choose an OpenFX plugin folder or set OFX_PLUGIN_PATH.' };
  }
  const output = await runExecutable(nativeHostPath, ['--ofx-scan', searchPath], 45000);
  let result: Record<string, unknown>;
  try { result = JSON.parse(output) as Record<string, unknown>; }
  catch { throw new Error('The OpenFX scanner returned invalid output: ' + output.slice(0, 600)); }
  if (result.ok !== true || !Array.isArray(result.plugins)) {
    throw new Error('The native OpenFX scanner did not return a valid plugin list.');
  }
  trustedNativeOfxPlugins.clear();
  for (const candidate of result.plugins as NativeOfxPluginRecord[]) {
    if (candidate && candidate.described && candidate.filterContextSupported === true && candidate.path && candidate.identifier) {
      trustedNativeOfxPlugins.set(candidate.identifier, candidate);
    }
  }
  return {
    ...result,
    searchPath,
    renderingEnabled: true,
    timelineIntegrationEnabled: true,
    note: 'OpenFX filters can be attached to timeline clips. Compatible OpenGL plug-ins render into a shared D3D11 texture; CPU-only plug-ins use a texture upload fallback.',
  };
});

ipcMain.handle('kinetix:destroy-openfx-instance', async (_event, raw: unknown) => {
  if (!raw || typeof raw !== 'object') throw new Error('Invalid OpenFX instance release request.');
  const args = raw as { clipId?: unknown; effectId?: unknown };
  const clipId = typeof args.clipId === 'string' ? args.clipId : '';
  const effectId = typeof args.effectId === 'string' ? args.effectId : '';
  if (!/^[A-Za-z0-9_.:-]{1,120}$/.test(clipId) ||
      !/^[A-Za-z0-9_.:-]{1,120}$/.test(effectId)) {
    throw new Error('The OpenFX clip or effect identifier is invalid.');
  }
  if (!nativeOfxService || nativeOfxService.exitCode !== null) return { destroyed: true };
  const reply = await sendNativeOfxRequest({
    method: 'destroy-instance',
    sessionKey: clipId + ':' + effectId,
  }, 30_000);
  return { destroyed: reply.result?.destroyed === true };
});

ipcMain.handle('kinetix:render-openfx-frame', async (_event, raw: unknown) => {
  if (!raw || typeof raw !== 'object') throw new Error('Invalid OpenFX render request.');
  const args = raw as {
    clipId?: unknown; effectId?: unknown; identifier?: unknown; pluginPath?: unknown;
    width?: unknown; height?: unknown; fps?: unknown; timeSeconds?: unknown;
    rgba?: unknown; parameters?: unknown;
  };
  const clipId = typeof args.clipId === 'string' ? args.clipId : '';
  const effectId = typeof args.effectId === 'string' ? args.effectId : '';
  const identifier = typeof args.identifier === 'string' ? args.identifier : '';
  if (!/^[A-Za-z0-9_.:-]{1,120}$/.test(clipId) ||
      !/^[A-Za-z0-9_.:-]{1,120}$/.test(effectId) ||
      !/^[A-Za-z][A-Za-z0-9_.:-]{2,127}$/.test(identifier)) {
    throw new Error('The OpenFX clip, effect or plug-in identifier is invalid.');
  }
  const trusted = trustedNativeOfxPlugins.get(identifier);
  if (!trusted || trusted.path !== args.pluginPath) {
    throw new Error('Scan and explicitly trust this OpenFX plug-in folder before rendering it.');
  }
  const width = Math.trunc(Number(args.width));
  const height = Math.trunc(Number(args.height));
  const fps = Number(args.fps ?? 30);
  const timeSeconds = Number(args.timeSeconds);
  if (!Number.isInteger(width) || !Number.isInteger(height) ||
      width < 1 || height < 1 || width > 4096 || height > 4096 ||
      width * height * 4 > 256 * 1024 * 1024 ||
      !Number.isFinite(fps) || fps < 1 || fps > 120 ||
      !Number.isFinite(timeSeconds) || timeSeconds < 0) {
    throw new Error('The OpenFX frame dimensions, frame rate or time are invalid.');
  }
  if (!(args.rgba instanceof ArrayBuffer) && !ArrayBuffer.isView(args.rgba)) {
    throw new Error('The timeline frame pixel buffer is missing.');
  }
  const rgbaView = args.rgba instanceof ArrayBuffer
    ? Buffer.from(args.rgba)
    : Buffer.from(
        (args.rgba as ArrayBufferView).buffer,
        (args.rgba as ArrayBufferView).byteOffset,
        (args.rgba as ArrayBufferView).byteLength
      );
  const expectedBytes = width * height * 4;
  if (rgbaView.byteLength !== expectedBytes) {
    throw new Error('The timeline frame pixel buffer does not match its dimensions.');
  }
  if (!sharedTexture || typeof sharedTexture.importSharedTexture !== 'function' ||
      typeof sharedTexture.sendSharedTexture !== 'function') {
    throw new Error('This Electron runtime does not expose the experimental shared-texture API.');
  }
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) {
    throw new Error('The Kinetix Editor renderer is not available.');
  }

  const inputDirectory = await mkdtemp(path.join(os.tmpdir(), 'kinetix-ofx-frame-'));
  const inputPath = path.join(inputDirectory, randomUUID() + '.rgba');
  await writeFile(inputPath, rgbaView);
  let imported: ReturnType<typeof sharedTexture.importSharedTexture> | null = null;
  let nativeFrameId: string | null = null;
  let releaseCallbackInstalled = false;
  try {
    const reply = await sendNativeOfxRequest({
      method: 'render',
      sessionKey: clipId + ':' + effectId,
      pluginPath: trusted.path,
      identifier,
      context: 'OfxImageEffectContextFilter',
      inputPath,
      width,
      height,
      fps,
      timeSeconds,
      parameters: args.parameters && typeof args.parameters === 'object' ? args.parameters : {},
    });
    const result = reply.result ?? {};
    const frameId = String(result.frameId ?? '');
    nativeFrameId = frameId || null;
    if (!frameId) throw new Error('The native OpenFX service returned an invalid shared texture frame ID.');
    const ntHandle = Buffer.alloc(8);
    ntHandle.writeBigUInt64LE(parseNativeSharedTextureHandle(result.handle));
    imported = sharedTexture.importSharedTexture({
      textureInfo: {
        pixelFormat: 'bgra',
        codedSize: { width, height },
        timestamp: Math.round(timeSeconds * 1_000_000),
        handle: { ntHandle },
      },
      allReferencesReleased: () => {
        void sendNativeOfxRequest({ method: 'release-frame', frameId }, 30_000).catch((error) => {
          console.warn('Could not release the native OpenFX shared frame:', error);
        });
      },
    });
    releaseCallbackInstalled = true;
    await sharedTexture.sendSharedTexture({
      frame: mainWindow.webContents.mainFrame,
      importedSharedTexture: imported,
    }, {
      type: 'kinetix-native-ofx-frame',
      clipId,
      effectId,
      timeSeconds,
      width,
      height,
      frameId,
      renderPath: String(result.renderPath ?? 'unknown'),
      instanceReused: result.instanceReused === true,
    });
    imported.release();
    imported = null;
    return {
      accepted: true,
      frameId,
      timeSeconds,
      renderPath: String(result.renderPath ?? 'unknown'),
      instanceReused: result.instanceReused === true,
    };
  } finally {
    if (imported) imported.release();
    if (nativeFrameId && !releaseCallbackInstalled) {
      void sendNativeOfxRequest({ method: 'release-frame', frameId: nativeFrameId }, 30_000).catch(() => undefined);
    }
    await rm(inputDirectory, { recursive: true, force: true });
  }
});
ipcMain.handle('kinetix:has-gemini-key', async () => {
  if (process.env.GEMINI_API_KEY?.trim()) return true;
  try {
    await readFile(encryptedGeminiKeyPath());
    return true;
  } catch {
    return false;
  }
});

ipcMain.handle('kinetix:save-gemini-key', async (_event, value: unknown) => {
  if (typeof value !== 'string' || value.trim().length < 10 || value.length > 512) {
    throw new Error('Enter a valid Gemini API key.');
  }
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('Windows secure storage is unavailable. Restart the app and try again.');
  }
  const key = value.trim();
  const filePath = encryptedGeminiKeyPath();
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, safeStorage.encryptString(key));
  process.env.GEMINI_API_KEY = key;
  return true;
});

ipcMain.handle('kinetix:remove-gemini-key', async () => {
  try {
    await unlink(encryptedGeminiKeyPath());
  } catch {
    // Removing an already absent local key is safe.
  }
  if (envGeminiApiKey) process.env.GEMINI_API_KEY = envGeminiApiKey;
  else delete process.env.GEMINI_API_KEY;
  return true;
});


ipcMain.handle('kinetix:ffmpeg-transcode', async (_event, payload: unknown) => {
  if (!payload || typeof payload !== 'object') throw new Error('Invalid FFmpeg transcode request.');
  const request = payload as { data?: unknown };
  let input: Buffer;
  if (request.data instanceof ArrayBuffer) {
    input = Buffer.from(request.data);
  } else if (ArrayBuffer.isView(request.data)) {
    const view = request.data as ArrayBufferView;
    input = Buffer.from(view.buffer, view.byteOffset, view.byteLength);
  } else {
    throw new Error('The rendered video payload is missing.');
  }
  if (input.byteLength < 16 || input.byteLength > 768 * 1024 * 1024) {
    throw new Error('The rendered video must be between 16 bytes and 768 MB for native transcoding.');
  }

  const capabilities = await probeFfmpegHardware();
  if (!capabilities.available || !capabilities.executable) {
    throw new Error(capabilities.note ?? 'FFmpeg is not available.');
  }
  const hardwareEncoder = capabilities.preferredH264Encoder;
  const encoder = hardwareEncoder ?? (capabilities.softwareFallback ? 'libx264' : null);
  if (!encoder) throw new Error('FFmpeg has no supported H.264 encoder on this system.');

  const tempDirectory = path.join(app.getPath('temp'), 'kinetix-native-export');
  await mkdir(tempDirectory, { recursive: true });
  const jobId = randomUUID();
  const inputPath = path.join(tempDirectory, `${jobId}.webm`);
  const outputPath = path.join(tempDirectory, `${jobId}.mp4`);
  try {
    await writeFile(inputPath, input);
    const encoderOptions = encoder === 'h264_nvenc'
      ? ['-c:v', encoder, '-preset', 'p5', '-rc', 'vbr', '-cq', '22', '-b:v', '0']
      : encoder === 'h264_amf'
        ? ['-c:v', encoder, '-quality', 'balanced', '-rc', 'cqp', '-qp_i', '22', '-qp_p', '22']
        : encoder === 'h264_qsv'
          ? ['-c:v', encoder, '-preset', 'medium', '-global_quality', '23']
          : ['-c:v', encoder, '-preset', 'veryfast', '-crf', '22'];
    await runExecutable(capabilities.executable, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', inputPath,
      '-map', '0:v:0',
      '-map', '0:a?',
      ...encoderOptions,
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-b:a', '192k',
      '-movflags', '+faststart',
      outputPath,
    ], 600000);
    const output = await readFile(outputPath);
    if (output.byteLength === 0) throw new Error('FFmpeg produced an empty MP4 file.');
    const bytes = new Uint8Array(output.byteLength);
    bytes.set(output);
    return { data: bytes.buffer, extension: 'mp4', encoder };
  } finally {
    await Promise.all([
      rm(inputPath, { force: true }),
      rm(outputPath, { force: true }),
    ]);
  }
});

async function createMainWindow(): Promise<void> {
  // Keep private API credentials in the per-user app data folder, not inside the installer.
  loadEnv({ path: path.join(app.getPath('userData'), '.env'), override: false });
  envGeminiApiKey = process.env.GEMINI_API_KEY?.trim() ?? '';
  if (safeStorage.isEncryptionAvailable()) {
    try {
      const encryptedKey = await readFile(encryptedGeminiKeyPath());
      process.env.GEMINI_API_KEY = safeStorage.decryptString(encryptedKey);
    } catch {
      // No locally saved key yet (or an invalid encrypted file); use the .env key if present.
      if (envGeminiApiKey) process.env.GEMINI_API_KEY = envGeminiApiKey;
    }
  }

  const rendererDirectory = app.isPackaged
    ? path.join(process.resourcesPath, 'dist')
    : path.resolve(process.cwd(), 'dist');
  const desktopIconPath = app.isPackaged
    ? path.join(process.resourcesPath, 'kinetix-icon.png')
    : path.resolve(process.cwd(), 'public', 'kinetix-icon.png');

  localServer = await startServer({
    port: 0,
    host: '127.0.0.1',
    staticDirectory: rendererDirectory,
    useVite: !app.isPackaged,
  });

  const address = localServer.address() as AddressInfo | null;
  if (!address || typeof address.port !== 'number') {
    throw new Error('Kinetix Studio local server did not provide a valid port.');
  }
  const appUrl = `http://127.0.0.1:${address.port}`;

  mainWindow = new BrowserWindow({
    width: 1600,
    height: 980,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    title: 'Kinetix Editor',
    backgroundColor: '#111215',
    icon: desktopIconPath,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#181A1F', symbolColor: '#E6E8EC', height: 48 },
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      preload: path.join(app.getAppPath(), 'dist-electron', 'preload.cjs'),
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!targetUrl.startsWith(appUrl)) event.preventDefault();
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(appUrl);
}

app.whenReady().then(async () => {
  try {
    app.setName('Kinetix Editor');
    Menu.setApplicationMenu(null);
    app.setAppUserModelId('com.ntech.kinetixstudio');
    await createMainWindow();
  } catch (error) {
    console.error('Kinetix Studio desktop startup failed:', error);
    dialog.showErrorBox('Kinetix Studio could not start', error instanceof Error ? error.message : String(error));
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0 && !quitting) {
    void createMainWindow().catch((error) => {
      console.error('Could not reopen Kinetix Studio:', error);
    });
  }
});

app.on('before-quit', () => {
  quitting = true;
  localServer?.close();
  localServer = null;
  const service = nativeOfxService;
  nativeOfxService = null;
  try { service?.stdin?.end(); } catch { /* Closing stdin lets the helper destroy retained plug-in instances. */ }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
