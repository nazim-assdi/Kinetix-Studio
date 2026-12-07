import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { unzipSync } from 'fflate';

const SOURCE_REPO = 'Barty-Bart/motion-graphics';
const SOURCE_COMMIT = '3d83d987d658601d8a1269eb691622bdcd427335';
const SOURCE_ARCHIVE = 'https://codeload.github.com/' + SOURCE_REPO + '/zip/' + SOURCE_COMMIT;
const USER_AGENT = 'Kinetix-Editor-CC0-Audio-Pack-Builder/1.0 (+https://github.com/nazim-assdi/Kinetix-Studio)';
const SMOKE = process.argv.includes('--smoke');
const runtimeRoot = resolve('public/audio/recorded-sfx');
const packRoot = resolve('dist-asset-packs/sfx-recorded');

const assert = (condition, message) => { if (!condition) throw new Error(message); };
const safePath = (value) => String(value).replace(/\\/g, '/').replace(/^\/+/, '').split('/')
  .filter((part) => part && part !== '.' && part !== '..')
  .map((part) => part.replace(/[^a-zA-Z0-9._-]+/g, '-'))
  .join('/');
const ensureDir = (path) => mkdir(path, { recursive: true });
const writeText = async (path, text) => {
  await ensureDir(dirname(path));
  await writeFile(path, text, 'utf8');
};

async function main() {
  const response = await fetch(SOURCE_ARCHIVE, { headers: { 'User-Agent': USER_AGENT, 'Accept': 'application/zip,application/octet-stream' } });
  if (!response.ok) throw new Error('CC0 SFX source archive returned HTTP ' + response.status);
  const archive = new Uint8Array(await response.arrayBuffer());
  assert(archive.length > 10000 && archive[0] === 0x50 && archive[1] === 0x4b,
    'CC0 SFX source archive is not a valid ZIP response.');
  const entries = unzipSync(archive);
  const manifestEntry = Object.entries(entries).find(([path]) =>
    path.endsWith('/skills/sound-effects/sfx/manifest.json')
  );
  const licenseEntry = Object.entries(entries).find(([path]) =>
    path.endsWith('/skills/sound-effects/LICENSES.md')
  );
  assert(manifestEntry, 'Pinned sound library did not contain its manifest.');
  assert(licenseEntry, 'Pinned sound library did not contain its CC0 license record.');
  const sourcePrefix = manifestEntry[0].slice(0, -'manifest.json'.length);
  const sourceManifest = JSON.parse(new TextDecoder().decode(manifestEntry[1]));
  const candidates = [
    ...(Array.isArray(sourceManifest.default_kit) ? sourceManifest.default_kit : []),
    ...(Array.isArray(sourceManifest.bundled) ? sourceManifest.bundled : []),
  ].filter((asset) => asset && asset.bundled !== false && asset.file && asset.license === 'CC0 1.0');
  const unique = new Map();
  for (const asset of candidates) unique.set(asset.file, asset);
  const assets = [...unique.values()];
  assert(assets.length === 109, 'Expected 109 CC0 bundled/default-kit audio files, found ' + assets.length + '.');
  const licenceText = new TextDecoder().decode(licenseEntry[1]);
  assert(licenceText.includes('Bundled sound effects') && licenceText.includes('CC0 1.0'),
    'Source licence file does not identify the sound assets as CC0.');
  for (const asset of assets) {
    const filePath = sourcePrefix + safePath(asset.file);
    assert(entries[filePath] && entries[filePath].length > 100,
      'Missing or invalid CC0 audio asset: ' + asset.file);
    assert(/^https:\/\//.test(asset.source_url || ''), 'Missing original source URL: ' + asset.file);
  }
  if (SMOKE) {
    process.stdout.write('Verified ' + assets.length + ' real CC0 OGG sound files with original source metadata.\n');
    return;
  }

  await rm(runtimeRoot, { recursive: true, force: true });
  await rm(packRoot, { recursive: true, force: true });
  await ensureDir(runtimeRoot);
  await ensureDir(packRoot);
  const manifest = {
    title: 'Kinetix Recorded Sound Effects - CC0 Library',
    version: 1,
    format: 'OGG Vorbis 48 kHz',
    total: assets.length,
    license: 'CC0-1.0',
    licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    sourceRepository: 'https://github.com/' + SOURCE_REPO,
    sourceCommit: SOURCE_COMMIT,
    assets: [],
  };

  for (const item of assets) {
    const relative = safePath(item.file);
    const sourcePath = sourcePrefix + item.file;
    const bytes = entries[sourcePath];
    const outputPath = join(runtimeRoot, relative);
    const bundlePath = join(packRoot, relative);
    await ensureDir(dirname(outputPath));
    await ensureDir(dirname(bundlePath));
    await writeFile(outputPath, bytes);
    await writeFile(bundlePath, bytes);
    const displayName = item.title || relative.split('/').pop()?.replace(/\.ogg$/i, '').replace(/[_-]+/g, ' ') || 'Sound Effect';
    const source = String(item.attribution || item.creator || 'CC0 contributor');
    manifest.assets.push({
      id: 'cc0-' + relative.replace(/\.ogg$/i, '').replace(/[^a-zA-Z0-9_-]+/g, '-').toLowerCase(),
      name: displayName,
      category: item.category || relative.split('/')[0] || 'SFX',
      vendor: 'CC0 Sound Library',
      source,
      sourceUrl: item.source_url,
      license: 'CC0-1.0',
      licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
      format: 'ogg',
      mimeType: 'audio/ogg',
      file: relative,
      durationSeconds: Number(item.duration_s) || null,
      note: item.note || '',
    });
  }

  await writeText(join(runtimeRoot, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  await writeText(join(packRoot, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  await writeText(join(runtimeRoot, 'LICENSES.md'), licenceText);
  await writeText(join(packRoot, 'LICENSES.md'), licenceText);
  const readme = [
    '# Kinetix Recorded CC0 Sound Effects',
    '',
    '- 109 actual OGG sound assets (not generated by the Kinetix synthesizer).',
    '- Includes Kenney and Freesound CC0 sounds across whoosh, click, impact, riser, pop, transition, glitch, typing, ambience and interface categories.',
    '- 48 kHz OGG Vorbis source files with a per-asset source URL, creator credit, category and CC0 licence in manifest.json.',
    '- CC0-1.0 permits commercial use, modification and redistribution.',
    '- Upstream repository: https://github.com/' + SOURCE_REPO,
    '- Pinned source commit: ' + SOURCE_COMMIT,
    '',
    'This pack excludes Mixkit runtime-only files because those terms do not permit redistribution as a standalone sound library.',
    '',
  ].join('\n');
  await writeText(join(runtimeRoot, 'README.md'), readme);
  await writeText(join(packRoot, 'README.md'), readme);
  process.stdout.write('Recorded CC0 SFX collection complete: ' + manifest.total + ' files.\n');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
