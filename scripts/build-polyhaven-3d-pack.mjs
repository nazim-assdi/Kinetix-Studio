import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, basename } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { KHRONOS_EXTENSIONS } from '@gltf-transform/extensions';
import { unzipSync } from 'fflate';

const API = 'https://api.polyhaven.com';
const USER_AGENT = 'Kinetix-Editor-PolyHaven-Asset-Builder/1.0 (+https://github.com/nazim-assdi/Kinetix-Studio)';
const LIMIT = Number(process.env.POLYHAVEN_MODEL_LIMIT || 500);
const RESOLUTION = process.env.POLYHAVEN_MODEL_RESOLUTION || '2k';
const SMOKE = process.argv.includes('--smoke');
const TARGET_COUNT = SMOKE ? 1 : LIMIT;
const ROOT = resolve('dist-asset-packs/polyhaven-3d');
const PARALLEL = 3;
const MAX_FILE_BYTES = 48 * 1024 * 1024;

const assert = (condition, message) => { if (!condition) throw new Error(message); };
const writeJson = async (path, value) => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(value, null, 2) + '\n');
};
const writeText = async (path, value) => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, value, 'utf8');
};
const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

async function fetchResponse(url, tries = 4) {
  let lastError;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const response = await fetch(url, { headers: { 'User-Agent': USER_AGENT, 'Accept': 'application/json,application/octet-stream,*/*' } });
      if (response.ok) return response;
      if (response.status === 404 || response.status === 403) return response;
      throw new Error('HTTP ' + response.status + ' for ' + url);
    } catch (error) {
      lastError = error;
      if (attempt + 1 < tries) await sleep(500 * (attempt + 1));
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Fetch failed: ' + url);
}

function extensionOf(url) {
  try {
    const path = new URL(url).pathname.toLowerCase();
    const match = path.match(/\.(glb|gltf|zip|gz)$/);
    return match?.[1] ?? '';
  } catch {
    return '';
  }
}

function collectFileRecords(value, path = [], output = []) {
  if (!value || typeof value !== 'object') return output;
  if (typeof value.url === 'string') {
    output.push({
      url: value.url,
      size: Number(value.size) || 0,
      md5: typeof value.md5 === 'string' ? value.md5 : '',
      path,
      include: value.include,
    });
    return output;
  }
  for (const [key, nested] of Object.entries(value)) collectFileRecords(nested, [...path, key], output);
  return output;
}

function resolutionScore(record) {
  const key = record.path.map(String).join('/').toLowerCase();
  const token = key.match(/(?:^|\/)(\d+k)(?:\/|$)/)?.[1] || key.match(/(?:^|[-_])(\d+k)(?:[-_.]|$)/)?.[1] || '';
  const sizePenalty = record.size > MAX_FILE_BYTES ? 1000 + record.size / MAX_FILE_BYTES : 0;
  const preferred = token === RESOLUTION ? 0 : token === '1k' ? 1 : token === '2k' ? 2 : token === '4k' ? 3 : token === '8k' ? 4 : 5;
  return sizePenalty + preferred;
}

async function getGltfRecord(id) {
  const response = await fetchResponse(API + '/files/' + encodeURIComponent(id));
  if (!response.ok) return null;
  const payload = await response.json();
  const records = collectFileRecords(payload.gltf);
  if (!records.length) return null;
  const preferred = records.filter((record) => {
    const ext = extensionOf(record.url);
    return ext === 'glb' || ext === 'gltf' || ext === 'zip' || record.path.some((part) => String(part).toLowerCase() === 'gltf');
  });
  const choices = (preferred.length ? preferred : records).sort((a, b) => resolutionScore(a) - resolutionScore(b));
  return choices.find((record) => !record.size || record.size <= MAX_FILE_BYTES) ?? choices[0] ?? null;
}

