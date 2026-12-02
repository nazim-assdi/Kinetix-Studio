# Media AI, Plug-in and GPU Capability Status

This document separates working editor workflows, verified native subsystems and capabilities that still require full timeline integration or vendor support.

## Working media features

| Feature | Current state | Limits |
| --- | --- | --- |
| Speech-to-text | Gemini Interactions API word timestamps become editable caption cues and SRT. | Requires Gemini API key and network. |
| Still-image object removal | Selected still + layer mask uses Gemini 3.1 Flash Image. | Still images only; generated pixels are not guaranteed pixel-identical outside the selection. |
| Point optical tracking | Decoded video frame patch correlation with measured confidence and keyframe baking. | Tracks a patch, not a person silhouette. |
| Free media | Wikimedia Commons reusable-licence filtering with attribution metadata. | Confirm source-page attribution and share-alike requirements. |

## Native OpenFX host — working Filter RGBA8 render milestone

- A separate native C++ helper is built against the pinned AcademySoftwareFoundation OpenFX HostSupport SDK and Expat.
- The Electron OFX dock lets the user choose a plug-in folder. The helper loads selected .ofx bundles and runs SDK-backed load/describe/context discovery.
- The helper exposes host.handshake, plugin.scan, plugin.render and host.shutdown over newline-delimited JSON.
- plugin.render currently creates a Filter-context instance, calls create-instance, clip-preferences, begin-render, ROI, render and end-render actions, and exchanges a real top-down RGBA8 frame through temporary files.
- The OFX dock can render a test frame or process a selected still-image clip through a discovered Filter-context plugin. The native RGBA8 output is previewed, then can be applied to the selected clip as a new PNG asset; the original source asset remains in Project Bin.
- CI builds the helper on Windows and Linux and runs the official OpenFX Invert test bundle. The smoke test checks every output pixel against the expected inverted RGBA8 values.

**Still missing:** connecting a selected OFX plugin to a timeline clip as a persistent effect, dynamic parameter editing/keyframes, a project-managed plug-in cache, full plug-in lifecycle across playback, export integration, float/half formats, multi-resolution/tiles/temporal access, GPU suites, crash recovery and production third-party certification. The native helper runs user-selected native code in a separate process; this is not a complete OS security sandbox. Rendering currently uses per-request temporary frame files, not the shared-memory transport contract.

## AI person matte — preview, manual frame refinement and export cache hydration

- MediaPipe Selfie Segmenter runs locally with GPU-first and CPU fallback.
- The AI Matte dock supports clip segmentation, confidence thresholds, progress/cancel, per-frame IndexedDB storage and clip metadata.
- Confidence-edge temporal stabilisation uses coarse local block-matching optical flow to warp previous alpha into the current frame; low-correlation scene cuts reset propagation.
- Manual Roto Brush provides per-frame Add/Erase strokes and brush size; edits persist to IndexedDB and increment the matte revision.
- Program Monitor loads matte frames around the playhead, applies foreground alpha and invalidates its cache after edits.
- Snapshot export and offline video export hydrate the requested matte frame from IndexedDB before each Canvas2D render. Missing frame data aborts the export with an explicit error rather than silently dropping the matte.

**Still missing:** manual stroke propagation between frames, hair/edge decontamination, hole repair, chatter reduction, accurate multi-person/fast-motion handling, reverse/speed-ramp support and professional Rotobrush quality. The current block-matching optical flow is a coarse CPU approximation, not a production dense optical-flow engine. The model targets prominent people/portrait footage.

## GPU timeline compositor — shared preview and export path

