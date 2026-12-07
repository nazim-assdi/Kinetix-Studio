# Kinetix downloadable asset packs

Kinetix already defines 1,000 procedural texture presets, 1,000 SVG icon presets and 1,000 transparent graphic presets. Those definitions power the in-app previews; this exporter turns them into individual files and distributable archives.

## What is generated

### Graphics pack
- 1,000 editable SVG icons.
- 1,000 transparent graphic illustrations.
- Each preset is exported as both SVG and transparent PNG.
- PNG resolution is selectable: 2048 or 4096 pixels.
- Includes a manifest with preset IDs, family names, descriptions and file paths.

### PBR material packs
- 25 material families with 40 procedural variants per family (1,000 materials total).
- Each material contains seamless base-colour, tangent-space normal, roughness, metallic and height PNG maps.
- Each material includes material.json with metallic-roughness workflow factors and relative map paths.
- A family pack contains 40 materials. Individual family packs support 2K or 4K maps.
- The full 1,000-material collection is generated as 25 separate 2K family archives to keep downloads manageable.

The normal, roughness, metallic and height maps are procedurally derived from the base-colour texture. They are useful starting material maps, not scanned laboratory measurements; review them before final production use.

## Generate locally

Install the project dependencies, then run:

    npm run assets:pack -- --pack graphics --resolution 2048
    npm run assets:pack -- --pack pbr-family --family aluminum --resolution 4096
    npm run assets:pack -- --pack pbr-all --resolution 2048

Generated files are written to dist-asset-packs/. The exporter uses the existing preset definitions and the project's @napi-rs/canvas dependency. It does not download third-party stock images.

## Generate permanent downloads on GitHub

Open Actions → Build Kinetix downloadable asset packs → Run workflow on the main branch. Choose:
- graphics for all 2,000 graphic presets and their SVG/PNG exports.
- pbr-family for one selected family at 2K or 4K.
- pbr-all for the complete 1,000-material collection at 2K, split into 25 family ZIP files.

The workflow publishes the archives as a GitHub Release and also provides a downloadable Actions artifact for graphics and individual-family runs.

## Formats

- SVG: editable vector source.
- PNG: transparent graphics or texture maps.
- PBR material JSON: map references and physically based material factors.

## Camera, sound and 3D asset packs

- **Camera Studio:** 80 camera moves, 40 framing/shot presets, 64 camera transitions, 48 camera effects and 12 camera rig recipes. Each is an individual editable JSON preset.
- **SFX:** 150 original WAV files across 15 groups, rendered as 48 kHz, 16-bit mono PCM. Includes shutter, film transport, whoosh, impact, riser, glitch, interface, laser and atmosphere.
- **3D models:** 500 separate GLB files across 50 families (10 variants per family), with separate mesh parts, normals, transforms and metallic-roughness materials.
- These are editable procedural starting assets, not scanned photogrammetry, commercial sound recordings or proprietary camera profiles.

Run `npm run assets:creative -- --pack all` to write the three folders into `dist-asset-packs/`. The GitHub workflow creates separate ZIP downloads and a release.

## Complete downloadable 2K release

Use **Actions → Build Full Kinetix 2K Asset Collection → Run workflow** to generate the graphics pack and all 25 PBR family packs independently. This avoids filling one build runner with the entire PBR collection. The Release includes one 2K graphics ZIP, 25 PBR family ZIPs (40 materials per family, five maps per material), and SHA-256 checksums.

For a 4K output, use **Actions → Build Kinetix downloadable asset packs** and choose `pbr-family` or `graphics` with resolution `4096`. A complete 1,000-material 4K collection is not bundled into one giant archive; export it family-by-family to keep individual downloads manageable.

## Creative collection workflow

Use **Actions → Build Kinetix Camera, SFX and 3D Asset Packs** to create the Camera Studio JSON presets, 150 WAV sound effects and 500 GLB models. The main-branch push workflow publishes three separate ZIP files.
