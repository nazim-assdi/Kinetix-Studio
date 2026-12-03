#include "kinetix_gpu_bridge.h"

#include <d3d11.h>
#include <dxgi1_2.h>
#include <wrl/client.h>

#include <cstdint>
#include <new>
#include <mutex>
#include <vector>

using Microsoft::WRL::ComPtr;

namespace {
using WglOpenDevice = HANDLE(WINAPI*)(void*);
using WglCloseDevice = BOOL(WINAPI*)(HANDLE);
using WglRegisterObject = HANDLE(WINAPI*)(HANDLE, void*, GLuint, GLenum, GLenum);
using WglUnregisterObject = BOOL(WINAPI*)(HANDLE, HANDLE);
using WglLockObjects = BOOL(WINAPI*)(HANDLE, GLint, HANDLE*);
using WglUnlockObjects = BOOL(WINAPI*)(HANDLE, GLint, HANDLE*);

template <typename T>
T LoadWglFunction(const char* name) {
  PROC proc = wglGetProcAddress(name);
  if (!proc || proc == reinterpret_cast<PROC>(1) ||
      proc == reinterpret_cast<PROC>(2) ||
      proc == reinterpret_cast<PROC>(3) ||
      proc == reinterpret_cast<PROC>(-1)) {
    return nullptr;
  }
  return reinterpret_cast<T>(proc);
}

std::mutex gPersistentDeviceMutex;
ComPtr<ID3D11Device> gPersistentD3D11Device;

bool GetPersistentD3D11Device(ComPtr<ID3D11Device>& device) {
  std::lock_guard<std::mutex> lock(gPersistentDeviceMutex);
  if (gPersistentD3D11Device &&
      FAILED(gPersistentD3D11Device->GetDeviceRemovedReason())) {
    gPersistentD3D11Device.Reset();
  }
  if (!gPersistentD3D11Device) {
    const D3D_FEATURE_LEVEL levels[] = {
      D3D_FEATURE_LEVEL_12_1,
      D3D_FEATURE_LEVEL_12_0,
      D3D_FEATURE_LEVEL_11_1,
      D3D_FEATURE_LEVEL_11_0
    };
    D3D_FEATURE_LEVEL selected{};
    ComPtr<ID3D11Device> created;
    const HRESULT hr = D3D11CreateDevice(
      nullptr,
      D3D_DRIVER_TYPE_HARDWARE,
      nullptr,
      D3D11_CREATE_DEVICE_BGRA_SUPPORT,
      levels,
      ARRAYSIZE(levels),
      D3D11_SDK_VERSION,
      &created,
      &selected,
      nullptr
    );
    if (FAILED(hr) || !created) return false;
    gPersistentD3D11Device = created;
  }
  device = gPersistentD3D11Device;
  return device.Get() != nullptr;
}
}

struct KinetixGpuSurface {
  ComPtr<ID3D11Device> device;
  ComPtr<ID3D11Texture2D> texture;
  HANDLE sharedHandle = nullptr;
  HANDLE interopDevice = nullptr;
  HANDLE glObject = nullptr;
};

static KinetixGpuSurface* CreateSharedSurfaceOnDevice(
    ID3D11Device* nativeDevice,
    uint32_t width,
    uint32_t height,
    uint64_t* sharedNtHandle
) {
  if (sharedNtHandle) *sharedNtHandle = 0;
  if (!nativeDevice || width == 0 || height == 0 || width > 16384 || height > 16384) return nullptr;

  auto* surface = new (std::nothrow) KinetixGpuSurface();
  if (!surface) return nullptr;
  surface->device = nativeDevice;

  D3D11_TEXTURE2D_DESC desc{};
  desc.Width = width;
  desc.Height = height;
  desc.MipLevels = 1;
  desc.ArraySize = 1;
  desc.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
  desc.SampleDesc.Count = 1;
  desc.Usage = D3D11_USAGE_DEFAULT;
  desc.BindFlags = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;
  // Electron's SharedTexture importer expects BGRA/RGBA NT handles without a keyed mutex.
  // WGL_NV_DX_interop provides the explicit lock/unlock boundary for OFX GL rendering.
  desc.MiscFlags = D3D11_RESOURCE_MISC_SHARED_NTHANDLE;

  HRESULT hr = surface->device->CreateTexture2D(&desc, nullptr, &surface->texture);
  if (FAILED(hr)) {
    delete surface;
    return nullptr;
  }

  ComPtr<IDXGIResource1> resource;
  hr = surface->texture.As(&resource);
  if (FAILED(hr)) {
    delete surface;
    return nullptr;
  }
  hr = resource->CreateSharedHandle(
    nullptr,
    DXGI_SHARED_RESOURCE_READ | DXGI_SHARED_RESOURCE_WRITE,
    nullptr,
    &surface->sharedHandle
  );
  if (FAILED(hr) || !surface->sharedHandle) {
    delete surface;
    return nullptr;
  }

  if (sharedNtHandle) {
    *sharedNtHandle = static_cast<uint64_t>(
      reinterpret_cast<uintptr_t>(surface->sharedHandle)
    );
  }
  return surface;
}

