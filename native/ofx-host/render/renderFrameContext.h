#pragma once

#include <cstdint>
#include <vector>
#include <map>
#include <string>

namespace MyHost {
struct NativeOfxInputFrame {
  double timeSeconds = 0.0;
  int width = 1;
  int height = 1;
  double pixelAspect = 1.0;
  std::vector<std::uint8_t> rgbaTopDown;
};

struct RenderFrameContext {
  int width = 1;
  int height = 1;
  double fps = 30.0;
  double pixelAspect = 1.0;
  std::vector<std::uint8_t> inputRgbaTopDown;
  std::map<std::string, std::vector<double>> parameterValues;
  /** Named OFX clip connections, each containing source frames for temporal requests. */
  std::map<std::string, std::vector<NativeOfxInputFrame>> inputFrames;
  std::string context;
  double currentTime = 0.0;
};
extern RenderFrameContext gRenderFrameContext;
}