function safePath(relative) {
  const normalized = String(relative).replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = normalized.split('/').filter((part) => part && part !== '.' && part !== '..');
  assert(parts.length > 0 && parts.every((part) => !part.includes('\0')), 'Unsafe archive path.');
  return parts.join('/');
}

async function downloadIncludes(include, baseDirectory) {
  if (!include || typeof include !== 'object') return;
  const records = collectFileRecords(include);
  const unique = new Map();
  for (const record of records) {
    const path = safePath(record.path.join('/'));
    if (path && path !== 'include') unique.set(path, record);
  }
  for (const [relativePath, record] of unique) {
    const response = await fetchResponse(record.url);
    if (!response.ok) throw new Error('Texture dependency download failed: ' + relativePath);
    const bytes = new Uint8Array(await response.arrayBuffer());
    await mkdir(dirname(join(baseDirectory, relativePath)), { recursive: true });
    await writeFile(join(baseDirectory, relativePath), bytes);
  }
}

async function unpackOrWrite(bytes, url, tempDirectory, record) {
  const isGlb = bytes.length >= 12 && Buffer.from(bytes.subarray(0, 4)).toString('ascii') === 'glTF';
  if (isGlb) {
    const path = join(tempDirectory, 'model.glb');
    await writeFile(path, bytes);
    return { kind: 'glb', path };
  }
  const isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (isZip) {
    const entries = unzipSync(bytes);
    const files = Object.entries(entries).filter(([path, value]) =>
      value.length > 0 &&
      !path.startsWith('__MACOSX/') &&
      !path.split('/').some((part) => part.startsWith('._'))
    );
    for (const [entryPath, value] of files) {
      const relative = safePath(entryPath);
      const destination = join(tempDirectory, relative);
      await mkdir(dirname(destination), { recursive: true });
      await writeFile(destination, value);
    }
    const glbEntry = files.find(([path]) => path.toLowerCase().endsWith('.glb'));
    if (glbEntry) return { kind: 'glb', path: join(tempDirectory, safePath(glbEntry[0])) };
    const gltfEntry = files.find(([path]) => path.toLowerCase().endsWith('.gltf'));
    if (gltfEntry) return { kind: 'gltf', path: join(tempDirectory, safePath(gltfEntry[0])) };
    throw new Error('Downloaded archive did not contain a GLB or glTF scene.');
  }

  const ext = extensionOf(url);
  if (ext === 'gltf' || bytes[0] === 0x7b) {
    const path = join(tempDirectory, 'model.gltf');
    await writeFile(path, bytes);
    await downloadIncludes(record.include, tempDirectory);
    return { kind: 'gltf', path };
  }
  throw new Error('Unsupported model download format: ' + (ext || 'unknown'));
}

async function convertToGlb(download, outputPath) {
  if (download.kind === 'glb') {
    const data = await (await import('node:fs/promises')).readFile(download.path);
    assert(data.length > 12 && Buffer.from(data.subarray(0, 4)).toString('ascii') === 'glTF', 'Invalid GLB header.');
    await writeFile(outputPath, data);
    return data.length;
  }
  const io = new NodeIO().registerExtensions(KHRONOS_EXTENSIONS);
  const document = await io.read(download.path);
  await io.write(outputPath, document);
  const data = await (await import('node:fs/promises')).readFile(outputPath);
  assert(data.length > 12 && Buffer.from(data.subarray(0, 4)).toString('ascii') === 'glTF', 'glTF-to-GLB conversion failed.');
  return data.length;
}

async function mapLimit(items, limit, worker) {
  let next = 0;
  const results = new Array(items.length);
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) break;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

