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

- The interactive Program Monitor still uses Chromium for original-media playback and frame seeking; the persistent native playback decoder and renderer frame-cache integration are the next milestone.
- The current compositing and IPC frame path is not a complete 10/16-bit/float colour pipeline.
- Hardware availability depends on FFmpeg compile options, GPU model, driver version and OS. A listed backend alone is not proof that the device can run it; Kinetix performs a runtime encoder smoke test and software fallback.
