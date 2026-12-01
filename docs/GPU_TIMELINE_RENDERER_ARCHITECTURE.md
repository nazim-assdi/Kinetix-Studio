# GPU Timeline Renderer Architecture

Status: **backend-neutral render-graph compiler and validation tests are added; current Canvas2D renderer remains active.**

## Target data flow

Timeline layers, source decoders, cameras, lights, mattes and effects are normalised into an immutable frame snapshot. A graph compiler resolves dependencies, orders passes, detects cycles and calculates texture lifetimes. A backend executor then allocates resources and dispatches graph passes.

Proposed graph order:

1. Media decode / upload
2. Source colour-space conversion into linear-light working space
3. 2D transforms and 3D camera projection
4. 3D geometry, depth, lights, shadows and material passes
5. Person mattes and geometric masks
6. Per-layer effects
7. Blend modes and transitions
8. Track compositing and adjustment layers
9. Output colour transform, scopes and preview/export target

## Backend strategy

- WebGPU is the preferred backend when adapter/device creation and required formats succeed.
- WebGL2 is the fallback for devices without usable WebGPU.
- Existing Canvas2D remains the final software fallback, especially for older integrated GPUs.
- Backend choice must be capability-based, not user-agent-based. Device loss must rebuild resources and fall back without corrupting the project.

## Resource and scheduling model

- Textures have explicit dimensions, format, colour space, alpha convention, sample count and lifetime.
- The graph compiler rejects missing producers and dependency cycles before GPU work begins.
- Transient textures may alias memory only when their lifetimes do not overlap. Persistent cache textures are never aliased.
- Decoding, segmentation and CPU effects use bounded queues and explicit backpressure.
- Preview quality may reduce resolution or skip non-critical passes; export must use the selected quality deterministically and match the reference output.
- Project state remains backend-neutral so saved projects do not depend on GPU APIs.

## Staged execution and acceptance

1. Implement immutable frame snapshots and CPU reference pass contracts.
2. Add WebGPU source upload, transform, blend and output passes.
3. Add WebGL2 parity for the same first pass set.
4. Port effects, masks, transitions and 3D camera/light passes in small groups.
5. Add a render-graph executor, GPU resource cache, device-loss handling and async readback.
6. Compare GPU output against the CPU reference with pixel tolerances on Windows and Linux.
7. Only then route the main preview and export through the GPU graph; retain Canvas2D fallback.

The compiler in `src/renderer/gpuRenderGraph.ts` currently validates and orders render passes and calculates resource lifetimes. It does not issue GPU commands or replace `src/renderer/canvasRenderer.ts`.
