# GPU Timeline Renderer Architecture

Status: **render-graph compiler, WebGPU 2D pass executor and a constrained Program Monitor GPU preview route are implemented. General timeline rendering remains Canvas2D.**

## Render graph and executor

src/renderer/gpuRenderGraph.ts compiles and validates pass dependencies, rejects missing resources/cycles and calculates resource lifetimes.

src/renderer/gpuRenderExecutor.ts requests a WebGPU adapter/device and executes:
- Source upload into RGBA8 GPU textures.
- 2D transform sampling.
- Brightness, contrast and saturation.
- Alpha mask application.
- Alpha-over composite.
- Crossfade transition.
- Async texture readback into ImageData.

## Program Monitor integration

An optional GPU control in Program Monitor enables the first live GPU path for one paused, unmodified still-image clip in the Active Camera view. The source image is fitted to the sequence/background, uploaded to a WebGPU texture, run through a GPU colour pass and read back to the monitor canvas.

This is intentionally a constrained route. Multi-layer compositions, videos/playback, transformed layers, effects, masks, colour grades, 3D, overlays/guides and non-active viewports continue to use Canvas2D. The preview shows a status reason when it falls back.

## Not yet implemented

- Multi-layer render-graph generation from the full timeline.
- GPU video decoding/upload scheduling and continuous playback.
- Animated transforms, 3D camera/light/shadow/material passes.
- Full mask/effect/transition/blend parity in the live timeline.
- WebGL2 executor and capability-driven fallback between WebGPU/WebGL2/Canvas2D.
- Texture pooling/aliasing, device-loss recovery, async scheduling and cancellation.
- GPU export route and CPU/GPU reference-frame parity tests.

Canvas2D remains the normal renderer for playback and offline export. The optional GPU route is not a full GPU timeline renderer.
