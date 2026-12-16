import { app, BrowserWindow, Menu, dialog, ipcMain, safeStorage, screen, session, shell } from 'electron';
import { access, mkdir, readFile, readdir, realpath, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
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
import { ProxyMediaManager, type ProxyMediaRequest } from './proxyMedia';
import { decodeAudioFileToFloat32Pcm, decodeAudioSegmentToMonoFloat32Pcm } from './ffmpegAudioDecoder';
import { isAllowedOfflineCoreRequest } from './offlineNetworkPolicy';
import { TemporalRotoWorker, resolveTemporalRotoPaths } from './temporalRotoWorker';
import { buildH264EncoderArgs, buildHardwareDecodeInputArgs, selectHardwareH264Encoder, summarizeFfmpegCapabilities, type H264EncoderId, type FfmpegRuntimeCapabilities } from './ffmpegCapabilities';
import { NativeFrameDecoderManager, type NativeDecoderRequest } from './nativeFrameDecoder';

let localServer: Server | null = null;
let mainWindow: BrowserWindow | null = null;
let quitting = false;
let envGeminiApiKey = '';
let proxyMediaManager: ProxyMediaManager | null = null;
let audioStudioActive = false;
let temporalRotoWorker: TemporalRotoWorker | null = null;
const temporalRotoPaths = () => resolveTemporalRotoPaths(app.isPackaged, process.resourcesPath, app.getAppPath(), app.getPath('userData'));
const getTemporalRotoWorker = () => {
  if (!temporalRotoWorker) {
    const paths = temporalRotoPaths();
    temporalRotoWorker = new TemporalRotoWorker(paths.pythonPath, paths.workerPath, paths.cachePath);
  }
  return temporalRotoWorker;
};

ipcMain.on('kinetix:audio-studio:set-active', (event, active: unknown) => {
  if (event.sender !== mainWindow?.webContents) return;
  audioStudioActive = active === true;
});

const RENDER_QUALITY = {
  compact: { preset: 'slow', crf: 22, audioBitrate: '160k' },
  balanced: { preset: 'medium', crf: 20, audioBitrate: '192k' },
  master: { preset: 'slow', crf: 16, audioBitrate: '256k' },
  max: { preset: 'veryslow', crf: 12, audioBitrate: '320k' },
  fast: { preset: 'veryfast', crf: 21, audioBitrate: '160k' },
} as const;

const RENDER_FORMATS = {
  h264: {
    label: 'H.264 MP4',
    extension: 'mp4',
    videoArgs: [],
    audioArgs: [],
    containerArgs: ['-movflags', '+faststart'],
  },
  prores422: {
    label: 'Apple ProRes 422',
    extension: 'mov',
    videoArgs: ['-c:v', 'prores_ks', '-profile:v', '2', '-pix_fmt', 'yuv422p10le', '-vendor', 'apl0', '-tag:v', 'apcn'],
    audioArgs: ['-c:a', 'pcm_s24le'],
    containerArgs: ['-movflags', '+faststart'],
  },
  prores422hq: {
    label: 'Apple ProRes 422 HQ',
    extension: 'mov',
    videoArgs: ['-c:v', 'prores_ks', '-profile:v', '3', '-pix_fmt', 'yuv422p10le', '-vendor', 'apl0', '-tag:v', 'apch'],
    audioArgs: ['-c:a', 'pcm_s24le'],
    containerArgs: ['-movflags', '+faststart'],
  },
  prores4444: {
    label: 'Apple ProRes 4444 + Alpha',
    extension: 'mov',
    videoArgs: ['-c:v', 'prores_ks', '-profile:v', '4', '-pix_fmt', 'yuva444p10le', '-vendor', 'apl0', '-tag:v', 'ap4h'],
    audioArgs: ['-c:a', 'pcm_s24le'],
    containerArgs: ['-movflags', '+faststart'],
  },
  dnxhrhq: {
    label: 'Avid DNxHR HQ',
    extension: 'mov',
    videoArgs: ['-c:v', 'dnxhd', '-profile:v', 'dnxhr_hq', '-pix_fmt', 'yuv422p'],
    audioArgs: ['-c:a', 'pcm_s24le'],
    containerArgs: ['-movflags', '+faststart'],
  },
  dnxhrhqx: {
    label: 'Avid DNxHR HQX 10-bit',
    extension: 'mov',
    videoArgs: ['-c:v', 'dnxhd', '-profile:v', 'dnxhr_hqx', '-pix_fmt', 'yuv422p10le'],
    audioArgs: ['-c:a', 'pcm_s24le'],
    containerArgs: ['-movflags', '+faststart'],
  },
  dnxhr444: {
    label: 'Avid DNxHR 444',
    extension: 'mov',
    videoArgs: ['-c:v', 'dnxhd', '-profile:v', 'dnxhr_444', '-pix_fmt', 'yuv444p10le'],
    audioArgs: ['-c:a', 'pcm_s24le'],
    containerArgs: ['-movflags', '+faststart'],
  },
  ffv1: {
    label: 'FFV1 Lossless',
    extension: 'mkv',
    videoArgs: ['-c:v', 'ffv1', '-level', '3', '-coder', '1', '-context', '1', '-g', '1', '-slicecrc', '1', '-pix_fmt', 'bgra'],
    audioArgs: ['-c:a', 'pcm_s24le'],
    containerArgs: [],
  },
} as const;

type RenderQualityId = keyof typeof RENDER_QUALITY;
type RenderFormatId = keyof typeof RENDER_FORMATS;
type RenderRequest = {
  width: number;
  height: number;
  fps: number;
  duration: number;
  projectName: string;
  quality?: RenderQualityId;
  format?: RenderFormatId;
  /** 16-bit RGBA PQ / Rec.2020 input for supported 10-bit master codecs. */
  hdr10?: boolean;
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
  format: RenderFormatId;
  hdr10: boolean;
  videoEncoder: string;
  videoFrameBytes: number;
  stderr: string;
  done: Promise<{ code: number | null; signal: NodeJS.Signals | null }> | null;
};

const renderSessions = new Map<string, RenderSession>();
const renderedMedia = new Map<string, string>();
const approvedOpenFxPlugins = new Map<string, { pluginFolder: string; library: string }>();
// Keep isolated native workers under the app lifecycle so shutdown cannot leave
// a third-party plug-in process running after Kinetix Editor exits.
const openFxWorkerProcesses = new Set<ReturnType<typeof spawn>>();

const renderLibraryRoot = () => path.join(app.getPath('userData'), 'Project Renders');
const renderOutputRoot = () => path.join(app.getPath('videos'), 'Kinetix Editor Renders');
const renderRegistryPath = () => path.join(renderLibraryRoot(), 'render-index.json');

let blockedExternalRendererRequests = 0;

/**
 * Core editing must never depend on a CDN, remote font, hosted media URL or
 * external web API. Local assets (file/blob/data) and the loopback-only
 * Electron/Express bridge remain available. Optional Gemini calls are made
 * by the local Node server only when an AI feature is explicitly requested.
 */
function installOfflineCoreNetworkGuard(): void {
  session.defaultSession.webRequest.onHeadersReceived(
    { urls: ['http://127.0.0.1/*'] },
    (details, callback) => {
      let isLocalEditor = false;
      try { isLocalEditor = new URL(details.url).hostname === '127.0.0.1'; } catch { /* Ignore malformed URLs. */ }
      if (!isLocalEditor) {
        callback({ responseHeaders: details.responseHeaders });
        return;
      }
      callback({ responseHeaders: {
        ...details.responseHeaders,
        'Cross-Origin-Opener-Policy': ['same-origin'],
        'Cross-Origin-Embedder-Policy': ['require-corp'],
      } });
    },
  );
  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    (details, callback) => {
      if (isAllowedOfflineCoreRequest(details.url)) {
        callback({ cancel: false });
        return;
      }

      blockedExternalRendererRequests += 1;
      if (blockedExternalRendererRequests <= 8) {
        let host = 'unknown host';
        try { host = new URL(details.url).host; } catch { /* Keep a safe diagnostic label. */ }
        console.info(`[Offline Core] Blocked remote renderer request to ${host}.`);
      }
      callback({ cancel: true });
    },
  );
}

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

const nativeFrameDecoderManager = new NativeFrameDecoderManager(
  ffmpegExecutablePath,
  (frame) => {
    const window = mainWindow;
    if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return;
    if (frame.sharedBuffer) {
      try {
        window.webContents.send('kinetix:native-video:frame', { ...frame, rgba: undefined });
        return;
      } catch (error) {
        console.warn('Shared native frame transport unavailable; using copied IPC payload:', error);
      }
    }
    const rgba = new Uint8Array(frame.rgba.byteLength);
    rgba.set(frame.rgba);
    window.webContents.send('kinetix:native-video:frame', { ...frame, rgba, sharedBuffer: undefined });
  },
  async () => {
    try {
      const capabilities = await getFfmpegRuntimeCapabilities();
      return buildHardwareDecodeInputArgs(capabilities.hardwareAccelerationMethods, process.platform);
    } catch {
      return [];
    }
  },
);

let ffmpegCapabilitiesPromise: Promise<FfmpegRuntimeCapabilities> | null = null;
const hardwareEncoderProbeCache = new Map<string, Promise<boolean>>();

async function getFfmpegRuntimeCapabilities(): Promise<FfmpegRuntimeCapabilities> {
  if (!ffmpegCapabilitiesPromise) {
    ffmpegCapabilitiesPromise = (async () => {
      const executable = ffmpegExecutablePath();
      const [version, hardware, encoders] = await Promise.all([
        execFileAsync(executable, ['-hide_banner', '-version'], { windowsHide: true, timeout: 10_000, maxBuffer: 2 * 1024 * 1024 }),
        execFileAsync(executable, ['-hide_banner', '-hwaccels'], { windowsHide: true, timeout: 10_000, maxBuffer: 2 * 1024 * 1024 }),
        execFileAsync(executable, ['-hide_banner', '-encoders'], { windowsHide: true, timeout: 10_000, maxBuffer: 8 * 1024 * 1024 }),
      ]);
      return summarizeFfmpegCapabilities(String(version.stdout ?? ''), String(hardware.stdout ?? ''), String(encoders.stdout ?? ''));
    })().catch((error) => {
      ffmpegCapabilitiesPromise = null;
      throw error;
    });
  }
  return ffmpegCapabilitiesPromise;
}

