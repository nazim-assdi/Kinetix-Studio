# Kinetix Native OpenFX Host

Status: **Filter and Transition contexts have a native RGBA8 render path with explicit connected inputs, bounded discrete temporal samples, scalar parameter values and temporary-file image transport. Production timeline integration remains in progress.**

## Build and SDK

- CMake builds `kinetix-ofx-host` and the native test plug-ins.
- OpenFX HostSupport and Expat are fetched at pinned upstream revisions.
- The helper runs as a separate child process. Electron sends newline-delimited JSON over stdin and reads replies from stdout; diagnostics use stderr.
- The Windows installer builds and includes the helper. The native workflow builds and smoke-tests Windows and Linux.

## What the current host does

1. The user explicitly chooses one or more plug-in folders in the OFX dock panel.
2. Electron starts the helper as a child process. Vendor bundles are not loaded into the Electron renderer or main process.
3. The helper scans selected folders using the OpenFX HostSupport SDK and reports identifiers, labels, versions, contexts, pixel format and scalar parameter schemas.
4. The host advertises only the Filter and Transition contexts and byte-depth frames. It does not claim Generator, General, Paint or Retimer context support.
5. For Filter rendering, the request supplies a named `Source` input. For Transition rendering, the request supplies separate `SourceFrom` and `SourceTo` clip inputs and can set the OFX `Transition` progress parameter.
6. Each connected clip contains one or more RGBA8 frames with explicit timestamps. The host exposes discrete samples only at timestamps supplied by the caller (with a small floating-point comparison tolerance); it does not interpolate, decode video, seek media or substitute an unrelated frame when a requested time is absent.
7. The helper creates a plug-in instance for the requested context and runs create-instance, clip-preferences, begin-render, ROI, render and end-render actions. It writes the output RGBA8 frame to a temporary file; Electron reads the result and removes the temporary files.
8. The dock panel can render a test Filter frame, apply a Filter to a selected still image, or preview a Transition between the selected still image (`SourceFrom`) and a second still image chosen in the panel (`SourceTo`). Scalar Double, Integer, Boolean and Choice parameters are exposed as simple controls.
9. A completed still-image render can be applied as a baked image to the selected layer. The original media remains in the Project Bin.

## Native smoke test

The native smoke test builds two fixtures:
- the OpenFX Invert Filter example, which is rendered against an 8×4 RGBA8 input and checked against exact expected output pixels;
- a dedicated Transition-context plug-in with `SourceFrom`, `SourceTo` and the required `Transition` progress parameter. The test supplies distinct pixel buffers and a progress value of 0.25, then checks that the connected two-input blend returns the exact expected pixels.

The smoke test also exercises handshake, SDK discovery, parameter schema serialization, instance lifecycle and helper shutdown. CI is the authoritative build verification; a local developer should still run the native build on their target platform before distributing a binary.

## Current limits

- Only RGBA8 / byte-depth image data is implemented. RGBA16F, RGBA32F, color-managed linear-light buffers and other component layouts are not supported.
- The caller must supply every discrete timestamp a plug-in requests. There is no temporal interpolation, source decoder, timeline frame provider or video clip seek integration yet.
- The current panel's Transition UI is a two-still preview, not an editable timeline transition attached to two video clips.
- Native plug-ins are not persistently attached as editable timeline effects or rendered continuously during playback/export. The panel can bake a rendered still result only.
- Double, Integer, Boolean and Choice scalar parameters can be passed for a render. Their UI values are not persistent OFX instances or keyframe tracks; timed parameter animation and rich parameter types (RGBA/RGB, 2D/3D, strings, custom data, curves, groups) are not implemented.
- The host launches a fresh helper and plug-in instance per render request. Persistent plug-in instances, shared-memory transport and frame caching are not implemented.
- Tiles, multi-resolution images, multi-threaded rendering, GPU suites, vendor extension suites, custom UI/interact suites and comprehensive crash recovery are not implemented.
- Native plug-ins are arbitrary code. Process separation is not a complete OS sandbox; scanning still executes vendor code.

## Security

The UI requires the user to choose a plug-in folder and warns that discovery executes native code. Do not scan untrusted directories. Add per-binary SHA-256 approval, OS-level least-privilege isolation and stronger crash recovery before unattended or automatic scanning.

## Compatibility boundary

OpenFX is not the After Effects `.aex` ABI. Sapphire, Continuum, Universe and Element 3D binaries are not supported by this host. Vendor-authorised integration or supported interchange formats are required; proprietary `.aex` binaries must not be loaded as OpenFX plug-ins.
