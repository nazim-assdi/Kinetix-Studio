import { createCanvas, loadImage } from '@napi-rs/canvas';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import {
  GRAPHIC_ICON_PRESETS,
  GRADIENT_ARTWORK_PRESETS,
  renderGraphicSvgMarkup,
  renderGraphicPngDataUrl,
} from '../src/data/graphicAssetLibrary.ts';
import {
  PROCEDURAL_TEXTURE_PRESETS,
  renderProceduralTextureDataUrl,
} from '../src/data/textureLibrary.ts';

globalThis.document = {
  createElement(tag) {
    if (tag !== 'canvas') throw new Error('Only canvas elements are supported by the asset exporter.');
    return createCanvas(1, 1);
  },
};

const args = process.argv.slice(2);
function option(name, fallback) {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
}

const pack = option('--pack', '');
const resolution = Number(option('--resolution', '2048'));
const smoke = args.includes('--smoke');
const outputRoot = resolve('dist-asset-packs');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
function safeName(value) {
  return String(value).replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();
}
function dataUrlToBuffer(value) {
  const marker = value.indexOf(',');
  assert(marker >= 0, 'Renderer returned an invalid data URL.');
  const metadata = value.slice(0, marker);
  return Buffer.from(value.slice(marker + 1), metadata.includes(';base64') ? 'base64' : 'utf8');
}
function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
async function ensureDir(path) {
  await mkdir(path, { recursive: true });
}
async function writeText(path, value) {
  await ensureDir(dirname(path));
  await writeFile(path, value, 'utf8');
}
function generatedLicense() {
  return [
    'KINETIX GENERATED ASSET PACK',
    '',
    'These SVG, PNG and PBR texture files are generated from the Kinetix Studio source preset definitions.',
    'No third-party stock images or downloaded texture files are embedded in this pack.',
    'The repository license and any applicable project terms govern use and redistribution.',
    'This notice does not grant rights to third-party trademarks, fonts, models or other external content.',
    '',
  ].join('\n');
}