async function canUseHardwareH264Encoder(
  ffmpegPath: string,
  encoder: H264EncoderId,
  width: number,
  height: number,
  fps: number,
  quality: RenderQualityId,
): Promise<boolean> {
  if (encoder === 'libx264') return true;
  const probeWidth = Math.max(160, Math.min(1280, width - (width % 2)));
  const probeHeight = Math.max(120, Math.min(720, height - (height % 2)));
  const key = [encoder, probeWidth, probeHeight, fps, quality].join(':');
  let pending = hardwareEncoderProbeCache.get(key);
  if (!pending) {
    pending = execFileAsync(ffmpegPath, [
      '-hide_banner', '-loglevel', 'error', '-nostdin',
      '-f', 'lavfi', '-i', `color=c=black:s=${probeWidth}x${probeHeight}:r=${fps}`,
      '-frames:v', '1',
      ...buildH264EncoderArgs(encoder, quality, fps),
      '-f', 'null', '-',
    ], { windowsHide: true, timeout: 20_000, maxBuffer: 2 * 1024 * 1024 })
      .then(() => true)
      .catch(() => false);
    hardwareEncoderProbeCache.set(key, pending);
  }
  return pending;
}

async function selectVerifiedH264Encoder(
  ffmpegPath: string,
  width: number,
  height: number,
  fps: number,
  quality: RenderQualityId,
): Promise<H264EncoderId> {
  let capabilities: FfmpegRuntimeCapabilities;
  try {
    capabilities = await getFfmpegRuntimeCapabilities();
  } catch {
    return 'libx264';
  }
  const candidate = selectHardwareH264Encoder(capabilities.encoders, process.platform);
  if (!candidate) return 'libx264';
  return await canUseHardwareH264Encoder(ffmpegPath, candidate, width, height, fps, quality)
    ? candidate
    : 'libx264';
}

