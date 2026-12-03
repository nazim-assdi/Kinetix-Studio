#include <algorithm>
#include <cmath>
#include <cstring>

#include "ofxCore.h"
#include "ofxImageEffect.h"
#include "ofxParam.h"
#include "ofxProperty.h"

namespace {
OfxHost* gHost = nullptr;
const OfxPropertySuiteV1* gProperty = nullptr;
const OfxImageEffectSuiteV1* gImageEffect = nullptr;
const OfxParameterSuiteV1* gParameter = nullptr;

void SetHost(OfxHost* host) {
  gHost = host;
}

OfxStatus MainEntry(
  const char* action,
  const void* handle,
  OfxPropertySetHandle inArgs,
  OfxPropertySetHandle
) {
  if (!action) return kOfxStatErrValue;

  if (std::strcmp(action, kOfxActionLoad) == 0) {
    if (!gHost || !gHost->fetchSuite) return kOfxStatErrMissingHostFeature;
    gProperty = static_cast<const OfxPropertySuiteV1*>(
      gHost->fetchSuite(gHost->host, kOfxPropertySuite, 1)
    );
    gImageEffect = static_cast<const OfxImageEffectSuiteV1*>(
      gHost->fetchSuite(gHost->host, kOfxImageEffectSuite, 1)
    );
    gParameter = static_cast<const OfxParameterSuiteV1*>(
      gHost->fetchSuite(gHost->host, kOfxParameterSuite, 1)
    );
    return gProperty && gImageEffect && gParameter ? kOfxStatOK : kOfxStatErrMissingHostFeature;
  }

  if (std::strcmp(action, kOfxActionDescribe) == 0) {
    if (!gImageEffect || !handle || !gProperty) return kOfxStatErrBadHandle;
    OfxPropertySetHandle properties = nullptr;
    if (gImageEffect->getPropertySet(
          const_cast<OfxImageEffectHandle>(static_cast<const OfxImageEffectStruct*>(handle)),
          &properties) != kOfxStatOK) {
      return kOfxStatErrBadHandle;
    }
    const char* contexts[] = { kOfxImageEffectContextFilter };
    return gProperty->propSetStringN(
      properties, kOfxImageEffectPropSupportedContexts, 1, contexts
    );
  }

  if (std::strcmp(action, kOfxImageEffectActionDescribeInContext) == 0) {
    if (!gImageEffect || !gParameter || !handle || !inArgs) return kOfxStatErrBadHandle;
    OfxParamSetHandle paramSet = nullptr;
    if (gImageEffect->getParamSet(
          const_cast<OfxImageEffectHandle>(static_cast<const OfxImageEffectStruct*>(handle)),
          &paramSet) != kOfxStatOK) {
      return kOfxStatErrBadHandle;
    }
    OfxPropertySetHandle amountProperties = nullptr;
    if (gParameter->paramDefine(paramSet, kOfxParamTypeDouble, "amount", &amountProperties) != kOfxStatOK) {
      return kOfxStatFailed;
    }
    gProperty->propSetString(amountProperties, kOfxPropLabel, 0, "Amount");
    gProperty->propSetDouble(amountProperties, kOfxParamPropDefault, 0, 0.5);

    OfxPropertySetHandle inputProperties = nullptr;
    if (gImageEffect->clipDefine(
          const_cast<OfxImageEffectHandle>(static_cast<const OfxImageEffectStruct*>(handle)),
          "Source",
          &inputProperties) != kOfxStatOK) {
      return kOfxStatFailed;
    }
    gProperty->propSetString(inputProperties, kOfxPropLabel, 0, "Source");
    gProperty->propSetInt(inputProperties, kOfxImageClipPropOptional, 0, 1);
    return kOfxStatOK;
  }

  if (std::strcmp(action, kOfxActionCreateInstance) == 0) {
    if (!gImageEffect || !gParameter || !handle) return kOfxStatErrBadHandle;
    const auto effect = const_cast<OfxImageEffectHandle>(
      static_cast<const OfxImageEffectStruct*>(handle)
    );
    OfxParamSetHandle paramSet = nullptr;
    if (gImageEffect->getParamSet(effect, &paramSet) != kOfxStatOK) return kOfxStatErrBadHandle;
        // Exercise typed parameter values and keyframe storage exposed by the host.
        OfxParamHandle amount = nullptr;
        if (gParameter->paramGetHandle(paramSet, "amount", &amount, nullptr) != kOfxStatOK) {
          return kOfxStatFailed;
        }
        if (gParameter->paramSetValue(amount, 0.5) != kOfxStatOK) return kOfxStatFailed;
        double currentValue = 0.0;
        if (gParameter->paramGetValue(amount, &currentValue) != kOfxStatOK || currentValue != 0.5) {
          return kOfxStatFailed;
        }
        if (gParameter->paramSetValueAtTime(amount, 1.0, 0.75) != kOfxStatOK) return kOfxStatFailed;
        double animatedValue = 0.0;
        if (gParameter->paramGetValueAtTime(amount, 1.0, &animatedValue) != kOfxStatOK || animatedValue != 0.75) {
          return kOfxStatFailed;
        }
        unsigned int keyCount = 0;
        if (gParameter->paramGetNumKeys(amount, &keyCount) != kOfxStatOK || keyCount != 1) return kOfxStatFailed;
        int keyIndex = -1;
        if (gParameter->paramGetKeyIndex(amount, 1.0, 0, &keyIndex) != kOfxStatOK || keyIndex != 0) {
          return kOfxStatFailed;
        }
    OfxImageClipHandle source = nullptr;
    if (gImageEffect->clipGetHandle(effect, "Source", &source, nullptr) != kOfxStatOK) {
      return kOfxStatFailed;
    }
    return kOfxStatOK;
  }

  if (std::strcmp(action, kOfxImageEffectActionRender) == 0) {
    if (!gImageEffect || !gParameter || !gProperty || !handle) return kOfxStatErrBadHandle;
    const auto effect = const_cast<OfxImageEffectHandle>(
      static_cast<const OfxImageEffectStruct*>(handle)
    );
    OfxParamSetHandle paramSet = nullptr;
    if (gImageEffect->getParamSet(effect, &paramSet) != kOfxStatOK) return kOfxStatErrBadHandle;

    OfxParamHandle amount = nullptr;
    if (gParameter->paramGetHandle(paramSet, "amount", &amount, nullptr) != kOfxStatOK) return kOfxStatErrBadHandle;
    double multiplier = 1.0;
    if (gParameter->paramGetValueAtTime(amount, 1.0, &multiplier) != kOfxStatOK) return kOfxStatFailed;

    OfxImageClipHandle sourceClip = nullptr;
    OfxImageClipHandle outputClip = nullptr;
    if (gImageEffect->clipGetHandle(effect, "Source", &sourceClip, nullptr) != kOfxStatOK ||
        gImageEffect->clipGetHandle(effect, kOfxImageEffectOutputClipName, &outputClip, nullptr) != kOfxStatOK) {
      return kOfxStatFailed;
    }

    OfxPropertySetHandle sourceImage = nullptr;
    OfxPropertySetHandle outputImage = nullptr;
    if (gImageEffect->clipGetImage(sourceClip, 1.0, nullptr, &sourceImage) != kOfxStatOK ||
        gImageEffect->clipGetImage(outputClip, 1.0, nullptr, &outputImage) != kOfxStatOK) {
      if (sourceImage) gImageEffect->clipReleaseImage(sourceImage);
      if (outputImage) gImageEffect->clipReleaseImage(outputImage);
      return kOfxStatFailed;
    }

    void* sourceBytes = nullptr;
    void* outputBytes = nullptr;
    int sourceRowBytes = 0;
    int outputRowBytes = 0;
    int bounds[4]{};
    if (gProperty->propGetPointer(sourceImage, kOfxImagePropData, 0, &sourceBytes) != kOfxStatOK ||
        gProperty->propGetPointer(outputImage, kOfxImagePropData, 0, &outputBytes) != kOfxStatOK ||
        gProperty->propGetInt(sourceImage, kOfxImagePropRowBytes, 0, &sourceRowBytes) != kOfxStatOK ||
        gProperty->propGetInt(outputImage, kOfxImagePropRowBytes, 0, &outputRowBytes) != kOfxStatOK ||
        gProperty->propGetIntN(sourceImage, kOfxImagePropBounds, 4, bounds) != kOfxStatOK ||
        !sourceBytes || !outputBytes) {
      gImageEffect->clipReleaseImage(sourceImage);
      gImageEffect->clipReleaseImage(outputImage);
      return kOfxStatFailed;
    }

    const int width = bounds[2] - bounds[0];
    const int height = bounds[3] - bounds[1];
    auto* source = static_cast<const unsigned char*>(sourceBytes);
    auto* output = static_cast<unsigned char*>(outputBytes);
    for (int y = 0; y < height; ++y) {
      const auto* srcRow = source + y * sourceRowBytes;
      auto* dstRow = output + y * outputRowBytes;
      for (int x = 0; x < width; ++x) {
        const auto* src = srcRow + x * 4;
        auto* dst = dstRow + x * 4;
        dst[0] = static_cast<unsigned char>(std::clamp(std::lround(src[0] * multiplier), 0l, 255l));
        dst[1] = static_cast<unsigned char>(std::clamp(std::lround(src[1] * multiplier), 0l, 255l));
        dst[2] = static_cast<unsigned char>(std::clamp(std::lround(src[2] * multiplier), 0l, 255l));
        dst[3] = src[3];
      }
    }
    gImageEffect->clipReleaseImage(sourceImage);
    gImageEffect->clipReleaseImage(outputImage);
    return kOfxStatOK;
  }

  if (std::strcmp(action, kOfxActionDestroyInstance) == 0) {
    return kOfxStatOK;
  }

  if (std::strcmp(action, kOfxActionUnload) == 0) {
    gHost = nullptr;
    gProperty = nullptr;
    gImageEffect = nullptr;
    gParameter = nullptr;
    return kOfxStatOK;
  }

  return kOfxStatReplyDefault;
}

OfxPlugin gPlugin = {
  kOfxImageEffectPluginApi,
  kOfxImageEffectPluginApiVersion,
  "com.ntech.kinetix.ofx-host-fixture",
  1,
  0,
  SetHost,
  MainEntry,
};
}

extern "C" __declspec(dllexport) int OfxGetNumberOfPlugins() {
  return 1;
}

extern "C" __declspec(dllexport) OfxPlugin* OfxGetPlugin(int index) {
  return index == 0 ? &gPlugin : nullptr;
}
