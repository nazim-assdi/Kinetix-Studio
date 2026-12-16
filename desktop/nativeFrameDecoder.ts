import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';

export type NativeDecoderRequest = {
  key: string;
  sourcePath: string;
  sourceTime: number;
  fps: number;
  playbackRate: number;
  direction: 1 | -1;
  playing: boolean;
  maxWidth?: number;
  maxHeight?: number;
  sharedMemoryAvailable?: boolean;
};

export type NativeDecodedFrame = {
  key: string;
  sessionId: string;
  sequence: number;
  pts: number;
  width: number;
  height: number;
  rgba: Uint8Array;
  sharedBuffer?: SharedArrayBuffer;
};

type NormalizedRequest = NativeDecoderRequest & {
  sourcePath: string;
  fps: number;
  playbackRate: number;
  maxWidth: number;
  maxHeight: number;
  sharedMemoryAvailable: boolean;
};

type DecoderSession = {
  key: string;
  sessionId: string;
  request: NormalizedRequest;
  child: ChildProcess | null;
  width: number;
  height: number;
  frameBytes: number;
  frameBuffer: Buffer | null;
  sharedFrameBuffer: SharedArrayBuffer | null;
  frameOffset: number;
  hardwareDecodeArgs: string[];
  softwareFallbackUsed: boolean;
  pendingChunk: Buffer | null;
  pendingOffset: number;
  awaitingSequence: number | null;
  sequence: number;
  nextFrameTime: number;
  segmentFrameCount: number;
  stdoutEnded: boolean;
  stillFrameComplete: boolean;
  stopped: boolean;
  stderr: string;
  resumeTimer: ReturnType<typeof setTimeout> | null;
};

const MAX_ACTIVE_DECODERS = 3;
const MAX_DECODE_WIDTH = 1280;
const MAX_DECODE_HEIGHT = 720;
const REVERSE_WINDOW_MAX_SECONDS = 0.5;

export function normalizeNativeDecoderRequest(input: NativeDecoderRequest): NormalizedRequest | null {
  if (!input || typeof input !== 'object') return null;
  if (typeof input.key !== 'string' || input.key.trim().length === 0 || input.key.length > 256) return null;
  if (typeof input.sourcePath !== 'string' || !input.sourcePath.trim() || input.sourcePath.length > 4096) return null;
  if (!isAbsolute(input.sourcePath)) return null;
  const sourceTime = Number(input.sourceTime);
  const fps = Number(input.fps);
  const playbackRate = Number(input.playbackRate);
  const maxWidth = input.maxWidth === undefined ? MAX_DECODE_WIDTH : Number(input.maxWidth);
  const maxHeight = input.maxHeight === undefined ? MAX_DECODE_HEIGHT : Number(input.maxHeight);
  if (!Number.isFinite(sourceTime) || sourceTime < 0 || sourceTime > 14_400) return null;
  if (!Number.isFinite(fps) || fps < 1 || fps > 120) return null;
  if (!Number.isFinite(playbackRate) || playbackRate <= 0 || playbackRate > 8) return null;
  if (!Number.isInteger(maxWidth) || maxWidth < 160 || maxWidth > MAX_DECODE_WIDTH ||
      !Number.isInteger(maxHeight) || maxHeight < 90 || maxHeight > MAX_DECODE_HEIGHT) return null;
  if (input.direction !== 1 && input.direction !== -1) return null;
  if (typeof input.playing !== 'boolean') return null;
  return {
    key: input.key.trim(),
    sourcePath: resolve(input.sourcePath),
    sourceTime,
    fps,
    playbackRate: Math.max(0.1, Math.min(8, playbackRate)),
    maxWidth,
    maxHeight,
    sharedMemoryAvailable: input.sharedMemoryAvailable === true && typeof SharedArrayBuffer !== 'undefined',
    direction: input.direction,
    playing: input.playing,
  };
}

