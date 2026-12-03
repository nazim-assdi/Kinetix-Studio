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
KINETIX_GPU_API uint64_t KinetixGpuGetSharedHandle(const KinetixGpuSurface* surface);
KINETIX_GPU_API int KinetixGpuRegisterOpenGLTexture(KinetixGpuSurface* surface, GLuint textureName);
KINETIX_GPU_API int KinetixGpuLockOpenGLTexture(KinetixGpuSurface* surface);
KINETIX_GPU_API int KinetixGpuUnlockOpenGLTexture(KinetixGpuSurface* surface);
KINETIX_GPU_API int KinetixGpuUnregisterOpenGLTexture(KinetixGpuSurface* surface);
KINETIX_GPU_API void KinetixGpuReleaseSharedSurface(KinetixGpuSurface* surface);
#endif
