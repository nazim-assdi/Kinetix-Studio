#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include "kinetix_gpu_bridge.h"
#include "kinetix_openfx_host.h"

#include <d3d11.h>
#include <dxgi1_2.h>
#include <wrl/client.h>

#include <iostream>
#include <algorithm>
#include <cctype>
#include <string>
#include <vector>
#include <cwchar>

using Microsoft::WRL::ComPtr;

static std::string ToUtf8(const wchar_t* value) {
  if (!value) return {};
  const int size = WideCharToMultiByte(CP_UTF8, 0, value, -1, nullptr, 0, nullptr, nullptr);
  if (size <= 1) return {};
  std::string output(static_cast<size_t>(size), '\0');
  WideCharToMultiByte(CP_UTF8, 0, value, -1, output.data(), size, nullptr, nullptr);
  output.resize(static_cast<size_t>(size - 1));
  return output;
}

static const char* FeatureLevelName(D3D_FEATURE_LEVEL level) {
  switch (level) {
    case D3D_FEATURE_LEVEL_12_1: return "12_1";
    case D3D_FEATURE_LEVEL_12_0: return "12_0";
    case D3D_FEATURE_LEVEL_11_1: return "11_1";
    case D3D_FEATURE_LEVEL_11_0: return "11_0";
    case D3D_FEATURE_LEVEL_10_1: return "10_1";
    case D3D_FEATURE_LEVEL_10_0: return "10_0";
    default: return "unknown";
  }
}

static bool IsSoftwareAdapter(const std::string& name, unsigned int vendorId, bool driverIsWarp) {
  if (driverIsWarp || vendorId == 5140u) return true; // Microsoft Basic Render / WARP vendor ID.
  std::string normalized = name;
  std::transform(normalized.begin(), normalized.end(), normalized.begin(),
    [](unsigned char ch) { return static_cast<char>(std::tolower(ch)); });
  return normalized.find("microsoft basic render") != std::string::npos ||
    normalized.find("microsoft warp") != std::string::npos ||
    normalized.find("software adapter") != std::string::npos;
}

static int Probe() {
  ComPtr<ID3D11Device> device;
  D3D_FEATURE_LEVEL feature{};
  D3D_DRIVER_TYPE driver = D3D_DRIVER_TYPE_HARDWARE;
  const D3D_FEATURE_LEVEL levels[] = {
    D3D_FEATURE_LEVEL_12_1,
    D3D_FEATURE_LEVEL_12_0,
    D3D_FEATURE_LEVEL_11_1,
    D3D_FEATURE_LEVEL_11_0
  };

  HRESULT hr = D3D11CreateDevice(
    nullptr, driver, nullptr, D3D11_CREATE_DEVICE_BGRA_SUPPORT,
    levels, ARRAYSIZE(levels), D3D11_SDK_VERSION,
    &device, &feature, nullptr
  );
  if (FAILED(hr)) {
    driver = D3D_DRIVER_TYPE_WARP;
    hr = D3D11CreateDevice(
      nullptr, driver, nullptr, D3D11_CREATE_DEVICE_BGRA_SUPPORT,
      levels, ARRAYSIZE(levels), D3D11_SDK_VERSION,
      &device, &feature, nullptr
    );
  }
  if (FAILED(hr) || !device) {
    std::cout << "{\"available\":false,\"error\":\"D3D11 device creation failed\"}\n";
    return 2;
  }

  ComPtr<IDXGIDevice> dxgiDevice;
  ComPtr<IDXGIAdapter> adapter;
  ComPtr<IDXGIAdapter1> adapter1;
  DXGI_ADAPTER_DESC1 desc{};
  std::string adapterName = "Microsoft WARP";
  unsigned int vendorId = 0;
  bool softwareAdapter = driver == D3D_DRIVER_TYPE_WARP;
  if (SUCCEEDED(device.As(&dxgiDevice)) &&
      SUCCEEDED(dxgiDevice->GetAdapter(&adapter)) &&
      SUCCEEDED(adapter.As(&adapter1)) &&
      SUCCEEDED(adapter1->GetDesc1(&desc))) {
    adapterName = ToUtf8(desc.Description);
    vendorId = desc.VendorId;
    softwareAdapter = softwareAdapter || (desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE) != 0 ||
      IsSoftwareAdapter(adapterName, vendorId, false);
  }

  std::cout
    << "{\"available\":true,"
    << "\"adapter\":\"" << adapterName << "\","
    << "\"vendorId\":" << vendorId << ","
    << "\"featureLevel\":\"" << FeatureLevelName(feature) << "\","
    << "\"driver\":\"" << (softwareAdapter ? "software" : "hardware") << "\","
    << "\"hardwareAcceleration\":" << (softwareAdapter ? "false" : "true") << ","
    << "\"sharedTextureBridge\":true,"
    << "\"openGlInterop\":\"WGL_NV_DX_interop runtime check required\""
    << "}\n";
  return 0;
}