export function parseRawVideoDimensions(stderr: string): { width: number; height: number } | null {
  const matches = [...stderr.matchAll(/Video:\s*rawvideo\b[^\r\n]*?\b(\d{2,5})x(\d{2,5})\b/gi)];
  const match = matches[matches.length - 1];
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!Number.isInteger(width) || !Number.isInteger(height) ||
      width < 2 || height < 2 ||
      width > MAX_DECODE_WIDTH || height > MAX_DECODE_HEIGHT) {
    return null;
  }
  return { width, height };
}

function buildVideoFilter(request: NormalizedRequest): string {
  const outputFps = request.fps / request.playbackRate;
  const filters = [
    'fps=fps=' + outputFps.toFixed(6) + ':round=near',
    "scale=w='min(" + request.maxWidth + ",iw)':h='min(" + request.maxHeight + ",ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
    'format=rgba',
  ];
  if (request.playing && request.direction === -1) filters.push('reverse');
  return filters.join(',');
}

export function buildNativeDecoderArgs(
  request: NormalizedRequest,
  segment?: { start: number; duration: number },
  hardwareDecodeArgs: string[] = [],
): string[] {
  const args = ['-hide_banner', '-loglevel', 'info', '-nostdin', ...hardwareDecodeArgs];
  if (request.playing && request.direction === 1) args.push('-readrate', request.playbackRate.toFixed(3));
  args.push('-ss', Math.max(0, segment?.start ?? request.sourceTime).toFixed(6));
  if (segment) args.push('-t', Math.max(0.001, segment.duration).toFixed(6));
  args.push(
    '-i', request.sourcePath,
    '-map', '0:v:0',
    '-an', '-sn', '-dn',
    '-vf', buildVideoFilter(request),
  );
  if (!request.playing) args.push('-frames:v', '1');
  args.push('-pix_fmt', 'rgba', '-vsync', '0', '-f', 'rawvideo', 'pipe:1');
  return args;
}

/**
 * A persistent per-clip session manager around FFmpeg's raw-frame pipe.
 * One outstanding IPC frame per session provides explicit back-pressure.
 */
export class NativeFrameDecoderManager {
  private readonly sessions = new Map<string, DecoderSession>();
  private readonly pendingRequests = new Map<string, NormalizedRequest>();
  private readonly pendingStarts = new Set<string>();

  constructor(
    private readonly ffmpegPath: () => string,
    private readonly emitFrame: (frame: NativeDecodedFrame) => void,
    private readonly getHardwareDecodeArgs: () => Promise<string[]> = async () => [],
  ) {}

  async sync(input: NativeDecoderRequest): Promise<boolean> {
    const request = normalizeNativeDecoderRequest(input);
    if (!request) return false;
    const existing = this.sessions.get(request.key);
    if (existing && !existing.stopped &&
        existing.request.sourcePath === request.sourcePath &&
        existing.request.playing === request.playing &&
        existing.request.direction === request.direction &&
        existing.request.fps === request.fps &&
        existing.request.maxWidth === request.maxWidth &&
        existing.request.maxHeight === request.maxHeight &&
        existing.request.sharedMemoryAvailable === request.sharedMemoryAvailable &&
        Math.abs(existing.request.playbackRate - request.playbackRate) < 0.05) {
      if (!request.playing && existing.stillFrameComplete &&
          Math.abs(existing.request.sourceTime - request.sourceTime) <= 0.5 / request.fps) return true;
      if (request.playing) {
        const driftLimit = Math.max(0.035, (request.playbackRate * 1.25) / request.fps);
        if (Math.abs(request.sourceTime - existing.nextFrameTime) <= driftLimit) return true;
      }
    }

    const hardwareDecodeArgs = await this.getHardwareDecodeArgs().catch(() => []);
    this.pendingRequests.set(request.key, request);
    if (this.pendingStarts.has(request.key)) return true;
    this.pendingStarts.add(request.key);
    try {
      while (true) {
        const nextRequest = this.pendingRequests.get(request.key);
        if (!nextRequest) return false;
        const file = await stat(nextRequest.sourcePath).catch(() => null);
        const latestRequest = this.pendingRequests.get(request.key);
        if (!latestRequest) return false;
        if (latestRequest !== nextRequest) continue;
        this.pendingRequests.delete(request.key);
        if (!file?.isFile()) return false;

        if (this.sessions.has(request.key)) this.stop(request.key);
        if (this.sessions.size >= MAX_ACTIVE_DECODERS) return false;
        const session: DecoderSession = {
          key: request.key,
          sessionId: randomUUID(),
          request: nextRequest,
          child: null,
          width: 0,
          height: 0,
          frameBytes: 0,
          frameBuffer: null,
          sharedFrameBuffer: null,
          frameOffset: 0,
          hardwareDecodeArgs,
          softwareFallbackUsed: false,
          pendingChunk: null,
          pendingOffset: 0,
          awaitingSequence: null,
          sequence: 0,
          nextFrameTime: nextRequest.sourceTime,
          segmentFrameCount: 0,
          stdoutEnded: false,
          stillFrameComplete: false,
          stopped: false,
          stderr: '',
          resumeTimer: null,
        };
        this.sessions.set(request.key, session);
        this.startSegment(session, nextRequest.sourceTime);
        return true;
      }
    } finally {
      this.pendingStarts.delete(request.key);
    }
  }

