#ifdef _WIN32
  #define OFX_EXPORT extern "C" __declspec(dllexport)
#else
  #define OFX_EXPORT extern "C" __attribute__((visibility("default")))
#endif

struct OfxHost;
using OfxStatus = int;
using OfxPropertySetHandle = void*;
using OfxPluginEntryPoint = OfxStatus (*)(const char*, const void*, OfxPropertySetHandle, OfxPropertySetHandle);
struct OfxPlugin {
  const char* pluginApi;
  int apiVersion;
  const char* pluginIdentifier;
  unsigned int pluginVersionMajor;
  unsigned int pluginVersionMinor;
  void (*setHost)(OfxHost*);
  OfxPluginEntryPoint mainEntry;
};

static OfxPlugin fixturePlugin = {
  "OfxImageEffectPluginAPI",
  1,
  "org.ntech.kinetix.ofx.scanner-fixture",
  1,
  0,
  nullptr,
  nullptr,
};

OFX_EXPORT int OfxGetNumberOfPlugins() {
  return 1;
}

OFX_EXPORT OfxPlugin* OfxGetPlugin(int index) {
  return index == 0 ? &fixturePlugin : nullptr;
}
