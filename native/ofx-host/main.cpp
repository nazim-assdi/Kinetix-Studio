#include <algorithm>
#include <cstdio>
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

#include "ofxCore.h"
#include "ofxImageEffect.h"
#include "ofxhHost.h"
#include "ofxhImageEffect.h"
#include "ofxhPluginCache.h"
#include "ofxhImageEffectAPI.h"
#include "render/hostDemoEffectInstance.h"
#include "render/hostDemoClipInstance.h"
#include "render/renderFrameContext.h"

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
    _properties.setStringProperty(kOfxPropVersionLabel, "0.2");
    _properties.setIntProperty(kOfxImageEffectHostPropIsBackground, 0);
    _properties.setIntProperty(kOfxImageEffectPropSupportsOverlays, 0);
    _properties.setIntProperty(kOfxImageEffectPropSupportsMultiResolution, 0);
    _properties.setIntProperty(kOfxImageEffectPropSupportsTiles, 0);
    _properties.setIntProperty(kOfxImageEffectPropTemporalClipAccess, 1);
    _properties.setStringProperty(kOfxImageEffectPropSupportedComponents, kOfxImageComponentRGBA, 0);
    _properties.setStringProperty(kOfxImageEffectPropSupportedComponents, kOfxImageComponentAlpha, 1);
    // The discovery helper advertises byte RGBA/alpha only until the full
    // Kinetix float/half-float frame-buffer adapter is implemented.
    _properties.setStringProperty(kOfxImageEffectPropSupportedPixelDepths, kOfxBitDepthByte, 0);
    _properties.setStringProperty(kOfxImageEffectPropSupportedContexts, kOfxImageEffectContextGenerator, 0);
    _properties.setStringProperty(kOfxImageEffectPropSupportedContexts, kOfxImageEffectContextFilter, 1);
    _properties.setStringProperty(kOfxImageEffectPropSupportedContexts, kOfxImageEffectContextGeneral, 2);
    _properties.setStringProperty(kOfxImageEffectPropSupportedContexts, kOfxImageEffectContextTransition, 3);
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

  OFX::Host::ImageEffect::Instance* newInstance(
      void*,
      OFX::Host::ImageEffect::ImageEffectPlugin* plugin,
      OFX::Host::ImageEffect::Descriptor& descriptor,
      const std::string& context) override {
    if (context != kOfxImageEffectContextFilter &&
        context != kOfxImageEffectContextGenerator &&
        context != kOfxImageEffectContextTransition &&
        context != kOfxImageEffectContextGeneral) return nullptr;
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
  // Destruction order matters: the instance must die before the API cache and host.
  std::unique_ptr<KinetixOfxHost> host;
  std::unique_ptr<OFX::Host::ImageEffect::PluginCache> imageEffectCache;
  OFX::Host::ImageEffect::ImageEffectPlugin* plugin = nullptr;
  std::unique_ptr<OFX::Host::ImageEffect::Instance> instance;
  std::string identifier;
  std::string context;
  std::vector<std::string> directories;
  int width = 0;
  int height = 0;
  double fps = 0.0;
  double pixelAspect = 1.0;
};

std::unique_ptr<PersistentOfxSession> gPersistentOfxSession;

void clearPersistentOfxSession() {
  gPersistentOfxSession.reset();
  OFX::Host::PluginCache::clearPluginCache();
}