  ack(key: string, sessionId: string, sequence: number): void {
    const session = this.sessions.get(key);
    if (!session || session.stopped || session.sessionId !== sessionId ||
        session.awaitingSequence !== sequence) return;
    session.awaitingSequence = null;

    const continueReading = () => {
      session.resumeTimer = null;
      if (session.stopped) return;
      if (session.pendingChunk) {
        const chunk = session.pendingChunk;
        const offset = session.pendingOffset;
        session.pendingChunk = null;
        session.pendingOffset = 0;
        this.consumeChunk(session, chunk, offset);
        return;
      }
      if (session.stdoutEnded) {
        this.finishSegment(session);
        return;
      }
      session.child?.stdout?.resume();
    };

    if (session.request.playing) {
      session.resumeTimer = setTimeout(continueReading, Math.max(0, 1000 / session.request.fps));
    } else {
      continueReading();
    }
  }

  stop(key: string): void {
    this.pendingRequests.delete(key);
    const session = this.sessions.get(key);
    if (!session) return;
    session.stopped = true;
    if (session.resumeTimer) clearTimeout(session.resumeTimer);
    session.resumeTimer = null;
    session.pendingChunk = null;
    session.frameBuffer = null;
    session.sharedFrameBuffer = null;
    this.sessions.delete(key);
    try {
      if (session.child && !session.child.killed) session.child.kill();
    } catch {
      // The process may already have exited while its final pipe event is delivered.
    }
    session.child = null;
  }

  stopAll(): void {
    this.pendingRequests.clear();
    for (const key of [...this.sessions.keys()]) this.stop(key);
  }

