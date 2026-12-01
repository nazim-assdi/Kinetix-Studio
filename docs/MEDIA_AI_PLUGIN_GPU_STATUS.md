# Media AI, Plug-in and GPU Capability Status

This document separates working editor workflows, runnable architecture milestones and unimplemented compatibility claims.

## Working in the editor

| Feature | Current state | Limits |
| --- | --- | --- |
| Speech-to-text | Gemini Interactions API word timestamps become editable caption cues and SRT. | Requires Gemini API key and network. |
| Still-image object removal | Selected still + layer mask uses Gemini 3.1 Flash Image. | Still images only; generated pixels are not guaranteed pixel-identical outside the selection. |
| Point optical tracking | Decoded video frame patch correlation with measured confidence and keyframe baking. | Tracks a patch, not a person silhouette. |
| Free asset search | Wikimedia Commons search with public-domain/CC licence allow-list and attribution metadata. | Confirm source-page attribution and share-alike requirements. |

## New runnable milestones

### Native OpenFX discovery helper

- native/ofx-host/main.cpp is a native C++ helper process with a JSONL stdin/stdout protocol.
- It links the pinned AcademySoftwareFoundation OpenFX HostSupport SDK and Expat.
- The helper loads user-selected native .ofx bundles, runs the SDK-backed plug-in bootstrap/describe/describe-in-context discovery path, and returns identifiers, labels, versions and contexts.
- Electron exposes a folder picker and launches the helper out of process. The Project dock has an OFX panel to scan and inspect discovered metadata.
- Windows installer packaging builds and includes kinetix-ofx-host.exe; a cross-platform workflow builds and smoke-tests Linux and Windows variants.

**Still missing:** newInstance is intentionally disabled. There is no Kinetix clip/image buffer adapter, effect instance lifecycle, parameter editing, instance.render path, crash recovery test suite or native OFX render integration into the timeline. The current milestone is a real native binary loader and discovery host, not a production effect renderer. Separate-process execution is not a complete security sandbox; loading a vendor bundle runs native code.

### AI person matte in the timeline preview

- MediaPipe Selfie Segmenter runs locally with GPU-first and CPU fallback.
- The AI Matte dock panel accepts a selected normal-speed video clip, exposes confidence thresholds, shows frame progress and allows cancellation.
- Per-frame 8-bit alpha masks and sequence metadata are persisted in IndexedDB; incomplete sequences are deleted on failure/cancellation.
- Program Monitor loads a small window of matte frames around the playhead and applies foreground alpha after layer effects and masks. Full sequences are not retained in renderer RAM.

**Still missing:** optical-flow temporal propagation, scene-cut handling, manual roto brush, edge/hair refinement, hole repair, multi-person/high-motion accuracy, export/cache integration and text-behind-person compositing. The selfie model is a coarse portrait/person mask, not a professional Rotobrush replacement.

### WebGPU render executor

- src/renderer/gpuRenderExecutor.ts creates a real WebGPU device and executes source upload, 2D transform, color adjustment, alpha-mask, alpha-over composite and crossfade transition passes.
- It supports RGBA8 render targets and asynchronous GPU readback to ImageData.
- Unsupported 3D camera/light nodes and unsupported formats fail with explicit errors.

**Still missing:** this executor is not connected to the main timeline renderer. No WebGL2 executor, GPU texture pool/aliasing, full 3D camera/light/shadow pipeline, full effect/transition parity, device-loss fallback, preview/export parity or reference-frame QA is shipped. The main editor continues to use Canvas2D.

## Not implemented / not compatible

| Request | Status |
| --- | --- |
| Sapphire / Continuum / Universe .aex compatibility | Not implemented. .aex is the After Effects plug-in interface and is not an OpenFX binary. |
| Element 3D binary compatibility | Not implemented. Requires vendor-authorised integration or supported interchange/rendered assets. |
| Production native OFX effect rendering | Discovery/load/describe milestone only; instance and frame-buffer render path missing. |
| Professional AI Rotobrush | Person matte generation and preview compositing partial; temporal propagation and matte refinement missing. |
| Text behind moving person | Not implemented. Requires stable person mattes through the entire timeline and export. |
| Generative video object removal | Not implemented; inpainting remains still-image only. |
| Full GPU 3D timeline renderer | WebGPU 2D pass executor exists as a separate API; main sequence renderer and 3D pipeline remain Canvas2D. |

## Verification

- CI tests, TypeScript validation and production bundle.
- Native OFX helper build/smoke test on Windows and Linux.
- Windows installer includes the helper only after its CMake build step succeeds.
- Passing CI does not certify commercial third-party plug-in compatibility, professional roto quality or GPU timeline parity.
