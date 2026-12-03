#pragma once
#include <stdint.h>

#ifdef _WIN32
#ifdef KINETIX_DAWN_INTEROP_EXPORTS
#define KINETIX_DAWN_API extern "C" __declspec(dllexport)
#else
#define KINETIX_DAWN_API extern "C" __declspec(dllimport)
#endif

struct KinetixGpuSurface;
struct KinetixDawnSharedTexture;

/**
 * Imports a Kinetix D3D11 surface into the supplied Dawn native WGPUDevice.
 * The D3D11 surface must have been created on the exact ID3D11Device owned by
 * that Dawn device. This is native-only; it cannot accept a JS GPUDevice.
 */
KINETIX_DAWN_API KinetixDawnSharedTexture* KinetixDawnImportGpuSurface(
    void* nativeWgpuDevice,
    KinetixGpuSurface* surface
);

/** Begins the exclusive Dawn access epoch before the texture is used on GPU. */
KINETIX_DAWN_API int KinetixDawnBeginAccess(KinetixDawnSharedTexture* sharedTexture, int initialized);

/** Ends the Dawn access epoch and releases exported synchronization state. */
KINETIX_DAWN_API int KinetixDawnEndAccess(KinetixDawnSharedTexture* sharedTexture);

/** Borrowed WGPUTexture handle; valid until the shared-texture wrapper is destroyed. */
KINETIX_DAWN_API void* KinetixDawnGetTextureHandle(KinetixDawnSharedTexture* sharedTexture);

/** Releases the Dawn texture and shared-memory import. */
KINETIX_DAWN_API void KinetixDawnReleaseSharedTexture(KinetixDawnSharedTexture* sharedTexture);
#endif