PersistentOfxSession& ensurePersistentOfxSession(
    const std::string& identifier,
    const std::string& context,
    const std::vector<std::string>& directories,
    int width,
    int height,
    double fps,
    double pixelAspect) {
  const auto& current = gPersistentOfxSession;
  if (current && current->identifier == identifier && current->context == context &&
      current->directories == directories && current->width == width &&
      current->height == height && std::abs(current->fps - fps) < 0.000001 &&
      std::abs(current->pixelAspect - pixelAspect) < 0.000001 &&
      current->instance) {
    return *current;
  }

  clearPersistentOfxSession();
  gPersistentOfxSession = std::make_unique<PersistentOfxSession>();
  auto& session = *gPersistentOfxSession;
  session.identifier = identifier;
  session.context = context;
  session.directories = directories;
  session.width = width;
  session.height = height;
  session.fps = fps;
  session.pixelAspect = pixelAspect;

  try {
    session.host = std::make_unique<KinetixOfxHost>();
    session.imageEffectCache = std::make_unique<OFX::Host::ImageEffect::PluginCache>(*session.host);
    auto* globalCache = OFX::Host::PluginCache::getPluginCache();
    globalCache->setCacheVersion("KinetixOFXHost-0.3");
    for (const auto& directory : directories) globalCache->addFileToPath(directory, true);
    session.imageEffectCache->registerInCache(*globalCache);
    globalCache->scanPluginFiles();

    session.plugin = session.imageEffectCache->getPluginById(identifier);
    if (!session.plugin) {
      throw std::runtime_error("The requested OpenFX plug-in was not found in the selected directories.");
    }
    if (!session.plugin->getContext(context)) {
      throw std::runtime_error("The requested OpenFX plug-in does not expose the selected context: " + context);
    }

    session.instance.reset(session.plugin->createInstance(context, nullptr));
    if (!session.instance) {
      throw std::runtime_error("The OpenFX plug-in instance could not be created.");
    }
    const OfxStatus createStatus = session.instance->createInstanceAction();
    if (createStatus != kOfxStatOK && createStatus != kOfxStatReplyDefault) {
      throw std::runtime_error("The OpenFX create-instance action failed with status " + std::to_string(createStatus) + ".");
    }
    if (!session.instance->getClipPreferences()) {
      throw std::runtime_error("The OpenFX plug-in rejected the host's RGBA8 clip preferences.");
    }
  } catch (...) {
    clearPersistentOfxSession();
    throw;
  }

  return session;
}

double readNumberField(const std::string& line, const std::string& key, double fallback) {
  const std::regex expression("\"" + key + R"("\s*:\s*(-?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?))");
  std::smatch match;
  if (!std::regex_search(line, match, expression)) return fallback;
  try { return std::stod(match[1].str()); } catch (...) { return fallback; }
}

std::vector<std::string> readObjectArrayField(const std::string& line, const std::string& key) {
  std::vector<std::string> objects;
  const auto keyPosition = line.find("\"" + key + "\"");
  if (keyPosition == std::string::npos) return objects;
  const auto arrayStart = line.find('[', keyPosition);
  if (arrayStart == std::string::npos) return objects;
  bool inString = false;
  bool escaped = false;
  int objectDepth = 0;
  std::size_t objectStart = std::string::npos;
  for (std::size_t i = arrayStart + 1; i < line.size(); ++i) {
    const char ch = line[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch == '\\') escaped = true;
      else if (ch == '"') inString = false;
      continue;
    }
    if (ch == '"') inString = true;
    else if (ch == '{') {
      if (objectDepth++ == 0) objectStart = i;
    } else if (ch == '}') {
      if (objectDepth > 0 && --objectDepth == 0 && objectStart != std::string::npos) {
        objects.push_back(line.substr(objectStart, i - objectStart + 1));
        objectStart = std::string::npos;
      }
    } else if (ch == ']' && objectDepth == 0) {
      break;
    }
    if (objects.size() >= 64) break;
  }
  return objects;
}

