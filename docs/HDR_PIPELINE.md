# Float32 HDR timeline pipeline

Kinetix now includes a standalone Float32 scene-linear RGBA compositor core with a WebGPU compute backend and a deterministic CPU fallback.

## Working representation

- Pixel layout: straight-alpha RGBA in `Float32Array`.
- RGB is scene-linear and is not clamped to display range; values above 1.0 preserve highlight headroom.
- Blend modes: Normal, Multiply, Screen and Add.
- Controls: opacity, exposure (stops), contrast, saturation, Rec.709 / Rec.2020 luma coefficients.
- GPU implementation uses WGSL storage buffers of `vec4<f32>`; CPU fallback uses the same grading/compositing model.

## Integration status

This is the float32 HDR compositing foundation, not yet the active timeline rendering backend. The current editor timeline still decodes and renders through the Chromium/Canvas2D 8-bit sRGB path, and export receives an 8-bit RGBA frame before encoding. The new HDR compositor must be connected to native float-capable media decoding, float layer surfaces, effect execution, display transforms and HDR-capable output encoders before the full timeline can be called GPU-native HDR.

## OpenFX

OpenFX GPU rendering remains disabled until Kinetix creates the relevant per-platform OpenGL/CUDA/Metal/OpenCL contexts and supplies the matching OFX GPU texture/buffer handles. WebGPU resources cannot be passed to OFX GPU plugins as if they were interchangeable.

OverlayInteractV2 DrawSuite commands are captured by the isolated host and shown in preview. Pointer/key forwarding and stateful live interact management are not yet complete.
