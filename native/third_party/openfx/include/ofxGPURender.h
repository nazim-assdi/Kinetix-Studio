#pragma once
#ifndef KINETIX_OFX_GPU_RENDER_H
#define KINETIX_OFX_GPU_RENDER_H

/* OpenFX 1.5 OpenGL render-suite declarations.
 * Constants and V1 function layout follow the OpenFX specification.
 * SPDX-License-Identifier: BSD-3-Clause
 */
#include "ofxImageEffect.h"

#ifdef __cplusplus
extern "C" {
#endif

#define kOfxOpenGLRenderSuite "OfxImageEffectOpenGLRenderSuite"
#define kOfxImageEffectPropOpenGLRenderSupported "OfxImageEffectPropOpenGLRenderSupported"
#define kOfxImageEffectPropOpenGLEnabled "OfxImageEffectPropOpenGLEnabled"
#define kOfxImageEffectPropOpenGLTextureIndex "OfxImageEffectPropOpenGLTextureIndex"
#define kOfxImageEffectPropOpenGLTextureTarget "OfxImageEffectPropOpenGLTextureTarget"
#define kOfxActionOpenGLContextAttached "OfxActionOpenGLContextAttached"
#define kOfxActionOpenGLContextDetached "kOfxActionOpenGLContextDetached"

typedef struct OfxImageEffectOpenGLRenderSuiteV1 {
  OfxStatus (*clipLoadTexture)(
    OfxImageClipHandle clip,
    OfxTime time,
    const char* format,
    const OfxRectD* region,
    OfxPropertySetHandle* textureHandle
  );
  OfxStatus (*clipFreeTexture)(OfxPropertySetHandle textureHandle);
  OfxStatus (*flushResources)(void);
} OfxImageEffectOpenGLRenderSuiteV1;

#define kOfxStatGPUOutOfMemory ((int)1001)
#define kOfxStatGLOutOfMemory ((int)1001)
#define kOfxStatGPURenderFailed ((int)1002)
#define kOfxStatGLRenderFailed ((int)1002)

#ifdef __cplusplus
}
#endif
#endif
