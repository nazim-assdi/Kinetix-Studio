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

## Optional Dawn / WebGPU shared-texture import

The bridge exposes KinetixGpuCreateSharedSurfaceOnD3D11Device. A native Dawn integration must call it with the exact D3D11 device backing its WGPUDevice. KinetixDawnImportGpuSurface checks device identity and wraps the resulting BGRA texture with Dawn's SharedTextureMemoryD3D11Texture2DDescriptor. The wrapper exposes BeginAccess, EndAccess and the borrowed native WGPUTexture handle.

This optional adapter is not built by the default installer. Supply a Dawn SDK and matching native libraries:

  cmake -S native/windows -B native/windows/build-dawn -A x64 -DKINETIX_ENABLE_DAWN_INTEROP=ON -DKINETIX_DAWN_ROOT=C:/SDK/dawn -DKINETIX_DAWN_LIBRARIES=dawn_native;webgpu_dawn
  cmake --build native/windows/build-dawn --config Release

The caller still has to own/provide the native Dawn WGPUDevice, enable SharedTextureMemoryD3D11Texture2D, create the D3D11 surface on that device, and sequence external OpenGL use with Dawn's Begin/EndAccess. The normal Electron renderer currently exposes only the browser GPUDevice; Chromium does not publish its native WGPUDevice handle to ordinary JavaScript. A custom Electron/Chromium native binding is therefore still required to connect this adapter to the active Program Monitor.

## OpenFX discovery and descriptor validation

The native host can scan one or more directories (semicolon-separated on Windows), load OFX Image Effect bundles and run their Load, Describe, DescribeInContext and Unload actions. It provides current V1 property, parameter-definition, image-clip definition, memory, message, progress, timeline and multithread suite entry points. Parameter value/keyframe operations remain unsupported, and clipGetImage intentionally reports image-unavailable until the timeline renderer supplies real OFX image handles.

Set OFX_PLUGIN_PATH to an installed plugin folder and run native/windows/bin/kinetix-gpu-host.exe --ofx-scan.

The Windows CI also builds a small OFX fixture plugin and verifies host-load, description/context, instance creation, parameter values/keyframes, clip image retrieval and a 2×2 CPU Render output. This validates the host ABI path with a controlled fixture, not compatibility with installed commercial plugins or integration with the editor timeline.