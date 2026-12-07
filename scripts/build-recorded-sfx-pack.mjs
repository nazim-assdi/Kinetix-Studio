import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { unzipSync } from 'fflate';

const PACKS = [
  { id: 'ui-audio', name: 'UI Audio', url: 'https://kenney.nl/media/pages/assets/ui-audio/490d233f68-1677590494/kenney_ui-audio.zip', page: 'https://kenney.nl/assets/ui-audio', expectedCount: 50, tags: ['ui', 'click', 'hover', 'confirm', 'interface'] },
  { id: 'interface-sounds', name: 'Interface Sounds', url: 'https://kenney.nl/media/pages/assets/interface-sounds/fa43c1dd4d-1677589452/kenney_interface-sounds.zip', page: 'https://kenney.nl/assets/interface-sounds', expectedCount: 100, tags: ['ui', 'interface', 'button', 'notification'] },
  { id: 'impact-sounds', name: 'Impact Sounds', url: 'https://kenney.nl/media/pages/assets/impact-sounds/87b4ddecda-1677589768/kenney_impact-sounds.zip', page: 'https://kenney.nl/assets/impact-sounds', expectedCount: 130, tags: ['impact', 'hit', 'collision', 'foley'] },
  { id: 'sci-fi-sounds', name: 'Sci-Fi Sounds', url: 'https://kenney.nl/media/pages/assets/sci-fi-sounds/6b296f9ecf-1677589334/kenney_sci-fi-sounds.zip', page: 'https://kenney.nl/assets/sci-fi-sounds', expectedCount: 70, tags: ['sci-fi', 'laser', 'energy', 'technology'] },
  { id: 'digital-audio', name: 'Digital Audio', url: 'https://kenney.nl/media/pages/assets/digital-audio/216eac4753-1677590265/kenney_digital-audio.zip', page: 'https://kenney.nl/assets/digital-audio', expectedCount: 60, tags: ['digital', 'arcade', 'power-up', 'synth'] },
];

const args = process.argv.slice(2);
const smoke = args.includes('--smoke');
const runtimeRoot = resolve('public/audio/recorded-sfx');
const packRoot = resolve('dist-asset-packs/sfx-recorded');
const userAgent = 'Kinetix-Editor-Recorded-SFX-Builder/1.0 (+https://github.com/nazim-assdi/Kinetix-Studio)';
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const safeName = (name) => String(name).normalize('NFKD').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();
const ensureDir = (path) => mkdir(path, { recursive: true });
const writeText = async (path, text) => { await ensureDir(dirname(path)); await writeFile(path, text, 'utf8'); };

