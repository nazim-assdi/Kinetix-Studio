#include <cstdio>
#include <cctype>
#include <cstdarg>
#include <cstdlib>
#include <cstring>
#include <cmath>
#include <cstdint>
#include <map>
#include <utility>
#include <fstream>
#include <iostream>
#include <memory>
#include <regex>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>
#include <algorithm>
#include <limits>
#include <set>

#include "ofxCore.h"
#include "ofxImageEffect.h"
#include "ofxhHost.h"
#include "ofxhImageEffect.h"
#include "ofxhPluginCache.h"
#include "ofxhImageEffectAPI.h"
#include "render/hostDemoEffectInstance.h"
#include "render/hostDemoClipInstance.h"
#include "render/renderFrameContext.h"
#include "render/ofxOpenGLContext.h"
#include "ofxGPURender.h"

namespace {
std::string jsonEscape(const std::string& value) {
  std::ostringstream output;
  for (unsigned char ch : value) {
    switch (ch) {
      case '"': output << "\\\""; break;
      case '\\': output << "\\\\"; break;
      case '\b': output << "\\b"; break;
      case '\f': output << "\\f"; break;
      case '\n': output << "\\n"; break;
      case '\r': output << "\\r"; break;
      case '\t': output << "\\t"; break;
      default:
        if (ch < 0x20) {
          const char hex[] = "0123456789abcdef";
          output << "\\u00" << hex[(ch >> 4) & 0x0f] << hex[ch & 0x0f];
        } else output << static_cast<char>(ch);
    }
  }
  return output.str();
}

std::string readStringField(const std::string& line, const std::string& key) {
  const std::regex expression("\"" + key + "\"\\s*:\\s*\"((?:\\\\.|[^\"\\\\])*)\"");
  std::smatch match;
  if (!std::regex_search(line, match, expression)) return {};
  std::string value = match[1].str();
  std::string output;
  for (std::size_t i = 0; i < value.size(); ++i) {
    if (value[i] == '\\' && i + 1 < value.size()) {
      const char next = value[++i];
      switch (next) {
        case 'n': output.push_back('\n'); break;
        case 'r': output.push_back('\r'); break;
        case 't': output.push_back('\t'); break;
        default: output.push_back(next); break;
      }
    } else output.push_back(value[i]);
  }
  return output;
}

std::vector<std::string> readDirectories(const std::string& line) {
  std::vector<std::string> paths;
  const auto key = line.find("\"directories\"");
  if (key == std::string::npos) return paths;
  const auto open = line.find('[', key);
  const auto close = line.find(']', open == std::string::npos ? key : open);
  if (open == std::string::npos || close == std::string::npos) return paths;
  const std::string array = line.substr(open + 1, close - open - 1);
  const std::regex strings("\"((?:\\\\.|[^\"\\\\])*)\"");
  for (std::sregex_iterator it(array.begin(), array.end(), strings), end; it != end; ++it) {
    std::string value = (*it)[1].str();
    std::string output;
    for (std::size_t i = 0; i < value.size(); ++i) {
      if (value[i] == '\\' && i + 1 < value.size()) {
        const char next = value[++i];
        if (next == 'n') output.push_back('\n');
        else if (next == 'r') output.push_back('\r');
        else if (next == 't') output.push_back('\t');
        else output.push_back(next);
      } else output.push_back(value[i]);
    }
    if (!output.empty()) paths.push_back(output);
  }
  return paths;
}

void sendSuccess(const std::string& id, const std::string& result) {
  std::cout << "{\"id\":\"" << jsonEscape(id) << "\",\"ok\":true,\"result\":" << result << "}" << std::endl;
}
void sendError(const std::string& id, const std::string& code, const std::string& message) {
  std::cout << "{\"id\":\"" << jsonEscape(id)
            << "\",\"ok\":false,\"error\":{\"code\":\"" << jsonEscape(code)
            << "\",\"message\":\"" << jsonEscape(message)
            << "\",\"retryable\":false}}" << std::endl;
}

#if defined(_WIN32)
const char* kPlatform = "win32";
#elif defined(__APPLE__)
const char* kPlatform = "darwin";
#else
const char* kPlatform = "linux";
#endif

class KinetixOfxHost final : public OFX::Host::ImageEffect::Host {
 public:
  KinetixOfxHost() {
    _properties.setIntProperty(kOfxPropAPIVersion, 1, 0);
    _properties.setIntProperty(kOfxPropAPIVersion, 4, 1);
    _properties.setStringProperty(kOfxPropName, "KinetixOFXHost");
    _properties.setStringProperty(kOfxPropLabel, "Kinetix OFX Host");
    _properties.setIntProperty(kOfxPropVersion, 1, 0);
    _properties.setIntProperty(kOfxPropVersion, 0, 1);
    _properties.setStringProperty(kOfxPropVersionLabel, "0.3");
    _properties.setIntProperty(kOfxImageEffectHostPropIsBackground, 0);
    _properties.setIntProperty(kOfxImageEffectPropSupportsOverlays, 0);
    _properties.setIntProperty(kOfxImageEffectPropSupportsMultiResolution, 0);
    _properties.setIntProperty(kOfxImageEffectPropSupportsTiles, 0);
    _properties.setIntProperty(kOfxImageEffectPropTemporalClipAccess, 1);
    _properties.setStringProperty(kOfxImageEffectPropOpenGLRenderSupported,
      ensureOfxOpenGLContext() ? "true" : "false");
    _properties.setStringProperty(kOfxImageEffectPropSupportedComponents, kOfxImageComponentRGBA, 0);
    _properties.setStringProperty(kOfxImageEffectPropSupportedComponents, kOfxImageComponentAlpha, 1);
    // The host converts RGBA8 sources into the selected byte, half or float plug-in depth.
    _properties.setStringProperty(kOfxImageEffectPropSupportedPixelDepths, kOfxBitDepthByte, 0);
    _properties.setStringProperty(kOfxImageEffectPropSupportedPixelDepths, kOfxBitDepthHalf, 1);
    _properties.setStringProperty(kOfxImageEffectPropSupportedPixelDepths, kOfxBitDepthFloat, 2);
    _properties.setStringProperty(kOfxImageEffectPropSupportedContexts, kOfxImageEffectContextFilter, 0);
    _properties.setStringProperty(kOfxImageEffectPropSupportedContexts, kOfxImageEffectContextTransition, 1);
    _properties.setIntProperty(kOfxImageEffectPropSupportsMultipleClipDepths, 0);
    _properties.setIntProperty(kOfxImageEffectPropSupportsMultipleClipPARs, 0);
    _properties.setIntProperty(kOfxImageEffectPropSetableFrameRate, 0);
    _properties.setIntProperty(kOfxImageEffectPropSetableFielding, 0);
    _properties.setIntProperty(kOfxParamHostPropSupportsCustomInteract, 0);
    _properties.setIntProperty(kOfxParamHostPropSupportsStringAnimation, 0);
    _properties.setIntProperty(kOfxParamHostPropSupportsChoiceAnimation, 0);
    _properties.setIntProperty(kOfxParamHostPropSupportsBooleanAnimation, 0);
    _properties.setIntProperty(kOfxParamHostPropSupportsCustomAnimation, 0);
    _properties.setIntProperty(kOfxParamHostPropMaxParameters, -1);
    _properties.setIntProperty(kOfxParamHostPropMaxPages, 0);
    _properties.setIntProperty(kOfxParamHostPropPageRowColumnCount, 0, 0);
    _properties.setIntProperty(kOfxParamHostPropPageRowColumnCount, 0, 1);
  }

#ifdef OFX_SUPPORTS_OPENGLRENDER
  OfxStatus flushOpenGLResources() const override {
    auto* context = getOfxOpenGLContext();
    if (!context || !context->ready()) return kOfxStatReplyDefault;
    context->flush();
    return kOfxStatOK;
  }
#endif

