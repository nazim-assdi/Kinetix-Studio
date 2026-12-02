#pragma once

#include <cstdint>
#include <vector>
#include <map>
#include <string>

namespace MyHost {
struct RenderFrameContext {
  int width = 1;
  int height = 1;
  double fps = 30.0;
  double pixelAspect = 1.0;
  std::vector<std::uint8_t> inputRgbaTopDown;
  std::map<std::string, std::vector<double>> parameterValues;
};
extern RenderFrameContext gRenderFrameContext;
}
