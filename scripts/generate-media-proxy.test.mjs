import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import ffmpegStatic from 'ffmpeg-static';
import { generateMediaProxy } from './generate-media-proxy.mjs';

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr?.on('data', (chunk) => { stderr = (stderr + String(chunk)).slice(-5000); });
    child.once('error', reject);
    child.once('close', (code) => code === 0 ? resolve() : reject(new Error('FFmpeg fixture failed: ' + stderr)));
  });
}

test('generates an MP4 video proxy and refuses to replace its source', async (t) => {
  if (!ffmpegStatic) {
    t.skip('Bundled FFmpeg is not available on this platform.');
    return;
  }
  const root = await mkdtemp(path.join(tmpdir(), 'kinetix-proxy-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const input = path.join(root, 'source.mp4');
  const output = path.join(root, 'proxy.mp4');
  await run(ffmpegStatic, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc=size=160x90:rate=10',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-t', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', input,
  ]);
  const before = await readFile(input);
  const result = await generateMediaProxy({ inputPath: input, outputPath: output, width: 96, height: 54, crf: 30 });
  assert.equal(result.outputPath, output);
  assert.ok((await stat(output)).size > 1024);
  assert.equal((await readFile(output)).subarray(4, 8).toString('ascii'), 'ftyp');
  assert.deepEqual(await readFile(input), before);
  await assert.rejects(
    () => generateMediaProxy({ inputPath: input, outputPath: output }),
    /already exists/
  );
  await assert.rejects(
    () => generateMediaProxy({ inputPath: input, outputPath: input }),
    /must not overwrite/
  );
});

test('rejects unsupported proxy dimensions before starting FFmpeg', async () => {
  await assert.rejects(
    () => generateMediaProxy({ inputPath: 'not-used.mp4', width: 32 }),
    /width must be an integer/
  );
});
