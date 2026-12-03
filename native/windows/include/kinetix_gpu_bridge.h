#pragma once
#include <stdint.h>

#ifdef _WIN32
#include <windows.h>
#include <GL/gl.h>
#ifdef KINETIX_GPU_BRIDGE_EXPORTS
#define KINETIX_GPU_API extern "C" __declspec(dllexport)
#else
#define KINETIX_GPU_API extern "C" __declspec(dllimport)
#endif

struct KinetixGpuSurface;

KINETIX_GPU_API KinetixGpuSurface* KinetixGpuCreateSharedSurface(
    uint32_t width,
    uint32_t height,
    uint64_t* sharedNtHandle
);
KINETIX_GPU_API KinetixGpuSurface* KinetixGpuCreateSharedSurfaceOnD3D11Device(
    void* nativeD3D11Device,
    uint32_t width,
    uint32_t height,
    uint64_t* sharedNtHandle
);
KINETIX_GPU_API void* KinetixGpuGetD3D11Device(const KinetixGpuSurface* surface);
KINETIX_GPU_API void* KinetixGpuGetD3D11Texture2D(const KinetixGpuSurface* surface);
KINETIX_GPU_API uint64_t KinetixGpuGetSharedHandle(const KinetixGpuSurface* surface);
KINETIX_GPU_API int KinetixGpuRegisterOpenGLTexture(KinetixGpuSurface* surface, GLuint textureName);
KINETIX_GPU_API int KinetixGpuLockOpenGLTexture(KinetixGpuSurface* surface);
KINETIX_GPU_API int KinetixGpuUnlockOpenGLTexture(KinetixGpuSurface* surface);
KINETIX_GPU_API int KinetixGpuUnregisterOpenGLTexture(KinetixGpuSurface* surface);
KINETIX_GPU_API int KinetixGpuDuplicateSharedHandleToProcess(const KinetixGpuSurface* surface, uint32_t processId, uint64_t* remoteNtHandle);
KINETIX_GPU_API int KinetixGpuUploadRgbaToSurface(KinetixGpuSurface* surface, const uint8_t* rgba, uint32_t width, uint32_t height);
KINETIX_GPU_API void KinetixGpuReleaseSharedSurface(KinetixGpuSurface* surface);
#endif
