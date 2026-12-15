import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, readFile, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';

export interface ProxyMediaRequest {
  assetId: string;
  sourcePath: string;
  duration: number;
  fps: number;
  width?: number;
  height?: number;
  maxHeight?: number;
}

export interface GeneratedProxyMedia {
  id: string;
  fileName: string;
  size: number;
  width: number;
  height: number;
  fps: number;
  duration: number;
}

type ProxyIndexEntry = {
  id: string; path: string; width: number; height: number; fps: number; duration: number;
};

const ALLOWED_FPS = new Set([24, 25, 30, 50, 60]);
const ALLOWED_HEIGHTS = new Set([360, 540, 720]);
const MAX_DURATION_SECONDS = 4 * 60 * 60;

export class ProxyMediaManager {
  private readonly indexPath: string;
  private readonly media = new Map<string, ProxyIndexEntry>();
  private readonly jobs = new Map<string, ChildProcess>();

  constructor(
    private readonly root: string,
    private readonly ffmpegPath: () => string,
    private readonly onProgress: (assetId: string, progress: number) => void,
    private readonly getHardwareDecodeArgs?: () => Promise<string[]>,
  ) {
    this.indexPath = path.join(root, 'proxy-index.json');
  }

  async load(): Promise<void> {
    await mkdir(this.root, { recursive: true });
    try {
      const stored = JSON.parse(await readFile(this.indexPath, 'utf8')) as ProxyIndexEntry[];
      const allowedRoot = path.resolve(this.root) + path.sep;
      for (const entry of Array.isArray(stored) ? stored : []) {
        if (!entry || !/^[a-f0-9]{64}$/i.test(entry.id) || typeof entry.path !== 'string') continue;
        const resolved = path.resolve(entry.path);
        if (!resolved.startsWith(allowedRoot)) continue;
        try {
          const file = await stat(resolved);
          if (!file.isFile() || file.size < 512) continue;
          if (!ALLOWED_FPS.has(entry.fps) || !Number.isFinite(entry.width) ||
              !Number.isFinite(entry.height) || !Number.isFinite(entry.duration) || entry.duration <= 0) continue;
          this.media.set(entry.id, { ...entry, path: resolved });
        } catch {
          // Ignore proxies removed outside Kinetix.
        }
      }
    } catch {
      // No proxy index exists on a fresh installation.
    }
  }

  resolve(id: string): string | null {
    if (!/^[a-f0-9]{64}$/i.test(id)) return null;
    return this.media.get(id)?.path ?? null;
  }

