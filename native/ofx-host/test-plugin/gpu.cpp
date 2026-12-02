#include <algorithm>
#include <cstring>

#if defined(_WIN32)
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <GL/gl.h>
#elif defined(__APPLE__)
#include <OpenGL/gl.h>
#else
#include <GL/gl.h>
#endif

#include "ofxImageEffect.h"
#include "ofxGPURender.h"
#include "ofxPixels.h"

static OfxHost* gHost = nullptr;
static OfxImageEffectSuiteV1* gEffectSuite = nullptr;
static OfxPropertySuiteV1* gPropertySuite = nullptr;
static OfxImageEffectOpenGLRenderSuiteV1* gOpenGLSuite = nullptr;

static OfxStatus defineRgbaClip(OfxImageEffectHandle effect, const char* name) {
  OfxPropertySetHandle props = nullptr;
  const OfxStatus status = gEffectSuite->clipDefine(effect, name, &props);
  if (status != kOfxStatOK) return status;
  return gPropertySuite->propSetString(props, kOfxImageEffectPropSupportedComponents, 0, kOfxImageComponentRGBA);
}

static OfxStatus describe(OfxImageEffectHandle effect) {
  OfxPropertySetHandle props = nullptr;
  gEffectSuite->getPropertySet(effect, &props);
  gPropertySuite->propSetString(props, kOfxPropLabel, 0, "Kinetix OpenGL Texture Copy Test");
  gPropertySuite->propSetString(props, kOfxImageEffectPluginPropGrouping, 0, "NTech GPU Test Fixtures");
  gPropertySuite->propSetString(props, kOfxImageEffectPropSupportedContexts, 0, kOfxImageEffectContextFilter);
  gPropertySuite->propSetString(props, kOfxImageEffectPropSupportedPixelDepths, 0, kOfxBitDepthByte);
  gPropertySuite->propSetString(props, kOfxImageEffectPropOpenGLRenderSupported, 0, "true");
  gPropertySuite->propSetString(props, kOfxImageEffectPropCPURenderSupported, 0, "true");
  return kOfxStatOK;
}

static OfxStatus describeInContext(OfxImageEffectHandle effect) {
  OfxStatus status = defineRgbaClip(effect, kOfxImageEffectOutputClipName);
  if (status != kOfxStatOK) return status;
  return defineRgbaClip(effect, kOfxImageEffectSimpleSourceClipName);
}

static OfxStatus cpuRender(OfxImageEffectHandle effect, OfxTime time, OfxRectI window) {
  OfxImageClipHandle sourceClip = nullptr, outputClip = nullptr;
  if (gEffectSuite->clipGetHandle(effect, kOfxImageEffectSimpleSourceClipName, &sourceClip, nullptr) != kOfxStatOK ||
      gEffectSuite->clipGetHandle(effect, kOfxImageEffectOutputClipName, &outputClip, nullptr) != kOfxStatOK) {
    return kOfxStatErrBadHandle;
  }
  OfxPropertySetHandle source = nullptr, output = nullptr;
  OfxStatus status = kOfxStatFailed;
  if (gEffectSuite->clipGetImage(sourceClip, time, nullptr, &source) != kOfxStatOK || !source) goto cleanup;
  if (gEffectSuite->clipGetImage(outputClip, time, nullptr, &output) != kOfxStatOK || !output) goto cleanup;
  {
    void* src = nullptr; void* dst = nullptr;
    int srcRow = 0, dstRow = 0;
    OfxRectI srcBounds{}, dstBounds{};
    gPropertySuite->propGetPointer(source, kOfxImagePropData, 0, &src);
    gPropertySuite->propGetPointer(output, kOfxImagePropData, 0, &dst);
    gPropertySuite->propGetInt(source, kOfxImagePropRowBytes, 0, &srcRow);
    gPropertySuite->propGetInt(output, kOfxImagePropRowBytes, 0, &dstRow);
    gPropertySuite->propGetIntN(source, kOfxImagePropBounds, 4, &srcBounds.x1);
    gPropertySuite->propGetIntN(output, kOfxImagePropBounds, 4, &dstBounds.x1);
    if (!src || !dst) goto cleanup;
    for (int y = window.y1; y < window.y2; ++y) {
      for (int x = window.x1; x < window.x2; ++x) {
        if (x < srcBounds.x1 || x >= srcBounds.x2 || y < srcBounds.y1 || y >= srcBounds.y2 ||
            x < dstBounds.x1 || x >= dstBounds.x2 || y < dstBounds.y1 || y >= dstBounds.y2) continue;
        const auto* inputPixel = static_cast<const unsigned char*>(src) +
          (y - srcBounds.y1) * srcRow + (x - srcBounds.x1) * 4;
        auto* outputPixel = static_cast<unsigned char*>(dst) +
          (y - dstBounds.y1) * dstRow + (x - dstBounds.x1) * 4;
        std::memcpy(outputPixel, inputPixel, 4);
      }
    }
  }
  status = kOfxStatOK;
cleanup:
  if (source) gEffectSuite->clipReleaseImage(source);
  if (output) gEffectSuite->clipReleaseImage(output);
  return status;
}

