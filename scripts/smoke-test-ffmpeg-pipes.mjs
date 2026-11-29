import { spawn } from 'node:child_process';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';

if (!ffmpegPath) throw new Error('ffmpeg-static did not provide a binary path.');

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr?.on('data', (chunk) => { stderr = (stderr + String(chunk)).slice(-8000); });
    child.once('error', reject);
    child.once('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr || `FFmpeg exited with code ${code}.`));
    });
  });
}

function writeFrame(stream, frame) {
  return new Promise((resolve, reject) => {
    if (!stream || stream.destroyed || !stream.writable) {
      reject(new Error('FFmpeg video input pipe is not writable.'));
      return;
    }
    stream.write(frame, (error) => error ? reject(error) : resolve());
  });
}

const directory = await mkdtemp(path.join(tmpdir(), 'kinetix-ffmpeg-smoke-'));
const outputPath = path.join(directory, 'pipe-smoke.mp4');
const audioPath = path.join(directory, 'audio.f32le');
try {
  const width = 320;
  const height = 240;
  const fps = 24;
  // Same staged PCM file approach as the app: no simultaneous live audio pipe.
  await writeFile(audioPath, Buffer.alloc(48_000 * 2 * 4));
  const args = [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'rawvideo', '-pixel_format', 'rgba',
    '-video_size', `${width}x${height}`, '-framerate', String(fps), '-i', 'pipe:0',
    '-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', audioPath,
    '-map', '0:v:0', '-map', '1:a:0',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '22',
    '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-tag:v', 'avc1',
    '-c:a', 'aac', '-b:a', '128k', '-af', 'apad', '-t', '1',
    '-movflags', '+faststart', outputPath,
  ];
  const child = spawn(ffmpegPath, args, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr?.on('data', (chunk) => { stderr = (stderr + String(chunk)).slice(-8000); });
  const finished = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => code === 0 ? resolve() : reject(new Error(stderr || `FFmpeg exit code ${code}.`)));
  });

  const frame = Buffer.alloc(width * height * 4);
  for (let offset = 3; offset < frame.length; offset += 4) frame[offset] = 255;
  for (let index = 0; index < fps; index++) await writeFrame(child.stdin, frame);
  child.stdin.end();
  await finished;

  const file = await stat(outputPath);
  if (file.size < 512) throw new Error(`Smoke-test MP4 is unexpectedly small (${file.size} bytes).`);
  await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-i', outputPath, '-f', 'null', '-']);
  console.log(`FFmpeg H.264/AAC smoke test passed: MP4 mux + decode, ${file.size} bytes.`);
} finally {
  await rm(directory, { recursive: true, force: true });
}