function nativeMediaEnginePath(): string {
  const executable = process.platform === 'win32' ? 'kinetix-media-engine.exe' : 'kinetix-media-engine';
  return app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar.unpacked', 'dist-electron', 'native', executable)
    : path.join(process.cwd(), 'dist-electron', 'native', executable);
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


type OpenFxOverlayCommand = {
  kind: 'primitive' | 'text';
  primitive?: number;
  points?: Array<[number, number]>;
  text?: string;
  position?: [number, number];
  alignment?: number;
  colour: [number, number, number, number];
  lineWidth: number;
  stipple: number;
};

type OpenFxFrameResult = { bytes: Uint8Array; overlay: OpenFxOverlayCommand[] };

type OpenFxWorker = {
  key: string;
  child: ReturnType<typeof spawn>;
  stdoutIterator: AsyncIterator<Buffer>;
  stdoutBuffer: Buffer;
  stderr: string;
  closed: boolean;
  ready: Promise<void>;
  queue: Promise<void>;
};

const openFxWorkers = new Map<string, OpenFxWorker>();

function releaseOpenFxWorker(worker: OpenFxWorker): void {
  worker.closed = true;
  if (openFxWorkers.get(worker.key) === worker) openFxWorkers.delete(worker.key);
  openFxWorkerProcesses.delete(worker.child);
}

function stopOpenFxWorker(worker: OpenFxWorker): void {
  releaseOpenFxWorker(worker);
  try {
    if (!worker.child.killed) worker.child.kill();
  } catch (error) {
    console.warn('Could not stop an OpenFX worker:', error);
  }
}

async function readOpenFxWorkerLine(worker: OpenFxWorker): Promise<string> {
  while (true) {
    const newline = worker.stdoutBuffer.indexOf(0x0a);
    if (newline >= 0) {
      const line = worker.stdoutBuffer.subarray(0, newline).toString('utf8').replace(/\r$/, '');
      worker.stdoutBuffer = worker.stdoutBuffer.subarray(newline + 1);
      return line;
    }
    if (worker.stdoutBuffer.byteLength > 16 * 1024) {
      throw new Error('OpenFX worker protocol line exceeded its 16 KB limit.');
    }
    const next = await worker.stdoutIterator.next();
    if (next.done) {
      throw new Error(worker.stderr.trim() || 'OpenFX worker exited before returning a protocol response.');
    }
    const chunk = Buffer.isBuffer(next.value) ? next.value : Buffer.from(next.value);
    worker.stdoutBuffer = worker.stdoutBuffer.length
      ? Buffer.concat([worker.stdoutBuffer, chunk])
      : chunk;
  }
}

async function readOpenFxWorkerBytes(worker: OpenFxWorker, byteLength: number): Promise<Buffer> {
  if (!Number.isInteger(byteLength) || byteLength < 0 || byteLength > 64 * 1024 * 1024) {
    throw new Error('OpenFX worker requested an invalid output frame size.');
  }
  while (worker.stdoutBuffer.byteLength < byteLength) {
    const next = await worker.stdoutIterator.next();
    if (next.done) {
      throw new Error(worker.stderr.trim() || 'OpenFX worker returned a truncated frame.');
    }
    const chunk = Buffer.isBuffer(next.value) ? next.value : Buffer.from(next.value);
    worker.stdoutBuffer = worker.stdoutBuffer.length
      ? Buffer.concat([worker.stdoutBuffer, chunk])
      : chunk;
  }
  const output = worker.stdoutBuffer.subarray(0, byteLength);
  worker.stdoutBuffer = worker.stdoutBuffer.subarray(byteLength);
  return output;
}

function createOpenFxWorker(
  key: string,
  hostPath: string,
  pluginFolder: string,
  identifier: string,
  width: number,
  height: number,
  contextName: string,
): OpenFxWorker {
  const child = spawn(hostPath, [
    '--serve', pluginFolder, identifier, String(width), String(height), contextName,
  ], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  if (!child.stdin || !child.stdout || !child.stderr) {
    child.kill();
    throw new Error('Could not create the OpenFX worker IPC pipes.');
  }

  const worker: OpenFxWorker = {
    key,
    child,
    stdoutIterator: child.stdout[Symbol.asyncIterator]() as AsyncIterator<Buffer>,
    stdoutBuffer: Buffer.alloc(0),
    stderr: '',
    closed: false,
    ready: Promise.resolve(),
    queue: Promise.resolve(),
  };
  openFxWorkerProcesses.add(child);
  child.stderr.on('data', (chunk: Buffer) => {
    if (worker.stderr.length < 16_384) {
      worker.stderr += chunk.toString('utf8').slice(0, 16_384 - worker.stderr.length);
    }
  });
  child.on('error', (error) => {
    worker.stderr = (worker.stderr + '\n' + error.message).slice(-16_384);
    releaseOpenFxWorker(worker);
  });
  child.on('close', () => releaseOpenFxWorker(worker));

  worker.ready = readOpenFxWorkerLine(worker).then((line) => {
    if (line.startsWith('ERROR\t')) {
      throw new Error(line.slice(6) || worker.stderr || 'OpenFX worker initialization failed.');
    }
    if (line !== 'READY') {
      throw new Error(worker.stderr.trim() || 'OpenFX worker did not complete its startup handshake.');
    }
  }).catch((error) => {
    stopOpenFxWorker(worker);
    throw error;
  });
  return worker;
}

async function renderWithPersistentOpenFxWorker(
  worker: OpenFxWorker,
  request: {
    fps: number;
    duration: number;
    time: number;
    overrides: string;
    inputBytes: Buffer;
    auxiliaryInputs: Array<{ clipName: string; bytes: Buffer }>;
    expectedBytes: number;
  },
): Promise<OpenFxFrameResult> {
  const operation = (async () => {
    await worker.ready;
    if (worker.closed || worker.child.killed || !worker.child.stdin) {
      throw new Error('The persistent OpenFX worker is no longer available.');
    }

    const auxiliaryNames = request.auxiliaryInputs.map((input) => input.clipName);
    const header = Buffer.from(
      [request.fps, request.duration, request.time, request.overrides || '-', auxiliaryNames.length, auxiliaryNames.join(',') || '-', 'frame'].join('\t') + '\n',
      'utf8',
    );
    const framePayload = Buffer.concat([header, request.inputBytes, ...request.auxiliaryInputs.map((input) => input.bytes)]);
    await new Promise<void>((resolve, reject) => {
      worker.child.stdin!.write(framePayload, (error?: Error | null) => {
        if (error) reject(error);
        else resolve();
      });
    });

    const response = await readOpenFxWorkerLine(worker);
    if (response.startsWith('ERR\t')) {
      throw new Error(response.slice(4) || 'OpenFX frame rendering failed.');
    }
    const [status, lengthText, overlayLengthText] = response.split('\t');
    const outputLength = Number(lengthText);
    const overlayLength = Number(overlayLengthText);
    if (status !== 'OK' || outputLength !== request.expectedBytes ||
        !Number.isInteger(overlayLength) || overlayLength < 2 || overlayLength > 1024 * 1024) {
      throw new Error('OpenFX worker returned an invalid frame/overlay response.');
    }
    const overlayBytes = await readOpenFxWorkerBytes(worker, overlayLength);
    let overlayValue: unknown;
    try { overlayValue = JSON.parse(overlayBytes.toString('utf8')); }
    catch { throw new Error('OpenFX worker returned malformed overlay JSON.'); }
    if (!Array.isArray(overlayValue) || overlayValue.length > 512) {
      throw new Error('OpenFX worker returned an invalid overlay command list.');
    }
    const overlay: OpenFxOverlayCommand[] = overlayValue.map((item: any) => {
      const kind = item?.kind;
      const colour = item?.colour;
      const finitePair = (value: unknown) => Array.isArray(value) && value.length === 2 &&
        value.every((part) => typeof part === 'number' && Number.isFinite(part));
      if ((kind !== 'primitive' && kind !== 'text') ||
          !Array.isArray(colour) || colour.length !== 4 ||
          !colour.every((part: unknown) => typeof part === 'number' && Number.isFinite(part)) ||
          typeof item.lineWidth !== 'number' || !Number.isFinite(item.lineWidth) ||
          typeof item.stipple !== 'number' || !Number.isInteger(item.stipple)) {
        throw new Error('OpenFX worker returned an unsafe overlay command.');
      }
      if (kind === 'text') {
        if (typeof item.text !== 'string' || item.text.length > 4096 || !finitePair(item.position) ||
            !Number.isInteger(item.alignment)) throw new Error('OpenFX worker returned an invalid text overlay.');
        return { kind, text: item.text, position: item.position as [number, number], alignment: item.alignment,
          colour: colour as [number, number, number, number], lineWidth: item.lineWidth, stipple: item.stipple };
      }
      if (!Number.isInteger(item.primitive) || item.primitive < 0 || item.primitive > 5 ||
          !Array.isArray(item.points) || item.points.length < 2 || item.points.length > 1024 ||
          !item.points.every(finitePair)) throw new Error('OpenFX worker returned an invalid primitive overlay.');
      return { kind, primitive: item.primitive, points: item.points as Array<[number, number]>,
        colour: colour as [number, number, number, number], lineWidth: item.lineWidth, stipple: item.stipple };
    });
    const output = await readOpenFxWorkerBytes(worker, outputLength);
    return { bytes: new Uint8Array(output), overlay };
  })();

  let timeout: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<OpenFxFrameResult>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error('OpenFX rendering exceeded the 30-second worker time limit.')), 30_000);
      }),
    ]);
  } catch (error) {
    stopOpenFxWorker(worker);
    throw error;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

async function dispatchPersistentOpenFxInteraction(
  pluginFolder: string,
  identifier: string,
  instanceId: string,
  width: number,
  height: number,
  contextName: string,
  fps: number,
  duration: number,
  time: number,
  event: 'down' | 'move' | 'up',
  x: number,
  y: number,
  pressure: number,
): Promise<boolean> {
  const key = [pluginFolder, identifier, instanceId, width, height, contextName].join('\u0000');
  const worker = openFxWorkers.get(key);
  if (!worker || worker.closed || worker.child.killed) return false;
  const action = event === 'down' ? 'penDown' : event === 'move' ? 'penMotion' : 'penUp';
  const header = Buffer.from(
    [fps, duration, time, '-', 0, '-', [action, x, y, pressure].join(',')].join('\t') + '\n',
    'utf8',
  );
  const task = worker.queue.then(async () => {
    await worker.ready;
    if (worker.closed || worker.child.killed || !worker.child.stdin) return false;
    await new Promise<void>((resolve, reject) => {
      worker.child.stdin!.write(header, (error?: Error | null) => error ? reject(error) : resolve());
    });
    const response = await readOpenFxWorkerLine(worker);
    if (response.startsWith('ERR\t')) throw new Error(response.slice(4) || 'OpenFX overlay pointer action failed.');
    const [status, lengthText] = response.split('\t');
    const length = Number(lengthText);
    if (status !== 'EVENT_OK' || !Number.isInteger(length) || length < 2 || length > 1024 * 1024) {
      throw new Error('OpenFX worker returned an invalid overlay-event response.');
    }
    const payload = await readOpenFxWorkerBytes(worker, length);
    const commands = JSON.parse(payload.toString('utf8')) as unknown;
    if (!Array.isArray(commands) || commands.length > 512) {
      throw new Error('OpenFX worker returned invalid overlay-event commands.');
    }
    return true;
  });
  worker.queue = task.then(() => undefined, () => undefined);
  try {
    return await task;
  } catch (error) {
    stopOpenFxWorker(worker);
    throw error;
  }
}

async function dispatchPersistentOpenFxFrame(
  hostPath: string,
  pluginFolder: string,
  identifier: string,
  width: number,
  height: number,
  fps: number,
  duration: number,
  time: number,
  overrides: string,
  inputBytes: Buffer,
  contextName: string,
  auxiliaryInputs: Array<{ clipName: string; bytes: Buffer }>,
  instanceId: string,
): Promise<OpenFxFrameResult> {
  const key = [pluginFolder, identifier, instanceId, width, height, contextName].join('\u0000');
  let worker = openFxWorkers.get(key);
  if (!worker || worker.closed || worker.child.killed) {
    worker = createOpenFxWorker(key, hostPath, pluginFolder, identifier, width, height, contextName);
    openFxWorkers.set(key, worker);
  }

  const request = {
    fps, duration, time, overrides, inputBytes, auxiliaryInputs,
    expectedBytes: width * height * 4,
  };
  const task = worker.queue.then(() => renderWithPersistentOpenFxWorker(worker!, request));
  worker.queue = task.then(() => undefined, () => undefined);
  return task;
}


ipcMain.handle('kinetix:scan-openfx-plugins', async () => {
  if (!mainWindow) throw new Error('Kinetix Editor window is not available.');
  const consent = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    title: 'Scan native OpenFX plug-ins?',
    message: 'Native plug-in binaries are executable code.',
    detail: 'The scanner runs in a separate process and only reads OpenFX entry-point metadata. Loading a DLL or shared library can still execute its module initializer with your Windows account permissions. Scan only folders containing plug-ins you trust.',
    buttons: ['Cancel', 'Continue to folder selection'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });
  if (consent.response !== 1) return null;

  const selection = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose an OpenFX plug-in folder',
    properties: ['openDirectory'],
  });
  if (selection.canceled || !selection.filePaths[0]) return null;

  const executable = process.platform === 'win32' ? 'kinetix-ofx-scan.exe' : 'kinetix-ofx-scan';
  const scannerPath = app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar.unpacked', 'dist-electron', 'native', executable)
    : path.join(process.cwd(), 'dist-electron', 'native', executable);
  await access(scannerPath);
  const { stdout } = await execFileAsync(scannerPath, [selection.filePaths[0]], {
    windowsHide: true,
    timeout: 20000,
    maxBuffer: 2 * 1024 * 1024,
  });
  const parsed = JSON.parse(String(stdout ?? '')) as {
    scanOnly?: boolean;
    plugins?: Array<{
      library?: string;
      api?: string;
      identifier?: string;
      apiVersion?: number;
      versionMajor?: number;
      versionMinor?: number;
    }>;
    errors?: string[];
    candidateCount?: number;
    warning?: string;
  };
  if (parsed.scanOnly !== true || !Array.isArray(parsed.plugins)) {
    throw new Error('The OpenFX scanner returned an invalid response.');
  }
  return {
    scanOnly: true as const,
    folder: path.resolve(selection.filePaths[0]),
    plugins: parsed.plugins.slice(0, 512).filter((plugin) =>
      typeof plugin.identifier === 'string' &&
      typeof plugin.api === 'string' &&
      typeof plugin.library === 'string'
    ).map((plugin) => ({
      library: String(plugin.library).slice(0, 2048),
      api: String(plugin.api).slice(0, 256),
      identifier: String(plugin.identifier).slice(0, 512),
      apiVersion: Math.max(0, Number(plugin.apiVersion) || 0),
      versionMajor: Math.max(0, Number(plugin.versionMajor) || 0),
      versionMinor: Math.max(0, Number(plugin.versionMinor) || 0),
    })),
    errors: Array.isArray(parsed.errors) ? parsed.errors.slice(0, 64).map((value) => String(value).slice(0, 1200)) : [],
    candidateCount: Math.max(0, Number(parsed.candidateCount) || 0),
    warning: typeof parsed.warning === 'string' ? parsed.warning.slice(0, 1200) : '',
  };
});

ipcMain.handle('kinetix:enable-openfx-plugin', async (_event, request: {
  pluginFolder: string; library: string; identifier: string;
}) => {
  if (!mainWindow) throw new Error('Kinetix Editor window is not available.');
  const identifier = String(request?.identifier ?? '').trim();
  const folderInput = String(request?.pluginFolder ?? '');
  const libraryInput = String(request?.library ?? '');
  if (!identifier || identifier.length > 512 || /[\u0000-\u001f]/.test(identifier)) {
    throw new Error('Invalid OpenFX plug-in identifier.');
  }
  if (!path.isAbsolute(folderInput) || !path.isAbsolute(libraryInput)) {
    throw new Error('OpenFX paths must be absolute paths from a completed scan.');
  }
  const pluginFolder = await realpath(folderInput);
  const library = await realpath(libraryInput);
  const relative = path.relative(pluginFolder, library);
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    throw new Error('The selected plug-in binary is outside the scanned folder.');
  }
  const consent = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    title: 'Enable native OpenFX effect?',
    message: 'This will execute third-party native plug-in code.',
    detail: 'The plug-in will run in a separate Kinetix worker process with your account permissions. CPU filters using 8-bit RGBA are currently supported; GPU, overlay and multi-input effects may not work. Enable only plug-ins from a trusted publisher.',
    buttons: ['Cancel', 'Enable for this session'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });
  if (consent.response !== 1) return null;
  approvedOpenFxPlugins.set(identifier, { pluginFolder, library });
  return { identifier, enabled: true as const };
});

