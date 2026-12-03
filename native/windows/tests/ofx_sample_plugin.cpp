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
