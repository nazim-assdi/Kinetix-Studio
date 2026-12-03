import { app, BrowserWindow, Menu, dialog, ipcMain, safeStorage, shell } from 'electron';
import { execFile } from 'node:child_process';
import { access, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { config as loadEnv } from 'dotenv';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { startServer } from '../server';

let localServer: Server | null = null;
let mainWindow: BrowserWindow | null = null;
let quitting = false;
let envGeminiApiKey = '';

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
    webGpuApiAvailable: true,
  };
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
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