ipcMain.handle('kinetix:describe-openfx-plugin', async (_event, identifierInput: string, requestedContextInput?: string) => {
  const identifier = String(identifierInput ?? '').trim();
  const requestedContext = String(requestedContextInput ?? '').trim();
  if (requestedContext && !['OfxImageEffectContextFilter', 'OfxImageEffectContextGenerator', 'OfxImageEffectContextTransition', 'OfxImageEffectContextGeneral'].includes(requestedContext)) throw new Error('Unsupported OpenFX context.');
  const approved = approvedOpenFxPlugins.get(identifier);
  if (!approved) throw new Error('Enable this trusted OpenFX plug-in before reading its controls.');
  const executable = process.platform === 'win32' ? 'kinetix-ofx-host.exe' : 'kinetix-ofx-host';
  const hostPath = app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar.unpacked', 'dist-electron', 'native', executable)
    : path.join(process.cwd(), 'dist-electron', 'native', executable);
  await access(hostPath);
  const describeArgs = ['--describe', approved.pluginFolder, identifier];
  if (requestedContext) describeArgs.push(requestedContext);
  const { stdout } = await execFileAsync(hostPath, describeArgs, {
    windowsHide: true,
    timeout: 20_000,
    maxBuffer: 512 * 1024,
  });
  const parsed = JSON.parse(String(stdout ?? '')) as {
    ok?: boolean; identifier?: string; label?: string; context?: string; contexts?: string[];
    clips?: Array<{ name?: string; label?: string; isOutput?: boolean; isOptional?: boolean; isMask?: boolean }>;
    parameters?: Array<{ id?: string; label?: string; type?: string; defaultValue?: number; min?: number; max?: number; step?: number }>;
  };
  if (parsed.ok !== true || parsed.identifier !== identifier || !Array.isArray(parsed.parameters)) {
    throw new Error('The OpenFX worker returned invalid descriptor metadata.');
  }
  return {
    identifier,
    label: typeof parsed.label === 'string' && parsed.label.trim() ? parsed.label.slice(0, 160) : identifier,
    context: typeof parsed.context === 'string' ? parsed.context : requestedContext || 'OfxImageEffectContextFilter',
    contexts: Array.isArray(parsed.contexts) ? parsed.contexts.filter((value): value is string =>
      ['OfxImageEffectContextFilter', 'OfxImageEffectContextGenerator', 'OfxImageEffectContextTransition', 'OfxImageEffectContextGeneral'].includes(value)
    ).slice(0, 4) : ['OfxImageEffectContextFilter'],
    clips: Array.isArray(parsed.clips) ? parsed.clips.slice(0, 32).filter((clip) => typeof clip.name === 'string' && /^[A-Za-z0-9_. -]{1,128}$/.test(clip.name)).map((clip) => ({ name: clip.name!.slice(0, 128), label: typeof clip.label === 'string' ? clip.label.slice(0, 128) : clip.name!.slice(0, 128), isOutput: Boolean(clip.isOutput), isOptional: Boolean(clip.isOptional), isMask: Boolean(clip.isMask) })) : [],
    parameters: parsed.parameters.slice(0, 128).filter((parameter) =>
      typeof parameter.id === 'string' && /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(parameter.id) &&
      typeof parameter.label === 'string' && Number.isFinite(parameter.defaultValue) &&
      Number.isFinite(parameter.min) && Number.isFinite(parameter.max) &&
      Number.isFinite(parameter.step) && Number(parameter.max) > Number(parameter.min) && Number(parameter.step) > 0
    ).map((parameter) => ({
      id: parameter.id!.slice(0, 128),
      label: parameter.label!.slice(0, 128),
      type: String(parameter.type ?? 'OfxParamTypeDouble').slice(0, 64),
      defaultValue: Number(parameter.defaultValue),
      min: Number(parameter.min),
      max: Number(parameter.max),
      step: Number(parameter.step),
    })),
  };
});

ipcMain.handle('kinetix:render-openfx-frame', async (_event, request: {
  identifier: string; instanceId: string; width: number; height: number; fps: number; duration: number; time: number;
  bytes: Uint8Array; params?: Record<string, number | string>; context?: string; inputs?: Array<{ clipName: string; bytes: Uint8Array }>;
}) => {
  const identifier = String(request?.identifier ?? '').trim();
  const instanceId = String(request?.instanceId ?? '').trim();
  if (!/^[A-Za-z0-9_.:-]{1,160}$/.test(instanceId)) throw new Error('Invalid OpenFX effect instance key.');
  const approved = approvedOpenFxPlugins.get(identifier);
  if (!approved) throw new Error('Enable this trusted OpenFX plug-in before rendering it.');
  const width = Math.floor(Number(request.width));
  const height = Math.floor(Number(request.height));
  const fps = Number(request.fps);
  const duration = Number(request.duration);
  const time = Number(request.time);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > 3840 || height > 2160 || width * height > 4_000_000) {
    throw new Error('OpenFX preview dimensions exceed the 4-megapixel CPU worker limit.');
  }
  if (!Number.isFinite(fps) || fps <= 0 || fps > 120 ||
      !Number.isFinite(duration) || duration <= 0 || duration > 3600 ||
      !Number.isFinite(time) || time < 0 || time > duration) {
    throw new Error('Invalid OpenFX frame timing.');
  }
  const expectedBytes = width * height * 4;
  const inputBytes = Buffer.from(request.bytes ?? []);
  if (inputBytes.byteLength !== expectedBytes) throw new Error('OpenFX RGBA frame size does not match its dimensions.');
  const contextName = String(request.context ?? 'OfxImageEffectContextFilter');
  if (!['OfxImageEffectContextFilter', 'OfxImageEffectContextGenerator', 'OfxImageEffectContextTransition', 'OfxImageEffectContextGeneral'].includes(contextName)) throw new Error('Unsupported OpenFX render context.');
  const inputs = Array.isArray(request.inputs) ? request.inputs.slice(0, 16).map((input) => {
    const clipName = String(input?.clipName ?? '').trim();
    if (!/^[A-Za-z0-9_. -]{1,128}$/.test(clipName) || clipName === 'Source' || clipName === 'Output') throw new Error('Invalid auxiliary OpenFX clip name.');
    const bytes = Buffer.from(input.bytes ?? []);
    if (bytes.byteLength !== expectedBytes) throw new Error('Auxiliary OpenFX RGBA frame size does not match its dimensions.');
    return { clipName, bytes };
  }) : [];
  if (new Set(inputs.map((input) => input.clipName)).size !== inputs.length) throw new Error('Auxiliary OpenFX clip names must be unique.');
  const workerMemoryBytes = expectedBytes * (1 + inputs.length);
  if (workerMemoryBytes > 64 * 1024 * 1024) {
    throw new Error('This OpenFX multi-input graph exceeds the 64 MiB worker frame-memory budget. Reduce preview resolution or connect fewer inputs.');
  }
  const overrides = Object.entries(request.params ?? {}).slice(0, 64).map(([key, value]) => {
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(key)) return '';
    const safeValue = typeof value === 'number'
      ? (Number.isFinite(value) ? String(value) : '')
      : String(value).replace(/[;\r\n]/g, '').slice(0, 512);
    return safeValue ? key + '=' + safeValue : '';
  }).filter(Boolean).join(';');
  const executable = process.platform === 'win32' ? 'kinetix-ofx-host.exe' : 'kinetix-ofx-host';
  const hostPath = app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar.unpacked', 'dist-electron', 'native', executable)
    : path.join(process.cwd(), 'dist-electron', 'native', executable);
  await access(hostPath);
  return dispatchPersistentOpenFxFrame(
    hostPath, approved.pluginFolder, identifier,
    width, height, fps, duration, time, overrides, inputBytes, contextName, inputs, instanceId,
  );
});

