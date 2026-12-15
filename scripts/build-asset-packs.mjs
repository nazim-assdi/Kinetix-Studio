import { createCanvas, loadImage } from '@napi-rs/canvas';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import {
  GRAPHIC_ICON_PRESETS,
  TRANSPARENT_PNG_PRESETS,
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
const familyId = option('--family', 'concrete');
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
  const iconFamilyCount = new Set(GRAPHIC_ICON_PRESETS.map((preset) => preset.familyId)).size;
  const transparentFamilyCount = new Set(TRANSPARENT_PNG_PRESETS.map((preset) => preset.familyId)).size;
  // The in-app library exposes 40 generated variants per family. The downloadable
  // starter pack intentionally exports one master per family to stay lightweight.
  const iconMasters = GRAPHIC_ICON_PRESETS.filter((preset) => preset.index === 1);
  const transparentMasters = TRANSPARENT_PNG_PRESETS.filter((preset) => preset.index === 1);
  assert(iconMasters.length === iconFamilyCount, 'Icon pack must contain one editable master per family.');
  assert(transparentMasters.length === transparentFamilyCount, 'Transparent graphics pack must contain one editable master per family.');
  assert(new Set(GRAPHIC_ICON_PRESETS.map((preset) => preset.id)).size === GRAPHIC_ICON_PRESETS.length, 'Icon IDs must be unique.');
  assert(new Set(TRANSPARENT_PNG_PRESETS.map((preset) => preset.id)).size === TRANSPARENT_PNG_PRESETS.length, 'Transparent graphic IDs must be unique.');
  const root = join(outputRoot, 'graphics');
  await ensureDir(root);
  const manifest = {
    title: 'Kinetix Graphics Asset Pack',
    version: 1,
    resolution,
    totals: { svgIcons: iconMasters.length, transparentGraphics: transparentMasters.length },
    assets: [],
  };
  const groups = [
    { kind: 'icon', folder: 'icons', items: smoke ? iconMasters.slice(0, 2) : iconMasters },
    { kind: 'png', folder: 'transparent-png', items: smoke ? transparentMasters.slice(0, 2) : transparentMasters },
  ];
  let completed = 0;
  for (const group of groups) {
    for (const preset of group.items) {
      const family = safeName(preset.familyId);
      const id = safeName(preset.id);
      const folder = join(root, group.folder, family);
      await ensureDir(folder);
      const svg = renderGraphicSvgMarkup(preset.id, group.kind);
      assert(svg, 'Could not render SVG preset: ' + preset.id);
      await writeFile(join(folder, id + '.svg'), svg, 'utf8');
      const pngUrl = renderGraphicPngDataUrl(preset.id, resolution, group.kind);
      assert(pngUrl && pngUrl.startsWith('data:image/png'), 'Could not render transparent PNG preset: ' + preset.id);
      await writeFile(join(folder, id + '.png'), dataUrlToBuffer(pngUrl));
      manifest.assets.push({
        id: preset.id,
        name: preset.name,
        familyId: preset.familyId,
        familyName: preset.familyName,
        kind: group.kind,
        formats: ['svg', 'png'],
        svg: group.folder + '/' + family + '/' + id + '.svg',
        png: group.folder + '/' + family + '/' + id + '.png',
        description: preset.description,
      });
      completed += 1;
      if (completed % 10 === 0) process.stdout.write('Exported ' + completed + '/' + (iconMasters.length + transparentMasters.length) + ' unique graphic masters\n');
    }
  }
  await writeText(join(root, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  await writeText(join(root, 'LICENSE.txt'), generatedLicense());
  await writeText(join(root, 'README.md'), [
    '# Kinetix Graphics Asset Pack',
    '',
    '- ' + GRAPHIC_ICON_PRESETS.length + ' editable SVG icon masters, one per family.',
    '- ' + TRANSPARENT_PNG_PRESETS.length + ' transparent graphic masters, one per family.',
    '- Every item includes an SVG source and a transparent PNG export at ' + resolution + ' × ' + resolution + ' pixels.',
    '- Original vector markup is kept alongside the PNG output.',
    '- Browse manifest.json for names, categories, IDs and file paths.',
    '',
    'All files are generated from the Kinetix preset library; no external stock imagery is downloaded.',
    '',
  ].join('\n'));
  process.stdout.write('Graphics export complete: ' + completed + ' presets, ' + (completed * 2) + ' SVG/PNG files.\n');
}

async function exportPbrFamily(selectedFamily) {
  const familyPresets = PROCEDURAL_TEXTURE_PRESETS.filter((preset) => preset.familyId === selectedFamily);
  assert(familyPresets.length === 40, 'Expected 40 texture presets for family ' + selectedFamily + ', found ' + familyPresets.length + '.');
  const exportPresets = smoke ? familyPresets.slice(0, 1) : familyPresets;
  const familyName = familyPresets[0].familyName;
  const root = join(outputRoot, 'pbr-materials', safeName(selectedFamily));
  await ensureDir(root);
  const familyManifest = {
    title: 'Kinetix PBR Material Pack - ' + familyName,
    schema: 'KinetixPBRMaterial/1.0',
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
    const normal = normalImage.data;
    const roughness = roughnessImage.data;
    const metallic = metallicImage.data;
    const height = heightImage.data;
    const metalFactor = preset.pattern === 'metal' ? 0.92 : (preset.familyId === 'rust' ? 0.28 : 0);
    const normalStrength = 0.75 + preset.scale * 0.65;

    for (let y = 0; y < resolution; y++) {
      const upY = (y + resolution - 1) % resolution;
      const downY = (y + 1) % resolution;
      for (let x = 0; x < resolution; x++) {
        const leftX = (x + resolution - 1) % resolution;
        const rightX = (x + 1) % resolution;
        const pixelIndex = y * resolution + x;
        const offset = pixelIndex * 4;
        const left = (y * resolution + leftX) * 4;
        const right = (y * resolution + rightX) * 4;
        const up = (upY * resolution + x) * 4;
        const down = (downY * resolution + x) * 4;
        const r = sourcePixels[offset];
        const g = sourcePixels[offset + 1];
        const b = sourcePixels[offset + 2];
        const luminance = (r * 0.2126 + g * 0.7152 + b * 0.0722) / 255;
        const leftLum = (sourcePixels[left] * 0.2126 + sourcePixels[left + 1] * 0.7152 + sourcePixels[left + 2] * 0.0722) / 255;
        const rightLum = (sourcePixels[right] * 0.2126 + sourcePixels[right + 1] * 0.7152 + sourcePixels[right + 2] * 0.0722) / 255;
        const upLum = (sourcePixels[up] * 0.2126 + sourcePixels[up + 1] * 0.7152 + sourcePixels[up + 2] * 0.0722) / 255;
        const downLum = (sourcePixels[down] * 0.2126 + sourcePixels[down + 1] * 0.7152 + sourcePixels[down + 2] * 0.0722) / 255;
        const dx = (rightLum - leftLum) * normalStrength;
        const dy = (downLum - upLum) * normalStrength;
        const inverseLength = 1 / Math.hypot(dx, dy, 1);
        normal[offset] = Math.round(clamp(-dx * inverseLength * 0.5 + 0.5, 0, 1) * 255);
        normal[offset + 1] = Math.round(clamp(-dy * inverseLength * 0.5 + 0.5, 0, 1) * 255);
        normal[offset + 2] = Math.round(clamp(inverseLength * 0.5 + 0.5, 0, 1) * 255);
        normal[offset + 3] = 255;
        const roughValue = clamp(preset.roughness * (0.88 + (1 - luminance) * 0.24), 0.04, 1);
        const metalValue = clamp(metalFactor + (luminance - 0.5) * 0.04, 0, 1);
        const gray = Math.round(luminance * 255);
        const roughByte = Math.round(roughValue * 255);
        const metalByte = Math.round(metalValue * 255);
        roughness[offset] = roughByte;
        roughness[offset + 1] = roughByte;
        roughness[offset + 2] = roughByte;
        roughness[offset + 3] = 255;
        metallic[offset] = metalByte;
        metallic[offset + 1] = metalByte;
        metallic[offset + 2] = metalByte;
        metallic[offset + 3] = 255;
        height[offset] = gray;
        height[offset + 1] = gray;
        height[offset + 2] = gray;
        height[offset + 3] = 255;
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
      family: preset.familyName,
      description: preset.description,
      resolution: resolution,
      tileable: true,
      workflow: 'metallic-roughness',
      baseColorFactor: [1, 1, 1, 1],
      roughnessFactor: preset.roughness,
      metallicFactor: metalFactor,
      normalScale: [1, 1],
      textures: {
        baseColor: 'basecolor.png',
        normal: 'normal.png',
        roughness: 'roughness.png',
        metallic: 'metallic.png',
        height: 'height.png',
      },
    };
    await writeText(join(materialFolder, 'material.json'), JSON.stringify(material, null, 2) + '\n');
    familyManifest.materials.push(material);
    completed += 1;
    if (completed % 5 === 0) process.stdout.write('Generated ' + completed + '/40 PBR materials for ' + familyName + '\n');
  }

  await writeText(join(root, 'manifest.json'), JSON.stringify(familyManifest, null, 2) + '\n');
  await writeText(join(root, 'LICENSE.txt'), generatedLicense());
  await writeText(join(root, 'README.md'), [
    '# Kinetix PBR Material Pack - ' + familyName,
    '',
    '- 40 procedural materials at ' + resolution + ' × ' + resolution + ' pixels.',
    '- Each material includes seamless base colour, tangent-space normal, roughness, metallic and height PNG maps.',
    '- Each material includes a material.json with metallic-roughness PBR factors and map references.',
    '- Maps are generated from the same procedural preset and use wrapped sampling at texture borders.',
    '- Browse manifest.json for all material settings.',
    '',
    'The normal, roughness, metallic and height maps are procedurally derived from each base-colour texture; review them before final production use.',
    '',
  ].join('\n'));
  process.stdout.write('PBR family export complete: ' + familyName + ', ' + completed + ' materials, ' + (completed * 5) + ' texture maps.\n');
}

async function main() {
  assert(smoke ? resolution >= 64 && resolution <= 256 : resolution === 2048 || resolution === 4096,
    smoke ? '--smoke resolution must be between 64 and 256.' : '--resolution must be 2048 or 4096.');
  assert(['graphics', 'pbr-family', 'pbr-all'].includes(pack), '--pack must be graphics, pbr-family or pbr-all.');
  await rm(outputRoot, { recursive: true, force: true });
  await ensureDir(outputRoot);
  if (pack === 'graphics') {
    await exportGraphics();
  } else if (pack === 'pbr-family') {
    const allowedFamilies = [...new Set(PROCEDURAL_TEXTURE_PRESETS.map((preset) => preset.familyId))];
    assert(allowedFamilies.includes(familyId), 'Unknown family: ' + familyId + '. Available: ' + allowedFamilies.join(', '));
    await exportPbrFamily(familyId);
  } else {
    assert(resolution === 2048, 'The full 1,000-material pack is limited to 2K per map. Use pbr-family for individual 4K family packs.');
    const allowedFamilies = [...new Set(PROCEDURAL_TEXTURE_PRESETS.map((preset) => preset.familyId))];
    for (const id of allowedFamilies) await exportPbrFamily(id);
    process.stdout.write('Full PBR collection complete: ' + allowedFamilies.length + ' families, ' + PROCEDURAL_TEXTURE_PRESETS.length + ' materials.\n');
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
