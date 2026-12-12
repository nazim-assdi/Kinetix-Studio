import { spawn } from 'node:child_process';

const SAMPLE_RATE = 48_000;
const CHANNELS = 2;

export interface DecodedAudioPcm {
  sampleRate: typeof SAMPLE_RATE;
  channelCount: typeof CHANNELS;
  samples: Float32Array;
}

function hasNoAudioStreamDiagnostic(stderr: string): boolean {
  const message = stderr.toLowerCase();
  return message.includes('matches no streams') ||
    message.includes('does not contain any stream') ||
    message.includes('output file #0 does not contain any stream');
}

/**
 * Decode a local media file with the bundled FFmpeg instead of relying on
 * Chromium's decodeAudioData codec support. Output is interleaved stereo
 * Float32 PCM at the editor's 48 kHz project clock.
 *
 * Returns null only when the container has no audio stream. Codec/demux errors
 * are surfaced so the export cannot silently produce an incomplete mix.
 */
export async function decodeAudioFileToFloat32Pcm(
  ffmpegPath: string,
  sourcePath: string,
): Promise<DecodedAudioPcm | null> {
  if (!ffmpegPath || !sourcePath) throw new Error('A source file and FFmpeg executable are required.');

  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, [
      '-hide_banner',
      '-loglevel', 'error',
      '-nostdin',
      '-i', sourcePath,
      '-map', '0:a:0',
      '-vn',
      '-ac', String(CHANNELS),
      '-ar', String(SAMPLE_RATE),
      '-f', 'f32le',
      'pipe:1',
    ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });

    const stdout: Buffer[] = [];
    let stdoutBytes = 0;
    let stderr = '';
    let settled = false;
    const finishReject = (error: Error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    child.stdout?.on('data', (chunk: Buffer | Uint8Array) => {
      const buffer = Buffer.from(chunk);
      stdoutBytes += buffer.byteLength;
      stdout.push(buffer);
    });
    child.stderr?.on('data', (chunk: Buffer | Uint8Array) => {
      stderr = (stderr + Buffer.from(chunk).toString('utf8')).slice(-12_000);
    });
    child.once('error', (error) => finishReject(new Error('FFmpeg audio decoder could not start: ' + error.message)));
    child.once('close', (code, signal) => {
      if (settled) return;
      settled = true;
      if (code !== 0) {
        if (hasNoAudioStreamDiagnostic(stderr)) {
          resolve(null);
          return;
        }
        reject(new Error(stderr.trim() || `FFmpeg audio decode failed (exit ${code ?? signal ?? 'unknown'}).`));
        return;
      }
      if (stdoutBytes === 0) {
        resolve(null);
        return;
      }
      if (stdoutBytes % (CHANNELS * Float32Array.BYTES_PER_ELEMENT) !== 0) {
        reject(new Error('FFmpeg returned an incomplete stereo Float32 audio frame.'));
        return;
      }
      const bytes = Buffer.concat(stdout, stdoutBytes);
      const samples = new Float32Array(
        bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      );
      resolve({ sampleRate: SAMPLE_RATE, channelCount: CHANNELS, samples });
    });
  });
}


export interface DecodedAudioSegment { sampleRate: 16000; samples: Float32Array; }

/** Decode one short mono segment for local Whisper/VAD without loading the full soundtrack into RAM. */
export async function decodeAudioSegmentToMonoFloat32Pcm(
  ffmpegPath: string,
  sourcePath: string,
  startSeconds: number,
  durationSeconds: number,
): Promise<DecodedAudioSegment | null> {
  if (!ffmpegPath || !sourcePath) throw new Error('A source file and FFmpeg executable are required.');
  if (!Number.isFinite(startSeconds) || startSeconds < 0 || startSeconds > 14_400) throw new Error('The audio segment start time is invalid.');
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > 60) throw new Error('Speech decoding accepts segments up to 60 seconds.');

  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, [
      '-hide_banner', '-loglevel', 'error', '-nostdin',
      '-i', sourcePath, '-ss', startSeconds.toFixed(3), '-t', durationSeconds.toFixed(3),
      '-map', '0:a:0', '-vn', '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1',
    ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });

    const stdout: Buffer[] = [];
    let stdoutBytes = 0;
    let stderr = '';
    let settled = false;
    const finishReject = (error: Error) => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(error);
    };
    child.stdout?.on('data', (chunk: Buffer | Uint8Array) => {
      const buffer = Buffer.from(chunk);
      stdoutBytes += buffer.byteLength;
      if (stdoutBytes > 8 * 1024 * 1024) {
        finishReject(new Error('FFmpeg returned more than the allowed 60-second speech segment.'));
        return;
      }
      stdout.push(buffer);
    });
    child.stderr?.on('data', (chunk: Buffer | Uint8Array) => {
      stderr = (stderr + Buffer.from(chunk).toString('utf8')).slice(-12_000);
    });
    child.once('error', (error) => finishReject(new Error('FFmpeg speech decoder could not start: ' + error.message)));
    child.once('close', (code, signal) => {
      if (settled) return;
      settled = true;
      if (code !== 0) {
        if (hasNoAudioStreamDiagnostic(stderr)) { resolve(null); return; }
        reject(new Error(stderr.trim() || `FFmpeg speech decode failed (exit ${code ?? signal ?? 'unknown'}).`));
        return;
      }
      if (!stdoutBytes) { resolve(null); return; }
      if (stdoutBytes % Float32Array.BYTES_PER_ELEMENT !== 0) {
        reject(new Error('FFmpeg returned an incomplete Float32 speech frame.'));
        return;
      }
      const bytes = Buffer.concat(stdout, stdoutBytes);
      const samples = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      resolve({ sampleRate: 16000, samples });
    });
  });
}
