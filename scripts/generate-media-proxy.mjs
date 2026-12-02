#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import ffmpegStatic from 'ffmpeg-static';

function assertInteger(name, value, minimum, maximum) {
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(name + ' must be an integer from ' + minimum + ' to ' + maximum + '.');
  }
}

export async function generateMediaProxy({
  inputPath, outputPath, width = 960, height = 540, crf = 28,
  overwrite = false, ffmpegPath = ffmpegStatic, timeoutMs = 60 * 60 * 1000,
} = {}) {
  if (typeof inputPath !== 'string' || !inputPath.trim()) throw new TypeError('An input media path is required.');
  assertInteger('width', width, 64, 3840);
  assertInteger('height', height, 64, 2160);
  assertInteger('crf', crf, 16, 40);
  if (!ffmpegPath) throw new Error('The bundled FFmpeg executable is unavailable.');
  const source = path.resolve(inputPath);
  const sourceInfo = await stat(source).catch(() => null);
  if (!sourceInfo?.isFile() || sourceInfo.size <= 0) throw new Error('Input media does not exist or is empty.');
  const destination = path.resolve(outputPath || path.join(
    path.dirname(source), path.basename(source, path.extname(source)) + '.proxy.mp4'
  ));
  if (destination === source) throw new Error('Proxy output must not overwrite the source media.');
  const destinationInfo = await stat(destination).catch(() => null);
  if (destinationInfo && !overwrite) throw new Error('Proxy output already exists. Use --overwrite to replace it.');
  await mkdir(path.dirname(destination), { recursive: true });
  const temporary = destination + '.' + randomUUID() + '.tmp.mp4';
  const filter = 'scale=' + width + ':' + height + ':force_original_aspect_ratio=decrease:force_divisible_by=2';
  const args = [
    '-hide_banner', '-loglevel', 'error', '-y', '-i', source,
    '-map', '0:v:0', '-map', '0:a?', '-vf', filter,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf), '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '96k', '-map_metadata', '0',
    '-movflags', '+faststart', '-sn', '-dn', temporary,
  ];
  let stderr = '';
  let child;
  try {
    await new Promise((resolve, reject) => {
      child = spawn(ffmpegPath, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error('FFmpeg proxy generation exceeded the configured timeout.'));
      }, timeoutMs);
      child.stderr?.on('data', (chunk) => { stderr = (stderr + String(chunk)).slice(-12000); });
      child.once('error', (error) => { clearTimeout(timer); reject(error); });
      child.once('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error('FFmpeg proxy generation failed (' + String(code) + '): ' + stderr.slice(-5000)));
      });
    });
    const outputInfo = await stat(temporary);
    if (!outputInfo.isFile() || outputInfo.size < 1024) throw new Error('FFmpeg created an empty or incomplete proxy.');
    const bytes = await readFile(temporary);
    if (bytes.subarray(4, 8).toString('ascii') !== 'ftyp') throw new Error('Proxy output is not a valid MP4 container.');
    if (overwrite) await rm(destination, { force: true });
    await rename(temporary, destination);
    const finalInfo = await stat(destination);
    return { outputPath: destination, bytes: finalInfo.size, width, height, crf };
  } catch (error) {
    if (child && child.exitCode === null) child.kill('SIGKILL');
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function main(argv) {
  const args = argv.slice();
  const take = (flag, fallback) => {
    const index = args.indexOf(flag);
    if (index < 0) return fallback;
    const value = args[index + 1];
    if (!value || value.startsWith('--')) throw new Error('Missing value for ' + flag + '.');
    args.splice(index, 2);
    return value;
  };
  const has = (flag) => {
    const index = args.indexOf(flag);
    if (index < 0) return false;
    args.splice(index, 1);
    return true;
  };
  if (has('--help') || has('-h')) {
    process.stdout.write('Usage: npm run media:proxy -- --input source.mp4 [--output proxy.mp4] [--width 960] [--height 540] [--crf 28] [--overwrite]\n');
    return;
  }
  const positionalInput = args[0] && !args[0].startsWith('--') ? args.shift() : undefined;
  const inputPath = take('--input', positionalInput);
  const outputPath = take('--output', undefined);
  const width = Number(take('--width', '960'));
  const height = Number(take('--height', '540'));
  const crf = Number(take('--crf', '28'));
  const overwrite = has('--overwrite');
  if (args.length) throw new Error('Unknown arguments: ' + args.join(' '));
  const result = await generateMediaProxy({ inputPath, outputPath, width, height, crf, overwrite });
  process.stdout.write('Proxy created: ' + result.outputPath + ' (' + result.bytes + ' bytes)\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write('Media proxy error: ' + (error instanceof Error ? error.message : String(error)) + '\n');
    process.exitCode = 1;
  });
}
