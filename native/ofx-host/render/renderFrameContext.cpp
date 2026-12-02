#include "renderFrameContext.h"

#include <algorithm>
#include <cmath>

namespace MyHost {
RenderFrameContext gRenderFrameContext;

bool RenderFrameContext::sampleInputFrame(
    const std::string& clipName, double timeSeconds, TimedInputFrame& output) const {
  const auto found = clipInputs.find(clipName);
  if (found == clipInputs.end() || found->second.empty() || !std::isfinite(timeSeconds)) return false;
  const auto& frames = found->second;
  const auto upper = std::lower_bound(
    frames.begin(), frames.end(), timeSeconds,
    [](const TimedInputFrame& frame, double time) { return frame.timeSeconds < time; }
  );
  if (upper != frames.end() && std::abs(upper->timeSeconds - timeSeconds) <= 1e-6) {
    output = *upper;
    return true;
  }
  if (upper == frames.begin()) {
    if (std::abs(upper->timeSeconds - timeSeconds) > 0.5 / std::max(1.0, fps)) return false;
    output = *upper;
    return true;
  }
  if (upper == frames.end()) {
    const auto& last = frames.back();
    if (std::abs(timeSeconds - last.timeSeconds) > 0.5 / std::max(1.0, fps)) return false;
    output = last;
    return true;
  }

  const auto& before = *(upper - 1);
  const auto& after = *upper;
  if (before.rgbaTopDown.size() != after.rgbaTopDown.size() ||
      before.rgbaTopDown.empty() || after.timeSeconds <= before.timeSeconds) return false;

  const double amount = std::max(0.0, std::min(
    1.0, (timeSeconds - before.timeSeconds) / (after.timeSeconds - before.timeSeconds)
  ));
  output.timeSeconds = timeSeconds;
  output.rgbaTopDown.resize(before.rgbaTopDown.size());
  for (std::size_t index = 0; index < output.rgbaTopDown.size(); ++index) {
    const double a = before.rgbaTopDown[index];
    const double b = after.rgbaTopDown[index];
    output.rgbaTopDown[index] = static_cast<std::uint8_t>(
      std::max(0.0, std::min(255.0, std::round(a + (b - a) * amount)))
    );
  }
  return true;
}

bool RenderFrameContext::hasConnectedInput(const std::string& clipName) const {
  const auto found = clipInputs.find(clipName);
  return found != clipInputs.end() && !found->second.empty();
}
}
