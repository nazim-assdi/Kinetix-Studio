# GPU Timeline Renderer Architecture

Status: **render graph compiler and an executable WebGPU 2D pass executor are implemented. The main timeline still uses Canvas2D.**

## Implemented executor

src/renderer/gpuRenderGraph.ts compiles and validates pass dependencies, rejects missing resources/cycles and calculates resource lifetimes.

src/renderer/gpuRenderExecutor.ts requests a WebGPU adapter/device and executes:
- Source upload into RGBA8 GPU textures.
- 2D transform sampling.
- Brightness, contrast and saturation.
- Alpha mask application.
- Premultiplied alpha-over composite.
- Crossfade transition.
- Async texture readback into ImageData.

The executor accepts an explicit source-texture map, a validated render graph and returns a texture result with a dispose method. It fails clearly when the adapter/device is unavailable, the texture format is unsupported, or a 3D camera/light pass is requested.

## Not yet implemented

- Main Program Monitor / timeline integration.
- WebGL2 executor and automatic Canvas2D routing.
- 3D camera, lights, shadows, materials and depth buffers.
- All bundled effect/transition implementations and correct blend-mode parity.
- Texture aliasing/pooling and GPU resource cache.
- Device-loss recovery, CPU fallback from the GPU executor and render cancellation.
- Export path integration and CPU/GPU pixel-reference parity tests.

Canvas2D remains the active renderer for playback and export. The WebGPU executor is an initial working GPU subsystem, not a replacement for the full timeline renderer.
