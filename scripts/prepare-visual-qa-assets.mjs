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
    frames: [
      { frame: 'ordinary-footage.png', filter: 'scale=640:360:flags=lanczos', expectedWidth: 640, expectedHeight: 360 },
      { frame: 'ordinary-footage-1080p.png', filter: 'scale=1920:1080:flags=lanczos', expectedWidth: 1920, expectedHeight: 1080 },
    ],
    seek: '00:00:10',
    attribution: '(c) copyright 2008, Blender Foundation / www.bigbuckbunny.org — CC BY 3.0 (https://creativecommons.org/licenses/by/3.0/); 30-second 1080p/60fps test excerpt from bower-media-samples.',
  },
  {
    id: 'equirectangular-360',
    filename: 'Orion360_test_video_1920x960.mp4',
    url: 'https://raw.githubusercontent.com/FinweLtd/orion360-sdk-test-content/5aaaa09d996d5bcd5bd6d40f0854bc2e35122c10/set1/equi/Orion360_test_video_1920x960.mp4',
    frames: [
      { frame: 'equirectangular-360.png', filter: 'scale=1024:512:flags=lanczos', expectedWidth: 1024, expectedHeight: 512 },
      { frame: 'equirectangular-360-1920x960.png', filter: 'scale=1920:960:flags=lanczos', expectedWidth: 1920, expectedHeight: 960 },
    ],
    seek: '00:00:10',
    attribution: 'Orion360 equirectangular calibration test video by Finwe Ltd.; CC BY-ND 4.0 (https://creativecommons.org/licenses/by-nd/4.0/); original file redistributed unchanged.',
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

function extractFrames(source, videoPath) {
  return source.frames.map((frame) => {
    const output = resolve(mediaDir, frame.frame);
    const result = spawnSync(ffmpegPath, [
      '-hide_banner', '-loglevel', 'error',
      '-ss', source.seek,
      '-i', videoPath,
      '-frames:v', '1',
      '-vf', frame.filter,
      '-y', output,
    ], { encoding: 'utf8' });
    if (result.status !== 0) {
      throw new Error('FFmpeg failed to extract ' + source.id + ' frame ' + frame.frame + ':\\n' + (result.stderr || result.stdout || 'unknown error'));
    }
    return {
      id: source.id,
      frame: output,
      width: frame.expectedWidth,
      height: frame.expectedHeight,
      attribution: source.attribution,
    };
  });
}

const extracted = [];
const downloadedVideos = new Map();
for (const source of sources) {
  let video = downloadedVideos.get(source.url);
  if (!video) {
    video = await download(source);
    downloadedVideos.set(source.url, video);
  }
  extracted.push(...extractFrames(source, video));
}

const metadata = {
  createdAt: new Date().toISOString(),
  note: 'Downloaded only by the visual QA workflow. Test media is not included in Kinetix Editor builds.',
  frames: extracted,
};
await writeFile(resolve(mediaDir, 'sources.json'), JSON.stringify(metadata, null, 2));
process.stdout.write('Prepared ' + extracted.length + ' decoded source frames in ' + mediaDir + '\n');
