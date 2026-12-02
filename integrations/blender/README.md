# Blender Cycles offline render bridge

Kinetix 3D Studio can export its current scene as an embedded-asset GLB and pass it to Blender's Cycles path tracer for a still-frame master render.

## Requirements

- Blender 4.x or newer installed separately.
- Kinetix locates Blender on PATH or in common installation folders. Set `BLENDER_PATH` to the executable (or installation folder) if automatic discovery fails; the app can also ask you to locate it.
- The Blender Python API and glTF importer must be present in that installation.
- An AMD GPU requires a supported RDNA1-or-newer HIP device for Cycles GPU rendering. NVIDIA CUDA/OptiX, Intel oneAPI and Apple Metal availability depends on Blender build, GPU and driver. Unsupported devices use CPU rendering.

## Render defaults

- 1920 × 1080, 512 Cycles samples.
- Adaptive sampling with a noise threshold of 0.005 with the Light Tree enabled.
- OpenImageDenoise with accurate prefiltering and albedo/normal guides.
- Cycles path tracing, physically based glTF Principled materials, imported lights/cameras and mesh geometry.
- 16-bit multilayer OpenEXR (ZIP), with available Z, normal, diffuse, glossy, transmission, emission, environment, shadow, ambient-occlusion, vector and Cryptomatte object/material/asset passes enabled where supported.
- GPU is selected when a supported backend/device is found; failed GPU renders are retried on CPU.

The render produces a `.kinetix.json` manifest beside the EXR recording Blender version, selected device, samples, colour-management mode, camera, lights and enabled passes.

## Colour management

For ACEScg workflow, set `KINETIX_ACES_OCIO` to a valid OpenColorIO config whose `scene_linear` role explicitly resolves to ACEScg. The app passes that config to Blender as `OCIO`.

Without such a config, the render uses Blender's scene-linear working data and AgX display transform when available. The manifest explicitly labels this as **not ACEScg**. A display transform named ACES does not, by itself, mean the working space is ACEScg.

## Current scope and limitations

- This feature renders the current **3D Studio scene as one still image**. It does not render the full Kinetix 2D video timeline, transitions, video effects or the animated sequence.
- It exports the current GLB scene. Kinetix-only simulation data, proprietary Cinema 4D/OFX nodes, unsupported procedural shader graphs and all animation/constraint semantics are not guaranteed to survive GLB interchange.
- The current pass set is Blender's supported render-layer AOV set. A pass is enabled only when that Blender version exposes the corresponding setting.
- No network render farm, automatic asset collection/relink manager, crash-resume frame sequence or production-verified OCIO colour chart validation is included yet.
- The master output is OpenEXR. MP4 delivery remains the separate Kinetix timeline compositor and FFmpeg encoder path.
