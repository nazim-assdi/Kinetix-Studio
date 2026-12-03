#define WIN32_LEAN_AND_MEAN
#define NOMINMAX

#include "kinetix_dawn_interop.h"
#include "kinetix_gpu_bridge.h"

#include <dawn/native/D3D11Backend.h>
#include <webgpu/webgpu_cpp.h>

#include <new>

struct KinetixDawnSharedTexture {
  wgpu::Device device;
  wgpu::SharedTextureMemory memory;
  wgpu::Texture texture;
  bool inAccess = false;
};

KINETIX_DAWN_API KinetixDawnSharedTexture* KinetixDawnImportGpuSurface(
    void* nativeWgpuDevice,
    KinetixGpuSurface* surface
) {
  if (!nativeWgpuDevice || !surface) return nullptr;

  auto* result = new (std::nothrow) KinetixDawnSharedTexture();
  if (!result) return nullptr;

  result->device = wgpu::Device::Acquire(static_cast<WGPUDevice>(nativeWgpuDevice));
  if (!result->device) {
    delete result;
    return nullptr;
  }

  // Dawn must wrap a D3D11 texture from the very same device that backs this WGPUDevice.
  auto dawnD3dDevice = dawn::native::d3d11::GetD3D11Device(result->device.Get());
  auto* surfaceD3dDevice = static_cast<ID3D11Device*>(KinetixGpuGetD3D11Device(surface));
  auto* surfaceTexture = static_cast<ID3D11Texture2D*>(KinetixGpuGetD3D11Texture2D(surface));
  if (!dawnD3dDevice || !surfaceD3dDevice || !surfaceTexture ||
      dawnD3dDevice.Get() != surfaceD3dDevice) {
    delete result;
    return nullptr;
  }

  if (!result->device.HasFeature(wgpu::FeatureName::SharedTextureMemoryD3D11Texture2D)) {
    delete result;
    return nullptr;
  }

  dawn::native::d3d11::SharedTextureMemoryD3D11Texture2DDescriptor textureChain;
  textureChain.texture = surfaceTexture;

  wgpu::SharedTextureMemoryDescriptor memoryDescriptor{};
  memoryDescriptor.nextInChain = &textureChain;
  result->memory = result->device.ImportSharedTextureMemory(&memoryDescriptor);
  if (!result->memory) {
    delete result;
    return nullptr;
  }

  wgpu::SharedTextureMemoryProperties properties{};
  result->memory.GetProperties(&properties);
  if (properties.format != wgpu::TextureFormat::BGRA8Unorm ||
      properties.size.width == 0 || properties.size.height == 0) {
    delete result;
    return nullptr;
  }

  wgpu::TextureDescriptor textureDescriptor{};
  textureDescriptor.dimension = wgpu::TextureDimension::e2D;
  textureDescriptor.format = properties.format;
  textureDescriptor.size = properties.size;
  textureDescriptor.mipLevelCount = 1;
  textureDescriptor.sampleCount = 1;
  textureDescriptor.usage = properties.usage;
  result->texture = result->memory.CreateTexture(&textureDescriptor);
  if (!result->texture) {
    delete result;
    return nullptr;
  }

  return result;
}

KINETIX_DAWN_API int KinetixDawnBeginAccess(
    KinetixDawnSharedTexture* sharedTexture,
    int initialized
) {
  if (!sharedTexture || !sharedTexture->memory || !sharedTexture->texture ||
      sharedTexture->inAccess) return 0;
  wgpu::SharedTextureMemoryBeginAccessDescriptor descriptor{};
  descriptor.concurrentRead = false;
  descriptor.initialized = initialized != 0;
  if (!sharedTexture->memory.BeginAccess(sharedTexture->texture, &descriptor)) return 0;
  sharedTexture->inAccess = true;
  return 1;
}

KINETIX_DAWN_API int KinetixDawnEndAccess(KinetixDawnSharedTexture* sharedTexture) {
  if (!sharedTexture || !sharedTexture->memory || !sharedTexture->texture ||
      !sharedTexture->inAccess) return 0;
  wgpu::SharedTextureMemoryEndAccessState state{};
  const bool ended = sharedTexture->memory.EndAccess(sharedTexture->texture, &state);
  if (!ended) return 0;
  sharedTexture->inAccess = false;
  return 1;
}

KINETIX_DAWN_API void* KinetixDawnGetTextureHandle(KinetixDawnSharedTexture* sharedTexture) {
  if (!sharedTexture || !sharedTexture->texture) return nullptr;
  return static_cast<void*>(sharedTexture->texture.Get());
}

KINETIX_DAWN_API void KinetixDawnReleaseSharedTexture(KinetixDawnSharedTexture* sharedTexture) {
  if (!sharedTexture) return;
  if (sharedTexture->inAccess) KinetixDawnEndAccess(sharedTexture);
  sharedTexture->texture = nullptr;
  sharedTexture->memory = nullptr;
  sharedTexture->device = nullptr;
  delete sharedTexture;
}
