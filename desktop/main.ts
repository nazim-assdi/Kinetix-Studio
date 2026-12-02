import { app, BrowserWindow, Menu, dialog, ipcMain, safeStorage, shell } from 'electron';
import { access, mkdir, open, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createWriteStream } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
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
const cyclesRenderProcesses = new Map<string, ReturnType<typeof spawn>>();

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

type CyclesTimelineSession = {
  id: string;
  blenderPath: string;
  inputDirectory: string;
  outputDirectory: string;
  audioPath: string;
  basePath: string;
  previewPath: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
  frameCount: number;
  samples: number;
  nextFrame: number;
  audioBytes: number;
};

const cyclesTimelineSessions = new Map<string, CyclesTimelineSession>();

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


type Cinema4DSceneImport = {
  format: 'kinetix-cinema4d-scene';
  version: 1;
  sourceFile: string;
  documentName: string;
  host: string;
  hostVersion: number;
  fps: number;
  startFrame: number;
  endFrame: number;
  objectCount: number;
  meshCount: number;
  vertexCount: number;
  pluginRuntime: string;
  loadedPlugins: Array<{ id: number; name: string }>;
  renderSettings: { width?: number; height?: number; fps?: number; format?: number; rendererId?: number; antiAliasing?: number };
  animationTracks: Array<{
    sourceId: string; name: string;
    samples: Array<{ frame: number; time: number; matrix: number[] }>;
  }>;
  sceneObjects: Array<{
    sourceId: string; parentId?: string | null;
    name: string; kind: 'group' | 'light' | 'camera'; matrix: number[];
    color?: [number, number, number]; intensity?: number; fov?: number; sourceType?: string;
    lightType?: 'point' | 'directional' | 'spot'; coneAngle?: number;
    sensorWidth?: number; focalLength?: number; nearClip?: number; farClip?: number;
  }>;
  meshes: Array<{
    name: string;
    positions: number[];
    uvs?: number[];
    indices: number[];
    sourceId?: string;
    material?: {
      name: string; color: [number, number, number]; roughness?: number; metalness?: number;
      emissive?: [number, number, number]; emissiveIntensity?: number; opacity?: number;
      transparent?: boolean; reflectanceColor?: [number, number, number]; reflectanceIntensity?: number;
      channelStates?: Record<string, boolean>; nodeBased?: boolean;
      shaderInventory?: Array<{ name: string; type: number }>;
      nodeGraphInventory?: Array<{ space: string; nodeCount: number; nodes: Array<{ id: string; path: string }>; truncated?: boolean }>;
      bakedColorMapId?: string;
      bakeSource?: string;
    };
    sourceType?: string; sourceMatrix?: number[];
  }>;
  fieldBakes: Array<{
    format: string; version: number; source: string; objectName: string; fieldListName: string;
    dimensions: [number, number, number];
    bounds: { min: [number, number, number]; max: [number, number, number] };
    values: number[];
  }>;
  materialBakes: Array<{ id: string; dataUrl: string; width: number; height: number; source: string }>;
  warnings: string[];
};

async function findCinema4DPy(): Promise<string | null> {
  const candidates: string[] = [];
  const envExecutable = process.env.C4DPY_PATH?.trim();
  const envInstall = process.env.CINEMA4D_PATH?.trim();
  if (envExecutable) candidates.push(envExecutable);
  if (envInstall) candidates.push(path.join(envInstall, process.platform === 'win32' ? 'c4dpy.exe' : 'c4dpy'));

  if (process.platform === 'win32') {
    const roots = [
      process.env.ProgramW6432,
      process.env.ProgramFiles,
      process.env['ProgramFiles(x86)'],
      'C:\\Program Files',
    ].filter((value): value is string => Boolean(value));
    for (const root of [...new Set(roots)]) {
      try {
        const entries = await readdir(root, { withFileTypes: true });
        const installs = entries
          .filter((entry) => entry.isDirectory() && /maxon.*cinema.?4d|cinema.?4d/i.test(entry.name))
          .map((entry) => entry.name)
          .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
        for (const install of installs) candidates.push(path.join(root, install, 'c4dpy.exe'));
      } catch { /* Installation directory is optional. */ }
    }
    try {
      const result = await execFileAsync('where.exe', ['c4dpy.exe'], { timeout: 4000, windowsHide: true, maxBuffer: 256 * 1024 });
      candidates.push(...String(result.stdout ?? '').split(/\r?\n/).map((value) => value.trim()).filter(Boolean));
    } catch { /* c4dpy is not on PATH. */ }
  } else if (process.platform === 'darwin') {
    for (const root of ['/Applications', path.join(process.env.HOME ?? '', 'Applications')]) {
      try {
        const entries = await readdir(root, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.isDirectory() && /cinema.?4d/i.test(entry.name)) {
            candidates.push(path.join(root, entry.name, 'Contents', 'MacOS', 'c4dpy'));
          }
        }
      } catch { /* Installation directory is optional. */ }
    }
  } else {
    for (const root of ['/opt/maxon', '/opt', path.join(process.env.HOME ?? '', 'Maxon')]) {
      try {
        const entries = await readdir(root, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.isDirectory() && /cinema.?4d/i.test(entry.name)) {
            candidates.push(path.join(root, entry.name, 'c4dpy'));
          }
        }
      } catch { /* Installation directory is optional. */ }
    }
  }

  for (const candidate of [...new Set(candidates)]) {
    try {
      const info = await stat(candidate);
      if (info.isFile()) return candidate;
    } catch { /* Try the next candidate. */ }
  }
  return null;
}

