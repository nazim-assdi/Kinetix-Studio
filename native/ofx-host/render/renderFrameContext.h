#ifndef KINETIX_RENDER_FRAME_CONTEXT_H
#define KINETIX_RENDER_FRAME_CONTEXT_H

#include <cstdint>
#include <map>
#include <string>
#include <vector>

namespace MyHost {
struct TimedInputFrame {
  double timeSeconds = 0.0;
  std::vector<std::uint8_t> rgbaTopDown;
};

struct RenderFrameContext {
  int width = 1;
  int height = 1;
  double fps = 30.0;
  double pixelAspect = 1.0;
  double renderTimeSeconds = 0.0;
  std::string context = "filter";
  std::string pixelFormat = "RGBA8";
  bool useGpu = false;
  std::vector<std::uint8_t> inputRgbaTopDown; // legacy Filter input
  std::map<std::string, std::vector<TimedInputFrame>> clipInputs;
  std::map<std::string, double> numericParameters;
  std::map<std::string, bool> booleanParameters;

  bool sampleInputFrame(const std::string& clipName, double timeSeconds, TimedInputFrame& output) const;
  bool hasConnectedInput(const std::string& clipName) const;
};
extern RenderFrameContext gRenderFrameContext;
}

#endif
