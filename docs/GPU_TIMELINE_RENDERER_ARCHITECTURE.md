# Kinetix GPU Timeline Renderer Architecture

Status: **A shared WebGPU timeline compositor now drives the Active Camera Program Monitor, playback and offline video/PNG frame generation. It assembles visible tracks, blend modes, built-in transitions, supported adjustment passes and the final SDR frame in a linear RGBA16F working graph. Per-clip media/geometry/effect rasterization remains on the Canvas2D reference path; unsupported GPU setup or adjustment passes fall back to the CPU renderer. This is a hybrid GPU timeline pipeline, not yet an all-GPU decoder/effects/3D pipeline.**

## Frame path

1. The editor evaluates the active timeline time, visible/solo tracks, neighbouring transition clips, track mattes, transforms, cameras/lights and media frames.
2. Each clip is rasterized in isolation by the existing reference layer renderer. It preserves the established video/image frame decode, text and vector drawing, per-clip effects and color grades, masks/person mattes, parent transforms and 3D camera projection. The isolated result is a transparent layer surface with clip opacity baked in and its blend mode left for the compositor.
3. Each isolated canvas is uploaded to a WebGPU RGBA8 source texture. A shader pass converts the encoded colour values into linear premultiplied RGBA16F working textures.
4. The GPU render graph applies layer order, premultiplied-alpha source-over and supported blend modes (multiply, screen, overlay, add), built-in cross-dissolve/dip/wipe/push/zoom transitions (including push/zoom intensity), and one supported brightness/exposure/contrast/saturation or black-and-white adjustment effect per adjustment layer. Final readback converts the GPU's premultiplied linear working pixels to straight-alpha sRGB for ImageData and FFmpeg.
5. A linear-to-sRGB output pass writes the final straight-alpha RGBA8 SDR frame. ACES remains an optional shader path for future HDR input but is not forced on existing SDR material. Program Monitor displays the frame; PNG snapshot and offline MP4 export use the same frame function. The native FFmpeg worker still performs audio muxing and video encoding.

## WebGPU graph and resources

- `src/renderer/gpuRenderGraph.ts` validates pass dependencies, rejects missing resources/cycles and calculates resource lifetimes.
- `src/renderer/gpuRenderExecutor.ts` requests a high-performance WebGPU adapter/device and compiles render pipelines for `rgba8unorm` and `rgba16float`. Intermediate sampling uses manual bilinear `textureLoad`, avoiding the optional `float16-filterable` feature on adapters that do not expose it.
- Intermediate clip, transition, composite and adjustment surfaces are RGBA16F. External Canvas/video-decoder frame uploads are RGBA8. Final output is RGBA8 SDR for the current H.264/PNG and browser-canvas handoff.
- Textures are pooled by dimensions and format, reused only after their final dependent pass has been submitted, and destroyed when the executor/device is torn down. The reuse pool is capped at 128 MiB; larger transient textures are released rather than retained across frames.
- WebGPU device loss or pass failure rejects the frame. Program Monitor and export catch the error and use the Canvas2D reference frame for that frame/export continuation.
- The export path creates one executor for the render, reuses it over frames and destroys it on completion, failure or cancellation.

## Timeline feature coverage

| Timeline stage | GPU execution | Compatibility path / limits |
| --- | --- | --- |
| Track visibility and solo | Graph construction | Evaluated before GPU submission |
| Multi-layer timeline assembly | RGBA16F WebGPU composite passes | Layer content is rasterized before upload |
| Clip transform, anchor, parent hierarchy | Preserved in isolated layer raster | CPU scene rasterizer; not a WGSL transform pass |
| Images and video frames | Uploaded as GPU source textures | Browser image/video decode and seeking are not GPU-decoder managed |
| Text, captions, shapes, paths, particles and visualizers | Uploaded as isolated layers | Geometry/glyph rasterization remains Canvas2D |
| Masks, track mattes and person mattes | Preserved on isolated layer | Matte generation/application remains in the CPU reference rasterizer |
| 3D camera projection, extrusion, lighting | Preserved in isolated layer | CPU projection and shading; no GPU mesh/depth/shadow renderer |
| Clip-local effect stacks, LUTs and detailed color grade | Preserved in isolated layer | Existing CPU layer renderer; not every effect has a WGSL kernel |
| Blend modes | GPU: normal, multiply, screen, overlay and add | Advanced modes outside this set use the compatibility renderer when not represented |
| Built-in transitions | GPU: cross-dissolve, dip-black, dip-white, wipe, push and zoom | Native OpenFX transition is prepared by the native OFX host and uploaded as a source layer |
| Adjustment layers | GPU: one supported brightness/exposure/contrast/saturation or black-and-white effect per layer | Stacked or unsupported adjustment effects/parameters switch the frame/export to Canvas2D |
| Output transform | GPU linear-to-sRGB straight-alpha encoding to RGBA8; optional ACES kernel retained but not applied to SDR input | No full HDR/10-bit export path yet |
| MP4 export | GPU frame composition + GPU readback; native FFmpeg encodes H.264/AAC | Encoder still receives RGBA8; audio mix remains CPU |

## Program Monitor and playback

- The GPU toggle is enabled by default for the Active Camera. The executor is created once for the monitor and reused.
- Each active playhead frame is assembled through `renderTimelineFrameGpu`. Editing handles/guides and unsupported camera views remain on the reference path so interactive overlays keep their current behaviour.
- A frame token prevents late asynchronous GPU output from replacing a newer playhead frame.
- If WebGPU is missing, device creation fails, an adjustment pass is unsupported or a render/readback fails, the affected monitor frame uses Canvas2D and the status label explains the fallback.

## PNG and offline video export

- Snapshot PNG uses the same GPU frame renderer, then writes the final SDR ImageData to the image surface.
- Video export creates one WebGPU executor before frame generation, uses it for each frame, and transfers the resulting RGBA8 frame to the existing native FFmpeg pipe.
- If WebGPU initialization or an individual frame pass fails, the executor is destroyed and the export switches to the Canvas2D reference renderer for the remaining frames. Export cancellation and error cleanup also dispose of the device/executor.
- Native audio mixing, PCM pipe writes, H.264/AAC mux and file saving remain unchanged.

## Verification boundaries

- Render-graph architecture tests cover dependency order, resource lifetimes, stable source/conversion scheduling, multi-source transition passes, RGBA16F intermediates, blend pass metadata and RGBA8 output. The Electron WebGPU smoke page verifies a linear-light red/blue cross-dissolve and straight-alpha RGBA8 readback when a browser WebGPU adapter is available.
- CI TypeScript checking and production build validate the integration. A browser with an actual WebGPU adapter is still required to validate shader compilation and the rendered GPU pixels at runtime.
- A software WebGPU implementation can validate functional execution but is not evidence of physical GPU acceleration. The user's PC, driver and browser must be tested independently.
- WebGL2 is not yet a fallback executor. Without WebGPU, the renderer deliberately uses Canvas2D.
- This implementation moves timeline composition, transitions, supported adjustment passes and output transform to GPU. It does **not** claim GPU-native video decoding, GPU implementation of every legacy clip effect, a GPU 3D mesh renderer, GPU audio processing or 10-bit/HDR export.