function validateCinema4DScene(value: unknown): Cinema4DSceneImport {
  if (!value || typeof value !== 'object') throw new Error('Cinema 4D importer returned an empty scene.');
  const scene = value as Record<string, unknown>;
  if (scene.format !== 'kinetix-cinema4d-scene' || scene.version !== 1 || !Array.isArray(scene.meshes)) {
    throw new Error('Cinema 4D importer returned an unsupported scene format.');
  }
  if (scene.meshes.length > 12000 || !Array.isArray(scene.fieldBakes) || scene.fieldBakes.length > 16 ||
      (scene.sceneObjects !== undefined && (!Array.isArray(scene.sceneObjects) || scene.sceneObjects.length > 20000))) {
    throw new Error('Cinema 4D scene exceeds the Kinetix import safety limits.');
  }
  let totalVertices = 0;
  const sceneObjects = (Array.isArray(scene.sceneObjects) ? scene.sceneObjects : []).map((entry, index) => {
    if (!entry || typeof entry !== 'object') throw new Error('Invalid Cinema 4D scene object at index ' + index + '.');
    const object = entry as Record<string, unknown>;
    if (!['group', 'light', 'camera'].includes(String(object.kind)) ||
        !Array.isArray(object.matrix) || object.matrix.length !== 16 ||
        object.matrix.some((item) => typeof item !== 'number' || !Number.isFinite(item))) {
      throw new Error('Cinema 4D scene object ' + index + ' contains invalid type or transform data.');
    }
    const color = Array.isArray(object.color) && object.color.length === 3 &&
      object.color.every((item) => typeof item === 'number' && Number.isFinite(item))
      ? object.color as [number, number, number] : undefined;
    return {
      sourceId: typeof object.sourceId === 'string' ? object.sourceId.slice(0, 80) : 'c4d-object-' + index,
      parentId: typeof object.parentId === 'string' ? object.parentId.slice(0, 80) : undefined,
      name: typeof object.name === 'string' ? object.name.slice(0, 240) : 'Cinema 4D Object ' + (index + 1),
      kind: object.kind as 'group' | 'light' | 'camera',
      matrix: object.matrix as number[],
      color,
      intensity: typeof object.intensity === 'number' && Number.isFinite(object.intensity) ? Math.min(10000, Math.max(0, object.intensity)) : undefined,
      fov: typeof object.fov === 'number' && Number.isFinite(object.fov) ? Math.min(150, Math.max(1, object.fov)) : undefined,
      sourceType: typeof object.sourceType === 'string' ? object.sourceType.slice(0, 200) : undefined,
      lightType: ['point', 'directional', 'spot'].includes(String(object.lightType)) ? object.lightType as 'point' | 'directional' | 'spot' : 'point',
      coneAngle: typeof object.coneAngle === 'number' && Number.isFinite(object.coneAngle) ? Math.min(179, Math.max(1, object.coneAngle)) : undefined,
      sensorWidth: typeof object.sensorWidth === 'number' && Number.isFinite(object.sensorWidth) ? Math.min(1000, Math.max(1, object.sensorWidth)) : undefined,
      focalLength: typeof object.focalLength === 'number' && Number.isFinite(object.focalLength) ? Math.min(2000, Math.max(1, object.focalLength)) : undefined,
      nearClip: typeof object.nearClip === 'number' && Number.isFinite(object.nearClip) ? Math.min(10000, Math.max(0.001, object.nearClip)) : undefined,
      farClip: typeof object.farClip === 'number' && Number.isFinite(object.farClip) ? Math.min(100000000, Math.max(1, object.farClip)) : undefined,
    };
  });
  const validObjectIds = new Set(sceneObjects.map((item) => item.sourceId));
  for (const item of sceneObjects) {
    if (item.parentId && (!validObjectIds.has(item.parentId) || item.parentId === item.sourceId)) item.parentId = undefined;
  }
  const meshes = scene.meshes.map((entry, index) => {
    if (!entry || typeof entry !== 'object') throw new Error('Invalid Cinema 4D mesh at index ' + index + '.');
    const mesh = entry as Record<string, unknown>;
    if (!Array.isArray(mesh.positions) || !Array.isArray(mesh.indices) ||
        mesh.positions.length < 9 || mesh.positions.length % 3 !== 0 ||
        mesh.positions.length > 6_000_000 || mesh.indices.length < 3 || mesh.indices.length % 3 !== 0 ||
        mesh.positions.some((item) => typeof item !== 'number' || !Number.isFinite(item)) ||
        mesh.indices.some((item) => !Number.isSafeInteger(item) || item < 0 || item >= (mesh.positions as unknown[]).length / 3)) {
      throw new Error('Cinema 4D mesh ' + index + ' contains invalid or oversized geometry.');
    }
    totalVertices += mesh.positions.length / 3;
    if (totalVertices > 8_000_000) throw new Error('Cinema 4D scene exceeds the 8-million vertex import safety limit.');
    const uvs = mesh.uvs === undefined ? undefined : mesh.uvs;
    if (uvs !== undefined && (!Array.isArray(uvs) || uvs.length !== (mesh.positions as number[]).length / 3 * 2 ||
        uvs.some((item) => typeof item !== 'number' || !Number.isFinite(item)))) {
      throw new Error('Cinema 4D mesh ' + index + ' contains an invalid UV array.');
    }
    const rawMaterial = mesh.material && typeof mesh.material === 'object'
      ? mesh.material as Record<string, unknown> : {};
    const color = Array.isArray(rawMaterial.color) && rawMaterial.color.length === 3 &&
      rawMaterial.color.every((item) => typeof item === 'number' && Number.isFinite(item))
      ? rawMaterial.color as [number, number, number]
      : [0.72, 0.74, 0.78] as [number, number, number];
    const parseColor = (key: string): [number, number, number] | undefined => {
      const value = rawMaterial[key];
      return Array.isArray(value) && value.length === 3 &&
        value.every((item) => typeof item === 'number' && Number.isFinite(item))
        ? value as [number, number, number] : undefined;
    };
    const channelStates = rawMaterial.channelStates && typeof rawMaterial.channelStates === 'object'
      ? Object.fromEntries(
          Object.entries(rawMaterial.channelStates as Record<string, unknown>)
            .slice(0, 32)
            .filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean')
        )
      : undefined;
    const shaderInventory = Array.isArray(rawMaterial.shaderInventory)
      ? rawMaterial.shaderInventory.slice(0, 256).map((entry) => {
          const shader = entry as Record<string, unknown>;
          return {
            name: typeof shader.name === 'string' ? shader.name.slice(0, 160) : 'Shader',
            type: Number.isFinite(Number(shader.type)) ? Number(shader.type) : 0,
          };
        })
      : [];
    const nodeGraphInventory = Array.isArray(rawMaterial.nodeGraphInventory)
      ? rawMaterial.nodeGraphInventory.slice(0, 8).flatMap((entry) => {
          if (!entry || typeof entry !== 'object') return [];
          const graph = entry as Record<string, unknown>;
          const nodes = Array.isArray(graph.nodes)
            ? graph.nodes.slice(0, 512).flatMap((node) => {
                if (!node || typeof node !== 'object') return [];
                const item = node as Record<string, unknown>;
                return [{
                  id: typeof item.id === 'string' ? item.id.slice(0, 240) : 'unknown',
                  path: typeof item.path === 'string' ? item.path.slice(0, 512) : '',
                }];
              })
            : [];
          return [{
            space: typeof graph.space === 'string' ? graph.space.slice(0, 160) : 'unknown',
            nodeCount: nodes.length,
            nodes,
            truncated: graph.truncated === true,
          }];
        })
      : [];
    const bakedColorMapId = typeof rawMaterial.bakedColorMapId === 'string' &&
      /^c4d-bake-[0-9]{3}$/.test(rawMaterial.bakedColorMapId)
      ? rawMaterial.bakedColorMapId
      : undefined;
    return {
      name: typeof mesh.name === 'string' ? mesh.name.slice(0, 240) : 'Cinema 4D Mesh ' + (index + 1),
      sourceId: typeof mesh.sourceId === 'string' ? mesh.sourceId.slice(0, 80) : undefined,
      positions: mesh.positions as number[],
      uvs: uvs as number[] | undefined,
      indices: mesh.indices as number[],
      material: {
        name: typeof rawMaterial.name === 'string' ? rawMaterial.name.slice(0, 160) : 'Imported Material',
        color,
        roughness: typeof rawMaterial.roughness === 'number' ? Math.min(1, Math.max(0.02, rawMaterial.roughness)) : 0.72,
        metalness: typeof rawMaterial.metalness === 'number' ? Math.min(1, Math.max(0, rawMaterial.metalness)) : 0,
        emissive: parseColor('emissive'),
        emissiveIntensity: typeof rawMaterial.emissiveIntensity === 'number' ? Math.min(20, Math.max(0, rawMaterial.emissiveIntensity)) : 0,
        opacity: typeof rawMaterial.opacity === 'number' ? Math.min(1, Math.max(0, rawMaterial.opacity)) : 1,
        transparent: rawMaterial.transparent === true,
        reflectanceColor: parseColor('reflectanceColor'),
        reflectanceIntensity: typeof rawMaterial.reflectanceIntensity === 'number' ? Math.min(2, Math.max(0, rawMaterial.reflectanceIntensity)) : 0,
        channelStates,
        nodeBased: rawMaterial.nodeBased === true,
        shaderInventory,
        nodeGraphInventory,
        bakedColorMapId,
        bakeSource: typeof rawMaterial.bakeSource === 'string' ? rawMaterial.bakeSource.slice(0, 160) : undefined,
      },
      sourceType: typeof mesh.sourceType === 'string' ? mesh.sourceType : 'Cinema 4D evaluated geometry',
      sourceMatrix: Array.isArray(mesh.sourceMatrix) && mesh.sourceMatrix.length === 16
        ? mesh.sourceMatrix as number[] : undefined,
    };
  });
  const rawTracks = Array.isArray(scene.animationTracks) ? scene.animationTracks.slice(0, 512) : [];
  const animationTracks = rawTracks.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const track = entry as Record<string, unknown>;
    if (typeof track.sourceId !== 'string' || !Array.isArray(track.samples)) return [];
    const samples = track.samples.slice(0, 120).flatMap((sample) => {
      if (!sample || typeof sample !== 'object') return [];
      const frame = sample as Record<string, unknown>;
      return typeof frame.frame === 'number' && Number.isFinite(frame.frame) &&
        typeof frame.time === 'number' && Number.isFinite(frame.time) &&
        Array.isArray(frame.matrix) && frame.matrix.length === 16 &&
        frame.matrix.every((item) => typeof item === 'number' && Number.isFinite(item))
        ? [{ frame: Math.round(frame.frame), time: Math.max(0, frame.time), matrix: frame.matrix as number[] }]
        : [];
    });
    return samples.length >= 2 && validObjectIds.has(track.sourceId)
      ? [{ sourceId: track.sourceId, name: typeof track.name === 'string' ? track.name.slice(0, 160) : 'Cinema 4D Animation', samples }]
      : [];
  });
  const rawSettings = scene.renderSettings && typeof scene.renderSettings === 'object'
    ? scene.renderSettings as Record<string, unknown> : {};
  const renderSettings: Cinema4DSceneImport['renderSettings'] = {};
  for (const key of ['width', 'height', 'fps', 'format', 'rendererId', 'antiAliasing'] as const) {
    const value = rawSettings[key];
    if (typeof value === 'number' && Number.isFinite(value)) {
      renderSettings[key] = Math.round(value);
    }
  }
  return {
    format: 'kinetix-cinema4d-scene',
    version: 1,
    sourceFile: typeof scene.sourceFile === 'string' ? scene.sourceFile.slice(0, 260) : 'Cinema 4D Scene',
    documentName: typeof scene.documentName === 'string' ? scene.documentName.slice(0, 260) : 'Cinema 4D Scene',
    host: typeof scene.host === 'string' ? scene.host : 'Cinema 4D c4dpy',
    hostVersion: typeof scene.hostVersion === 'number' ? scene.hostVersion : 0,
    fps: typeof scene.fps === 'number' && Number.isFinite(scene.fps) ? Math.min(240, Math.max(1, scene.fps)) : 30,
    startFrame: typeof scene.startFrame === 'number' ? scene.startFrame : 0,
    endFrame: typeof scene.endFrame === 'number' ? scene.endFrame : 0,
    objectCount: typeof scene.objectCount === 'number' ? scene.objectCount : meshes.length,
    meshCount: meshes.length,
    vertexCount: totalVertices,
    pluginRuntime: typeof scene.pluginRuntime === 'string' ? scene.pluginRuntime : 'Cinema 4D process',
    loadedPlugins: Array.isArray(scene.loadedPlugins) ? scene.loadedPlugins.slice(0, 512).map((item) => {
      const plugin = item as Record<string, unknown>;
      return { id: Number(plugin.id) || 0, name: typeof plugin.name === 'string' ? plugin.name.slice(0, 160) : 'Cinema 4D Plugin' };
    }) : [],
    renderSettings, animationTracks,
    sceneObjects: sceneObjects as Cinema4DSceneImport['sceneObjects'],
    meshes: meshes as Cinema4DSceneImport['meshes'],
    fieldBakes: scene.fieldBakes as Cinema4DSceneImport['fieldBakes'],
    materialBakes: Array.isArray(scene.materialBakes) ? scene.materialBakes.slice(0, 48).flatMap((entry) => {
      if (!entry || typeof entry !== 'object') return [];
      const item = entry as Record<string, unknown>;
      if (typeof item.id !== 'string' || !/^c4d-bake-[0-9]{3}$/.test(item.id) ||
          typeof item.dataUrl !== 'string' || !item.dataUrl.startsWith('data:image/png;base64,') ||
          item.dataUrl.length > 2_000_000) return [];
      return [{
        id: item.id,
        dataUrl: item.dataUrl,
        width: typeof item.width === 'number' && Number.isFinite(item.width) ? Math.min(2048, Math.max(1, item.width)) : 256,
        height: typeof item.height === 'number' && Number.isFinite(item.height) ? Math.min(2048, Math.max(1, item.height)) : 256,
        source: typeof item.source === 'string' ? item.source.slice(0, 200) : 'Cinema 4D texture bake',
      }];
    }) : [],
    warnings: Array.isArray(scene.warnings) ? scene.warnings.filter((item): item is string => typeof item === 'string').slice(0, 200) : [],
  };
}

ipcMain.handle('kinetix:import-cinema4d-scene', async () => {
  if (!mainWindow) throw new Error('Kinetix Editor window is not available.');
  const selection = await dialog.showOpenDialog(mainWindow, {
    title: 'Open Cinema 4D Project in Kinetix',
    properties: ['openFile'],
    filters: [{ name: 'Cinema 4D Project', extensions: ['c4d'] }],
  });
  if (selection.canceled || !selection.filePaths[0]) return null;

  const confirmation = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    buttons: ['Continue Import', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    title: 'Run Cinema 4D host',
    message: 'Kinetix will open this project in the installed Cinema 4D c4dpy runtime.',
    detail: 'Cinema 4D may load and execute third-party plug-ins installed on this computer. Only continue with projects and plug-ins you trust. The source .c4d file is read-only; Kinetix imports evaluated geometry and baked FieldList values.',
    noLink: true,
  });
  if (confirmation.response !== 0) return null;

  let c4dpy = await findCinema4DPy();
  if (!c4dpy) {
    const manual = await dialog.showOpenDialog(mainWindow, {
      title: 'Locate Cinema 4D c4dpy',
      properties: ['openFile'],
      filters: [{ name: process.platform === 'win32' ? 'Cinema 4D Python Runtime' : 'Cinema 4D Python Runtime', extensions: [process.platform === 'win32' ? 'exe' : '*'] }],
    });
    if (manual.canceled || !manual.filePaths[0]) {
      throw new Error('Cinema 4D c4dpy was not found. Install Cinema 4D or select its c4dpy executable.');
    }
    c4dpy = manual.filePaths[0];
  }

  const scriptPath = app.isPackaged
    ? path.join(process.resourcesPath, 'cinema4d', 'c4dpy_export_scene.py')
    : path.join(app.getAppPath(), 'integrations', 'cinema4d', 'c4dpy_export_scene.py');
  await access(scriptPath);
  const sourcePath = selection.filePaths[0];
  const outputPath = path.join(app.getPath('temp'), 'kinetix-c4d-scene-' + randomUUID() + '.json');
  try {
    const result = await execFileAsync(c4dpy, [scriptPath, sourcePath, outputPath], {
      timeout: 10 * 60 * 1000,
      maxBuffer: 24 * 1024 * 1024,
      windowsHide: true,
      cwd: path.dirname(c4dpy),
    });
    const outputInfo = await stat(outputPath);
    if (!outputInfo.isFile() || outputInfo.size < 64 || outputInfo.size > 512 * 1024 * 1024) {
      throw new Error('Cinema 4D did not produce a valid scene file. ' + String(result.stderr ?? '').slice(-4000));
    }
    const parsed = JSON.parse(await readFile(outputPath, 'utf8')) as unknown;
    const scene = validateCinema4DScene(parsed);
    if (scene.meshes.length === 0 && scene.sceneObjects.length === 0) {
      throw new Error('Cinema 4D loaded the file, but no supported scene objects were returned. ' + scene.warnings.slice(0, 5).join(' '));
    }
    return scene;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/timed out|killed|ETIMEDOUT/i.test(message)) {
      throw new Error('Cinema 4D c4dpy did not finish within 10 minutes. Check the Cinema 4D licence, installed plug-ins and project assets.');
    }
    throw new Error('Cinema 4D scene import failed: ' + message);
  } finally {
    await unlink(outputPath).catch(() => undefined);
  }
});

