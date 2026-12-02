# Kinetix Native OpenFX Host

Status: **Native Filter and Transition contexts are connected to the editable video timeline. The host supports timestamped source frames with temporal interpolation, persistent plug-in instances per render session, RGBA8/RGBA16F/RGBA32F plug-in processing and the OpenFX OpenGL render suite through WGL/EGL/CGL context backends. The Linux CI GPU fixture successfully renders and verifies pixels through Mesa llvmpipe (software OpenGL); Windows CI verifies safe CPU fallback when the runner has no usable WGL/FBO context. Physical-GPU acceleration has not yet been verified on the user's PC. The current Electron compositor/export output remains RGBA8.**

## Build and SDK

- CMake builds `kinetix-ofx-host` and the native test plug-ins against the pinned OpenFX HostSupport SDK and Expat.
- The helper runs out-of-process. Electron sends newline-delimited JSON over stdin and reads replies from stdout; diagnostics use stderr.
- Electron keeps a serialized native render worker alive across frames. The native helper retains the selected OpenFX Host, SDK cache, context descriptor and effect instance while plug-in id, context, search paths, frame dimensions, frame rate, pixel aspect and pixel format remain unchanged.
- A session is recreated when one of those render-session properties changes. The instance is destroyed and the SDK cache is cleared in a controlled order when replacing a session or shutting down the helper.
- CI builds the native helper on Windows, Linux and macOS. The smoke suite exercises OpenGL rendering when a valid context is exposed and verifies CPU fallback otherwise.

## Editable timeline transition integration

1. The user scans a trusted OpenFX bundle in the OFX panel and chooses a plug-in that exposes the Transition context.
2. The user selects a video/image clip at an edit point, sets transition duration and attaches the OpenFX transition. The incoming clip stores the plug-in identifier, selected render depth and editable scalar parameters in its `transitionIn` data.
3. The Timeline panel shows the attached transition, supports duration edits/removal, and exposes editable numeric and Boolean OFX parameters.
4. Program Monitor preview and offline video export both call the same timeline-frame preparation path. It resolves the outgoing/incoming clips, maps timeline time through source in-point, reverse and speed, seeks the source videos, and obtains samples at the previous/current/next frame times.
5. The helper receives separate `SourceFrom` and `SourceTo` inputs with timestamps and the OFX `Transition` progress value. It renders the transition and returns a frame for the compositor. The current preview/export compositor consumes an RGBA8 canvas frame.
6. The result cache is keyed by frame and a signature of plug-in id, source clips, transition duration, parameters and pixel format. Editing a parameter or depth invalidates the prior cached result.

Built-in Cross Dissolve, Dip, Wipe, Push and Zoom transitions continue to use the existing timeline renderer. Native OpenFX is an additional editable transition style.

## Native OpenFX OpenGL rendering

- CMake enables the pinned OpenFX HostSupport OpenGL render suite (`OFX_SUPPORTS_OPENGLRENDER`) and links the platform OpenGL libraries.
- The helper owns one process-lifetime off-screen OpenGL context: hidden-window WGL on Windows, surfaceless EGL/Pbuffer on Linux, and a legacy CGL context on macOS. It advertises GPU rendering only when context creation and the required framebuffer API both succeed.
- The host handles `kOfxActionOpenGLContextAttached` and `kOfxActionOpenGLContextDetached` around persistent plug-in instance lifetime. Rendering is serialized on the native helper's render thread; the context is made current for each GPU frame and released with scoped cleanup.
- `MyClipInstance::loadTexture` bridges the OpenFX `clipLoadTexture` suite. Input frames are uploaded to OpenGL textures; the output clip gets a host-owned texture attached to an FBO. The host supplies `OpenGLEnabled`, output texture index and target on the render action, then reads the output FBO back for the current Electron frame transport.
- `clipFreeTexture` releases input texture storage. Output texture/FBO storage is retained by the clip instance and reused between texture requests, then freed when the native session is destroyed. OpenFX resource flush is routed to `glFinish`.
- Plug-ins advertising OpenGL support as optional (`true`) fall back to the CPU render action if the context cannot be created, GL rendering fails, or GPU readback fails. Plug-ins marking OpenGL as required (`needed`) fail clearly instead of silently producing a CPU frame.
- The handshake reports the GL vendor, renderer, version, OpenGL suite availability and whether the renderer appears hardware accelerated. A successful OpenGL render on llvmpipe verifies the API path but is software-rendered, not proof of physical GPU acceleration.
- The CI GPU fixture uses the actual `OfxImageEffectOpenGLRenderSuiteV1`, requests source/output textures, draws a texture copy into the host FBO and checks the returned RGBA pixels against the input. This tests the host/plug-in texture contract rather than only context creation.
## Temporal inputs

