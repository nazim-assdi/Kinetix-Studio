# Blender Cycles offline render bridge

Kinetix 3D Studio can export its current scene as an embedded-asset GLB and pass it to Blender's Cycles path tracer for a high-quality animated master render.

## Requirements

- Blender 4.x or newer installed separately.
- Kinetix locates Blender on PATH or in common installation folders. Set `BLENDER_PATH` to the executable (or installation folder) if automatic discovery fails; the app can also ask you to locate it.
- The Blender Python API and glTF importer must be present in that installation.
- An AMD GPU requires a supported RDNA1-or-newer HIP device for Cycles GPU rendering. NVIDIA CUDA/OptiX, Intel oneAPI and Apple Metal availability depends on Blender build, GPU and driver. Unsupported devices use CPU rendering.

## Render defaults

- UI-selectable 1920×1080 / 2560×1440 / 3840×2160 output, 512 or 1024 Cycles samples and 24/30/60 FPS; defaults to 1080p, 512 samples and 24 FPS.
- Adaptive sampling with a noise threshold of 0.005 with the Light Tree enabled.
- Runtime-detected denoising: OpenImageDenoise with Accurate prefiltering and albedo/normal guides when available; otherwise OptiX when exposed by Blender; if neither exists, the manifest reports denoising unavailable rather than silently claiming it ran.
- Cycles path tracing, physically based glTF Principled materials, imported lights/cameras and mesh geometry.
- Transparent 16-bit multilayer OpenEXR (ZIP), selecting the actual OpenEXR enum accepted by the installed Blender build; supported Z, position, UV, normal, diffuse, glossy, transmission, emission, environment, shadow, AO, mist, vector, object/material index and Cryptomatte passes are enabled when available.
- Kinetix probes OPTIX, CUDA, HIP, ONEAPI and METAL, enables every compatible device in the selected backend, and reuses that backend across animation frames. If a render fails it tries the other supported GPU backends before using CPU.

Each sequence folder also contains `Kinetix-Scene.glb`, a portable copy of the exact embedded-asset source scene. It is updated atomically only when its SHA-256 changes and is recorded as a relative `sourceAsset` in the manifest. Each frame is written as `frame_000001.exr`, `frame_000002.exr`, and so on, into that folder. `Kinetix-Cycles-Manifest.json` records the render fingerprint, Blender version, device, frame range, samples, colour-management mode, camera, lights, passes and completed frames. Re-running the same job with the same scene/settings skips already validated EXR frames; invalid or stale frames are re-rendered. The Kinetix UI displays per-frame progress and can cancel an active process.

## Colour management

For ACEScg workflow, Kinetix automatically downloads and SHA-256-verifies the official OpenColorIO-Config-ACES 4.0.0 CG config (ACES 2.0 / OCIO 2.5) into the app's user-data cache on first use, then passes it to Blender as `OCIO`. The pinned asset digest is `9e3ec773a7fbc0bb6666e428dedd8ccec4f59b8b6d40506c825cc7a8c02ff2ff`. A custom config can override it with `KINETIX_ACES_OCIO` only when its `scene_linear` role explicitly resolves to ACEScg. If the first-run download is unavailable, Blender's AgX fallback is used and clearly identified in the manifest.

If the OCIO runtime cannot load the downloaded config (for example, an older Blender build), Kinetix probes the configuration before rendering and falls back to Blender's scene-linear working data with AgX. The manifest explicitly labels this as **not ACEScg**. Blender 4.5.4+ or a current Blender 5.x/5.1+ release is recommended for the pinned ACES 2.0/OCIO 2.5 config. A display transform named ACES does not, by itself, mean the working space is ACEScg.

## Current scope and limitations

- This feature renders the animated **3D Studio scene** to a resumable multilayer EXR frame sequence, including the transform keyframes exported by the GLB writer. The resulting display-managed MP4 preview is automatically added to the Project Bin so it can be cut/graded/effected on the standard Kinetix timeline. The complete Kinetix 2D video timeline, its transitions and editor-only effects are still evaluated by the existing Kinetix compositor, not by Cycles.
- It exports the current GLB scene. Kinetix-only simulation data, proprietary Cinema 4D/OFX nodes, unsupported procedural shader graphs and all animation/constraint semantics are not guaranteed to survive GLB interchange.
- The pass set includes supported Z-depth, position, UV, normal, diffuse, glossy, transmission, emission, environment, shadow, AO, mist, vector, object/material index and Cryptomatte passes. Imported/generated lights are assigned through their `Object.lightgroup` property, and the world through `World.lightgroup`, to separate Light Groups when the installed Blender version supports them.
- The EXR frame sequence has local crash-resume and output validation. There is no network render farm yet. The GLB contains exported/embedded geometry, supported Principled materials and textures, cameras, lights and exported transform animations; editor-only simulation/procedural data and proprietary Cinema 4D/OFX graphs still require explicit conversion before they can render in Cycles. ACEScg still requires a valid ACES OCIO config. Production colour-chart and cross-hardware parity validation remains pending.
- The master output folder contains the self-contained `Kinetix-Scene.glb`, transparent multilayer OpenEXR sequence, manifest and display-preview subfolder. A display-managed MP4 preview is generated and placed in Project Bin; once placed on the timeline, existing Kinetix 2D edits/effects/transitions can be applied to that flattened video. The complete editor timeline is still not evaluated inside Cycles itself.
- The separate regular timeline MP4 export is always Master H.264 CRF 16 / slow / AAC 256k, uses exact output dimensions with no supersampling and always passes Master perspective tessellation. Its range is the earliest-to-latest active clip span on visible video and unmuted audio tracks; Work Area and empty composition tail do not override it.