async function main() {
  assert(PACKS.length === 5, 'Expected five CC0 Kenney source packs.');
  const expectedTotal = PACKS.reduce((sum, pack) => sum + pack.expectedCount, 0);
  assert(expectedTotal === 410, 'Expected 410 source OGG files.');
  for (const pack of PACKS) {
    const url = new URL(pack.url);
    assert(url.protocol === 'https:' && url.hostname === 'kenney.nl', 'Unexpected upstream SFX host.');
  }
  if (smoke) {
    process.stdout.write('Recorded SFX source manifest validated: 5 official Kenney CC0 packs, 410 expected OGG files.\n');
    return;
  }

  await rm(runtimeRoot, { recursive: true, force: true });
  await rm(packRoot, { recursive: true, force: true });
  await ensureDir(runtimeRoot);
  await ensureDir(packRoot);

  const manifest = {
    title: 'Kinetix Recorded Sound Effects - Kenney CC0',
    version: 1,
    format: 'OGG Vorbis',
    total: 0,
    license: 'CC0-1.0',
    licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    attribution: 'Kenney (CC0)',
    assets: [],
    sourcePacks: PACKS.map(({ id, name, page, expectedCount }) => ({ id, name, page, expectedCount, license: 'CC0-1.0' })),
  };

  for (const pack of PACKS) {
    process.stdout.write('Downloading Kenney ' + pack.name + '...\n');
    const response = await fetch(pack.url, { headers: { 'User-Agent': userAgent } });
    if (!response.ok) throw new Error('Kenney download failed for ' + pack.id + ': HTTP ' + response.status);
    const archive = new Uint8Array(await response.arrayBuffer());
    assert(archive.length > 1000, 'Kenney archive was unexpectedly small: ' + pack.id);
    const entries = unzipSync(archive);
    const files = Object.entries(entries).filter(([path, data]) =>
      data.length > 0 &&
      path.toLowerCase().endsWith('.ogg') &&
      !path.startsWith('__MACOSX/') &&
      !path.split('/').some((part) => part.startsWith('._'))
    );
    assert(files.length >= Math.floor(pack.expectedCount * 0.8),
      'Expected at least ' + Math.floor(pack.expectedCount * 0.8) + ' OGG files from ' + pack.id + ', got ' + files.length);

    const packDirectory = join(runtimeRoot, pack.id);
    await ensureDir(packDirectory);
    const bundleDirectory = join(packRoot, pack.id);
    await ensureDir(bundleDirectory);
    let packCount = 0;

    for (const [archivePath, data] of files) {
      const basename = archivePath.split('/').pop() || 'sound.ogg';
      const filename = safeName(basename);
      const relativePath = pack.id + '/' + filename;
      if (manifest.assets.some((asset) => asset.file === relativePath)) continue;
      await writeFile(join(packDirectory, filename), data);
      await writeFile(join(bundleDirectory, filename), data);
      const displayName = basename.replace(/\.ogg$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
      manifest.assets.push({
        id: 'kenney-' + pack.id + '-' + safeName(filename.replace(/\.ogg$/i, '')),
        name: displayName || pack.name,
        category: pack.name,
        vendor: 'Kenney · CC0',
        source: 'Kenney',
        sourcePack: pack.id,
        sourceUrl: pack.page,
        license: 'CC0-1.0',
        licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
        format: 'ogg',
        mimeType: 'audio/ogg',
        tags: pack.tags,
        file: relativePath,
        durationSeconds: null,
      });
      packCount++;
    }

    const licenseEntry = Object.entries(entries).find(([path]) => /(^|\/)license\.txt$/i.test(path));
    const licenseText = licenseEntry
      ? new TextDecoder().decode(licenseEntry[1])
      : 'This Kenney audio pack is published as CC0 on its official asset page: ' + pack.page;
    await writeText(join(packDirectory, 'LICENSE.txt'), licenseText);
    await writeText(join(bundleDirectory, 'LICENSE.txt'), licenseText);
    process.stdout.write('Imported ' + packCount + ' OGG files from ' + pack.name + '.\n');
  }

  assert(manifest.assets.length >= 350, 'Recorded SFX import is incomplete: ' + manifest.assets.length + ' files.');
  manifest.total = manifest.assets.length;
  const json = JSON.stringify(manifest, null, 2) + '\n';
  await writeText(join(runtimeRoot, 'manifest.json'), json);
  await writeText(join(packRoot, 'manifest.json'), json);
  const notice = [
    '# Kinetix Recorded SFX Pack',
    '',
    '- ' + manifest.total + ' original OGG sound files imported from five official Kenney audio packs.',
    '- License: CC0-1.0 (public-domain dedication); files may be used commercially and redistributed.',
    '- Files are included as OGG Vorbis, without procedural resynthesis.',
    '- manifest.json records the original Kenney pack, source page, filename, category and license for every sound.',
    '',
    ...PACKS.map((pack) => '- ' + pack.name + ': ' + pack.page),
    '',
    'The individual source pack pages and their included License.txt notices govern provenance. Do not imply that Kenney endorses Kinetix.',
    '',
  ].join('\n');
  await writeText(join(runtimeRoot, 'README.md'), notice);
  await writeText(join(packRoot, 'README.md'), notice);
  process.stdout.write('Recorded SFX collection complete: ' + manifest.total + ' CC0 OGG files.\n');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