ipcMain.handle('kinetix:test-cinema4d-runtime', async () => {
  if (!mainWindow) throw new Error('Kinetix Editor window is not available.');
  const confirmation = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    buttons: ['Run Runtime Test', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    title: 'Cinema 4D plug-in runtime test',
    message: 'Start the installed Cinema 4D headless Python host?',
    detail: 'Cinema 4D may load and execute third-party plug-ins installed on this computer. Run this only when you trust the installed plug-ins. The test creates and evaluates a temporary cube; it does not modify your .c4d projects.',
    noLink: true,
  });
  if (confirmation.response !== 0) return null;
  let c4dpy = await findCinema4DPy();
  if (!c4dpy) {
    const manual = await dialog.showOpenDialog(mainWindow, {
      title: 'Locate Cinema 4D c4dpy',
      properties: ['openFile'],
      filters: [{ name: 'Cinema 4D Python Runtime', extensions: [process.platform === 'win32' ? 'exe' : '*'] }],
    });
    if (manual.canceled || !manual.filePaths[0]) {
      throw new Error('Cinema 4D c4dpy was not found. Install Cinema 4D or select its c4dpy executable.');
    }
    c4dpy = manual.filePaths[0];
  }
  const scriptPath = app.isPackaged
    ? path.join(process.resourcesPath, 'cinema4d', 'c4dpy_export_scene.py')
    : path.join(app.getAppPath(), 'integrations', 'cinema4d', 'c4dpy_export_scene.py');
  await access(scriptPath);
  const result = await execFileAsync(c4dpy, [scriptPath, '--probe'], {
    timeout: 120 * 1000,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
    cwd: path.dirname(c4dpy),
  });
  const line = String(result.stdout ?? '').split(/\r?\n/).find((item) => item.startsWith('KINETIX_C4D_PROBE:'));
  if (!line) {
    throw new Error('Cinema 4D started but did not return the expected QA report. ' + String(result.stderr ?? '').slice(-3000));
  }
  const report = JSON.parse(line.slice('KINETIX_C4D_PROBE:'.length)) as Record<string, unknown>;
  const materialBake = report.materialBake && typeof report.materialBake === 'object'
    ? report.materialBake as Record<string, unknown>
    : null;
  if (report.ok !== true || typeof report.hostVersion !== 'number' ||
      typeof report.testPolygonCount !== 'number' || report.testPolygonCount < 1 ||
      !materialBake || materialBake.attempted !== true || materialBake.succeeded !== true ||
      typeof materialBake.bytes !== 'number' || materialBake.bytes < 64) {
    const warnings = Array.isArray(report.warnings)
      ? report.warnings.filter((value): value is string => typeof value === 'string').slice(0, 8).join(' ')
      : '';
    throw new Error('Cinema 4D runtime geometry/material bake QA failed. ' + warnings);
  }
  return {
    hostVersion: report.hostVersion,
    pluginCount: typeof report.pluginCount === 'number' ? report.pluginCount : 0,
    testPolygonCount: report.testPolygonCount,
    pluginNames: Array.isArray(report.pluginNames) ? report.pluginNames.filter((value): value is string => typeof value === 'string').slice(0, 128) : [],
    materialBake: {
      attempted: true,
      succeeded: true,
      resolution: typeof materialBake.resolution === 'number' ? materialBake.resolution : 0,
      bytes: materialBake.bytes,
      nodeGraphSpaces: Array.isArray(materialBake.nodeGraphSpaces) ? materialBake.nodeGraphSpaces.filter((value): value is string => typeof value === 'string').slice(0, 8) : [],
      nodeCount: typeof materialBake.nodeCount === 'number' ? materialBake.nodeCount : 0,
    },
    warnings: Array.isArray(report.warnings) ? report.warnings.filter((value): value is string => typeof value === 'string').slice(0, 40) : [],
  };
});

async function findOpenVdbPython(): Promise<string> {
  const candidates = [
    process.env.OPENVDB_PYTHON_PATH?.trim(),
    process.platform === 'win32' ? 'python.exe' : 'python3',
    'python',
    'py',
  ].filter((value): value is string => Boolean(value));
  for (const candidate of [...new Set(candidates)]) {
    try {
      await execFileAsync(candidate, ['--version'], { timeout: 5000, windowsHide: true, maxBuffer: 256 * 1024 });
      return candidate;
    } catch { /* Try the next available Python runtime. */ }
  }
  throw new Error('Python 3 was not found. Install Python and a compatible OpenVDB Python module, or set OPENVDB_PYTHON_PATH.');
}

function openVdbBridgePath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'openvdb', 'kinetix_openvdb_bridge.py')
    : path.join(app.getAppPath(), 'integrations', 'openvdb', 'kinetix_openvdb_bridge.py');
}

async function runOpenVdbBridge(mode: 'import' | 'export', inputPath: string, outputPath: string): Promise<void> {
  const python = await findOpenVdbPython();
  const bridge = openVdbBridgePath();
  await access(bridge);
  try {
    const result = await execFileAsync(python, [bridge, mode, inputPath, outputPath], {
      timeout: 10 * 60 * 1000,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
      cwd: app.getAppPath(),
    });
    const outputInfo = await stat(outputPath);
    if (!outputInfo.isFile() || outputInfo.size < 64 || outputInfo.size > 2 * 1024 * 1024 * 1024) {
      throw new Error('OpenVDB bridge did not produce a valid output file. ' + String(result.stderr ?? '').slice(-4000));
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/timed out|killed|ETIMEDOUT/i.test(message)) {
      throw new Error('OpenVDB conversion exceeded the 10-minute safety timeout.');
    }
    if (/No module named|pyopenvdb.*unavailable/i.test(message)) {
      throw new Error('OpenVDB Python is not installed in the selected Python runtime. Install a compatible pyopenvdb package and set OPENVDB_PYTHON_PATH to that Python executable.');
    }
    throw new Error('OpenVDB conversion failed: ' + message);
  }
}

ipcMain.handle('kinetix:export-openvdb-cache', async (_event, value: unknown) => {
  if (!mainWindow) throw new Error('Kinetix Editor window is not available.');
  const bytes = value instanceof ArrayBuffer
    ? Buffer.from(value)
    : ArrayBuffer.isView(value)
      ? Buffer.from(value.buffer, value.byteOffset, value.byteLength)
      : null;
  if (!bytes || bytes.byteLength < 16 || bytes.byteLength > 128 * 1024 * 1024 ||
      bytes.subarray(0, 4).toString('ascii') !== 'KPYR') {
    throw new Error('OpenVDB export requires a valid Kinetix .kpyro cache buffer (maximum 128 MB).');
  }
  const selection = await dialog.showSaveDialog(mainWindow, {
    title: 'Export Pyro Volume as OpenVDB',
    defaultPath: 'Kinetix-Pyro.vdb',
    filters: [{ name: 'OpenVDB Volume', extensions: ['vdb'] }],
  });
  if (selection.canceled || !selection.filePath) return null;
  const id = randomUUID();
  const inputPath = path.join(app.getPath('temp'), 'kinetix-openvdb-' + id + '.kpyro');
  const outputPath = path.join(app.getPath('temp'), 'kinetix-openvdb-' + id + '.vdb');
  try {
    await writeFile(inputPath, bytes);
    await runOpenVdbBridge('export', inputPath, outputPath);
    await writeFile(selection.filePath, await readFile(outputPath));
    const info = await stat(selection.filePath);
    return { fileName: path.basename(selection.filePath), size: info.size };
  } finally {
    await unlink(inputPath).catch(() => undefined);
    await unlink(outputPath).catch(() => undefined);
  }
});

ipcMain.handle('kinetix:import-openvdb-cache', async () => {
  if (!mainWindow) throw new Error('Kinetix Editor window is not available.');
  const selection = await dialog.showOpenDialog(mainWindow, {
    title: 'Import OpenVDB Volume',
    properties: ['openFile'],
    filters: [{ name: 'OpenVDB Volume', extensions: ['vdb'] }],
  });
  if (selection.canceled || !selection.filePaths[0]) return null;
  const inputInfo = await stat(selection.filePaths[0]);
  if (!inputInfo.isFile() || inputInfo.size < 64 || inputInfo.size > 2 * 1024 * 1024 * 1024) {
    throw new Error('The selected VDB file is empty or exceeds the 2 GB import safety limit.');
  }
  const id = randomUUID();
  const outputPath = path.join(app.getPath('temp'), 'kinetix-openvdb-' + id + '.kpyro');
  try {
    await runOpenVdbBridge('import', selection.filePaths[0], outputPath);
    const cache = await readFile(outputPath);
    if (cache.byteLength < 16 || cache.byteLength > 128 * 1024 * 1024 || cache.subarray(0, 4).toString('ascii') !== 'KPYR') {
      throw new Error('OpenVDB conversion returned an invalid or oversized Kinetix cache.');
    }
    const copy = new Uint8Array(cache.byteLength);
    copy.set(cache);
    return { fileName: path.basename(selection.filePaths[0]), cache: copy.buffer };
  } finally {
    await unlink(outputPath).catch(() => undefined);
  }
});

type OfxHelperReply = {
  id?: string;
  ok?: boolean;
  result?: Record<string, unknown>;
  error?: { code?: string; message?: string };
};

type OfxHelperSession = {
  child: ReturnType<typeof spawn>;
  helperPath: string;
  directories: string[];
  stderr: string;
  handshake: Record<string, unknown>;
};

let nativeOfxSession: OfxHelperSession | null = null;
let nativeOfxRenderQueue: Promise<void> = Promise.resolve();

