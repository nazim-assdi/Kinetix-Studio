// Copyright OpenFX and contributors to the OpenFX project.
// SPDX-License-Identifier: BSD-3-Clause

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdint>
#include <cstring>
#include "ofxImageEffect.h"
#include "ofxParam.h"
#include "ofxPixels.h"

static OfxHost* gHost = nullptr;
static OfxImageEffectSuiteV1* gEffectSuite = nullptr;
static OfxPropertySuiteV1* gPropertySuite = nullptr;
static OfxParameterSuiteV1* gParameterSuite = nullptr;

static float halfToFloat(std::uint16_t half) {
  const std::uint32_t sign = (half & 0x8000U) ? 0x80000000U : 0U;
  const std::uint32_t exponent = (half >> 10) & 0x1fU;
  const std::uint32_t mantissa = half & 0x03ffU;
  std::uint32_t bits = 0;
  if (exponent == 0) {
    if (mantissa == 0) bits = sign;
    else {
      std::uint32_t value = mantissa;
      int unbiased = -14;
      while ((value & 0x0400U) == 0) { value <<= 1; --unbiased; }
      value &= 0x03ffU;
      bits = sign | (static_cast<std::uint32_t>(unbiased + 127) << 23) | (value << 13);
    }
  } else if (exponent == 0x1fU) bits = sign | 0x7f800000U | (mantissa << 13);
  else bits = sign | ((exponent + 112U) << 23) | (mantissa << 13);
  float result = 0.0f;
  std::memcpy(&result, &bits, sizeof(result));
  return result;
}

static std::uint16_t floatToHalf(float value) {
  std::uint32_t bits = 0;
  std::memcpy(&bits, &value, sizeof(bits));
  const std::uint32_t sign = (bits >> 16) & 0x8000U;
  const std::uint32_t exponent = (bits >> 23) & 0xffU;
  const std::uint32_t mantissa = bits & 0x7fffffU;
  if (exponent == 0xffU) return static_cast<std::uint16_t>(sign | 0x7c00U | (mantissa ? 0x0200U : 0U));
  int halfExponent = static_cast<int>(exponent) - 112;
  if (halfExponent <= 0) {
    if (halfExponent < -10) return static_cast<std::uint16_t>(sign);
    const std::uint32_t normalized = (mantissa | 0x800000U) >> (1 - halfExponent);
    return static_cast<std::uint16_t>(sign | ((normalized + 0x1000U) >> 13));
  }
  if (halfExponent >= 31) return static_cast<std::uint16_t>(sign | 0x7c00U);
  std::uint32_t rounded = (mantissa + 0x1000U) >> 13;
  if (rounded == 0x400U) {
    rounded = 0;
    ++halfExponent;
    if (halfExponent >= 31) return static_cast<std::uint16_t>(sign | 0x7c00U);
  }
  return static_cast<std::uint16_t>(sign | (static_cast<std::uint32_t>(halfExponent) << 10) | rounded);
}

static std::size_t bytesPerComponent(const char* depth) {
  if (depth && std::strcmp(depth, kOfxBitDepthHalf) == 0) return 2;
  if (depth && std::strcmp(depth, kOfxBitDepthFloat) == 0) return 4;
  return 1;
}

static float readComponent(const std::uint8_t* source, const char* depth) {
  if (depth && std::strcmp(depth, kOfxBitDepthHalf) == 0) {
    std::uint16_t value = 0;
    std::memcpy(&value, source, sizeof(value));
    return halfToFloat(value);
  }
  if (depth && std::strcmp(depth, kOfxBitDepthFloat) == 0) {
    float value = 0.0f;
    std::memcpy(&value, source, sizeof(value));
    return value;
  }
  return static_cast<float>(*source) / 255.0f;
}

static void writeComponent(std::uint8_t* destination, const char* depth, float value) {
  value = std::max(0.0f, std::min(1.0f, value));
  if (depth && std::strcmp(depth, kOfxBitDepthHalf) == 0) {
    const std::uint16_t encoded = floatToHalf(value);
    std::memcpy(destination, &encoded, sizeof(encoded));
  } else if (depth && std::strcmp(depth, kOfxBitDepthFloat) == 0) {
    std::memcpy(destination, &value, sizeof(value));
  } else {
    *destination = static_cast<std::uint8_t>(std::round(value * 255.0f));
  }
}

