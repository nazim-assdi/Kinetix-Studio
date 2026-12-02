import { app, BrowserWindow, Menu, dialog, ipcMain, safeStorage, shell } from 'electron';
import { access, mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createWriteStream } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { Writable } from 'node:stream';
import { finished } from 'node:stream/promises';
import { config as loadEnv } from 'dotenv';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { startServer } from '../server';

let localServer: Server | null = null;
let mainWindow: BrowserWindow | null = null;
let quitting = false;
let envGeminiApiKey = '';
let lastChosenOfxDirectories: string[] = [];
let persistentOfxRenderChild: ReturnType<typeof spawn> | null = null;
let persistentOfxRenderHelperPath = '';
let persistentOfxRenderStderr = '';
let persistentOfxRenderQueue: Promise<void> = Promise.resolve();

const RENDER_QUALITY = {
  compact: { preset: 'slow', crf: 22, audioBitrate: '160k' },
  balanced: { preset: 'medium', crf: 20, audioBitrate: '192k' },
  master: { preset: 'slow', crf: 16, audioBitrate: '256k' },
  fast: { preset: 'veryfast', crf: 21, audioBitrate: '160k' },
} as const;

type RenderQualityId = keyof typeof RENDER_QUALITY;
type RenderRequest = {
  width: number;
  height: number;
  fps: number;
  duration: number;
  projectName: string;
  quality?: RenderQualityId;
};
type RenderSession = {
  child: ReturnType<typeof spawn> | null;
  audioInput: Writable;
  audioPath: string;
  ffmpegPath: string;
  outputPath: string;
  fileName: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
  quality: RenderQualityId;
  stderr: string;
  done: Promise<{ code: number | null; signal: NodeJS.Signals | null }> | null;
};

const renderSessions = new Map<string, RenderSession>();
const renderedMedia = new Map<string, string>();
const renderLibraryRoot = () => path.join(app.getPath('userData'), 'Project Renders');
const renderOutputRoot = () => path.join(app.getPath('videos'), 'Kinetix Editor Renders');
const renderRegistryPath = () => path.join(renderLibraryRoot(), 'render-index.json');

async function loadRenderRegistry(): Promise<void> {
  try {
    const entries = JSON.parse(await readFile(renderRegistryPath(), 'utf8')) as Array<{ id: string; path: string }>;
    const allowedRoots = [renderOutputRoot(), renderLibraryRoot()].map((root) => path.resolve(root) + path.sep);
    for (const entry of entries) {
      if (!/^[a-f0-9-]{36}$/i.test(entry.id) || typeof entry.path !== 'string') continue;
      const resolved = path.resolve(entry.path);
      // Accept new Videos-folder renders and legacy AppData renders created by older builds.
      if (!allowedRoots.some((root) => resolved.startsWith(root))) continue;
      try { await access(resolved); renderedMedia.set(entry.id, resolved); } catch { /* Ignore removed renders. */ }
    }
  } catch { /* A first run has no render registry. */ }
}

async function saveRenderRegistry(): Promise<void> {
  await mkdir(renderLibraryRoot(), { recursive: true });
  const entries = [...renderedMedia.entries()].map(([id, filePath]) => ({ id, path: filePath }));
  await writeFile(renderRegistryPath(), JSON.stringify(entries, null, 2), 'utf8');
}

function resolveRenderedMedia(id: string): string | null {
  return renderedMedia.get(id) ?? null;
}

function safeProjectFolder(value: string): string {
  const cleaned = value.normalize('NFKC').replace(/[^a-zA-Z0-9 _-]/g, '').trim().replace(/[ ._-]+/g, '-');
  return (cleaned || 'Untitled-Project').slice(0, 64);
}

function ffmpegExecutablePath(): string {
  const executable = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  return app.isPackaged
    ? path.join(process.resourcesPath, 'ffmpeg', executable)
    : path.join(app.getAppPath(), 'node_modules', 'ffmpeg-static', executable);
}

function assertRenderSession(id: string): RenderSession {
  const session = renderSessions.get(id);
  if (!session) throw new Error('Render session was not found or has already closed.');
  return session;
}

