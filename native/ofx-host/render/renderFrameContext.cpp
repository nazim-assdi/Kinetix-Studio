#include "renderFrameContext.h"

#include <algorithm>
#include <cmath>

namespace MyHost {
RenderFrameContext gRenderFrameContext;

const TimedInputFrame* RenderFrameContext::findInputFrame(
    const std::string& clipName, double timeSeconds) const {
  const auto found = clipInputs.find(clipName);
  if (found == clipInputs.end() || found->second.empty() || !std::isfinite(timeSeconds)) return nullptr;
  const auto& frames = found->second;
  const auto exact = std::find_if(frames.begin(), frames.end(), [timeSeconds](const TimedInputFrame& frame) {
    return std::abs(frame.timeSeconds - timeSeconds) <= 1e-6;
  });
  if (exact != frames.end()) return &*exact;
  // Discrete inputs only serve frames that the editor explicitly supplied.
  // Never silently substitute an unrelated frame for an unavailable time.
  return nullptr;
}

bool RenderFrameContext::hasConnectedInput(const std::string& clipName) const {
  const auto found = clipInputs.find(clipName);
  return found != clipInputs.end() && !found->second.empty();
}
}