static OfxStatus defineRgbaClip(OfxImageEffectHandle effect, const char* name) {
  OfxPropertySetHandle properties = nullptr;
  OfxStatus status = gEffectSuite->clipDefine(effect, name, &properties);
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
  gPropertySuite->propSetString(properties, kOfxImageEffectPropSupportedPixelDepths, 1, kOfxBitDepthHalf);
  gPropertySuite->propSetString(properties, kOfxImageEffectPropSupportedPixelDepths, 2, kOfxBitDepthFloat);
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
  std::fprintf(stderr, "[OFX fixture] RenderTime=%0.6f\\n", time);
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
  std::fprintf(stderr, "[OFX fixture] Transition=%0.6f\\n", progress);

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
    char* pixelDepth = nullptr;
    gPropertySuite->propGetString(fromImage, kOfxImageEffectPropPixelDepth, 0, &pixelDepth);
    gPropertySuite->propGetPointer(fromImage, kOfxImagePropData, 0, &fromData);
    gPropertySuite->propGetPointer(toImage, kOfxImagePropData, 0, &toData);
    gPropertySuite->propGetPointer(outputImage, kOfxImagePropData, 0, &outputData);
    gPropertySuite->propGetInt(fromImage, kOfxImagePropRowBytes, 0, &fromRowBytes);
    gPropertySuite->propGetInt(toImage, kOfxImagePropRowBytes, 0, &toRowBytes);
    gPropertySuite->propGetInt(outputImage, kOfxImagePropRowBytes, 0, &outputRowBytes);
    gPropertySuite->propGetIntN(fromImage, kOfxImagePropBounds, 4, &fromBounds.x1);
    gPropertySuite->propGetIntN(toImage, kOfxImagePropBounds, 4, &toBounds.x1);
    gPropertySuite->propGetIntN(outputImage, kOfxImagePropBounds, 4, &outputBounds.x1);
    if (!fromData || !toData || !outputData || !pixelDepth) {
      status = kOfxStatFailed;
      goto cleanup;
    }
    const std::size_t componentBytes = bytesPerComponent(pixelDepth);
    const auto* fromBytes = static_cast<const std::uint8_t*>(fromData);
    const auto* toBytes = static_cast<const std::uint8_t*>(toData);
    auto* outputBytes = static_cast<std::uint8_t*>(outputData);
    for (int y = window.y1; y < window.y2; ++y) {
      for (int x = window.x1; x < window.x2; ++x) {
        if (x < outputBounds.x1 || x >= outputBounds.x2 || y < outputBounds.y1 || y >= outputBounds.y2) continue;
        const std::uint8_t* fromPixel = nullptr;
        const std::uint8_t* toPixel = nullptr;
        if (x >= fromBounds.x1 && x < fromBounds.x2 && y >= fromBounds.y1 && y < fromBounds.y2) {
          fromPixel = fromBytes + static_cast<std::size_t>(y - fromBounds.y1) * fromRowBytes +
            static_cast<std::size_t>(x - fromBounds.x1) * 4 * componentBytes;
        }
        if (x >= toBounds.x1 && x < toBounds.x2 && y >= toBounds.y1 && y < toBounds.y2) {
          toPixel = toBytes + static_cast<std::size_t>(y - toBounds.y1) * toRowBytes +
            static_cast<std::size_t>(x - toBounds.x1) * 4 * componentBytes;
        }
        auto* destination = outputBytes + static_cast<std::size_t>(y - outputBounds.y1) * outputRowBytes +
          static_cast<std::size_t>(x - outputBounds.x1) * 4 * componentBytes;
        for (int channel = 0; channel < 4; ++channel) {
          const float fromValue = fromPixel ? readComponent(fromPixel + static_cast<std::size_t>(channel) * componentBytes, pixelDepth) : 0.0f;
          const float toValue = toPixel ? readComponent(toPixel + static_cast<std::size_t>(channel) * componentBytes, pixelDepth) : 0.0f;
          if (x == window.x1 && y == window.y1 && channel == 0) {
            std::fprintf(stderr, "[OFX fixture pixels] depth=%s from=%0.6f to=%0.6f progress=%0.6f\\n",
              pixelDepth, fromValue, toValue, progress);
          }
          writeComponent(destination + static_cast<std::size_t>(channel) * componentBytes, pixelDepth,
            fromValue + (toValue - fromValue) * static_cast<float>(progress));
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