  async generate(request: ProxyMediaRequest): Promise<GeneratedProxyMedia> {
    const assetId = String(request?.assetId ?? '').trim();
    if (!assetId || assetId.length > 160) throw new Error('Invalid Project Bin asset identifier.');
    if (this.jobs.has(assetId)) throw new Error('A proxy is already being generated for this video.');
    if (typeof request.sourcePath !== 'string' || !path.isAbsolute(request.sourcePath)) {
      throw new Error('The original video path is unavailable. Re-import the source file from the desktop app.');
    }

    const sourcePath = await realpath(request.sourcePath);
    const sourceStat = await stat(sourcePath);
    if (!sourceStat.isFile() || sourceStat.size <= 0) throw new Error('The selected source media is not a readable file.');

    const duration = Number(request.duration);
    const fps = Math.round(Number(request.fps));
    const maxHeight = Math.round(Number(request.maxHeight ?? 540));
    const sourceWidth = Number(request.width);
    const sourceHeight = Number(request.height);
    if (!Number.isFinite(duration) || duration <= 0 || duration > MAX_DURATION_SECONDS) {
      throw new Error('Proxy duration is outside the supported range (up to four hours).');
    }
    if (!ALLOWED_FPS.has(fps)) throw new Error('Choose a supported sequence frame rate (24, 25, 30, 50 or 60 FPS).');
    if (!ALLOWED_HEIGHTS.has(maxHeight)) throw new Error('Choose a proxy height of 360p, 540p or 720p.');

    const validDimensions = Number.isFinite(sourceWidth) && sourceWidth >= 2 &&
      Number.isFinite(sourceHeight) && sourceHeight >= 2;
    const scale = validDimensions ? Math.min(1, maxHeight / sourceHeight) : 1;
    const outputWidth = validDimensions
      ? Math.max(2, Math.floor((sourceWidth * scale) / 2) * 2)
      : Math.round(maxHeight * 16 / 9);
    const outputHeight = validDimensions
      ? Math.max(2, Math.floor((sourceHeight * scale) / 2) * 2)
      : maxHeight;

    const id = createHash('sha256')
      .update([sourcePath, sourceStat.size, sourceStat.mtimeMs, fps, maxHeight, outputWidth, outputHeight].join('\0'))
      .digest('hex');
    const fileName = path.basename(sourcePath, path.extname(sourcePath)).slice(0, 80) +
      `_${maxHeight}p_${fps}fps_proxy.mp4`;
    const outputPath = path.join(this.root, `${id}.mp4`);

    try {
      const existing = await stat(outputPath);
      if (existing.isFile() && existing.size > 512) {
        const cached = { id, path: outputPath, width: outputWidth, height: outputHeight, fps, duration };
        this.media.set(id, cached);
        await this.saveIndex();
        this.onProgress(assetId, 100);
        return { id, fileName, size: existing.size, width: outputWidth, height: outputHeight, fps, duration };
      }
    } catch {
      // Cache miss; transcode the source.
    }

    const ffmpeg = this.ffmpegPath();
    try {
      await access(ffmpeg);
    } catch {
      throw new Error('The bundled FFmpeg media engine is missing. Reinstall Kinetix Editor.');
    }

    await mkdir(this.root, { recursive: true });
    const temporaryPath = path.join(this.root, `.${id}.${randomUUID()}.partial.mp4`);
    let child: ChildProcess | null = null;
    const decodeArgs = await this.getHardwareDecodeArgs?.().catch(() => []) ?? [];

    const runTranscodeAttempt = async (hardwareArgs: string[]) => {
      let attemptStderr = '';
      let stdoutBuffer = '';
      const args = [
        '-hide_banner', '-loglevel', 'error', '-nostats', '-nostdin', '-y',
        '-fflags', '+genpts',
        ...hardwareArgs,
        '-i', sourcePath,
        '-map', '0:v:0',
        '-map', '0:a:0?',
        '-vf', `scale=${outputWidth}:${outputHeight}:force_original_aspect_ratio=decrease:force_divisible_by=2,fps=${fps}`,
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '27',
        '-profile:v', 'main', '-pix_fmt', 'yuv420p',
        '-fps_mode', 'cfr', '-r', String(fps),
        '-g', String(fps * 2), '-keyint_min', String(fps), '-sc_threshold', '0',
        '-c:a', 'aac', '-b:a', '96k', '-ac', '2', '-ar', '48000',
        '-af', 'aresample=async=1:first_pts=0',
        '-threads', '2', '-filter_threads', '1',
        '-map_metadata', '-1', '-map_chapters', '-1',
        '-avoid_negative_ts', 'make_zero',
        '-movflags', '+faststart', '-max_muxing_queue_size', '1024',
        '-progress', 'pipe:1',
        temporaryPath,
      ];
      return new Promise<{ code: number | null; signal: NodeJS.Signals | null; stderr: string }>((resolve) => {
        child = spawn(ffmpeg, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        const activeChild = child;
        this.jobs.set(assetId, activeChild);
        if (!activeChild.stdout || !activeChild.stderr) {
          activeChild.kill();
          resolve({ code: null, signal: null, stderr: 'Could not open FFmpeg proxy progress streams.' });
          return;
        }
        activeChild.stderr.on('data', (chunk: Buffer | string) => {
          attemptStderr = (attemptStderr + String(chunk)).slice(-16_000);
        });
        activeChild.stdout.on('data', (chunk: Buffer | string) => {
          stdoutBuffer += String(chunk);
          let newline = stdoutBuffer.indexOf('\n');
          while (newline >= 0) {
            const line = stdoutBuffer.slice(0, newline).trim();
            stdoutBuffer = stdoutBuffer.slice(newline + 1);
            if (line.startsWith('out_time_ms=')) {
              const microseconds = Number(line.slice('out_time_ms='.length));
              if (Number.isFinite(microseconds) && microseconds >= 0) {
                const percent = Math.min(99, Math.max(0, Math.floor((microseconds / 1_000_000 / duration) * 100)));
                this.onProgress(assetId, percent);
              }
            }
            newline = stdoutBuffer.indexOf('\n');
          }
          if (stdoutBuffer.length > 32_768) stdoutBuffer = stdoutBuffer.slice(-8_192);
        });
        activeChild.once('error', (error) => {
          attemptStderr = (attemptStderr + '\n' + error.message).slice(-16_000);
        });
        activeChild.once('close', (code, signal) => resolve({ code, signal, stderr: attemptStderr }));
      });
    };

    try {
      let result = await runTranscodeAttempt(decodeArgs);
      if (result.code !== 0 && decodeArgs.length > 0 && this.jobs.get(assetId) === child) {
        // A backend may be compiled in but fail to initialise with the active driver.
        // Retry the same proxy job in software instead of failing media import.
        await unlink(temporaryPath).catch(() => undefined);
        this.onProgress(assetId, 0);
        result = await runTranscodeAttempt([]);
      }
      const stderr = result.stderr;
      if (result.code !== 0) {
        throw new Error(stderr.trim()
          ? `FFmpeg proxy generation failed: ${stderr.trim()}`
          : `FFmpeg proxy generation stopped with exit code ${result.code ?? result.signal ?? 'unknown'}.`);
      }

      const output = await stat(temporaryPath);
      if (!output.isFile() || output.size < 512) throw new Error('FFmpeg produced an empty or incomplete proxy file.');
      const alreadyCached = await stat(outputPath).catch(() => null);
      if (alreadyCached && alreadyCached.size > 512) {
        await unlink(temporaryPath).catch(() => undefined);
      } else {
        if (alreadyCached) await unlink(outputPath).catch(() => undefined);
        await rename(temporaryPath, outputPath);
      }

      const finalStat = await stat(outputPath);
      const entry: ProxyIndexEntry = {
        id, path: outputPath, width: outputWidth, height: outputHeight, fps, duration,
      };
      this.media.set(id, entry);
      await this.saveIndex();
      this.onProgress(assetId, 100);
      return { id, fileName, size: finalStat.size, width: outputWidth, height: outputHeight, fps, duration };
    } catch (error) {
      await unlink(temporaryPath).catch(() => undefined);
      throw error;
    } finally {
      if (this.jobs.get(assetId) === child) this.jobs.delete(assetId);
    }
  }

  cancelAll(): void {
    for (const child of this.jobs.values()) {
      try { if (!child.killed) child.kill(); } catch { /* Continue application shutdown. */ }
    }
    this.jobs.clear();
  }

  private async saveIndex(): Promise<void> {
    const entries = [...this.media.values()];
    const temporaryIndex = this.indexPath + `.${randomUUID()}.tmp`;
    await writeFile(temporaryIndex, JSON.stringify(entries, null, 2), 'utf8');
    await rename(temporaryIndex, this.indexPath);
  }
}
