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


## Implemented offline renderer: Blender Cycles 3D Studio stills

The current feature branch includes an optional Blender Cycles path-traced still-frame route for the 3D Studio scene:

- 3D Studio exports its current visible scene to an embedded-asset GLB. The desktop bridge invokes an installed Blender executable in background mode.
- Blender imports the GLB and renders with Cycles using 512-sample adaptive sampling, Light Tree, accurately prefiltered OpenImageDenoise, and a 16-bit multilayer OpenEXR file. The bridge enables the supported Z, normal, diffuse, glossy, transmission, emission, environment, shadow, ambient-occlusion, vector and Cryptomatte passes where exposed by the installed Blender version.
- A supported GPU backend/device is selected when available; a failed GPU render is retried on CPU. Blender must be installed separately. GPU backend support is hardware/driver-specific.
- ACEScg is only selected when an external OCIO config is supplied and its `scene_linear` role explicitly points to ACEScg. Otherwise the pipeline uses Blender's scene-linear working data with its available display transform (normally AgX) and is explicitly not labelled ACEScg.

**Scope boundary:** this first Cycles integration renders one still frame from the current 3D Studio GLB. It does not yet render the complete 2D video timeline, animated 3D sequence, Kinetix transitions/effects, or edit-ready multilayer AOV compositing inside Kinetix. MP4 timeline output remains the Canvas 2D/2.5D compositor plus FFmpeg encoder. The Cycles sequence export depends on the subset of scene/material/animation data that the GLB exporter can preserve; it currently exports transform animation, not all editor-only simulations, procedural nodes, material keyframes or proprietary shader graphs.

- The 3D Studio default is 512 Cycles samples with a 0.005 adaptive noise threshold, Light Tree and Accurate OpenImageDenoise prefiltering; users may adjust scene complexity or resolution externally if memory/time is constrained.

- The Cycles bridge computes a render fingerprint from the GLB, frame range, FPS, quality settings and Blender version. It resumes only frames with a valid OpenEXR signature from a matching job, writes each new frame to a temporary file and atomically promotes it after validation.
- Progress events are emitted per rendered or skipped frame; the desktop app can cancel the active Blender process. A successful job writes a complete manifest only after every frame has passed validation.

- ACES configuration source is pinned to the official OpenColorIO-Config-ACES v4.0.0 release asset with SHA-256 validation before caching; the application does not trust an unverified downloaded config.

- A display-managed BT.709 MP4 preview is built from PNGs derived from the completed EXR renders and registered in the Kinetix Project Bin. The MP4 can be edited in the regular timeline, while the multilayer EXR remains the unflattened master.
- Blender view layers receive per-light and world Light Groups where available. Object and material pass indices are assigned deterministically, and supported position/UV/depth/normal/vector/cryptomatte AOVs are enabled.
- The imported glTF scene is explicitly configured for metric units with one Blender unit equal to one meter; no arbitrary rescaling is applied to imported geometry.