ipcMain.handle('kinetix:interact-openfx', async (_event, request: {
  identifier: string; instanceId: string; width: number; height: number; fps: number;
  duration: number; time: number; context?: string; event: 'down' | 'move' | 'up';
  x: number; y: number; pressure: number;
}) => {
  const identifier = String(request?.identifier ?? '').trim();
  const instanceId = String(request?.instanceId ?? '').trim();
  const approved = approvedOpenFxPlugins.get(identifier);
  if (!approved) throw new Error('Enable this trusted OpenFX plug-in before interacting with its overlay.');
  if (!/^[A-Za-z0-9_.:-]{1,160}$/.test(instanceId)) throw new Error('Invalid OpenFX effect instance key.');
  const width = Math.floor(Number(request.width));
  const height = Math.floor(Number(request.height));
  const fps = Number(request.fps);
  const duration = Number(request.duration);
  const time = Number(request.time);
  const x = Number(request.x);
  const y = Number(request.y);
  const pressure = Number(request.pressure);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > 3840 || height > 2160 || width * height > 4_000_000) throw new Error('Invalid OpenFX interaction viewport size.');
  if (!Number.isFinite(fps) || fps <= 0 || fps > 120 ||
      !Number.isFinite(duration) || duration <= 0 || duration > 3600 ||
      !Number.isFinite(time) || time < 0 || time > duration ||
      !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(pressure) ||
      x < 0 || y < 0 || x > width || y > height || pressure < 0 || pressure > 1) {
    throw new Error('Invalid OpenFX overlay pointer coordinates or timing.');
  }
  if (!['down', 'move', 'up'].includes(request.event)) throw new Error('Unsupported OpenFX pointer event.');
  const contextName = String(request.context ?? 'OfxImageEffectContextFilter');
  if (!['OfxImageEffectContextFilter', 'OfxImageEffectContextGenerator', 'OfxImageEffectContextTransition', 'OfxImageEffectContextGeneral'].includes(contextName)) {
    throw new Error('Unsupported OpenFX interaction context.');
  }
  return dispatchPersistentOpenFxInteraction(
    approved.pluginFolder, identifier, instanceId, width, height, contextName,
    fps, duration, time, request.event, x, y, pressure,
  );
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
  // Raw RGBA packets are large: a single UHD 4K frame is ~33 MB. FFmpeg's
  // default 512-packet thread queue could therefore reserve many gigabytes on
  // an integrated-GPU / 8 GB desktop. Keep the worst-case queued video payload
  // near 128 MiB and let Node's pipe backpressure pace the encoder.
  const rawVideoFrameBytes = session.width * session.height * (session.hdr10 ? 8 : 4);
  const videoQueueFrames = Math.max(2, Math.min(8, Math.floor((128 * 1024 * 1024) / Math.max(1, rawVideoFrameBytes))));
  const quality = RENDER_QUALITY[session.quality];
  const format = RENDER_FORMATS[session.format];
  const videoArgs = session.format === 'h264'
    ? buildH264EncoderArgs(session.videoEncoder as H264EncoderId, session.quality, session.fps)
    : [...format.videoArgs];
  const audioArgs = session.format === 'h264'
    ? ['-c:a', 'aac', '-b:a', quality.audioBitrate]
    : [...format.audioArgs];
  const inputPixelFormat = session.hdr10 ? 'rgba64le' : 'rgba';
  // RGB input has no YUV matrix coefficients; only range, primaries and transfer apply.
  const inputColorArgs = session.hdr10
    ? ['-color_range', 'pc', '-color_primaries', 'bt2020', '-color_trc', 'smpte2084']
    : [];
  const outputColorArgs = session.hdr10
    ? ['-color_primaries', 'bt2020', '-color_trc', 'smpte2084', '-colorspace', 'bt2020nc',
      '-color_range', 'tv', '-movflags', '+faststart+write_colr']
    : [...format.containerArgs];
  const args = [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-thread_queue_size', String(videoQueueFrames),
    '-f', 'rawvideo', '-pixel_format', inputPixelFormat,
    ...inputColorArgs,
    '-video_size', String(session.width) + 'x' + String(session.height),
    '-framerate', String(session.fps), '-i', 'pipe:0',
    '-thread_queue_size', '64',
    '-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', session.audioPath,
    '-map', '0:v:0', '-map', '1:a:0',
    ...videoArgs,
    ...outputColorArgs,
    ...audioArgs,
    '-ar', '48000',
    '-af', 'apad', '-t', session.duration.toFixed(3),
    '-max_muxing_queue_size', '1024',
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

ipcMain.on('kinetix:native-video:sync', (event, request: NativeDecoderRequest) => {
  if (event.sender !== mainWindow?.webContents) return;
  void nativeFrameDecoderManager.sync(request).catch((error) => {
    console.warn('Native video decoder could not start:', error);
  });
});

ipcMain.on('kinetix:native-video:ack', (event, payload: { key?: unknown; sessionId?: unknown; sequence?: unknown }) => {
  if (event.sender !== mainWindow?.webContents) return;
  if (typeof payload?.key !== 'string' || typeof payload.sessionId !== 'string' || !Number.isSafeInteger(payload.sequence)) return;
  nativeFrameDecoderManager.ack(payload.key, payload.sessionId, Number(payload.sequence));
});

ipcMain.on('kinetix:native-video:stop', (event, key: unknown) => {
  if (event.sender !== mainWindow?.webContents || typeof key !== 'string') return;
  nativeFrameDecoderManager.stop(key);
});

ipcMain.handle('kinetix:proxy-generate', async (_event, request: ProxyMediaRequest) => {
  if (!proxyMediaManager) throw new Error('The native proxy media service is not ready.');
  if (!mainWindow || mainWindow.isDestroyed()) throw new Error('Kinetix Editor window is not available.');
  const result = await proxyMediaManager.generate(request);
  return {
    ...result,
    src: `http://127.0.0.1:${DESKTOP_SERVER_PORT}/api/proxies/${result.id}`,
  };
});


ipcMain.handle('kinetix:temporal-roto:install', async (event) => {
  if (event.sender !== mainWindow?.webContents) throw new Error('Temporal Roto setup is only available from the Kinetix Editor window.');
  if (process.platform !== 'win32') throw new Error('One-click Temporal Roto setup currently supports Windows.');
  const paths = temporalRotoPaths();
  await access(paths.setupPath);
  await access(paths.workerPath);
  await mkdir(paths.runtimeRoot, { recursive: true });
  const result = await execFileAsync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', paths.setupPath,
    '-RuntimeRoot', paths.runtimeRoot, '-WorkerPath', paths.workerPath,
  ], { windowsHide: true, timeout: 45 * 60 * 1000, maxBuffer: 16 * 1024 * 1024 });
  temporalRotoWorker?.stop();
  temporalRotoWorker = null;
  return { installed: true as const, output: String(result.stdout ?? '').slice(-6000) };
});

function validateTemporalRotoFrameRequest(event: Electron.IpcMainInvokeEvent, request: {
  width?: number; height?: number; rgba?: Uint8Array; alpha?: Uint8Array;
}) {
  if (event.sender !== mainWindow?.webContents) throw new Error('Temporal Roto frames can only be sent by the Kinetix Editor window.');
  const width = Math.floor(Number(request?.width));
  const height = Math.floor(Number(request?.height));
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 8 || height < 8 ||
      width > 640 || height > 640 || width * height > 409600) throw new Error('Temporal Roto accepts frames up to 640×640 pixels.');
  if (!(request.rgba instanceof Uint8Array) || request.rgba.byteLength !== width * height * 4) throw new Error('Temporal Roto received an invalid RGBA frame.');
  if (request.alpha !== undefined && (!(request.alpha instanceof Uint8Array) || request.alpha.byteLength !== width * height)) throw new Error('Temporal Roto received an invalid correction matte.');
  return { width, height, rgba: request.rgba, alpha: request.alpha };
}

ipcMain.handle('kinetix:temporal-roto:begin', async (event, request: {
  width: number; height: number; rgba: Uint8Array; alpha: Uint8Array;
}) => {
  const frame = validateTemporalRotoFrameRequest(event, request);
  if (!frame.alpha) throw new Error('Temporal Roto needs an initial matte.');
  return getTemporalRotoWorker().begin({ width: frame.width, height: frame.height, rgba: frame.rgba, alpha: frame.alpha });
});

ipcMain.handle('kinetix:temporal-roto:step', async (event, request: {
  width: number; height: number; rgba: Uint8Array; alpha?: Uint8Array;
}) => {
  const frame = validateTemporalRotoFrameRequest(event, request);
  return getTemporalRotoWorker().step(frame);
});

ipcMain.handle('kinetix:temporal-roto:close', async (event) => {
  if (event.sender !== mainWindow?.webContents) throw new Error('Temporal Roto session close is not authorized.');
  if (!temporalRotoWorker) return true;
  return temporalRotoWorker.close();
});

ipcMain.handle('kinetix:audio-decode-segment', async (event, request: {
  sourcePath?: unknown; startSeconds?: unknown; durationSeconds?: unknown;
}) => {
  if (event.sender !== mainWindow?.webContents) throw new Error('Audio segment decoding is only available from the Kinetix Editor window.');
  if (typeof request?.sourcePath !== 'string' || !request.sourcePath.trim() || request.sourcePath.length > 4096) {
    throw new Error('A valid local media source path is required for speech analysis.');
  }
  const startSeconds = Number(request.startSeconds);
  const durationSeconds = Number(request.durationSeconds);
  if (!Number.isFinite(startSeconds) || startSeconds < 0 || startSeconds > 14_400 ||
      !Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > 60) {
    throw new Error('Choose a valid audio segment of up to 60 seconds.');
  }
  const sourcePath = path.resolve(request.sourcePath);
  const file = await stat(sourcePath).catch(() => null);
  if (!file?.isFile()) throw new Error('The original media file is no longer available. Re-import it before speech analysis.');
  const ffmpegPath = ffmpegExecutablePath();
  try { await access(ffmpegPath); } catch { throw new Error('The bundled FFmpeg audio decoder is missing. Reinstall Kinetix Editor.'); }
  return decodeAudioSegmentToMonoFloat32Pcm(ffmpegPath, sourcePath, startSeconds, durationSeconds);
});

