import { mkdir, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import ffmpegPath from 'ffmpeg-static';

const mediaDir = resolve(process.env.KINETIX_QA_MEDIA_DIR ?? 'artifacts/visual-qa-media');
await mkdir(mediaDir, { recursive: true });

if (!ffmpegPath) throw new Error('ffmpeg-static did not provide an executable path.');

const sources = [
  {
    id: 'ordinary-footage',
    filename: 'big-buck-bunny-1080p-60fps-30s.mp4',
    url: 'https://raw.githubusercontent.com/bower-media-samples/big-buck-bunny-1080p-60fps-30s/master/video.mp4',
    frame: 'ordinary-footage.png',
    seek: '00:00:10',
    filter: 'scale=640:360:flags=lanczos',
    expectedWidth: 640,
    expectedHeight: 360,
    attribution: '(c) copyright 2008, Blender Foundation / www.bigbuckbunny.org — Creative Commons Attribution 3.0',
  },
  {
    id: 'equirectangular-360',
    filename: 'Orion360_test_video_1024x512.mp4',
    url: 'https://raw.githubusercontent.com/sudotman/360testcontent/main/set1/equi/Orion360_test_video_1024x512.mp4',
    frame: 'equirectangular-360.png',
    seek: '00:00:10',
    filter: 'scale=1024:512:flags=lanczos',
    expectedWidth: 1024,
    expectedHeight: 512,
    attribution: 'Orion360 equirectangular calibration test content from sudotman/360testcontent; used only as a CI test fixture',
  },
];

async function download(source) {
  const response = await fetch(source.url, { redirect: 'follow' });
  if (!response.ok) throw new Error('Could not download ' + source.id + ': HTTP ' + response.status);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength < 100_000) throw new Error(source.id + ' download is unexpectedly small (' + bytes.byteLength + ' bytes).');
  const path = resolve(mediaDir, source.filename);
  await writeFile(path, bytes);
  process.stdout.write('Downloaded ' + source.id + ': ' + (bytes.byteLength / 1024 / 1024).toFixed(2) + ' MiB\n');
  return path;
}

function extractFrame(source, videoPath) {
  const output = resolve(mediaDir, source.frame);
  const result = spawnSync(ffmpegPath, [
    '-hide_banner', '-loglevel', 'error',
    '-ss', source.seek,
    '-i', videoPath,
    '-frames:v', '1',
    '-vf', source.filter,
    '-y', output,
  ], { encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error('FFmpeg failed to extract ' + source.id + ' frame:\n' + (result.stderr || result.stdout || 'unknown error'));
  }
  return {
    id: source.id,
    frame: output,
    width: source.expectedWidth,
    height: source.expectedHeight,
    attribution: source.attribution,
  };
}

const extracted = [];
for (const source of sources) {
  const video = await download(source);
  extracted.push(extractFrame(source, video));
}

const metadata = {
  createdAt: new Date().toISOString(),
  note: 'Downloaded only by the visual QA workflow. Test media is not included in Kinetix Editor builds.',
  frames: extracted,
};
await writeFile(resolve(mediaDir, 'sources.json'), JSON.stringify(metadata, null, 2));
process.stdout.write('Prepared ' + extracted.length + ' decoded source frames in ' + mediaDir + '\n');