  OFX::Host::ImageEffect::Instance* newInstance(
      void*,
      OFX::Host::ImageEffect::ImageEffectPlugin* plugin,
      OFX::Host::ImageEffect::Descriptor& descriptor,
      const std::string& context) override {
    if (context != kOfxImageEffectContextFilter && context != kOfxImageEffectContextTransition) return nullptr;
    return new MyHost::MyEffectInstance(plugin, descriptor, context);
  }

  OFX::Host::ImageEffect::Descriptor* makeDescriptor(
      OFX::Host::ImageEffect::ImageEffectPlugin* plugin) override {
    return new OFX::Host::ImageEffect::Descriptor(plugin);
  }
  OFX::Host::ImageEffect::Descriptor* makeDescriptor(
      const OFX::Host::ImageEffect::Descriptor& root,
      OFX::Host::ImageEffect::ImageEffectPlugin* plugin) override {
    return new OFX::Host::ImageEffect::Descriptor(root, plugin);
  }
  OFX::Host::ImageEffect::Descriptor* makeDescriptor(
      const std::string& bundlePath,
      OFX::Host::ImageEffect::ImageEffectPlugin* plugin) override {
    return new OFX::Host::ImageEffect::Descriptor(bundlePath, plugin);
  }

  OfxStatus vmessage(const char* type, const char* id, const char* format, va_list args) override {
    std::fprintf(stderr, "[OFX %s %s] ", type ? type : "message", id ? id : "");
    std::vfprintf(stderr, format ? format : "", args);
    std::fputc('\n', stderr);
    return kOfxStatOK;
  }
  OfxStatus setPersistentMessage(const char* type, const char* id, const char* format, va_list args) override {
    return vmessage(type, id, format, args);
  }
  OfxStatus clearPersistentMessage() override { return kOfxStatOK; }
};

struct PersistentOfxSession {
  std::unique_ptr<KinetixOfxHost> host;
  std::unique_ptr<OFX::Host::ImageEffect::PluginCache> imageEffectCache;
  std::unique_ptr<OFX::Host::ImageEffect::Instance> instance;
  std::string identifier;
  std::string context;
  std::vector<std::string> directories;
  int width = 0;
  int height = 0;
  double fps = 0.0;
  double pixelAspect = 1.0;
  std::string pixelFormat = "RGBA8";
  std::string gpuRenderSupport = "false";
  bool glContextAttached = false;
};

std::unique_ptr<PersistentOfxSession> gPersistentOfxSession;

void destroyPersistentOfxSession() {
  if (!gPersistentOfxSession) return;
#ifdef OFX_SUPPORTS_OPENGLRENDER
  if (gPersistentOfxSession->glContextAttached && gPersistentOfxSession->instance) {
    if (auto* context = getOfxOpenGLContext(); context && context->makeCurrent()) {
      gPersistentOfxSession->instance->contextDetachedAction();
      context->flush();
      context->releaseCurrent();
    }
    gPersistentOfxSession->glContextAttached = false;
  }
#endif
  gPersistentOfxSession->instance.reset();
#ifdef OFX_SUPPORTS_OPENGLRENDER
  if (auto* context = getOfxOpenGLContext()) context->releaseCurrent();
#endif
  // The SDK's process-global cache owns plugin binaries/handlers. Clear it
  // while the associated Host and ImageEffect PluginCache are still alive.
  OFX::Host::PluginCache::clearPluginCache();
  gPersistentOfxSession->imageEffectCache.reset();
  gPersistentOfxSession->host.reset();
  gPersistentOfxSession.reset();
}

 
double readNumberField(const std::string& line, const std::string& key, double fallback) {
  const std::regex expression("\"" + key + R"("\s*:\s*(-?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?))");
  std::smatch match;
  if (!std::regex_search(line, match, expression)) return fallback;
  try { return std::stod(match[1].str()); } catch (...) { return fallback; }
}

double readTopLevelNumberField(const std::string& source, const std::string& key, double fallback) {
  int objectDepth = 0;
  bool inString = false;
  bool escaped = false;
  for (std::size_t index = 0; index < source.size(); ++index) {
    const char ch = source[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch == '\\\\') escaped = true;
      else if (ch == '"') inString = false;
      continue;
    }
    if (ch == '{') { ++objectDepth; continue; }
    if (ch == '}') { --objectDepth; continue; }
    if (ch != '"') continue;

    const std::size_t nameStart = index + 1;
    std::string name;
    std::size_t cursor = nameStart;
    bool keyEscape = false;
    for (; cursor < source.size(); ++cursor) {
      const char keyChar = source[cursor];
      if (keyEscape) {
        name.push_back(keyChar);
        keyEscape = false;
      } else if (keyChar == '\\\\') {
        keyEscape = true;
      } else if (keyChar == '"') {
        break;
      } else {
        name.push_back(keyChar);
      }
    }
    if (cursor >= source.size()) return fallback;
    index = cursor;
    if (objectDepth != 1 || name != key) continue;

    std::size_t valueStart = cursor + 1;
    while (valueStart < source.size() && std::isspace(static_cast<unsigned char>(source[valueStart]))) ++valueStart;
    if (valueStart >= source.size() || source[valueStart] != ':') continue;
    ++valueStart;
    while (valueStart < source.size() && std::isspace(static_cast<unsigned char>(source[valueStart]))) ++valueStart;
    try {
      std::size_t consumed = 0;
      const double value = std::stod(source.substr(valueStart), &consumed);
      if (consumed == 0 || !std::isfinite(value)) return fallback;
      const std::size_t end = valueStart + consumed;
      if (end < source.size()) {
        const char boundary = source[end];
        if (boundary != ',' && boundary != '}' && !std::isspace(static_cast<unsigned char>(boundary))) return fallback;
      }
      return value;
    } catch (...) {
      return fallback;
    }
  }
  return fallback;
}

