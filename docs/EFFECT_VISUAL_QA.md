# Kinetix Effect Visual QA

## What this checks

Run the visual QA workflow on both Ubuntu and Windows. It downloads temporary test media, extracts a real decoded frame with the bundled FFmpeg binary, then invokes the same registered Kinetix effect plug-in renderer used by the composition renderer.

The test suite verifies:

- 156 catalogue entries remain registered: 57 native and 99 bundled effects across 15 suites.
- Every bundled effect can render a frame decoded from real ordinary footage.
- The six immersive processors can process 2:1 equirectangular 360 calibration frames at 1024×512 and 1920×960.
- Ordinary footage is tested at 640×360 and full HD 1920×1080.
- Ten-effect ordinary-footage stacks and five-effect 360 stacks produce non-empty raster output at both preview-size and full-HD rasters.
- Transition progress parameters are forced to intermediate values to test reveals and partial wipes instead of only completed/default frames.
- Transparent title artwork is passed through all six Text Motion effects and checked for visible alpha coverage.
- Time-dependent effects are sampled at distinct composition times.
- Output dimensions, alpha coverage, luminance spread, elapsed time and pixel digests are written to a machine-readable report.

This is automated raster/render-path QA. It does not certify subjective image quality, seam continuity at every longitude, real-world depth reconstruction, final H.264 output quality, or human editorial aesthetics. Those still need hands-on review inside the Windows application on representative projects.

## Test sources

- **Ordinary footage:** Big Buck Bunny, 1080p/60 fps/30-second test clip from `bower-media-samples`. The original film is licensed under Creative Commons Attribution 3.0. Attribution: `(c) copyright 2008, Blender Foundation / www.bigbuckbunny.org`.
- **360° footage:** Orion360 1024×512 equirectangular calibration video from `sudotman/360testcontent`. It is fetched temporarily for test execution only and is not bundled with the app or uploaded as a workflow artifact.

The test workflow extracts a single still frame from each downloaded video. Source videos and decoded stills stay in the runner workspace and are not distributed in the installer or uploaded as build artifacts.

## Local run

```bash
npm install
node scripts/prepare-visual-qa-assets.mjs
KINETIX_QA_MEDIA_DIR=artifacts/visual-qa-media KINETIX_QA_REPORT_PATH=artifacts/effect-visual-qa-report.json npm run test:visual-qa
```

On Windows PowerShell:

```powershell
npm install
node scripts/prepare-visual-qa-assets.mjs
$env:KINETIX_QA_MEDIA_DIR = "artifacts/visual-qa-media"
$env:KINETIX_QA_REPORT_PATH = "artifacts/effect-visual-qa-report.json"
npm run test:visual-qa
```

`@napi-rs/canvas` is a development-only Skia-backed Canvas implementation used by the QA runner. It is not part of the packaged Kinetix Editor runtime.