function sendOfxHelperRequest(
  child: ReturnType<typeof spawn>,
  request: { id: string; method: string; directories?: string[]; [key: string]: unknown },
  timeoutMs = 120_000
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

function resolveNativeOfxHelperPath(): string {
  const helperName = process.platform === 'win32' ? 'kinetix-ofx-host.exe' : 'kinetix-ofx-host';
  return app.isPackaged
    ? path.join(process.resourcesPath, 'ofx', helperName)
    : path.resolve(process.cwd(), 'native', 'ofx-host', 'build', 'bin', helperName);
}

function sameOfxDirectories(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((value, index) => path.resolve(value) === path.resolve(right[index]));
}

async function ensureNativeOfxSession(directories: string[]): Promise<OfxHelperSession> {
  const helperPath = resolveNativeOfxHelperPath();
  await access(helperPath);
  const existing = nativeOfxSession;
  if (existing && existing.helperPath === helperPath &&
      sameOfxDirectories(existing.directories, directories) &&
      existing.child.exitCode === null && !existing.child.killed) {
    return existing;
  }
  if (existing) {
    existing.child.kill();
    nativeOfxSession = null;
  }

  // The helper remains alive across preview/export frames; plug-in bundles are
  // still loaded only in this isolated native process after the user chose folders.
  const child = spawn(helperPath, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const session: OfxHelperSession = {
    child,
    helperPath,
    directories: [...directories],
    stderr: '',
    handshake: {},
  };
  child.stderr?.on('data', (chunk: Buffer | string) => {
    session.stderr = (session.stderr + String(chunk)).slice(-8_000);
  });
  child.once('close', () => {
    if (nativeOfxSession === session) nativeOfxSession = null;
  });
  try {
    const handshake = await sendOfxHelperRequest(child, {
      id: 'handshake-' + randomUUID(),
      method: 'host.handshake',
    });
    session.handshake = handshake.result ?? {};
    nativeOfxSession = session;
    return session;
  } catch (error) {
    child.kill();
    throw error;
  }
}

function enqueueNativeOfxRender<T>(operation: () => Promise<T>): Promise<T> {
  const result = nativeOfxRenderQueue.then(operation, operation);
  nativeOfxRenderQueue = result.then(() => undefined, () => undefined);
  return result;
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
  const session = await ensureNativeOfxSession(lastChosenOfxDirectories);
  const scan = await sendOfxHelperRequest(session.child, {
    id: 'scan-' + randomUUID(),
    method: 'plugin.scan',
    directories: lastChosenOfxDirectories,
  });
  const payload = scan.result ?? {};
  const plugins = Array.isArray(payload.plugins) ? payload.plugins : [];
  return {
    cancelled: false,
    host: String(payload.host ?? 'Kinetix OFX Host'),
    helperReady: Object.keys(session.handshake).length > 0,
    discoveryOnly: payload.discoveryOnly !== false,
    plugins,
    warning: 'Native OFX filters can now be applied as timeline effects and rendered per frame through the isolated helper. Only scalar double, integer, boolean and choice parameters are forwarded; native GPU suites, temporal clip connections and vendor-specific UI controls remain host-dependent. Only scan folders from vendors you trust.',
    diagnostics: session.stderr,
  };
});

ipcMain.handle('kinetix:render-ofx-frame', async (_event, args: {
  identifier: string;
  context?: string;
  width: number;
  height: number;
  fps: number;
  timeSeconds: number;
  pixelAspect?: number;
  parameters?: Record<string, number | boolean | string | number[]>;
  rgba?: ArrayBuffer | Uint8Array;
  inputFrames?: Array<{
    clipName: string;
    timeSeconds: number;
    width: number;
    height: number;
    pixelAspect?: number;
    rgba: ArrayBuffer | Uint8Array;
  }>;
}) => {
  if (!lastChosenOfxDirectories.length) {
    throw new Error('Choose and scan an OpenFX plug-in folder before rendering an effect.');
  }
  if (!args || typeof args.identifier !== 'string' || !/^[A-Za-z][A-Za-z0-9_.:-]{2,127}$/.test(args.identifier)) {
    throw new Error('The selected OpenFX identifier is invalid.');
  }
  const context = args.context ?? 'OfxImageEffectContextFilter';
  const supportedContexts = new Set([
    'OfxImageEffectContextFilter',
    'OfxImageEffectContextGenerator',
    'OfxImageEffectContextTransition',
    'OfxImageEffectContextGeneral',
  ]);
  if (!supportedContexts.has(context)) throw new Error('The selected OpenFX context is not supported by this host.');
  const width = Math.trunc(args.width);
  const height = Math.trunc(args.height);
  if (!Number.isInteger(width) || !Number.isInteger(height) ||
      width < 1 || height < 1 || width > 4096 || height > 4096 ||
      width * height > 16_777_216) {
    throw new Error('OpenFX RGBA8 render dimensions are outside the supported range.');
  }
  if (!Number.isFinite(args.fps) || args.fps < 1 || args.fps > 120 ||
      !Number.isFinite(args.timeSeconds) || args.timeSeconds < 0 ||
      (args.pixelAspect !== undefined && (!Number.isFinite(args.pixelAspect) || args.pixelAspect < 0.25 || args.pixelAspect > 4))) {
    throw new Error('OpenFX render time, frame rate or pixel aspect ratio is invalid.');
  }
  const expectedBytes = width * height * 4;
  const frameBytes = args.rgba instanceof ArrayBuffer
    ? Buffer.from(args.rgba)
    : ArrayBuffer.isView(args.rgba)
      ? Buffer.from(args.rgba.buffer, args.rgba.byteOffset, args.rgba.byteLength)
      : null;
  if (context !== 'OfxImageEffectContextGenerator' && (!frameBytes || frameBytes.byteLength !== expectedBytes)) {
    throw new Error('Filter, General and Transition OFX renders require a complete base RGBA8 frame.');
  }
  if (frameBytes && frameBytes.byteLength !== expectedBytes) {
    throw new Error('The OFX base input frame must contain exactly width × height × 4 RGBA8 bytes.');
  }

  const parameters: Record<string, number | boolean | string | number[]> = {};
  for (const [key, value] of Object.entries(args.parameters ?? {}).slice(0, 256)) {
    if (!/^[A-Za-z_][A-Za-z0-9_.:-]{0,127}$/.test(key)) continue;
    if (typeof value === 'number' && Number.isFinite(value)) parameters[key] = value;
    else if (typeof value === 'boolean') parameters[key] = value;
    else if (typeof value === 'string' && value.length <= 256) parameters[key] = value;
    else if (Array.isArray(value) && value.length >= 2 && value.length <= 4 &&
             value.every((component) => typeof component === 'number' && Number.isFinite(component))) {
      parameters[key] = value.slice();
    }
  }

  const inputFrames = args.inputFrames ?? [];
  if (inputFrames.length > 64) throw new Error('A native OFX render accepts at most 64 named temporal source frames.');
  const seenClipCounts = new Map<string, number>();
  let totalInputBytes = frameBytes?.byteLength ?? 0;
  for (const frame of inputFrames) {
    if (!/^[A-Za-z_][A-Za-z0-9_.:-]{0,127}$/.test(frame.clipName)) {
      throw new Error('A named OFX input clip has an invalid identifier.');
    }
    const count = (seenClipCounts.get(frame.clipName) ?? 0) + 1;
    seenClipCounts.set(frame.clipName, count);
    if (count > 16) throw new Error('Each native OFX input clip may supply at most 16 temporal frames.');
    if (!Number.isFinite(frame.timeSeconds) || frame.timeSeconds < 0 ||
        !Number.isInteger(frame.width) || !Number.isInteger(frame.height) ||
        frame.width < 1 || frame.height < 1 || frame.width > 4096 || frame.height > 4096 ||
        frame.width * frame.height > 16_777_216 ||
        (frame.pixelAspect !== undefined && (!Number.isFinite(frame.pixelAspect) || frame.pixelAspect < 0.25 || frame.pixelAspect > 4))) {
      throw new Error('A named OFX input frame has invalid dimensions, pixel aspect or time.');
    }
    const bytes = frame.rgba instanceof ArrayBuffer
      ? frame.rgba.byteLength
      : ArrayBuffer.isView(frame.rgba) ? frame.rgba.byteLength : -1;
    if (bytes !== frame.width * frame.height * 4) throw new Error('A named OFX input frame has an invalid RGBA8 byte length.');
    totalInputBytes += bytes;
    if (totalInputBytes > 256 * 1024 * 1024) throw new Error('Named OFX source frames exceed the 256 MB request limit.');
  }

  return enqueueNativeOfxRender(async () => {
    const session = await ensureNativeOfxSession(lastChosenOfxDirectories);
    const tempRoot = app.getPath('temp');
    const inputPath = frameBytes
      ? path.join(tempRoot, 'kinetix-ofx-input-' + randomUUID() + '.rgba')
      : '';
    const outputPath = path.join(tempRoot, 'kinetix-ofx-output-' + randomUUID() + '.rgba');
    const cleanupPaths: string[] = [outputPath];
    const nativeInputFrames: Array<{
      clipName: string; timeSeconds: number; width: number; height: number; pixelAspect: number; inputPath: string;
    }> = [];
    try {
      if (frameBytes && inputPath) {
        await writeFile(inputPath, frameBytes, { flag: 'wx' });
        cleanupPaths.push(inputPath);
      }
      for (const frame of inputFrames) {
        const framePath = path.join(tempRoot, 'kinetix-ofx-input-' + randomUUID() + '.rgba');
        const bytes = frame.rgba instanceof ArrayBuffer
          ? Buffer.from(frame.rgba)
          : Buffer.from(frame.rgba.buffer, frame.rgba.byteOffset, frame.rgba.byteLength);
        await writeFile(framePath, bytes, { flag: 'wx' });
        cleanupPaths.push(framePath);
        nativeInputFrames.push({
          clipName: frame.clipName,
          timeSeconds: frame.timeSeconds,
          width: frame.width,
          height: frame.height,
          pixelAspect: frame.pixelAspect ?? args.pixelAspect ?? 1,
          inputPath: framePath,
        });
      }
      await sendOfxHelperRequest(session.child, {
        id: 'render-' + randomUUID(),
        method: 'plugin.render',
        directories: session.directories,
        identifier: args.identifier,
        context,
        inputPath,
        inputFrames: nativeInputFrames,
        outputPath,
        width,
        height,
        fps: args.fps,
        timeSeconds: args.timeSeconds,
        pixelAspect: args.pixelAspect ?? 1,
        parameters,
      }, 120_000);
      const rendered = await readFile(outputPath);
      if (rendered.byteLength !== expectedBytes) {
        throw new Error('The native OFX helper returned an output frame with an unexpected byte length. ' + session.stderr);
      }
      const rgba = Uint8Array.from(rendered).buffer;
      return { width, height, format: 'RGBA8' as const, rgba, instanceReused: true, context };
    } finally {
      await Promise.all(cleanupPaths.map((file) => unlink(file).catch(() => undefined)));
    }
  });
});


app.on('before-quit', () => {
  nativeOfxSession?.child.kill();
  nativeOfxSession = null;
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




async function ensureCyclesAcesCgConfig(): Promise<string | null> {
  const officialConfigUrl = 'https://github.com/AcademySoftwareFoundation/OpenColorIO-Config-ACES/releases/download/v4.0.0/cg-config-v4.0.0_aces-v2.0_ocio-v2.5.ocio';
  const expectedSha256 = '9e3ec773a7fbc0bb6666e428dedd8ccec4f59b8b6d40506c825cc7a8c02ff2ff';
  const configuredPath = process.env.KINETIX_ACES_OCIO?.trim();

  const validateConfig = async (filePath: string): Promise<boolean> => {
    try {
      const content = await readFile(filePath, 'utf8');
      if (!content.includes('ACEScg')) return false;
      return /^\s*scene_linear\s*:\s*.*ACEScg.*$/m.test(content);
    } catch {
      return false;
    }
  };

  if (configuredPath && await validateConfig(configuredPath)) return configuredPath;

  const configDirectory = path.join(app.getPath('userData'), 'color-management');
  const configPath = path.join(configDirectory, 'cg-config-v4.0.0_aces-v2.0_ocio-v2.5.ocio');
  if (await validateConfig(configPath)) return configPath;

  try {
    const response = await fetch(officialConfigUrl, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error('Official ACES OCIO config download returned HTTP ' + response.status + '.');
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.byteLength < 1024 || bytes.byteLength > 256 * 1024) {
      throw new Error('Downloaded ACES OCIO config has an unexpected size.');
    }
    const digest = createHash('sha256').update(bytes).digest('hex');
    if (digest !== expectedSha256) throw new Error('Official ACES OCIO config failed SHA-256 verification.');
    const content = bytes.toString('utf8');
    if (!/^\s*scene_linear\s*:\s*.*ACEScg.*$/m.test(content)) {
      throw new Error('The downloaded OCIO config does not declare ACEScg as its scene_linear role.');
    }

    await mkdir(configDirectory, { recursive: true });
    const temporaryPath = configPath + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(temporaryPath, bytes, { flag: 'wx' });
      await rename(temporaryPath, configPath);
    } catch (cause) {
      try { await unlink(temporaryPath); } catch { /* Temporary file may not have been created. */ }
      if (!(await validateConfig(configPath))) throw cause;
    }
    return configPath;
  } catch {
    // Offline machines or blocked downloads retain Blender's scene-linear AgX fallback.
    return null;
  }
}

async function persistCyclesSourceScene(
  outputDirectory: string,
  glbBytes: Buffer
): Promise<string> {
  const destination = path.join(outputDirectory, 'Kinetix-Scene.glb');
  const requestedDigest = createHash('sha256').update(glbBytes).digest('hex');

  try {
    const existing = await readFile(destination);
    const existingDigest = createHash('sha256').update(existing).digest('hex');
    if (existingDigest === requestedDigest) return destination;
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT') throw cause;
  }

  const temporary = path.join(outputDirectory, '.Kinetix-Scene.' + randomUUID() + '.tmp');
  const backup = path.join(outputDirectory, '.Kinetix-Scene.' + randomUUID() + '.bak');
  await writeFile(temporary, glbBytes, { flag: 'wx' });
  let backedUp = false;
  try {
    try {
      await rename(destination, backup);
      backedUp = true;
    } catch (cause) {
      const code = (cause as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') throw cause;
    }

    try {
      await rename(temporary, destination);
    } catch (cause) {
      if (backedUp) {
        try { await rename(backup, destination); } catch { /* Keep the backup for manual recovery. */ }
      }
      throw cause;
    }

    if (backedUp) {
      try { await unlink(backup); } catch { /* The new source scene is already safely in place. */ }
    }
    return destination;
  } finally {
    try { await unlink(temporary); } catch { /* Atomic rename may already have consumed it. */ }
  }
}

async function findBlenderExecutable(): Promise<string | null> {
  const candidates: string[] = [];
  const configured = process.env.BLENDER_PATH?.trim();
  if (configured) {
    try {
      const info = await stat(configured);
      candidates.push(info.isDirectory()
        ? path.join(configured, process.platform === 'win32' ? 'blender.exe' : 'blender')
        : configured);
    } catch {
      candidates.push(configured);
    }
  }

  if (process.platform === 'win32') {
    const roots = [
      process.env.ProgramW6432,
      process.env.ProgramFiles,
      process.env['ProgramFiles(x86)'],
      'C:\\Program Files',
      path.join(process.env.LOCALAPPDATA ?? '', 'Programs'),
    ].filter((value): value is string => Boolean(value));
    for (const root of [...new Set(roots)]) {
      try {
        const entries = await readdir(root, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isDirectory() || !/blender foundation/i.test(entry.name)) continue;
          const installRoot = path.join(root, entry.name);
          try {
            const versions = await readdir(installRoot, { withFileTypes: true });
            for (const version of versions) {
              if (version.isDirectory() && /^blender/i.test(version.name)) {
                candidates.push(path.join(installRoot, version.name, 'blender.exe'));
              }
            }
          } catch { /* Continue scanning other install roots. */ }
        }
      } catch { /* Optional install root. */ }
    }
    try {
      const result = await execFileAsync('where.exe', ['blender.exe'], {
        timeout: 4000, windowsHide: true, maxBuffer: 256 * 1024,
      });
      candidates.push(...String(result.stdout ?? '').split(/\r?\n/).map((item) => item.trim()).filter(Boolean));
    } catch { /* Blender is not on PATH. */ }
  } else if (process.platform === 'darwin') {
    candidates.push('/Applications/Blender.app/Contents/MacOS/Blender');
    try {
      const result = await execFileAsync('which', ['blender'], {
        timeout: 4000, windowsHide: true, maxBuffer: 256 * 1024,
      });
      candidates.push(...String(result.stdout ?? '').split(/\r?\n/).map((item) => item.trim()).filter(Boolean));
    } catch { /* Blender is not on PATH. */ }
  } else {
    candidates.push('/usr/bin/blender', '/usr/local/bin/blender', '/snap/bin/blender');
    try {
      const result = await execFileAsync('which', ['blender'], {
        timeout: 4000, windowsHide: true, maxBuffer: 256 * 1024,
      });
      candidates.push(...String(result.stdout ?? '').split(/\r?\n/).map((item) => item.trim()).filter(Boolean));
    } catch { /* Blender is not on PATH. */ }
  }

  for (const candidate of [...new Set(candidates)]) {
    try {
      const info = await stat(candidate);
      if (!info.isFile()) continue;
      await execFileAsync(candidate, ['--version'], {
        timeout: 10_000, windowsHide: true, maxBuffer: 512 * 1024,
      });
      return candidate;
    } catch { /* Try the next candidate. */ }
  }
  return null;
}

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



ipcMain.handle('kinetix:render-cycles-farm', async (_event, request: {
  renderId: string;
  glb: ArrayBuffer | Uint8Array;
  workers: string[];
  token: string;
  width: number; height: number; samples: number; fps: number;
  frameStart: number; frameEnd: number; chunkSize?: number;
}) => {
  if (!mainWindow) throw new Error('Kinetix Editor window is not available.');
  if (!request || typeof request !== 'object') throw new Error('Invalid Cycles farm request.');
  const renderId = String(request.renderId || '');
  if (!/^[a-f0-9-]{36}$/i.test(renderId)) throw new Error('A UUID render ID is required.');
  if (cyclesRenderProcesses.has(renderId)) throw new Error('This render ID is already active.');
  const glbBytes = request.glb instanceof ArrayBuffer
    ? Buffer.from(request.glb)
    : ArrayBuffer.isView(request.glb)
      ? Buffer.from(request.glb.buffer, request.glb.byteOffset, request.glb.byteLength)
      : null;
  if (!glbBytes || glbBytes.length < 20 || glbBytes.length > 256 * 1024 * 1024 ||
      glbBytes.subarray(0, 4).toString('ascii') !== 'glTF') {
    throw new Error('Network Cycles rendering requires a valid binary GLB scene (maximum 256 MB).');
  }
  if (!Array.isArray(request.workers) || request.workers.length < 1 || request.workers.length > 32) {
    throw new Error('Provide between one and 32 authenticated render workers.');
  }
  const workers = [...new Set(request.workers.map((value) => String(value).trim()).filter(Boolean))];
  if (workers.length !== request.workers.length) throw new Error('Worker URLs must be non-empty and unique.');
  for (const endpoint of workers) {
    let parsed: URL;
    try { parsed = new URL(endpoint); } catch { throw new Error('Invalid worker URL: ' + endpoint); }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password ||
        parsed.pathname !== '/' || parsed.search || parsed.hash) {
      throw new Error('Worker URL must be an http(s) origin without credentials or a path: ' + endpoint);
    }
  }
  const token = String(request.token || '').trim();
  if (token.length < 24 || token.length > 512) throw new Error('Worker bearer token must be 24–512 characters.');
  const width = Math.floor(Number(request.width));
  const height = Math.floor(Number(request.height));
  const samples = Math.floor(Number(request.samples));
  const fps = Math.floor(Number(request.fps));
  const frameStart = Math.floor(Number(request.frameStart));
  const frameEnd = Math.floor(Number(request.frameEnd));
  const chunkSize = Math.floor(Number(request.chunkSize ?? 8));
  if (width < 64 || height < 64 || width > 8192 || height > 8192 || width * height > 33_554_432) {
    throw new Error('Farm render dimensions must be 64–8192 pixels and below 32 megapixels.');
  }
  if (samples < 32 || samples > 4096 || fps < 1 || fps > 120) {
    throw new Error('Farm samples must be 32–4096 and FPS must be 1–120.');
  }
  if (frameStart < 1 || frameEnd < frameStart || frameEnd - frameStart + 1 > 200_000) {
    throw new Error('Farm frame range must contain between 1 and 200,000 frames.');
  }
  if (chunkSize < 1 || chunkSize > 10_000) throw new Error('Farm chunk size must be 1–10,000 frames.');

  let blenderPath = await findBlenderExecutable();
  if (!blenderPath) {
    const selected = await dialog.showOpenDialog(mainWindow, {
      title: 'Locate Blender for Network Cycles rendering',
      properties: ['openFile'],
      filters: [{ name: 'Blender', extensions: [process.platform === 'win32' ? 'exe' : '*'] }],
    });
    if (selected.canceled || !selected.filePaths[0]) {
      throw new Error('Install Blender 4.x/5.x or select its executable to run the Cycles farm coordinator.');
    }
    blenderPath = selected.filePaths[0];
    await execFileAsync(blenderPath, ['--version'], {
      timeout: 10_000, windowsHide: true, maxBuffer: 512 * 1024,
    });
  }

  const scriptPath = app.isPackaged
    ? path.join(process.resourcesPath, 'blender', 'kinetix_render_farm.py')
    : path.join(app.getAppPath(), 'integrations', 'blender', 'kinetix_render_farm.py');
  await access(scriptPath);
  const projectFolder = safeProjectFolder('Kinetix-Network-Cycles');
  const save = await dialog.showSaveDialog(mainWindow, {
    title: 'Choose Network Cycles preview filename',
    defaultPath: path.join(app.getPath('videos'), projectFolder + '-Preview.mp4'),
    buttonLabel: 'Render Network Farm',
    filters: [{ name: 'H.264 MP4 Preview', extensions: ['mp4'] }],
  });
  if (save.canceled || !save.filePath) return null;
  const previewPath = path.extname(save.filePath).toLowerCase() === '.mp4'
    ? save.filePath
    : save.filePath + '.mp4';
  const outputBase = previewPath.slice(0, -path.extname(previewPath).length);
  const outputDirectory = outputBase + '_FarmFrames_' + renderId.slice(0, 8);
  const tempRoot = path.join(app.getPath('temp'), 'Kinetix-Cycles-Farm-' + renderId);
  const scenePath = path.join(tempRoot, 'Kinetix-Scene.glb');
  await mkdir(tempRoot, { recursive: true });
  await mkdir(outputDirectory, { recursive: false });
  try {
    await writeFile(scenePath, glbBytes, { flag: 'wx' });
    const args = [
      '--background', '--factory-startup', '--python', scriptPath, '--',
      'render',
      '--scene', scenePath,
      '--output', outputDirectory,
      ...workers.flatMap((worker) => ['--worker', worker]),
      '--frame-start', String(frameStart),
      '--frame-end', String(frameEnd),
      '--chunk-size', String(chunkSize),
      '--width', String(width),
      '--height', String(height),
      '--samples', String(samples),
      '--fps', String(fps),
      '--timeout', String(4 * 60 * 60),
    ];
    const child = spawn(blenderPath, args, {
      windowsHide: true,
      cwd: path.dirname(blenderPath),
      env: { ...process.env, KINETIX_WORKER_TOKEN: token },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    cyclesRenderProcesses.set(renderId, child);
    let stdout = '';
    let stderr = '';
    let lineBuffer = '';
    const maxLogLength = 2 * 1024 * 1024;
    const sendProgress = (value: Record<string, unknown>) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('kinetix:cycles-farm-progress', { renderId, ...value });
      }
    };
    sendProgress({
      stage: 'starting',
      message: 'Distributing Cycles frame chunks across ' + workers.length + ' worker(s)...',
      totalFrames: frameEnd - frameStart + 1,
      frameStart,
      frameEnd,
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => {
          child.kill();
          reject(new Error('Network Cycles render exceeded the four-hour safety limit.'));
        }, 4 * 60 * 60 * 1000);
        const settle = (error?: Error) => {
          clearTimeout(timeout);
          cyclesRenderProcesses.delete(renderId);
          if (error) reject(error);
          else resolve();
        };
        child.once('error', (error) => settle(error));
        child.stdout?.on('data', (chunk: Buffer | string) => {
          const text = String(chunk);
          stdout = (stdout + text).slice(-maxLogLength);
          lineBuffer += text;
          const lines = lineBuffer.split(/\r?\n/);
          lineBuffer = lines.pop() ?? '';
          for (const line of lines) {
            if (line.startsWith('KINETIX_CYCLES_FARM_PROGRESS:')) {
              try {
                const progress = JSON.parse(line.slice('KINETIX_CYCLES_FARM_PROGRESS:'.length)) as Record<string, unknown>;
                sendProgress({ ...progress, stage: 'worker' });
              } catch { /* Keep the final farm manifest as the authoritative status. */ }
            }
          }
        });
        child.stderr?.on('data', (chunk: Buffer | string) => {
          stderr = (stderr + String(chunk)).slice(-20_000);
        });
        child.once('close', (code, signal) => {
          if (code === 0) settle();
          else {
            const cancelled = !cyclesRenderProcesses.has(renderId);
            const detail = stderr.slice(-6000) || stdout.slice(-6000);
            settle(new Error(cancelled
              ? 'Network Cycles farm render cancelled.'
              : 'Cycles farm coordinator exited with code ' + String(code) + ' (' + String(signal) + '). ' + detail));
          }
        });
      });
    } finally {
      cyclesRenderProcesses.delete(renderId);
    }

    const manifestPath = path.join(outputDirectory, 'Kinetix-Cycles-Farm-Manifest.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
      complete: boolean; totalFrames: number; frameStart: number; frameEnd: number;
      completedFrames: number[]; chunks: Array<{ renderDevice?: string; blenderVersion?: string }>;
    };
    const totalFrames = frameEnd - frameStart + 1;
    if (manifest.complete !== true || manifest.frameStart !== frameStart || manifest.frameEnd !== frameEnd ||
        manifest.totalFrames !== totalFrames || manifest.completedFrames.length !== totalFrames) {
      throw new Error('Network farm did not return a complete, verified frame sequence.');
    }
    const previewDirectory = path.join(outputDirectory, 'Preview-PNG');
    let totalExrBytes = 0;
    for (let frame = frameStart; frame <= frameEnd; frame += 1) {
      const exrPath = path.join(outputDirectory, 'frame_' + String(frame).padStart(6, '0') + '.exr');
      const exrHandle = await open(exrPath, 'r');
      const exrMagic = Buffer.alloc(4);
      try { await exrHandle.read(exrMagic, 0, 4, 0); } finally { await exrHandle.close(); }
      if (!exrMagic.equals(Buffer.from([0x76, 0x2f, 0x31, 0x01]))) {
        throw new Error('Network farm returned an invalid EXR frame: ' + path.basename(exrPath));
      }
      totalExrBytes += (await stat(exrPath)).size;
      const pngPath = path.join(previewDirectory, 'frame_' + String(frame).padStart(6, '0') + '.png');
      const pngHandle = await open(pngPath, 'r');
      const pngMagic = Buffer.alloc(8);
      try { await pngHandle.read(pngMagic, 0, 8, 0); } finally { await pngHandle.close(); }
      if (!pngMagic.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
        throw new Error('Network farm returned an invalid preview frame: ' + path.basename(pngPath));
      }
    }
    const ffmpegPath = ffmpegExecutablePath();
    await access(ffmpegPath);
    const ffmpegArgs = [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-framerate', String(fps),
      '-start_number', String(frameStart),
      '-i', path.join(previewDirectory, 'frame_%06d.png'),
      '-frames:v', String(totalFrames),
      '-an',
      '-c:v', 'libx264', '-preset', 'slow', '-crf', '18',
      '-profile:v', 'high', '-pix_fmt', 'yuv420p',
      '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
      '-movflags', '+faststart',
      previewPath,
    ];
    await execFileAsync(ffmpegPath, ffmpegArgs, {
      timeout: 60 * 60 * 1000,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
    });
    const previewInfo = await stat(previewPath);
    if (!previewInfo.isFile() || previewInfo.size < 512) {
      throw new Error('Network farm MP4 preview is empty or incomplete.');
    }
    const mediaId = randomUUID();
    renderedMedia.set(mediaId, previewPath);
    await saveRenderRegistry();
    const devices = [...new Set(manifest.chunks.map((chunk) => String(chunk.renderDevice || 'Unknown')))];
    const versions = [...new Set(manifest.chunks.map((chunk) => String(chunk.blenderVersion || 'Unknown')))];
    const result = {
      renderId,
      fileName: path.basename(previewPath),
      sequenceDirectory: outputDirectory,
      manifestPath,
      size: totalExrBytes,
      renderDevice: devices.join(', ') || 'Distributed Cycles',
      blenderVersion: versions.join(', ') || 'Blender Cycles',
      workerCount: workers.length,
      frameStart,
      frameEnd,
      totalFrames,
      previewAsset: {
        id: mediaId,
        name: path.basename(previewPath),
        kind: 'video' as const,
        src: 'http://127.0.0.1:' + DESKTOP_SERVER_PORT + '/api/rendered/' + mediaId,
        duration: totalFrames / fps,
        width,
        height,
      },
    };
    sendProgress({
      stage: 'complete', percent: 100, completedFrames: totalFrames, totalFrames,
      outputDirectory, message: 'Network Cycles render farm complete',
    });
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/timed out|killed|ETIMEDOUT/i.test(message)) {
      throw new Error('Network Cycles farm exceeded the safety limit. Completed chunks remain on disk.');
    }
    throw new Error('Network Cycles farm failed: ' + message.slice(-6000));
  } finally {
    cyclesRenderProcesses.delete(renderId);
    try { await unlink(scenePath); } catch { /* Render output remains for recovery/inspection. */ }
    try { await import('node:fs/promises').then(({ rm }) => rm(tempRoot, { recursive: true, force: true })); } catch { /* Cleanup is best effort. */ }
  }
});

