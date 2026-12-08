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


async function decodeFirstFrame(outputPath, width, height) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, [
      '-hide_banner', '-loglevel', 'error', '-i', outputPath,
      '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1',
    ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = [];
    let stderr = '';
    child.stdout?.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
    child.stderr?.on('data', (chunk) => { stderr = (stderr + String(chunk)).slice(-4000); });
    child.once('error', reject);
    child.once('close', (code) => {
      if (code === 0) resolve(Buffer.concat(chunks));
      else reject(new Error(stderr || `Could not decode a frame from ${path.basename(outputPath)}.`));
    });
  });
}

async function encodeAndDecode({
  label, extension, videoArgs, audioArgs, containerArgs = [],
  inputPixelFormat = 'rgba', inputColorArgs = [], outputColorArgs = [],
}, directory, audioPath) {
  const safeName = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const outputPath = path.join(directory, `smoke-${safeName}.${extension}`);
  const width = 320;
  const height = 240;
  const fps = 24;
  const bytesPerPixel = inputPixelFormat === 'rgba64le' ? 8 : 4;
  const args = [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'rawvideo', '-pixel_format', inputPixelFormat,
    ...inputColorArgs,
    '-video_size', `${width}x${height}`, '-framerate', String(fps), '-i', 'pipe:0',
    '-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', audioPath,
    '-map', '0:v:0', '-map', '1:a:0',
    ...videoArgs,
    ...outputColorArgs,
    ...audioArgs,
    '-ar', '48000', '-af', 'apad', '-t', '1',
    ...containerArgs,
    outputPath,
  ];
  const child = spawn(ffmpegPath, args, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr?.on('data', (chunk) => { stderr = (stderr + String(chunk)).slice(-8000); });
  // A failing encoder may close stdin before the test has finished writing frames.
  // Observe the stream error and await the process diagnostic instead of crashing
  // with an unhandled "write EOF" event.
  child.stdin?.on('error', () => {});
  const finished = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => code === 0 ? resolve() : reject(new Error(`${label} encode failed: ${stderr || `FFmpeg exit code ${code}.`}`)));
  });

  const frame = Buffer.alloc(width * height * bytesPerPixel);
  if (inputPixelFormat === 'rgba64le') {
    for (let offset = 0; offset < frame.length; offset += 8) {
      frame.writeUInt16LE(36000, offset);
      frame.writeUInt16LE(30000, offset + 2);
      frame.writeUInt16LE(24000, offset + 4);
      frame.writeUInt16LE(65535, offset + 6);
    }
  } else {
    for (let offset = 0; offset < frame.length; offset += 4) {
      frame[offset] = (offset / 4) % 251;
      frame[offset + 1] = 90;
      frame[offset + 2] = 170;
      frame[offset + 3] = 255;
    }
  }
  try {
    for (let index = 0; index < fps; index++) await writeFrame(child.stdin, frame);
    child.stdin.end();
    await finished;
  } catch (error) {
    // Prefer the FFmpeg stderr diagnostic when it exited early and caused EPIPE/EOF.
    try {
      await finished;
    } catch (ffmpegError) {
      throw ffmpegError;
    }
    throw error;
  }

  const file = await stat(outputPath);
  if (file.size < 512) throw new Error(`${label} output is unexpectedly small (${file.size} bytes).`);
  await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-i', outputPath, '-f', 'null', '-']);
  const decodedFrame = await decodeFirstFrame(outputPath, width, height);
  const expectedBytes = width * height * 4;
  if (decodedFrame.length !== expectedBytes) {
    throw new Error(`${label} decoded frame has ${decodedFrame.length} bytes; expected ${expectedBytes}.`);
  }
  let nonBlackPixels = 0;
  for (let offset = 0; offset < decodedFrame.length; offset += 4) {
    if (decodedFrame[offset] + decodedFrame[offset + 1] + decodedFrame[offset + 2] > 30) nonBlackPixels++;
  }
  if (nonBlackPixels < width * height * 0.95) {
    throw new Error(`${label} decoded output is black or unexpectedly empty (${nonBlackPixels}/${width * height} non-black pixels).`);
  }
  console.log(`FFmpeg ${label} encode + decoded-pixel verification passed: ${file.size} bytes.`);
}

async function smokeUhd4k(directory, audioPath) {
  const width = 3840;
  const height = 2160;
  const fps = 24;
  const frameBytes = width * height * 4;
  // A single opaque blue-green UHD frame exercises the 33 MB raw input packet.
  const frame = Buffer.allocUnsafe(frameBytes);
  for (let offset = 0; offset < frameBytes; offset += 4) {
    frame[offset] = 32;
    frame[offset + 1] = 142;
    frame[offset + 2] = 196;
    frame[offset + 3] = 255;
  }
  const outputPath = path.join(directory, 'smoke-uhd-4k.mp4');
  const child = spawn(ffmpegPath, [
    '-hide_banner', '-loglevel', 'error', '-y',
    // Four UHD packets cap queued raw-video memory near 128 MiB.
    '-thread_queue_size', '4',
    '-f', 'rawvideo', '-pixel_format', 'rgba',
    '-video_size', width + 'x' + height, '-framerate', String(fps), '-i', 'pipe:0',
    '-thread_queue_size', '64',
    '-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', audioPath,
    '-map', '0:v:0', '-map', '1:a:0',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '22',
    '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-tag:v', 'avc1',
    '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-af', 'apad',
    '-frames:v', '1', '-movflags', '+faststart',
    outputPath,
  ], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr?.on('data', (chunk) => { stderr = (stderr + String(chunk)).slice(-8000); });
  child.stdin?.on('error', () => {});
  const finished = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => code === 0 ? resolve() : reject(new Error(stderr || '4K FFmpeg encode failed with exit code ' + code + '.')));
  });
  try {
    await writeFrame(child.stdin, frame);
    child.stdin.end();
    await finished;
  } catch (error) {
    try { await finished; } catch (ffmpegError) { throw ffmpegError; }
    throw error;
  }

  const file = await stat(outputPath);
  if (file.size < 512) throw new Error('4K FFmpeg output is unexpectedly small (' + file.size + ' bytes).');
  const decodedFrame = await decodeFirstFrame(outputPath, width, height);
  if (decodedFrame.length !== frameBytes) {
    throw new Error('4K decoded frame has ' + decodedFrame.length + ' bytes; expected ' + frameBytes + '.');
  }
  let nonBlackPixels = 0;
  for (let offset = 0; offset < decodedFrame.length; offset += 4) {
    if (decodedFrame[offset] + decodedFrame[offset + 1] + decodedFrame[offset + 2] > 30) nonBlackPixels++;
  }
  if (nonBlackPixels < width * height * 0.95) {
    throw new Error('4K decoded output is black or unexpectedly empty (' + nonBlackPixels + '/' + width * height + ' non-black pixels).');
  }
  console.log('FFmpeg 3840x2160 H.264 encode + decoded-pixel verification passed: ' + file.size + ' bytes.');
}

