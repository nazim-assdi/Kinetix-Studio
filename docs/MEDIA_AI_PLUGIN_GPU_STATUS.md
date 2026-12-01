# Media AI, Plug-in and GPU Capability Status

This document distinguishes working native features from integration boundaries and unimplemented systems. A catalogue entry or an AI button is not proof that a media-processing pipeline exists.

## Working in the current editor branch

| Feature | Current implementation | Scope / constraints |
| --- | --- | --- |
| Audio transcription | POST /api/transcribe uses the Gemini Interactions API with verbatim word-level timestamp mode, parses word_info annotations and groups measured offsets into caption cues/SRT. | Requires a Gemini API key and network access. The model currently lists a free tier; paid tier usage is metered. This app caps one audio file at 13 MB and checks the model's 30-minute word-timestamp limit. Timeline audio clips are supported; video audio must first be extracted to an audio clip. |
| Still-image object removal | POST /api/ai-inpaint sends a selected image and the active layer mask to Gemini 3.1 Flash Image; the generated still is added to the project and replaces the selected image layer. | Still images only. It is generative, so unmasked pixels are requested to be preserved but pixel-perfect preservation is not guaranteed. It is not video object removal or frame-to-frame tracking. |
| Point-based optical motion tracking | analyzeVideoMotionTrack decodes actual video frames and searches a selected image patch with normalized cross-correlation. Measured confidence is stored with each point and the points can be baked to a target layer. | Tracks a point/patch, not a person silhouette. Cross-origin remote footage may block pixel access; local imported footage is preferred. Low correlation fails instead of inventing movement. |
| Free asset search | Wikimedia Commons search is filtered through evaluateReusableMediaLicense. It allows Public Domain/CC0, CC BY, CC BY-SA and GFDL; excludes non-commercial, no-derivatives, unrecognized licences and CC assets without creator attribution. | Creator, licence, licence URL and source-page URL are retained in the Project Asset. Licence data is metadata supplied by the source; users should still check the source page and comply with attribution/share-alike obligations. |
| Native JavaScript effect extensions | src/engine/effectPlugins.ts provides a validated in-app Canvas2D effect registration/render API. | This is Kinetix's JavaScript effect API. It is not an OpenFX loader and it cannot load After Effects .aex binaries. |

## Not implemented — do not mark these as Available

### Sapphire / Continuum / Universe .aex and Element 3D binary compatibility

There is no compatible browser-side loader for these After Effects plug-in binaries. They are compiled against Adobe's After Effects plug-in SDK/ABI and may depend on vendor runtimes, licensing, GPU APIs and host-specific services. OpenFX is a different plug-in interface; an OFX host does not make an .aex plug-in compatible. Element 3D is also a proprietary plug-in, not a generic interchange format.

A future integration must use a vendor-supported SDK/licence or a supported interchange route (for example rendered media, image sequences, cameras/geometry formats where the vendor permits it). It must not attempt to load unknown native binaries inside the renderer process.

### Native OpenFX host

The current effect plug-in SDK is a JavaScript Canvas2D API. It does not implement the OpenFX C/C++ host suites, image-effect render actions, clip/image memory suites, parameter suites, threading, multi-resolution/tile support, GPU render suites or binary discovery/loading.

A real OFX host requires a native C++ host process or isolated helper, versioned OpenFX headers/runtime, suite implementations, pixel format/colour management, plug-in crash isolation, explicit trust controls and a cross-platform packaging/signing strategy. This is a separate native subsystem, not a React component.

### AI Rotobrush / person segmentation and text behind a moving person

The current mask is a manually editable geometric layer mask. The optical tracker follows one selected point/patch. Neither produces a person matte.

Person-aware rotoscoping needs an image/video segmentation model, frame-by-frame masks, temporal propagation, occlusion handling, edge refinement, confidence review and a mask sequence cache. Text-behind-person additionally needs that foreground matte composited in front of the text while keeping the background plate behind it. This pipeline is not implemented.

### Full GPU 3D renderer in the main timeline

The main sequence renderer remains renderCompositionFrame in src/renderer/canvasRenderer.ts, which obtains a Canvas2D context and performs its current projection/compositing work on the CPU. The separate 3D workspace uses Three.js, but that does not mean the main timeline is a complete GPU 3D compositor.

A replacement must move timeline layer textures, camera projection, lights, PBR materials, shadows, masks/mattes, blend modes, effects, transitions and final output into a WebGL2/WebGPU render graph, with deterministic export parity and CPU/software fallback for unsupported hardware. It needs dedicated image/effect regression tests and reference-frame comparison before it can replace the existing renderer.

## Verification performed

- Engine tests cover automatic keyframes, mask interpolation, measured-point baking and the media licence allow-list. New architecture tests cover OFX handshake/trust/shared-memory contracts, person matte alpha conversion and GPU graph dependency/lifetime planning.
- CI runs TypeScript validation and production bundling.
- The effect visual QA workflow renders the bundled effect catalog against licensed test footage on Ubuntu and Windows.
- A passing build or visual-QA run does not certify vendor binary compatibility, temporal person segmentation or a GPU timeline renderer; those remain explicitly unimplemented above.
