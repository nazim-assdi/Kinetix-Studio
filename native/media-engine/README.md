# Kinetix Native Media Engine

The desktop media pipeline has three layers:

1. **Native timeline clock:** the C++17 media core validates rational frame timing, 48 kHz audio sample counts, render dimensions and bounded frame-transfer queues.
2. **FFmpeg media services:** FFmpeg handles audio decode, proxy transcode and final export. Kinetix reads the bundled FFmpeg build's `-hwaccels` and `-encoders` reports instead of assuming a GPU feature exists.
3. **Renderer preview:** regular timeline playback still uses Electron's Chromium media decoder. Native FFmpeg hardware decode is used for proxy generation when the bundled build exposes a compatible backend; if that backend fails to initialise for a source, Kinetix retries that proxy in software.

## Hardware paths and fallbacks

- H.264 export checks the available `h264_nvenc`, `h264_amf` and `h264_qsv` encoders. A one-frame runtime smoke test must succeed before a hardware encoder is selected for the export.
- If no hardware encoder is compiled in, or its runtime smoke test fails, exports use the existing `libx264` software path.
- Proxy generation prefers a platform-compatible FFmpeg hardware decoder (D3D11VA/DXVA2/CUDA/QSV on Windows, VideoToolbox on macOS, VAAPI/CUDA/QSV on Linux). If decoding fails, the exact proxy job is retried without hardware acceleration.
- Hardware decode may still copy frames back into system memory for scaling and software H.264 proxy encoding. This is not a zero-copy GPU pipeline.

## Known limits

- The Program Monitor now has a persistent per-clip FFmpeg playback session for imported local video assets. Decoded 8-bit RGBA frames travel over Electron IPC with one-frame acknowledgements, a three-session cap, and a four-frame-per-clip renderer cache. Forward playback is rate-matched; reverse playback uses bounded 0.5-second decode windows; paused seeking requests a single frame.
- Media without an authorized local `sourcePath`, unsupported decoder sessions, or unavailable FFmpeg still use the existing Chromium HTML video path. This keeps browser-only and legacy project media compatible.
- The current RGBA IPC path still copies CPU memory. D3D11/WebGPU/Vulkan shared textures and a complete 10/16-bit/float preview/export pipeline are not implemented.
- Hardware availability depends on FFmpeg compile options, GPU model, driver version and OS. A listed backend alone is not proof that the device can run it; Kinetix performs a runtime encoder smoke test and software fallback.
