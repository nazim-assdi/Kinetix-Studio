# Kinetix Editor GPU pipeline

This branch adds GPU rendering and native-media infrastructure in layers, with a Canvas 2D / Web Audio fallback so the editor can still start on machines without WebGPU or vendor encoders.

## Active paths

- **Program Monitor:** the existing composition renderer still evaluates timeline clips and produces a Canvas frame. The monitor then sends that frame through a WGSL WebGPU compositor. That GPU pass performs the final layer blend and supports exposure, contrast, saturation, opacity, chroma-key alpha and a supplied matte texture. If WebGPU initialization or rendering fails, the Canvas result remains visible.
- **Playback DSP:** clip audio chains can attach the kinetix-dsp AudioWorklet after the existing EQ/compressor/pan/gain chain. The worklet runs per-sample stereo-width, gate, drive and limiter processing off the UI thread. Existing Web Audio nodes remain the fallback.
- **MP4 export:** the browser records the timeline first. In Electron, when FFmpeg is installed and a supported encoder is detected, the resulting file is passed to FFmpeg for H.264 encoding using NVENC, AMF or QSV (in that preference order); otherwise the original browser export is retained. The native bridge does not bundle FFmpeg.
- **Native Windows bridge:** C++20 creates a D3D11 BGRA shared NT texture and exposes WGL_NV_DX_interop registration plus lock/unlock calls. The native host reports the selected D3D11 adapter and feature level. The installer builds and packages the host executable and DLL.

## GPU building blocks available to the renderer

- src/renderer/videoDecoder.ts provides a WebCodecs VideoDecoder session configured with hardwareAcceleration: prefer-hardware. A demuxer must supply timestamped EncodedVideoChunk data and start seeks at a keyframe; this session is not yet wired into the current media-import/clip playback path.
- src/renderer/videoFrameGpu.ts imports a decoded VideoFrame as a WebGPU external texture and applies a small WGSL grade pass. It is a direct-frame GPU ingress utility, not yet the decoder used by the existing HTMLVideoElement timeline path.
- src/renderer/webgpu3dRenderer.ts provides a depth-buffered mesh rasterizer with a directional-light shadow-map pass and PCF shadow sampling. The current Canvas scene graph has not yet been converted into GPU mesh buffers, so this renderer is a building block rather than the active renderer for every 3D clip.
- src/renderer/webgpuCompositor.ts supports a stack of GPU input layers and matte/chroma-key/color-grade processing. The Program Monitor currently supplies its flattened Canvas composition as one layer; per-clip texture scheduling and text/vector geometry are not yet migrated off Canvas 2D.

## OpenFX boundary

The native bridge is a shared-texture transport primitive for an OpenGL output texture and a D3D11 resource, subject to the GPU driver's WGL_NV_DX_interop support and a current WGL context. It does not yet implement the complete OpenFX host suite, plug-in action lifecycle or parameter/image-effect suites.

The browser's standard WebGPU API does not accept arbitrary D3D11 shared NT handles. Zero-copy OpenFX-to-WebGPU interop therefore still needs a native Electron/Dawn import layer; the current browser compositor cannot claim that direct handle import.

## Build and verify (Windows)

```powershell
npm install
npm run native:build
npm test
npm run lint
npm run build
npm run dist:win
```

The CI workflow runs the JavaScript tests/type-check/build on Linux and separately compiles/probes the Windows native bridge. The Windows installer workflow builds the native binaries before packaging them.
