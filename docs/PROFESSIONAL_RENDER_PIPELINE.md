# Kinetix Professional Render Pipeline — Architecture and Acceptance Plan

## Purpose

This document defines the production pipeline target for Kinetix Studio. It separates current, verifiable capabilities from planned work. A feature is not considered complete merely because its setting appears in the UI: it must affect the render, survive save/reopen, have regression coverage, and produce an inspectable output.

## Current baseline (verified from the codebase)

- Project Library and autosave use IndexedDB. Project payloads include composition, tracks, clips, and assets.
- Blob-backed media and managed render URLs are converted to portable data URLs when constructing a saved project payload. This protects portability, but can significantly enlarge project files and is not a project-root/relative-path asset manager.
- Export currently renders frames with the Canvas 2D / 2.5D compositor and streams RGBA frames to the bundled FFmpeg process for H.264/AAC MP4 output.
- Imported Cinema 4D material appearance can be represented by bounded bitmap bakes. This is not an editable reconstruction of arbitrary source shader graphs.
- The current export renderer is not a full physically based path tracer and does not produce native multilayer EXR AOVs.

## Target pipeline

### 1. Project and asset management

**Target**
- A managed project root with a stable folder layout:
  - `Assets/Footage`
  - `Assets/Textures`
  - `Assets/Audio`
  - `Assets/Proxies`
  - `Caches/Alembic`
  - `Caches/OpenVDB`
  - `Renders/Frames`
  - `Renders/Deliverables`
- Store project-relative URIs for managed files, with an explicit external-file option for files outside the project root.
- Record asset identity, content hash, byte size, media type, dimensions, colour profile and relink state.
- Add a missing-media relink workflow. Resolve relative paths against the project root; never silently substitute a different file.
- Define a project-wide scene unit (default centimetres) and explicit conversion at import/export boundaries.

**Acceptance**
- A project can be moved to another folder or computer with its managed assets and reopened without broken links.
- Missing external assets are reported with their original path and can be relinked.
- Alembic, VDB, mesh, camera, light and simulation scales use the declared project unit consistently.

### 2. Colour management

**Target**
- Persist a versioned colour configuration per project.
- Separate source/input transforms, working space, display transform and delivery/output transform.
- Support sRGB/Rec.709 inputs and an ACEScg (AP1, scene-linear) working-space path with a defined display transform.
- Keep preview transforms separate from pixel values used for compositing and export.
- Preserve high-dynamic-range float pixel data through supported render and compositing stages.

**Acceptance**
- Known colour-chart tests pass through import, working-space conversion, preview and export.
- The same scene produces consistent results when reopened and rendered on another supported machine.
- Unsupported media profiles are clearly identified; no silent assumption that every source is sRGB.

**Important implementation constraint**
- The current Canvas 2D output is predominantly 8-bit display-referred RGBA. An ACEScg selector alone would be misleading. A float-capable linear-light render/composite buffer and tested colour transforms are prerequisites.

### 3. Geometry, texture and memory optimisation

**Target**
- Proxy source/override mapping that never changes the original asset identity.
- Instancing for repeated geometry and deterministic LOD selection based on camera distance/screen coverage.
- Texture mipmaps and a texture cache with explicit memory budgets, eviction and source-resolution fallback.
- Optional offline texture transcode/cache formats; a `.tx` label must only be shown when a compatible texture file is actually generated and read.
- Frame/tile memory estimates before rendering, with a safe fallback on low-memory systems.

**Acceptance**
- Proxy on/off produces equivalent framing and animation.
- LOD transitions do not pop visibly at tested camera distances.
- Repeated instances share geometry buffers.
- Texture cache stays within its configured budget and can recover from allocation pressure.

### 4. Look development and lighting

**Target**
- A defined PBR material model with documented metallic/roughness, normal, displacement and emissive inputs.
- Physically meaningful light units, exposure and colour temperature.
- Light groups retained as independently addressable render contributions.
- Scene scale and colour configuration must feed lighting and shading.

**Acceptance**
- Reference material and lighting scenes produce repeatable test renders.
- Light-group intensity/colour can be changed after the initial beauty render without re-rendering unrelated groups.

### 5. Multi-pass rendering / AOVs

**Target**
- Pass registry and output routing for Beauty, Diffuse, Specular, Reflection, Refraction, Emission, Z-Depth, Normal, Object/Material IDs, Motion Vectors and Cryptomatte-compatible IDs.
- Explicit data type, channel layout, colour space and alpha convention for every pass.
- Passes generated from the same scene state and frame sample set.
- Passes exposed to the compositor with metadata and predictable filenames.