std::string extractJsonContainer(const std::string& source, const std::string& key, char open, char close) {
  const std::string marker = "\"" + key + "\"";
  const auto keyAt = source.find(marker);
  if (keyAt == std::string::npos) return {};
  const auto start = source.find(open, keyAt + marker.size());
  if (start == std::string::npos) return {};
  int depth = 0;
  bool inString = false;
  bool escaped = false;
  for (std::size_t i = start; i < source.size(); ++i) {
    const char ch = source[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch == '\\') escaped = true;
      else if (ch == '"') inString = false;
      continue;
    }
    if (ch == '"') inString = true;
    else if (ch == open) ++depth;
    else if (ch == close && --depth == 0) return source.substr(start + 1, i - start - 1);
  }
  return {};
}

std::vector<std::string> splitJsonObjects(const std::string& arrayContents) {
  std::vector<std::string> objects;
  int depth = 0;
  bool inString = false;
  bool escaped = false;
  std::size_t start = std::string::npos;
  for (std::size_t i = 0; i < arrayContents.size(); ++i) {
    const char ch = arrayContents[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch == '\\') escaped = true;
      else if (ch == '"') inString = false;
      continue;
    }
    if (ch == '"') inString = true;
    else if (ch == '{') {
      if (depth++ == 0) start = i;
    } else if (ch == '}' && depth > 0) {
      if (--depth == 0 && start != std::string::npos) {
        objects.push_back(arrayContents.substr(start, i - start + 1));
        start = std::string::npos;
      }
    }
  }
  return objects;
}

std::vector<std::uint8_t> readRgbaInput(const std::string& path, std::size_t expectedBytes) {
  if (path.empty()) throw std::runtime_error("A connected OFX input frame is missing its temporary file path.");
  std::ifstream file(path, std::ios::binary);
  if (!file) throw std::runtime_error("Could not open a connected OFX input RGBA8 frame.");
  std::vector<std::uint8_t> bytes(expectedBytes);
  file.read(reinterpret_cast<char*>(bytes.data()), static_cast<std::streamsize>(expectedBytes));
  if (file.gcount() != static_cast<std::streamsize>(expectedBytes) || file.peek() != std::char_traits<char>::eof()) {
    throw std::runtime_error("A connected OFX input frame has an unexpected RGBA8 byte length.");
  }
  return bytes;
}

void readRenderInputs(const std::string& requestLine, std::size_t expectedBytes, double renderTimeSeconds) {
  const auto legacyPath = readStringField(requestLine, "inputPath");
  if (!legacyPath.empty()) {
    MyHost::TimedInputFrame frame;
    frame.timeSeconds = renderTimeSeconds;
    frame.rgbaTopDown = readRgbaInput(legacyPath, expectedBytes);
    MyHost::gRenderFrameContext.clipInputs["Source"].push_back(std::move(frame));
  }

  const auto inputObjects = splitJsonObjects(extractJsonContainer(requestLine, "inputs", '[', ']'));
  if (inputObjects.size() > 16) throw std::runtime_error("The OFX render request exceeds the 16 connected-input limit.");
  for (const auto& inputObject : inputObjects) {
    const auto clipName = readStringField(inputObject, "name");
    if (clipName.empty() || clipName.size() > 128) throw std::runtime_error("An OFX connected input has an invalid clip name.");
    if (MyHost::gRenderFrameContext.clipInputs.count(clipName)) {
      throw std::runtime_error("The OFX render request contains a duplicate connected clip: " + clipName);
    }
    const auto frameObjects = splitJsonObjects(extractJsonContainer(inputObject, "frames", '[', ']'));
    if (frameObjects.empty() || frameObjects.size() > 128) {
      throw std::runtime_error("Each OFX connected input must include between 1 and 128 temporal frames.");
    }
    auto& frames = MyHost::gRenderFrameContext.clipInputs[clipName];
    for (const auto& frameObject : frameObjects) {
      const double time = readNumberField(frameObject, "timeSeconds", std::numeric_limits<double>::quiet_NaN());
      if (!std::isfinite(time) || time < -86400.0 || time > 86400.0) {
        throw std::runtime_error("An OFX temporal input frame has an invalid timestamp.");
      }
      MyHost::TimedInputFrame frame;
      frame.timeSeconds = time;
      frame.rgbaTopDown = readRgbaInput(readStringField(frameObject, "inputPath"), expectedBytes);
      frames.push_back(std::move(frame));
    }
    std::sort(frames.begin(), frames.end(), [](const MyHost::TimedInputFrame& a, const MyHost::TimedInputFrame& b) {
      return a.timeSeconds < b.timeSeconds;
    });
    for (std::size_t i = 1; i < frames.size(); ++i) {
      if (std::abs(frames[i].timeSeconds - frames[i - 1].timeSeconds) <= 1e-6) {
        throw std::runtime_error("An OFX connected input contains duplicate temporal frame timestamps.");
      }
    }
  }
  if (MyHost::gRenderFrameContext.clipInputs.size() > 16) throw std::runtime_error("The OFX render request exceeds the 16 connected-input limit.");
}