- `src/renderer/gpuRenderGraph.ts` validates the active timeline render graph, dependencies and texture lifetimes.
- `src/renderer/gpuRenderExecutor.ts` requests a high-performance WebGPU device and runs RGBA8 source-upload, linear RGBA16F conversion, transition, composite/blend, supported adjustment and tone-map/output passes.
- `src/renderer/gpuTimelineRenderer.ts` builds the frame graph from visible/solo video tracks, clip ordering, track mattes, edit-point transitions and supported adjustment layers.
- The existing clip renderer rasterizes each media/geometry/effect layer into an isolated transparent surface so existing text, vector, video, mask/person-matte, 3D projection and legacy per-clip effects retain their behaviour. Those source layers are uploaded to the GPU; the timeline compositor and supported frame passes run in WebGPU.
- GPU passes support normal source-over, multiply, screen, overlay and add blend modes; cross-dissolve, dip-black, dip-white, wipe, push and zoom transitions; one supported brightness/exposure/contrast/saturation or black-and-white adjustment effect per layer (stacked or advanced effects use CPU fallback); and linear-to-sRGB output encoding; ACES is not forced on SDR source material.
- Program Monitor uses GPU-first rendering by default in the Active Camera view, including playback. The GPU device is reused and stale asynchronous frames are discarded. Selection/guide overlays and unsupported passes use the Canvas2D compatibility renderer.
- PNG snapshot and offline MP4 frame generation call the same GPU timeline renderer. One WebGPU executor is reused over the export frames and released on success, failure or cancellation. MP4 frames are read back as RGBA8 and passed to the existing native FFmpeg H.264/AAC encoder; timeline audio mix/mux remains unchanged.
- If WebGPU is not available or device creation, a graph pass or readback fails, Program Monitor and export switch to the Canvas2D reference renderer. An unsupported adjustment effect switches the current export to CPU fallback instead of silently omitting the effect.

**Remaining GPU limits:** This is a hybrid GPU timeline compositor, not an all-GPU media engine. Browser image/video decode and seeking remain CPU/browser-managed; layer rasterization for text, vectors, clip effects, detailed LUT/color-grade, masks/person mattes and 3D projection remains on the Canvas2D reference path before GPU upload. Only the listed adjustment kernels have native GPU passes. There is no WebGL2 executor, GPU-native 3D mesh/camera/shadow pipeline, native OpenFX-to-WebGPU texture interop, GPU audio processing or HDR/10-bit output. Final composition and current FFmpeg input are SDR RGBA8 after RGBA16F working composition. Actual GPU hardware acceleration depends on the browser/driver adapter and must be checked on the target PC; a software WebGPU adapter is not evidence of hardware acceleration.

## Proprietary compatibility boundary

| Requested system | Status |
| --- | --- |
| Sapphire / Continuum / Universe .aex binaries | Not compatible. After Effects .aex and OpenFX .ofx are different plug-in interfaces. |
| Element 3D binary compatibility | Not implemented; requires a vendor-authorised integration or supported interchange. |
| Production native OFX timeline effects | The Filter-context RGBA8 render action works, but persistent timeline effect integration and broader suite/format support remain. |
| Professional AI Rotobrush | Person matte preview, per-frame brush refinement and export hydration work; temporal optical-flow refinement and professional edge quality remain. |
| Text behind moving person | Not implemented as a dedicated foreground/text/background compositing workflow. |
| Generative video object removal | Not implemented; current inpainting is still-image only. |
| Full GPU 3D timeline renderer | Shared WebGPU timeline compositor, supported transitions/adjustments and preview/PNG/MP4 frame assembly are implemented. Per-clip layer rasterization, browser decoding, masks, 3D projection and most legacy effects remain on the Canvas2D reference path. |

## Verification

- Standard CI: engine tests, TypeScript validation and production bundle.
- Native OpenFX workflow: Windows/Linux CMake build, official test-plugin scan, Filter instance lifecycle and exact RGBA8 pixel output.
- Visual QA: Windows/Linux real-footage and bundled-effect test stacks.
- Windows installer workflow retries transient FFmpeg release-asset download failures before building the packaged application.
- Passing CI does not certify every commercial OFX plug-in, production Rotobrush quality or full GPU timeline parity.
