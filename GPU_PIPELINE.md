# Kinetix Editor GPU pipeline

This branch now has an active per-clip WebGPU frame graph for the Program Monitor and a separate native Windows interoperability layer. The graph runs only for the active camera view when the frame has no edit-point transition, track matte or adjustment layer; unsupported media/effects still use the editor's fallback paths.

## Active renderer paths

- **Per-clip compositing:** each eligible timeline clip is emitted as an ordered GPU layer with its own texture, grade, matte and optional projected vertex mesh. The compositor uses one WebGPU device, one command encoder per frame and a shared depth attachment across clip passes. Image/video sources and some unsupported vector variants still enter as a Canvas surface before upload; this is not yet a universal GPU-native source renderer.
- **Vector shape/path geometry:** eligible filled shape and path clips are triangulated/tessellated into triangle meshes and sent to the WebGPU compositor. Simple path bezier curves are sampled into GPU geometry. Dashed, trimmed, open-outline-only and selected special shapes still use Canvas fallback. Extruded 3D shapes include front, back and side mesh faces.
- **Text geometry:** import TTF/OTF/WOFF font files through the toolbar or Project Bin. Static text using an imported font is converted from OpenType glyph contours into GPU triangles, preserving glyph counters such as the holes in O/A/P. Text fill, outline, optional background and 3D extrusion faces are sent through the clip graph. Animated text and system fonts without an imported font binary stay on Canvas 2D; imported font assets are currently session-local and must be re-imported after reopening the app.
- **WGSL clip effects and grades:** the shader supports exposure, contrast, saturation, hue rotation, five-tap blur, chromatic shift, wave displacement, glitch slicing, film grain, vignette, tint, pixelation, posterize, sharpen, halation, glow, drop-shadow and lens-flare approximations, chroma-key alpha, opacity, matte/inverted matte and depth-tested textured geometry. Imported .cube LUTs are uploaded as 3D GPU textures. RGB master/red/green/blue curves and feathered HSL Secondary are evaluated in WGSL, avoiding the previous CPU pixel readback on this eligible path. More advanced effects such as lens flare, some glow/drop-shadow looks, custom warps, transitions, adjustment layers, advanced glow/shadow controls and several pixel-processing effects still fall back to Canvas.
- **3D scene data:** parent/world transforms and active-camera projection are converted into 3D clip-plane and vector/text mesh vertices. Extruded vector/text surfaces include front/back/sides and use the compositor's shared depth attachment. This is a partial editor scene-graph mesh path, not yet a general arbitrary-mesh/material/light/shadow renderer fed by every object in the project. `webgpu3dRenderer.ts` still contains a separate mesh rasterizer and shadow-map stage that is not yet the active renderer for the complete scene.
- **MP4 WebCodecs playback:** imported MP4/M4V/MOV assets retain their source Blob. MP4Box extracts timestamped samples and codec configuration; the persistent WebCodecs playback session decodes forward from keyframes with bounded queue backpressure and a small decoded-frame cache. Paused seeking also starts at a preceding sync sample. WebCodecs is configured to prefer hardware decoding, but the browser may choose software. Unsupported codecs, large files above the 256 MB demux limit, reverse playback and decoder failures use HTMLVideoElement fallback. Other container formats are not yet demuxed through MP4Box.
- **Direct VideoFrame input:** for eligible decoded MP4 frames with no matte/chroma-key/unsupported CPU effects, the clip renderer passes the VideoFrame itself to the compositor. The compositor imports it with `GPUDevice.importExternalTexture`, binds a `texture_external` WGSL pipeline and samples it directly; it does not first copy the frame into a `texture_2d` or Canvas surface. Frames that do not meet the eligibility checks keep the regular `copyExternalImageToTexture` or Canvas fallback. This is the browser WebGPU VideoFrame path, not the separate native OpenFX/D3D11 shared-memory path; it does not prove that the browser/driver performs no internal copies.
- **Audio:** the DSP AudioWorklet is connected after the existing EQ/compressor/pan/gain nodes, with Web Audio fallback.
- **Export:** browser timeline capture is still encoded to WebM first, then optionally passed to installed FFmpeg for H.264 with NVENC/AMF/QSV when available. Direct native GPU encoding from the compositor output is not yet implemented.

## OpenFX timeline rendering and shared-texture path