static OfxStatus gpuRender(OfxImageEffectHandle effect, OfxTime time, OfxRectI window) {
  OfxImageClipHandle sourceClip = nullptr, outputClip = nullptr;
  if (!gOpenGLSuite ||
      gEffectSuite->clipGetHandle(effect, kOfxImageEffectSimpleSourceClipName, &sourceClip, nullptr) != kOfxStatOK ||
      gEffectSuite->clipGetHandle(effect, kOfxImageEffectOutputClipName, &outputClip, nullptr) != kOfxStatOK) {
    return kOfxStatGLRenderFailed;
  }

  OfxPropertySetHandle sourceTexture = nullptr, outputTexture = nullptr;
  if (gOpenGLSuite->clipLoadTexture(sourceClip, time, kOfxBitDepthByte, nullptr, &sourceTexture) != kOfxStatOK ||
      !sourceTexture) return kOfxStatGLRenderFailed;
  if (gOpenGLSuite->clipLoadTexture(outputClip, time, kOfxBitDepthByte, nullptr, &outputTexture) != kOfxStatOK ||
      !outputTexture) {
    gOpenGLSuite->clipFreeTexture(sourceTexture);
    return kOfxStatGLRenderFailed;
  }

  int sourceIndex = 0, sourceTarget = 0, outputIndex = 0, width = 0, height = 0;
  gPropertySuite->propGetInt(sourceTexture, kOfxImageEffectPropOpenGLTextureIndex, 0, &sourceIndex);
  gPropertySuite->propGetInt(sourceTexture, kOfxImageEffectPropOpenGLTextureTarget, 0, &sourceTarget);
  gPropertySuite->propGetInt(outputTexture, kOfxImageEffectPropOpenGLTextureIndex, 0, &outputIndex);
  OfxRectI bounds{};
  gPropertySuite->propGetIntN(outputTexture, kOfxImagePropBounds, 4, &bounds.x1);
  width = bounds.x2 - bounds.x1;
  height = bounds.y2 - bounds.y1;

  GLenum error = GL_NO_ERROR;
  if (sourceIndex <= 0 || outputIndex <= 0 || width <= 0 || height <= 0) {
    error = GL_INVALID_VALUE;
  } else {
    glViewport(0, 0, width, height);
    glDisable(GL_BLEND);
    glDisable(GL_DEPTH_TEST);
    glEnable(GL_TEXTURE_2D);
    glBindTexture(static_cast<GLenum>(sourceTarget), static_cast<GLuint>(sourceIndex));
    glMatrixMode(GL_PROJECTION);
    glPushMatrix();
    glLoadIdentity();
    glOrtho(0, width, 0, height, -1, 1);
    glMatrixMode(GL_MODELVIEW);
    glPushMatrix();
    glLoadIdentity();
    glBegin(GL_QUADS);
    glTexCoord2f(0.0f, 0.0f); glVertex2f(0.0f, 0.0f);
    glTexCoord2f(1.0f, 0.0f); glVertex2f(static_cast<float>(width), 0.0f);
    glTexCoord2f(1.0f, 1.0f); glVertex2f(static_cast<float>(width), static_cast<float>(height));
    glTexCoord2f(0.0f, 1.0f); glVertex2f(0.0f, static_cast<float>(height));
    glEnd();
    glPopMatrix();
    glMatrixMode(GL_PROJECTION);
    glPopMatrix();
    glMatrixMode(GL_MODELVIEW);
    glDisable(GL_TEXTURE_2D);
    glBindTexture(static_cast<GLenum>(sourceTarget), 0);
    glFinish();
    error = glGetError();
  }

  gOpenGLSuite->clipFreeTexture(sourceTexture);
  gOpenGLSuite->clipFreeTexture(outputTexture);
  if (error != GL_NO_ERROR) return kOfxStatGLRenderFailed;
  (void)window;
  return kOfxStatOK;
}