void readRenderParameters(const std::string& requestLine) {
  const auto object = extractJsonContainer(requestLine, "parameters", '{', '}');
  // Parameter names are OFX identifiers (ASCII); use a deliberately small
  // grammar rather than a complex escaped-string expression here.
  const std::regex entry("\"([A-Za-z0-9_.-]+)\"\\s*:\\s*(true|false|-?[0-9]+(\\.[0-9]+)?([eE][+-]?[0-9]+)?)");
  for (std::sregex_iterator it(object.begin(), object.end(), entry), end; it != end; ++it) {
    const std::string name = (*it)[1].str();
    const std::string raw = (*it)[2].str();
    if (name.empty() || name.size() > 128) continue;
    if (raw == "true" || raw == "false") {
      MyHost::gRenderFrameContext.booleanParameters[name] = raw == "true";
    } else {
      try {
        const double value = std::stod(raw);
        if (std::isfinite(value)) MyHost::gRenderFrameContext.numericParameters[name] = value;
      } catch (...) {}
    }
  }
  // The transition progress is mandatory and is queried by every Transition
  // context plug-in at render time. Preserve an explicit 0.0 rather than
  // accidentally falling back to a plug-in's default value.
  const double progress = readNumberField(
    object, kOfxImageEffectTransitionParamName,
    std::numeric_limits<double>::quiet_NaN()
  );
  if (std::isfinite(progress)) {
    MyHost::gRenderFrameContext.numericParameters[kOfxImageEffectTransitionParamName] = progress;
  }
}

#ifdef OFX_SUPPORTS_OPENGLRENDER
struct ScopedOpenGLContextRelease {
  OfxOpenGLContext* context = nullptr;
  ~ScopedOpenGLContextRelease() {
    if (context) context->releaseCurrent();
  }
};

OfxStatus renderWithOpenGLEnabled(
    OFX::Host::ImageEffect::Instance& instance, OfxTime time,
    const OfxRectI& renderWindow, OfxPointD renderScale) {
  auto* outputClip = dynamic_cast<MyHost::MyClipInstance*>(
    instance.getClip(kOfxImageEffectOutputClipName));
  if (!outputClip) return kOfxStatGLRenderFailed;
  const char* format = MyHost::gRenderFrameContext.pixelFormat == "RGBA16F" ? kOfxBitDepthHalf
    : MyHost::gRenderFrameContext.pixelFormat == "RGBA32F" ? kOfxBitDepthFloat : kOfxBitDepthByte;
  OFX::Host::ImageEffect::Texture* outputTexture = outputClip->loadTexture(time, format, nullptr);
  if (!outputTexture) return kOfxStatGLRenderFailed;
  const int textureIndex = outputTexture->getProps().getIntProperty(kOfxImageEffectPropOpenGLTextureIndex);
  const int textureTarget = outputTexture->getProps().getIntProperty(kOfxImageEffectPropOpenGLTextureTarget);
  const OFX::Host::Property::PropSpec renderProperties[] = {
    { kOfxPropTime, OFX::Host::Property::eDouble, 1, true, "0" },
    { kOfxImageEffectPropFieldToRender, OFX::Host::Property::eString, 1, true, kOfxImageFieldNone },
    { kOfxImageEffectPropRenderWindow, OFX::Host::Property::eInt, 4, true, "0" },
    { kOfxImageEffectPropRenderScale, OFX::Host::Property::eDouble, 2, true, "0" },
    { kOfxImageEffectPropSequentialRenderStatus, OFX::Host::Property::eInt, 1, true, "1" },
    { kOfxImageEffectPropInteractiveRenderStatus, OFX::Host::Property::eInt, 1, true, "0" },
    { kOfxImageEffectPropRenderQualityDraft, OFX::Host::Property::eInt, 1, true, "0" },
    { kOfxImageEffectPropOpenGLEnabled, OFX::Host::Property::eInt, 1, true, "1" },
    { kOfxImageEffectPropOpenGLTextureIndex, OFX::Host::Property::eInt, 1, true, "0" },
    { kOfxImageEffectPropOpenGLTextureTarget, OFX::Host::Property::eInt, 1, true, "0" },
    OFX::Host::Property::propSpecEnd
  };
  OFX::Host::Property::Set inArgs(renderProperties);
  inArgs.setDoubleProperty(kOfxPropTime, time);
  inArgs.setIntPropertyN(kOfxImageEffectPropRenderWindow, &renderWindow.x1, 4);
  inArgs.setDoublePropertyN(kOfxImageEffectPropRenderScale, &renderScale.x, 2);
  inArgs.setIntProperty(kOfxImageEffectPropOpenGLTextureIndex, textureIndex);
  inArgs.setIntProperty(kOfxImageEffectPropOpenGLTextureTarget, textureTarget);
  const OfxStatus status = instance.mainEntry(
    kOfxImageEffectActionRender, instance.getHandle(), &inArgs, nullptr);
  outputTexture->releaseReference();
  return status;
}
#endif