**Acceptance**
- Passes recompose to the beauty result within a documented tolerance where the renderer's pass model supports it.
- Depth, normals, IDs and motion vectors have numeric test scenes, not just visual previews.
- Cryptomatte-compatible output is validated by a compatible reader.

### 6. Sampling and denoising

**Target**
- Configurable fixed/adaptive sampling, noise threshold and maximum sample count where the renderer supports stochastic sampling.
- CPU denoising through an optional Open Image Denoise (OIDN) integration when a compatible runtime is available.
- NVIDIA OptiX only when a supported NVIDIA GPU/runtime is detected; otherwise present an explicit unavailable state and CPU alternative.
- Denoising data requirements (albedo/normal guides) recorded in the render manifest.

**Acceptance**
- Denoising is optional, reproducible and does not silently change the source render.
- A benchmark scene records sample count, render time, memory use and image-difference metrics.
- No claim of OptiX support without a real hardware/runtime dispatch test.

### 7. Frame sequence, delivery and render jobs

**Target**
- A frame-first render job with a persistent manifest containing project revision, frame range, resolution, fps, colour configuration, passes, renderer version and asset hashes.
- OpenEXR sequence output (16-bit half or 32-bit float as appropriate), including multipart/multichannel output only when the writer and reader both support it.
- Atomic frame completion: write to a temporary file, validate it, then mark the frame complete.
- Resume only validated frames whose manifest and input hashes still match; invalidate frames after any dependency change.
- MP4/MOV delivery encoding becomes a separate step from the master frame render.
- A local render queue first; network workers/render-farm scheduling only after deterministic job packaging and worker capability checks exist.

**Acceptance**
- Interrupting a render does not corrupt already completed frames.
- Restart skips only validated frames and continues at the first missing/invalid frame.
- A sequence can be re-encoded to another delivery codec without re-rendering the scene.
- Render-farm workers produce identical frame metadata and pass layouts; incompatible workers are rejected before dispatch.

## Delivery phases

1. **Pipeline contract and project metadata:** versioned project units, colour configuration, asset manifest, render manifest and validation.
2. **Managed assets:** project-root folder creation, relative paths, copy/collect, relink and integrity checking.
3. **Float colour/render core:** scene-linear working buffers, tested transforms and display/output transforms.
4. **Renderer capabilities:** PBR lighting, instancing, LOD, texture cache and supported AOV generation.
5. **Master outputs:** validated OpenEXR frame sequence, atomic completion and resume.
6. **Denoising and distributed jobs:** OIDN/OptiX capability detection, local queue and then network workers.

## Non-goals for a superficial implementation

- Do not label the existing Canvas renderer as a path tracer or physically based renderer.
- Do not show ACEScg, Cryptomatte, OptiX, OIDN, multilayer EXR or render-farm support until the relevant code path is executable and tested.
- Do not treat a rendered PNG/MP4 as a multilayer EXR master.
- Do not claim file portability when a project still depends on an uncollected external path.
- Do not resume from unvalidated or stale cached frames.

## Test scenes required

- Colour chart with known sRGB and scene-linear reference values.
- Unit/scale scene containing a measured cube, camera, light and Alembic/VDB cache.
- Repeated instanced objects at multiple LOD distances.
- PBR material ball with diffuse, metal, roughness, normal and emissive maps.
- AOV scene with separate lights, object IDs, material IDs, depth and motion.
- Long frame sequence interrupted at multiple points to validate atomic frame writes and resume.
- Memory-pressure scene with large textures and a defined low-memory fallback.


## Implemented offline renderer: Blender Cycles 3D Studio animation sequence

The current feature branch includes an offline Blender Cycles path-traced animation route for the 3D Studio scene:

