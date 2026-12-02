// Copyright OpenFX and contributors to the OpenFX project.
// SPDX-License-Identifier: BSD-3-Clause

#include <algorithm>
#include <cmath>
#include <cstring>
#include "ofxImageEffect.h"
#include "ofxParam.h"
#include "ofxPixels.h"

static OfxHost* gHost = nullptr;
static OfxImageEffectSuiteV1* gEffectSuite = nullptr;
static OfxPropertySuiteV1* gPropertySuite = nullptr;
static OfxParameterSuiteV1* gParameterSuite = nullptr;

static OfxRGBAColourB* pixelAt(OfxRGBAColourB* pixels, const OfxRectI& bounds, int x, int y, int rowBytes) {
  if (!pixels || x < bounds.x1 || x >= bounds.x2 || y < bounds.y1 || y >= bounds.y2) return nullptr;
  auto* row = reinterpret_cast<unsigned char*>(pixels) + static_cast<std::size_t>(y - bounds.y1) * rowBytes;
  return reinterpret_cast<OfxRGBAColourB*>(row) + (x - bounds.x1);
}

static OfxStatus defineRgbaClip(OfxImageEffectHandle effect, const char* name) {
  OfxPropertySetHandle properties = nullptr;
  const OfxStatus status = gEffectSuite->clipDefine(effect, name, &properties);
  if (status != kOfxStatOK) return status;
  return gPropertySuite->propSetString(properties, kOfxImageEffectPropSupportedComponents, 0, kOfxImageComponentRGBA);
}

static OfxStatus describe(OfxImageEffectHandle effect) {
  OfxPropertySetHandle properties = nullptr;
  gEffectSuite->getPropertySet(effect, &properties);
  gPropertySuite->propSetString(properties, kOfxPropLabel, 0, "Kinetix Connected Transition Test");
  gPropertySuite->propSetString(properties, kOfxImageEffectPluginPropGrouping, 0, "NTech Test Fixtures");
  gPropertySuite->propSetString(properties, kOfxImageEffectPropSupportedContexts, 0, kOfxImageEffectContextTransition);
  gPropertySuite->propSetString(properties, kOfxImageEffectPropSupportedPixelDepths, 0, kOfxBitDepthByte);
  gPropertySuite->propSetInt(properties, kOfxImageEffectPropSupportsMultipleClipDepths, 0, 0);
  return kOfxStatOK;
}

static OfxStatus describeInContext(OfxImageEffectHandle effect, OfxPropertySetHandle inArgs) {
  char* context = nullptr;
  gPropertySuite->propGetString(inArgs, kOfxImageEffectPropContext, 0, &context);
  if (!context || std::strcmp(context, kOfxImageEffectContextTransition) != 0) return kOfxStatErrUnsupported;

  OfxStatus status = defineRgbaClip(effect, kOfxImageEffectOutputClipName);
  if (status != kOfxStatOK) return status;
  status = defineRgbaClip(effect, kOfxImageEffectTransitionSourceFromClipName);
  if (status != kOfxStatOK) return status;
  status = defineRgbaClip(effect, kOfxImageEffectTransitionSourceToClipName);
  if (status != kOfxStatOK) return status;

  OfxParamSetHandle paramSet = nullptr;
  status = gEffectSuite->getParamSet(effect, &paramSet);
  if (status != kOfxStatOK) return status;
  OfxPropertySetHandle transitionProperties = nullptr;
  status = gParameterSuite->paramDefine(paramSet, kOfxParamTypeDouble, kOfxImageEffectTransitionParamName, &transitionProperties);
  if (status != kOfxStatOK) return status;
  gPropertySuite->propSetString(transitionProperties, kOfxPropLabel, 0, "Transition");
  gPropertySuite->propSetDouble(transitionProperties, kOfxParamPropDefault, 0, 0.5);
  gPropertySuite->propSetDouble(transitionProperties, kOfxParamPropMin, 0, 0.0);
  gPropertySuite->propSetDouble(transitionProperties, kOfxParamPropMax, 0, 1.0);
  gPropertySuite->propSetDouble(transitionProperties, kOfxParamPropDisplayMin, 0, 0.0);
  gPropertySuite->propSetDouble(transitionProperties, kOfxParamPropDisplayMax, 0, 1.0);
  return kOfxStatOK;
}

