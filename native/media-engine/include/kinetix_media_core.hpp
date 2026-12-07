#pragma once
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <mutex>
#include <vector>
namespace kinetix::media {
struct FramePlan {
 std::uint32_t width=0,height=0,fpsNumerator=0,fpsDenominator=1;
 std::uint64_t durationMicroseconds=0,frameCount=0,timeBaseNumerator=1,timeBaseDenominator=30;
 std::uint32_t audioSampleRate=48000;
 std::uint64_t audioSampleFrames=0,rgbaFrameBytes=0;
 std::uint32_t recommendedQueueFrames=1;
};
FramePlan makeFramePlan(std::uint32_t,std::uint32_t,std::uint32_t,std::uint32_t,std::uint64_t);
double frameTimeSeconds(const FramePlan&,std::uint64_t);
struct FramePacket { std::uint64_t pts=0; std::vector<std::uint8_t> rgba; };
class BoundedFrameQueue {
public:
 explicit BoundedFrameQueue(std::size_t);
 BoundedFrameQueue(const BoundedFrameQueue&)=delete;
 BoundedFrameQueue& operator=(const BoundedFrameQueue&)=delete;
 bool push(FramePacket);
 bool pop(FramePacket&);
 void close();
 std::size_t queuedBytes() const;
private:
 const std::size_t maxBytes_;
 mutable std::mutex mutex_;
 std::condition_variable readable_,writable_;
 std::deque<FramePacket> frames_;
 std::size_t queuedBytes_=0;
 bool closed_=false;
};
}
