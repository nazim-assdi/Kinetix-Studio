# Kinetix Native OpenFX Host

Status: **native C++ helper and SDK-backed plug-in discovery/description are implemented. Effect instances and frame rendering are still disabled.**

## Build and SDK

- CMake builds kinetix-ofx-host.
- OpenFX HostSupport is fetched at a pinned upstream commit and Expat is built statically at a pinned release.
- The helper is a separate process. Electron sends newline-delimited JSON to stdin and reads replies from stdout; diagnostics use stderr.
- The Windows installer builds and includes the helper. A GitHub Actions matrix builds and smoke-tests Windows and Linux.

## What the current host actually does

1. The user explicitly chooses one or more plug-in folders in the OFX dock panel.
2. Electron starts the helper as a child process. It does not load plug-in DLLs in the Electron renderer or main process.
3. The helper bootstraps OpenFX HostSupport suites, scans the selected folders, loads candidate OFX binaries, and runs the SDK plug-in load/describe/context-discovery path.
4. It returns identifier, label, version, grouping, contexts and initial RGBA8 capability metadata.
5. The helper exits after the scan. No plug-in instance is saved into the project.

The official SDK provides host-side property, memory, image-effect, clip/parameter descriptor and message suite infrastructure used during discovery. The host newInstance factory currently returns null, so effect instances cannot be created and no render action is dispatched.

## Next implementation milestone: CPU RGBA8 filter rendering

The next stage must supply a Kinetix frame-buffer adapter and implement:
- Host instance factory and instance lifetime.
- Clip instances that expose the correct source and destination image handles.
- RGBA8 buffer bounds, row stride, pixel aspect, premultiplication and colour-space negotiation.
- Parameter instance values and animation/time lookup.
- Create-instance, clip-preferences, region-of-interest, begin-render, render, end-render and destroy-instance actions.
- Shared-memory handle allocation with strict range validation and deterministic cleanup.
- Sample plug-in rendering tests against known input/output frames.

Only after CPU rendering passes on the official OpenFX test plug-ins should RGBA16F, tiles, temporal access and optional GPU render suites be added.

## Security

Native plug-ins are arbitrary code. Process separation protects the editor from some crashes but is not a complete sandbox. The current UI requires the user to choose a plug-in folder and warns that scanning executes native code. Do not scan untrusted directories, and do not claim OS-level sandboxing. Before enabling effect rendering, add SHA-256 review, explicit per-binary approval, least-privilege process restrictions and crash recovery.

## Compatibility boundary

OpenFX is not the After Effects .aex ABI. Sapphire, Continuum, Universe and Element 3D binaries are not supported by this host. Use a vendor-authorised SDK/integration or supported interchange formats if available; do not try to load proprietary binaries through OpenFX.
