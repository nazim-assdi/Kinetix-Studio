import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import ffmpegStatic from 'ffmpeg-static';

const ffmpegPath = process.env.FFMPEG_PATH || ffmpegStatic;
if (!ffmpegPath) {
  throw new Error('The bundled FFmpeg executable is unavailable for the offline media smoke test.');
}

function runFfmpeg(args, label) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`${label} timed out.`));
    }, 60_000);

    child.stderr.on('data', (chunk) => {
      if (stderr.length < 12_000) stderr += chunk.toString('utf8').slice(0, 12_000 - stderr.length);
    });
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`${label} failed (exit ${code ?? signal ?? 'unknown'}): ${stderr.trim()}`));
    });
  });
}

const root = await mkdtemp(path.join(os.tmpdir(), 'kinetix-offline-core-'));
const source = path.join(root, 'local-source.mp4');
const frame = path.join(root, 'decoded-frame.rgba');
const effectedFrame = path.join(root, 'effected-frame.rgba');
const audio = path.join(root, 'decoded-audio.f32le');
const effectedAudio = path.join(root, 'effected-audio.f32le');
const rendered = path.join(root, 'offline-render.mp4');
const expectedFrameBytes = 320 * 180 * 4;

try {
  // Generate a deterministic audiovisual source locally using FFmpeg's lavfi.
  // No URL, remote asset, network input or external service is involved.
  await runFfmpeg([
    '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=1',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1',
    '-map', '0:v:0', '-map', '1:a:0',
    '-c:v', 'mpeg4', '-q:v', '5', '-c:a', 'aac', '-shortest',
    source,
  ], 'Local sample generation');

  await runFfmpeg([
    '-ss', '0.5', '-i', source, '-map', '0:v:0', '-frames:v', '1',
    '-f', 'rawvideo', '-pix_fmt', 'rgba', frame,
  ], 'Local video frame decode');

  await runFfmpeg([
    '-i', source, '-map', '0:a:0', '-vn', '-ac', '2', '-ar', '48000',
    '-f', 'f32le', audio,
  ], 'Local audio decode');

  await runFfmpeg([
    '-i', source, '-map', '0:v:0', '-vf', 'eq=contrast=1.12:saturation=1.05',
    '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', effectedFrame,
  ], 'Local video effect');

  await runFfmpeg([
    '-i', source, '-map', '0:a:0', '-af', 'volume=0.5,highpass=f=40',
    '-ac', '2', '-ar', '48000', '-f', 'f32le', effectedAudio,
  ], 'Local audio effects');

  const frameInfo = await stat(frame);
  const effectedFrameInfo = await stat(effectedFrame);
  const audioInfo = await stat(audio);
  const effectedAudioInfo = await stat(effectedAudio);
  if (frameInfo.size !== expectedFrameBytes || effectedFrameInfo.size !== expectedFrameBytes) {
    throw new Error(`Decoded frame size mismatch: expected ${expectedFrameBytes} bytes.`);
  }
  if (audioInfo.size < 48_000 || effectedAudioInfo.size < 48_000) {
    throw new Error('Local audio decode/effects did not produce enough PCM samples.');
  }

  await runFfmpeg([
    '-f', 'rawvideo', '-pixel_format', 'rgba', '-video_size', '320x180',
    '-framerate', '24', '-i', effectedFrame,
    '-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', effectedAudio,
    '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', rendered,
  ], 'Local offline video/audio render');

  const result = await stat(rendered);
  if (result.size < 1024) throw new Error('Offline render output is unexpectedly small.');
  const signature = await readFile(rendered, { encoding: null });
  if (signature.toString('ascii', 4, 8) !== 'ftyp') {
    throw new Error('Offline render did not produce a valid MP4 container.');
  }

  console.info('Offline media smoke passed: local video decode, audio decode, video/audio effects and H.264/AAC render.');
} finally {
  await rm(root, { recursive: true, force: true });
}
