#pragma once

#include <cstdint>
#include <vector>

namespace MyHost {
struct RenderFrameContext {
  int width = 1;
  int height = 1;
  double fps = 30.0;
  double pixelAspect = 1.0;
  std::vector<std::uint8_t> inputRgbaTopDown;
};
extern RenderFrameContext gRenderFrameContext;
}
