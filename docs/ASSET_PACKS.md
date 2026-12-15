# Kinetix downloadable asset packs

Kinetix already defines 1,000 procedural texture presets, 1,000 SVG icon variants and 1,000 opaque zigzag-gradient texture artwork variants. The in-app Library exposes all variants; the downloadable starter pack intentionally exports one representative master per family to keep the archive lightweight.

## What is generated

### Graphics pack
- 25 editable SVG icon masters (one per family).
- 25 full-bleed zigzag-gradient and textured artwork masters (one per family).
- Each exported master is available as SVG and opaque PNG artwork.
- Use the in-app multi-select ZIP export to package selected Library variants in batches.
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
- graphics for the lightweight starter pack of 50 representative masters; use the in-app Library to export selected variants in batches.
- pbr-family for one selected family at 2K or 4K.
- pbr-all for the complete 1,000-material collection at 2K, split into 25 family ZIP files.

The workflow publishes the archives as a GitHub Release and also provides a downloadable Actions artifact for graphics and individual-family runs.

## Formats

- SVG: editable vector source.
- PNG: opaque gradient-texture artworks or texture maps.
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

## Camera preset integration

The 244 Camera Studio presets now appear in the Scene 3D Studio Camera Inspector when a Perspective Camera is selected. Camera Moves and Camera Transitions create native transform and focal-length/FOV keyframes at the current scene time. Camera Shot presets update focal length/framing metadata and lens settings. Camera Effect presets enable the mapped viewport effects where the renderer supports them; remaining physical-lens parameters are retained on the camera as editable metadata. Camera Rig presets store a named rig profile on the camera.

## Recorded CC0 sound effects

The Project Bin SFX tab loads the separate CC0 OGG manifest when the recorded pack is bundled. Recorded sounds can be auditioned and inserted as ordinary audio media clips; procedural synthesizer presets remain available as an additional library. Run `npm run assets:recorded-sfx` to download 109 original Kenney/Freesound CC0 OGG files into `public/audio/recorded-sfx/` and `dist-asset-packs/sfx-recorded/`. The installer workflow downloads these files before the offline application bundle is built.

The recorded SFX workflow publishes `Kinetix-Recorded-SFX-CC0.zip` with its source URLs, creator credits, asset manifest and licence information. Mixkit files are excluded because its runtime-only terms do not allow redistribution in a standalone sound library.

## High-fidelity Poly Haven 3D library

The separate `scripts/build-polyhaven-3d-pack.mjs` job downloads 500 original Poly Haven model assets, converts the provider's glTF variants to standalone GLB files, keeps source authors/tags/polycounts/URLs, and groups them in batches of 50. Run `npm run assets:polyhaven` to build `dist-asset-packs/polyhaven-3d/`. Use **Actions → Build Kinetix Poly Haven Photorealistic 3D Library** to publish the 10 ZIP parts, global manifest and CC0 license notice. These are artist-authored high-fidelity models; not every model is a photogrammetry scan. Each model retains Poly Haven CC0 provenance and the release uses a visible **Powered by Poly Haven** credit.
