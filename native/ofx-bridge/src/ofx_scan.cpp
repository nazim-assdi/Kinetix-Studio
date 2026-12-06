#include <algorithm>
#include <cctype>
#include <filesystem>
#include <iostream>
#include <string>
#include <vector>
#include <system_error>

#ifdef _WIN32
  #define NOMINMAX
  #define WIN32_LEAN_AND_MEAN
  #include <windows.h>
#else
  #include <dlfcn.h>
#endif

namespace fs = std::filesystem;

struct OfxHost;
using OfxStatus = int;
using OfxPropertySetHandle = void*;
using OfxPluginEntryPoint = OfxStatus (*)(const char*, const void*, OfxPropertySetHandle, OfxPropertySetHandle);
struct OfxHost {
  OfxPropertySetHandle host;
  const void* (*fetchSuite)(OfxPropertySetHandle, const char*, int);
};
struct OfxPlugin {
  const char* pluginApi;
  int apiVersion;
  const char* pluginIdentifier;
  unsigned int pluginVersionMajor;
  unsigned int pluginVersionMinor;
  void (*setHost)(OfxHost*);
  OfxPluginEntryPoint mainEntry;
};
using GetNumberOfPlugins = int (*)();
using GetPlugin = OfxPlugin* (*)(int);

static std::string jsonEscape(const std::string& value) {
  std::string out;
  out.reserve(value.size() + 8);
  for (unsigned char ch : value) {
    switch (ch) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\b': out += "\\b"; break;
      case '\f': out += "\\f"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (ch < 0x20) out += '?';
        else out += static_cast<char>(ch);
    }
  }
  return out;
}

static std::string safeText(const char* value, std::size_t limit = 1024) {
  if (!value) return {};
  std::string out;
  for (std::size_t i = 0; i < limit && value[i] != '\0'; ++i) out += value[i];
  return out;
}

static bool isCandidate(const fs::path& file) {
  std::string ext = file.extension().string();
  std::transform(ext.begin(), ext.end(), ext.begin(),
    [](unsigned char ch) { return static_cast<char>(std::tolower(ch)); });
  return ext == ".ofx" || ext == ".dll" || ext == ".so" || ext == ".dylib";
}

struct Module {
#ifdef _WIN32
  HMODULE handle = nullptr;
#else
  void* handle = nullptr;
#endif
  std::string error;
  explicit Module(const fs::path& path) {
#ifdef _WIN32
    handle = LoadLibraryExW(path.wstring().c_str(), nullptr, LOAD_WITH_ALTERED_SEARCH_PATH);
    if (!handle) error = "LoadLibraryExW failed (Win32 error " + std::to_string(GetLastError()) + ")";
#else
    handle = dlopen(path.c_str(), RTLD_NOW | RTLD_LOCAL);
    if (!handle) {
      const char* message = dlerror();
      error = message ? message : "dlopen failed";
    }
#endif
  }
  ~Module() {
    if (!handle) return;
#ifdef _WIN32
    FreeLibrary(handle);
#else
    dlclose(handle);
#endif
  }
  template <typename T> T symbol(const char* name) const {
    if (!handle) return nullptr;
#ifdef _WIN32
    return reinterpret_cast<T>(GetProcAddress(handle, name));
#else
    dlerror();
    return reinterpret_cast<T>(dlsym(handle, name));
#endif
  }
};

int main(int argc, char** argv) {
#ifdef _WIN32
  SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOOPENFILEERRORBOX | SEM_NOGPFAULTERRORBOX);
#endif
  if (argc != 2) {
    std::cerr << "Usage: kinetix-ofx-scan <plugin-directory>\\n";
    return 2;
  }
  const fs::path root = fs::u8path(argv[1]);
  std::error_code ec;
  if (!fs::exists(root, ec) || !fs::is_directory(root, ec)) {
    std::cerr << "Selected path is not a readable directory.\\n";
    return 2;
  }

  std::vector<fs::path> candidates;
  fs::recursive_directory_iterator iterator(root, fs::directory_options::skip_permission_denied, ec);
  const fs::recursive_directory_iterator end;
  while (iterator != end) {
    if (ec) { ec.clear(); iterator.increment(ec); continue; }
    if (iterator.depth() > 8) iterator.disable_recursion_pending();
    if (iterator->is_regular_file(ec) && isCandidate(iterator->path())) {
      candidates.push_back(iterator->path());
      if (candidates.size() >= 2048) break;
    }
    iterator.increment(ec);
  }
  std::sort(candidates.begin(), candidates.end());

  std::cout << "{\\"scanOnly\\":true,\\"plugins\\":[";
  bool firstPlugin = true;
  std::vector<std::string> errors;
  for (const auto& file : candidates) {
    Module module(file);
    if (!module.handle) {
      errors.push_back(file.string() + ": " + module.error);
      continue;
    }
    const auto getCount = module.symbol<GetNumberOfPlugins>("OfxGetNumberOfPlugins");
    const auto getPlugin = module.symbol<GetPlugin>("OfxGetPlugin");
    if (!getCount || !getPlugin) continue;

    int count = 0;
    try { count = getCount(); } catch (...) {
      errors.push_back(file.string() + ": plugin enumeration threw an exception");
      continue;
    }
    if (count < 0 || count > 256) {
      errors.push_back(file.string() + ": reported an invalid plug-in count");
      continue;
    }
    for (int index = 0; index < count; ++index) {
      OfxPlugin* plugin = nullptr;
      try { plugin = getPlugin(index); } catch (...) { plugin = nullptr; }
      if (!plugin) continue;
      const std::string api = safeText(plugin->pluginApi);
      const std::string identifier = safeText(plugin->pluginIdentifier);
      if (api.empty() || identifier.empty()) continue;
      if (!firstPlugin) std::cout << ',';
      firstPlugin = false;
      std::cout << "{\\"library\\":\\"" << jsonEscape(file.string())
                << "\\",\\"api\\":\\"" << jsonEscape(api)
                << "\\",\\"identifier\\":\\"" << jsonEscape(identifier)
                << "\\",\\"apiVersion\\":" << plugin->apiVersion
                << ",\\"versionMajor\\":" << plugin->pluginVersionMajor
                << ",\\"versionMinor\\":" << plugin->pluginVersionMinor << "}";
    }
  }
  std::cout << "],\\"errors\\":[";
  for (std::size_t i = 0; i < errors.size() && i < 64; ++i) {
    if (i) std::cout << ',';
    std::cout << "\\\"" << jsonEscape(errors[i]) << "\\\"";
  }
  std::cout << "],\\"candidateCount\\":" << candidates.size()
            << ",\\"warning\\":\\"Binary enumeration only. The worker intentionally does not call OfxPlugin::setHost or mainEntry; no effect can be instantiated or rendered. Loading a native binary can execute its module initializer with the current user's permissions.\\"}\\n";
  return 0;
}