function writePipeChunk(stream: Writable, bytes: ArrayBuffer): Promise<void> {
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength === 0 || bytes.byteLength > 64 * 1024 * 1024) {
    return Promise.reject(new Error('Invalid render data chunk.'));
  }
  if (stream.destroyed || !stream.writable) return Promise.reject(new Error('The FFmpeg encoder input is closed.'));
  return new Promise((resolve, reject) => {
    stream.write(Buffer.from(bytes), (error?: Error | null) => error ? reject(error) : resolve());
  });
}

// Keep one stable renderer origin across launches. IndexedDB and localStorage are
// scoped to the origin (including its port), so port: 0 silently made the Project
// Library and autosaves look empty every time the app restarted.
const DESKTOP_SERVER_PORT = 49327;

const encryptedGeminiKeyPath = () => path.join(app.getPath('userData'), 'gemini-api-key.bin');

const execFileAsync = promisify(execFile);
const DEFAULT_SYSTEM_FONTS = [
  'Arial', 'Arial Black', 'Calibri', 'Cambria', 'Cascadia Code',
  'Consolas', 'Courier New', 'Georgia', 'Segoe UI', 'Tahoma',
  'Times New Roman', 'Trebuchet MS', 'Verdana',
];

ipcMain.handle('kinetix:list-system-fonts', async () => {
  try {
    let output = '';
    if (process.platform === 'win32') {
      const script = "Add-Type -AssemblyName System.Drawing; $families = [System.Drawing.FontFamily]::Families | ForEach-Object { $_.Name }; ConvertTo-Json -InputObject @($families) -Compress";
      const result = await execFileAsync('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script,
      ], { windowsHide: true, timeout: 15000, maxBuffer: 2 * 1024 * 1024 });
      output = String(result.stdout ?? '').trim();
      const parsed: unknown = JSON.parse(output);
      const entries = Array.isArray(parsed) ? parsed : [parsed];
      const fonts = [...new Set(entries.filter((item): item is string =>
        typeof item === 'string' && item.trim().length > 0
      ).map((item) => item.trim()))].sort((a, b) => a.localeCompare(b));
      return fonts.length ? fonts : DEFAULT_SYSTEM_FONTS;
    }

    const result = await execFileAsync('fc-list', ['--format', '%{family}\\n'], {
      timeout: 15000, maxBuffer: 2 * 1024 * 1024,
    });
    output = String(result.stdout ?? '');
    const fonts = [...new Set(output.split(/\r?\n/).flatMap((line) =>
      line.split(',').map((family) => family.trim()).filter(Boolean)
    ))].sort((a, b) => a.localeCompare(b));
    return fonts.length ? fonts : DEFAULT_SYSTEM_FONTS;
  } catch (error) {
    console.warn('Could not enumerate installed system fonts:', error);
    return DEFAULT_SYSTEM_FONTS;
  }
});


ipcMain.handle('kinetix:import-alembic', async () => {
  if (!mainWindow) throw new Error('Kinetix Editor window is not available.');
  const selection = await dialog.showOpenDialog(mainWindow, {
    title: 'Import Alembic Scene',
    properties: ['openFile'],
    filters: [{ name: 'Alembic Scene', extensions: ['abc'] }],
  });
  if (selection.canceled || !selection.filePaths[0]) return null;

  const filePath = selection.filePaths[0];
  const { AbcFile } = await import('alembic-js');
  const archive = await AbcFile.openAsync(filePath);
  try {
    const info = archive.getInfo();
    const sampleTime = typeof info.startTime === 'number' ? info.startTime : 0;
    const objects = archive.getObjects();
    const meshObjects = objects.filter((object) => object.type === 'mesh' || object.type === 'subd');
    const meshes = [];
    const errors: string[] = [];

    for (const object of meshObjects) {
      try {
        const mesh = archive.getMesh(object.path, { time: sampleTime });
        if (!mesh.positions || mesh.positions.length < 9 || !mesh.indices || mesh.indices.length < 3) continue;
        if (mesh.positions.length / 3 > 20_000_000 || mesh.indices.length / 3 > 20_000_000) {
          throw new Error('This Alembic mesh exceeds the 20-million vertex/triangle import safety limit.');
        }
        meshes.push({
          name: object.name || object.path.split('/').pop() || 'Alembic Mesh',
          path: object.path,
          positions: mesh.positions,
          normals: mesh.normals ?? null,
          uvs: mesh.uvs ?? null,
          indices: mesh.indices,
          transform: Array.from(mesh.transform ?? []),
        });
      } catch (error) {
        errors.push(object.path + ': ' + (error instanceof Error ? error.message : String(error)));
      }
    }

    if (meshes.length === 0) {
      throw new Error(errors[0] ?? 'No supported polygon meshes were found in this Alembic archive.');
    }

    return {
      fileName: path.basename(filePath),
      info: {
        appName: info.appName ?? '',
        objectCount: info.objectCount ?? objects.length,
        hasAnimation: Boolean(info.hasAnimation),
        fps: (info as typeof info & { fps?: number }).fps ?? 24,
        startTime: sampleTime,
        endTime: info.endTime ?? sampleTime,
      },
      meshes,
      warnings: errors.slice(0, 20),
    };
  } finally {
    archive.close();
  }
});