const directory = await mkdtemp(path.join(tmpdir(), 'kinetix-ffmpeg-smoke-'));
const audioPath = path.join(directory, 'audio.f32le');
try {
  // Same staged PCM file approach as the app: no simultaneous live audio pipe.
  await writeFile(audioPath, Buffer.alloc(48_000 * 2 * 4));
  const tests = [
    {
      label: 'H.264 / AAC',
      extension: 'mp4',
      videoArgs: ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '22', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-tag:v', 'avc1'],
      audioArgs: ['-c:a', 'aac', '-b:a', '128k'],
      containerArgs: ['-movflags', '+faststart'],
    },
    {
      label: 'ProRes 422',
      extension: 'mov',
      videoArgs: ['-c:v', 'prores_ks', '-profile:v', '2', '-pix_fmt', 'yuv422p10le', '-vendor', 'apl0', '-tag:v', 'apcn'],
      audioArgs: ['-c:a', 'pcm_s24le'],
      containerArgs: ['-movflags', '+faststart'],
    },
    {
      label: 'ProRes 422 HQ',
      extension: 'mov',
      videoArgs: ['-c:v', 'prores_ks', '-profile:v', '3', '-pix_fmt', 'yuv422p10le', '-vendor', 'apl0', '-tag:v', 'apch'],
      audioArgs: ['-c:a', 'pcm_s24le'],
      containerArgs: ['-movflags', '+faststart'],
    },
    {
      label: 'PQ / Rec.2020 ProRes 422 HQ 10-bit',
      extension: 'mov',
      inputPixelFormat: 'rgba64le',
      // RGB inputs have no YUV matrix coefficients: set range, primaries and transfer only.
      inputColorArgs: [
        '-color_range', 'pc', '-color_primaries', 'bt2020', '-color_trc', 'smpte2084',
      ],
      videoArgs: ['-c:v', 'prores_ks', '-profile:v', '3', '-pix_fmt', 'yuv422p10le', '-vendor', 'apl0', '-tag:v', 'apch'],
      outputColorArgs: [
        '-color_primaries', 'bt2020', '-color_trc', 'smpte2084',
        '-colorspace', 'bt2020nc', '-color_range', 'tv',
        '-movflags', '+faststart+write_colr',
      ],
      audioArgs: ['-c:a', 'pcm_s24le'],
    },
    {
      label: 'ProRes 4444 + alpha',
      extension: 'mov',
      videoArgs: ['-c:v', 'prores_ks', '-profile:v', '4', '-pix_fmt', 'yuva444p10le', '-vendor', 'apl0', '-tag:v', 'ap4h'],
      audioArgs: ['-c:a', 'pcm_s24le'],
      containerArgs: ['-movflags', '+faststart'],
    },
    {
      label: 'DNxHR HQ',
      extension: 'mov',
      videoArgs: ['-c:v', 'dnxhd', '-profile:v', 'dnxhr_hq', '-pix_fmt', 'yuv422p'],
      audioArgs: ['-c:a', 'pcm_s24le'],
      containerArgs: ['-movflags', '+faststart'],
    },
    {
      label: 'DNxHR HQX 10-bit',
      extension: 'mov',
      videoArgs: ['-c:v', 'dnxhd', '-profile:v', 'dnxhr_hqx', '-pix_fmt', 'yuv422p10le'],
      audioArgs: ['-c:a', 'pcm_s24le'],
      containerArgs: ['-movflags', '+faststart'],
    },
    {
      label: 'DNxHR 444',
      extension: 'mov',
      videoArgs: ['-c:v', 'dnxhd', '-profile:v', 'dnxhr_444', '-pix_fmt', 'yuv444p10le'],
      audioArgs: ['-c:a', 'pcm_s24le'],
      containerArgs: ['-movflags', '+faststart'],
    },
    {
      label: 'FFV1 lossless',
      extension: 'mkv',
      videoArgs: ['-c:v', 'ffv1', '-level', '3', '-coder', '1', '-context', '1', '-g', '1', '-slicecrc', '1', '-pix_fmt', 'bgra'],
      audioArgs: ['-c:a', 'pcm_s24le'],
    },
  ];
  for (const test of tests) await encodeAndDecode(test, directory, audioPath);
  await smokeUhd4k(directory, audioPath);
} finally {
  await rm(directory, { recursive: true, force: true });
}