- 3D Studio exports visible geometry, supported Principled materials/textures, cameras, lights and transform keyframes to an embedded-asset GLB. The desktop bridge launches an installed Blender executable in background mode.
- Cycles defaults to 1920×1080, 512 samples and 24 FPS; 1440p/4K, 1024 samples and 30/60 FPS are selectable in 3D Studio. Adaptive noise threshold is 0.005 with Light Tree. The frame renderer writes transparent 16-bit multilayer OpenEXR (ZIP), using the multilayer format enum actually accepted by the installed Blender build. This handles Blender 4.x legacy enums and Blender 5.x media-type/dynamic enum variants.
- Denoising is detected at runtime: OpenImageDenoise with Albedo+Normal, Accurate prefiltering and High quality when available; OptiX is used only when Blender exposes it; otherwise denoising is reported as unavailable and is not falsely marked enabled.
- Supported Z, position, UV, normal, diffuse, glossy, transmission, emission, environment, shadow, ambient-occlusion, mist, vector, object/material index and Cryptomatte passes are enabled where the installed Blender API exposes them. Object/material IDs are assigned deterministically. Imported/generated light Objects and the World are assigned through Blender's Object.lightgroup and World.lightgroup properties, respectively, where supported.
- glTF coordinates are kept in Metric/Meters (1 Blender unit = 1 meter). The exporter embeds the GLB scene assets, avoiding broken external texture paths for the supported glTF data. The exact source GLB is archived as `Kinetix-Scene.glb` beside the EXR frames; it is hash-checked and atomically replaced only when the scene changes, and the manifest stores its relative path.
- GPU selection probes OPTIX, CUDA, HIP, ONEAPI and METAL. It enables all compatible devices on the chosen backend, retries other available backends after a render failure, removes partial frame files before retry and uses CPU as the final fallback. The successful backend is reused for subsequent frames. Actual support still depends on installed GPU, driver and Blender build.
- Each frame is saved to a temporary filename, checked for a valid OpenEXR signature, then atomically promoted. A job fingerprint includes the source GLB, frame range, FPS, quality and Blender version; only validated frames from a matching job are skipped on resume. The UI receives progress events and supports cancellation.
- A display-managed PNG preview is derived from each EXR through Blender's active view transform. Bundled FFmpeg creates a BT.709 MP4 preview and registers it in Kinetix Project Bin. That preview can be edited on the regular timeline while the EXR sequence remains the master output.
- For ACEScg, the desktop bridge downloads the official OpenColorIO-Config-ACES 4.0.0 CG config (ACES 2.0 / OCIO 2.5), verifies its pinned SHA-256 digest, caches it in user data and probes whether the installed Blender/OCIO runtime can load it. A custom config is accepted only when its `scene_linear` role identifies ACEScg. If download, validation or runtime compatibility fails, Blender scene-linear + AgX is used and manifest labels it as not ACEScg.

**Scope boundary:** this route renders the animated 3D Studio GLB scene, not the entire Kinetix 2D video timeline. It does not convert Kinetix editor-only effects/transitions, particle/volume/simulation solvers, proprietary Cinema 4D/OFX nodes or every procedural shader into Cycles equivalents. The resulting MP4 preview can be placed on the existing timeline for normal Kinetix 2D editing/effects, but this does not mean those effects were rendered by Cycles. There is no network render farm yet. Cross-hardware visual parity, production colour-chart validation and rendering on the user's own GPU/Blender installation remain pending until verified on target hardware.

- Scene 3D Studio provides render-size/sample/FPS controls instead of hardcoding a single output mode; 1080p/512/24 is the conservative default, with 1440p/4K and 1024-sample choices for machines with sufficient memory and compute.

- GPU selection now probes OPTIX, CUDA, HIP, ONEAPI and METAL in order, enables all compatible devices in the selected backend, then retries alternate available GPU backends after a device/render failure before falling back to CPU. The successful backend is reused for subsequent frames in the sequence.


## Timeline MP4 master export settings

The ordinary Kinetix video timeline remains a separate compositor/FFmpeg path, not a Cycles shader graph. That route is locked to **H.264 CRF 16 / slow preset / AAC 256k** for every MP4 export. Rendering uses the exact selected delivery resolution, renderScale=1 (no 1.05×/1.15× backing-store supersampling) and Master 3D perspective tessellation. The quality selector is removed so lower encode profiles cannot be selected accidentally.

The export range is derived from actual active timeline content:
- visible video tracks, respecting video-track solo state;
- unmuted audio tracks, respecting solo selection;
- earliest active clip start through latest active clip end.

The Work Area range and unused composition duration are not used as export overrides. Hidden, muted, solo-excluded or off-timeline clips do not extend the export duration. The audio renderer receives the same timeline range, while its existing mute/solo processing still controls the mixed sound.

- Resume identity now fingerprints the source GLB, Blender version, selected backend/device, OCIO config content hash, display exposure/gamma/look, resolution/FPS/frame range, denoiser, sample count, EXR format and AOV/light-group configuration. A change to any of these settings forces affected frames to be rendered again rather than reusing incompatible output.