type OfxHelperReply = {
  id?: string;
  ok?: boolean;
  result?: Record<string, unknown>;
  error?: { code?: string; message?: string };
};

function sendOfxHelperRequest(
  child: ReturnType<typeof spawn>,
  request: { id: string; method: string; directories?: string[]; [key: string]: unknown },
  timeoutMs = 20_000
): Promise<OfxHelperReply> {
  return new Promise((resolve, reject) => {
    const stream = child.stdout;
    if (!stream || !child.stdin) {
      reject(new Error('The native OFX helper did not open its IPC streams.'));
      return;
    }
    let buffer = '';
    const cleanup = () => {
      clearTimeout(timeout);
      stream.off('data', onData);
      child.off('error', onError);
      child.off('close', onClose);
    };
    const onData = (chunk: Buffer | string) => {
      buffer += String(chunk);
      if (buffer.length > 2 * 1024 * 1024) {
        cleanup();
        reject(new Error('The native OFX helper response exceeded the 2 MB limit.'));
        return;
      }
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf('\n');
        if (!line) continue;
        let reply: OfxHelperReply;
        try { reply = JSON.parse(line) as OfxHelperReply; }
        catch { continue; }
        if (reply.id !== request.id) continue;
        cleanup();
        if (!reply.ok) reject(new Error(reply.error?.message ?? 'The native OFX helper rejected the request.'));
        else resolve(reply);
        return;
      }
    };
    const onError = (error: Error) => { cleanup(); reject(error); };
    const onClose = (code: number | null) => {
      cleanup();
      reject(new Error('The native OFX helper exited before replying (code ' + String(code) + ').'));
    };
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error('The native OFX helper did not respond within ' + Math.round(timeoutMs / 1000) + ' seconds.'));
    }, timeoutMs);
    stream.on('data', onData);
    child.once('error', onError);
    child.once('close', onClose);
    try {
      child.stdin.write(JSON.stringify(request) + '\n');
    } catch (error) {
      cleanup();
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

async function acquirePersistentOfxRenderLock(): Promise<() => void> {
  const previous = persistentOfxRenderQueue;
  let release!: () => void;
  persistentOfxRenderQueue = new Promise<void>((resolve) => { release = resolve; });
  await previous;
  return release;
}

async function getPersistentOfxRenderHelper(helperPath: string): Promise<ReturnType<typeof spawn>> {
  if (
    persistentOfxRenderChild &&
    persistentOfxRenderHelperPath === helperPath &&
    !persistentOfxRenderChild.killed &&
    persistentOfxRenderChild.exitCode === null &&
    persistentOfxRenderChild.signalCode === null
  ) {
    return persistentOfxRenderChild;
  }

  if (persistentOfxRenderChild) {
    const previous = persistentOfxRenderChild;
    try {
      await sendOfxHelperRequest(previous, { id: randomUUID(), method: 'host.shutdown' }, 2_000);
    } catch {
      // A failed or already exited worker is replaced below.
    }
    previous.kill();
    persistentOfxRenderChild = null;
    persistentOfxRenderHelperPath = '';
  }

  const child = spawn(helperPath, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  persistentOfxRenderChild = child;
  persistentOfxRenderHelperPath = helperPath;
  persistentOfxRenderStderr = '';
  child.stderr?.on('data', (chunk: Buffer | string) => {
    if (persistentOfxRenderChild === child) {
      persistentOfxRenderStderr = (persistentOfxRenderStderr + String(chunk)).slice(-8_000);
    }
  });
  child.once('close', () => {
    if (persistentOfxRenderChild === child) {
      persistentOfxRenderChild = null;
      persistentOfxRenderHelperPath = '';
    }
  });
  try {
    const handshake = await sendOfxHelperRequest(child, {
      id: randomUUID(),
      method: 'host.handshake',
    }, 20_000);
    const result = handshake.result ?? {};
    if (result.hostName !== 'Kinetix OFX Host' || result.imageTransport !== 'temporary-file') {
      throw new Error('The persistent native OFX helper returned an incompatible handshake.');
    }
    return child;
  } catch (error) {
    if (persistentOfxRenderChild === child) {
      persistentOfxRenderChild = null;
      persistentOfxRenderHelperPath = '';
    }
    child.kill();
    throw error;
  }
}

ipcMain.handle('kinetix:scan-ofx-plugins', async () => {
  const selected = await dialog.showOpenDialog({
    title: 'Choose an OpenFX plug-in folder',
    properties: ['openDirectory', 'multiSelections'],
  });
  if (selected.canceled || selected.filePaths.length === 0) {
    return { cancelled: true, plugins: [], warning: '' };
  }

  lastChosenOfxDirectories = [...selected.filePaths];
  const helperName = process.platform === 'win32' ? 'kinetix-ofx-host.exe' : 'kinetix-ofx-host';
  const helperPath = app.isPackaged
    ? path.join(process.resourcesPath, 'ofx', helperName)
    : path.resolve(process.cwd(), 'native', 'ofx-host', 'build', 'bin', helperName);
  try {
    await access(helperPath);
  } catch {
    throw new Error('The native OpenFX helper is not installed. Build the Kinetix OFX Host component first.');
  }

  // Loading an OFX bundle executes native vendor code. The user explicitly
  // selected this directory; it is still run in a separate helper process.
  const child = spawn(helperPath, [], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr?.on('data', (chunk: Buffer | string) => {
    stderr = (stderr + String(chunk)).slice(-8_000);
  });
  try {
    const handshake = await sendOfxHelperRequest(child, { id: 'handshake', method: 'host.handshake' });
    const scan = await sendOfxHelperRequest(child, {
      id: 'scan',
      method: 'plugin.scan',
      directories: selected.filePaths,
    });
    const payload = scan.result ?? {};
    const plugins = Array.isArray(payload.plugins) ? payload.plugins : [];
    return {
      cancelled: false,
      host: String(payload.host ?? 'Kinetix OFX Host'),
      helperReady: Boolean(handshake.result),
      discoveryOnly: payload.discoveryOnly !== false,
      plugins,
      warning: 'OFX bundles are native code. Only scan folders from vendors you trust. The native host supports connected Filter/Transition RGBA8 renders with explicitly supplied temporal frames and scalar parameters. Full timeline attachment, float/half formats, GPU suites and vendor custom UI are not enabled.',
      diagnostics: stderr,
    };
  } finally {
    try { await sendOfxHelperRequest(child, { id: 'shutdown', method: 'host.shutdown' }); } catch { /* Helper may already have exited. */ }
    child.kill();
  }
});



ipcMain.handle('kinetix:render-ofx-frame', async (_event, args: {
  identifier: string;
  context?: 'filter' | 'transition';
  width: number;
  height: number;
  fps: number;
  timeSeconds: number;
  pixelAspect?: number;
  pixelFormat?: 'RGBA8' | 'RGBA16F' | 'RGBA32F';
  rgba?: ArrayBuffer | Uint8Array;
  inputs?: Array<{
    name: string;
    frames: Array<{ timeSeconds: number; rgba: ArrayBuffer | Uint8Array }>;
  }>;
  parameters?: Record<string, number | boolean>;
}) => {
  if (!lastChosenOfxDirectories.length) {
    throw new Error('Choose and scan an OpenFX plug-in folder before rendering an effect.');
  }
  if (!args || typeof args.identifier !== 'string' || args.identifier.length < 3 || args.identifier.length > 128) {
    throw new Error('The selected OpenFX identifier is invalid.');
  }
  const context = args.context ?? 'filter';
  const pixelFormat = args.pixelFormat ?? 'RGBA8';
  if (context !== 'filter' && context !== 'transition') throw new Error('Only Filter and Transition OpenFX contexts are currently supported.');
  if (!['RGBA8', 'RGBA16F', 'RGBA32F'].includes(pixelFormat)) throw new Error('Unsupported OpenFX pixel format.');
  const width = Math.trunc(args.width);
  const height = Math.trunc(args.height);
  if (!Number.isInteger(width) || !Number.isInteger(height) ||
      width < 1 || height < 1 || width > 4096 || height > 4096 ||
      width * height > 16_777_216) {
    throw new Error('OpenFX RGBA8 render dimensions are outside the supported range.');
  }
  if (!Number.isFinite(args.fps) || args.fps < 1 || args.fps > 120 ||
      !Number.isFinite(args.timeSeconds) || args.timeSeconds < -86_400 || args.timeSeconds > 86_400 ||
      (args.pixelAspect !== undefined && (!Number.isFinite(args.pixelAspect) || args.pixelAspect < 0.25 || args.pixelAspect > 4))) {
    throw new Error('OpenFX render time, frame rate or pixel aspect ratio is invalid.');
  }

  const helperName = process.platform === 'win32' ? 'kinetix-ofx-host.exe' : 'kinetix-ofx-host';
  const helperPath = app.isPackaged
    ? path.join(process.resourcesPath, 'ofx', helperName)
    : path.resolve(process.cwd(), 'native', 'ofx-host', 'build', 'bin', helperName);
  await access(helperPath);

  const inputBytes = width * height * 4;
  const bytesPerComponent = pixelFormat === 'RGBA16F' ? 2 : pixelFormat === 'RGBA32F' ? 4 : 1;
  const expectedOutputBytes = inputBytes * bytesPerComponent;
  const toFrameBuffer = (value: ArrayBuffer | Uint8Array): Buffer => {
    const bytes = value instanceof ArrayBuffer
      ? Buffer.from(value)
      : ArrayBuffer.isView(value)
        ? Buffer.from(value.buffer, value.byteOffset, value.byteLength)
        : null;
    if (!bytes || bytes.byteLength !== inputBytes) {
      throw new Error('Each connected OFX input frame must contain exactly width × height × 4 RGBA8 source bytes.');
    }
    return bytes;
  };

  const inputs = Array.isArray(args.inputs) ? args.inputs : [];
  if (inputs.length > 16) throw new Error('A native OFX render can connect at most 16 input clips.');
  const seenNames = new Set<string>();
  const inputRequests: Array<{ name: string; frames: Array<{ timeSeconds: number; inputPath: string }> }> = [];
  const temporaryPaths: string[] = [];
  const tempRoot = app.getPath('temp');
  const writeInput = async (value: ArrayBuffer | Uint8Array): Promise<string> => {
    const inputPath = path.join(tempRoot, 'kinetix-ofx-input-' + randomUUID() + '.rgba');
    await writeFile(inputPath, toFrameBuffer(value));
    temporaryPaths.push(inputPath);
    return inputPath;
  };

  if (inputs.length) {
    for (const input of inputs) {
      if (!input || typeof input.name !== 'string' || !input.name.trim() || input.name.length > 128) {
        throw new Error('A connected OFX clip has an invalid name.');
      }
      if (seenNames.has(input.name)) throw new Error('Duplicate connected OFX clip: ' + input.name);
      seenNames.add(input.name);
      if (!Array.isArray(input.frames) || input.frames.length < 1 || input.frames.length > 128) {
        throw new Error('Each connected OFX clip must supply between 1 and 128 discrete temporal frames.');
      }
      const frames: Array<{ timeSeconds: number; inputPath: string }> = [];
      for (const frame of input.frames) {
        if (!Number.isFinite(frame.timeSeconds) || frame.timeSeconds < -86_400 || frame.timeSeconds > 86_400) {
          throw new Error('A temporal OFX input frame has an invalid timestamp.');
        }
        frames.push({ timeSeconds: frame.timeSeconds, inputPath: await writeInput(frame.rgba) });
      }
      frames.sort((a, b) => a.timeSeconds - b.timeSeconds);
      for (let index = 1; index < frames.length; index += 1) {
        if (Math.abs(frames[index].timeSeconds - frames[index - 1].timeSeconds) < 1e-6) {
          throw new Error('A connected OFX clip contains duplicate frame timestamps.');
        }
      }
      inputRequests.push({ name: input.name, frames });
    }
  }

  if (args.rgba && !seenNames.has('Source')) {
    if (context === 'transition') {
      throw new Error('Transition context uses SourceFrom and SourceTo; do not also pass the legacy rgba Source frame.');
    }
    inputRequests.push({
      name: 'Source',
      frames: [{ timeSeconds: args.timeSeconds, inputPath: await writeInput(args.rgba) }],
    });
    seenNames.add('Source');
  }

  if (context === 'filter' && !seenNames.has('Source')) {
    throw new Error('Filter context requires a connected Source input.');
  }
  if (context === 'transition' &&
      (!seenNames.has('SourceFrom') || !seenNames.has('SourceTo'))) {
    throw new Error('Transition context requires connected SourceFrom and SourceTo inputs.');
  }

  const parameters = args.parameters ?? {};
  if (Object.keys(parameters).length > 128) throw new Error('A native OFX render can set at most 128 parameters.');
  for (const [name, value] of Object.entries(parameters)) {
    if (!name || name.length > 128 ||
        !(typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)))) {
      throw new Error('OFX parameter values must be finite numbers or booleans with valid parameter names.');
    }
  }

  const outputPath = path.join(tempRoot, 'kinetix-ofx-output-' + randomUUID() + '.rgba');
  temporaryPaths.push(outputPath);

  const releaseRenderLock = await acquirePersistentOfxRenderLock();
  try {
    const child = await getPersistentOfxRenderHelper(helperPath);
    await sendOfxHelperRequest(child, {
      id: randomUUID(),
      method: 'plugin.render',
      directories: lastChosenOfxDirectories,
      identifier: args.identifier,
      context,
      inputs: inputRequests,
      parameters,
      outputPath,
      width,
      height,
      fps: args.fps,
      timeSeconds: args.timeSeconds,
      pixelAspect: args.pixelAspect ?? 1,
      pixelFormat,
    }, 60_000);
    const rendered = await readFile(outputPath);
    if (rendered.byteLength !== expectedOutputBytes) {
      throw new Error('The persistent native OFX helper returned an output frame with an unexpected byte length. ' + persistentOfxRenderStderr);
    }
    const rgbaBytes = new Uint8Array(inputBytes);
    if (pixelFormat === 'RGBA8') {
      rgbaBytes.set(rendered);
    } else if (pixelFormat === 'RGBA32F') {
      for (let index = 0; index < rgbaBytes.length; index += 1) {
        const value = rendered.readFloatLE(index * 4);
        rgbaBytes[index] = Number.isFinite(value) ? Math.max(0, Math.min(255, Math.round(value * 255))) : 0;
      }
    } else {
      const halfToFloat = (half: number): number => {
        const sign = (half & 0x8000) ? -1 : 1;
        const exponent = (half >> 10) & 0x1f;
        const mantissa = half & 0x03ff;
        if (exponent === 0) return sign * Math.pow(2, -14) * (mantissa / 1024);
        if (exponent === 0x1f) return mantissa ? Number.NaN : sign * Number.POSITIVE_INFINITY;
        return sign * Math.pow(2, exponent - 15) * (1 + mantissa / 1024);
      };
      for (let index = 0; index < rgbaBytes.length; index += 1) {
        const value = halfToFloat(rendered.readUInt16LE(index * 2));
        rgbaBytes[index] = Number.isFinite(value) ? Math.max(0, Math.min(255, Math.round(value * 255))) : 0;
      }
    }
    const rgba = rgbaBytes.buffer;
    return { width, height, format: 'RGBA8' as const, pixelFormat, context, rgba };
  } finally {
    releaseRenderLock();
    await Promise.all(temporaryPaths.map((temporaryPath) => unlink(temporaryPath).catch(() => undefined)));
  }
});

ipcMain.handle('kinetix:get-gemini-key', async () => {
  if (process.env.GEMINI_API_KEY?.trim()) return process.env.GEMINI_API_KEY.trim();
  if (!safeStorage.isEncryptionAvailable()) return null;
  try {
    return safeStorage.decryptString(await readFile(encryptedGeminiKeyPath()));
  } catch {
    return null;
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


function startFfmpegForSession(session: RenderSession): void {
  if (session.child) throw new Error('The FFmpeg encoder has already started.');
  const quality = RENDER_QUALITY[session.quality];
  const args = [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-thread_queue_size', '512',
    '-f', 'rawvideo', '-pixel_format', 'rgba',
    '-video_size', `${session.width}x${session.height}`,
    '-framerate', String(session.fps), '-i', 'pipe:0',
    '-thread_queue_size', '512',
    '-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', session.audioPath,
    '-map', '0:v:0', '-map', '1:a:0',
    '-c:v', 'libx264', '-preset', quality.preset, '-crf', String(quality.crf),
    '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-tag:v', 'avc1',
    '-g', String(session.fps * 2), '-keyint_min', String(session.fps),
    '-c:a', 'aac', '-b:a', quality.audioBitrate, '-ar', '48000',
    '-af', 'apad', '-t', session.duration.toFixed(3),
    '-movflags', '+faststart', '-max_muxing_queue_size', '1024',
    session.outputPath,
  ];
  const child = spawn(session.ffmpegPath, args, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
  if (!child.stdin) {
    child.kill();
    throw new Error('Could not open the FFmpeg video input stream.');
  }
  session.child = child;
  session.done = new Promise((resolve) => {
    child.once('close', (code, signal) => resolve({ code, signal }));
  });
  child.stderr?.on('data', (chunk: Buffer | string) => {
    session.stderr = (session.stderr + String(chunk)).slice(-12_000);
  });
  child.once('error', (error) => {
    session.stderr = `${session.stderr}\n${error.message}`.slice(-12_000);
  });
}

ipcMain.handle('kinetix:render-start', async (_event, request: RenderRequest) => {
  if (!request || typeof request !== 'object') throw new Error('Invalid render settings.');
  const width = Math.floor(Number(request.width));
  const height = Math.floor(Number(request.height));
  const fps = Math.floor(Number(request.fps));
  const duration = Number(request.duration);
  if (width < 16 || height < 16 || width > 3840 || height > 3840 || (width * height) > 8_294_400) {
    throw new Error('Render dimensions are outside the supported range.');
  }
  if (![24, 25, 30, 50, 60].includes(fps)) throw new Error('Choose a supported frame rate (24, 25, 30, 50 or 60 FPS).');
  if (!Number.isFinite(duration) || duration <= 0 || duration > 14_400) throw new Error('The render duration is invalid or exceeds four hours.');

  const ffmpegPath = ffmpegExecutablePath();
  try { await access(ffmpegPath); } catch {
    throw new Error('The FFmpeg codec engine is missing. Reinstall Kinetix Editor or install the desktop build with its bundled FFmpeg runtime.');
  }

  const projectFolder = safeProjectFolder(String(request.projectName || 'Untitled Project'));
  const outputDirectory = path.join(renderOutputRoot(), projectFolder);
  await mkdir(outputDirectory, { recursive: true });
  const renderId = randomUUID();
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `${projectFolder.slice(0, 48)}_${timestamp}.mp4`;
  const outputPath = path.join(outputDirectory, fileName);
  const audioPath = path.join(outputDirectory, `.${renderId}.audio.f32le.tmp`);
  const audioInput = createWriteStream(audioPath, { flags: 'wx' });
  const quality = request.quality && request.quality in RENDER_QUALITY ? request.quality : 'compact';

  const session: RenderSession = {
    child: null,
    audioInput,
    audioPath,
    ffmpegPath,
    outputPath,
    fileName,
    width,
    height,
    fps,
    duration,
    quality,
    stderr: '',
    done: null,
  };
  renderSessions.set(renderId, session);
  return { renderId, fileName, width, height, fps, duration };
});

ipcMain.handle('kinetix:render-write-chunk', async (_event, renderId: string, streamKind: 'video' | 'audio', bytes: ArrayBuffer) => {
  const session = assertRenderSession(renderId);
  const stream = streamKind === 'audio'
    ? session.audioInput
    : streamKind === 'video'
      ? session.child?.stdin ?? null
      : null;
  if (!stream) throw new Error('Invalid or unopened render input stream.');
  await writePipeChunk(stream, bytes);
  return true;
});

ipcMain.handle('kinetix:render-end-stream', async (_event, renderId: string, streamKind: 'video' | 'audio') => {
  const session = assertRenderSession(renderId);
  if (streamKind === 'audio') {
    if (!session.audioInput.writableEnded) session.audioInput.end();
    await finished(session.audioInput);
    // Audio is staged to disk before FFmpeg starts. This avoids dual-live-pipe
    // blocking on Windows while keeping the large PCM buffer out of IPC memory.
    startFfmpegForSession(session);
  } else if (streamKind === 'video') {
    if (!session.child?.stdin) throw new Error('The FFmpeg video input has not started.');
    if (!session.child.stdin.writableEnded) session.child.stdin.end();
  } else {
    throw new Error('Invalid render input stream.');
  }
  return true;
});

ipcMain.handle('kinetix:render-finish', async (_event, renderId: string) => {
  const session = assertRenderSession(renderId);
  if (!session.child || !session.done) throw new Error('The FFmpeg render process did not start.');
  if (session.child.stdin && !session.child.stdin.writableEnded) session.child.stdin.end();
  const result = await session.done;
  renderSessions.delete(renderId);
  try { await unlink(session.audioPath); } catch { /* Remove temporary PCM after FFmpeg closes. */ }
  if (result.code !== 0) {
    try { await unlink(session.outputPath); } catch { /* Remove partial file when possible. */ }
    const details = session.stderr.trim();
    throw new Error(details ? `FFmpeg render failed: ${details}` : `FFmpeg stopped with exit code ${result.code ?? result.signal ?? 'unknown'}.`);
  }
  const file = await stat(session.outputPath);
  if (!file.isFile() || file.size < 512) {
    try { await unlink(session.outputPath); } catch { /* Ignore partial cleanup errors. */ }
    throw new Error('FFmpeg produced an empty or incomplete MP4 file.');
  }
  renderedMedia.set(renderId, session.outputPath);
  await saveRenderRegistry();
  return {
    id: renderId,
    name: session.fileName,
    width: session.width,
    height: session.height,
    fps: session.fps,
    duration: session.duration,
    size: file.size,
    src: `http://127.0.0.1:${DESKTOP_SERVER_PORT}/api/rendered/${renderId}`,
  };
});

ipcMain.handle('kinetix:render-reveal', async (_event, renderId: string) => {
  const filePath = resolveRenderedMedia(renderId);
  if (!filePath) throw new Error('The rendered file could not be found. Re-render this project to create it again.');
  await access(filePath);
  shell.showItemInFolder(filePath);
  return true;
});

ipcMain.handle('kinetix:render-cancel', async (_event, renderId: string) => {
  const session = renderSessions.get(renderId);
  if (!session) return true;
  session.child?.kill();
  session.child?.stdin?.destroy();
  session.audioInput.destroy();
  if (session.done) await session.done;
  else await finished(session.audioInput).catch(() => undefined);
  renderSessions.delete(renderId);
  try { await unlink(session.audioPath); } catch { /* Ignore temporary cleanup errors. */ }
  try { await unlink(session.outputPath); } catch { /* Ignore partial cleanup errors. */ }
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

  await loadRenderRegistry();
  localServer = await startServer({
    resolveRenderedMedia,
    port: DESKTOP_SERVER_PORT,
    host: '127.0.0.1',
    staticDirectory: rendererDirectory,
    useVite: !app.isPackaged,
  });

  const address = localServer.address() as AddressInfo | null;
  if (!address || typeof address.port !== 'number') {
    throw new Error('Kinetix Editor local server did not provide a valid port.');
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
    console.error('Kinetix Editor desktop startup failed:', error);
    dialog.showErrorBox('Kinetix Editor could not start', error instanceof Error ? error.message : String(error));
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0 && !quitting) {
    void createMainWindow().catch((error) => {
      console.error('Could not reopen Kinetix Editor:', error);
    });
  }
});

app.on('before-quit', () => {
  quitting = true;
  localServer?.close();
  localServer = null;
  const helper = persistentOfxRenderChild;
  persistentOfxRenderChild = null;
  persistentOfxRenderHelperPath = '';
  if (helper) {
    void sendOfxHelperRequest(helper, { id: randomUUID(), method: 'host.shutdown' }, 2_000)
      .finally(() => helper.kill());
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
