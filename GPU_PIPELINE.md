# Kinetix Editor GPU pipeline

This branch uses one WebGPU compositor device for the Program Monitor's eligible clip graph, with Canvas 2D and HTMLVideoElement fallbacks for features or media that are not yet on the GPU path. The native Windows bridge is a separate interoperability primitive; it is not yet a shared WebGPU/OpenFX device.

## Active paths

- **Per-clip Program Monitor graph:** for the active camera view, when there are no transitions, track mattes, adjustment layers or extruded 3D clips, `renderCompositionFrame` emits an ordered `GpuFrameLayer` for each active clip. The Program Monitor submits those layers to one `WebGpuCompositor`. Each clip is currently rasterized into its own Canvas 2D surface first; the compositor then uploads that surface, optional alpha matte and projected vertices to WebGPU. The compositor uses a single command encoder and preserves the depth attachment across the frame's clip passes. The clip compositor and standalone 3D rasterizer acquire the same renderer-wide WebGPU device.
- **WGSL clip processing:** the GPU compositor performs ordered texture compositing, blend-mode selection, exposure, contrast, saturation, hue rotation, five-tap blur, opacity, chroma-key alpha, supplied matte/inverted matte and depth-tested textured geometry. Common `blur`, `motionblur`, `color` and `hue_sat` effects on eligible clips are parameterized in WGSL rather than applied as Canvas CSS filters. Text and vector content are currently rasterized by Canvas 2D into the clip surface before upload. Effects without an equivalent WGSL implementation, pixel-reading grades, some masks, transitions, adjustment layers and unsupported 3D features stay on the Canvas fallback path.
- **Scene-graph projection:** the clip renderer resolves parent/world transforms and the active camera, then builds tessellated projected vertices for eligible 3D clip planes. These vertices and the per-clip texture are sent through the same WebGPU compositor. This is a textured-plane scene graph path, not a general arbitrary-mesh renderer for every shape/text extrusion.
- **MP4 timeline scrubbing:** imported MP4/M4V/MOV files are retained in the media cache. `mp4Demuxer.ts` uses MP4Box sample extraction and codec configuration to build timestamped WebCodecs chunks. Paused timeline scrubbing can seek from the preceding sync/keyframe sample, decode a bounded window with queue backpressure, and place the resulting VideoFrame into the clip's source surface. Two recent seek frames per source are retained. Files larger than 256 MB, unsupported codecs/containers and reversed playback use the existing HTMLVideoElement path.
- **Continuous playback:** HTMLVideoElement remains the real-time playback path. WebCodecs currently provides accurate keyframe-aligned paused scrubbing rather than replacing the live playback scheduler end-to-end. `videoFrameGpu.ts` can import a decoded VideoFrame as a WebGPU external texture on the shared device, but it remains a standalone presenter rather than a clip-compositor input; the active paused-scrub path still draws the decoded frame into its per-clip surface before upload.
- **3D rasterizer building block:** `src/renderer/webgpu3dRenderer.ts` includes a depth-buffered mesh rasterizer with directional shadow-map and PCF sampling, and now shares the renderer-wide WebGPU device with the compositor and VideoFrame presenter. It is not yet fed by the complete editor scene graph or composited into the active clip graph; it remains a separate mesh-render stage beside the projected textured-plane path above.
- **Playback DSP:** clip audio chains can attach the kinetix-dsp AudioWorklet after the existing EQ/compressor/pan/gain chain. The worklet runs per-sample stereo-width, gate, drive and limiter processing off the UI thread. Existing Web Audio nodes remain the fallback.
- **MP4 export:** the browser records the timeline first. In Electron, when FFmpeg is installed and a supported encoder is detected, the resulting file is passed to FFmpeg for H.264 encoding using NVENC, AMF or QSV (in that preference order); otherwise the original browser export is retained. The native bridge does not bundle FFmpeg.

## Native Windows and OpenFX boundary

The native C++20 bridge creates D3D11 BGRA shared NT textures, exposes WGL_NV_DX_interop registration/lock/unlock calls, and can create a surface on a caller-supplied D3D11 device. An opt-in Dawn adapter can import that same-device texture as SharedTextureMemory, bracket use with BeginAccess/EndAccess, and expose the native WGPUTexture handle. The adapter is not part of the default build because the standard Electron renderer does not expose its native WGPUDevice to JavaScript. The native host also discovers OFX bundles and exercises Load/Describe/DescribeInContext with minimal host suites; clipGetImage and effect rendering are not wired to timeline pixels.

The OpenFX host now discovers Windows OFX bundles and runs Load/Describe/DescribeInContext/Unload. It has property and clip/parameter-definition entry points plus basic memory/message/progress/timeline/multithread suites. Parameter value/keyframe operations, full suite coverage/semantics, persistent plugin instances, render action dispatch, real clip image handles and compatibility with production plugins remain incomplete. CI verifies a test plugin's descriptor lifecycle, not image rendering.

The browser's standard WebGPU API does not accept arbitrary D3D11 shared NT handles. The current bridge therefore does not provide zero-copy OpenGL/OpenFX-to-WebGPU texture import. That needs a native Electron/Dawn integration layer that can wrap/import the native resource on the same GPU device used by the compositor; it cannot be achieved by passing the handle to standard browser JavaScript.

## Build and verify (Windows)

```powershell
npm install
npm run native:build
npm test
npm run lint
npm run build
npm run dist:win
```

CI runs the JavaScript tests/type-check/build on Linux and separately compiles/probes the Windows native bridge. The Windows installer workflow builds the native binaries before packaging them.