KINETIX_GPU_API KinetixGpuSurface* KinetixGpuCreateSharedSurfaceOnD3D11Device(
    void* nativeD3D11Device,
    uint32_t width,
    uint32_t height,
    uint64_t* sharedNtHandle
) {
  return CreateSharedSurfaceOnDevice(
    static_cast<ID3D11Device*>(nativeD3D11Device),
    width,
    height,
    sharedNtHandle
  );
}

KINETIX_GPU_API void* KinetixGpuGetD3D11Device(const KinetixGpuSurface* surface) {
  return surface ? surface->device.Get() : nullptr;
}

KINETIX_GPU_API void* KinetixGpuGetD3D11Texture2D(const KinetixGpuSurface* surface) {
  return surface ? surface->texture.Get() : nullptr;
}

KINETIX_GPU_API KinetixGpuSurface* KinetixGpuCreateSharedSurface(
    uint32_t width,
    uint32_t height,
    uint64_t* sharedNtHandle
) {
  if (sharedNtHandle) *sharedNtHandle = 0;
  ComPtr<ID3D11Device> device;
  if (!GetPersistentD3D11Device(device)) return nullptr;
  return CreateSharedSurfaceOnDevice(device.Get(), width, height, sharedNtHandle);
}
KINETIX_GPU_API uint64_t KinetixGpuGetSharedHandle(const KinetixGpuSurface* surface) {
  if (!surface || !surface->sharedHandle) return 0;
  return static_cast<uint64_t>(reinterpret_cast<uintptr_t>(surface->sharedHandle));
}

KINETIX_GPU_API int KinetixGpuRegisterOpenGLTexture(KinetixGpuSurface* surface, GLuint textureName) {
  if (!surface || !surface->device || !surface->texture || textureName == 0) return 0;
  if (surface->glObject) return 0;

  const auto openDevice = LoadWglFunction<WglOpenDevice>("wglDXOpenDeviceNV");
  const auto registerObject = LoadWglFunction<WglRegisterObject>("wglDXRegisterObjectNV");
  if (!openDevice || !registerObject) return 0;

  if (!surface->interopDevice) {
    surface->interopDevice = openDevice(surface->device.Get());
    if (!surface->interopDevice) return 0;
  }

  surface->glObject = registerObject(
    surface->interopDevice,
    surface->texture.Get(),
    textureName,
    0x20A0, // WGL_TEXTURE_2D_NV
    0x0001  // WGL_ACCESS_READ_WRITE_NV
  );
  return surface->glObject ? 1 : 0;
}

KINETIX_GPU_API int KinetixGpuLockOpenGLTexture(KinetixGpuSurface* surface) {
  if (!surface || !surface->interopDevice || !surface->glObject) return 0;
  const auto lockObjects = LoadWglFunction<WglLockObjects>("wglDXLockObjectsNV");
  if (!lockObjects) return 0;
  HANDLE objects[] = { surface->glObject };
  return lockObjects(surface->interopDevice, 1, objects) ? 1 : 0;
}

KINETIX_GPU_API int KinetixGpuUnlockOpenGLTexture(KinetixGpuSurface* surface) {
  if (!surface || !surface->interopDevice || !surface->glObject) return 0;
  const auto unlockObjects = LoadWglFunction<WglUnlockObjects>("wglDXUnlockObjectsNV");
  if (!unlockObjects) return 0;
  HANDLE objects[] = { surface->glObject };
  return unlockObjects(surface->interopDevice, 1, objects) ? 1 : 0;
}