  private startSegment(session: DecoderSession, endTime: number): void {
    if (session.stopped || this.sessions.get(session.key) !== session) return;
    const request = session.request;
    let segment: { start: number; duration: number } | undefined;
    if (request.playing && request.direction === -1) {
      const span = Math.min(REVERSE_WINDOW_MAX_SECONDS, Math.max(0.2, (12 * request.playbackRate) / request.fps));
      const start = Math.max(0, endTime - span);
      segment = { start, duration: Math.max(0.001, endTime - start) };
      session.nextFrameTime = endTime;
    } else {
      session.nextFrameTime = endTime;
    }

    session.width = 0;
    session.height = 0;
    session.frameBytes = 0;
    session.frameBuffer = null;
    session.frameOffset = 0;
    session.pendingChunk = null;
    session.pendingOffset = 0;
    session.stdoutEnded = false;
    session.segmentFrameCount = 0;
    session.stderr = '';

    let child: ChildProcess;
    try {
      const hardwareArgs = session.softwareFallbackUsed ? [] : session.hardwareDecodeArgs;
      child = spawn(this.ffmpegPath(), buildNativeDecoderArgs(request, segment, hardwareArgs), {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch {
      this.stop(session.key);
      return;
    }
    if (!child.stdout || !child.stderr) {
      this.stop(session.key);
      return;
    }
    session.child = child;
    child.stdout.on('data', (chunk: Buffer | string) => {
      if (session.stopped) return;
      this.consumeChunk(session, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    child.stdout.on('end', () => {
      if (session.stopped || this.sessions.get(session.key) !== session) return;
      session.stdoutEnded = true;
      if (session.awaitingSequence === null && !session.pendingChunk) this.finishSegment(session);
    });
    child.stdout.pause();
    child.stderr.on('data', (chunk: Buffer | string) => {
      if (session.stopped) return;
      session.stderr = (session.stderr + String(chunk)).slice(-24_000);
      if (!session.frameBuffer) {
        const dimensions = parseRawVideoDimensions(session.stderr);
        if (dimensions) {
          session.width = dimensions.width;
          session.height = dimensions.height;
          session.frameBytes = dimensions.width * dimensions.height * 4;
          if (request.sharedMemoryAvailable && typeof SharedArrayBuffer !== 'undefined') {
            if (!session.sharedFrameBuffer || session.sharedFrameBuffer.byteLength !== session.frameBytes) {
              session.sharedFrameBuffer = new SharedArrayBuffer(session.frameBytes);
            }
            session.frameBuffer = Buffer.from(session.sharedFrameBuffer);
          } else {
            session.sharedFrameBuffer = null;
            session.frameBuffer = Buffer.allocUnsafe(session.frameBytes);
          }
          child.stdout?.resume();
        }
      }
    });
    child.once('error', () => {
      if (this.sessions.get(session.key) === session) this.stop(session.key);
    });
  }

  private consumeChunk(session: DecoderSession, chunk: Buffer, initialOffset = 0): void {
    if (session.stopped || !session.frameBuffer || session.frameBytes <= 0) return;
    let offset = initialOffset;
    while (offset < chunk.length && session.awaitingSequence === null) {
      const needed = session.frameBytes - session.frameOffset;
      const copied = Math.min(needed, chunk.length - offset);
      chunk.copy(session.frameBuffer, session.frameOffset, offset, offset + copied);
      session.frameOffset += copied;
      offset += copied;
      if (session.frameOffset !== session.frameBytes) continue;

      session.frameOffset = 0;
      session.segmentFrameCount += 1;
      const sequence = ++session.sequence;
      const pts = session.nextFrameTime;
      if (session.request.playing) {
        session.nextFrameTime += session.request.direction *
          (session.request.playbackRate / session.request.fps);
      } else {
        session.stillFrameComplete = true;
      }
      session.awaitingSequence = sequence;
      const rgba = new Uint8Array(
        session.frameBuffer.buffer,
        session.frameBuffer.byteOffset,
        session.frameBytes,
      );
      session.child?.stdout?.pause();
      try {
        this.emitFrame({
          key: session.key,
          sessionId: session.sessionId,
          sequence,
          pts,
          width: session.width,
          height: session.height,
          rgba,
          sharedBuffer: session.sharedFrameBuffer ?? undefined,
        });
      } catch {
        this.stop(session.key);
        return;
      }
    }

    if (offset < chunk.length && session.awaitingSequence !== null) {
      session.pendingChunk = chunk;
      session.pendingOffset = offset;
      session.child?.stdout?.pause();
    }
  }

  private finishSegment(session: DecoderSession): void {
    if (session.stopped || this.sessions.get(session.key) !== session) return;
    session.child = null;
    if (session.segmentFrameCount === 0) {
      if (!session.softwareFallbackUsed && session.hardwareDecodeArgs.length > 0) {
        session.softwareFallbackUsed = true;
        this.startSegment(session, session.nextFrameTime);
        return;
      }
      this.stop(session.key);
      return;
    }
    if (!session.request.playing) return;
    if (session.request.direction === -1) {
      if (session.nextFrameTime <= 0) {
        this.stop(session.key);
        return;
      }
      this.startSegment(session, session.nextFrameTime);
      return;
    }
    this.stop(session.key);
  }
}