- A connected clip can supply a bounded set of timestamped RGBA8 frames. The editor supplies neighbouring video samples around the requested playhead time.
- The host returns exact supplied frames where possible and linearly interpolates RGBA channel values between bracketing timestamps when a plug-in requests an intermediate time.
- A sample outside the supplied interval is only edge-held within half a project frame; farther requests fail rather than silently returning an unrelated image.
- The current timeline adapter obtains video samples using the browser media decoder and precise seek events. The temporal interpolation is currently performed on RGBA8 source samples, so it does not preserve source precision above 8-bit before the plug-in receives those converted samples.

## Render pixel formats

- Scanner output includes a union of pixel formats and a `pixelFormatsByContext` map. The UI chooses Filter and Transition render depth independently using the actual context capability list.
- The native host can create byte, half-float and float RGBA image buffers. RGBA8 source frames are converted to the selected plug-in depth before the OFX render action.
- The selected OFX context must advertise the requested depth. The host rejects an unsupported format rather than silently substituting another one.
- The output file uses the selected native depth. Electron decodes RGBA16F/RGBA32F output to RGBA8 for the current Canvas/ImageData preview and export pipeline.
- Therefore RGBA16F/RGBA32F are supported at the native OFX effect processing boundary, but this is not yet a fully high-bit-depth/HDR project pipeline. Source decoding, temporal interpolation and final composition/export are still 8-bit RGBA.

## Persistent parameters and instances

- Scalar Double, Integer, Boolean and Choice values are passed through the desktop bridge and applied to the persistent OFX parameter instances for each rendered frame.
- The current host supports simple scalar controls. Full timed OFX parameter keyframe interpolation, animated complex parameter types, custom UI/interact suites and arbitrary vendor parameter types are not implemented.
- The transition progress parameter is supplied explicitly on every frame and is verified by the native smoke fixture across successive frames on the same instance.

## Native smoke tests

The native smoke suite builds:
- the OpenFX Invert Filter example, checked against exact RGBA8 output pixels;
- a Transition fixture with `SourceFrom`, `SourceTo` and the required `Transition` progress parameter;
- a GPU Filter fixture that uses the OpenFX OpenGL render suite to copy an input texture into the host output texture and verifies the returned bytes exactly (or exercises CPU fallback when the host cannot create a supported GL context).

The Transition fixture checks context discovery and parameter schema, interpolates two timestamped source frames at a half-frame time, renders a 0.25 blend, reuses the same plug-in instance for a later 0.75 blend, and verifies exact output values in RGBA8 plus numeric/tolerance output checks for RGBA16F and RGBA32F.

CI results are authoritative. The helper builds in Windows and Linux CI; a local workstation/GPU has not been tested by CI.

## Current limits

- The OpenFX OpenGL render suite is implemented through WGL/EGL/CGL and exercised by the GPU fixture. Runtime GPU availability depends on the local driver and framebuffer support. CI's Linux path passed using Mesa llvmpipe (software rendering); Windows CI had no usable WGL/FBO context and verified CPU fallback. The user's physical GPU and macOS CGL runtime still require machine-level validation. This is OpenGL suite support only, not a CUDA/Metal suite or a complete GPU timeline renderer.
- Tiles, multi-resolution images, multi-threaded rendering, vendor extension suites and custom UI/interact suites are not implemented.
- RGBA16F/RGBA32F are supported within the native plug-in processing path, but source decoding, timeline interpolation, preview canvas and final output remain RGBA8.
- Persistent plug-in instances exist within one native worker session. They are not serialized with the project and are recreated when the session key changes or the helper shuts down.
- The host supports the Filter and Transition contexts only; it does not claim Generator, General, Paint or Retimer context support.
- Native plug-ins are arbitrary code. Process separation is not a complete OS sandbox; scanning still executes vendor code.

## Security

The UI requires the user to choose a plug-in folder and warns that discovery executes native code. Do not scan untrusted directories. Per-binary approval, OS-level least-privilege isolation and stronger crash recovery are still required before unattended or automatic scanning.

## Compatibility boundary

OpenFX is not the After Effects `.aex` ABI. Proprietary `.aex` binaries must not be loaded as OpenFX plug-ins. Vendor-authorised integration or supported interchange formats are required for proprietary plug-in ecosystems.