async function main() {
  assert(Number.isInteger(LIMIT) && LIMIT > 0 && LIMIT <= 522, 'POLYHAVEN_MODEL_LIMIT must be between 1 and 522.');
  assert(RESOLUTION === '1k' || RESOLUTION === '2k', 'POLYHAVEN_MODEL_RESOLUTION must be 1k or 2k.');
  await rm(ROOT, { recursive: true, force: true });
  await mkdir(ROOT, { recursive: true });

  process.stdout.write('Reading Poly Haven model catalogue...\n');
  const listResponse = await fetchResponse(API + '/assets?t=models');
  if (!listResponse.ok) throw new Error('Poly Haven catalogue returned HTTP ' + listResponse.status);
  const catalogue = await listResponse.json();
  const all = Object.entries(catalogue)
    .filter(([, item]) => item && typeof item === 'object' && (item.type === 2 || item.type === 'models'))
    .sort((a, b) => (Number(b[1].download_count) || 0) - (Number(a[1].download_count) || 0));
  assert(all.length >= TARGET_COUNT, 'Poly Haven currently exposes ' + all.length + ' models; need ' + TARGET_COUNT + '.');
  process.stdout.write('Catalogue contains ' + all.length + ' models; preparing ' + TARGET_COUNT + ' GLB assets at ' + RESOLUTION + '.\n');

  process.stdout.write('Checking which catalogue entries expose downloadable glTF files...\\n');
  const availability = await mapLimit(all, 5, async ([id, metadata]) => {
    try {
      const record = await getGltfRecord(id);
      return record ? { id, metadata, record } : null;
    } catch {
      return null;
    }
  });
  const selected = availability.filter((item) => item !== null).slice(0, TARGET_COUNT);
  assert(selected.length >= TARGET_COUNT,
    'Only ' + selected.length + ' catalogue entries expose downloadable glTF models; cannot build ' + TARGET_COUNT + '.');
  process.stdout.write('Found ' + availability.filter(Boolean).length + ' downloadable glTF model files; selecting ' + selected.length + '.\\n');
  const rootManifest = {
    title: 'Kinetix Photorealistic 3D Library - Poly Haven CC0',
    version: 1,
    total: 0,
    targetTotal: TARGET_COUNT,
    resolution: RESOLUTION,
    format: 'glTF 2.0 Binary (.glb)',
    provider: 'Poly Haven',
    providerCredit: 'Powered by Poly Haven',
    license: 'CC0-1.0',
    licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    sourceApi: API,
    assets: [],
    failures: [],
  };
  const tempRoot = resolve('.polyhaven-model-cache');
  await rm(tempRoot, { recursive: true, force: true });
  await mkdir(tempRoot, { recursive: true });
  const results = await mapLimit(selected, PARALLEL, async ({ id, metadata, record }, index) => {
    const outputId = String(index + 1).padStart(4, '0');
    const category = safePath(String(metadata.category || 'Uncategorised').replace(/[^a-zA-Z0-9 /&_-]+/g, ''));
    const fileName = outputId + '-' + String(id).toLowerCase().replace(/[^a-z0-9_-]+/g, '-') + '.glb';
    const outputFolder = join(ROOT, 'models', 'part-' + String(Math.floor(index / 50) + 1).padStart(2, '0'));
    const outputPath = join(outputFolder, fileName);
    const tempDirectory = join(tempRoot, String(id).replace(/[^a-zA-Z0-9_-]/g, '_'));
    try {
      await mkdir(tempDirectory, { recursive: true });
      if (!record) throw new Error('No downloadable glTF model variant.');
      const response = await fetchResponse(record.url);
      if (!response.ok) throw new Error('Poly Haven model file returned HTTP ' + response.status);
      const bytes = new Uint8Array(await response.arrayBuffer());
      assert(bytes.length > 16, 'Poly Haven model download is empty.');
      const unpacked = await unpackOrWrite(bytes, record.url, tempDirectory, record);
      await mkdir(outputFolder, { recursive: true });
      const size = await convertToGlb(unpacked, outputPath);
      const item = {
        id: String(id),
        name: String(metadata.name || id),
        category: String(metadata.category || 'Uncategorised'),
        description: String(metadata.description || 'CC0 model from Poly Haven.'),
        tags: Array.isArray(metadata.tags) ? metadata.tags : [],
        authors: metadata.authors && typeof metadata.authors === 'object' ? metadata.authors : {},
        polycount: Number(metadata.polycount) || null,
        dimensions: Array.isArray(metadata.dimensions) ? metadata.dimensions : null,
        downloadCount: Number(metadata.download_count) || 0,
        maxResolution: Array.isArray(metadata.max_resolution) ? metadata.max_resolution : null,
        thumbnailUrl: String(metadata.thumbnail_url || ''),
        source: 'Poly Haven',
        sourceUrl: 'https://polyhaven.com/a/' + encodeURIComponent(String(id)),
        license: 'CC0-1.0',
        licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
        format: 'glb',
        bytes: size,
        file: 'models/part-' + String(Math.floor(index / 50) + 1).padStart(2, '0') + '/' + fileName,
      };
      process.stdout.write('Imported ' + outputId + '/' + TARGET_COUNT + ' · ' + item.name + '\n');
      return item;
    } catch (error) {
      rootManifest.failures.push({
        id: String(id),
        name: String(metadata.name || id),
        error: error instanceof Error ? error.message : String(error),
      });
      process.stdout.write('Skipped ' + id + ': ' + (error instanceof Error ? error.message : String(error)) + '\n');
      return null;
    }
  });

  rootManifest.assets = results.filter((item) => item !== null);
  rootManifest.total = rootManifest.assets.length;
  if (!SMOKE) assert(rootManifest.total === TARGET_COUNT,
    'Only ' + rootManifest.total + '/' + TARGET_COUNT + ' models could be exported. Check the failure list and licence/API availability.');
  else assert(rootManifest.total === 1, 'Smoke test could not download and convert one real CC0 model.');

  for (let part = 1; part <= Math.ceil(rootManifest.total / 50); part++) {
    const start = (part - 1) * 50;
    const batch = rootManifest.assets.slice(start, start + 50);
    const partDirectory = join(ROOT, 'models', 'part-' + String(part).padStart(2, '0'));
    await writeJson(join(partDirectory, 'manifest.json'), {
      title: 'Kinetix Poly Haven 3D Models - Part ' + part,
      provider: 'Poly Haven',
      providerCredit: 'Powered by Poly Haven',
      license: 'CC0-1.0',
      total: batch.length,
      assets: batch,
    });
    await writeText(join(partDirectory, 'LICENSE.txt'), 'Poly Haven models are CC0-1.0. Source: https://polyhaven.com/license. API credit: https://polyhaven.com/our-api.');
  }
  await writeJson(join(ROOT, 'manifest.json'), rootManifest);
  await writeText(join(ROOT, 'LICENSE.txt'), [
    'Poly Haven 3D models are released under CC0 1.0 Universal.',
    'Source: https://polyhaven.com/license',
    'API terms and source credit: https://polyhaven.com/our-api',
    'Kinetix includes a visible "Powered by Poly Haven" provider credit because this pack is built using the live Poly Haven API.',
    'Each model manifest entry retains its original author, source page, metadata and CC0 licence.',
    '',
  ].join('\n'));
  await writeText(join(ROOT, 'README.md'), [
    '# Kinetix Photorealistic 3D Library - Poly Haven CC0',
    '',
    '- ' + rootManifest.total + ' standalone GLB models converted from Poly Haven glTF downloads.',
    '- Real artist-authored, high-fidelity 3D assets; metadata and authors are retained per model.',
    '- Each GLB retains its source materials and image textures whenever provided by Poly Haven.',
    '- GLB files are split into batches of 50 with a per-batch manifest.',
    '- License: CC0-1.0. Commercial use and redistribution are permitted.',
    '- Provider credit: Powered by Poly Haven.',
    '',
    'Not every source model is a photogrammetry scan. These are high-fidelity artist-authored models; where the provider identifies scan/photography contributors, that metadata is included.',
    '',
  ].join('\n'));
  process.stdout.write('Poly Haven collection complete: ' + rootManifest.total + ' GLB models; failures=' + rootManifest.failures.length + '.\n');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
