# Kinetix Native OpenFX Host — architecture contract

Status: **architecture and renderer-to-helper protocol defined; native helper and OFX suite implementation are not yet shipped.**

## Process boundary

The OFX host must be a separate native helper process, never a DLL loader inside the React renderer, Vite server or Electron main process. The desktop main process owns its lifecycle, applies a user-approved plug-in search path, records the binary hash, starts it with a restricted environment, and terminates/restarts it after a crash.

The control plane is newline-delimited JSON over stdin/stdout. Standard output is reserved for protocol messages; diagnostic logs go to stderr. Each request has a monotonic request id, deadline and cancellation state. The helper sends a versioned handshake before any scan or render request.

Large pixel buffers must not travel as base64 JSON. The protocol uses helper-issued named shared-memory handles with explicit byte offset, byte length, width, height, row stride and pixel format. The helper validates every range before mapping it. The TypeScript contract is in `src/engine/nativeOfxProtocol.ts`.

## OpenFX bootstrap sequence

1. Discover only user-approved `.ofx` bundles in supported platform locations. Do not scan arbitrary home folders or load a binary merely because it was found.
2. Hash the candidate binary with SHA-256 and require explicit trust approval. Keep the trusted hash and plug-in identifier in the project/application trust store.
3. Load the bundle with platform-specific native loader APIs inside the helper process. Resolve the OpenFX entry-point exports and reject malformed or unsupported binaries.
4. Install a minimal host bootstrap and query the plug-in count and descriptors. Validate the returned API identifier/version and supported contexts before advertising the effect to the editor.
5. Implement suites in layers: property suite; image-effect suite; parameter suite; memory suite; message suite; multithread suite; timeline/progress; then optional interact, GPU and vendor extensions.
6. Create instances only after descriptors and clip preferences are accepted. Render requests pass shared-memory image planes and immutable parameter snapshots.
7. Convert OFX output into Kinetix's internal linear-light premultiplied RGBA contract. Explicitly negotiate bit depth, colour space, pixel aspect ratio, render scale, ROI, tiles and temporal access.
8. Destroy instances before unloading bundles. A helper crash invalidates its handles and output; the timeline falls back to the previous frame or bypasses the failed effect, never dereferences stale memory.

## First supported milestone

The first runnable milestone should be a metadata-only host that can launch, handshake, load a user-approved test bundle, enumerate plug-in IDs and report unsupported actions. It must not claim rendering support until the required suites and image-effect actions are implemented and validated with the official OpenFX test plug-ins.

The next milestone is a CPU RGBA8 filter host with a small suite subset and one sample effect. Then add RGBA16F/linear colour management, ROI/tiles, temporal actions, threading and platform packaging. GPU suites are a later capability and must be opt-in per plug-in.

## Security and compatibility boundaries

- Native plug-ins are arbitrary code. Process isolation is a crash/security boundary, not a guarantee that an untrusted plug-in is safe. Require explicit trust, signed/hash-pinned binaries where possible, restricted filesystem/network access and a clear uninstall/revoke flow.
- Do not load an OFX binary in the Electron renderer or reuse the JavaScript Canvas2D effect registry as if it were an OFX suite.
- OpenFX `.ofx` and After Effects `.aex` are different binary interfaces. This host cannot make Sapphire, Continuum, Universe or Element 3D `.aex` binaries compatible.
- Vendor SDKs, licences and GPU runtimes remain vendor-specific.

## Acceptance gates

- Protocol handshake and request/reply validation tests pass.
- Malformed image-plane descriptors and out-of-bounds shared-memory ranges are rejected.
- Host can enumerate test plug-ins without crashing on an invalid bundle.
- A CPU sample filter renders known RGBA test frames within tolerance.
- Crash/restart, cancellation, unload order and missing-suite behavior are tested.
- Windows installer bundles the native helper and SDK/runtime components with correct architecture; Linux/macOS are packaged independently.