ipcMain.handle('kinetix:cancel-cycles-farm-render', async (_event, renderId: string) => {
  if (typeof renderId !== 'string' || !/^[a-f0-9-]{36}$/i.test(renderId)) return false;
  const processHandle = cyclesRenderProcesses.get(renderId);
  if (!processHandle) return false;
  processHandle.kill();
  cyclesRenderProcesses.delete(renderId);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('kinetix:cycles-farm-progress', {
      renderId, stage: 'cancelling', message: 'Stopping Network Cycles worker coordinator...',
    });
  }
  return true;
});

ipcMain.handle('kinetix:render-cycles-scene', async (_event, request: {
  glb: ArrayBuffer | Uint8Array;
  width?: number;
  height?: number;
  samples?: number;
  fps?: number;
  frameStart?: number;
  frameEnd?: number;
}) => {
  if (!mainWindow) throw new Error('Kinetix Editor window is not available.');
  if (!request || typeof request !== 'object') throw new Error('Invalid Cycles render request.');

  const glbBytes = request.glb instanceof ArrayBuffer
    ? Buffer.from(request.glb)
    : ArrayBuffer.isView(request.glb)
      ? Buffer.from(request.glb.buffer, request.glb.byteOffset, request.glb.byteLength)
      : null;
  if (!glbBytes || glbBytes.byteLength < 20 || glbBytes.byteLength > 256 * 1024 * 1024 ||
      glbBytes.subarray(0, 4).toString('ascii') !== 'glTF') {
    throw new Error('Cycles rendering requires a valid embedded-asset GLB scene (maximum 256 MB).');
  }

  const width = Math.floor(Number(request.width ?? 1920));
  const height = Math.floor(Number(request.height ?? 1080));
  const samples = Math.floor(Number(request.samples ?? 512));
  const fps = Math.floor(Number(request.fps ?? 24));
  const frameStart = request.frameStart === undefined ? undefined : Math.floor(Number(request.frameStart));
  const frameEnd = request.frameEnd === undefined ? undefined : Math.floor(Number(request.frameEnd));
  if (width < 64 || height < 64 || width > 8192 || height > 8192 || width * height > 33_554_432) {
    throw new Error('Cycles render dimensions must be between 64 and 8192 pixels and below 32 megapixels.');
  }
  if (samples < 32 || samples > 4096) throw new Error('Cycles samples must be between 32 and 4096.');
  if (fps < 1 || fps > 120) throw new Error('Cycles frame rate must be between 1 and 120 FPS.');
  if ((frameStart !== undefined && frameStart < 1) ||
      (frameEnd !== undefined && frameEnd < (frameStart ?? 1)) ||
      (frameStart !== undefined && frameEnd !== undefined && frameEnd - frameStart > 200_000)) {
    throw new Error('Cycles animation frame range is invalid or exceeds 200,000 frames.');
  }

  let blenderPath = await findBlenderExecutable();
  if (!blenderPath) {
    const selected = await dialog.showOpenDialog(mainWindow, {
      title: 'Locate Blender for Cycles rendering',
      properties: ['openFile'],
      filters: [{ name: 'Blender', extensions: [process.platform === 'win32' ? 'exe' : '*'] }],
    });
    if (selected.canceled || !selected.filePaths[0]) {
      throw new Error('Blender was not found. Install Blender 4.x/5.x or select its executable to use the Cycles renderer.');
    }
    blenderPath = selected.filePaths[0];
    try {
      await execFileAsync(blenderPath, ['--version'], {
        timeout: 10_000, windowsHide: true, maxBuffer: 512 * 1024,
      });
    } catch {
      throw new Error('The selected file is not a working Blender executable.');
    }
  }

  const scriptPath = app.isPackaged
    ? path.join(process.resourcesPath, 'blender', 'kinetix_cycles_render.py')
    : path.join(app.getAppPath(), 'integrations', 'blender', 'kinetix_cycles_render.py');
  await access(scriptPath);

  const save = await dialog.showSaveDialog(mainWindow, {
    title: 'Choose Cycles Master EXR sequence name',
    defaultPath: path.join(app.getPath('videos'), 'Kinetix-Cycles-Master.exr'),
    buttonLabel: 'Render EXR Sequence',
    filters: [{ name: 'OpenEXR Multilayer Sequence', extensions: ['exr'] }],
  });
  if (save.canceled || !save.filePath) return null;

  const basePath = path.extname(save.filePath).toLowerCase() === '.exr'
    ? save.filePath.slice(0, -4)
    : save.filePath;
  const outputDirectory = basePath + '_frames';
  await mkdir(outputDirectory, { recursive: true });
  // Archive the original self-contained GLB beside the EXR frames. Reuse it
  // when the hash matches; replace atomically when the scene has changed.
  const sourceScenePath = await persistCyclesSourceScene(outputDirectory, glbBytes);
  const renderId = randomUUID();

  try {
    const env = { ...process.env };
    const acesConfig = await ensureCyclesAcesCgConfig();
    if (acesConfig) {
      const ocioProbeEnv = { ...env, OCIO: acesConfig, BLENDER_OCIO: acesConfig };
      try {
        const probe = await execFileAsync(blenderPath, [
          '--background', '--factory-startup',
          '--python-expr',
          "import bpy; print('KINETIX_OCIO_READY:' + str(bpy.context.scene.view_settings.view_transform))",
        ], {
          timeout: 45_000,
          maxBuffer: 1024 * 1024,
          windowsHide: true,
          cwd: path.dirname(blenderPath),
          env: ocioProbeEnv,
        });
        if (String(probe.stdout ?? '').includes('KINETIX_OCIO_READY:')) {
          env.OCIO = acesConfig;
          env.BLENDER_OCIO = acesConfig;
        } else {
          delete env.OCIO;
          delete env.BLENDER_OCIO;
        }
      } catch {
        // Older Blender/OCIO builds may not load the pinned ACES 2.0 config.
        // The render proceeds with their supported scene-linear AgX fallback.
        delete env.OCIO;
        delete env.BLENDER_OCIO;
      }
    } else {
      delete env.OCIO;
      delete env.BLENDER_OCIO;
    }

    const args = [
      '--background',
      '--factory-startup',
      '--python', scriptPath,
      '--',
      sourceScenePath,
      outputDirectory,
      JSON.stringify({
        width, height, samples, fps,
        ...(frameStart === undefined ? {} : { frameStart }),
        ...(frameEnd === undefined ? {} : { frameEnd }),
      }),
    ];
    const child = spawn(blenderPath, args, {
      windowsHide: true,
      cwd: path.dirname(blenderPath),
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    cyclesRenderProcesses.set(renderId, child);

    let stdout = '';
    let stderr = '';
    let lineBuffer = '';
    const maxLogLength = 2 * 1024 * 1024;
    const sendProgress = (value: Record<string, unknown>) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('kinetix:cycles-render-progress', { renderId, ...value });
      }
    };

    sendProgress({ stage: 'starting', message: 'Blender Cycles is starting…', outputDirectory });
    try {
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => {
          child.kill();
          reject(new Error('Cycles render exceeded the two-hour safety limit.'));
        }, 2 * 60 * 60 * 1000);
        const settle = (error?: Error) => {
          clearTimeout(timeout);
          cyclesRenderProcesses.delete(renderId);
          if (error) reject(error);
          else resolve();
        };
        child.once('error', (error) => settle(error));
        child.stdout?.on('data', (chunk: Buffer | string) => {
          const text = String(chunk);
          stdout = (stdout + text).slice(-maxLogLength);
          lineBuffer += text;
          const lines = lineBuffer.split(/\r?\n/);
          lineBuffer = lines.pop() ?? '';
          for (const line of lines) {
            if (!line.startsWith('KINETIX_CYCLES_PROGRESS:')) continue;
            try {
              const progress = JSON.parse(line.slice('KINETIX_CYCLES_PROGRESS:'.length)) as Record<string, unknown>;
              sendProgress({ ...progress, outputDirectory });
            } catch { /* Ignore a malformed progress line; final manifest remains authoritative. */ }
          }
        });
        child.stderr?.on('data', (chunk: Buffer | string) => {
          stderr = (stderr + String(chunk)).slice(-12_000);
        });
        child.once('close', (code, signal) => {
          if (code === 0) settle();
          else {
            const cancelled = !cyclesRenderProcesses.has(renderId);
            const detail = stderr.slice(-5000) || stdout.slice(-5000);
            settle(new Error(cancelled
              ? 'Cycles render cancelled by the user.'
              : 'Blender Cycles exited with code ' + String(code) + ' (' + String(signal) + '). ' + detail));
          }
        });
      });
    } finally {
      cyclesRenderProcesses.delete(renderId);
    }

    const manifestPath = path.join(outputDirectory, 'Kinetix-Cycles-Manifest.json');
    let manifest: Record<string, unknown>;
    try {
      manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, unknown>;
    } catch {
      throw new Error('Blender finished without a readable Cycles render manifest.');
    }
    if (manifest.complete !== true || !Array.isArray(manifest.completedFrames) ||
        manifest.completedFrames.length < 1) {
      throw new Error('Cycles sequence is incomplete. Validated frames remain on disk and can be resumed by rendering to the same sequence name.');
    }

    let previewAsset: {
      id: string; name: string; kind: 'video'; src: string;
      duration: number; width: number; height: number;
    } | null = null;
    let previewWarning: string | null = null;
    if (manifest.previewComplete === true) {
      const previewDirectory = path.join(outputDirectory, String(manifest.previewDirectory ?? 'Preview-PNG'));
      const previewPath = path.join(outputDirectory, path.basename(basePath) + '_Preview.mp4');
      const previewId = randomUUID();
      const previewArgs = [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-framerate', String(fps),
        '-start_number', String(Number(manifest.frameStart)),
        '-i', path.join(previewDirectory, 'frame_%06d.png'),
        '-frames:v', String(Number(manifest.totalFrames)),
        '-an',
        '-c:v', 'libx264', '-preset', 'slow', '-crf', '18',
        '-profile:v', 'high', '-pix_fmt', 'yuv420p',
        '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
        '-movflags', '+faststart',
        previewPath,
      ];
      try {
        const ffmpegPath = ffmpegExecutablePath();
        await access(ffmpegPath);
        await execFileAsync(ffmpegPath, previewArgs, {
          timeout: 30 * 60 * 1000,
          maxBuffer: 4 * 1024 * 1024,
          windowsHide: true,
        });
        const previewInfo = await stat(previewPath);
        if (!previewInfo.isFile() || previewInfo.size < 512) {
          throw new Error('The Cycles display preview MP4 is empty or incomplete.');
        }
        renderedMedia.set(previewId, previewPath);
        await saveRenderRegistry();
        previewAsset = {
          id: previewId,
          name: path.basename(previewPath),
          kind: 'video',
          src: 'http://127.0.0.1:' + DESKTOP_SERVER_PORT + '/api/rendered/' + previewId,
          duration: Number(manifest.totalFrames) / fps,
          width,
          height,
        };
      } catch (previewError) {
        const message = previewError instanceof Error ? previewError.message : String(previewError);
        previewWarning = 'EXR master sequence is complete, but the MP4 preview was not created: ' + message;
        try { await unlink(previewPath); } catch { /* Remove a partial MP4 when present. */ }
      }
    } else {
      const reasons = Array.isArray(manifest.previewWarnings)
        ? manifest.previewWarnings.filter((item) => typeof item === 'string').join(' · ')
        : '';
      previewWarning = reasons
        ? 'EXR master sequence is complete, but some display preview frames are missing: ' + reasons
        : 'EXR master sequence is complete, but the display preview PNG sequence is incomplete.';
    }

    const frameStartValue = Number(manifest.frameStart);
    const frameEndValue = Number(manifest.frameEnd);
    const firstFrame = path.join(outputDirectory, 'frame_' + String(frameStartValue).padStart(6, '0') + '.exr');
    const lastFrame = path.join(outputDirectory, 'frame_' + String(frameEndValue).padStart(6, '0') + '.exr');
    for (const framePath of [firstFrame, lastFrame]) {
      const info = await stat(framePath);
      if (info.size < 128) throw new Error('A Cycles EXR frame is unexpectedly small: ' + path.basename(framePath));
      const handle = await open(framePath, 'r');
      const magic = Buffer.alloc(4);
      try { await handle.read(magic, 0, 4, 0); } finally { await handle.close(); }
      if (!magic.equals(Buffer.from([0x76, 0x2f, 0x31, 0x01]))) {
        throw new Error('Invalid OpenEXR signature: ' + path.basename(framePath));
      }
    }

    const frameBytes = await readdir(outputDirectory);
    let totalBytes = 0;
    for (const name of frameBytes.filter((item) => /^frame_\d{6}\.exr$/i.test(item))) {
      try { totalBytes += (await stat(path.join(outputDirectory, name))).size; } catch { /* A frame may be removed during inspection. */ }
    }

    sendProgress({
      stage: 'complete',
      percent: 100,
      completedFrames: manifest.completedFrames.length,
      totalFrames: Number(manifest.totalFrames),
      outputDirectory,
      message: 'Cycles EXR sequence complete',
    });
    return {
      renderId,
      fileName: path.basename(basePath),
      sequenceDirectory: outputDirectory,
      size: totalBytes,
      renderDevice: String(manifest.renderDevice ?? 'Blender Cycles'),
      blenderVersion: String(manifest.blenderVersion ?? 'Unknown'),
      colourPipeline: String(manifest.colourPipeline ?? 'Blender scene-linear'),
      manifestPath,
      frameStart: frameStartValue,
      frameEnd: frameEndValue,
      totalFrames: Number(manifest.totalFrames),
      renderedFrames: Number(manifest.renderedThisRun ?? 0),
      skippedFrames: Number(manifest.skippedFrames ?? 0),
      previewAsset,
      previewWarning,
    };
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    // Renderer errors are returned to the invoking UI; frame progress remains in the manifest.
    if (/timed out|killed|ETIMEDOUT/i.test(message)) {
      throw new Error('Cycles render exceeded the two-hour safety limit. Completed frames remain on disk; rerun with the same sequence name to resume.');
    }
    throw new Error('Blender Cycles render failed: ' + message.slice(-5000));
  } finally {
    cyclesRenderProcesses.delete(renderId);
  }
});

