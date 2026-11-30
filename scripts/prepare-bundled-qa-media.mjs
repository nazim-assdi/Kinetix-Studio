import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const outputDir = resolve(process.env.KINETIX_BUNDLED_QA_MEDIA_DIR ?? 'qa-media');
await mkdir(outputDir, { recursive: true });

const assets = [
  {
    id: 'big-buck-bunny',
    filename: 'Big-Buck-Bunny-1080p-60fps-30s.mp4',
    url: 'https://raw.githubusercontent.com/bower-media-samples/big-buck-bunny-1080p-60fps-30s/c4c7ec6aa5d68944d32faa28f332f999c8866cbc/video.mp4',
    minimumBytes: 10_000_000,
    source: 'https://github.com/bower-media-samples/big-buck-bunny-1080p-60fps-30s',
    creator: 'Blender Foundation',
    license: 'Creative Commons Attribution 3.0 (CC BY 3.0)',
    licenseUrl: 'https://creativecommons.org/licenses/by/3.0/',
    attribution: '(c) copyright 2008, Blender Foundation / www.bigbuckbunny.org',
    details: '30-second 1080p/60fps test clip from the Big Buck Bunny open movie.',
  },
  {
    id: 'orion360-equirectangular',
    filename: 'Orion360-1920x960-equirectangular.mp4',
    url: 'https://raw.githubusercontent.com/FinweLtd/orion360-sdk-test-content/5aaaa09d996d5bcd5bd6d40f0854bc2e35122c10/set1/equi/Orion360_test_video_1920x960.mp4',
    minimumBytes: 4_000_000,
    source: 'https://github.com/FinweLtd/orion360-sdk-test-content',
    creator: 'Finwe Ltd.',
    license: 'Creative Commons Attribution-NoDerivatives 4.0 International (CC BY-ND 4.0)',
    licenseUrl: 'https://creativecommons.org/licenses/by-nd/4.0/',
    attribution: 'Orion360 test content by Finwe Ltd.',
    details: '1920x960 (2:1) equirectangular MP4 calibration video; bundled without alteration.',
  },
];

async function loadOrDownload(asset) {
  const destination = resolve(outputDir, asset.filename);
  let bytes = null;
  try {
    const info = await stat(destination);
    if (info.size >= asset.minimumBytes) bytes = await readFile(destination);
  } catch {
    // Missing file: download it below.
  }

  if (!bytes || bytes.byteLength < asset.minimumBytes || bytes.toString('ascii', 4, 8) !== 'ftyp') {
    process.stdout.write('Downloading QA source: ' + asset.id + '\n');
    const response = await fetch(asset.url, {
      redirect: 'follow',
      headers: { 'user-agent': 'Kinetix-Editor-QA-Media/1.0' },
      signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok) throw new Error('Could not download ' + asset.id + ': HTTP ' + response.status);
    bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.byteLength < asset.minimumBytes) {
      throw new Error(asset.id + ' download is unexpectedly small (' + bytes.byteLength + ' bytes).');
    }
    if (bytes.toString('ascii', 4, 8) !== 'ftyp') throw new Error(asset.id + ' did not return a valid MP4 file.');
    const temporaryPath = destination + '.download';
    await writeFile(temporaryPath, bytes);
    await rename(temporaryPath, destination);
  } else {
    process.stdout.write('Using cached QA source: ' + asset.id + '\n');
  }

  return {
    ...asset,
    path: asset.filename,
    bytes: bytes.byteLength,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

const packagedAssets = [];
for (const asset of assets) packagedAssets.push(await loadOrDownload(asset));

const manifest = {
  purpose: 'Bundled offline QA sample footage for Kinetix Editor.',
  mediaDirectory: 'resources/qa-media',
  assets: packagedAssets,
};
await writeFile(resolve(outputDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

const attribution = [
  '# Kinetix Editor — bundled QA media',
  '',
  'These files are included with the Windows installer under resources/qa-media/ for offline playback, render, color, timeline, and 360-degree projection QA.',
  '',
  '## Big Buck Bunny',
  '',
  '- Creator: Blender Foundation',
  '- Credit: (c) copyright 2008, Blender Foundation / www.bigbuckbunny.org',
  '- Source project: https://peach.blender.org/',
  '- Sample clip: https://github.com/bower-media-samples/big-buck-bunny-1080p-60fps-30s',
  '- License: CC BY 3.0 — https://creativecommons.org/licenses/by/3.0/',
  '- Included media: 30-second 1080p/60fps test clip.',
  '',
  '## Orion360 equirectangular calibration video',
  '',
  '- Creator: Finwe Ltd.',
  '- Credit: Orion360 test content by Finwe Ltd.',
  '- Source: https://github.com/FinweLtd/orion360-sdk-test-content',
  '- License: CC BY-ND 4.0 — https://creativecommons.org/licenses/by-nd/4.0/',
  '- Included media: 1920x960 (2:1), 30 fps equirectangular MP4.',
  '- The Orion360 file is redistributed unchanged in accordance with the NoDerivatives condition.',
  '',
  'The sample footage is provided for QA and demonstration. Kinetix Editor is not affiliated with or endorsed by Blender Foundation or Finwe Ltd.',
  '',
].join('\n');
await writeFile(resolve(outputDir, 'ATTRIBUTION.md'), attribution);

for (const asset of packagedAssets) {
  process.stdout.write(
    'Ready ' + asset.filename + ': ' +
    (asset.bytes / 1024 / 1024).toFixed(2) + ' MiB; SHA-256 ' + asset.sha256 + '\n'
  );
}
process.stdout.write('Bundled QA footage prepared in ' + outputDir + '\n');
