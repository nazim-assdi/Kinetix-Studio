# Kinetix native GPU host (Windows)

This C++20 module provides a D3D11 hardware-device probe and a shared BGRA texture bridge. The bridge exports an NT shared handle and can register a caller-owned OpenGL texture with `WGL_NV_DX_interop` when the active OpenGL driver exposes those extension entry points. The lock/unlock calls are the synchronization boundary for OpenFX render output.

## Build

```powershell
cmake -S native/windows -B native/windows/build -A x64
cmake --build native/windows/build --config Release
native/windows/bin/kinetix-gpu-host.exe --probe
native/windows/bin/kinetix-gpu-host.exe --self-test
```

## Important runtime boundaries

- The D3D11 shared NT handle is a native-process resource handle. A consumer in another process must receive a duplicated handle and synchronize access; copying the numeric handle value is not sufficient.
- OpenGL interop requires a current WGL context and a driver implementing `WGL_NV_DX_interop`. Intel/AMD/NVIDIA driver support varies.
- This bridge is an OpenFX-compatible shared-texture transport primitive, not a complete OpenFX plugin host or OFX suite implementation. Plugin discovery, action dispatch and the full OpenFX property/image-effect suites remain separate host work.
- Chromium's standard WebGPU API does not expose arbitrary D3D11 shared NT handles. The current web compositor uses WebGPU external textures for decoded VideoFrames and GPU texture copies for Canvas layers. A true zero-copy OpenFX-to-WebGPU import requires a native Dawn/Electron integration and cannot be claimed from the browser API alone.
- The GPU probe may fall back to WARP software rendering. The result reports the actual selected driver; WARP is not hardware acceleration.
