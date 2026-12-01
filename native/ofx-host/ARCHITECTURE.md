# Kinetix Native OpenFX Host

Status: **native C++ helper, SDK-backed plug-in discovery and Filter-context RGBA8 render actions are implemented. Broad production timeline integration remains.**

## Build and SDK

- CMake builds kinetix-ofx-host.
- OpenFX HostSupport is fetched at a pinned upstream commit and Expat is built at a pinned release.
- The helper runs as a separate child process. Electron sends newline-delimited JSON over stdin and reads replies from stdout; diagnostics use stderr.
- The Windows installer builds and includes the helper. The native workflow builds and smoke-tests Windows and Linux.

## What the current host does

1. The user explicitly chooses one or more plug-in folders in the OFX dock panel.
2. Electron starts the helper as a child process. It does not load vendor plug-in DLLs inside the Electron renderer or main process.
3. The helper bootstraps the OpenFX HostSupport SDK, scans selected folders, loads candidate .ofx bundles and runs load/describe/context discovery.
4. It reports plug-in identifier, label, version, grouping and supported contexts.
5. For a Filter-context render request, the helper creates a fresh plug-in instance and invokes create-instance, clip-preferences, begin-render, ROI, render and end-render actions.
6. A Kinetix frame adapter exposes the requested RGBA8 input image and output buffer. The native helper writes the output RGBA8 frame to a temporary file; Electron reads it and returns the bytes to the editor.
7. The OFX dock can run a test image through a discovered filter and display the actual output frame.
8. For a selected still-image clip, the dock decodes the source to RGBA8, invokes the same Filter render path, previews the result and can apply it to the clip as a new PNG project asset. The original source asset remains in Project Bin.

## Verified native test

CI builds the official OpenFX Invert example as a test .ofx bundle. The smoke test:
- performs the helper handshake;
- discovers the Invert plug-in through the SDK plug-in cache;
- creates and renders a Filter-context instance;
- supplies an 8×4 RGBA8 frame;
- verifies every output pixel equals the exact inverted RGBA result;
- sends shutdown and checks that the helper exits.

This validates a real filter render path on Windows and Linux. It is not evidence that all third-party OFX plug-ins work.

## Current limits

- Filter context only; generator, transition, paint and retimer render contexts are not implemented.
- RGBA8 byte depth only. Half/float pixel depth and colour-managed linear-light buffers are not available.
- Multi-resolution, tiles and temporal clip access are explicitly not advertised.
- Dynamic effect parameters are not exposed as Kinetix timeline controls or keyframes.
- Plugins are not yet attachable as persistent effects to timeline clips for continuous preview or export.
- The helper is launched for each request and uses per-request temporary frame files; shared-memory transport and persistent plug-in instance caching are not implemented.
- No GPU render suite, vendor extension suites, comprehensive crash recovery or commercial plug-in compatibility matrix is shipped.

## Security

Native plug-ins are arbitrary code. Process separation protects the editor from some crashes but is not a complete OS sandbox. The UI requires the user to choose a plug-in folder and warns that scanning executes native code. Do not scan untrusted directories. Add per-binary SHA-256 trust approval, least-privilege process restrictions and crash recovery before enabling unattended scanning.

## Compatibility boundary

OpenFX is not the After Effects .aex ABI. Sapphire, Continuum, Universe and Element 3D binaries are not supported by this host. Vendor-authorised integration or supported interchange formats are required; do not try to load proprietary .aex binaries through OpenFX.