ipcMain.handle('kinetix:cancel-cycles-render', async (_event, renderId: string) => {
  if (typeof renderId !== 'string' || !renderId) return false;
  const processHandle = cyclesRenderProcesses.get(renderId);
  if (!processHandle) return false;
  processHandle.kill();
  cyclesRenderProcesses.delete(renderId);
  return true;
});



ipcMain.handle('kinetix:generate-media-proxy', async (_event, request: {
  bytes: ArrayBuffer | Uint8Array;
  fileName: string;
  duration: number;
  width?: number;
  height?: number;
  crf?: number;
}) => {
  if (!request || typeof request !== 'object') throw new Error('Invalid media proxy request.');
  const bytes = request.bytes instanceof ArrayBuffer
    ? Buffer.from(request.bytes)
    : ArrayBuffer.isView(request.bytes)
      ? Buffer.from(request.bytes.buffer, request.bytes.byteOffset, request.bytes.byteLength)
      : null;
  if (!bytes || bytes.length < 1024 || bytes.length > 512 * 1024 * 1024) {
    throw new Error('Proxy source media must be between 1 KB and 512 MB.');
  }
  const duration = Number(request.duration);
  if (!Number.isFinite(duration) || duration <= 0 || duration > 14_400) {
    throw new Error('Proxy source duration is invalid.');
  }
  const width = Math.floor(Number(request.width ?? 960));
  const height = Math.floor(Number(request.height ?? 540));
  const crf = Math.floor(Number(request.crf ?? 28));
  if (width < 320 || width > 3840 || height < 180 || height > 2160 || crf < 16 || crf > 40) {
    throw new Error('Proxy dimensions or quality setting is outside the supported range.');
  }
  const ffmpegPath = ffmpegExecutablePath();
  await access(ffmpegPath).catch(() => {
    throw new Error('Bundled FFmpeg is unavailable. Reinstall Kinetix Editor to restore the media proxy engine.');
  });
  const safeName = path.basename(String(request.fileName || 'video.mp4')).replace(/[^\w.-]+/g, '_').slice(0, 120);
  const extension = path.extname(safeName).toLowerCase();
  const supportedExtension = /^\.[a-z0-9]{1,8}$/.test(extension) ? extension : '.mp4';
  const proxyDirectory = path.join(renderOutputRoot(), 'Proxies');
  await mkdir(proxyDirectory, { recursive: true });
  const id = randomUUID();
  const sourcePath = path.join(proxyDirectory, '.' + id + '.source' + supportedExtension);
  const outputName = path.basename(safeName, extension || undefined) + '_' + width + 'x' + height + '_proxy.mp4';
  const outputPath = path.join(proxyDirectory, id + '_' + outputName);
  try {
    await writeFile(sourcePath, bytes, { flag: 'wx' });
    const filter = 'scale=' + width + ':' + height + ':force_original_aspect_ratio=decrease:force_divisible_by=2,pad=' + width + ':' + height + ':(ow-iw)/2:(oh-ih)/2';
    const args = [
      '-hide_banner', '-loglevel', 'error', '-y', '-i', sourcePath,
      '-map', '0:v:0', '-map', '0:a?',
      '-vf', filter,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf), '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k', '-ar', '48000',
      '-map_metadata', '0', '-movflags', '+faststart',
      outputPath,
    ];
    await execFileAsync(ffmpegPath, args, {
      timeout: Math.min(60 * 60 * 1000, Math.max(120_000, duration * 20_000)),
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
    });
    const info = await stat(outputPath);
    if (!info.isFile() || info.size < 1024) throw new Error('FFmpeg created an empty or incomplete proxy.');
    const idForMedia = randomUUID();
    renderedMedia.set(idForMedia, outputPath);
    await saveRenderRegistry();
    return {
      id: idForMedia,
      name: outputName,
      src: 'http://127.0.0.1:' + DESKTOP_SERVER_PORT + '/api/rendered/' + idForMedia,
      width,
      height,
      duration,
      size: info.size,
      sourceName: safeName,
      proxyPath: outputPath,
    };
  } catch (error) {
    try { await unlink(outputPath); } catch { /* Remove partial proxy output. */ }
    throw new Error('Media proxy generation failed: ' + (error instanceof Error ? error.message : String(error)));
  } finally {
    try { await unlink(sourcePath); } catch { /* Temporary source is removed after FFmpeg exits. */ }
  }
});

