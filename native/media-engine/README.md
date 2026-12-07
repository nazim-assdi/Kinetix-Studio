# Kinetix Native Media Core

First C++17 foundation for the Kinetix media pipeline, isolated from React/Electron.

Current responsibilities:
- Rational frame timebase and integer PTS planning, including 24000/1001.
- Integer 48 kHz audio sample clock.
- Render resolution, duration, frame-count and RGBA transfer-size validation.
- Byte-bounded, thread-safe frame queue with back-pressure and clean shutdown.
- JSON CLI called by Electron before it accepts render frame/audio streams.

Electron uses `kinetix-media-engine --plan` to establish the frame count, rational
timebase, PCM sample count and RGBA byte contract. ExportModal consumes and validates
that native plan before sending frames and audio to the existing FFmpeg encoder.

Offline operation: the current Electron renderer reads local file/blob media through its bundled Chromium decoder, while audio preview/mixing uses local Web Audio and export uses the bundled FFmpeg executable. The desktop shell blocks renderer HTTP/HTTPS/WebSocket requests to non-loopback hosts, so core editing does not depend on a CDN or remote media service.

Current limitations: frames are still rendered as 8-bit RGBA; video decoding remains
on Chromium (not a completed native libav decoder); FFmpeg is still launched by Electron for encoding. There is not yet an
in-process libavformat/libavcodec decoder, GPU compositor, 16-bit/float colour
pipeline or native audio DSP graph.

The existing native CMake build compiles the engine and its unit tests, runs CTest
and a render-plan smoke test, then packages the executable in dist-electron/native.