ipcMain.handle('kinetix:audio-decode', async (event, sourcePathInput: unknown) => {
  if (event.sender !== mainWindow?.webContents) {
    throw new Error('Audio decoding is only available from the Kinetix Editor window.');
  }
  if (typeof sourcePathInput !== 'string' || !sourcePathInput.trim() || sourcePathInput.length > 4096) {
    throw new Error('A valid local media source path is required for audio decoding.');
  }
  const sourcePath = path.resolve(sourcePathInput);
  const file = await stat(sourcePath).catch(() => null);
  if (!file?.isFile()) throw new Error('The original media file is no longer available. Re-import it before rendering.');
  const ffmpegPath = ffmpegExecutablePath();
  try { await access(ffmpegPath); } catch {
    throw new Error('The bundled FFmpeg audio decoder is missing. Reinstall Kinetix Editor.');
  }
  return decodeAudioFileToFloat32Pcm(ffmpegPath, sourcePath);
});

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
  // The C++ core owns the authoritative timeline frame and 48 kHz audio clocks.
  const mediaEnginePath = nativeMediaEnginePath();
  try { await access(mediaEnginePath); } catch {
    throw new Error('The Kinetix Native Media Core is missing. Rebuild or reinstall the desktop application.');
  }
  const durationMicroseconds = Math.round(duration * 1_000_000);
  const { stdout: planOutput } = await execFileAsync(mediaEnginePath,
    ['--plan',String(width),String(height),String(fps),'1',String(durationMicroseconds)],
    { windowsHide: true, timeout: 5000, maxBuffer: 64 * 1024 });
  const nativePlan = JSON.parse(String(planOutput ?? '')) as {
    engine?: string; frameCount?: number; timeBaseNumerator?: number; timeBaseDenominator?: number;
    audioSampleRate?: number; audioSampleFrames?: number; rgbaFrameBytes?: number; recommendedQueueFrames?: number;
  };
  if (nativePlan.engine !== 'Kinetix Native Media Core' ||
      !Number.isSafeInteger(nativePlan.frameCount) || Number(nativePlan.frameCount) < 1 ||
      !Number.isSafeInteger(nativePlan.timeBaseNumerator) || Number(nativePlan.timeBaseNumerator) < 1 ||
      !Number.isSafeInteger(nativePlan.timeBaseDenominator) || Number(nativePlan.timeBaseDenominator) < 1 ||
      nativePlan.audioSampleRate !== 48_000 ||
      !Number.isSafeInteger(nativePlan.audioSampleFrames) || Number(nativePlan.audioSampleFrames) < 1 ||
      nativePlan.rgbaFrameBytes !== width * height * 4 ||
      !Number.isSafeInteger(nativePlan.recommendedQueueFrames) || Number(nativePlan.recommendedQueueFrames) < 1) {
    throw new Error('The Native Media Core returned an invalid frame/audio schedule.');
  }

  const projectFolder = safeProjectFolder(String(request.projectName || 'Untitled Project'));
  const outputDirectory = path.join(renderOutputRoot(), projectFolder);
  await mkdir(outputDirectory, { recursive: true });
  const renderId = randomUUID();
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const format = typeof request.format === 'string' && Object.prototype.hasOwnProperty.call(RENDER_FORMATS, request.format)
    ? request.format as RenderFormatId
    : 'h264';
  const hdr10 = request.hdr10 === true;
  const hdr10CompatibleFormats: RenderFormatId[] = ['prores422hq', 'prores4444', 'dnxhrhqx', 'dnxhr444'];
  if (hdr10 && !hdr10CompatibleFormats.includes(format)) {
    throw new Error('PQ / Rec.2020 HDR output is available with ProRes 422 HQ/4444 and DNxHR HQX/444 masters only.');
  }
  const videoFrameBytes = width * height * (hdr10 ? 8 : 4);
  const fileName = `${projectFolder.slice(0, 48)}_${timestamp}.${RENDER_FORMATS[format].extension}`;
  const outputPath = path.join(outputDirectory, fileName);
  const audioPath = path.join(outputDirectory, `.${renderId}.audio.f32le.tmp`);
  const audioInput = createWriteStream(audioPath, { flags: 'wx' });
  const quality = request.quality && request.quality in RENDER_QUALITY ? request.quality : 'compact';
  const videoEncoder = format === 'h264'
    ? await selectVerifiedH264Encoder(ffmpegPath, width, height, fps, quality)
    : String(RENDER_FORMATS[format].videoArgs[1] ?? 'unknown');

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
    format,
    hdr10,
    videoEncoder,
    videoFrameBytes,
    stderr: '',
    done: null,
  };
  renderSessions.set(renderId, session);
  return { renderId, fileName, width, height, fps, duration,
    frameCount:nativePlan.frameCount,timeBaseNumerator:nativePlan.timeBaseNumerator,
    timeBaseDenominator:nativePlan.timeBaseDenominator,audioSampleRate:nativePlan.audioSampleRate,
    audioSampleFrames:nativePlan.audioSampleFrames,rgbaFrameBytes:nativePlan.rgbaFrameBytes,
    videoFrameBytes,
    recommendedQueueFrames:nativePlan.recommendedQueueFrames,
    videoEncoder,
    hardwareAccelerated: videoEncoder !== 'libx264' && format === 'h264' };
});