std::map<std::string, std::vector<MyHost::NativeOfxInputFrame>> readInputFrames(
    const std::string& line,
    const std::vector<std::uint8_t>& defaultSource,
    int defaultWidth,
    int defaultHeight,
    double defaultPixelAspect,
    double defaultTime,
    bool includeDefaultSource) {
  std::map<std::string, std::vector<MyHost::NativeOfxInputFrame>> frames;
  const auto objects = readObjectArrayField(line, "inputFrames");
  const bool hasExplicitSource = std::any_of(objects.begin(), objects.end(), [](const std::string& object) {
    return readStringField(object, "clipName") == "Source";
  });
  if (includeDefaultSource && !defaultSource.empty() && !hasExplicitSource) {
    MyHost::NativeOfxInputFrame source;
    source.timeSeconds = defaultTime;
    source.width = defaultWidth;
    source.height = defaultHeight;
    source.pixelAspect = defaultPixelAspect;
    source.rgbaTopDown = defaultSource;
    frames["Source"].push_back(std::move(source));
  }

  std::size_t totalBytes = defaultSource.size();
  for (const auto& object : objects) {
    const std::string clipName = readStringField(object, "clipName");
    const std::string inputPath = readStringField(object, "inputPath");
    const int width = static_cast<int>(readNumberField(object, "width", 0));
    const int height = static_cast<int>(readNumberField(object, "height", 0));
    const double pixelAspect = readNumberField(object, "pixelAspect", defaultPixelAspect);
    const double timeSeconds = readNumberField(object, "timeSeconds", defaultTime);
    if (clipName.empty() || !std::regex_match(clipName, std::regex("[A-Za-z_][A-Za-z0-9_.:-]{0,127}"))) {
      throw std::runtime_error("An OFX temporal input frame has an invalid clip name.");
    }
    if (inputPath.empty() || width < 1 || height < 1 || width > 4096 || height > 4096 ||
        static_cast<std::uint64_t>(width) * static_cast<std::uint64_t>(height) > 16'777'216ULL ||
        !std::isfinite(timeSeconds) || timeSeconds < 0.0 ||
        !std::isfinite(pixelAspect) || pixelAspect < 0.25 || pixelAspect > 4.0) {
      throw std::runtime_error("An OFX temporal input frame has invalid dimensions, path or timing.");
    }
    const auto& current = frames[clipName];
    if (current.size() >= 16) {
      throw std::runtime_error("An OFX clip may provide at most 16 temporal source frames per render request.");
    }
    const std::size_t byteCount = static_cast<std::size_t>(width) * static_cast<std::size_t>(height) * 4;
    totalBytes += byteCount;
    if (totalBytes > 256ULL * 1024ULL * 1024ULL) {
      throw std::runtime_error("The combined OFX temporal input frames exceed the 256 MB request limit.");
    }
    std::ifstream inputFile(inputPath, std::ios::binary);
    if (!inputFile) throw std::runtime_error("Could not open named OFX input frame: " + clipName);
    MyHost::NativeOfxInputFrame frame;
    frame.timeSeconds = timeSeconds;
    frame.width = width;
    frame.height = height;
    frame.pixelAspect = pixelAspect;
    frame.rgbaTopDown.resize(byteCount);
    inputFile.read(reinterpret_cast<char*>(frame.rgbaTopDown.data()), static_cast<std::streamsize>(byteCount));
    if (inputFile.gcount() != static_cast<std::streamsize>(byteCount) ||
        inputFile.peek() != std::char_traits<char>::eof()) {
      throw std::runtime_error("Named OFX input frame has an unexpected byte length: " + clipName);
    }
    inputFile.close();
    frames[clipName].push_back(std::move(frame));
  }
  for (auto& entry : frames) {
    std::sort(entry.second.begin(), entry.second.end(),
      [](const auto& left, const auto& right) { return left.timeSeconds < right.timeSeconds; });
  }
  return frames;
}