The Windows desktop build now runs a persistent native OpenFX service process. It scans trusted plug-in folders, supports the OpenFX Filter context, calls Load/Describe/DescribeInContext, creates one retained plug-in instance per `clipId:effectId`, and brackets its clip lifetime with BeginSequenceRender/EndSequenceRender, OpenGL context attach/detach where supported, CreateInstance/DestroyInstance. The renderer requests timeline frames over Electron IPC and the helper serializes requests through that retained instance. Removing the effect or closing the editor destroys its retained instance; helper shutdown releases all remaining bundles and shared frames.

The Inspector exposes scalar Double, Integer, Boolean and Choice controls using descriptor defaults/ranges/options. Animated scalar values are evaluated at clip-local time and sent with each frame. The current bridge intentionally permits one native OpenFX Filter effect per clip. Generator, Transition, General and other contexts, vendor custom UI, string/vector/color/parametric parameters, and OFX temporal/multi-clip connection semantics are not yet supported.

### OpenGL plug-in output to the active WebGPU compositor

For a plug-in that advertises OpenGL render support, and only when the Windows driver exposes a compatible WGL/D3D interop path, the host creates a BGRA D3D11 NT shared texture, registers that texture as a WGL_NV_DX_interop OpenGL texture, attaches it to an FBO, and gives the plug-in the output texture for its Render action. After GL completion and unlock, the helper duplicates the NT handle into the Electron main process. Electron 45.5.0's experimental `sharedTexture.importSharedTexture()` imports the handle and `sendSharedTexture()` transfers a VideoFrame to the renderer. The Program Monitor receives the VideoFrame and passes it directly to its active WebGPU compositor, which calls `GPUDevice.importExternalTexture()` and samples it through the `texture_external` shader path. The renderer does not read back or re-upload the OpenFX output pixels through a Canvas/CPU buffer on this compatible OpenGL route.

This is a **shared-texture output path**, not a claim that every operation in the entire timeline is universally zero-copy. The timeline input currently enters the native helper as an RGBA frame read from the renderer's layer surface and is uploaded as an OpenGL input texture. CPU-only OpenFX plug-ins render to host RGBA memory and then upload to the D3D11 shared output surface; the UI reports that as `cpu-upload-to-shared-texture`, not as zero-copy. Optional-OpenGL plug-ins can fall back to that CPU path when WGL interop is unavailable. A plug-in that requires OpenGL is reported unsupported if the driver cannot provide the required context/interoperability. The native output frame remains alive until Electron reports that all imported VideoFrame references have been released.

### Hardware and compatibility boundaries

- The browser JavaScript `GPUDevice` is not exposed as a native `WGPUDevice`. The runtime therefore uses Electron's supported shared-texture-to-VideoFrame transfer path rather than pretending the optional Dawn adapter is connected to Chromium's device.
- The separate Dawn `SharedTextureMemory` adapter remains optional infrastructure; it is not needed by this Electron VideoFrame route and is not the path currently used by the editor.
- The path currently targets Windows, 2D clips, the active Program Monitor camera view, and OpenFX Filter-context effects. Non-active camera angles and 3D timeline clips do not invoke the native bridge.
- The OpenGL zero-copy output route requires a compatible GPU driver and WGL_NV_DX_interop support for the D3D11 device used by the helper. Multi-adapter systems, remote desktops, Microsoft Basic Render Driver/WARP and unsupported drivers may not provide this. A software-only CI adapter explicitly reports the shared-texture test as skipped; this is not counted as hardware interop success.
- Electron's shared-texture APIs are experimental and are tied to the Electron version in the package. The Windows installer build includes the native helper and bridge; a physical GPU/plug-in smoke test is still needed on the target PC.

The CI builds the native host and sample OpenFX DLL, verifies the shared-texture self-test where the runner supports it (or emits an explicit software-adapter skip), verifies plug-in discovery/Describe/Filter-context/parameter metadata and render smoke output, and starts the persistent service to check CreateInstance, instance reuse, and DestroyInstance. This does not replace testing a real vendor OpenFX plug-in on the target GPU.

## Build and verify (Windows)

```powershell
npm install
npm run native:build
npm test
npm run lint
npm run build
npm run dist:win
```

The standard CI validates JavaScript tests, TypeScript, production build, native D3D11 bridge build/probe, same-device shared-surface creation, and an OpenFX test-plugin render smoke test. The optional Dawn target requires the external SDK and is not covered by the default CI workflow.