ipcMain.handle('kinetix:project-save-file', async (event, request: unknown) => {
  if (event.sender !== mainWindow?.webContents) {
    throw new Error('Project file save is only available from the Kinetix Editor window.');
  }
  if (!request || typeof request !== 'object') throw new Error('Invalid project file save request.');
  const data = request as { projectName?: unknown; projectJson?: unknown };
  if (typeof data.projectName !== 'string' || !data.projectName.trim() || data.projectName.length > 120) {
    throw new Error('Enter a valid project name before saving the project file.');
  }
  if (typeof data.projectJson !== 'string' || data.projectJson.length === 0) {
    throw new Error('Project data is empty; nothing was saved.');
  }
  const byteSize = Buffer.byteLength(data.projectJson, 'utf8');
  if (byteSize > 512 * 1024 * 1024) {
    throw new Error('The portable project file exceeds the 512 MB desktop save limit.');
  }

  let payload: unknown;
  try { payload = JSON.parse(data.projectJson); } catch {
    throw new Error('The project data is not valid JSON.');
  }
  if (!payload || typeof payload !== 'object' ||
      !('composition' in payload) || !('tracks' in payload) || !('clips' in payload) ||
      !Array.isArray((payload as { tracks?: unknown }).tracks) ||
      !Array.isArray((payload as { clips?: unknown }).clips)) {
    throw new Error('The project data is missing its composition, tracks or clips.');
  }

  const projectFolder = safeProjectFolder(data.projectName);
  const outputDirectory = path.join(renderOutputRoot(), projectFolder);
  await mkdir(outputDirectory, { recursive: true });
  const fileName = `${projectFolder}.kinetix.json`;
  const outputPath = path.join(outputDirectory, fileName);
  const temporaryPath = path.join(outputDirectory, `.${projectFolder}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporaryPath, data.projectJson, { encoding: 'utf8', flag: 'wx' });
    await rename(temporaryPath, outputPath);
  } catch (error) {
    try { await unlink(temporaryPath); } catch { /* Ignore a missing temporary file. */ }
    throw error;
  }
  return { name: fileName, size: byteSize, folder: projectFolder };
});

ipcMain.handle('kinetix:render-write-chunk', async (_event, renderId: string, streamKind: 'video' | 'audio', bytes: ArrayBuffer) => {
  const session = assertRenderSession(renderId);
  if (!(bytes instanceof ArrayBuffer)) throw new Error('Render IPC payload must be an ArrayBuffer.');
  if (streamKind === 'video' && bytes.byteLength !== session.videoFrameBytes) {
    throw new Error(`Video frame must contain exactly ${session.videoFrameBytes} bytes (${session.hdr10 ? 'RGBA64LE PQ/Rec.2020' : 'RGBA8 sRGB'}).`);
  }
  if (streamKind === 'audio' && bytes.byteLength % 8 !== 0) {
    throw new Error('Audio payload must contain complete stereo Float32 sample pairs.');
  }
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


type InstalledExtensionHost = 'kinetix' | 'adobe-uxp' | 'adobe-cep';
type InstalledExtension = {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  host: InstalledExtensionHost;
  sourceFormat: string;
  hostApps: string[];
  entryPath: string;
  requestedPermissions: string[];
  grantedPermissions: string[];
  enabled: boolean;
  compatibility: 'native' | 'metadata-only';
  compatibilityNote: string;
  files: string[];
};

const extensionInstallRoot = () => path.join(app.getPath('userData'), 'Extensions');
const extensionSafePermissions = new Set([
  'project:read', 'timeline:read', 'timeline:seek', 'layer:create', 'ui:notify',
]);
const extensionAllowedFileTypes = new Set([
  '.html', '.htm', '.js', '.mjs', '.css', '.json', '.xml', '.svg', '.png',
  '.jpg', '.jpeg', '.webp', '.gif', '.woff', '.woff2', '.ttf', '.otf', '.txt', '.md',
]);

function validateExtensionZipDirectory(bytes: Uint8Array): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minimumEnd = Math.max(0, bytes.byteLength - 65_557);
  let endOffset = -1;
  for (let offset = bytes.byteLength - 22; offset >= minimumEnd; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      endOffset = offset;
      break;
    }
  }
  if (endOffset < 0) throw new Error('The extension archive has no valid ZIP directory footer.');
  const diskNumber = view.getUint16(endOffset + 4, true);
  const directoryDisk = view.getUint16(endOffset + 6, true);
  const diskEntries = view.getUint16(endOffset + 8, true);
  const totalEntries = view.getUint16(endOffset + 10, true);
  const directorySize = view.getUint32(endOffset + 12, true);
  const directoryOffset = view.getUint32(endOffset + 16, true);
  const commentLength = view.getUint16(endOffset + 20, true);
  if (diskNumber !== 0 || directoryDisk !== 0 || diskEntries !== totalEntries) {
    throw new Error('Multi-disk extension archives are not supported.');
  }
  if (totalEntries === 0 || totalEntries > 300 || totalEntries === 0xffff ||
      directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
    throw new Error('The extension archive uses unsupported ZIP64 data or has too many entries.');
  }
  if (endOffset + 22 + commentLength > bytes.byteLength ||
      directoryOffset + directorySize > endOffset) {
    throw new Error('The extension archive directory bounds are invalid.');
  }

  let cursor = directoryOffset;
  let totalUncompressed = 0;
  for (let index = 0; index < totalEntries; index += 1) {
    if (cursor + 46 > bytes.byteLength || view.getUint32(cursor, true) !== 0x02014b50) {
      throw new Error('The extension archive contains an invalid ZIP directory entry.');
    }
    const flags = view.getUint16(cursor + 8, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const fileCommentLength = view.getUint16(cursor + 32, true);
    const externalAttributes = view.getUint32(cursor + 38, true);
    const recordEnd = cursor + 46 + nameLength + extraLength + fileCommentLength;
    if (recordEnd > directoryOffset + directorySize || recordEnd > bytes.byteLength) {
      throw new Error('The extension archive contains a truncated directory entry.');
    }
    if ((flags & 0x0001) !== 0) throw new Error('Encrypted extension archives are not supported.');
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff) {
      throw new Error('ZIP64 extension entries are not supported.');
    }
    const hostSystem = view.getUint16(cursor + 4, true) >>> 8;
    const unixMode = externalAttributes >>> 16;
    if (hostSystem === 3 && (unixMode & 0xf000) === 0xa000) {
      throw new Error('Symbolic links are not allowed inside extension packages.');
    }
    const fileName = new TextDecoder('utf-8', { fatal: false })
      .decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
    if (fileName && !fileName.endsWith('/')) normalizeExtensionArchivePath(fileName);
    if (uncompressedSize > 12 * 1024 * 1024) {
      throw new Error('An extension file is larger than the 12 MB per-file limit.');
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > 48 * 1024 * 1024) {
      throw new Error('The extension package expands beyond the safe 48 MB limit.');
    }
    cursor = recordEnd;
  }
  if (cursor !== directoryOffset + directorySize) {
    throw new Error('The extension archive directory length does not match its entries.');
  }
}

function normalizeExtensionArchivePath(raw: string): string {
  const value = String(raw ?? '').replace(/\\/g, '/');
  if (!value || value.startsWith('/') || /^[a-z]:/i.test(value) || value.includes('\0')) {
    throw new Error('The extension archive contains an unsafe file path.');
  }
  const normalized = path.posix.normalize(value);
  if (normalized === '.' || normalized === '..' || normalized.startsWith('../')) {
    throw new Error('The extension archive contains a path traversal entry.');
  }
  return normalized;
}

function extensionText(bytes: Uint8Array | undefined): string {
  return bytes ? new TextDecoder('utf-8', { fatal: false }).decode(bytes) : '';
}

function extensionString(value: unknown, fallback: string, max = 180): string {
  const result = typeof value === 'string' ? value.trim() : '';
  return (result || fallback).slice(0, max);
}

function extensionEntryPath(value: unknown): string {
  if (typeof value === 'string') return normalizeExtensionArchivePath(value);
  if (value && typeof value === 'object' && 'path' in value) {
    return normalizeExtensionArchivePath(String((value as { path?: unknown }).path ?? ''));
  }
  return '';
}

function extensionMimeType(filePath: string): string {
  const extension = path.posix.extname(filePath).toLowerCase();
  const types: Record<string, string> = {
    '.html': 'text/html', '.htm': 'text/html', '.js': 'text/javascript',
    '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
    '.xml': 'application/xml', '.svg': 'image/svg+xml', '.png': 'image/png',
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
    '.gif': 'image/gif', '.woff': 'font/woff', '.woff2': 'font/woff2',
    '.ttf': 'font/ttf', '.otf': 'font/otf', '.txt': 'text/plain', '.md': 'text/markdown',
  };
  return types[extension] ?? 'application/octet-stream';
}

function extensionDataUrl(filePath: string, bytes: Uint8Array): string {
  return 'data:' + extensionMimeType(filePath) + ';base64,' + Buffer.from(bytes).toString('base64');
}

async function listInstalledExtensions(): Promise<InstalledExtension[]> {
  const root = extensionInstallRoot();
  await mkdir(root, { recursive: true });
  const directories = await readdir(root, { withFileTypes: true });
  const items: InstalledExtension[] = [];
  for (const entry of directories) {
    if (!entry.isDirectory() || !/^[a-f0-9-]{36}$/i.test(entry.name)) continue;
    try {
      const metadata = JSON.parse(await readFile(path.join(root, entry.name, 'kinetix-installed.json'), 'utf8')) as InstalledExtension;
      if (metadata.id === entry.name && ['kinetix', 'adobe-uxp', 'adobe-cep'].includes(metadata.host)) {
        items.push(metadata);
      }
    } catch {
      // A damaged extension is omitted from the list; it never runs during discovery.
    }
  }
  return items.sort((a, b) => a.name.localeCompare(b.name));
}

ipcMain.handle('kinetix:extensions:list', async () => listInstalledExtensions());

ipcMain.handle('kinetix:extensions:install', async () => {
  if (!mainWindow || mainWindow.isDestroyed()) throw new Error('Kinetix Editor window is not available.');
  const selection = await dialog.showOpenDialog(mainWindow, {
    title: 'Install Extension Package',
    properties: ['openFile'],
    filters: [{ name: 'Extension packages', extensions: ['kxp', 'zip', 'ccx', 'zxp'] }],
  });
  if (selection.canceled || !selection.filePaths[0]) return null;
  const packagePath = selection.filePaths[0];
  const sourceFormat = path.extname(packagePath).slice(1).toLowerCase();
  const packageBytes = await readFile(packagePath);
  if (packageBytes.byteLength > 32 * 1024 * 1024) {
    throw new Error('Extension package is larger than the 32 MB install limit.');
  }

  validateExtensionZipDirectory(new Uint8Array(packageBytes));
  let archive: Record<string, Uint8Array>;
  try {
    archive = unzipSync(new Uint8Array(packageBytes));
  } catch {
    throw new Error('This file is not a readable ZIP-based extension package.');
  }
  const archivePaths = Object.keys(archive);
  if (archivePaths.length === 0 || archivePaths.length > 300) {
    throw new Error('The extension package must contain between 1 and 300 files.');
  }
  const normalizedArchive = new Map<string, Uint8Array>();
  let uncompressedBytes = 0;
  for (const rawPath of archivePaths) {
    if (rawPath.endsWith('/')) continue;
    const normalized = normalizeExtensionArchivePath(rawPath);
    if (normalizedArchive.has(normalized)) throw new Error('The extension package contains duplicate file paths.');
    const bytes = archive[rawPath];
    uncompressedBytes += bytes.byteLength;
    if (bytes.byteLength > 12 * 1024 * 1024 || uncompressedBytes > 48 * 1024 * 1024) {
      throw new Error('The extension expands beyond the safe 48 MB install limit.');
    }
    normalizedArchive.set(normalized, bytes);
  }

  const cepManifestPath = [...normalizedArchive.keys()].find((candidate) => /(^|\/)CSXS\/manifest\.xml$/i.test(candidate));
  const uxpManifestPath = [...normalizedArchive.keys()].find((candidate) => /(^|\/)manifest\.json$/i.test(candidate));
  let host: InstalledExtensionHost;
  let manifestRoot = '';
  let entryPath = '';
  let name = path.basename(packagePath, path.extname(packagePath));
  let version = '1.0.0';
  let author = 'Unknown';
  let description = '';
  let externalId = '';
  let hostApps: string[] = [];
  let requestedPermissions: string[] = [];

  if (cepManifestPath) {
    host = 'adobe-cep';
    manifestRoot = cepManifestPath.slice(0, cepManifestPath.length - 'CSXS/manifest.xml'.length);
    const xml = extensionText(normalizedArchive.get(cepManifestPath));
    externalId = xml.match(/<Extension\b[^>]*\bId=["']([^"']+)["']/i)?.[1] ?? '';
    const mainPath = xml.match(/<MainPath>\s*([^<]+)\s*<\/MainPath>/i)?.[1]?.trim() ?? '';
    const menuName = xml.match(/<Menu>\s*([^<]+)\s*<\/Menu>/i)?.[1]?.trim();
    name = extensionString(menuName, path.basename(packagePath, path.extname(packagePath)));
    version = extensionString(xml.match(/<ExtensionBundleVersion>\s*([^<]+)\s*<\/ExtensionBundleVersion>/i)?.[1], 'Unknown');
    author = extensionString(xml.match(/<ExtensionBundleName>\s*([^<]+)\s*<\/ExtensionBundleName>/i)?.[1], 'Adobe CEP author');
    if (/\bPPRO\b|\bPremiere/i.test(xml)) hostApps.push('Premiere Pro');
    if (/\bAEFT\b|After Effects/i.test(xml)) hostApps.push('After Effects');
    if (mainPath && !mainPath.startsWith('http:') && !mainPath.startsWith('https:')) {
      entryPath = normalizeExtensionArchivePath(path.posix.join(manifestRoot, mainPath));
    }
  } else if (uxpManifestPath) {
    let manifest: Record<string, unknown>;
    try {
      manifest = JSON.parse(extensionText(normalizedArchive.get(uxpManifestPath))) as Record<string, unknown>;
    } catch {
      throw new Error('The extension manifest.json could not be parsed.');
    }
    const entrypoints = Array.isArray(manifest.entrypoints) ? manifest.entrypoints as Array<Record<string, unknown>> : [];
    const panel = entrypoints.find((item) => item.type === 'panel') ?? entrypoints.find((item) => item.type === 'command');
    const mainPath = panel?.mainPath ?? manifest.main;
    manifestRoot = uxpManifestPath.slice(0, uxpManifestPath.length - 'manifest.json'.length);
    entryPath = mainPath ? normalizeExtensionArchivePath(path.posix.join(manifestRoot, extensionEntryPath(mainPath))) : '';
    const hostDescriptor = manifest.host;
    const manifestHost = (typeof hostDescriptor === 'string' ? hostDescriptor : JSON.stringify(hostDescriptor ?? '')).toLowerCase();
    if (manifest.kinetixExtension === true || manifestHost === 'kinetix') {
      host = 'kinetix';
      requestedPermissions = Array.isArray(manifest.permissions)
        ? manifest.permissions.filter((value): value is string => typeof value === 'string' && extensionSafePermissions.has(value))
        : [];
    } else {
      host = 'adobe-uxp';
      if (/aeft|after[ ._-]*effects|aftereffects/.test(manifestHost)) hostApps.push('After Effects');
      if (/ppro|prld|premiere/.test(manifestHost)) hostApps.push('Premiere Pro');
      if (hostApps.length === 0) hostApps.push('Adobe UXP host');
    }
    const manifestId = typeof manifest.id === 'string' ? manifest.id : '';
    externalId = manifestId;
    name = extensionString(manifest.name, name);
    version = extensionString(manifest.version, 'Unknown', 40);
    author = extensionString(manifest.author, 'Unknown');
    description = extensionString(manifest.description, '', 500);
  } else {
    throw new Error('No supported Kinetix, CEP or UXP manifest was found in this package.');
  }

  if (!entryPath || !normalizedArchive.has(entryPath)) {
    // CEP and UXP packages can still be inventoried when the panel entrypoint is missing.
    if (host === 'kinetix') throw new Error('The Kinetix extension panel entry file is missing from the package.');
    entryPath = '';
  }
  if (entryPath && !['.html', '.htm'].includes(path.posix.extname(entryPath).toLowerCase())) {
    if (host === 'kinetix') throw new Error('Kinetix extension panel entrypoints must be an HTML file.');
    entryPath = '';
  }

  const safeId = randomUUID();
  const safeFiles: string[] = [];
  const extensionDirectory = path.join(extensionInstallRoot(), safeId);
  await mkdir(extensionDirectory, { recursive: true });
  try {
    for (const [relativePath, bytes] of normalizedArchive) {
      if (!extensionAllowedFileTypes.has(path.posix.extname(relativePath).toLowerCase())) continue;
      const destination = path.resolve(extensionDirectory, ...relativePath.split('/'));
      if (!destination.startsWith(extensionDirectory + path.sep)) throw new Error('Unsafe extension destination path.');
      await mkdir(path.dirname(destination), { recursive: true });
      await writeFile(destination, bytes, { flag: 'wx' });
      safeFiles.push(relativePath);
    }
    const record: InstalledExtension = {
      id: safeId,
      name: extensionString(name, 'Unnamed Extension'),
      version: extensionString(version, 'Unknown', 40),
      author: extensionString(author, 'Unknown'),
      description: extensionString(description, host === 'kinetix' ? 'Kinetix panel extension.' : 'Adobe extension package detected.', 500),
      host,
      sourceFormat,
      hostApps,
      entryPath,
      requestedPermissions: [...new Set(requestedPermissions)].slice(0, 5),
      grantedPermissions: [],
      enabled: false,
      compatibility: host === 'kinetix' ? 'native' : 'metadata-only',
      compatibilityNote: host === 'kinetix'
        ? 'Kinetix Extension API · sandboxed panel'
        : 'Adobe package recognised. Adobe-specific host APIs are not implemented in Kinetix; this package is inventoried but not executable.',
      files: safeFiles,
    };
    await writeFile(path.join(extensionDirectory, 'kinetix-installed.json'), JSON.stringify(record, null, 2), 'utf8');
    return record;
  } catch (error) {
    await rm(extensionDirectory, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
});

ipcMain.handle('kinetix:extensions:set-state', async (_event, request: {
  id: string; enabled: boolean; grantedPermissions: string[];
}) => {
  const id = String(request?.id ?? '');
  if (!/^[a-f0-9-]{36}$/i.test(id)) throw new Error('Invalid extension id.');
  const directory = path.join(extensionInstallRoot(), id);
  const metadataPath = path.join(directory, 'kinetix-installed.json');
  const record = JSON.parse(await readFile(metadataPath, 'utf8')) as InstalledExtension;
  if (record.host !== 'kinetix' && request.enabled) {
    throw new Error('This Adobe extension requires its original Adobe host application and cannot be activated in Kinetix.');
  }
  const allowed = new Set(record.requestedPermissions.filter((permission) => extensionSafePermissions.has(permission)));
  const grantedPermissions = Array.isArray(request.grantedPermissions)
    ? [...new Set(request.grantedPermissions.filter((permission) => typeof permission === 'string' && allowed.has(permission)))].slice(0, 5)
    : [];
  const next = { ...record, enabled: Boolean(request.enabled) && record.host === 'kinetix', grantedPermissions };
  await writeFile(metadataPath, JSON.stringify(next, null, 2), 'utf8');
  return next;
});

ipcMain.handle('kinetix:extensions:remove', async (_event, idInput: string) => {
  const id = String(idInput ?? '');
  if (!/^[a-f0-9-]{36}$/i.test(id)) throw new Error('Invalid extension id.');
  await rm(path.join(extensionInstallRoot(), id), { recursive: true, force: true });
  return true;
});

ipcMain.handle('kinetix:extensions:load-panel', async (_event, idInput: string) => {
  const id = String(idInput ?? '');
  if (!/^[a-f0-9-]{36}$/i.test(id)) throw new Error('Invalid extension id.');
  const directory = path.join(extensionInstallRoot(), id);
  const record = JSON.parse(await readFile(path.join(directory, 'kinetix-installed.json'), 'utf8')) as InstalledExtension;
  if (record.host !== 'kinetix' || !record.enabled || !record.entryPath) {
    throw new Error('Only enabled Kinetix panel extensions can be launched. Adobe packages need their original host APIs.');
  }
  const fileMap = new Map<string, Uint8Array>();
  for (const relativePath of record.files) {
    const safePath = normalizeExtensionArchivePath(relativePath);
    const source = path.resolve(directory, ...safePath.split('/'));
    if (!source.startsWith(directory + path.sep)) continue;
    try { fileMap.set(safePath, new Uint8Array(await readFile(source))); } catch { /* Ignore missing optional assets. */ }
  }
  const htmlBytes = fileMap.get(record.entryPath);
  if (!htmlBytes) throw new Error('The extension panel HTML file is missing.');
  const baseDirectory = path.posix.dirname(record.entryPath);
  const resolveLocalAsset = (rawReference: string): { path: string; bytes: Uint8Array } | null => {
    const reference = rawReference.trim().replace(/\\/g, '/').split(/[?#]/, 1)[0];
    if (!reference || reference.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(reference) || reference.startsWith('//')) return null;
    const resolved = path.posix.normalize(path.posix.join(baseDirectory, decodeURIComponent(reference)));
    if (resolved === '..' || resolved.startsWith('../')) return null;
    const bytes = fileMap.get(resolved);
    return bytes ? { path: resolved, bytes } : null;
  };
  let html = extensionText(htmlBytes);
  html = html.replace(/<base\b[^>]*>/gi, '');
  html = html.replace(/<meta\b[^>]*http-equiv\s*=\s*["']?Content-Security-Policy["']?[^>]*>/gi, '');
  html = html.replace(/<script\b([^>]*?)\bsrc=(["'])([^"']+)\2([^>]*)>\s*<\/script>/gi, (_match, before: string, _quote: string, reference: string, after: string) => {
    const asset = resolveLocalAsset(reference);
    if (!asset || !/\.(m?js)$/i.test(asset.path)) return '<!-- external or missing extension script blocked -->';
    const code = extensionText(asset.bytes).replace(/<\/script/gi, '<\\/script');
    return '<script' + before.replace(/\s*type=["']module["']/i, ' type="module"') + after + '>' + code + '</script>';
  });
  html = html.replace(/<link\b([^>]*?)\bhref=(["'])([^"']+)\2([^>]*)>/gi, (_match, before: string, _quote: string, reference: string, after: string) => {
    const asset = resolveLocalAsset(reference);
    if (!asset || path.posix.extname(asset.path).toLowerCase() !== '.css') return '<!-- external extension stylesheet blocked -->';
    let css = extensionText(asset.bytes);
    css = css.replace(/url\((["']?)([^)"']+)\1\)/gi, (match, _q: string, url: string) => {
      const resource = resolveLocalAsset(url);
      return resource ? 'url("' + extensionDataUrl(resource.path, resource.bytes) + '")' : 'none';
    });
    return '<style>' + css.replace(/<\/style/gi, '<\\/style') + '</style>';
  });
  html = html.replace(/<(img|source|video|audio)\b([^>]*?)\bsrc=("|')([^"']+)\3([^>]*)>/gi,
    (_match, tag: string, before: string, quote: string, reference: string, after: string) => {
      if (/^(data:|blob:)/i.test(reference)) return '<' + tag + before + ' src=' + quote + reference + quote + after + '>';
      const asset = resolveLocalAsset(reference);
      if (!asset) return '<' + tag + before + after + '>';
      const extension = path.posix.extname(asset.path).toLowerCase();
      if (!['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.woff', '.woff2', '.ttf', '.otf'].includes(extension)) {
        return '<' + tag + before + after + '>';
      }
      return '<' + tag + before + ' src=' + quote + extensionDataUrl(asset.path, asset.bytes) + quote + after + '>';
    });
  return {
    id: record.id,
    name: record.name,
    html,
    permissions: record.grantedPermissions,
  };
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

  process.env.FFMPEG_PATH = ffmpegExecutablePath();
  await loadRenderRegistry();
  proxyMediaManager ??= new ProxyMediaManager(
    path.join(app.getPath('userData'), 'Media Proxies'),
    ffmpegExecutablePath,
    (assetId, progress) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('kinetix:proxy-progress', { assetId, progress });
      }
    },
    async () => {
      try {
        const capabilities = await getFfmpegRuntimeCapabilities();
        return buildHardwareDecodeInputArgs(capabilities.hardwareAccelerationMethods, process.platform);
      } catch {
        return [];
      }
    },
  );
  await proxyMediaManager.load();
  localServer = await startServer({
    resolveRenderedMedia,
    resolveProxyMedia: (id) => proxyMediaManager?.resolve(id) ?? null,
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

  const workArea = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workAreaSize;
  const initialWidth = Math.max(480, Math.min(1600, workArea.width - 24));
  const initialHeight = Math.max(360, Math.min(980, workArea.height - 24));

  mainWindow = new BrowserWindow({
    width: initialWidth,
    height: initialHeight,
    minWidth: Math.min(900, initialWidth),
    minHeight: Math.min(560, initialHeight),
    center: true,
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
  mainWindow.on('close', (event) => {
    if (!quitting && audioStudioActive) {
      event.preventDefault();
      audioStudioActive = false;
      if (!mainWindow?.isDestroyed()) {
        mainWindow?.webContents.send('kinetix:audio-studio:close-requested');
      }
    }
  });
  mainWindow.on('closed', () => {
    nativeFrameDecoderManager.stopAll();
    mainWindow = null;
    audioStudioActive = false;
  });

  await mainWindow.loadURL(appUrl);
}

app.whenReady().then(async () => {
  try {
    app.setName('Kinetix Editor');
    installOfflineCoreNetworkGuard();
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
  proxyMediaManager?.cancelAll();
  nativeFrameDecoderManager.stopAll();
  temporalRotoWorker?.stop();
  temporalRotoWorker = null;
  // Native OFX code runs outside Electron. Stop every active worker before
  // the host exits so plug-ins cannot keep orphaned render processes alive.
  for (const worker of openFxWorkers.values()) stopOpenFxWorker(worker);
  openFxWorkers.clear();
  for (const worker of openFxWorkerProcesses) {
    try {
      if (!worker.killed) worker.kill();
    } catch (error) {
      console.warn('Could not terminate an OpenFX worker during shutdown:', error);
    }
  }
  openFxWorkerProcesses.clear();
  approvedOpenFxPlugins.clear();
  localServer?.close();
  localServer = null;
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