static OfxStatus render(OfxImageEffectHandle effect, OfxPropertySetHandle inArgs) {
  OfxTime time = 0.0;
  OfxRectI window{};
  int openGLEnabled = 0;
  gPropertySuite->propGetDouble(inArgs, kOfxPropTime, 0, &time);
  gPropertySuite->propGetIntN(inArgs, kOfxImageEffectPropRenderWindow, 4, &window.x1);
  gPropertySuite->propGetInt(inArgs, kOfxImageEffectPropOpenGLEnabled, 0, &openGLEnabled);
  if (openGLEnabled) return gpuRender(effect, time, window);
  return cpuRender(effect, time, window);
}

static OfxStatus onLoad() {
  if (!gHost) return kOfxStatErrMissingHostFeature;
  gEffectSuite = reinterpret_cast<OfxImageEffectSuiteV1*>(
    const_cast<void*>(gHost->fetchSuite(gHost->host, kOfxImageEffectSuite, 1)));
  gPropertySuite = reinterpret_cast<OfxPropertySuiteV1*>(
    const_cast<void*>(gHost->fetchSuite(gHost->host, kOfxPropertySuite, 1)));
  gOpenGLSuite = reinterpret_cast<OfxImageEffectOpenGLRenderSuiteV1*>(
    const_cast<void*>(gHost->fetchSuite(gHost->host, kOfxOpenGLRenderSuite, 1)));
  return gEffectSuite && gPropertySuite ? kOfxStatOK : kOfxStatErrMissingHostFeature;
}

static OfxStatus pluginMain(const char* action, const void* handle, OfxPropertySetHandle inArgs, OfxPropertySetHandle) {
  auto effect = reinterpret_cast<OfxImageEffectHandle>(const_cast<void*>(handle));
  if (std::strcmp(action, kOfxActionLoad) == 0) return onLoad();
  if (std::strcmp(action, kOfxActionDescribe) == 0) return describe(effect);
  if (std::strcmp(action, kOfxImageEffectActionDescribeInContext) == 0) return describeInContext(effect);
  if (std::strcmp(action, kOfxImageEffectActionRender) == 0) return render(effect, inArgs);
  return kOfxStatReplyDefault;
}

static void setHost(OfxHost* host) { gHost = host; }
static OfxPlugin gpuPlugin = {
  kOfxImageEffectPluginApi, 1, "org.ntech.kinetix.OpenGLTextureCopyTest", 1, 0, setHost, pluginMain
};

OfxPlugin* OfxGetPlugin(int index) { return index == 0 ? &gpuPlugin : nullptr; }
int OfxGetNumberOfPlugins(void) { return 1; }
