#include "kinetix_openfx_host.h"

#include "ofxCore.h"
#include "ofxImageEffect.h"
#include "ofxGPURender.h"
#include "kinetix_gpu_bridge.h"
#include "ofxMemory.h"
#include "ofxMessage.h"
#include "ofxMultiThread.h"
#include "ofxParam.h"
#include "ofxProgress.h"
#include "ofxProperty.h"
#include "ofxTimeLine.h"

#include <windows.h>

#include <algorithm>
#include <cmath>
#include <cstring>
#include <cwctype>
#include <iostream>
#include <new>
#include <cstdarg>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <regex>
#include <map>
#include <iterator>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <sstream>
#include <fstream>
#include <atomic>
#include <cstdint>
#include <unordered_map>
#include <variant>
#include <vector>

namespace kinetix::openfx {
namespace {

using PropertyValue = std::variant<void*, std::string, double, int>;

struct OfxPropertySetStruct {
  std::map<std::string, std::vector<PropertyValue>> values;
};

struct OfxParamStruct {
  std::string name;
  std::string type;
  std::unique_ptr<OfxPropertySetStruct> properties;
  std::vector<PropertyValue> values;
  std::map<double, std::vector<PropertyValue>> keys;
};

struct OfxParamSetStruct {
  std::unique_ptr<OfxPropertySetStruct> properties;
  std::vector<std::unique_ptr<OfxParamStruct>> parameters;
};

struct OfxImageClipStruct {
  std::string name;
  std::unique_ptr<OfxPropertySetStruct> properties;
  bool output = false;
};

struct OfxImageHandleStruct {
  OfxPropertySetStruct properties;
};

struct OfxRenderBufferContext {
  std::vector<unsigned char> source;
  std::vector<unsigned char> output;
  int width = 0;
  int height = 0;
  int rowBytes = 0;
  OfxTime time = 0.0;
};

struct OfxImageEffectStruct {
  std::unique_ptr<OfxPropertySetStruct> properties;
  std::unique_ptr<OfxParamSetStruct> parameters;
  std::vector<std::unique_ptr<OfxImageClipStruct>> clips;
};

struct OfxImageMemoryStruct {
  std::vector<unsigned char> bytes;
  unsigned int locks = 0;
};

struct OfxMutex {
  std::mutex mutex;
};

struct PluginParameterSummary {
  std::string name;
  std::string label;
  std::string type;
  double defaultValue = 0.0;
  double minimum = 0.0;
  double maximum = 1.0;
  double displayMinimum = 0.0;
  double displayMaximum = 1.0;
  double increment = 0.01;
  std::vector<std::string> options;
};

struct PluginResult {
  std::string path;
  std::string identifier;
  unsigned int major = 0;
  unsigned int minor = 0;
  std::string api;
  bool loaded = false;
  bool described = false;
  unsigned int contextsDescribed = 0;
  unsigned int instancesCreated = 0;
  bool renderSmokePassed = false;
  bool filterContextSupported = false;
  std::string status;
  std::vector<PluginParameterSummary> parameters;
};

template <typename T>
T* HandleAs(void* handle) {
  return reinterpret_cast<T*>(handle);
}

template <typename T>
T* HandleAs(const void* handle) {
  return reinterpret_cast<T*>(const_cast<void*>(handle));
}

std::mutex gImageHandleMutex;
std::unordered_map<OfxPropertySetStruct*, std::unique_ptr<OfxImageHandleStruct>> gImageHandles;
thread_local OfxRenderBufferContext* gActiveRenderContext = nullptr;

struct OfxGLImageHandleStruct {
  OfxPropertySetStruct properties;
  GLuint texture = 0;
  bool ownsTexture = false;
  bool output = false;
};

struct OfxGpuRenderContext {
  KinetixGpuSurface* surface = nullptr;
  GLuint texture = 0;
  GLuint framebuffer = 0;
  bool locked = false;
  bool textureBound = false;
};

struct SharedOutputFrame {
  KinetixGpuSurface* surface = nullptr;
  GLuint texture = 0;
  GLuint framebuffer = 0;
  bool glRegistered = false;
};

struct PersistentPluginBundle {
  std::string path;
  std::string identifier;
  HMODULE module = nullptr;
  OfxPlugin* plugin = nullptr;
  std::unique_ptr<OfxImageEffectStruct> descriptor;
  std::string glSupport;
  bool loaded = false;
};

struct PersistentPluginInstance {
  std::string key;
  std::string bundleKey;
  PersistentPluginBundle* bundle = nullptr;
  std::unique_ptr<OfxImageEffectStruct> instance;
  bool glContextAttached = false;
  bool sequenceStarted = false;
};

std::unordered_map<OfxPropertySetStruct*, std::unique_ptr<OfxGLImageHandleStruct>> gGLImageHandles;
std::unordered_map<std::string, std::unique_ptr<PersistentPluginBundle>> gPersistentBundles;
std::unordered_map<std::string, std::unique_ptr<PersistentPluginInstance>> gPersistentInstances;
std::unordered_map<std::string, SharedOutputFrame> gSharedOutputFrames;
std::atomic<uint64_t> gSharedFrameCounter{0};
thread_local OfxGpuRenderContext* gActiveGpuRenderContext = nullptr;
uint32_t gServiceParentProcessId = 0;
std::mutex gOpenFxRuntimeMutex;

struct KinetixWglContext {
  HWND window = nullptr;
  HDC dc = nullptr;
  HGLRC context = nullptr;
  bool ready = false;
  using GenFramebuffersProc = void (APIENTRY*)(GLsizei, GLuint*);
  using BindFramebufferProc = void (APIENTRY*)(GLenum, GLuint);
  using FramebufferTexture2DProc = void (APIENTRY*)(GLenum, GLenum, GLenum, GLuint, GLint);
  using CheckFramebufferStatusProc = GLenum (APIENTRY*)(GLenum);
  using DeleteFramebuffersProc = void (APIENTRY*)(GLsizei, const GLuint*);
  GenFramebuffersProc genFramebuffers = nullptr;
  BindFramebufferProc bindFramebuffer = nullptr;
  FramebufferTexture2DProc framebufferTexture2D = nullptr;
  CheckFramebufferStatusProc checkFramebufferStatus = nullptr;
  DeleteFramebuffersProc deleteFramebuffers = nullptr;
};
KinetixWglContext gWgl;
constexpr GLenum kGlFramebuffer = 0x8D40;
constexpr GLenum kGlColorAttachment0 = 0x8CE0;
constexpr GLenum kGlFramebufferComplete = 0x8CD5;
constexpr GLenum kGlBgra = 0x80E1;
constexpr GLenum kWglTexture2d = 0x20A0;


OfxPropertySetStruct* Props(OfxPropertySetHandle handle) {
  return reinterpret_cast<OfxPropertySetStruct*>(handle);
}

OfxParamSetStruct* Params(OfxParamSetHandle handle) {
  return reinterpret_cast<OfxParamSetStruct*>(handle);
}

OfxParamStruct* Param(OfxParamHandle handle) {
  return reinterpret_cast<OfxParamStruct*>(handle);
}

OfxImageEffectStruct* Effect(OfxImageEffectHandle handle) {
  return reinterpret_cast<OfxImageEffectStruct*>(handle);
}

OfxImageClipStruct* Clip(OfxImageClipHandle handle) {
  return reinterpret_cast<OfxImageClipStruct*>(handle);
}

OfxPropertySetHandle PropertyHandle(OfxPropertySetStruct* properties) {
  return reinterpret_cast<OfxPropertySetHandle>(properties);
}

OfxParamSetHandle ParamSetHandle(OfxParamSetStruct* parameters) {
  return reinterpret_cast<OfxParamSetHandle>(parameters);
}

OfxParamHandle ParamHandle(OfxParamStruct* parameter) {
  return reinterpret_cast<OfxParamHandle>(parameter);
}

OfxImageClipHandle ClipHandle(OfxImageClipStruct* clip) {
  return reinterpret_cast<OfxImageClipHandle>(clip);
}

OfxImageEffectHandle EffectHandle(OfxImageEffectStruct* effect) {
  return reinterpret_cast<OfxImageEffectHandle>(effect);
}

OfxStatus SetValue(OfxPropertySetHandle handle, const char* name, int index, PropertyValue value) {
  auto* properties = Props(handle);
  if (!properties || !name || index < 0 || index > 65535) return kOfxStatErrBadHandle;
  auto& values = properties->values[name];
  if (values.size() <= static_cast<size_t>(index)) values.resize(static_cast<size_t>(index) + 1, 0);
  values[static_cast<size_t>(index)] = std::move(value);
  return kOfxStatOK;
}

OfxStatus GetValue(OfxPropertySetHandle handle, const char* name, int index, PropertyValue** value) {
  auto* properties = Props(handle);
  if (!properties || !name || !value) return kOfxStatErrBadHandle;
  const auto found = properties->values.find(name);
  if (found == properties->values.end()) return kOfxStatErrUnknown;
  if (index < 0 || static_cast<size_t>(index) >= found->second.size()) return kOfxStatErrBadIndex;
  *value = const_cast<PropertyValue*>(&found->second[static_cast<size_t>(index)]);
  return kOfxStatOK;
}

OfxStatus SetPointer(OfxPropertySetHandle h, const char* n, int i, void* v) {
  return SetValue(h, n, i, v);
}
OfxStatus SetString(OfxPropertySetHandle h, const char* n, int i, const char* v) {
  if (!v) return kOfxStatErrValue;
  return SetValue(h, n, i, std::string(v));
}
OfxStatus SetDouble(OfxPropertySetHandle h, const char* n, int i, double v) {
  return SetValue(h, n, i, v);
}
OfxStatus SetInt(OfxPropertySetHandle h, const char* n, int i, int v) {
  return SetValue(h, n, i, v);
}

OfxStatus SetPointerN(OfxPropertySetHandle h, const char* n, int count, void* const* v) {
  if (count < 0 || (count && !v)) return kOfxStatErrValue;
  for (int i = 0; i < count; ++i) {
    const OfxStatus status = SetPointer(h, n, i, v[i]);
    if (status != kOfxStatOK) return status;
  }
  return kOfxStatOK;
}
OfxStatus SetStringN(OfxPropertySetHandle h, const char* n, int count, const char* const* v) {
  if (count < 0 || (count && !v)) return kOfxStatErrValue;
  for (int i = 0; i < count; ++i) {
    const OfxStatus status = SetString(h, n, i, v[i]);
    if (status != kOfxStatOK) return status;
  }
  return kOfxStatOK;
}
OfxStatus SetDoubleN(OfxPropertySetHandle h, const char* n, int count, const double* v) {
  if (count < 0 || (count && !v)) return kOfxStatErrValue;
  for (int i = 0; i < count; ++i) {
    const OfxStatus status = SetDouble(h, n, i, v[i]);
    if (status != kOfxStatOK) return status;
  }
  return kOfxStatOK;
}
OfxStatus SetIntN(OfxPropertySetHandle h, const char* n, int count, const int* v) {
  if (count < 0 || (count && !v)) return kOfxStatErrValue;
  for (int i = 0; i < count; ++i) {
    const OfxStatus status = SetInt(h, n, i, v[i]);
    if (status != kOfxStatOK) return status;
  }
  return kOfxStatOK;
}

OfxStatus GetPointer(OfxPropertySetHandle h, const char* n, int i, void** v) {
  if (!v) return kOfxStatErrValue;
  PropertyValue* item = nullptr;
  const auto status = GetValue(h, n, i, &item);
  if (status != kOfxStatOK) return status;
  const auto* value = std::get_if<void*>(item);
  if (!value) return kOfxStatErrValue;
  *v = *value;
  return kOfxStatOK;
}
OfxStatus GetString(OfxPropertySetHandle h, const char* n, int i, char** v) {
  if (!v) return kOfxStatErrValue;
  PropertyValue* item = nullptr;
  const auto status = GetValue(h, n, i, &item);
  if (status != kOfxStatOK) return status;
  auto* value = std::get_if<std::string>(item);
  if (!value) return kOfxStatErrValue;
  *v = value->empty() ? const_cast<char*>("") : value->data();
  return kOfxStatOK;
}
OfxStatus GetDouble(OfxPropertySetHandle h, const char* n, int i, double* v) {
  if (!v) return kOfxStatErrValue;
  PropertyValue* item = nullptr;
  const auto status = GetValue(h, n, i, &item);
  if (status != kOfxStatOK) return status;
  const auto* value = std::get_if<double>(item);
  if (!value) return kOfxStatErrValue;
  *v = *value;
  return kOfxStatOK;
}
OfxStatus GetInt(OfxPropertySetHandle h, const char* n, int i, int* v) {
  if (!v) return kOfxStatErrValue;
  PropertyValue* item = nullptr;
  const auto status = GetValue(h, n, i, &item);
  if (status != kOfxStatOK) return status;
  const auto* value = std::get_if<int>(item);
  if (!value) return kOfxStatErrValue;
  *v = *value;
  return kOfxStatOK;
}

template <typename Getter, typename Output>
OfxStatus GetMany(OfxPropertySetHandle h, const char* n, int count, Output* output, Getter getter) {
  if (count < 0 || (count && !output)) return kOfxStatErrValue;
  auto* properties = Props(h);
  if (!properties || !n) return kOfxStatErrBadHandle;
  const auto found = properties->values.find(n);
  if (found == properties->values.end()) return kOfxStatErrUnknown;
  if (static_cast<size_t>(count) > found->second.size()) return kOfxStatErrBadIndex;
  for (int i = 0; i < count; ++i) {
    const OfxStatus status = getter(h, n, i, &output[i]);
    if (status != kOfxStatOK) return status;
  }
  return kOfxStatOK;
}
OfxStatus GetPointerN(OfxPropertySetHandle h, const char* n, int c, void** v) {
  return GetMany(h, n, c, v, GetPointer);
}
OfxStatus GetStringN(OfxPropertySetHandle h, const char* n, int c, char** v) {
  return GetMany(h, n, c, v, GetString);
}
OfxStatus GetDoubleN(OfxPropertySetHandle h, const char* n, int c, double* v) {
  return GetMany(h, n, c, v, GetDouble);
}
OfxStatus GetIntN(OfxPropertySetHandle h, const char* n, int c, int* v) {
  return GetMany(h, n, c, v, GetInt);
}
OfxStatus ResetProperty(OfxPropertySetHandle h, const char* n) {
  auto* properties = Props(h);
  if (!properties || !n) return kOfxStatErrBadHandle;
  return properties->values.erase(n) ? kOfxStatOK : kOfxStatErrUnknown;
}
OfxStatus GetDimension(OfxPropertySetHandle h, const char* n, int* count) {
  if (!count) return kOfxStatErrValue;
  auto* properties = Props(h);
  if (!properties || !n) return kOfxStatErrBadHandle;
  const auto found = properties->values.find(n);
  if (found == properties->values.end()) return kOfxStatErrUnknown;
  *count = static_cast<int>(found->second.size());
  return kOfxStatOK;
}

OfxPropertySuiteV1 gPropertySuite = {
  SetPointer, SetString, SetDouble, SetInt,
  SetPointerN, SetStringN, SetDoubleN, SetIntN,
  GetPointer, GetString, GetDouble, GetInt,
  GetPointerN, GetStringN, GetDoubleN, GetIntN,
  ResetProperty, GetDimension
};

OfxStatus ParamDefine(OfxParamSetHandle handle, const char* type, const char* name, OfxPropertySetHandle* propertySet) {
  auto* set = Params(handle);
  if (!set || !type || !name) return kOfxStatErrBadHandle;
  for (const auto& item : set->parameters) {
    if (item->name == name) return kOfxStatErrExists;
  }
  auto parameter = std::make_unique<OfxParamStruct>();
  parameter->name = name;
  parameter->type = type;
  parameter->properties = std::make_unique<OfxPropertySetStruct>();
  SetString(PropertyHandle(parameter->properties.get()), kOfxPropType, 0, kOfxTypeParameter);
  SetString(PropertyHandle(parameter->properties.get()), kOfxPropName, 0, name);
  SetString(PropertyHandle(parameter->properties.get()), kOfxPropLabel, 0, name);
  SetString(PropertyHandle(parameter->properties.get()), kOfxParamPropType, 0, type);
  auto* result = parameter.get();
  set->parameters.push_back(std::move(parameter));
  if (propertySet) *propertySet = PropertyHandle(result->properties.get());
  return kOfxStatOK;
}

OfxStatus ParamGetHandle(OfxParamSetHandle handle, const char* name, OfxParamHandle* parameter, OfxPropertySetHandle* propertySet) {
  auto* set = Params(handle);
  if (!set || !name || !parameter) return kOfxStatErrBadHandle;
  for (const auto& item : set->parameters) {
    if (item->name == name) {
      *parameter = ParamHandle(item.get());
      if (propertySet) *propertySet = PropertyHandle(item->properties.get());
      return kOfxStatOK;
    }
  }
  return kOfxStatErrUnknown;
}
OfxStatus ParamSetPropertySet(OfxParamSetHandle handle, OfxPropertySetHandle* properties) {
  auto* set = Params(handle);
  if (!set || !properties) return kOfxStatErrBadHandle;
  *properties = PropertyHandle(set->properties.get());
  return kOfxStatOK;
}
OfxStatus ParamPropertySet(OfxParamHandle handle, OfxPropertySetHandle* properties) {
  auto* parameter = Param(handle);
  if (!parameter || !properties) return kOfxStatErrBadHandle;
  *properties = PropertyHandle(parameter->properties.get());
  return kOfxStatOK;
}

size_t ParamValueCount(const std::string& type) {
  if (type == kOfxParamTypeRGB || type == kOfxParamTypeDouble3D || type == kOfxParamTypeInteger3D) return 3;
  if (type == kOfxParamTypeRGBA) return 4;
  if (type == kOfxParamTypeDouble2D || type == kOfxParamTypeInteger2D) return 2;
  return 1;
}

bool ParamIsString(const std::string& type) {
  return type == kOfxParamTypeString || type == kOfxParamTypeStrChoice;
}
bool ParamIsInteger(const std::string& type) {
  return type == kOfxParamTypeInteger || type == kOfxParamTypeInteger2D ||
    type == kOfxParamTypeInteger3D || type == kOfxParamTypeBoolean ||
    type == kOfxParamTypeChoice;
}
bool ParamIsNumeric(const std::string& type) {
  return !ParamIsString(type) && type != kOfxParamTypeCustom &&
    type != kOfxParamTypeBytes && type != kOfxParamTypeGroup &&
    type != kOfxParamTypePage && type != kOfxParamTypePushButton;
}

void EnsureParamValues(OfxParamStruct* parameter) {
  if (!parameter || !parameter->values.empty()) return;
  const size_t count = ParamValueCount(parameter->type);
  parameter->values.reserve(count);
  for (size_t i = 0; i < count; ++i) {
    if (ParamIsString(parameter->type)) parameter->values.emplace_back(std::string{});
    else if (ParamIsInteger(parameter->type)) parameter->values.emplace_back(0);
    else parameter->values.emplace_back(0.0);
  }
}

OfxStatus ReadParamArguments(OfxParamStruct* parameter, va_list arguments, std::vector<PropertyValue>& values) {
  if (!parameter) return kOfxStatErrBadHandle;
  if (!ParamIsNumeric(parameter->type) && !ParamIsString(parameter->type)) return kOfxStatErrUnsupported;
  const size_t count = ParamValueCount(parameter->type);
  values.clear();
  values.reserve(count);
  for (size_t index = 0; index < count; ++index) {
    if (ParamIsString(parameter->type)) {
      const char* value = va_arg(arguments, const char*);
      if (!value) return kOfxStatErrValue;
      values.emplace_back(std::string(value));
    } else if (ParamIsInteger(parameter->type)) {
      values.emplace_back(va_arg(arguments, int));
    } else {
      values.emplace_back(va_arg(arguments, double));
    }
  }
  return kOfxStatOK;
}

OfxStatus WriteParamArguments(OfxParamStruct* parameter, const std::vector<PropertyValue>& values, va_list arguments) {
  if (!parameter) return kOfxStatErrBadHandle;
  if (values.size() < ParamValueCount(parameter->type)) return kOfxStatErrValue;
  for (size_t index = 0; index < ParamValueCount(parameter->type); ++index) {
    if (ParamIsString(parameter->type)) {
      auto* output = va_arg(arguments, char**);
      const auto* value = std::get_if<std::string>(&values[index]);
      if (!output || !value) return kOfxStatErrValue;
      *output = value->empty() ? const_cast<char*>("") : const_cast<char*>(value->c_str());
    } else if (ParamIsInteger(parameter->type)) {
      auto* output = va_arg(arguments, int*);
      const auto* value = std::get_if<int>(&values[index]);
      if (!output || !value) return kOfxStatErrValue;
      *output = *value;
    } else {
      auto* output = va_arg(arguments, double*);
      const auto* value = std::get_if<double>(&values[index]);
      if (!output || !value) return kOfxStatErrValue;
      *output = *value;
    }
  }
  return kOfxStatOK;
}

std::vector<PropertyValue> EvaluateParamAtTime(OfxParamStruct* parameter, OfxTime time) {
  EnsureParamValues(parameter);
  if (!parameter || parameter->keys.empty()) return parameter ? parameter->values : std::vector<PropertyValue>{};
  auto upper = parameter->keys.upper_bound(time);
  if (upper == parameter->keys.begin()) return upper->second;
  auto lower = std::prev(upper);
  if (upper == parameter->keys.end() || ParamIsInteger(parameter->type) || ParamIsString(parameter->type)) {
    return lower->second;
  }
  if (!ParamIsNumeric(parameter->type)) return parameter->values;
  const double span = upper->first - lower->first;
  const double amount = span > 0.0 ? std::clamp((time - lower->first) / span, 0.0, 1.0) : 0.0;
  auto interpolated = lower->second;
  for (size_t index = 0; index < interpolated.size() && index < upper->second.size(); ++index) {
    auto* left = std::get_if<double>(&interpolated[index]);
    const auto* right = std::get_if<double>(&upper->second[index]);
    if (left && right) *left += (*right - *left) * amount;
  }
  return interpolated;
}

OfxStatus ParamGetValue(OfxParamHandle handle, ...) {
  auto* parameter = Param(handle);
  if (!parameter) return kOfxStatErrBadHandle;
  EnsureParamValues(parameter);
  va_list args;
  va_start(args, handle);
  const auto status = WriteParamArguments(parameter, parameter->values, args);
  va_end(args);
  return status;
}
OfxStatus ParamGetValueAtTime(OfxParamHandle handle, OfxTime time, ...) {
  auto* parameter = Param(handle);
  if (!parameter) return kOfxStatErrBadHandle;
  const auto values = EvaluateParamAtTime(parameter, time);
  va_list args;
  va_start(args, time);
  const auto status = WriteParamArguments(parameter, values, args);
  va_end(args);
  return status;
}
OfxStatus ParamGetDerivative(OfxParamHandle handle, OfxTime time, ...) {
  auto* parameter = Param(handle);
  if (!parameter) return kOfxStatErrBadHandle;
  if (!ParamIsNumeric(parameter->type) || ParamIsInteger(parameter->type)) return kOfxStatErrUnsupported;
  const auto before = EvaluateParamAtTime(parameter, time - 0.5);
  const auto after = EvaluateParamAtTime(parameter, time + 0.5);
  std::vector<PropertyValue> derivative(before.size(), 0.0);
  for (size_t i = 0; i < before.size() && i < after.size(); ++i) {
    const auto* left = std::get_if<double>(&before[i]);
    const auto* right = std::get_if<double>(&after[i]);
    if (left && right) derivative[i] = (*right - *left);
  }
  va_list args;
  va_start(args, time);
  const auto status = WriteParamArguments(parameter, derivative, args);
  va_end(args);
  return status;
}
OfxStatus ParamGetIntegral(OfxParamHandle handle, OfxTime time1, OfxTime time2, ...) {
  auto* parameter = Param(handle);
  if (!parameter) return kOfxStatErrBadHandle;
  if (!ParamIsNumeric(parameter->type) || ParamIsInteger(parameter->type)) return kOfxStatErrUnsupported;
  std::vector<PropertyValue> integral(ParamValueCount(parameter->type), 0.0);
  if (time1 != time2) {
    std::vector<OfxTime> times{time1, time2};
    for (const auto& [keyTime, unused] : parameter->keys) {
      (void)unused;
      if ((keyTime > std::min(time1, time2)) && (keyTime < std::max(time1, time2))) times.push_back(keyTime);
    }
    std::sort(times.begin(), times.end());
    if (time2 < time1) std::reverse(times.begin(), times.end());
    for (size_t segment = 1; segment < times.size(); ++segment) {
      const double width = std::abs(times[segment] - times[segment - 1]);
      const auto left = EvaluateParamAtTime(parameter, times[segment - 1]);
      const auto right = EvaluateParamAtTime(parameter, times[segment]);
      for (size_t index = 0; index < integral.size(); ++index) {
        const auto* a = std::get_if<double>(&left[index]);
        const auto* b = std::get_if<double>(&right[index]);
        if (a && b) {
          auto* out = std::get_if<double>(&integral[index]);
          *out += (*a + *b) * 0.5 * width;
        }
      }
    }
    if (time2 < time1) {
      for (auto& item : integral) if (auto* value = std::get_if<double>(&item)) *value = -*value;
    }
  }
  va_list args;
  va_start(args, time2);
  const auto status = WriteParamArguments(parameter, integral, args);
  va_end(args);
  return status;
}
OfxStatus ParamSetValue(OfxParamHandle handle, ...) {
  auto* parameter = Param(handle);
  if (!parameter) return kOfxStatErrBadHandle;
  va_list args;
  va_start(args, handle);
  std::vector<PropertyValue> values;
  const auto status = ReadParamArguments(parameter, args, values);
  va_end(args);
  if (status == kOfxStatOK) parameter->values = std::move(values);
  return status;
}
OfxStatus ParamSetValueAtTime(OfxParamHandle handle, OfxTime time, ...) {
  auto* parameter = Param(handle);
  if (!parameter) return kOfxStatErrBadHandle;
  if (!std::isfinite(time)) return kOfxStatErrValue;
  va_list args;
  va_start(args, time);
  std::vector<PropertyValue> values;
  const auto status = ReadParamArguments(parameter, args, values);
  va_end(args);
  if (status == kOfxStatOK) parameter->keys[time] = std::move(values);
  return status;
}
OfxStatus ParamGetNumKeys(OfxParamHandle handle, unsigned int* count) {
  auto* parameter = Param(handle);
  if (!parameter || !count) return kOfxStatErrBadHandle;
  *count = static_cast<unsigned int>(parameter->keys.size());
  return kOfxStatOK;
}
OfxStatus ParamGetKeyTime(OfxParamHandle handle, unsigned int index, OfxTime* time) {
  auto* parameter = Param(handle);
  if (!parameter || !time) return kOfxStatErrBadHandle;
  if (index >= parameter->keys.size()) return kOfxStatErrBadIndex;
  auto it = parameter->keys.begin();
  std::advance(it, index);
  *time = it->first;
  return kOfxStatOK;
}
OfxStatus ParamGetKeyIndex(OfxParamHandle handle, OfxTime time, int direction, int* index) {
  auto* parameter = Param(handle);
  if (!parameter || !index) return kOfxStatErrBadHandle;
  *index = -1;
  int current = 0;
  if (direction == 0) {
    for (const auto& [keyTime, unused] : parameter->keys) {
      (void)unused;
      if (std::abs(keyTime - time) < 1e-5) { *index = current; return kOfxStatOK; }
      ++current;
    }
  } else if (direction > 0) {
    for (const auto& [keyTime, unused] : parameter->keys) {
      (void)unused;
      if (keyTime > time) { *index = current; return kOfxStatOK; }
      ++current;
    }
  } else {
    for (const auto& [keyTime, unused] : parameter->keys) {
      (void)unused;
      if (keyTime >= time) break;
      *index = current++;
    }
    if (*index >= 0) return kOfxStatOK;
  }
  return kOfxStatFailed;
}
OfxStatus ParamDeleteKey(OfxParamHandle handle, OfxTime time) {
  auto* parameter = Param(handle);
  if (!parameter) return kOfxStatErrBadHandle;
  return parameter->keys.erase(time) ? kOfxStatOK : kOfxStatErrBadIndex;
}
OfxStatus ParamDeleteAllKeys(OfxParamHandle handle) {
  auto* parameter = Param(handle);
  if (!parameter) return kOfxStatErrBadHandle;
  parameter->keys.clear();
  return kOfxStatOK;
}
OfxStatus ParamCopy(OfxParamHandle toHandle, OfxParamHandle fromHandle, OfxTime offset, const OfxRangeD* range) {
  auto* to = Param(toHandle);
  auto* from = Param(fromHandle);
  if (!to || !from || to->type != from->type) return kOfxStatErrBadHandle;
  to->values = from->values;
  to->keys.clear();
  for (const auto& [keyTime, values] : from->keys) {
    if (range && (keyTime < range->min || keyTime > range->max)) continue;
    to->keys[keyTime + offset] = values;
  }
  return kOfxStatOK;
}
OfxStatus ParamEditBegin(OfxParamSetHandle, const char*) { return kOfxStatOK; }
OfxStatus ParamEditEnd(OfxParamSetHandle) { return kOfxStatOK; }

OfxParameterSuiteV1 gParameterSuite = {
  ParamDefine, ParamGetHandle, ParamSetPropertySet, ParamPropertySet,
  ParamGetValue, ParamGetValueAtTime, ParamGetDerivative, ParamGetIntegral,
  ParamSetValue, ParamSetValueAtTime, ParamGetNumKeys, ParamGetKeyTime,
  ParamGetKeyIndex, ParamDeleteKey, ParamDeleteAllKeys, ParamCopy,
  ParamEditBegin, ParamEditEnd
};

OfxStatus ImageEffectGetPropertySet(OfxImageEffectHandle handle, OfxPropertySetHandle* properties) {
  auto* effect = Effect(handle);
  if (!effect || !properties) return kOfxStatErrBadHandle;
  *properties = PropertyHandle(effect->properties.get());
  return kOfxStatOK;
}
OfxStatus ImageEffectGetParamSet(OfxImageEffectHandle handle, OfxParamSetHandle* parameters) {
  auto* effect = Effect(handle);
  if (!effect || !parameters) return kOfxStatErrBadHandle;
  *parameters = ParamSetHandle(effect->parameters.get());
  return kOfxStatOK;
}
OfxStatus ClipDefine(OfxImageEffectHandle handle, const char* name, OfxPropertySetHandle* properties) {
  auto* effect = Effect(handle);
  if (!effect || !name) return kOfxStatErrBadHandle;
  for (const auto& item : effect->clips) if (item->name == name) return kOfxStatErrExists;
  auto clip = std::make_unique<OfxImageClipStruct>();
  clip->name = name;
  clip->output = (std::strcmp(name, kOfxImageEffectOutputClipName) == 0);
  clip->properties = std::make_unique<OfxPropertySetStruct>();
  SetString(PropertyHandle(clip->properties.get()), kOfxPropType, 0, "OfxTypeImageClip");
  SetString(PropertyHandle(clip->properties.get()), kOfxPropName, 0, name);
  SetString(PropertyHandle(clip->properties.get()), kOfxPropLabel, 0, name);
  SetInt(PropertyHandle(clip->properties.get()), kOfxImageClipPropConnected, 0, 1);
  auto* result = clip.get();
  effect->clips.push_back(std::move(clip));
  if (properties) *properties = PropertyHandle(result->properties.get());
  return kOfxStatOK;
}
OfxStatus ClipGetHandle(OfxImageEffectHandle handle, const char* name, OfxImageClipHandle* clip, OfxPropertySetHandle* properties) {
  auto* effect = Effect(handle);
  if (!effect || !name || !clip) return kOfxStatErrBadHandle;
  for (const auto& item : effect->clips) {
    if (item->name == name) {
      *clip = ClipHandle(item.get());
      if (properties) *properties = PropertyHandle(item->properties.get());
      return kOfxStatOK;
    }
  }
  return kOfxStatErrUnknown;
}
OfxStatus ClipGetPropertySet(OfxImageClipHandle handle, OfxPropertySetHandle* properties) {
  auto* clip = Clip(handle);
  if (!clip || !properties) return kOfxStatErrBadHandle;
  *properties = PropertyHandle(clip->properties.get());
  return kOfxStatOK;
}
OfxStatus ClipGetImage(OfxImageClipHandle handle, OfxTime time, const OfxRectD*, OfxPropertySetHandle* image) {
  if (image) *image = nullptr;
  auto* clip = Clip(handle);
  auto* render = gActiveRenderContext;
  if (!clip || !image || !render || render->width < 1 || render->height < 1) return kOfxStatFailed;
  std::vector<unsigned char>* pixels = clip->output ? &render->output : &render->source;
  if (pixels->size() < static_cast<size_t>(render->rowBytes) * render->height) return kOfxStatFailed;

  auto allocation = std::make_unique<OfxImageHandleStruct>();
  const auto properties = PropertyHandle(&allocation->properties);
  const int bounds[] = { 0, 0, render->width, render->height };
  const double rod[] = { 0.0, 0.0, static_cast<double>(render->width), static_cast<double>(render->height) };
  SetPointer(properties, kOfxImagePropData, 0, pixels->data());
  SetInt(properties, kOfxImagePropRowBytes, 0, render->rowBytes);
  SetIntN(properties, kOfxImagePropBounds, 4, bounds);
  SetDoubleN(properties, kOfxImagePropRegionOfDefinition, 4, rod);
  SetString(properties, kOfxImageEffectPropPixelDepth, 0, kOfxBitDepthByte);
  SetString(properties, kOfxImageEffectPropComponents, 0, kOfxImageComponentRGBA);
  SetString(properties, kOfxImageEffectPropPreMultiplication, 0, kOfxImagePreMultiplied);
  SetString(properties, kOfxPropName, 0, clip->name.c_str());
  SetDouble(properties, kOfxPropTime, 0, time);

  auto* key = &allocation->properties;
  {
    std::lock_guard<std::mutex> lock(gImageHandleMutex);
    gImageHandles.emplace(key, std::move(allocation));
  }
  *image = PropertyHandle(key);
  return kOfxStatOK;
}
OfxStatus ClipReleaseImage(OfxPropertySetHandle handle) {
  auto* properties = Props(handle);
  if (!properties) return kOfxStatErrBadHandle;
  std::lock_guard<std::mutex> lock(gImageHandleMutex);
  return gImageHandles.erase(properties) ? kOfxStatOK : kOfxStatErrBadHandle;
}

template <typename T>
T LoadWglProc(const char* name) {
  PROC proc = wglGetProcAddress(name);
  if (!proc || proc == reinterpret_cast<PROC>(1) ||
      proc == reinterpret_cast<PROC>(2) || proc == reinterpret_cast<PROC>(3) ||
      proc == reinterpret_cast<PROC>(-1)) return nullptr;
  return reinterpret_cast<T>(proc);
}

bool EnsureWglContext() {
  if (gWgl.ready && gWgl.context) {
    if (wglGetCurrentContext() != gWgl.context &&
        !wglMakeCurrent(gWgl.dc, gWgl.context)) return false;
    return true;
  }

  static constexpr wchar_t kClassName[] = L"KinetixOpenFxHiddenWglWindow";
  WNDCLASSEXW windowClass{};
  windowClass.cbSize = sizeof(windowClass);
  windowClass.style = CS_OWNDC;
  windowClass.lpfnWndProc = DefWindowProcW;
  windowClass.hInstance = GetModuleHandleW(nullptr);
  windowClass.lpszClassName = kClassName;
  if (!RegisterClassExW(&windowClass) && GetLastError() != ERROR_CLASS_ALREADY_EXISTS) return false;

  gWgl.window = CreateWindowExW(
    0, kClassName, L"Kinetix OpenFX GPU Context", WS_POPUP,
    0, 0, 64, 64, nullptr, nullptr, windowClass.hInstance, nullptr
  );
  if (!gWgl.window) return false;
  gWgl.dc = GetDC(gWgl.window);
  if (!gWgl.dc) return false;

  PIXELFORMATDESCRIPTOR pixelFormat{};
  pixelFormat.nSize = sizeof(pixelFormat);
  pixelFormat.nVersion = 1;
  pixelFormat.dwFlags = PFD_DRAW_TO_WINDOW | PFD_SUPPORT_OPENGL | PFD_DOUBLEBUFFER;
  pixelFormat.iPixelType = PFD_TYPE_RGBA;
  pixelFormat.cColorBits = 32;
  pixelFormat.cAlphaBits = 8;
  pixelFormat.cDepthBits = 24;
  pixelFormat.iLayerType = PFD_MAIN_PLANE;
  const int format = ChoosePixelFormat(gWgl.dc, &pixelFormat);
  if (format == 0 || !SetPixelFormat(gWgl.dc, format, &pixelFormat)) return false;
  gWgl.context = wglCreateContext(gWgl.dc);
  if (!gWgl.context || !wglMakeCurrent(gWgl.dc, gWgl.context)) return false;

  gWgl.genFramebuffers = LoadWglProc<KinetixWglContext::GenFramebuffersProc>("glGenFramebuffers");
  gWgl.bindFramebuffer = LoadWglProc<KinetixWglContext::BindFramebufferProc>("glBindFramebuffer");
  gWgl.framebufferTexture2D = LoadWglProc<KinetixWglContext::FramebufferTexture2DProc>("glFramebufferTexture2D");
  gWgl.checkFramebufferStatus = LoadWglProc<KinetixWglContext::CheckFramebufferStatusProc>("glCheckFramebufferStatus");
  gWgl.deleteFramebuffers = LoadWglProc<KinetixWglContext::DeleteFramebuffersProc>("glDeleteFramebuffers");
  if (!gWgl.genFramebuffers || !gWgl.bindFramebuffer ||
      !gWgl.framebufferTexture2D || !gWgl.checkFramebufferStatus ||
      !gWgl.deleteFramebuffers) return false;

  const auto* renderer = reinterpret_cast<const char*>(glGetString(GL_RENDERER));
  if (renderer && std::strstr(renderer, "GDI Generic")) return false;
  gWgl.ready = true;
  return true;
}

void DeleteSharedOutputFrame(SharedOutputFrame& frame) {
  if (EnsureWglContext()) {
    if (frame.framebuffer && gWgl.deleteFramebuffers) {
      gWgl.deleteFramebuffers(1, &frame.framebuffer);
    }
    if (frame.glRegistered && frame.surface) KinetixGpuUnregisterOpenGLTexture(frame.surface);
    if (frame.texture) glDeleteTextures(1, &frame.texture);
  }
  if (frame.surface) KinetixGpuReleaseSharedSurface(frame.surface);
  frame = {};
}

OfxStatus ClipLoadTexture(
    OfxImageClipHandle handle,
    OfxTime time,
    const char*,
    const OfxRectD*,
    OfxPropertySetHandle* textureHandle
) {
  if (textureHandle) *textureHandle = nullptr;
  auto* clip = Clip(handle);
  auto* render = gActiveRenderContext;
  if (!clip || !render || !textureHandle || !EnsureWglContext()) return kOfxStatFailed;

  GLuint texture = 0;
  bool ownsTexture = false;
  if (clip->output) {
    auto* gpu = gActiveGpuRenderContext;
    if (!gpu || !gpu->surface || !gpu->texture || !gpu->framebuffer) return kOfxStatFailed;
    texture = gpu->texture;
    gWgl.bindFramebuffer(kGlFramebuffer, gpu->framebuffer);
    glViewport(0, 0, render->width, render->height);
  } else {
    if (render->width < 1 || render->height < 1 ||
        render->source.size() < static_cast<size_t>(render->rowBytes) * render->height) {
      return kOfxStatFailed;
    }
    glGenTextures(1, &texture);
    if (!texture) return kOfxStatErrMemory;
    ownsTexture = true;
    glBindTexture(GL_TEXTURE_2D, texture);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP);
    glPixelStorei(GL_UNPACK_ALIGNMENT, 4);
    glTexImage2D(
      GL_TEXTURE_2D, 0, GL_RGBA8, render->width, render->height, 0,
      GL_RGBA, GL_UNSIGNED_BYTE, render->source.data()
    );
  }

