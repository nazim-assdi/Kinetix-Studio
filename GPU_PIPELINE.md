# Kinetix Editor GPU pipeline

This branch now has an active per-clip WebGPU frame graph for the Program Monitor and a separate native Windows interoperability layer. The graph runs only for the active camera view when the frame has no edit-point transition, track matte or adjustment layer; unsupported media/effects still use the editor's fallback paths.

## Active renderer paths

- **Per-clip compositing:** each eligible timeline clip is emitted as an ordered GPU layer with its own texture, grade, matte and optional projected vertex mesh. The compositor uses one WebGPU device, one command encoder per frame and a shared depth attachment across clip passes. Image/video sources and some unsupported vector variants still enter as a Canvas surface before upload; this is not yet a universal GPU-native source renderer.
- **Vector shape/path geometry:** eligible filled shape and path clips are triangulated/tessellated into triangle meshes and sent to the WebGPU compositor. Simple path bezier curves are sampled into GPU geometry. Dashed, trimmed, open-outline-only and selected special shapes still use Canvas fallback. Extruded 3D shapes include front, back and side mesh faces.
- **Text geometry:** import TTF/OTF/WOFF font files through the toolbar or Project Bin. Static text using an imported font is converted from OpenType glyph contours into GPU triangles, preserving glyph counters such as the holes in O/A/P. Text fill, outline, optional background and 3D extrusion faces are sent through the clip graph. Animated text and system fonts without an imported font binary stay on Canvas 2D; imported font assets are currently session-local and must be re-imported after reopening the app.
- **WGSL clip effects and grades:** the shader supports exposure, contrast, saturation, hue rotation, five-tap blur, chromatic shift, wave displacement, glitch slicing, film grain, vignette, tint, pixelation, posterize, sharpen, halation, chroma-key alpha, opacity, matte/inverted matte and depth-tested textured geometry. Imported .cube LUTs are uploaded as 3D GPU textures. RGB master/red/green/blue curves and feathered HSL Secondary are evaluated in WGSL, avoiding the previous CPU pixel readback on this eligible path. More advanced effects such as lens flare, some glow/drop-shadow looks, custom warps, transitions, adjustment layers and several pixel-processing effects still fall back to Canvas.
- **3D scene data:** parent/world transforms and active-camera projection are converted into 3D clip-plane and vector/text mesh vertices. Extruded vector/text surfaces include front/back/sides and use the compositor's shared depth attachment. This is a partial editor scene-graph mesh path, not yet a general arbitrary-mesh/material/light/shadow renderer fed by every object in the project. `webgpu3dRenderer.ts` still contains a separate mesh rasterizer and shadow-map stage that is not yet the active renderer for the complete scene.
- **MP4 WebCodecs playback:** imported MP4/M4V/MOV assets retain their source Blob. MP4Box extracts timestamped samples and codec configuration; the persistent WebCodecs playback session decodes forward from keyframes with bounded queue backpressure and a small decoded-frame cache. Paused seeking also starts at a preceding sync sample. WebCodecs is configured to prefer hardware decoding, but the browser may choose software. Unsupported codecs, large files above the 256 MB demux limit, reverse playback and decoder failures use HTMLVideoElement fallback. Other container formats are not yet demuxed through MP4Box.
- **Direct VideoFrame input:** for eligible decoded MP4 frames with no matte/chroma-key/unsupported CPU effects, the clip renderer now passes the VideoFrame itself to `copyExternalImageToTexture` and sends an explicit fitted/cropped quad to the WebGPU compositor. This removes the intermediate Canvas 2D raster/draw hop for those frames, but it is still a GPU texture upload/copy—not a zero-copy external-texture import. Other frames keep the Canvas fallback. `videoFrameGpu.ts` remains a standalone external-texture presenter on the shared device.
- **Audio:** the DSP AudioWorklet is connected after the existing EQ/compressor/pan/gain nodes, with Web Audio fallback.
- **Export:** browser timeline capture is still encoded to WebM first, then optionally passed to installed FFmpeg for H.264 with NVENC/AMF/QSV when available. Direct native GPU encoding from the compositor output is not yet implemented.

## OpenFX and native shared-texture boundary

The native Windows host vendors the official OpenFX headers and BSD license. It discovers Windows OFX bundles, calls plugin Load/Describe/DescribeInContext/Unload, and provides V1 property, parameter-definition, image-clip-definition, memory, message, progress, timeline and multithread suite entry points. Windows CI builds a sample OFX plugin and verifies its descriptor lifecycle.

This is not yet a production-complete OpenFX host: plugin instances are not kept alive for timeline playback, parameter value/keyframe access is incomplete, many suite functions and host capabilities are not implemented, render-action dispatch is not connected to the project timeline, and `clipGetImage` deliberately reports image-unavailable because no native timeline-frame-to-OFX image handle adapter exists yet. The fixture validates ABI discovery and descriptor actions, not plugin pixels.

The D3D11 bridge can create a shared BGRA surface on a caller-supplied D3D11 device and exposes its native device/texture handles. An optional Dawn adapter wraps a same-device D3D11 texture as `SharedTextureMemory`, brackets access with BeginAccess/EndAccess, and exposes a native WGPUTexture handle. That target is opt-in and is not built by the default installer because it requires a separately supplied Dawn SDK and libraries.

**Zero-copy is not yet connected to the active Program Monitor.** The normal Electron renderer exposes the browser `GPUDevice`, not its underlying native `WGPUDevice`; a custom Electron/Chromium native binding must provide that actual handle to the Dawn adapter. The WGL/OpenGL plugin side also needs the current plugin render context and synchronization to feed the same shared texture. Until those native bindings and clip-image handoff are present, the host must not be described as full zero-copy OpenFX-to-WebGPU rendering.

## Build and verify (Windows)

```powershell
npm install
npm run native:build
npm test
npm run lint
npm run build
npm run dist:win
```

The standard CI validates JavaScript tests, TypeScript, production build, native D3D11 bridge build/probe, same-device shared-surface creation, and the OFX test-plugin descriptor lifecycle. The optional Dawn target requires the external SDK and is not covered by the default CI workflow.