std::string renderPluginFrame(const std::string& requestLine) {
  MyHost::gRenderFrameContext = MyHost::RenderFrameContext{};
  const std::string pluginIdentifier = readStringField(requestLine, "identifier");
  const std::string outputPath = readStringField(requestLine, "outputPath");
  const std::string requestedContext = readStringField(requestLine, "context");
  const std::string contextName = requestedContext.empty() ? "filter" : requestedContext;
  const std::string requestedPixelFormat = readStringField(requestLine, "pixelFormat");
  const std::string pixelFormat = requestedPixelFormat.empty() ? "RGBA8" : requestedPixelFormat;
  const std::string ofxBitDepth = pixelFormat == "RGBA16F" ? kOfxBitDepthHalf
    : pixelFormat == "RGBA32F" ? kOfxBitDepthFloat
    : pixelFormat == "RGBA8" ? kOfxBitDepthByte : "";
  const std::string ofxContext = contextName == "transition" ? kOfxImageEffectContextTransition
    : contextName == "filter" ? kOfxImageEffectContextFilter : "";
  const int width = static_cast<int>(readNumberField(requestLine, "width", 0));
  const int height = static_cast<int>(readNumberField(requestLine, "height", 0));
  const double fps = readNumberField(requestLine, "fps", 30.0);
  const double timeSeconds = readTopLevelNumberField(requestLine, "timeSeconds", 0.0);
  const double pixelAspect = readNumberField(requestLine, "pixelAspect", 1.0);

  if (pluginIdentifier.empty() || outputPath.empty() || ofxContext.empty() || ofxBitDepth.empty()) {
    throw std::runtime_error("plugin.render requires identifier, outputPath, a supported context and RGBA8/RGBA16F/RGBA32F.");
  }
  if (width < 1 || height < 1 || width > 4096 || height > 4096 ||
      static_cast<std::uint64_t>(width) * static_cast<std::uint64_t>(height) > 16'777'216ULL) {
    throw std::runtime_error("The requested OFX RGBA8 frame dimensions are outside the supported range.");
  }
  if (!std::isfinite(fps) || fps < 1.0 || fps > 120.0 ||
      !std::isfinite(timeSeconds) || timeSeconds < -86400.0 || timeSeconds > 86400.0 ||
      !std::isfinite(pixelAspect) || pixelAspect < 0.25 || pixelAspect > 4.0) {
    throw std::runtime_error("The OFX render time, frame rate or pixel aspect ratio is invalid.");
  }

  const std::size_t expectedBytes = static_cast<std::size_t>(width) * static_cast<std::size_t>(height) * 4;
  MyHost::gRenderFrameContext.width = width;
  MyHost::gRenderFrameContext.height = height;
  MyHost::gRenderFrameContext.fps = fps;
  MyHost::gRenderFrameContext.pixelAspect = pixelAspect;
  MyHost::gRenderFrameContext.renderTimeSeconds = timeSeconds;
  MyHost::gRenderFrameContext.context = contextName;
  MyHost::gRenderFrameContext.pixelFormat = pixelFormat;
  readRenderInputs(requestLine, expectedBytes, timeSeconds);
  readRenderParameters(requestLine);
  if (contextName == "transition") {
    const double explicitProgress = readNumberField(
      requestLine, kOfxImageEffectTransitionParamName,
      std::numeric_limits<double>::quiet_NaN()
    );
    if (std::isfinite(explicitProgress)) {
      MyHost::gRenderFrameContext.numericParameters[kOfxImageEffectTransitionParamName] = explicitProgress;
    }
  }

  if (contextName == "filter" && !MyHost::gRenderFrameContext.hasConnectedInput(kOfxImageEffectSimpleSourceClipName)) {
    throw std::runtime_error("Filter-context rendering requires a connected Source input frame.");
  }
  if (contextName == "transition") {
    if (!MyHost::gRenderFrameContext.hasConnectedInput(kOfxImageEffectTransitionSourceFromClipName) ||
        !MyHost::gRenderFrameContext.hasConnectedInput(kOfxImageEffectTransitionSourceToClipName)) {
      throw std::runtime_error("Transition-context rendering requires connected SourceFrom and SourceTo inputs.");
    }
    if (MyHost::gRenderFrameContext.numericParameters.find(kOfxImageEffectTransitionParamName) ==
        MyHost::gRenderFrameContext.numericParameters.end()) {
      MyHost::gRenderFrameContext.numericParameters[kOfxImageEffectTransitionParamName] = 0.5;
    }
  }

  const auto directories = readDirectories(requestLine);
  const bool canReuseSession = gPersistentOfxSession &&
    gPersistentOfxSession->identifier == pluginIdentifier &&
    gPersistentOfxSession->context == ofxContext &&
    gPersistentOfxSession->directories == directories &&
    gPersistentOfxSession->width == width &&
    gPersistentOfxSession->height == height &&
    std::abs(gPersistentOfxSession->fps - fps) <= 1e-6 &&
    std::abs(gPersistentOfxSession->pixelAspect - pixelAspect) <= 1e-6 &&
    gPersistentOfxSession->pixelFormat == pixelFormat;

  if (!canReuseSession) {
    destroyPersistentOfxSession();
    auto session = std::make_unique<PersistentOfxSession>();
    session->identifier = pluginIdentifier;
    session->context = ofxContext;
    session->directories = directories;
    session->width = width;
    session->height = height;
    session->fps = fps;
    session->pixelAspect = pixelAspect;
    session->pixelFormat = pixelFormat;
    session->host = std::make_unique<KinetixOfxHost>();

    auto* globalCache = OFX::Host::PluginCache::getPluginCache();
    globalCache->setCacheVersion("KinetixOFXHost-0.4");
    for (const auto& directory : directories) globalCache->addFileToPath(directory, true);

    session->imageEffectCache = std::make_unique<OFX::Host::ImageEffect::PluginCache>(*session->host);
    session->imageEffectCache->registerInCache(*globalCache);
    const auto cleanupUnpublishedSession = [&session]() {
      session->instance.reset();
      OFX::Host::PluginCache::clearPluginCache();
      session->imageEffectCache.reset();
      session->host.reset();
    };
    globalCache->scanPluginFiles();
    OFX::Host::ImageEffect::ImageEffectPlugin* plugin =
      session->imageEffectCache->getPluginById(pluginIdentifier);
    if (!plugin) {
      cleanupUnpublishedSession();
      throw std::runtime_error("The requested OpenFX plug-in was not found in the selected directories.");
    }
    auto* contextDescriptor = plugin->getContext(ofxContext);
    if (!contextDescriptor) {
      cleanupUnpublishedSession();
      throw std::runtime_error("This OFX plug-in does not expose the requested " + contextName + " context.");
    }
    if (!contextDescriptor->isPixelDepthSupported(ofxBitDepth)) {
      cleanupUnpublishedSession();
      throw std::runtime_error("The selected OpenFX plug-in context does not support " + pixelFormat + ".");
    }

    session->instance.reset(plugin->createInstance(ofxContext, nullptr));
    if (!session->instance) {
      cleanupUnpublishedSession();
      throw std::runtime_error("The OpenFX plug-in instance could not be created for the requested context.");
    }
    const OfxStatus createStatus = session->instance->createInstanceAction();
    if (createStatus != kOfxStatOK && createStatus != kOfxStatReplyDefault) {
      cleanupUnpublishedSession();
      throw std::runtime_error("The OpenFX create-instance action failed with status " + std::to_string(createStatus) + ".");
    }
    if (!session->instance->getClipPreferences()) {
      cleanupUnpublishedSession();
      throw std::runtime_error("The OpenFX plug-in rejected the host's selected pixel-depth clip preferences.");
    }
#ifdef OFX_SUPPORTS_OPENGLRENDER
    session->gpuRenderSupport = session->instance->getProps().getStringProperty(kOfxImageEffectPropOpenGLRenderSupported);
    if (session->gpuRenderSupport == "true" || session->gpuRenderSupport == "needed") {
      auto* gl = getOfxOpenGLContext();
      if (gl && gl->ready() && gl->supportsFramebuffer() && gl->makeCurrent()) {
        const OfxStatus attachStatus = session->instance->contextAttachedAction();
        if (attachStatus == kOfxStatOK || attachStatus == kOfxStatReplyDefault) {
          session->glContextAttached = true;
        }
        gl->releaseCurrent();
      }
      if (session->gpuRenderSupport == "needed" && !session->glContextAttached) {
        cleanupUnpublishedSession();
        throw std::runtime_error("This OpenFX plug-in requires OpenGL rendering, but the host could not attach a working WGL/EGL/CGL context.");
      }
    }
#endif
    gPersistentOfxSession = std::move(session);
  }

  auto* instance = gPersistentOfxSession->instance.get();
  if (!instance) throw std::runtime_error("The persistent OpenFX instance is not available.");
#ifdef OFX_SUPPORTS_OPENGLRENDER
  gPersistentOfxSession->gpuRenderSupport = instance->getProps().getStringProperty(kOfxImageEffectPropOpenGLRenderSupported);
  MyHost::gRenderFrameContext.useGpu =
    gPersistentOfxSession->glContextAttached &&
    (gPersistentOfxSession->gpuRenderSupport == "true" || gPersistentOfxSession->gpuRenderSupport == "needed");
  if (MyHost::gRenderFrameContext.useGpu) {
    auto* gl = getOfxOpenGLContext();
    if (!gl || !gl->makeCurrent()) {
      MyHost::gRenderFrameContext.useGpu = false;
      if (gPersistentOfxSession->gpuRenderSupport == "needed") {
        throw std::runtime_error("The required OpenGL context could not be made current on the render thread.");
      }
    }
  }
#endif
#ifdef OFX_SUPPORTS_OPENGLRENDER
  ScopedOpenGLContextRelease glContextRelease{
    MyHost::gRenderFrameContext.useGpu ? getOfxOpenGLContext() : nullptr
  };
#endif

  OfxPointD renderScale{1.0, 1.0};
  OfxRectI renderWindow{0, 0, width, height};
  OfxRectD roi{0.0, 0.0, width * pixelAspect, static_cast<double>(height)};
  const OfxTime frameEnd = timeSeconds + (1.0 / fps);
  const OfxStatus beginStatus = instance->beginRenderAction(timeSeconds, frameEnd, 1.0 / fps, false, renderScale, true, false);
  if (beginStatus != kOfxStatOK && beginStatus != kOfxStatReplyDefault) {
    throw std::runtime_error("The OpenFX begin-render action failed with status " + std::to_string(beginStatus) + ".");
  }

  std::map<OFX::Host::ImageEffect::ClipInstance*, OfxRectD> requestedRegions;
  const OfxStatus roiStatus = instance->getRegionOfInterestAction(timeSeconds, renderScale, roi, requestedRegions);
  if (roiStatus != kOfxStatOK && roiStatus != kOfxStatReplyDefault) {
    instance->endRenderAction(timeSeconds, frameEnd, 1.0 / fps, false, renderScale, true, false);
    throw std::runtime_error("The OpenFX region-of-interest action failed with status " + std::to_string(roiStatus) + ".");
  }
  OfxStatus renderStatus = kOfxStatFailed;
#ifdef OFX_SUPPORTS_OPENGLRENDER
  if (MyHost::gRenderFrameContext.useGpu) {
    renderStatus = renderWithOpenGLEnabled(*instance, timeSeconds, renderWindow, renderScale);
    const bool gpuFailure = renderStatus == kOfxStatGLRenderFailed ||
      renderStatus == kOfxStatGLOutOfMemory || renderStatus == kOfxStatErrMemory;
    if (gpuFailure && gPersistentOfxSession->gpuRenderSupport == "true") {
      // OFX "true" means the effect can also render on the CPU. Keep the
      // attached context for later frames, but retry this frame with GPU disabled.
      MyHost::gRenderFrameContext.useGpu = false;
      renderStatus = instance->renderAction(timeSeconds, kOfxImageFieldNone, renderWindow, renderScale, true, false, false);
    }
  } else
#endif
  {
    renderStatus = instance->renderAction(timeSeconds, kOfxImageFieldNone, renderWindow, renderScale, true, false, false);
  }
  if (renderStatus != kOfxStatOK) {
    instance->endRenderAction(timeSeconds, frameEnd, 1.0 / fps, false, renderScale, true, false);
    throw std::runtime_error("The OpenFX render action failed with status " + std::to_string(renderStatus) + ".");
  }

  auto* outputClip = dynamic_cast<MyHost::MyClipInstance*>(instance->getClip(kOfxImageEffectOutputClipName));
  auto* outputImage = outputClip ? outputClip->getOutputImage() : nullptr;
  std::vector<std::uint8_t> gpuOutput;
  bool gpuOutputReady = false;
#ifdef OFX_SUPPORTS_OPENGLRENDER
  if (MyHost::gRenderFrameContext.useGpu && outputClip) {
    gpuOutputReady = outputClip->readGpuOutput(gpuOutput);
    if (!gpuOutputReady && gPersistentOfxSession->gpuRenderSupport == "true") {
      // An effect may opt into OpenGL but still provide a CPU implementation.
      MyHost::gRenderFrameContext.useGpu = false;
      renderStatus = instance->renderAction(timeSeconds, kOfxImageFieldNone, renderWindow, renderScale, true, false, false);
      if (renderStatus == kOfxStatOK) outputImage = outputClip->getOutputImage();
    }
  }
#endif
  const bool outputReady = gpuOutputReady || (outputImage && outputImage->data());
  if (!outputReady) {
    instance->endRenderAction(timeSeconds, frameEnd, 1.0 / fps, false, renderScale, true, false);
    throw std::runtime_error("The OpenFX render action did not produce a valid CPU image or GPU render target.");
  }

  std::ofstream outputFile(outputPath, std::ios::binary | std::ios::trunc);
  if (!outputFile) {
    instance->endRenderAction(timeSeconds, frameEnd, 1.0 / fps, false, renderScale, true, false);
    throw std::runtime_error("Could not open the OFX output frame.");
  }
  const auto* outputBytes = gpuOutputReady ? gpuOutput.data()
    : reinterpret_cast<const std::uint8_t*>(outputImage->data());
  const std::size_t componentBytes = pixelFormat == "RGBA16F" ? 2 : pixelFormat == "RGBA32F" ? 4 : 1;
  const std::size_t rowBytes = static_cast<std::size_t>(width) * 4 * componentBytes;
  for (int y = height - 1; y >= 0; --y) {
    outputFile.write(reinterpret_cast<const char*>(outputBytes + static_cast<std::size_t>(y) * rowBytes),
                     static_cast<std::streamsize>(rowBytes));
  }
  outputFile.flush();
  if (!outputFile) {
    instance->endRenderAction(timeSeconds, frameEnd, 1.0 / fps, false, renderScale, true, false);
    throw std::runtime_error("The OFX output frame could not be written completely.");
  }
  outputFile.close();

  const OfxStatus endStatus = instance->endRenderAction(timeSeconds, frameEnd, 1.0 / fps, false, renderScale, true, false);
  if (endStatus != kOfxStatOK && endStatus != kOfxStatReplyDefault) {
    throw std::runtime_error("The OpenFX end-render action failed with status " + std::to_string(endStatus) + ".");
  }
  // Keep this plug-in instance and its decoded vendor state alive for the next
  // frame. The helper is shared by the editor renderer/exporter until shutdown.
  std::ostringstream result;
  result << "{\"rendered\":true,\"identifier\":\"" << jsonEscape(pluginIdentifier)
         << "\",\"width\":" << width << ",\"height\":" << height
         << ",\"format\":\"" << pixelFormat << "\",\"context\":\"" << contextName
         << "\",\"timeSeconds\":" << timeSeconds << ",\"transitionProgress\":";
  const auto progress = MyHost::gRenderFrameContext.numericParameters.find(kOfxImageEffectTransitionParamName);
  if (progress == MyHost::gRenderFrameContext.numericParameters.end()) result << "null";
  else result << progress->second;
#ifdef OFX_SUPPORTS_OPENGLRENDER
  result << ",\"gpuRendered\":" << (gpuOutputReady ? "true" : "false");
  auto* activeGl = getOfxOpenGLContext();
  result << ",\"gpuRenderer\":\"" << jsonEscape(activeGl ? activeGl->renderer() : "") << "\"";
#else
  result << ",\"gpuRendered\":false,\"gpuRenderer\":\"\"";
#endif
  result << "}";
  return result.str();
}

