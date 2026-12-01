# Media AI, Plug-in and GPU Capability Status

This document distinguishes working features from architecture foundations and unimplemented integrations. A catalogue entry or an AI button is not proof that a processing pipeline exists.

## Working in the current editor branch

| Feature | Current implementation | Scope / constraints |
| --- | --- | --- |
| Audio transcription | POST /api/transcribe uses Gemini Interactions API word-level timestamp annotations and creates measured caption cues/SRT. | Requires a Gemini API key and network access. Video audio must first be extracted to a timeline audio clip. |
| Still-image object removal | POST /api/ai-inpaint uses a selected still image and active layer mask with Gemini 3.1 Flash Image. | Still images only; generated pixels are not guaranteed to preserve all unmasked pixels exactly. |
| Point-based optical motion tracking | Decodes video frames and searches a selected patch using normalized cross-correlation, measured confidence and keyframe baking. | Tracks a point/patch, not a person silhouette. |
| Free asset search | Wikimedia Commons search filtered to reusable public-domain/CC licences, retaining creator/licence/source metadata. | Users must still check source-page attribution and share-alike obligations. |
| Native JavaScript effect extensions | src/engine/effectPlugins.ts provides a validated in-app Canvas2D extension API. | Not an OpenFX loader and cannot load After Effects .aex binaries. |

## Architecture foundations added

### Native OpenFX host

The branch contains a versioned renderer-to-helper protocol contract in src/engine/nativeOfxProtocol.ts and a process/security/SDK architecture in native/ofx-host/ARCHITECTURE.md. It validates helper handshake metadata, API versions, pixel formats, shared-memory plane bounds, plug-in descriptors and explicit user trust. The control plane is JSONL over stdio; image planes use opaque shared-memory handles.

The native C++ helper, dynamic library loading, OpenFX suite implementations and actual image-effect render actions are not shipped yet. This is not an operational OFX host and it does not load .ofx plug-ins today.

### AI person segmentation

The branch includes an on-device MediaPipe Selfie Segmenter adapter in src/engine/personSegmentation.ts, GPU-first/CPU-fallback initialisation, strictly increasing video timestamps, confidence-to-alpha conversion, cancellation, decode timeout and sequential frame-to-matte streaming through a caller-owned sink.

The model and WASM runtime are fetched from pinned CDN/model paths on first use; inference runs locally after loading. The matte pipeline is not yet connected to a UI, persistent IndexedDB/Electron cache, main timeline compositor or export path. Optical-flow temporal propagation, manual matte painting, hair/edge refinement, occlusion review and scene-cut handling are still missing. The model targets prominent people and is not a general multi-person professional roto system.

### GPU timeline render graph

The branch contains a backend-neutral dependency graph compiler in src/renderer/gpuRenderGraph.ts. It validates resource producers, dependency order and cycles, calculates pass lifetimes and defines WebGPU → WebGL2 → Canvas2D backend selection. See docs/GPU_TIMELINE_RENDERER_ARCHITECTURE.md.

The main sequence renderer remains renderCompositionFrame in src/renderer/canvasRenderer.ts. The graph compiler does not issue GPU commands. No WebGPU/WebGL2 render-pass executor, texture pool, GPU 3D camera/light pipeline or preview/export parity implementation has shipped. Canvas2D remains the active renderer.

## Not implemented

| Requested system | Status |
| --- | --- |
| Sapphire / Continuum / Universe .aex and Element 3D binary compatibility | Not implemented. Vendor/Adobe proprietary ABI and licensing; OFX does not make .aex compatible. |
| Production native OpenFX host | Architecture/protocol defined; native helper, binary loader, OFX suites and real effect rendering are not shipped. |
| Production AI Rotobrush / person segmentation | Model adapter and sequential matte generation added; UI, persistent cache, temporal propagation, roto refinement and timeline/export integration missing. |
| Text behind a moving person | Not implemented; requires a foreground matte compositing node in the main timeline. |
| Generative video object removal | Not implemented; current inpainting is still-image only. |
| Full GPU 3D timeline renderer | Graph compiler/architecture added; GPU execution, 3D camera/light passes and export parity not implemented. |

## Verification

- Existing engine tests continue to cover keyframes, masks, point tracking, transcription and media licensing.
- New architecture tests cover OFX handshake/trust/shared-memory contracts, person matte alpha conversion and GPU graph dependency/lifetime planning.
- CI runs tests, TypeScript validation and production bundling.
- A passing build does not certify a native OFX host, finished Rotobrush or GPU timeline renderer.