ipcMain.handle('kinetix:generate-glb-lods', async (_event, request: {
  glb: ArrayBuffer | Uint8Array;
  ratios?: number[];
  automatic?: boolean;
  assetName?: string;
}) => {
  if (!mainWindow) throw new Error('Kinetix Editor window is not available.');
  const glbBytes = request?.glb instanceof ArrayBuffer
    ? Buffer.from(request.glb)
    : ArrayBuffer.isView(request?.glb)
      ? Buffer.from(request.glb.buffer, request.glb.byteOffset, request.glb.byteLength)
      : null;
  if (!glbBytes || glbBytes.length < 20 || glbBytes.length > 256 * 1024 * 1024 ||
      glbBytes.subarray(0, 4).toString('ascii') !== 'glTF') {
    throw new Error('LOD generation requires a valid binary GLB scene (maximum 256 MB).');
  }
  const ratios = Array.isArray(request.ratios) && request.ratios.length
    ? request.ratios.map(Number)
    : [0.5, 0.25, 0.125];
  if (ratios.length > 6 || ratios.some((value) => !Number.isFinite(value) || value < 0.01 || value >= 1) ||
      new Set(ratios).size !== ratios.length) {
    throw new Error('LOD ratios must be unique values between 0.01 and 0.99 (maximum six levels).');
  }
  let blenderPath = await findBlenderExecutable();
  if (!blenderPath) {
    const selected = await dialog.showOpenDialog(mainWindow, {
      title: 'Locate Blender for GLB LOD generation',
      properties: ['openFile'],
      filters: [{ name: 'Blender', extensions: [process.platform === 'win32' ? 'exe' : '*'] }],
    });
    if (selected.canceled || !selected.filePaths[0]) throw new Error('Blender is required to generate GLB LOD levels.');
    blenderPath = selected.filePaths[0];
    await execFileAsync(blenderPath, ['--version'], { timeout: 10_000, windowsHide: true, maxBuffer: 512 * 1024 });
  }
  const id = randomUUID();
  let outputRoot: string;
  if (request.automatic === true) {
    outputRoot = path.join(app.getPath('videos'), 'Kinetix 3D LODs');
    await mkdir(outputRoot, { recursive: true });
  } else {
    const folder = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose a folder for the GLB LOD set',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (folder.canceled || !folder.filePaths[0]) return null;
    outputRoot = folder.filePaths[0];
  }
  const scriptPath = app.isPackaged
    ? path.join(process.resourcesPath, 'blender', 'kinetix_generate_lods.py')
    : path.join(app.getAppPath(), 'integrations', 'blender', 'kinetix_generate_lods.py');
  await access(scriptPath);
  const tempRoot = path.join(app.getPath('temp'), 'Kinetix-LOD-' + id);
  const inputPath = path.join(tempRoot, 'Kinetix-Scene.glb');
  const label = safeProjectFolder(String(request.assetName || 'Imported-Model'));
  const suffix = new Date().toISOString().replace(/[:.]/g, '-') + '-' + id.slice(0, 8);
  const outputDirectory = path.join(outputRoot, 'Kinetix-LOD-' + label + '-' + suffix);
  await mkdir(tempRoot, { recursive: true });
  await mkdir(outputDirectory, { recursive: true });
  try {
    await writeFile(inputPath, glbBytes, { flag: 'wx' });
    const args = [
      '--background', '--factory-startup', '--python', scriptPath, '--',
      '--input', inputPath, '--output', outputDirectory,
      '--ratios', ratios.join(','),
    ];
    await execFileAsync(blenderPath, args, {
      timeout: 60 * 60 * 1000,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
      cwd: path.dirname(blenderPath),
    });
    const manifestPath = path.join(outputDirectory, 'Kinetix-LOD-Manifest.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
      levels: Array<{ level: number; file: string; ratio: number; triangles?: number; sourceTriangles?: number; sha256: string; bytes: number }>;
      sourceSha256: string;
      blenderVersion: string;
    };
    if (!Array.isArray(manifest.levels) || manifest.levels.length !== ratios.length + 1 ||
        manifest.levels[0]?.file !== 'LOD0.glb' ||
        manifest.sourceSha256 !== createHash('sha256').update(glbBytes).digest('hex')) {
      throw new Error('Blender LOD manifest failed source/level verification.');
    }
    for (const level of manifest.levels) {
      const target = path.join(outputDirectory, path.basename(level.file));
      const data = await readFile(target);
      if (data.subarray(0, 4).toString('ascii') !== 'glTF' ||
          createHash('sha256').update(data).digest('hex') !== level.sha256) {
        throw new Error('LOD output validation failed for ' + level.file + '.');
      }
    }
    return { outputDirectory, manifestPath, sourceSha256: manifest.sourceSha256, blenderVersion: manifest.blenderVersion, levels: manifest.levels };
  } finally {
    try { await unlink(inputPath); } catch { /* Temporary file may already be removed. */ }
    try { await import('node:fs/promises').then(({ rm }) => rm(tempRoot, { recursive: true, force: true })); } catch { /* Cleanup is best effort. */ }
  }
});