std::string handshakeJson() {
#if defined(__x86_64__) || defined(_M_X64)
  const char* architecture = "x64";
#elif defined(__aarch64__) || defined(_M_ARM64)
  const char* architecture = "arm64";
#else
  const char* architecture = "unknown";
#endif
  const bool gpuReady = ensureOfxOpenGLContext();
  auto* gl = gpuReady ? getOfxOpenGLContext() : nullptr;
  std::ostringstream result;
  result << "{\"protocolVersion\":1,\"hostName\":\"Kinetix OFX Host\","
         << "\"hostBuild\":\"0.5.0\",\"platform\":\"" << kPlatform
         << "\",\"architecture\":\"" << architecture
         << "\",\"openFxApiVersions\":[\"1.4\",\"1.5\"],"
         << "\"controlTransport\":\"jsonl-stdio\","
         << "\"imageTransport\":\"temporary-file\","
         << "\"gpuBackend\":\"OpenGL\","
         << "\"gpuVendor\":\"" << jsonEscape(gl ? gl->vendor() : "") << "\","
         << "\"gpuRenderer\":\"" << jsonEscape(gl ? gl->renderer() : "") << "\","
         << "\"gpuVersion\":\"" << jsonEscape(gl ? gl->version() : "") << "\","
         << "\"capabilities\":{\"pixelFormats\":[\"RGBA8\",\"RGBA16F\",\"RGBA32F\"],"
         << "\"contexts\":[\"filter\",\"transition\"],"
         << "\"tiles\":false,\"multiResolution\":false,\"temporalAccess\":true,"
         << "\"multithreadedRender\":false,\"gpuRender\":" << (gpuReady && gl && gl->supportsFramebuffer() ? "true" : "false")
         << ",\"gpuHardwareAcceleration\":" << (gpuReady && gl && gl->hardwareAccelerated() ? "true" : "false") << "}}";
  return result.str();
}