KINETIX_GPU_API int KinetixGpuUnregisterOpenGLTexture(KinetixGpuSurface* surface) {
  if (!surface || !surface->interopDevice || !surface->glObject) return 0;
  const auto unregisterObject = LoadWglFunction<WglUnregisterObject>("wglDXUnregisterObjectNV");
  if (!unregisterObject) return 0;
  const BOOL result = unregisterObject(surface->interopDevice, surface->glObject);
  if (result) surface->glObject = nullptr;
  return result ? 1 : 0;
}


KINETIX_GPU_API int KinetixGpuDuplicateSharedHandleToProcess(
    const KinetixGpuSurface* surface,
    uint32_t processId,
    uint64_t* remoteNtHandle
) {
  if (remoteNtHandle) *remoteNtHandle = 0;
  if (!surface || !surface->sharedHandle || processId == 0 || !remoteNtHandle) return 0;
  HANDLE process = OpenProcess(PROCESS_DUP_HANDLE, FALSE, processId);
  if (!process) return 0;
  HANDLE duplicate = nullptr;
  const BOOL ok = DuplicateHandle(
    GetCurrentProcess(), surface->sharedHandle,
    process, &duplicate, 0, FALSE, DUPLICATE_SAME_ACCESS
  );
  CloseHandle(process);
  if (!ok || !duplicate) return 0;
  *remoteNtHandle = static_cast<uint64_t>(reinterpret_cast<uintptr_t>(duplicate));
  return 1;
}

KINETIX_GPU_API int KinetixGpuUploadRgbaToSurface(
    KinetixGpuSurface* surface,
    const uint8_t* rgba,
    uint32_t width,
    uint32_t height
) {
  if (!surface || !surface->device || !surface->texture || !rgba ||
      width == 0 || height == 0) return 0;
  D3D11_TEXTURE2D_DESC desc{};
  surface->texture->GetDesc(&desc);
  if (desc.Width != width || desc.Height != height ||
      desc.Format != DXGI_FORMAT_B8G8R8A8_UNORM) return 0;
  const uint64_t byteCount = static_cast<uint64_t>(width) * height * 4ULL;
  if (byteCount > 256ULL * 1024ULL * 1024ULL) return 0;
  std::vector<uint8_t> bgra(static_cast<size_t>(byteCount));
  for (size_t i = 0; i < bgra.size(); i += 4) {
    bgra[i + 0] = rgba[i + 2];
    bgra[i + 1] = rgba[i + 1];
    bgra[i + 2] = rgba[i + 0];
    bgra[i + 3] = rgba[i + 3];
  }
  ComPtr<ID3D11DeviceContext> context;
  surface->device->GetImmediateContext(&context);
  if (!context) return 0;
  context->UpdateSubresource(surface->texture.Get(), 0, nullptr, bgra.data(), width * 4, 0);

  // Complete the shared-resource write before Electron imports the NT handle.
  D3D11_QUERY_DESC queryDescription{};
  queryDescription.Query = D3D11_QUERY_EVENT;
  ComPtr<ID3D11Query> completion;
  if (FAILED(surface->device->CreateQuery(&queryDescription, &completion)) || !completion) {
    context->Flush();
    return 0;
  }
  context->End(completion.Get());
  context->Flush();
  for (int attempt = 0; attempt < 20000; ++attempt) {
    const HRESULT status = context->GetData(completion.Get(), nullptr, 0, 0);
    if (status == S_OK) return 1;
    if (status != S_FALSE) return 0;
    Sleep(0);
  }
  return 0;
}

KINETIX_GPU_API void KinetixGpuReleaseSharedSurface(KinetixGpuSurface* surface) {
  if (!surface) return;
  if (surface->glObject) KinetixGpuUnregisterOpenGLTexture(surface);
  if (surface->interopDevice) {
    const auto closeDevice = LoadWglFunction<WglCloseDevice>("wglDXCloseDeviceNV");
    if (closeDevice) closeDevice(surface->interopDevice);
    surface->interopDevice = nullptr;
  }
  if (surface->sharedHandle) {
    CloseHandle(surface->sharedHandle);
    surface->sharedHandle = nullptr;
  }
  delete surface;
}