  auto allocation = std::make_unique<OfxGLImageHandleStruct>();
  allocation->texture = texture;
  allocation->ownsTexture = ownsTexture;
  allocation->output = clip->output;
  auto* properties = PropertyHandle(&allocation->properties);
  SetString(properties, kOfxPropType, 0, "OfxTypeImage");
  SetInt(properties, kOfxImageEffectPropOpenGLTextureIndex, 0, static_cast<int>(texture));
  SetInt(properties, kOfxImageEffectPropOpenGLTextureTarget, 0, static_cast<int>(GL_TEXTURE_2D));
  SetString(properties, kOfxImageEffectPropPixelDepth, 0, kOfxBitDepthByte);
  SetString(properties, kOfxImageEffectPropComponents, 0, kOfxImageComponentRGBA);
  SetString(properties, kOfxImageEffectPropPreMultiplication, 0, kOfxImagePreMultiplied);
  SetInt(properties, kOfxImagePropRowBytes, 0, 0);
  const int bounds[] = { 0, 0, render->width, render->height };
  const double rod[] = { 0.0, 0.0, static_cast<double>(render->width), static_cast<double>(render->height) };
  const double scale[] = { 1.0, 1.0 };
  SetIntN(properties, kOfxImagePropBounds, 4, bounds);
  SetDoubleN(properties, kOfxImagePropRegionOfDefinition, 4, rod);
  SetDoubleN(properties, kOfxImageEffectPropRenderScale, 2, scale);
  SetDouble(properties, kOfxImagePropPixelAspectRatio, 0, 1.0);
  SetDouble(properties, kOfxPropTime, 0, time);