std::map<std::string, std::vector<double>> readNumericParameters(const std::string& line) {
  std::map<std::string, std::vector<double>> values;
  const auto key = line.find("\"parameters\"");
  if (key == std::string::npos) return values;
  const auto open = line.find('{', key);
  if (open == std::string::npos) return values;
  std::size_t close = std::string::npos;
  int depth = 0;
  bool inString = false;
  bool escaped = false;
  for (std::size_t i = open; i < line.size(); ++i) {
    const char ch = line[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch == '\\') escaped = true;
      else if (ch == '"') inString = false;
      continue;
    }
    if (ch == '"') inString = true;
    else if (ch == '{') ++depth;
    else if (ch == '}' && --depth == 0) { close = i; break; }
  }
  if (close == std::string::npos) return values;
  const std::string object = line.substr(open + 1, close - open - 1);
  const std::regex field(R"("((?:\\.|[^"\\])*)"\s*:\s*(\[[^\]]*\]|true|false|-?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?))");
  const std::regex number(R"(-?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?)");
  for (std::sregex_iterator it(object.begin(), object.end(), field), end; it != end; ++it) {
    const std::string raw = (*it)[2].str();
    std::vector<double> components;
    if (raw == "true") components.push_back(1.0);
    else if (raw == "false") components.push_back(0.0);
    else if (!raw.empty() && raw.front() == '[') {
      for (std::sregex_iterator numberIt(raw.begin(), raw.end(), number), numberEnd;
           numberIt != numberEnd && components.size() < 4; ++numberIt) {
        try {
          const double value = std::stod((*numberIt)[0].str());
          if (std::isfinite(value)) components.push_back(value);
        } catch (...) {
          // Ignore an invalid component and retain the descriptor default.
        }
      }
    } else {
      try {
        const double value = std::stod(raw);
        if (std::isfinite(value)) components.push_back(value);
      } catch (...) {
        // Only numeric/boolean parameter values are forwarded by this host.
      }
    }
    if (!components.empty()) values[(*it)[1].str()] = std::move(components);
  }
  return values;
}

std::string renderPluginFrame(const std::string& requestLine) {
  const std::string pluginIdentifier = readStringField(requestLine, "identifier");
  const std::string inputPath = readStringField(requestLine, "inputPath");
  const std::string outputPath = readStringField(requestLine, "outputPath");
  std::string context = readStringField(requestLine, "context");
  if (context.empty()) context = kOfxImageEffectContextFilter;
  const int width = static_cast<int>(readNumberField(requestLine, "width", 0));
  const int height = static_cast<int>(readNumberField(requestLine, "height", 0));
  const double fps = readNumberField(requestLine, "fps", 30.0);
  const double timeSeconds = readNumberField(requestLine, "timeSeconds", 0.0);
  const double pixelAspect = readNumberField(requestLine, "pixelAspect", 1.0);
  const bool generator = context == kOfxImageEffectContextGenerator;
  const bool supportedContext =
    generator || context == kOfxImageEffectContextFilter ||
    context == kOfxImageEffectContextTransition ||
    context == kOfxImageEffectContextGeneral;

  if (pluginIdentifier.empty() || outputPath.empty() || !supportedContext) {
    throw std::runtime_error("plugin.render requires an identifier, outputPath and a supported OFX context.");
  }
  if (!generator && inputPath.empty()) {
    throw std::runtime_error("This OFX context requires an input frame. Generator context does not.");
  }
  if (width < 1 || height < 1 || width > 4096 || height > 4096 ||
      static_cast<std::uint64_t>(width) * static_cast<std::uint64_t>(height) > 16'777'216ULL) {
    throw std::runtime_error("The requested OFX RGBA8 frame dimensions are outside the supported range.");
  }
  if (!std::isfinite(fps) || fps < 1.0 || fps > 120.0 ||
      !std::isfinite(timeSeconds) || timeSeconds < 0.0 ||
      !std::isfinite(pixelAspect) || pixelAspect < 0.25 || pixelAspect > 4.0) {
    throw std::runtime_error("The OFX render time, frame rate or pixel aspect ratio is invalid.");
  }

  const std::size_t expectedBytes = static_cast<std::size_t>(width) * static_cast<std::size_t>(height) * 4;
  std::vector<std::uint8_t> inputBytes(expectedBytes, 0);
  if (!inputPath.empty()) {
    std::ifstream inputFile(inputPath, std::ios::binary);
    if (!inputFile) throw std::runtime_error("Could not open the OFX input RGBA8 frame.");
    inputFile.read(reinterpret_cast<char*>(inputBytes.data()), static_cast<std::streamsize>(expectedBytes));
    if (inputFile.gcount() != static_cast<std::streamsize>(expectedBytes) ||
        inputFile.peek() != std::char_traits<char>::eof()) {
      throw std::runtime_error("The OFX input frame file must contain exactly width × height × 4 bytes.");
    }
  }

  MyHost::gRenderFrameContext.width = width;
  MyHost::gRenderFrameContext.height = height;
  MyHost::gRenderFrameContext.fps = fps;
  MyHost::gRenderFrameContext.pixelAspect = pixelAspect;
  MyHost::gRenderFrameContext.inputRgbaTopDown = std::move(inputBytes);
  MyHost::gRenderFrameContext.parameterValues = readNumericParameters(requestLine);
  MyHost::gRenderFrameContext.context = context;
  MyHost::gRenderFrameContext.currentTime = timeSeconds;
  MyHost::gRenderFrameContext.inputFrames = readInputFrames(
    requestLine,
    MyHost::gRenderFrameContext.inputRgbaTopDown,
    width,
    height,
    pixelAspect,
    timeSeconds,
    !generator
  );

  const auto directories = readDirectories(requestLine);
  auto& session = ensurePersistentOfxSession(
    pluginIdentifier, context, directories, width, height, fps, pixelAspect
  );
  auto* instance = session.instance.get();
  if (!instance) throw std::runtime_error("The persistent native OFX instance is unavailable.");

  OfxPointD renderScale;
  renderScale.x = 1.0;
  renderScale.y = 1.0;
  OfxRectI renderWindow;
  renderWindow.x1 = 0;
  renderWindow.y1 = 0;
  renderWindow.x2 = width;
  renderWindow.y2 = height;
  OfxRectD roi;
  roi.x1 = 0.0;
  roi.y1 = 0.0;
  roi.x2 = width * pixelAspect;
  roi.y2 = height;

  const OfxTime frameEnd = timeSeconds + (1.0 / fps);
  const OfxStatus beginStatus = instance->beginRenderAction(
    timeSeconds, frameEnd, 1.0 / fps, false, renderScale, true, false
  );
  if (beginStatus != kOfxStatOK && beginStatus != kOfxStatReplyDefault) {
    throw std::runtime_error("The OpenFX begin-render action failed with status " + std::to_string(beginStatus) + ".");
  }

  std::map<OFX::Host::ImageEffect::ClipInstance*, OfxRectD> requestedRegions;
  const OfxStatus roiStatus = instance->getRegionOfInterestAction(timeSeconds, renderScale, roi, requestedRegions);
  if (roiStatus != kOfxStatOK && roiStatus != kOfxStatReplyDefault) {
    instance->endRenderAction(timeSeconds, frameEnd, 1.0 / fps, false, renderScale, true, false);
    throw std::runtime_error("The OpenFX region-of-interest action failed with status " + std::to_string(roiStatus) + ".");
  }

  // The output image object and plugin instance are reused; clear the previous
  // frame's output pixels before allowing the plug-in to render into it again.
  auto* outputClip = dynamic_cast<MyHost::MyClipInstance*>(instance->getClip(kOfxImageEffectOutputClipName));
  if (!outputClip) {
    instance->endRenderAction(timeSeconds, frameEnd, 1.0 / fps, false, renderScale, true, false);
    throw std::runtime_error("The native OFX instance has no output clip.");
  }
  outputClip->prepareForFrame();
  const OfxStatus renderStatus = instance->renderAction(
    timeSeconds, kOfxImageFieldNone, renderWindow, renderScale, true, false, false
  );
  if (renderStatus != kOfxStatOK) {
    instance->endRenderAction(timeSeconds, frameEnd, 1.0 / fps, false, renderScale, true, false);
    throw std::runtime_error("The OpenFX render action failed with status " + std::to_string(renderStatus) + ".");
  }

  auto* outputImage = outputClip->getOutputImage();
  if (!outputImage || !outputImage->data()) {
    instance->endRenderAction(timeSeconds, frameEnd, 1.0 / fps, false, renderScale, true, false);
    throw std::runtime_error("The OpenFX render action did not produce a valid RGBA8 output image.");
  }

  std::ofstream outputFile(outputPath, std::ios::binary | std::ios::trunc);
  if (!outputFile) {
    instance->endRenderAction(timeSeconds, frameEnd, 1.0 / fps, false, renderScale, true, false);
    throw std::runtime_error("Could not open the OFX output RGBA8 frame.");
  }
  const auto* outputBytes = reinterpret_cast<const std::uint8_t*>(outputImage->data());
  const std::size_t rowBytes = static_cast<std::size_t>(width) * 4;
  for (int y = height - 1; y >= 0; --y) {
    outputFile.write(
      reinterpret_cast<const char*>(outputBytes + static_cast<std::size_t>(y) * rowBytes),
      static_cast<std::streamsize>(rowBytes)
    );
  }
  outputFile.flush();
  if (!outputFile) {
    instance->endRenderAction(timeSeconds, frameEnd, 1.0 / fps, false, renderScale, true, false);
    throw std::runtime_error("The OpenFX output RGBA8 frame could not be written completely.");
  }
  outputFile.close();

  const OfxStatus endStatus = instance->endRenderAction(
    timeSeconds, frameEnd, 1.0 / fps, false, renderScale, true, false
  );
  if (endStatus != kOfxStatOK && endStatus != kOfxStatReplyDefault) {
    throw std::runtime_error("The OpenFX end-render action failed with status " + std::to_string(endStatus) + ".");
  }

  std::ostringstream result;
  result << "{\"rendered\":true,\"identifier\":\"" << jsonEscape(pluginIdentifier)
         << "\",\"width\":" << width
         << ",\"height\":" << height
         << ",\"format\":\"RGBA8\",\"context\":\"" << jsonEscape(context)
         << "\",\"timeSeconds\":" << timeSeconds
         << ",\"instanceReused\":true}";
  return result.str();
}

std::string handshakeJson() {
#if defined(__x86_64__) || defined(_M_X64)
  const char* architecture = "x64";
#elif defined(__aarch64__) || defined(_M_ARM64)
  const char* architecture = "arm64";
#elif defined(__i386__) || defined(_M_IX86)
  const char* architecture = "x86";
#else
  const char* architecture = "unknown";
#endif
  std::ostringstream result;
  result << "{\"protocolVersion\":1,\"hostName\":\"Kinetix OFX Host\","
         << "\"hostBuild\":\"0.1.0\",\"platform\":\"" << kPlatform
         << "\",\"architecture\":\"" << architecture
         << "\",\"openFxApiVersions\":[\"1.4\",\"1.5\"],"
         << "\"controlTransport\":\"jsonl-stdio\","
         << "\"imageTransport\":\"named-shared-memory\","
         << "\"capabilities\":{\"pixelFormats\":[\"RGBA8\"],"
         << "\"contexts\":[\"generator\",\"filter\",\"general\",\"transition\"],"
         << "\"tiles\":false,\"multiResolution\":false,\"temporalAccess\":false,"
         << "\"multithreadedRender\":false,\"gpuRender\":false}}";
  return result.str();
}

std::string scanPlugins(const std::vector<std::string>& directories) {
  clearPersistentOfxSession();
  KinetixOfxHost host;
  auto* globalCache = OFX::Host::PluginCache::getPluginCache();
  globalCache->setCacheVersion("KinetixOFXHost-0.1");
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
           << "\"parametersByContext\":{";
    bool firstContextParameters = true;
    auto writeParameterArray = [&](const OFX::Host::ImageEffect::Descriptor& parameterDescriptor) {
      result << '[';
      bool firstParameter = true;
      for (auto* parameter : parameterDescriptor.getParamList()) {
        if (!parameter) continue;
        const std::string parameterType = parameter->getType();
        const bool isDouble = parameterType == kOfxParamTypeDouble ||
                              parameterType == kOfxParamTypeDouble2D ||
                              parameterType == kOfxParamTypeRGB ||
                              parameterType == kOfxParamTypeRGBA;
        const bool isInteger = parameterType == kOfxParamTypeInteger ||
                               parameterType == kOfxParamTypeInteger2D ||
                               parameterType == kOfxParamTypeBoolean ||
                               parameterType == kOfxParamTypeChoice;
        if (!isDouble && !isInteger) continue;
        const auto& properties = parameter->getProperties();
        int dimension = 1;
        try { dimension = std::max(1, std::min(4, properties.getDimension(kOfxParamPropDefault))); }
        catch (...) { dimension = 1; }
        if (parameterType == kOfxParamTypeRGB) dimension = 3;
        if (parameterType == kOfxParamTypeRGBA) dimension = 4;
        if (parameterType == kOfxParamTypeDouble2D || parameterType == kOfxParamTypeInteger2D) dimension = 2;
        double minimum = parameterType == kOfxParamTypeBoolean ? 0.0 : -1000000.0;
        double maximum = parameterType == kOfxParamTypeBoolean ? 1.0 : 1000000.0;
        try {
          minimum = isDouble
            ? properties.getDoubleProperty(kOfxParamPropMin, 0)
            : static_cast<double>(properties.getIntProperty(kOfxParamPropMin, 0));
        } catch (...) { /* Optional bound. */ }
        try {
          maximum = isDouble
            ? properties.getDoubleProperty(kOfxParamPropMax, 0)
            : static_cast<double>(properties.getIntProperty(kOfxParamPropMax, 0));
        } catch (...) { /* Optional bound. */ }
        if (!std::isfinite(minimum)) minimum = -1000000.0;
        if (!std::isfinite(maximum) || maximum < minimum) maximum = minimum + 1000000.0;
        std::vector<double> defaults;
        defaults.reserve(static_cast<std::size_t>(dimension));
        for (int component = 0; component < dimension; ++component) {
          double value = 0.0;
          try {
            value = isDouble
              ? properties.getDoubleProperty(kOfxParamPropDefault, component)
              : static_cast<double>(properties.getIntProperty(kOfxParamPropDefault, component));
          } catch (...) { /* Missing optional components retain zero. */ }
          if (!std::isfinite(value)) value = 0.0;
          defaults.push_back(value);
        }
        if (!firstParameter) result << ',';
        firstParameter = false;
        result << "{\"id\":\"" << jsonEscape(parameter->getName())
               << "\",\"label\":\"" << jsonEscape(parameter->getLabel())
               << "\",\"type\":\"" << jsonEscape(parameterType)
               << "\",\"dimension\":" << dimension
               << ",\"defaultValue\":" << defaults.front()
               << ",\"defaultValues\":[";
        for (std::size_t component = 0; component < defaults.size(); ++component) {
          if (component) result << ',';
          result << defaults[component];
        }
        result << "],\"min\":" << minimum
               << ",\"max\":" << maximum
               << ",\"step\":" << (isDouble ? 0.1 : 1.0) << "}";
      }
      result << ']';
    };
    for (const auto& context : plugin->getContexts()) {
      auto* contextDescriptor = plugin->getContext(context);
      if (!contextDescriptor) continue;
      if (!firstContextParameters) result << ',';
      firstContextParameters = false;
      result << '"' << jsonEscape(context) << "\":";
      writeParameterArray(*contextDescriptor);
    }
    result << "},\"parameters\":";
    auto* defaultParameterDescriptor = plugin->getContext(kOfxImageEffectContextFilter);
    if (!defaultParameterDescriptor && !plugin->getContexts().empty()) {
      defaultParameterDescriptor = plugin->getContext(*plugin->getContexts().begin());
    }
    writeParameterArray(defaultParameterDescriptor ? *defaultParameterDescriptor : descriptor);
  result << "],\"contexts\":[";
    bool firstContext = true;
    for (const auto& context : plugin->getContexts()) {
      if (!firstContext) result << ',';
      firstContext = false;
      result << '"' << jsonEscape(context) << '"';
    }
    result << "],\"pixelFormats\":[\"RGBA8\"],\"trustedByUser\":false}";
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
        sendSuccess(id, "{\"shutdown\":true}");
        return 0;
      } else {
        sendError(id, "METHOD_NOT_SUPPORTED",
                  "This helper supports host.handshake, plugin.scan, plugin.render and host.shutdown. plugin.render currently accepts Filter-context RGBA8 frames.");
      }
    } catch (const std::exception& error) {
      sendError(id, "OFX_HOST_ERROR", error.what());
    } catch (...) {
      sendError(id, "OFX_HOST_UNKNOWN", "An unknown native OpenFX host error occurred.");
    }
  }
  clearPersistentOfxSession();
  return 0;
}
