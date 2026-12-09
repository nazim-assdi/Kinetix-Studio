import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';
import { decodeAudioFileToFloat32Pcm } from './ffmpegAudioDecoder';

const ffmpegExecutable = String(ffmpegPath ?? '');

function runFfmpeg(args: string[]): Promise<void> {
  if (!ffmpegExecutable) throw new Error('ffmpeg-static did not provide a binary path.');
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegExecutable, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr?.on('data', (chunk) => { stderr = (stderr + String(chunk)).slice(-8000); });
    child.once('error', reject);
    child.once('close', (code) => code === 0 ? resolve() : reject(new Error(stderr || `FFmpeg exited with code ${code}.`)));
  });
}

test('FFmpeg fallback decodes a supported audio file to interleaved 48 kHz stereo PCM', async () => {
  if (!ffmpegExecutable) return;
  const directory = await mkdtemp(path.join(tmpdir(), 'kinetix-audio-decode-'));
  try {
    const sourcePath = path.join(directory, 'tone.wav');
    await runFfmpeg([
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.25:sample_rate=48000',
      '-ac', '1', '-c:a', 'pcm_s16le', sourcePath,
    ]);
    const decoded = await decodeAudioFileToFloat32Pcm(ffmpegExecutable, sourcePath);
    assert.ok(decoded);
    assert.equal(decoded.sampleRate, 48_000);
    assert.equal(decoded.channelCount, 2);
    assert.equal(decoded.samples.length, 24_000);
    assert.ok(decoded.samples.some((sample) => Math.abs(sample) > 0.01));
    assert.ok(decoded.samples.every(Number.isFinite));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('FFmpeg fallback reports silence for a valid video container without an audio stream', async () => {
  if (!ffmpegPath) return;
  const directory = await mkdtemp(path.join(tmpdir(), 'kinetix-audio-no-stream-'));
  try {
    const sourcePath = path.join(directory, 'silent-video.mp4');
    await runFfmpeg([
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'color=c=black:s=32x32:d=0.2:r=24',
      '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', sourcePath,
    ]);
    const decoded = await decodeAudioFileToFloat32Pcm(ffmpegPath, sourcePath);
    assert.equal(decoded, null);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
