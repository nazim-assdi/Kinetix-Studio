#include <cstdio>
#include <cstdarg>
#include <cstdlib>
#include <iostream>
#include <regex>
#include <sstream>
#include <string>
#include <vector>

#include "ofxCore.h"
#include "ofxImageEffect.h"
#include "ofxhHost.h"
#include "ofxhImageEffect.h"
#include "ofxhPluginCache.h"
#include "ofxhImageEffectAPI.h"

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
    _properties.setIntProperty(kOfxImageEffectHostPropIsBackground, 0);
    _properties.setIntProperty(kOfxImageEffectPropSupportsOverlays, 0);
    _properties.setIntProperty(kOfxImageEffectPropSupportsMultiResolution, 0);
    _properties.setIntProperty(kOfxImageEffectPropSupportsTiles, 0);
    _properties.setIntProperty(kOfxImageEffectPropTemporalClipAccess, 0);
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
    _properties.setStringProperty(kOfxPropName, "KinetixOFXHost");
    _properties.setStringProperty(kOfxPropLabel, "Kinetix OFX Host");
    _properties.setIntProperty(kOfxPropVersion, 1, 0);
    _properties.setIntProperty(kOfxPropVersion, 0, 1);
    _properties.setStringProperty(kOfxPropVersionLabel, "0.1.0");
  }

  OFX::Host::ImageEffect::Instance* newInstance(
      void*,
      OFX::Host::ImageEffect::ImageEffectPlugin*,
      OFX::Host::ImageEffect::Descriptor&,
      const std::string&) override {
    // This milestone loads binaries and runs OFX load/describe/describe-in-context
    // through the SDK suites. Real image instances need Kinetix frame-buffer wiring.
    return nullptr;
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
           << "\"contexts\":[";
    bool firstContext = true;
    for (const auto& context : plugin->getContexts()) {
      if (!firstContext) result << ',';
      firstContext = false;
      result << '"' << jsonEscape(context) << '"';
    }
    result << "],\"pixelFormats\":[\"RGBA8\"],\"trustedByUser\":false}";
  }
  result << "]}";
  return result.str();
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
      } else if (method == "host.shutdown") {
        sendSuccess(id, "{\"shutdown\":true}");
        return 0;
      } else {
        sendError(id, "METHOD_NOT_SUPPORTED",
                  "This helper currently supports host.handshake, plugin.scan and host.shutdown. Interactive OFX effect rendering is not yet enabled.");
      }
    } catch (const std::exception& error) {
      sendError(id, "OFX_HOST_ERROR", error.what());
    } catch (...) {
      sendError(id, "OFX_HOST_UNKNOWN", "An unknown native OpenFX host error occurred.");
    }
  }
  return 0;
}