async function exportGraphics() {
  const iconAssets = GRAPHIC_ICON_PRESETS;
  const gradientAssets = GRADIENT_ARTWORK_PRESETS;
  assert(iconAssets.length === 1000, 'Graphics pack must contain all 1,000 unique icon subjects.');
  assert(gradientAssets.length === 1000, 'Graphics pack must contain all 1,000 unique gradient artwork subjects.');
  assert(new Set(iconAssets.map((preset) => preset.id)).size === 1000, 'Icon IDs must be unique.');
  assert(new Set(gradientAssets.map((preset) => preset.id)).size === 1000, 'Artwork IDs must be unique.');
  const root = join(outputRoot, 'graphics');
  await ensureDir(root);
  const manifest = {
    title: 'Kinetix Unique Graphics Library',
    version: 2,
    resolution,
    totals: { uniqueVectorIcons: iconAssets.length, uniqueGradientArtworks: gradientAssets.length },
    assets: [],
  };
  const groups = [
    { kind: 'icon', folder: 'icons', items: smoke ? iconAssets.slice(0, 2) : iconAssets },
    { kind: 'png', folder: 'gradient-artworks', items: smoke ? gradientAssets.slice(0, 2) : gradientAssets },
  ];
  let completed = 0;
  for (const group of groups) {
    for (const preset of group.items) {
      const topic = safeName(preset.category);
      const id = safeName(preset.id);
      const folder = join(root, group.folder, topic);
      await ensureDir(folder);
      const svg = renderGraphicSvgMarkup(preset.id, group.kind);
      assert(svg, 'Could not render SVG preset: ' + preset.id);
      await writeFile(join(folder, id + '.svg'), svg, 'utf8');
      const pngUrl = renderGraphicPngDataUrl(preset.id, resolution, group.kind);
      assert(pngUrl && pngUrl.startsWith('data:image/png'), 'Could not render PNG artwork preset: ' + preset.id);
      await writeFile(join(folder, id + '.png'), dataUrlToBuffer(pngUrl));
      manifest.assets.push({
        id: preset.id,
        name: preset.name,
        category: preset.category,
        kind: group.kind,
        formats: ['svg', 'png'],
        svg: group.folder + '/' + topic + '/' + id + '.svg',
        png: group.folder + '/' + topic + '/' + id + '.png',
        description: preset.description,
      });
      completed += 1;
      if (completed % 20 === 0) process.stdout.write('Exported ' + completed + '/' + (iconAssets.length + gradientAssets.length) + ' unique graphic subjects\n');
    }
  }
  await writeText(join(root, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  await writeText(join(root, 'LICENSE.txt'), generatedLicense());
  await writeText(join(root, 'README.md'), [
    '# Kinetix Unique Graphics Library',
    '',
    '- ' + iconAssets.length + ' individually designed, editable SVG vector icons.',
    '- ' + gradientAssets.length + ' individually designed, full-bleed zigzag-gradient artworks.',
    '- Every subject includes an SVG source and a PNG export at ' + resolution + ' × ' + resolution + ' pixels.',
    '- Each item has its own geometry and subject name; assets are not produced by recolouring a small family catalogue.',
    '- Files are organised by subject topic for browsing, not by family or variant.',
    '- Browse manifest.json for names, categories, IDs and file paths.',
    '',
    'All files are generated from the Kinetix Studio subject catalogue; no external stock imagery is downloaded.',
    '',
  ].join('\n'));
  process.stdout.write('Graphics export complete: ' + completed + ' unique subjects, ' + (completed * 2) + ' SVG/PNG files.\n');
}

async function exportPbrCategory(selectedCategory) {
  const categoryPresets = PROCEDURAL_TEXTURE_PRESETS.filter((preset) => preset.categoryId === selectedCategory);
  assert(categoryPresets.length === 20, 'Expected 20 distinct materials for category ' + selectedCategory + ', found ' + categoryPresets.length + '.');
  const exportPresets = smoke ? categoryPresets.slice(0, 1) : categoryPresets;
  const categoryName = categoryPresets[0].category;
  const root = join(outputRoot, 'pbr-materials', safeName(selectedCategory));
  await ensureDir(root);
  const categoryManifest = {
    title: 'Kinetix PBR Materials - ' + categoryName,
    schema: 'KinetixPBRMaterial/1.0',
    category: categoryName,
    categoryId: selectedCategory,
    resolution,
    tileable: true,
    mapFormat: 'PNG RGBA 8-bit',
    maps: ['basecolor', 'normal', 'roughness', 'metallic', 'height'],
    materials: [],
  };
  const sourceCanvas = createCanvas(resolution, resolution);
  const sourceContext = sourceCanvas.getContext('2d', { willReadFrequently: true });
  const mapCanvas = createCanvas(resolution, resolution);
  const mapContext = mapCanvas.getContext('2d');
  let completed = 0;
  for (const preset of exportPresets) {
    const id = safeName(preset.id);
    const materialFolder = join(root, id);
    await ensureDir(materialFolder);
    const baseUrl = renderProceduralTextureDataUrl(preset.id, resolution);
    assert(baseUrl && baseUrl.startsWith('data:image/png'), 'Could not render base colour texture: ' + preset.id);
    const baseBuffer = dataUrlToBuffer(baseUrl);
    const baseImage = await loadImage(baseBuffer);
    sourceContext.clearRect(0, 0, resolution, resolution);
    sourceContext.drawImage(baseImage, 0, 0, resolution, resolution);
    const sourcePixels = sourceContext.getImageData(0, 0, resolution, resolution).data;
    const normalImage = mapContext.createImageData(resolution, resolution);
    const roughnessImage = mapContext.createImageData(resolution, resolution);
    const metallicImage = mapContext.createImageData(resolution, resolution);
    const heightImage = mapContext.createImageData(resolution, resolution);
    const normal = normalImage.data, roughness = roughnessImage.data, metallic = metallicImage.data, height = heightImage.data;
    const metalFactor = preset.pattern === 'metal' ? 0.92 : (preset.pattern === 'grunge' ? 0.28 : 0);
    const normalStrength = preset.pattern === 'leather' ? 1.45 + preset.scale * 0.18 : 0.75 + preset.scale * 0.65;
    for (let y = 0; y < resolution; y++) {
      const upY = (y + resolution - 1) % resolution, downY = (y + 1) % resolution;
      for (let x = 0; x < resolution; x++) {
        const leftX = (x + resolution - 1) % resolution, rightX = (x + 1) % resolution;
        const offset = (y * resolution + x) * 4;
        const left = (y * resolution + leftX) * 4, right = (y * resolution + rightX) * 4;
        const up = (upY * resolution + x) * 4, down = (downY * resolution + x) * 4;
        const r = sourcePixels[offset], g = sourcePixels[offset + 1], b = sourcePixels[offset + 2];
        const luminance = (r * 0.2126 + g * 0.7152 + b * 0.0722) / 255;
        const leftLum = (sourcePixels[left] * 0.2126 + sourcePixels[left + 1] * 0.7152 + sourcePixels[left + 2] * 0.0722) / 255;
        const rightLum = (sourcePixels[right] * 0.2126 + sourcePixels[right + 1] * 0.7152 + sourcePixels[right + 2] * 0.0722) / 255;
        const upLum = (sourcePixels[up] * 0.2126 + sourcePixels[up + 1] * 0.7152 + sourcePixels[up + 2] * 0.0722) / 255;
        const downLum = (sourcePixels[down] * 0.2126 + sourcePixels[down + 1] * 0.7152 + sourcePixels[down + 2] * 0.0722) / 255;
        const dx = (rightLum - leftLum) * normalStrength, dy = (downLum - upLum) * normalStrength;
        const inverseLength = 1 / Math.hypot(dx, dy, 1);
        normal[offset] = Math.round(clamp(-dx * inverseLength * 0.5 + 0.5, 0, 1) * 255);
        normal[offset + 1] = Math.round(clamp(-dy * inverseLength * 0.5 + 0.5, 0, 1) * 255);
        normal[offset + 2] = Math.round(clamp(inverseLength * 0.5 + 0.5, 0, 1) * 255);
        normal[offset + 3] = 255;
        const roughByte = Math.round(clamp(preset.roughness * (0.88 + (1 - luminance) * 0.24), 0.04, 1) * 255);
        const metalByte = Math.round(clamp(metalFactor + (luminance - 0.5) * 0.04, 0, 1) * 255);
        const gray = Math.round(luminance * 255);
        for (let channel = 0; channel < 3; channel++) {
          roughness[offset + channel] = roughByte;
          metallic[offset + channel] = metalByte;
          height[offset + channel] = gray;
        }
        roughness[offset + 3] = metallic[offset + 3] = height[offset + 3] = 255;
      }
    }
    const writeMap = async (name, imageData) => {
      mapContext.putImageData(imageData, 0, 0);
      await writeFile(join(materialFolder, name + '.png'), mapCanvas.toBuffer('image/png'));
    };
    await writeFile(join(materialFolder, 'basecolor.png'), baseBuffer);
    await writeMap('normal', normalImage);
    await writeMap('roughness', roughnessImage);
    await writeMap('metallic', metallicImage);
    await writeMap('height', heightImage);
    const material = {
      schema: 'KinetixPBRMaterial/1.0',
      id: preset.id,
      name: preset.name,
      category: preset.category,
      categoryId: preset.categoryId,
      description: preset.description,
      surfacePattern: preset.pattern,
      textureSeed: preset.seed,
      resolution,
      tileable: true,
      workflow: 'metallic-roughness',
      baseColorFactor: [1, 1, 1, 1],
      roughnessFactor: preset.roughness,
      metallicFactor: metalFactor,
      normalScale: [1, 1],
      textures: { baseColor: 'basecolor.png', normal: 'normal.png', roughness: 'roughness.png', metallic: 'metallic.png', height: 'height.png' },
    };
    await writeText(join(materialFolder, 'material.json'), JSON.stringify(material, null, 2) + '\n');
    categoryManifest.materials.push(material);
    completed += 1;
    if (completed % 5 === 0) process.stdout.write('Generated ' + completed + '/20 unique materials for ' + categoryName + '\n');
  }
  await writeText(join(root, 'manifest.json'), JSON.stringify(categoryManifest, null, 2) + '\n');
  await writeText(join(root, 'LICENSE.txt'), generatedLicense());
  await writeText(join(root, 'README.md'), [
    '# Kinetix PBR Materials - ' + categoryName,
    '',
    '- 20 individually named procedural materials at ' + resolution + ' × ' + resolution + ' pixels.',
    '- Each material has its own deterministic seed, pattern, scale and roughness metadata.',
    '- Every material includes seamless base colour, tangent-space normal, roughness, metallic and height PNG maps.',
    '- Browse manifest.json for each unique material identity and category.',
    '',
    'The normal, roughness, metallic and height maps are procedurally derived from the base-colour texture; review them before final production use.',
    '',
  ].join('\n'));
  process.stdout.write('PBR category export complete: ' + categoryName + ', ' + completed + ' materials, ' + (completed * 5) + ' texture maps.\n');
}

async function main() {
  assert(smoke ? resolution >= 64 && resolution <= 256 : resolution === 2048 || resolution === 4096,
    smoke ? '--smoke resolution must be between 64 and 256.' : '--resolution must be 2048 or 4096.');
  assert(['graphics', 'pbr-category', 'pbr-all'].includes(pack), '--pack must be graphics, pbr-category or pbr-all.');
  await rm(outputRoot, { recursive: true, force: true });
  await ensureDir(outputRoot);
  if (pack === 'graphics') return await exportGraphics();
  const categoryIds = [...new Set(PROCEDURAL_TEXTURE_PRESETS.map((preset) => preset.categoryId))];
  if (pack === 'pbr-category') {
    const selectedCategory = option('--category', 'igneous-volcanic-stone');
    assert(categoryIds.includes(selectedCategory), 'Unknown material category: ' + selectedCategory + '. Available: ' + categoryIds.join(', '));
    await exportPbrCategory(selectedCategory);
  } else {
    assert(resolution === 2048, 'The full 1,000-material collection is limited to 2K per map. Use pbr-category for an individual 4K topic pack.');
    for (const id of categoryIds) await exportPbrCategory(id);
    process.stdout.write('Full PBR collection complete: ' + categoryIds.length + ' topic packs, ' + PROCEDURAL_TEXTURE_PRESETS.length + ' unique materials.\n');
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