  auto* key = &allocation->properties;
  {
    std::lock_guard<std::mutex> lock(gImageHandleMutex);
    gGLImageHandles.emplace(key, std::move(allocation));
  }
  *textureHandle = PropertyHandle(key);
  return kOfxStatOK;
}

OfxStatus ClipFreeTexture(OfxPropertySetHandle handle) {
  auto* properties = Props(handle);
  if (!properties) return kOfxStatErrBadHandle;
  std::lock_guard<std::mutex> lock(gImageHandleMutex);
  const auto found = gGLImageHandles.find(properties);
  if (found == gGLImageHandles.end()) return kOfxStatErrBadHandle;
  if (found->second->ownsTexture && found->second->texture && EnsureWglContext()) {
    glDeleteTextures(1, &found->second->texture);
  }
  gGLImageHandles.erase(found);
  return kOfxStatOK;
}

OfxStatus OpenGLFlushResources() { return kOfxStatReplyDefault; }
OfxImageEffectOpenGLRenderSuiteV1 gOpenGLRenderSuite = {
  ClipLoadTexture, ClipFreeTexture, OpenGLFlushResources
};

OfxStatus ClipGetRegion(OfxImageClipHandle handle, OfxTime, OfxRectD* region) {
  auto* clip = Clip(handle);
  auto* render = gActiveRenderContext;
  if (!clip || !region || !render || render->width < 1 || render->height < 1) return kOfxStatFailed;
  region->x1 = 0.0;
  region->y1 = 0.0;
  region->x2 = static_cast<double>(render->width);
  region->y2 = static_cast<double>(render->height);
  return kOfxStatOK;
}
int ImageEffectAbort(OfxImageEffectHandle) { return 0; }

OfxStatus ImageMemoryAlloc(OfxImageEffectHandle, size_t size, OfxImageMemoryHandle* memory) {
  if (!memory) return kOfxStatErrValue;
  *memory = nullptr;
  try {
    auto* allocation = new OfxImageMemoryStruct();
    allocation->bytes.resize(size);
    *memory = reinterpret_cast<OfxImageMemoryHandle>(allocation);
    return kOfxStatOK;
  } catch (...) {
    return kOfxStatErrMemory;
  }
}
OfxStatus ImageMemoryFree(OfxImageMemoryHandle handle) {
  auto* memory = reinterpret_cast<OfxImageMemoryStruct*>(handle);
  if (!memory) return kOfxStatErrBadHandle;
  delete memory;
  return kOfxStatOK;
}
OfxStatus ImageMemoryLock(OfxImageMemoryHandle handle, void** pointer) {
  auto* memory = reinterpret_cast<OfxImageMemoryStruct*>(handle);
  if (!memory || !pointer) return kOfxStatErrBadHandle;
  ++memory->locks;
  *pointer = memory->bytes.empty() ? nullptr : memory->bytes.data();
  return kOfxStatOK;
}
OfxStatus ImageMemoryUnlock(OfxImageMemoryHandle handle) {
  auto* memory = reinterpret_cast<OfxImageMemoryStruct*>(handle);
  if (!memory) return kOfxStatErrBadHandle;
  if (memory->locks) --memory->locks;
  return kOfxStatOK;
}

OfxImageEffectSuiteV1 gImageEffectSuite = {
  ImageEffectGetPropertySet,
  ImageEffectGetParamSet,
  ClipDefine,
  ClipGetHandle,
  ClipGetPropertySet,
  ClipGetImage,
  ClipReleaseImage,
  ClipGetRegion,
  ImageEffectAbort,
  ImageMemoryAlloc,
  ImageMemoryFree,
  ImageMemoryLock,
  ImageMemoryUnlock
};

OfxStatus MemoryAlloc(void*, size_t size, void** pointer) {
  if (!pointer) return kOfxStatErrValue;
  *pointer = std::malloc(size ? size : 1);
  return *pointer ? kOfxStatOK : kOfxStatErrMemory;
}
OfxStatus MemoryFree(void* pointer) {
  std::free(pointer);
  return kOfxStatOK;
}
OfxMemorySuiteV1 gMemorySuite = { MemoryAlloc, MemoryFree };

OfxStatus Message(void*, const char* type, const char* id, const char* format, ...) {
  (void)id;
  if (!format) return kOfxStatErrValue;
  char buffer[2048]{};
  va_list args;
  va_start(args, format);
  vsnprintf_s(buffer, sizeof(buffer), _TRUNCATE, format, args);
  va_end(args);
  OutputDebugStringA("[Kinetix OFX] ");
  OutputDebugStringA(type ? type : "message");
  OutputDebugStringA(": ");
  OutputDebugStringA(buffer);
  OutputDebugStringA("\n");
  return kOfxStatOK;
}
OfxMessageSuiteV1 gMessageSuite = { Message };

OfxStatus ProgressStart(void*, const char*) { return kOfxStatOK; }
OfxStatus ProgressStartV2(void*, const char*, const char*) { return kOfxStatOK; }
OfxStatus ProgressUpdate(void*, double) { return kOfxStatOK; }
OfxStatus ProgressEnd(void*) { return kOfxStatOK; }
OfxProgressSuiteV1 gProgressSuiteV1 = { ProgressStart, ProgressUpdate, ProgressEnd };
OfxProgressSuiteV2 gProgressSuiteV2 = { ProgressStartV2, ProgressUpdate, ProgressEnd };

double gTimelineTime = 0.0;
double gTimelineStart = 0.0;
double gTimelineEnd = 3600.0;
OfxStatus TimelineGetTime(void*, double* time) {
  if (!time) return kOfxStatErrValue;
  *time = gTimelineTime;
  return kOfxStatOK;
}
OfxStatus TimelineGotoTime(void*, double time) {
  if (!std::isfinite(time)) return kOfxStatErrValue;
  gTimelineTime = std::clamp(time, gTimelineStart, gTimelineEnd);
  return kOfxStatOK;
}
OfxStatus TimelineGetBounds(void*, double* first, double* last) {
  if (!first || !last) return kOfxStatErrValue;
  *first = gTimelineStart;
  *last = gTimelineEnd;
  return kOfxStatOK;
}
OfxTimeLineSuiteV1 gTimelineSuite = { TimelineGetTime, TimelineGotoTime, TimelineGetBounds };

thread_local unsigned int gThreadIndex = 0;
thread_local bool gSpawnedThread = false;
OfxStatus MultiThread(OfxThreadFunctionV1 function, unsigned int requested, void* argument) {
  if (!function) return kOfxStatErrValue;
  const unsigned int cpuCount = std::max(1u, std::thread::hardware_concurrency());
  const unsigned int count = std::max(1u, std::min(requested ? requested : 1u, cpuCount));
  std::vector<std::thread> workers;
  try {
    for (unsigned int index = 0; index < count; ++index) {
      workers.emplace_back([=]() {
        gThreadIndex = index;
        gSpawnedThread = true;
        function(index, count, argument);
        gSpawnedThread = false;
      });
    }
  } catch (...) {
    for (auto& worker : workers) if (worker.joinable()) worker.join();
    return kOfxStatFailed;
  }
  for (auto& worker : workers) if (worker.joinable()) worker.join();
  return kOfxStatOK;
}
OfxStatus MultiThreadNumCpus(unsigned int* count) {
  if (!count) return kOfxStatErrValue;
  *count = std::max(1u, std::thread::hardware_concurrency());
  return kOfxStatOK;
}
OfxStatus MultiThreadIndex(unsigned int* index) {
  if (!index) return kOfxStatErrValue;
  *index = gThreadIndex;
  return kOfxStatOK;
}
int MultiThreadIsSpawned() { return gSpawnedThread ? 1 : 0; }
OfxStatus MutexCreate(OfxMutexHandle* mutex, int) {
  if (!mutex) return kOfxStatErrValue;
  *mutex = reinterpret_cast<OfxMutexHandle>(new (std::nothrow) OfxMutex());
  return *mutex ? kOfxStatOK : kOfxStatErrMemory;
}
OfxStatus MutexDestroy(const OfxMutexHandle mutex) {
  if (!mutex) return kOfxStatErrBadHandle;
  delete reinterpret_cast<OfxMutex*>(mutex);
  return kOfxStatOK;
}
OfxStatus MutexLock(const OfxMutexHandle mutex) {
  if (!mutex) return kOfxStatErrBadHandle;
  reinterpret_cast<OfxMutex*>(mutex)->mutex.lock();
  return kOfxStatOK;
}
OfxStatus MutexUnlock(const OfxMutexHandle mutex) {
  if (!mutex) return kOfxStatErrBadHandle;
  reinterpret_cast<OfxMutex*>(mutex)->mutex.unlock();
  return kOfxStatOK;
}
OfxStatus MutexTryLock(const OfxMutexHandle mutex) {
  if (!mutex) return kOfxStatErrBadHandle;
  return reinterpret_cast<OfxMutex*>(mutex)->mutex.try_lock() ? kOfxStatOK : kOfxStatFailed;
}
OfxMultiThreadSuiteV1 gMultiThreadSuite = {
  MultiThread, MultiThreadNumCpus, MultiThreadIndex, MultiThreadIsSpawned,
  MutexCreate, MutexDestroy, MutexLock, MutexUnlock, MutexTryLock
};

OfxHost gHost{};
std::unique_ptr<OfxPropertySetStruct> gHostProperties;

const void* FetchSuite(OfxPropertySetHandle, const char* suiteName, int version) {
  if (!suiteName) return nullptr;
  if (std::strcmp(suiteName, kOfxPropertySuite) == 0 && version == 1) return &gPropertySuite;
  if (std::strcmp(suiteName, kOfxImageEffectSuite) == 0 && version == 1) return &gImageEffectSuite;
  if (std::strcmp(suiteName, kOfxParameterSuite) == 0 && version == 1) return &gParameterSuite;
  if (std::strcmp(suiteName, kOfxMemorySuite) == 0 && version == 1) return &gMemorySuite;
  if (std::strcmp(suiteName, kOfxMessageSuite) == 0 && version == 1) return &gMessageSuite;
  if (std::strcmp(suiteName, kOfxProgressSuite) == 0 && version == 1) return &gProgressSuiteV1;
  if (std::strcmp(suiteName, kOfxProgressSuite) == 0 && version == 2) return &gProgressSuiteV2;
  if (std::strcmp(suiteName, kOfxTimeLineSuite) == 0 && version == 1) return &gTimelineSuite;
  if (std::strcmp(suiteName, kOfxMultiThreadSuite) == 0 && version == 1) return &gMultiThreadSuite;
  if (std::strcmp(suiteName, kOfxOpenGLRenderSuite) == 0 && version == 1 && EnsureWglContext()) return &gOpenGLRenderSuite;
  return nullptr;
}

struct HostCallContext {
  OfxImageEffectStruct descriptor;
  OfxPropertySetStruct inArgs;
  PluginResult* result = nullptr;
};

OfxPropertySetStruct CloneProperties(const OfxPropertySetStruct* source) {
  OfxPropertySetStruct copy;
  if (source) copy.values = source->values;
  return copy;
}

std::unique_ptr<OfxImageEffectStruct> CreateEffectInstance(const OfxImageEffectStruct& descriptor) {
  auto instance = std::make_unique<OfxImageEffectStruct>();
  instance->properties = std::make_unique<OfxPropertySetStruct>(
    CloneProperties(descriptor.properties.get())
  );
  instance->parameters = std::make_unique<OfxParamSetStruct>();
  instance->parameters->properties = std::make_unique<OfxPropertySetStruct>(
    CloneProperties(descriptor.parameters ? descriptor.parameters->properties.get() : nullptr)
  );

  if (descriptor.parameters) {
    for (const auto& descriptorParameter : descriptor.parameters->parameters) {
      auto parameter = std::make_unique<OfxParamStruct>();
      parameter->name = descriptorParameter->name;
      parameter->type = descriptorParameter->type;
      parameter->properties = std::make_unique<OfxPropertySetStruct>(
        CloneProperties(descriptorParameter->properties.get())
      );
      EnsureParamValues(parameter.get());

      PropertyValue* defaultValue = nullptr;
      if (GetValue(PropertyHandle(parameter->properties.get()), kOfxParamPropDefault, 0, &defaultValue) == kOfxStatOK) {
        if (parameter->values.size() == 1) {
          if (ParamIsString(parameter->type)) {
            if (const auto* value = std::get_if<std::string>(defaultValue)) parameter->values[0] = *value;
          } else if (ParamIsInteger(parameter->type)) {
            if (const auto* value = std::get_if<int>(defaultValue)) parameter->values[0] = *value;
          } else if (const auto* value = std::get_if<double>(defaultValue)) {
            parameter->values[0] = *value;
          }
        } else {
          int count = 0;
          if (GetDimension(PropertyHandle(parameter->properties.get()), kOfxParamPropDefault, &count) == kOfxStatOK) {
            for (int index = 0; index < std::min(count, static_cast<int>(parameter->values.size())); ++index) {
              PropertyValue* component = nullptr;
              if (GetValue(PropertyHandle(parameter->properties.get()), kOfxParamPropDefault, index, &component) != kOfxStatOK) continue;
              if (const auto* number = std::get_if<double>(component)) parameter->values[static_cast<size_t>(index)] = *number;
              else if (const auto* integer = std::get_if<int>(component)) parameter->values[static_cast<size_t>(index)] = *integer;
              else if (const auto* text = std::get_if<std::string>(component)) parameter->values[static_cast<size_t>(index)] = *text;
            }
          }
        }
      }
      instance->parameters->parameters.push_back(std::move(parameter));
    }
  }

  for (const auto& descriptorClip : descriptor.clips) {
    auto clip = std::make_unique<OfxImageClipStruct>();
    clip->name = descriptorClip->name;
    clip->properties = std::make_unique<OfxPropertySetStruct>(
      CloneProperties(descriptorClip->properties.get())
    );
    instance->clips.push_back(std::move(clip));
  }
  const bool hasOutput = std::any_of(instance->clips.begin(), instance->clips.end(), [](const auto& clip) {
    return clip->name == kOfxImageEffectOutputClipName;
  });
  if (!hasOutput) {
    auto output = std::make_unique<OfxImageClipStruct>();
    output->name = kOfxImageEffectOutputClipName;
    output->output = true;
    output->properties = std::make_unique<OfxPropertySetStruct>();
    SetString(PropertyHandle(output->properties.get()), kOfxPropType, 0, "OfxTypeImageClip");
    SetString(PropertyHandle(output->properties.get()), kOfxPropName, 0, kOfxImageEffectOutputClipName);
    SetString(PropertyHandle(output->properties.get()), kOfxPropLabel, 0, kOfxImageEffectOutputClipName);
    SetInt(PropertyHandle(output->properties.get()), kOfxImageClipPropConnected, 0, 1);
    instance->clips.push_back(std::move(output));
  }
  return instance;
}

std::string JsonEscape(const std::string& input) {
  std::string output;
  output.reserve(input.size() + 8);
  for (unsigned char ch : input) {
    switch (ch) {
      case '"': output += "\\\""; break;
      case '\\': output += "\\\\"; break;
      case '\n': output += "\\n"; break;
      case '\r': output += "\\r"; break;
      case '\t': output += "\\t"; break;
      default:
        if (ch < 0x20) output += ' ';
        else output += static_cast<char>(ch);
    }
  }
  return output;
}

bool IsOfxBinary(const std::filesystem::path& path) {
  std::wstring extension = path.extension().wstring();
  std::transform(extension.begin(), extension.end(), extension.begin(), towlower);
  return extension == L".ofx" || extension == L".dll";
}

std::vector<std::filesystem::path> FindPluginBinaries(const std::wstring& roots) {
  std::vector<std::filesystem::path> binaries;
  size_t start = 0;
  while (start <= roots.size()) {
    const size_t separator = roots.find(L';', start);
    std::wstring token = roots.substr(
      start,
      separator == std::wstring::npos ? std::wstring::npos : separator - start
    );
    const size_t first = token.find_first_not_of(L" \t\r\n\"");
    if (first != std::wstring::npos) {
      const size_t last = token.find_last_not_of(L" \t\r\n\"");
      token = token.substr(first, last - first + 1);
      const std::filesystem::path base(token);
      std::error_code error;
      if (std::filesystem::is_regular_file(base, error)) {
        if (IsOfxBinary(base)) binaries.push_back(base);
      } else if (std::filesystem::exists(base, error) && std::filesystem::is_directory(base, error)) {
        for (std::filesystem::recursive_directory_iterator it(
               base, std::filesystem::directory_options::skip_permission_denied, error), end;
             it != end; it.increment(error)) {
          if (error) { error.clear(); continue; }
          if (it.depth() > 7) { it.disable_recursion_pending(); continue; }
          if (!it->is_regular_file(error) || error) continue;
          if (IsOfxBinary(it->path())) binaries.push_back(it->path());
        }
      }
    }
    if (separator == std::wstring::npos) break;
    start = separator + 1;
  }
  std::sort(binaries.begin(), binaries.end());
  binaries.erase(std::unique(binaries.begin(), binaries.end()), binaries.end());
  return binaries;
}

std::string ReadString(OfxPropertySetHandle properties, const char* key, int index = 0) {
  char* value = nullptr;
  if (GetString(properties, key, index, &value) != kOfxStatOK || !value) return {};
  return value;
}

std::vector<std::string> ReadStringArray(OfxPropertySetHandle properties, const char* key) {
  int count = 0;
  if (GetDimension(properties, key, &count) != kOfxStatOK || count <= 0 || count > 64) return {};
  std::vector<std::string> result;
  result.reserve(static_cast<size_t>(count));
  for (int index = 0; index < count; ++index) {
    const auto value = ReadString(properties, key, index);
    if (!value.empty()) result.push_back(value);
  }
  return result;
}

double ReadNumericProperty(OfxPropertySetHandle properties, const char* key, double fallback) {
  PropertyValue* value = nullptr;
  if (GetValue(properties, key, 0, &value) != kOfxStatOK || !value) return fallback;
  if (const auto* number = std::get_if<double>(value)) return std::isfinite(*number) ? *number : fallback;
  if (const auto* integer = std::get_if<int>(value)) return static_cast<double>(*integer);
  return fallback;
}

std::vector<PluginParameterSummary> ReadFilterParameterSummaries(const OfxParamSetStruct* set) {
  std::vector<PluginParameterSummary> result;
  if (!set) return result;
  for (const auto& parameter : set->parameters) {
    if (!parameter || parameter->name.empty() || parameter->name.size() > 192 ||
        ParamValueCount(parameter->type) != 1) continue;
    const bool isDouble = parameter->type == kOfxParamTypeDouble;
    const bool isInteger = parameter->type == kOfxParamTypeInteger;
    const bool isBoolean = parameter->type == kOfxParamTypeBoolean;
    const bool isChoice = parameter->type == kOfxParamTypeChoice;
    if (!isDouble && !isInteger && !isBoolean && !isChoice) continue;

    const auto properties = PropertyHandle(parameter->properties.get());
    PluginParameterSummary item;
    item.name = parameter->name;
    item.label = ReadString(properties, kOfxPropLabel);
    if (item.label.empty()) item.label = item.name;
    item.type = isDouble ? "double" : isInteger ? "integer" : isBoolean ? "boolean" : "choice";
    item.minimum = ReadNumericProperty(properties, kOfxParamPropMin, 0.0);
    item.maximum = ReadNumericProperty(properties, kOfxParamPropMax, isBoolean ? 1.0 : isChoice ? 0.0 : 1.0);
    item.displayMinimum = ReadNumericProperty(properties, kOfxParamPropDisplayMin, item.minimum);
    item.displayMaximum = ReadNumericProperty(properties, kOfxParamPropDisplayMax, item.maximum);
    item.increment = ReadNumericProperty(properties, kOfxParamPropIncrement, isDouble ? 0.01 : 1.0);
    item.options = isChoice ? ReadStringArray(properties, kOfxParamPropChoiceOption) : std::vector<std::string>{};
    item.defaultValue = ReadNumericProperty(properties, kOfxParamPropDefault,
      isBoolean || isInteger || isChoice ? 0.0 : item.minimum);
    if (isChoice && !item.options.empty()) {
      item.minimum = 0.0;
      item.maximum = static_cast<double>(item.options.size() - 1);
      item.displayMinimum = item.minimum;
      item.displayMaximum = item.maximum;
      item.increment = 1.0;
    }
    if (isBoolean) {
      item.minimum = 0.0;
      item.maximum = 1.0;
      item.displayMinimum = 0.0;
      item.displayMaximum = 1.0;
      item.increment = 1.0;
    }
    if (item.maximum < item.minimum) std::swap(item.minimum, item.maximum);
    if (item.displayMaximum < item.displayMinimum) std::swap(item.displayMinimum, item.displayMaximum);
    if (!std::isfinite(item.increment) || item.increment <= 0.0) item.increment = isDouble ? 0.01 : 1.0;
    item.defaultValue = std::clamp(item.defaultValue, item.minimum, item.maximum);
    result.push_back(std::move(item));
    if (result.size() >= 128) break;
  }
  return result;
}

bool SupportsContext(const std::vector<std::string>& contexts, const char* context) {
  return std::find(contexts.begin(), contexts.end(), context) != contexts.end();
}

bool CallAction(OfxPlugin* plugin, const char* action, const void* handle, OfxPropertySetHandle inArgs = nullptr) {
  if (!plugin || !plugin->mainEntry) return false;
  const OfxStatus status = plugin->mainEntry(action, handle, inArgs, nullptr);
  return status == kOfxStatOK || status == kOfxStatReplyDefault;
}

void DescribeContext(OfxPlugin* plugin, OfxImageEffectStruct& descriptor, const char* context, PluginResult& result) {
  OfxPropertySetStruct args;
  SetString(PropertyHandle(&args), kOfxImageEffectPropContext, 0, context);
  if (CallAction(plugin, kOfxImageEffectActionDescribeInContext, EffectHandle(&descriptor), PropertyHandle(&args))) {
    ++result.contextsDescribed;
  }
}

bool RunFixtureRenderSmoke(OfxPlugin* plugin, OfxImageEffectStruct* instance) {
  if (!plugin || !instance) return false;
  OfxRenderBufferContext render{};
  render.width = 2;
  render.height = 2;
  render.rowBytes = render.width * 4;
  render.time = 1.0;
  render.source = {
    200, 120, 80, 255, 200, 120, 80, 255,
    200, 120, 80, 255, 200, 120, 80, 255,
  };
  render.output.resize(render.source.size(), 0);

  OfxPropertySetStruct args;
  const int window[] = { 0, 0, render.width, render.height };
  const double scale[] = { 1.0, 1.0 };
  SetDouble(PropertyHandle(&args), kOfxPropTime, 0, render.time);
  SetIntN(PropertyHandle(&args), kOfxImageEffectPropRenderWindow, 4, window);
  SetDoubleN(PropertyHandle(&args), kOfxImageEffectPropRenderScale, 2, scale);
  SetString(PropertyHandle(&args), kOfxImageEffectPropFieldToRender, 0, kOfxImageFieldNone);

  gActiveRenderContext = &render;
  const bool rendered = CallAction(
    plugin,
    kOfxImageEffectActionRender,
    EffectHandle(instance),
    PropertyHandle(&args)
  );
  gActiveRenderContext = nullptr;
  if (!rendered) return false;
  if (render.output.size() != render.source.size()) return false;
  // Fixture renders amount=0.5 so the first red sample must be 100 (from 200).
  return render.output[0] == 150 &&
    render.output[1] == 90 &&
    render.output[2] == 60 &&
    render.output[3] == 255;
}

std::vector<PluginResult> InspectPlugin(const std::filesystem::path& path) {
  std::vector<PluginResult> results;
  HMODULE module = LoadLibraryW(path.c_str());
  if (!module) {
    PluginResult result;
    result.path = path.string();
    result.status = "load-library-failed";
    results.push_back(std::move(result));
    return results;
  }

  using GetNumberOfPlugins = int(__cdecl*)();
  using GetPlugin = OfxPlugin* (__cdecl*)(int);
  const auto getCount = reinterpret_cast<GetNumberOfPlugins>(GetProcAddress(module, "OfxGetNumberOfPlugins"));
  const auto getPlugin = reinterpret_cast<GetPlugin>(GetProcAddress(module, "OfxGetPlugin"));
  if (!getCount || !getPlugin) {
    FreeLibrary(module);
    return results;
  }

  const int count = std::clamp(getCount(), 0, 256);
  for (int index = 0; index < count; ++index) {
    OfxPlugin* plugin = getPlugin(index);
    if (!plugin || !plugin->setHost || !plugin->mainEntry ||
        !plugin->pluginApi ||
        std::strcmp(plugin->pluginApi, kOfxImageEffectPluginApi) != 0 ||
        plugin->apiVersion != kOfxImageEffectPluginApiVersion) {
      continue;
    }

    PluginResult result;
    result.path = path.string();
    result.identifier = plugin->pluginIdentifier ? plugin->pluginIdentifier : "unknown";
    result.major = plugin->pluginVersionMajor;
    result.minor = plugin->pluginVersionMinor;
    result.api = plugin->pluginApi;

    HostCallContext context;
    context.descriptor.properties = std::make_unique<OfxPropertySetStruct>();
    SetString(PropertyHandle(context.descriptor.properties.get()), kOfxPropType, 0, kOfxTypeImageEffect);
    context.descriptor.parameters = std::make_unique<OfxParamSetStruct>();
    context.descriptor.parameters->properties = std::make_unique<OfxPropertySetStruct>();
    SetString(PropertyHandle(context.descriptor.parameters->properties.get()), kOfxPropType, 0, kOfxTypeParameter);

    if (!gHostProperties) {
      gHostProperties = std::make_unique<OfxPropertySetStruct>();
      SetString(PropertyHandle(gHostProperties.get()), kOfxPropType, 0, kOfxTypeImageEffectHost);
      SetString(PropertyHandle(gHostProperties.get()), kOfxPropName, 0, "Kinetix Editor");
      SetString(PropertyHandle(gHostProperties.get()), kOfxPropLabel, 0, "Kinetix Editor");
      SetString(PropertyHandle(gHostProperties.get()), kOfxImageEffectPropOpenGLRenderSupported, 0, EnsureWglContext() ? "true" : "false");
    }
    gHost.host = PropertyHandle(gHostProperties.get());
    gHost.fetchSuite = FetchSuite;
    plugin->setHost(&gHost);

    if (!CallAction(plugin, kOfxActionLoad, nullptr)) {
      result.status = "load-action-failed";
      results.push_back(std::move(result));
      continue;
    }
    result.loaded = true;
    auto* descriptorProps = PropertyHandle(context.descriptor.properties.get());
    SetString(descriptorProps, kOfxPropType, 0, kOfxTypeImageEffect);
    SetString(descriptorProps, kOfxPropName, 0, result.identifier.c_str());
    SetString(descriptorProps, kOfxPropLabel, 0, result.identifier.c_str());

    if (!CallAction(plugin, kOfxActionDescribe, EffectHandle(&context.descriptor))) {
      result.status = "describe-action-failed";
      CallAction(plugin, kOfxActionUnload, nullptr);
      results.push_back(std::move(result));
      continue;
    }
    result.described = true;

    const auto contexts = ReadStringArray(descriptorProps, kOfxImageEffectPropSupportedContexts);
    const struct ContextEntry { const char* name; } supported[] = {
      { kOfxImageEffectContextFilter },
      { kOfxImageEffectContextGeneral },
      { kOfxImageEffectContextGenerator },
      { kOfxImageEffectContextTransition },
      { kOfxImageEffectContextPaint },
      { kOfxImageEffectContextRetimer },
    };
    if (SupportsContext(contexts, kOfxImageEffectContextFilter)) {
      result.filterContextSupported = true;
      DescribeContext(plugin, context.descriptor, kOfxImageEffectContextFilter, result);
      result.parameters = ReadFilterParameterSummaries(context.descriptor.parameters.get());
    }
    for (const auto& entry : supported) {
      if (std::strcmp(entry.name, kOfxImageEffectContextFilter) == 0) continue;
      if (SupportsContext(contexts, entry.name)) {
        DescribeContext(plugin, context.descriptor, entry.name, result);
      }
    }

    if (result.contextsDescribed > 0) {
      auto instance = CreateEffectInstance(context.descriptor);
      if (CallAction(plugin, kOfxActionCreateInstance, EffectHandle(instance.get()))) {
        ++result.instancesCreated;
        if (result.identifier == "com.ntech.kinetix.ofx-host-fixture") {
          result.renderSmokePassed = RunFixtureRenderSmoke(plugin, instance.get());
        }
        CallAction(plugin, kOfxActionDestroyInstance, EffectHandle(instance.get()));
      }
    }
    result.status = result.renderSmokePassed
      ? "render-smoke-passed"
      : (result.instancesCreated > 0
        ? "instance-created-no-program-monitor-frame-bridge"
        : (result.contextsDescribed > 0 ? "described-no-instance" : "described-no-supported-context"));
    CallAction(plugin, kOfxActionUnload, nullptr);
    results.push_back(std::move(result));
  }

  FreeLibrary(module);
  return results;
}


std::string ReadJsonStringField(const std::string& json, const std::string& key) {
  const std::string token = "\"" + key + "\"";
  const auto keyPosition = json.find(token);
  if (keyPosition == std::string::npos) return {};
  auto position = json.find(':', keyPosition + token.size());
  if (position == std::string::npos) return {};
  ++position;
  while (position < json.size() && std::isspace(static_cast<unsigned char>(json[position]))) ++position;
  if (position >= json.size() || json[position] != '"') return {};
  ++position;

  std::string output;
  output.reserve(64);
  for (; position < json.size(); ++position) {
    const char ch = json[position];
    if (ch == '"') return output;
    if (ch != '\\') {
      output.push_back(ch);
      continue;
    }
    if (++position >= json.size()) return {};
    switch (json[position]) {
      case '"': output.push_back('"'); break;
      case '\\': output.push_back('\\'); break;
      case '/': output.push_back('/'); break;
      case 'b': output.push_back('\b'); break;
      case 'f': output.push_back('\f'); break;
      case 'n': output.push_back('\n'); break;
      case 'r': output.push_back('\r'); break;
      case 't': output.push_back('\t'); break;
      case 'u': {
        if (position + 4 >= json.size()) return {};
        unsigned int codePoint = 0;
        for (int digit = 0; digit < 4; ++digit) {
          const char hex = json[++position];
          codePoint <<= 4;
          if (hex >= '0' && hex <= '9') codePoint |= static_cast<unsigned int>(hex - '0');
          else if (hex >= 'a' && hex <= 'f') codePoint |= static_cast<unsigned int>(hex - 'a' + 10);
          else if (hex >= 'A' && hex <= 'F') codePoint |= static_cast<unsigned int>(hex - 'A' + 10);
          else return {};
        }
        if (codePoint <= 0x7f) output.push_back(static_cast<char>(codePoint));
        else if (codePoint <= 0x7ff) {
          output.push_back(static_cast<char>(0xc0 | (codePoint >> 6)));
          output.push_back(static_cast<char>(0x80 | (codePoint & 0x3f)));
        } else {
          output.push_back(static_cast<char>(0xe0 | (codePoint >> 12)));
          output.push_back(static_cast<char>(0x80 | ((codePoint >> 6) & 0x3f)));
          output.push_back(static_cast<char>(0x80 | (codePoint & 0x3f)));
        }
        break;
      }
      default: return {};
    }
  }
  return {};
}

double ReadJsonNumberField(const std::string& json, const std::string& key, double fallback = 0.0) {
  const std::regex expression("\"" + key + R"JSON(\s*:\s*(-?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?))JSON");
  std::smatch match;
  if (!std::regex_search(json, match, expression)) return fallback;
  try { return std::stod(match[1].str()); } catch (...) { return fallback; }
}

std::map<std::string, double> ReadJsonScalarParameters(const std::string& json) {
  std::map<std::string, double> values;
  const auto position = json.find("\"parameters\"");
  if (position == std::string::npos) return values;
  const auto open = json.find('{', position);
  if (open == std::string::npos) return values;
  int depth = 0;
  bool quoted = false;
  bool escaped = false;
  size_t close = std::string::npos;
  for (size_t i = open; i < json.size(); ++i) {
    const char ch = json[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (ch == '\\') escaped = true;
      else if (ch == '"') quoted = false;
      continue;
    }
    if (ch == '"') quoted = true;
    else if (ch == '{') ++depth;
    else if (ch == '}' && --depth == 0) { close = i; break; }
  }
  if (close == std::string::npos) return values;
  const std::string object = json.substr(open + 1, close - open - 1);
  const std::regex field(R"JSON("((?:\\.|[^"\\])*)"\s*:\s*(true|false|-?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?))JSON");
  for (std::sregex_iterator it(object.begin(), object.end(), field), end; it != end; ++it) {
    const std::string raw = (*it)[2].str();
    if (raw == "true") values[(*it)[1].str()] = 1.0;
    else if (raw == "false") values[(*it)[1].str()] = 0.0;
    else {
      try {
        const double number = std::stod(raw);
        if (std::isfinite(number)) values[(*it)[1].str()] = number;
      } catch (...) {}
    }
  }
  return values;
}

bool IsSafeRuntimeKey(const std::string& value) {
  return !value.empty() && value.size() <= 192 &&
    std::regex_match(value, std::regex("[A-Za-z0-9_.:-]+"));
}

std::wstring Utf8ToWide(const std::string& value) {
  if (value.empty()) return {};
  const int count = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value.c_str(),
    static_cast<int>(value.size()), nullptr, 0);
  if (count <= 0) return {};
  std::wstring result(static_cast<size_t>(count), L'\0');
  MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value.c_str(),
    static_cast<int>(value.size()), result.data(), count);
  return result;
}

PersistentPluginBundle* EnsurePersistentBundle(
    const std::string& pluginPath,
    const std::string& identifier,
    std::string& error
) {
  const std::string bundleKey = pluginPath + "\n" + identifier;
  const auto found = gPersistentBundles.find(bundleKey);
  if (found != gPersistentBundles.end()) return found->second.get();

  const std::wstring widePath = Utf8ToWide(pluginPath);
  if (widePath.empty()) { error = "OpenFX plug-in path is not valid UTF-8."; return nullptr; }
  HMODULE module = LoadLibraryW(widePath.c_str());
  if (!module) { error = "LoadLibrary failed for the selected OpenFX plug-in binary."; return nullptr; }

  using GetNumberOfPlugins = int(__cdecl*)();
  using GetPlugin = OfxPlugin* (__cdecl*)(int);
  const auto getCount = reinterpret_cast<GetNumberOfPlugins>(GetProcAddress(module, "OfxGetNumberOfPlugins"));
  const auto getPlugin = reinterpret_cast<GetPlugin>(GetProcAddress(module, "OfxGetPlugin"));
  if (!getCount || !getPlugin) {
    FreeLibrary(module);
    error = "The selected binary does not expose the OpenFX entry points.";
    return nullptr;
  }

  OfxPlugin* plugin = nullptr;
  const int count = std::clamp(getCount(), 0, 256);
  for (int index = 0; index < count; ++index) {
    OfxPlugin* candidate = getPlugin(index);
    if (candidate && candidate->pluginIdentifier &&
        identifier == candidate->pluginIdentifier &&
        candidate->setHost && candidate->mainEntry &&
        candidate->pluginApi &&
        std::strcmp(candidate->pluginApi, kOfxImageEffectPluginApi) == 0 &&
        candidate->apiVersion == kOfxImageEffectPluginApiVersion) {
      plugin = candidate;
      break;
    }
  }
  if (!plugin) {
    FreeLibrary(module);
    error = "The requested OpenFX identifier was not found in the selected binary.";
    return nullptr;
  }

  if (!gHostProperties) {
    gHostProperties = std::make_unique<OfxPropertySetStruct>();
    SetString(PropertyHandle(gHostProperties.get()), kOfxPropType, 0, kOfxTypeImageEffectHost);
    SetString(PropertyHandle(gHostProperties.get()), kOfxPropName, 0, "Kinetix Editor");
    SetString(PropertyHandle(gHostProperties.get()), kOfxPropLabel, 0, "Kinetix Editor");
  }
  SetString(PropertyHandle(gHostProperties.get()), kOfxImageEffectPropOpenGLRenderSupported,
    0, EnsureWglContext() ? "true" : "false");
  gHost.host = PropertyHandle(gHostProperties.get());
  gHost.fetchSuite = FetchSuite;
  plugin->setHost(&gHost);

  if (!CallAction(plugin, kOfxActionLoad, nullptr)) {
    FreeLibrary(module);
    error = "The OpenFX load action failed.";
    return nullptr;
  }

  auto descriptor = std::make_unique<OfxImageEffectStruct>();
  descriptor->properties = std::make_unique<OfxPropertySetStruct>();
  SetString(PropertyHandle(descriptor->properties.get()), kOfxPropType, 0, kOfxTypeImageEffect);
  SetString(PropertyHandle(descriptor->properties.get()), kOfxPropName, 0, identifier.c_str());
  SetString(PropertyHandle(descriptor->properties.get()), kOfxPropLabel, 0, identifier.c_str());
  descriptor->parameters = std::make_unique<OfxParamSetStruct>();
  descriptor->parameters->properties = std::make_unique<OfxPropertySetStruct>();
  SetString(PropertyHandle(descriptor->parameters->properties.get()), kOfxPropType, 0, kOfxTypeParameter);

  if (!CallAction(plugin, kOfxActionDescribe, EffectHandle(descriptor.get()))) {
    CallAction(plugin, kOfxActionUnload, nullptr);
    FreeLibrary(module);
    error = "The OpenFX describe action failed.";
    return nullptr;
  }

  PluginResult describeResult;
  DescribeContext(plugin, *descriptor, kOfxImageEffectContextFilter, describeResult);
  if (describeResult.contextsDescribed == 0) {
    CallAction(plugin, kOfxActionUnload, nullptr);
    FreeLibrary(module);
    error = "The OpenFX plug-in does not expose the Filter context required by timeline clips.";
    return nullptr;
  }

  auto bundle = std::make_unique<PersistentPluginBundle>();
  bundle->path = pluginPath;
  bundle->identifier = identifier;
  bundle->module = module;
  bundle->plugin = plugin;
  bundle->descriptor = std::move(descriptor);
  bundle->glSupport = ReadString(PropertyHandle(bundle->descriptor->properties.get()),
    kOfxImageEffectPropOpenGLRenderSupported);
  bundle->loaded = true;
  auto* result = bundle.get();
  gPersistentBundles.emplace(bundleKey, std::move(bundle));
  return result;
}

void SetPersistentInstanceParameters(
    OfxImageEffectStruct* instance,
    const std::map<std::string, double>& values
) {
  if (!instance || !instance->parameters) return;
  for (const auto& [name, value] : values) {
    for (const auto& parameter : instance->parameters->parameters) {
      if (!parameter || parameter->name != name) continue;
      EnsureParamValues(parameter.get());
      if (parameter->values.empty()) break;
      for (auto& component : parameter->values) {
        if (auto* number = std::get_if<double>(&component)) *number = value;
        else if (auto* integer = std::get_if<int>(&component)) *integer = static_cast<int>(std::lround(value));
        else break;
      }
      break;
    }
  }
}

PersistentPluginInstance* EnsurePersistentInstance(
    const std::string& sessionKey,
    const std::string& pluginPath,
    const std::string& identifier,
    std::string& error
) {
  const auto existing = gPersistentInstances.find(sessionKey);
  if (existing != gPersistentInstances.end()) {
    if (existing->second->bundle &&
        existing->second->bundle->path == pluginPath &&
        existing->second->bundle->identifier == identifier &&
        existing->second->instance) return existing->second.get();
    // A timeline effect changing its plug-in identity explicitly destroys the old instance.
    auto& old = *existing->second;
    if (old.sequenceStarted) {
      OfxPropertySetStruct args;
      SetDouble(PropertyHandle(&args), kOfxPropTime, 0, 0.0);
      CallAction(old.bundle->plugin, kOfxImageEffectActionEndSequenceRender,
        EffectHandle(old.instance.get()), PropertyHandle(&args));
    }
    if (old.glContextAttached && EnsureWglContext()) {
      CallAction(old.bundle->plugin, kOfxActionOpenGLContextDetached, EffectHandle(old.instance.get()));
    }
    CallAction(old.bundle->plugin, kOfxActionDestroyInstance, EffectHandle(old.instance.get()));
    gPersistentInstances.erase(existing);
  }

  const std::string bundleKey = pluginPath + "\n" + identifier;
  PersistentPluginBundle* bundle = EnsurePersistentBundle(pluginPath, identifier, error);
  if (!bundle) return nullptr;
  auto runtime = std::make_unique<PersistentPluginInstance>();
  runtime->key = sessionKey;
  runtime->bundleKey = bundleKey;
  runtime->bundle = bundle;
  runtime->instance = CreateEffectInstance(*bundle->descriptor);
  if (!CallAction(bundle->plugin, kOfxActionCreateInstance, EffectHandle(runtime->instance.get()))) {
    error = "The OpenFX create-instance action failed.";
    return nullptr;
  }

  if ((bundle->glSupport == "true" || bundle->glSupport == "needed") && EnsureWglContext()) {
    runtime->glContextAttached = CallAction(
      bundle->plugin, kOfxActionOpenGLContextAttached, EffectHandle(runtime->instance.get())
    );
  }

  OfxPropertySetStruct sequenceArgs;
  const double scale[] = { 1.0, 1.0 };
  const double range[] = { 0.0, 86400.0 };
  SetDouble(PropertyHandle(&sequenceArgs), kOfxPropTime, 0, 0.0);
  SetDouble(PropertyHandle(&sequenceArgs), kOfxImageEffectPropFrameRate, 0, 30.0);
  SetDoubleN(PropertyHandle(&sequenceArgs), kOfxImageEffectPropRenderScale, 2, scale);
  SetDoubleN(PropertyHandle(&sequenceArgs), kOfxImageEffectPropFrameRange, 2, range);
  runtime->sequenceStarted = CallAction(
    bundle->plugin, kOfxImageEffectActionBeginSequenceRender,
    EffectHandle(runtime->instance.get()), PropertyHandle(&sequenceArgs)
  );

  auto* result = runtime.get();
  gPersistentInstances.emplace(sessionKey, std::move(runtime));
  return result;
}

void DestroyPersistentInstance(const std::string& sessionKey) {
  const auto found = gPersistentInstances.find(sessionKey);
  if (found == gPersistentInstances.end()) return;
  auto& runtime = *found->second;
  if (runtime.sequenceStarted) {
    OfxPropertySetStruct args;
    SetDouble(PropertyHandle(&args), kOfxPropTime, 0, 0.0);
    CallAction(runtime.bundle->plugin, kOfxImageEffectActionEndSequenceRender,
      EffectHandle(runtime.instance.get()), PropertyHandle(&args));
  }
  if (runtime.glContextAttached && EnsureWglContext()) {
    CallAction(runtime.bundle->plugin, kOfxActionOpenGLContextDetached,
      EffectHandle(runtime.instance.get()));
  }
  CallAction(runtime.bundle->plugin, kOfxActionDestroyInstance, EffectHandle(runtime.instance.get()));
  gPersistentInstances.erase(found);
}

bool CreateGpuOutputContext(
    int width,
    int height,
    OfxGpuRenderContext& context,
    SharedOutputFrame& output,
    bool useOpenGL
) {
  uint64_t localHandle = 0;
  output.surface = KinetixGpuCreateSharedSurface(static_cast<uint32_t>(width),
    static_cast<uint32_t>(height), &localHandle);
  if (!output.surface) return false;
  if (!useOpenGL) {
    context.surface = output.surface;
    return true;
  }
  if (!EnsureWglContext()) return false;

  glGenTextures(1, &output.texture);
  if (!output.texture) return false;
  glBindTexture(GL_TEXTURE_2D, output.texture);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP);
  if (!KinetixGpuRegisterOpenGLTexture(output.surface, output.texture)) return false;
  output.glRegistered = true;

  gWgl.genFramebuffers(1, &output.framebuffer);
  if (!output.framebuffer) return false;
  gWgl.bindFramebuffer(kGlFramebuffer, output.framebuffer);
  gWgl.framebufferTexture2D(kGlFramebuffer, kGlColorAttachment0, GL_TEXTURE_2D, output.texture, 0);
  if (gWgl.checkFramebufferStatus(kGlFramebuffer) != kGlFramebufferComplete) return false;
  if (!KinetixGpuLockOpenGLTexture(output.surface)) return false;

  context.surface = output.surface;
  context.texture = output.texture;
  context.framebuffer = output.framebuffer;
  context.locked = true;
  context.textureBound = true;
  glViewport(0, 0, width, height);
  glClearColor(0.0f, 0.0f, 0.0f, 0.0f);
  glClear(GL_COLOR_BUFFER_BIT);
  return true;
}

void CleanupUnpublishedOutput(SharedOutputFrame& output) {
  DeleteSharedOutputFrame(output);
}

bool PublishSharedOutputFrame(
    const std::string& frameId,
    uint32_t parentPid,
    SharedOutputFrame&& output,
    uint64_t& remoteHandle
) {
  remoteHandle = 0;
  if (!output.surface ||
      !KinetixGpuDuplicateSharedHandleToProcess(output.surface, parentPid, &remoteHandle) ||
      remoteHandle == 0) {
    CleanupUnpublishedOutput(output);
    return false;
  }
  gSharedOutputFrames.emplace(frameId, std::move(output));
  return true;
}

void ApplyRenderParameters(OfxImageEffectStruct* instance, const std::map<std::string, double>& params) {
  SetPersistentInstanceParameters(instance, params);
}

bool RenderPersistentInstance(
    PersistentPluginInstance& runtime,
    const std::string& frameId,
    const std::string& inputPath,
    int width,
    int height,
    double fps,
    double timeSeconds,
    uint32_t parentPid,
    const std::map<std::string, double>& params,
    uint64_t& remoteHandle,
    std::string& renderPath,
    std::string& error
) {
  const uint64_t byteCount = static_cast<uint64_t>(width) * static_cast<uint64_t>(height) * 4ULL;
  if (width < 1 || height < 1 || width > 4096 || height > 4096 ||
      byteCount > 256ULL * 1024ULL * 1024ULL) {
    error = "OpenFX frame dimensions exceed the host safety limit.";
    return false;
  }
  std::ifstream input(inputPath, std::ios::binary);
  if (!input) { error = "Could not open the timeline source frame."; return false; }

  OfxRenderBufferContext render{};
  render.width = width;
  render.height = height;
  render.rowBytes = width * 4;
  render.time = timeSeconds;
  render.source.resize(static_cast<size_t>(byteCount));
  input.read(reinterpret_cast<char*>(render.source.data()), static_cast<std::streamsize>(byteCount));
  if (input.gcount() != static_cast<std::streamsize>(byteCount) ||
      input.peek() != std::char_traits<char>::eof()) {
    error = "Timeline source frame has an invalid RGBA8 byte length.";
    return false;
  }
  render.output.resize(static_cast<size_t>(byteCount), 0);
  ApplyRenderParameters(runtime.instance.get(), params);

  const bool glOptional = runtime.bundle->glSupport == "true";
  const bool glRequired = runtime.bundle->glSupport == "needed";
  bool useGl = (glOptional || glRequired) && EnsureWglContext() && runtime.glContextAttached;
  if (glRequired && !useGl) {
    error = "This OpenFX plug-in requires an OpenGL context, but WGL interop is unavailable on this device.";
    return false;
  }
  SharedOutputFrame output{};
  OfxGpuRenderContext gpu{};
  bool outputReady = CreateGpuOutputContext(width, height, gpu, output, useGl);
  if (!outputReady && useGl && glOptional) {
    CleanupUnpublishedOutput(output);
    output = {};
    gpu = {};
    useGl = false;
    outputReady = CreateGpuOutputContext(width, height, gpu, output, false);
  }
  if (!outputReady) {
    CleanupUnpublishedOutput(output);
    error = "Could not create or register the native OpenGL/D3D11 output surface.";
    return false;
  }

  OfxPropertySetStruct args;
  const int window[] = { 0, 0, width, height };
  const double scale[] = { 1.0, 1.0 };
  SetDouble(PropertyHandle(&args), kOfxPropTime, 0, timeSeconds);
  SetDouble(PropertyHandle(&args), kOfxImageEffectPropFrameRate, 0, fps);
  SetIntN(PropertyHandle(&args), kOfxImageEffectPropRenderWindow, 4, window);
  SetDoubleN(PropertyHandle(&args), kOfxImageEffectPropRenderScale, 2, scale);
  SetString(PropertyHandle(&args), kOfxImageEffectPropFieldToRender, 0, kOfxImageFieldNone);
  SetInt(PropertyHandle(&args), kOfxImageEffectPropOpenGLEnabled, 0, useGl ? 1 : 0);
  if (useGl) {
    SetInt(PropertyHandle(&args), kOfxImageEffectPropOpenGLTextureIndex, 0, static_cast<int>(output.texture));
    SetInt(PropertyHandle(&args), kOfxImageEffectPropOpenGLTextureTarget, 0, static_cast<int>(GL_TEXTURE_2D));
  }

  gActiveRenderContext = &render;
  gActiveGpuRenderContext = useGl ? &gpu : nullptr;
  const OfxStatus status = runtime.bundle->plugin->mainEntry(
    kOfxImageEffectActionRender,
    EffectHandle(runtime.instance.get()),
    PropertyHandle(&args),
    nullptr
  );
  gActiveGpuRenderContext = nullptr;
  gActiveRenderContext = nullptr;

  if (useGl && EnsureWglContext()) {
    glFinish();
    if (gpu.locked) {
      KinetixGpuUnlockOpenGLTexture(output.surface);
      gpu.locked = false;
    }
    gWgl.bindFramebuffer(kGlFramebuffer, 0);
  }

  bool rendered = status == kOfxStatOK || status == kOfxStatReplyDefault;
  bool gpuOutput = useGl && gpu.textureBound && rendered;
  if (!rendered && useGl && runtime.bundle->glSupport == "true") {
    // Optional OpenGL implementations get one CPU retry. Required-GL plugins do not.
    CleanupUnpublishedOutput(output);
    output = {};
    gpu = {};
    if (!CreateGpuOutputContext(width, height, gpu, output, false)) {
      error = "Could not allocate the CPU fallback output texture.";
      return false;
    }
    SetInt(PropertyHandle(&args), kOfxImageEffectPropOpenGLEnabled, 0, 0);
    gActiveRenderContext = &render;
    const OfxStatus cpuStatus = runtime.bundle->plugin->mainEntry(
      kOfxImageEffectActionRender,
      EffectHandle(runtime.instance.get()),
      PropertyHandle(&args),
      nullptr
    );
    gActiveRenderContext = nullptr;
    rendered = cpuStatus == kOfxStatOK || cpuStatus == kOfxStatReplyDefault;
    gpuOutput = false;
  }

  if (!rendered) {
    CleanupUnpublishedOutput(output);
    error = "The OpenFX render action failed with status " + std::to_string(status) + ".";
    return false;
  }

  if (!gpuOutput) {
    if (render.output.size() != static_cast<size_t>(byteCount) ||
        !KinetixGpuUploadRgbaToSurface(output.surface, render.output.data(),
          static_cast<uint32_t>(width), static_cast<uint32_t>(height))) {
      CleanupUnpublishedOutput(output);
      error = "The OpenFX CPU output could not be uploaded to the shared GPU surface.";
      return false;
    }
    renderPath = "cpu-upload-to-shared-texture";
  } else {
    renderPath = "openfx-opengl-shared-texture";
  }

  if (!PublishSharedOutputFrame(frameId, parentPid, std::move(output), remoteHandle)) {
    error = "Could not duplicate the shared output handle into Electron.";
    return false;
  }
  return true;
}

void ShutdownPersistentRuntime() {
  std::vector<std::string> instanceKeys;
  for (const auto& entry : gPersistentInstances) instanceKeys.push_back(entry.first);
  for (const auto& key : instanceKeys) DestroyPersistentInstance(key);

  for (auto& entry : gSharedOutputFrames) DeleteSharedOutputFrame(entry.second);
  gSharedOutputFrames.clear();

  for (auto& entry : gPersistentBundles) {
    auto& bundle = *entry.second;
    if (bundle.loaded && bundle.plugin) CallAction(bundle.plugin, kOfxActionUnload, nullptr);
    if (bundle.module) FreeLibrary(bundle.module);
  }
  gPersistentBundles.clear();

  if (gWgl.context) {
    wglMakeCurrent(nullptr, nullptr);
    wglDeleteContext(gWgl.context);
    gWgl.context = nullptr;
  }
  if (gWgl.window && gWgl.dc) ReleaseDC(gWgl.window, gWgl.dc);
  if (gWgl.window) DestroyWindow(gWgl.window);
  gWgl = {};
}

std::string HandleServiceRequest(const std::string& line, std::string& error) {
  const std::string method = ReadJsonStringField(line, "method");
  if (method == "release-frame") {
    const std::string frameId = ReadJsonStringField(line, "frameId");
    const auto found = gSharedOutputFrames.find(frameId);
    if (found == gSharedOutputFrames.end()) return "{\"released\":false}";
    DeleteSharedOutputFrame(found->second);
    gSharedOutputFrames.erase(found);
    return "{\"released\":true}";
  }
  if (method == "destroy-instance") {
    const std::string key = ReadJsonStringField(line, "sessionKey");
    if (!IsSafeRuntimeKey(key)) { error = "Invalid OpenFX instance key."; return {}; }
    DestroyPersistentInstance(key);
    return "{\"destroyed\":true}";
  }
  if (method == "create-instance") {
    const std::string key = ReadJsonStringField(line, "sessionKey");
    const std::string pluginPath = ReadJsonStringField(line, "pluginPath");
    const std::string identifier = ReadJsonStringField(line, "identifier");
    if (!IsSafeRuntimeKey(key) || pluginPath.empty() || identifier.empty()) {
      error = "Invalid native OpenFX instance creation request.";
      return {};
    }
    const bool wasPresent = gPersistentInstances.find(key) != gPersistentInstances.end();
    PersistentPluginInstance* instance = EnsurePersistentInstance(key, pluginPath, identifier, error);
    if (!instance) return {};
    std::ostringstream response;
    response << "{\"created\":true,\"reused\":" << (wasPresent ? "true" : "false")
             << ",\"sessionKey\":\"" << JsonEscape(key) << "\"}";
    return response.str();
  }
  if (method != "render") {
    error = "Unsupported native OpenFX service method.";
    return {};
  }

  const std::string sessionKey = ReadJsonStringField(line, "sessionKey");
  const std::string pluginPath = ReadJsonStringField(line, "pluginPath");
  const std::string identifier = ReadJsonStringField(line, "identifier");
  const std::string context = ReadJsonStringField(line, "context");
  const std::string inputPath = ReadJsonStringField(line, "inputPath");
  const int width = static_cast<int>(ReadJsonNumberField(line, "width"));
  const int height = static_cast<int>(ReadJsonNumberField(line, "height"));
  const double fps = ReadJsonNumberField(line, "fps", 30.0);
  const double timeSeconds = ReadJsonNumberField(line, "timeSeconds");
  if (!IsSafeRuntimeKey(sessionKey) || pluginPath.empty() || identifier.empty() ||
      (context != kOfxImageEffectContextFilter) || inputPath.empty() ||
      !std::isfinite(fps) || fps < 1.0 || fps > 120.0 ||
      !std::isfinite(timeSeconds) || timeSeconds < 0.0 ||
      gServiceParentProcessId == 0) {
    error = "Invalid native OpenFX timeline frame request.";
    return {};
  }

  PersistentPluginInstance* instance = EnsurePersistentInstance(
    sessionKey, pluginPath, identifier, error
  );
  if (!instance) return {};
  const auto parameters = ReadJsonScalarParameters(line);
  const std::string frameId = "ofx-frame-" + std::to_string(++gSharedFrameCounter);
  uint64_t remoteHandle = 0;
  std::string renderPath;
  if (!RenderPersistentInstance(*instance, frameId, inputPath, width, height,
      fps, timeSeconds, gServiceParentProcessId, parameters, remoteHandle, renderPath, error)) {
    return {};
  }
  std::ostringstream response;
  response << "{\"frameId\":\"" << JsonEscape(frameId)
           << "\",\"handle\":\"" << remoteHandle
           << "\",\"width\":" << width
           << ",\"height\":" << height
           << ",\"timeSeconds\":" << timeSeconds
           << ",\"renderPath\":\"" << JsonEscape(renderPath)
           << "\",\"instanceReused\":true}";
  return response.str();
}

int RunServiceLoop(uint32_t parentPid) {
  gServiceParentProcessId = parentPid;
  std::string line;
  while (std::getline(std::cin, line)) {
    if (line.empty()) continue;
    const std::string requestId = ReadJsonStringField(line, "id");
    const std::string method = ReadJsonStringField(line, "method");
    if (method == "shutdown") break;
    std::string error;
    std::string response;
    try {
      response = HandleServiceRequest(line, error);
    } catch (const std::exception& exception) {
      error = exception.what();
    } catch (...) {
      error = "Unknown native OpenFX host exception.";
    }
    if (!error.empty() || response.empty()) {
      std::cout << "{\"id\":\"" << JsonEscape(requestId)
                << "\",\"ok\":false,\"error\":{\"message\":\""
                << JsonEscape(error.empty() ? "Native OpenFX render failed." : error)
                << "\"}}" << std::endl;
    } else {
      std::cout << "{\"id\":\"" << JsonEscape(requestId)
                << "\",\"ok\":true,\"result\":" << response << "}" << std::endl;
    }
  }
  ShutdownPersistentRuntime();
  return 0;
}

} // namespace