static bool HasHardwareD3D11Adapter() {
  ComPtr<ID3D11Device> device;
  D3D_FEATURE_LEVEL feature{};
  const D3D_FEATURE_LEVEL levels[] = {
    D3D_FEATURE_LEVEL_12_1, D3D_FEATURE_LEVEL_12_0,
    D3D_FEATURE_LEVEL_11_1, D3D_FEATURE_LEVEL_11_0
  };
  HRESULT hr = D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr,
    D3D11_CREATE_DEVICE_BGRA_SUPPORT, levels, ARRAYSIZE(levels),
    D3D11_SDK_VERSION, &device, &feature, nullptr);
  if (FAILED(hr) || !device) return false;

  ComPtr<IDXGIDevice> dxgiDevice;
  ComPtr<IDXGIAdapter> adapter;
  ComPtr<IDXGIAdapter1> adapter1;
  DXGI_ADAPTER_DESC1 desc{};
  if (FAILED(device.As(&dxgiDevice)) ||
      FAILED(dxgiDevice->GetAdapter(&adapter)) ||
      FAILED(adapter.As(&adapter1)) ||
      FAILED(adapter1->GetDesc1(&desc))) return false;
  const std::string name = ToUtf8(desc.Description);
  return (desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE) == 0 &&
    !IsSoftwareAdapter(name, desc.VendorId, false);
}

static int SelfTest() {
  uint64_t sharedHandle = 0;
  KinetixGpuSurface* surface = KinetixGpuCreateSharedSurface(64, 64, &sharedHandle);
  if (!surface || sharedHandle == 0) {
    if (surface) KinetixGpuReleaseSharedSurface(surface);
    if (!HasHardwareD3D11Adapter()) {
      std::cout << "{\"ok\":true,\"sharedTexture\":false,\"skipped\":true,"
                   "\"reason\":\"The CI runner exposes only a software D3D11 adapter; "
                   "NT shared-texture validation requires a compatible hardware driver.\"}\n";
      return 0;
    }
    std::cout << "{\"ok\":false,\"stage\":\"shared-texture-create\","
                 "\"reason\":\"A hardware D3D11 adapter is present but could not create an NT shared texture.\"}\n";
    return 3;
  }

  auto* nativeDevice = static_cast<ID3D11Device*>(KinetixGpuGetD3D11Device(surface));
  auto* nativeTexture = static_cast<ID3D11Texture2D*>(KinetixGpuGetD3D11Texture2D(surface));
  ComPtr<ID3D11Device> textureDevice;
  if (nativeTexture) nativeTexture->GetDevice(&textureDevice);
  if (!nativeDevice || !nativeTexture || textureDevice.Get() != nativeDevice) {
    KinetixGpuReleaseSharedSurface(surface);
    std::cout << "{\"ok\":false,\"stage\":\"d3d11-resource-device-identity\"}\n";
    return 4;
  }

  // Repeated frame allocations must reuse the helper process's D3D11 device.
  for (unsigned int index = 0; index < 8; ++index) {
    uint64_t repeatedHandle = 0;
    KinetixGpuSurface* repeatedSurface = KinetixGpuCreateSharedSurface(64, 64, &repeatedHandle);
    if (!repeatedSurface || repeatedHandle == 0 ||
        KinetixGpuGetD3D11Device(repeatedSurface) != nativeDevice) {
      if (repeatedSurface) KinetixGpuReleaseSharedSurface(repeatedSurface);
      KinetixGpuReleaseSharedSurface(surface);
      std::cout << "{\\"ok\\":false,\\"stage\\":\\"persistent-d3d11-device-identity\\"}\\n";
      return 6;
    }
    KinetixGpuReleaseSharedSurface(repeatedSurface);
  }

  uint64_t sameDeviceHandle = 0;
  KinetixGpuSurface* importedSurface = KinetixGpuCreateSharedSurfaceOnD3D11Device(
    nativeDevice, 64, 64, &sameDeviceHandle
  );
  if (!importedSurface || sameDeviceHandle == 0 ||
      KinetixGpuGetD3D11Device(importedSurface) != nativeDevice) {
    if (importedSurface) KinetixGpuReleaseSharedSurface(importedSurface);
    KinetixGpuReleaseSharedSurface(surface);
    std::cout << "{\"ok\":false,\"stage\":\"same-device-shared-texture-create\"}\n";
    return 5;
  }

  KinetixGpuReleaseSharedSurface(importedSurface);
  KinetixGpuReleaseSharedSurface(surface);
  std::cout << "{\"ok\":true,\"sharedTexture\":true,\"sameD3D11Device\":true}\n";
  return 0;
}

int wmain(int argc, wchar_t** argv) {
  if (argc > 1 && std::wstring(argv[1]) == L"--self-test") return SelfTest();
  if (argc > 1 && std::wstring(argv[1]) == L"--ofx-service") {
    if (argc < 3) return 8;
    wchar_t* end = nullptr;
    const unsigned long parentPid = std::wcstoul(argv[2], &end, 10);
    if (!end || *end != L'\0' || parentPid == 0 || parentPid > 0xFFFFFFFFUL) return 9;
    return kinetix::openfx::RunPersistentService(static_cast<uint32_t>(parentPid));
  }
  if (argc > 1 && std::wstring(argv[1]) == L"--ofx-scan") {
    std::wstring path = argc > 2 ? argv[2] : L"";
    if (path.empty()) {
      if (const wchar_t* env = _wgetenv(L"OFX_PLUGIN_PATH")) path = env;
    }
    return kinetix::openfx::ScanAndDescribe(path);
  }
  return Probe();
}
