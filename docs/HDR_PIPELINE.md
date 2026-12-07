# Float32 HDR timeline pipeline

Kinetix now includes a standalone Float32 scene-linear RGBA compositor core with a WebGPU compute backend and a deterministic CPU fallback.

## Working representation

- Pixel layout: straight-alpha RGBA in `Float32Array`.
- RGB is scene-linear and is not clamped to display range; values above 1.0 preserve highlight headroom.
- Blend modes: Normal, Multiply, Screen and Add.
- Controls: opacity, exposure (stops), contrast, saturation, Rec.709 / Rec.2020 luma coefficients.
- GPU implementation uses WGSL storage buffers of `vec4<f32>`; CPU fallback uses the same grading/compositing model.

## Runtime integration

- Program Monitor offers an opt-in Float32 scene-linear finishing pass. The composed preview is converted from 8-bit sRGB to Float32, processed by WebGPU when available (CPU fallback otherwise), then passed through an SDR display transform.
- Export can use the same Float32 finishing stage.
- ProRes 422 HQ/4444 and DNxHR HQX/444 can optionally accept 16-bit RGBA PQ/Rec.2020 and write 10-bit masters with BT.2020 / SMPTE ST 2084 colour tags. SDR pixels are mapped with 100-nit paper white and a 1,000-nit output ceiling.
- Source decoding, individual layer effects and primary timeline composition still use Chromium/Canvas2D 8-bit sRGB. This does not recover native HDR camera detail, nor does it make the timeline a fully GPU-native float pipeline.

## OpenFX

OpenFX GPU rendering remains disabled until Kinetix creates per-platform OpenGL/CUDA/Metal/OpenCL contexts and supplies the corresponding OFX GPU texture/buffer handles. WebGPU resources are not interchangeable with those APIs.

OverlayInteractV2 DrawSuite commands are captured by the isolated host and shown in preview. Pointer/key forwarding and stateful live interact management are not yet complete.