static OfxStatus render(OfxImageEffectHandle effect, OfxPropertySetHandle inArgs) {
  OfxTime time = 0.0;
  OfxRectI window{};
  gPropertySuite->propGetDouble(inArgs, kOfxPropTime, 0, &time);
  gPropertySuite->propGetIntN(inArgs, kOfxImageEffectPropRenderWindow, 4, &window.x1);

  OfxParamSetHandle paramSet = nullptr;
  OfxParamHandle transitionParam = nullptr;
  if (gEffectSuite->getParamSet(effect, &paramSet) != kOfxStatOK ||
      gParameterSuite->paramGetHandle(paramSet, kOfxImageEffectTransitionParamName, &transitionParam, nullptr) != kOfxStatOK) {
    return kOfxStatErrBadHandle;
  }
  double progress = 0.5;
  if (gParameterSuite->paramGetValueAtTime(transitionParam, time, &progress) != kOfxStatOK) return kOfxStatFailed;
  progress = std::max(0.0, std::min(1.0, progress));

  OfxImageClipHandle fromClip = nullptr, toClip = nullptr, outputClip = nullptr;
  if (gEffectSuite->clipGetHandle(effect, kOfxImageEffectTransitionSourceFromClipName, &fromClip, nullptr) != kOfxStatOK ||
      gEffectSuite->clipGetHandle(effect, kOfxImageEffectTransitionSourceToClipName, &toClip, nullptr) != kOfxStatOK ||
      gEffectSuite->clipGetHandle(effect, kOfxImageEffectOutputClipName, &outputClip, nullptr) != kOfxStatOK) {
    return kOfxStatErrBadHandle;
  }

  OfxPropertySetHandle fromImage = nullptr, toImage = nullptr, outputImage = nullptr;
  OfxStatus status = kOfxStatOK;
  if (gEffectSuite->clipGetImage(fromClip, time, nullptr, &fromImage) != kOfxStatOK || !fromImage) {
    status = kOfxStatFailed;
    goto cleanup;
  }
  if (gEffectSuite->clipGetImage(toClip, time, nullptr, &toImage) != kOfxStatOK || !toImage) {
    status = kOfxStatFailed;
    goto cleanup;
  }
  if (gEffectSuite->clipGetImage(outputClip, time, nullptr, &outputImage) != kOfxStatOK || !outputImage) {
    status = kOfxStatFailed;
    goto cleanup;
  }

  {
    void* fromData = nullptr;
    void* toData = nullptr;
    void* outputData = nullptr;
    int fromRowBytes = 0, toRowBytes = 0, outputRowBytes = 0;
    OfxRectI fromBounds{}, toBounds{}, outputBounds{};
    gPropertySuite->propGetPointer(fromImage, kOfxImagePropData, 0, &fromData);
    gPropertySuite->propGetPointer(toImage, kOfxImagePropData, 0, &toData);
    gPropertySuite->propGetPointer(outputImage, kOfxImagePropData, 0, &outputData);
    gPropertySuite->propGetInt(fromImage, kOfxImagePropRowBytes, 0, &fromRowBytes);
    gPropertySuite->propGetInt(toImage, kOfxImagePropRowBytes, 0, &toRowBytes);
    gPropertySuite->propGetInt(outputImage, kOfxImagePropRowBytes, 0, &outputRowBytes);
    gPropertySuite->propGetIntN(fromImage, kOfxImagePropBounds, 4, &fromBounds.x1);
    gPropertySuite->propGetIntN(toImage, kOfxImagePropBounds, 4, &toBounds.x1);
    gPropertySuite->propGetIntN(outputImage, kOfxImagePropBounds, 4, &outputBounds.x1);
    if (!fromData || !toData || !outputData) {
      status = kOfxStatFailed;
      goto cleanup;
    }
    auto* fromPixels = static_cast<OfxRGBAColourB*>(fromData);
    auto* toPixels = static_cast<OfxRGBAColourB*>(toData);
    auto* outputPixels = static_cast<OfxRGBAColourB*>(outputData);
    for (int y = window.y1; y < window.y2; ++y) {
      for (int x = window.x1; x < window.x2; ++x) {
        const auto* from = pixelAt(fromPixels, fromBounds, x, y, fromRowBytes);
        const auto* to = pixelAt(toPixels, toBounds, x, y, toRowBytes);
        auto* destination = pixelAt(outputPixels, outputBounds, x, y, outputRowBytes);
        if (!destination) continue;
        for (int channel = 0; channel < 4; ++channel) {
          const double a = from ? reinterpret_cast<const unsigned char*>(from)[channel] : 0.0;
          const double b = to ? reinterpret_cast<const unsigned char*>(to)[channel] : 0.0;
          reinterpret_cast<unsigned char*>(destination)[channel] =
            static_cast<unsigned char>(std::round(a + (b - a) * progress));
        }
      }
    }
  }

cleanup:
  if (fromImage) gEffectSuite->clipReleaseImage(fromImage);
  if (toImage) gEffectSuite->clipReleaseImage(toImage);
  if (outputImage) gEffectSuite->clipReleaseImage(outputImage);
  return status;
}

static OfxStatus onLoad() {
  if (!gHost) return kOfxStatErrMissingHostFeature;
  gEffectSuite = reinterpret_cast<OfxImageEffectSuiteV1*>(const_cast<void*>(gHost->fetchSuite(gHost->host, kOfxImageEffectSuite, 1)));
  gPropertySuite = reinterpret_cast<OfxPropertySuiteV1*>(const_cast<void*>(gHost->fetchSuite(gHost->host, kOfxPropertySuite, 1)));
  gParameterSuite = reinterpret_cast<OfxParameterSuiteV1*>(const_cast<void*>(gHost->fetchSuite(gHost->host, kOfxParameterSuite, 1)));
  return gEffectSuite && gPropertySuite && gParameterSuite ? kOfxStatOK : kOfxStatErrMissingHostFeature;
}

static OfxStatus pluginMain(const char* action, const void* handle, OfxPropertySetHandle inArgs, OfxPropertySetHandle) {
  if (std::strcmp(action, kOfxActionLoad) == 0) return onLoad();
  if (std::strcmp(action, kOfxActionDescribe) == 0) return describe(reinterpret_cast<OfxImageEffectHandle>(const_cast<void*>(handle)));
  if (std::strcmp(action, kOfxImageEffectActionDescribeInContext) == 0) {
    return describeInContext(reinterpret_cast<OfxImageEffectHandle>(const_cast<void*>(handle)), inArgs);
  }
  if (std::strcmp(action, kOfxImageEffectActionRender) == 0) {
    return render(reinterpret_cast<OfxImageEffectHandle>(const_cast<void*>(handle)), inArgs);
  }
  return kOfxStatReplyDefault;
}

static void setHost(OfxHost* host) { gHost = host; }
static OfxPlugin transitionPlugin = {
  kOfxImageEffectPluginApi, 1, "org.ntech.kinetix.TransitionBlendTest", 1, 0, setHost, pluginMain
};

OfxPlugin* OfxGetPlugin(int index) { return index == 0 ? &transitionPlugin : nullptr; }
int OfxGetNumberOfPlugins(void) { return 1; }