std::string scanPlugins(const std::vector<std::string>& directories) {
  KinetixOfxHost host;
  auto* globalCache = OFX::Host::PluginCache::getPluginCache();
  globalCache->setCacheVersion("KinetixOFXHost-0.4");
  for (const auto& directory : directories) globalCache->addFileToPath(directory, true);

  OFX::Host::ImageEffect::PluginCache imageEffectCache(host);
  imageEffectCache.registerInCache(*globalCache);
  globalCache->scanPluginFiles();

  std::ostringstream result;
  result << "{\"host\":\"Kinetix OFX Host\",\"discoveryOnly\":true,\"plugins\":[";
  bool first = true;
  for (auto* plugin : imageEffectCache.getPlugins()) {
    if (!plugin) continue;
    if (!first) result << ',';
    first = false;
    const auto& descriptor = plugin->getDescriptor();
    const std::string grouping = descriptor.getPluginGrouping();
    result << "{\"identifier\":\"" << jsonEscape(plugin->getIdentifier())
           << "\",\"label\":\"" << jsonEscape(descriptor.getLabel())
           << "\",\"vendor\":\"" << jsonEscape(grouping.empty() ? "OpenFX effect" : grouping)
           << "\",\"version\":{\"major\":" << plugin->getVersionMajor()
           << ",\"minor\":" << plugin->getVersionMinor()
           << ",\"patch\":0},\"api\":\"OfxImageEffectPluginAPI\",\"apiVersion\":1,"
           << "\"contexts\":[";
    bool firstContext = true;
    for (const auto& context : plugin->getContexts()) {
      if (!firstContext) result << ',';
      firstContext = false;
      result << '"' << jsonEscape(context) << '"';
    }
    std::set<std::string> supportedFormats;
    std::vector<std::string> gpuContexts;
    std::map<std::string, std::set<std::string>> formatsByContext;
    for (const auto& context : plugin->getContexts()) {
      auto* contextDescriptor = plugin->getContext(context);
      if (!contextDescriptor) continue;
      const std::string gpuSupport = contextDescriptor->getProps().getStringProperty(kOfxImageEffectPropOpenGLRenderSupported);
      if (gpuSupport == "true" || gpuSupport == "needed") gpuContexts.push_back(context);
      auto& formats = formatsByContext[context];
      if (contextDescriptor->isPixelDepthSupported(kOfxBitDepthByte)) { formats.insert("RGBA8"); supportedFormats.insert("RGBA8"); }
      if (contextDescriptor->isPixelDepthSupported(kOfxBitDepthHalf)) { formats.insert("RGBA16F"); supportedFormats.insert("RGBA16F"); }
      if (contextDescriptor->isPixelDepthSupported(kOfxBitDepthFloat)) { formats.insert("RGBA32F"); supportedFormats.insert("RGBA32F"); }
    }
    result << "],\"gpuContexts\":[";
    for (std::size_t i = 0; i < gpuContexts.size(); ++i) {
      if (i) result << ',';
      result << "\"" << jsonEscape(gpuContexts[i]) << "\"";
    }
    result << "],\"pixelFormats\":[";
    bool firstFormat = true;
    for (const auto& format : supportedFormats) {
      if (!firstFormat) result << ',';
      firstFormat = false;
      result << "\"" << format << "\"";
    }
    result << "],\"pixelFormatsByContext\":{";
    bool firstContextFormat = true;
    for (const auto& contextEntry : formatsByContext) {
      if (!firstContextFormat) result << ',';
      firstContextFormat = false;
      result << "\"" << jsonEscape(contextEntry.first) << "\":[";
      bool firstContextDepth = true;
      for (const auto& format : contextEntry.second) {
        if (!firstContextDepth) result << ',';
        firstContextDepth = false;
        result << "\"" << format << "\"";
      }
      result << ']';
    }
    result << "},\"parameters\":[";
    std::map<std::string, const OFX::Host::Param::Descriptor*> parameterDescriptors;
    for (const auto& parameterEntry : descriptor.getParams()) {
      if (parameterEntry.second) parameterDescriptors[parameterEntry.first] = parameterEntry.second;
    }
    // Parameter definitions made in describeInContext are stored on that
    // context's descriptor, not on the context-independent root descriptor.
    for (const auto& context : plugin->getContexts()) {
      auto* contextDescriptor = plugin->getContext(context);
      if (!contextDescriptor) continue;
      for (const auto& parameterEntry : contextDescriptor->getParams()) {
        if (parameterEntry.second) parameterDescriptors[parameterEntry.first] = parameterEntry.second;
      }
    }

    bool firstParameter = true;
    for (const auto& parameterEntry : parameterDescriptors) {
      const auto* parameter = parameterEntry.second;
      if (!parameter) continue;
      const std::string type = parameter->getType();
      const bool supported = type == kOfxParamTypeDouble || type == kOfxParamTypeInteger ||
        type == kOfxParamTypeBoolean || type == kOfxParamTypeChoice;
      if (!firstParameter) result << ',';
      firstParameter = false;
      result << "{\"name\":\"" << jsonEscape(parameterEntry.first)
             << "\",\"label\":\"" << jsonEscape(parameter->getLabel())
             << "\",\"type\":\"" << jsonEscape(type)
             << "\",\"editable\":" << (supported ? "true" : "false")
             << ",\"secret\":" << (parameter->getSecret() ? "true" : "false");
      const auto& properties = parameter->getProperties();
      try {
        if (type == kOfxParamTypeDouble) {
          result << ",\"default\":" << properties.getDoubleProperty(kOfxParamPropDefault);
          try { result << ",\"min\":" << properties.getDoubleProperty(kOfxParamPropMin); } catch (...) {}
          try { result << ",\"max\":" << properties.getDoubleProperty(kOfxParamPropMax); } catch (...) {}
        } else if (type == kOfxParamTypeInteger || type == kOfxParamTypeChoice || type == kOfxParamTypeBoolean) {
          result << ",\"default\":" << properties.getIntProperty(kOfxParamPropDefault);
          try { result << ",\"min\":" << properties.getIntProperty(kOfxParamPropMin); } catch (...) {}
          try { result << ",\"max\":" << properties.getIntProperty(kOfxParamPropMax); } catch (...) {}
          if (type == kOfxParamTypeChoice) {
            result << ",\"options\":[";
            const int optionCount = std::max(0, std::min(256, properties.getDimension(kOfxParamPropChoiceOption)));
            for (int option = 0; option < optionCount; ++option) {
              if (option) result << ',';
              result << "\"" << jsonEscape(properties.getStringProperty(kOfxParamPropChoiceOption, option)) << "\"";
            }
            result << "]";
          }
        }
      } catch (...) {
        // Some vendor parameters omit optional default/range properties.
      }
      result << "}";
    }
    result << "],\"trustedByUser\":false}";
  }
  result << "]}";
  const std::string output = result.str();
  // The global SDK cache retains handlers pointing at this local API cache.
  // Clear it before this host/cache scope ends to avoid stale handlers if the
  // same helper process performs discovery and then a render request.
  OFX::Host::PluginCache::clearPluginCache();
  return output;
}

} // namespace

int main() {
  std::string line;
  while (std::getline(std::cin, line)) {
    if (line.empty()) continue;
    const std::string id = readStringField(line, "id");
    const std::string method = readStringField(line, "method");
    try {
      if (method == "host.handshake") {
        sendSuccess(id, handshakeJson());
      } else if (method == "plugin.scan") {
        sendSuccess(id, scanPlugins(readDirectories(line)));
      } else if (method == "plugin.render") {
        sendSuccess(id, renderPluginFrame(line));
      } else if (method == "host.shutdown") {
        destroyPersistentOfxSession();
        sendSuccess(id, "{\"shutdown\":true}");
        return 0;
      } else {
        sendError(id, "METHOD_NOT_SUPPORTED",
                  "This helper supports host.handshake, plugin.scan, plugin.render and host.shutdown; plugin.render accepts Filter or Transition context RGBA8 frames with named discrete temporal inputs.");
      }
    } catch (const std::exception& error) {
      sendError(id, "OFX_HOST_ERROR", error.what());
    } catch (...) {
      sendError(id, "OFX_HOST_UNKNOWN", "An unknown native OpenFX host error occurred.");
    }
  }
  destroyPersistentOfxSession();
  return 0;
}