ipcMain.handle('kinetix:start-cycles-timeline-render', async (_event, request: {
  width: number; height: number; fps: number; duration: number; frameCount: number;
  samples?: number; projectName: string;
}) => {
  if (!mainWindow) throw new Error('Kinetix Editor window is not available.');
  const width = Math.floor(Number(request?.width));
  const height = Math.floor(Number(request?.height));
  const fps = Math.floor(Number(request?.fps));
  const duration = Number(request?.duration);
  const frameCount = Math.floor(Number(request?.frameCount));
  const samples = Math.floor(Number(request?.samples ?? 128));
  if (width < 64 || height < 64 || width > 8192 || height > 8192 || width * height > 33_554_432) {
    throw new Error('Cycles timeline dimensions must be between 64 and 8192 pixels and below 32 megapixels.');
  }
  if (fps < 1 || fps > 120 || !Number.isFinite(duration) || duration <= 0 || duration > 14_400 ||
      frameCount < 1 || frameCount > 200_000 || samples < 16 || samples > 4096) {
    throw new Error('Cycles timeline frame range, samples or duration are invalid.');
  }
  const expectedFrames = Math.ceil(duration * fps);
  if (Math.abs(frameCount - expectedFrames) > 1) throw new Error('Timeline frame count does not match duration and FPS.');
  let blenderPath = await findBlenderExecutable();
  if (!blenderPath) {
    const selected = await dialog.showOpenDialog(mainWindow, {
      title: 'Locate Blender for Cycles timeline rendering',
      properties: ['openFile'],
      filters: [{ name: 'Blender', extensions: [process.platform === 'win32' ? 'exe' : '*'] }],
    });
    if (selected.canceled || !selected.filePaths[0]) throw new Error('Install Blender 4.x/5.x or select its executable for Cycles timeline rendering.');
    blenderPath = selected.filePaths[0];
    await execFileAsync(blenderPath, ['--version'], { timeout: 10_000, windowsHide: true, maxBuffer: 512 * 1024 });
  }
  const scriptPath = app.isPackaged
    ? path.join(process.resourcesPath, 'blender', 'kinetix_cycles_timeline_render.py')
    : path.join(app.getAppPath(), 'integrations', 'blender', 'kinetix_cycles_timeline_render.py');
  await access(scriptPath);
  const projectFolder = safeProjectFolder(String(request.projectName || 'Untitled Project'));
  const save = await dialog.showSaveDialog(mainWindow, {
    title: 'Choose Cycles Timeline Master EXR sequence name',
    defaultPath: path.join(app.getPath('videos'), projectFolder + '_Cycles-Timeline.exr'),
    buttonLabel: 'Render Cycles Timeline',
    filters: [{ name: 'OpenEXR Multilayer Sequence', extensions: ['exr'] }],
  });
  if (save.canceled || !save.filePath) return null;
  const basePath = path.extname(save.filePath).toLowerCase() === '.exr' ? save.filePath.slice(0, -4) : save.filePath;
  const outputDirectory = basePath + '_frames';
  const inputDirectory = path.join(outputDirectory, 'Timeline-PNG');
  await mkdir(inputDirectory, { recursive: true });
  const id = randomUUID();
  const audioPath = path.join(outputDirectory, '.timeline-' + id + '.f32le.tmp');
  const previewPath = path.join(outputDirectory, path.basename(basePath) + '_Preview.mp4');
  await writeFile(audioPath, Buffer.alloc(0), { flag: 'wx' });
  const session: CyclesTimelineSession = {
    id, blenderPath, inputDirectory, outputDirectory, audioPath, basePath, previewPath,
    width, height, fps, duration, frameCount, samples,
    nextFrame: 0, audioBytes: 0,
  };
  cyclesTimelineSessions.set(id, session);
  return { sessionId: id, totalFrames: frameCount, sequenceDirectory: outputDirectory };
});

ipcMain.handle('kinetix:write-cycles-timeline-frame', async (_event, sessionId: string, frameIndex: number, input: ArrayBuffer | Uint8Array) => {
  const session = cyclesTimelineSessions.get(sessionId);
  if (!session) throw new Error('Cycles timeline render session was not found.');
  const bytes = input instanceof ArrayBuffer
    ? Buffer.from(input)
    : ArrayBuffer.isView(input)
      ? Buffer.from(input.buffer, input.byteOffset, input.byteLength)
      : null;
  if (!Number.isInteger(frameIndex) || frameIndex !== session.nextFrame || frameIndex < 0 || frameIndex >= session.frameCount) {
    throw new Error('Timeline frame upload is out of order or outside the expected range.');
  }
  if (!bytes || bytes.length < 64 || bytes.length > 64 * 1024 * 1024 ||
      !bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    throw new Error('Timeline frame upload must be a valid PNG image no larger than 64 MB.');
  }
  const filename = path.join(session.inputDirectory, 'frame_' + String(frameIndex + 1).padStart(6, '0') + '.png');
  await writeFile(filename, bytes, { flag: 'wx' });
  session.nextFrame += 1;
  return { frameIndex, completedFrames: session.nextFrame, percent: Math.round((session.nextFrame / session.frameCount) * 100) };
});

ipcMain.handle('kinetix:write-cycles-timeline-audio', async (_event, sessionId: string, input: ArrayBuffer | Uint8Array) => {
  const session = cyclesTimelineSessions.get(sessionId);
  if (!session) throw new Error('Cycles timeline render session was not found.');
  const bytes = input instanceof ArrayBuffer
    ? Buffer.from(input)
    : ArrayBuffer.isView(input)
      ? Buffer.from(input.buffer, input.byteOffset, input.byteLength)
      : null;
  if (!bytes || bytes.length < 1 || bytes.length > 16 * 1024 * 1024 ||
      session.audioBytes + bytes.length > 8 * 1024 * 1024 * 1024) {
    throw new Error('Invalid timeline audio chunk or audio stream exceeds the 8 GB safety limit.');
  }
  await writeFile(session.audioPath, bytes, { flag: 'a' });
  session.audioBytes += bytes.length;
  return { bytesWritten: session.audioBytes };
});

ipcMain.handle('kinetix:finish-cycles-timeline-render', async (_event, sessionId: string) => {
  const session = cyclesTimelineSessions.get(sessionId);
  if (!session) throw new Error('Cycles timeline render session was not found.');
  if (session.nextFrame !== session.frameCount) {
    throw new Error('Timeline upload is incomplete: received ' + session.nextFrame + ' of ' + session.frameCount + ' frames.');
  }
  const blenderPath = session.blenderPath;
  if (!blenderPath) throw new Error('Blender is not available for the final Cycles timeline pass.');
  const scriptPath = app.isPackaged
    ? path.join(process.resourcesPath, 'blender', 'kinetix_cycles_timeline_render.py')
    : path.join(app.getAppPath(), 'integrations', 'blender', 'kinetix_cycles_timeline_render.py');
  const settings = { width: session.width, height: session.height, fps: session.fps, samples: session.samples, frameCount: session.frameCount };
  const args = ['--background', '--factory-startup', '--python', scriptPath, '--',
    '--input-dir', session.inputDirectory, '--output-dir', session.outputDirectory, '--settings', JSON.stringify(settings)];
  const renderId = session.id;
  const child = spawn(blenderPath, args, { windowsHide: true, cwd: path.dirname(blenderPath), env: { ...process.env }, stdio: ['ignore', 'pipe', 'pipe'] });
  cyclesRenderProcesses.set(renderId, child);
  let stdout = '';
  let stderr = '';
  let lineBuffer = '';
  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        child.kill();
        reject(new Error('Cycles timeline render exceeded the four-hour safety limit.'));
      }, 4 * 60 * 60 * 1000);
      const settle = (error?: Error) => {
        clearTimeout(timeout);
        cyclesRenderProcesses.delete(renderId);
        if (error) reject(error);
        else resolve();
      };
      child.once('error', (error) => settle(error));
      child.stdout?.on('data', (chunk: Buffer | string) => {
        const text = String(chunk);
        stdout = (stdout + text).slice(-2 * 1024 * 1024);
        lineBuffer += text;
        const lines = lineBuffer.split(/\r?\n/);
        lineBuffer = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.startsWith('KINETIX_CYCLES_TIMELINE_PROGRESS:')) continue;
          try {
            const progress = JSON.parse(line.slice('KINETIX_CYCLES_TIMELINE_PROGRESS:'.length)) as Record<string, unknown>;
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('kinetix:cycles-timeline-progress', { sessionId, ...progress });
            }
          } catch { /* Final manifest remains authoritative. */ }
        }
      });
      child.stderr?.on('data', (chunk: Buffer | string) => { stderr = (stderr + String(chunk)).slice(-20_000); });
      child.once('close', (code, signal) => code === 0
        ? settle()
        : settle(new Error('Blender Cycles timeline exited with code ' + String(code) + ' (' + String(signal) + '). ' + (stderr || stdout).slice(-6000))));
    });
    const manifestPath = path.join(session.outputDirectory, 'Kinetix-Cycles-Timeline-Manifest.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
      complete: boolean; previewComplete: boolean; totalFrames: number; completedFrames: number[]; renderDevice: string;
    };
    if (!manifest.complete || !manifest.previewComplete || manifest.totalFrames !== session.frameCount ||
        manifest.completedFrames.length !== session.frameCount) {
      throw new Error('Cycles timeline EXR sequence failed complete-frame verification.');
    }
    const ffmpegPath = ffmpegExecutablePath();
    await access(ffmpegPath);
    const ffmpegArgs = [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-framerate', String(session.fps), '-start_number', '1',
      '-i', path.join(session.outputDirectory, 'Preview-PNG', 'frame_%06d.png'),
    ];
    if (session.audioBytes > 0) ffmpegArgs.push('-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', session.audioPath);
    ffmpegArgs.push(
      '-frames:v', String(session.frameCount),
      '-map', '0:v:0',
      ...(session.audioBytes > 0 ? ['-map', '1:a:0', '-c:a', 'aac', '-b:a', '256k', '-af', 'apad'] : ['-an']),
      '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-profile:v', 'high', '-pix_fmt', 'yuv420p',
      '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
      '-t', session.duration.toFixed(3), '-movflags', '+faststart', session.previewPath,
    );
    await execFileAsync(ffmpegPath, ffmpegArgs, { timeout: 60 * 60 * 1000, maxBuffer: 4 * 1024 * 1024, windowsHide: true });
    const previewInfo = await stat(session.previewPath);
    if (!previewInfo.isFile() || previewInfo.size < 512) throw new Error('Cycles timeline MP4 preview is empty or incomplete.');
    const mediaId = randomUUID();
    renderedMedia.set(mediaId, session.previewPath);
    await saveRenderRegistry();
    const manifestInfo = await stat(manifestPath);
    return {
      id: mediaId,
      name: path.basename(session.previewPath),
      src: 'http://127.0.0.1:' + DESKTOP_SERVER_PORT + '/api/rendered/' + mediaId,
      width: session.width,
      height: session.height,
      fps: session.fps,
      duration: session.duration,
      size: previewInfo.size,
      sequenceDirectory: session.outputDirectory,
      manifestPath,
      manifestSize: manifestInfo.size,
      renderDevice: manifest.renderDevice || 'CPU',
      blenderVersion: 'Blender Cycles',
      renderedFrames: session.frameCount,
    };
  } finally {
    cyclesRenderProcesses.delete(renderId);
    cyclesTimelineSessions.delete(sessionId);
    try { await unlink(session.audioPath); } catch { /* Preserve PNG and EXR sequence for resume/inspection. */ }
  }
});

ipcMain.handle('kinetix:cancel-cycles-timeline-render', async (_event, sessionId: string) => {
  if (typeof sessionId !== 'string' || !sessionId) return false;
  const processHandle = cyclesRenderProcesses.get(sessionId);
  if (processHandle) {
    processHandle.kill();
    cyclesRenderProcesses.delete(sessionId);
  }
  const session = cyclesTimelineSessions.get(sessionId);
  if (session) {
    cyclesTimelineSessions.delete(sessionId);
    try { await unlink(session.audioPath); } catch { /* Partial PNG frames remain for diagnosis. */ }
  }
  return Boolean(processHandle || session);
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

  const projectFolder = safeProjectFolder(String(request.projectName || 'Untitled Project'));
  const outputDirectory = path.join(renderOutputRoot(), projectFolder);
  await mkdir(outputDirectory, { recursive: true });
  const renderId = randomUUID();
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `${projectFolder.slice(0, 48)}_${timestamp}.mp4`;
  const outputPath = path.join(outputDirectory, fileName);
  const audioPath = path.join(outputDirectory, `.${renderId}.audio.f32le.tmp`);
  const audioInput = createWriteStream(audioPath, { flags: 'wx' });
  // All user exports are locked to the highest native encode profile.
  const quality: RenderQualityId = 'master';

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
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