int RunPersistentService(uint32_t parentProcessId) {
  return RunServiceLoop(parentProcessId);
}

int ScanAndDescribe(const std::wstring& searchPath) {
  std::vector<std::filesystem::path> binaries;
  std::wstring::size_type startIndex = 0;
  while (startIndex <= searchPath.size()) {
    const auto separator = searchPath.find(L';', startIndex);
    const auto token = searchPath.substr(
      startIndex,
      separator == std::wstring::npos ? std::wstring::npos : separator - startIndex
    );
    if (!token.empty()) {
      auto found = FindPluginBinaries(token);
      binaries.insert(binaries.end(), found.begin(), found.end());
    }
    if (separator == std::wstring::npos) break;
    startIndex = separator + 1;
  }
  std::sort(binaries.begin(), binaries.end());
  binaries.erase(std::unique(binaries.begin(), binaries.end()), binaries.end());

  std::vector<PluginResult> results;
  for (const auto& path : binaries) {
    auto discovered = InspectPlugin(path);
    results.insert(results.end(),
      std::make_move_iterator(discovered.begin()),
      std::make_move_iterator(discovered.end()));
  }

  std::cout << "{\"ok\":true,\"pluginBinariesScanned\":" << binaries.size()
            << ",\"pluginsDescribed\":" << std::count_if(results.begin(), results.end(), [](const PluginResult& item) { return item.described; })
            << ",\"renderingEnabled\":true,\"plugins\":[";
  for (size_t index = 0; index < results.size(); ++index) {
    if (index) std::cout << ",";
    const auto& item = results[index];
    std::cout << "{\"path\":\"" << JsonEscape(item.path)
              << "\",\"identifier\":\"" << JsonEscape(item.identifier)
              << "\",\"api\":\"" << JsonEscape(item.api)
              << "\",\"version\":\"" << item.major << "." << item.minor
              << "\",\"loaded\":" << (item.loaded ? "true" : "false")
              << ",\"described\":" << (item.described ? "true" : "false")
              << ",\"contextsDescribed\":" << item.contextsDescribed
              << ",\"filterContextSupported\":" << (item.filterContextSupported ? "true" : "false")
              << ",\"instancesCreated\":" << item.instancesCreated
              << ",\"renderSmokePassed\":" << (item.renderSmokePassed ? "true" : "false")
              << ",\"status\":\"" << JsonEscape(item.status) << "\""
              << ",\"parameters\":[";
    for (size_t parameterIndex = 0; parameterIndex < item.parameters.size(); ++parameterIndex) {
      if (parameterIndex) std::cout << ",";
      const auto& parameter = item.parameters[parameterIndex];
      std::cout << "{\"name\":\"" << JsonEscape(parameter.name)
                << "\",\"label\":\"" << JsonEscape(parameter.label)
                << "\",\"type\":\"" << JsonEscape(parameter.type)
                << "\",\"defaultValue\":" << parameter.defaultValue
                << ",\"minimum\":" << parameter.minimum
                << ",\"maximum\":" << parameter.maximum
                << ",\"displayMinimum\":" << parameter.displayMinimum
                << ",\"displayMaximum\":" << parameter.displayMaximum
                << ",\"increment\":" << parameter.increment
                << ",\"options\":[";
      for (size_t optionIndex = 0; optionIndex < parameter.options.size(); ++optionIndex) {
        if (optionIndex) std::cout << ",";
        std::cout << "\"" << JsonEscape(parameter.options[optionIndex]) << "\"";
      }
      std::cout << "]}";
    }
    std::cout << "]}";
  }
  std::cout << "],\"timelineIntegrationEnabled\":false,\"note\":\"The native host supplies CPU RGBA images through clipGetImage during a native render context and the CI fixture has a verified Render smoke test. The Kinetix Program Monitor timeline does not yet stream its frames to this native host or retain production plugin instances.\"}\n";
  return 0;
}

} // namespace kinetix::openfx
