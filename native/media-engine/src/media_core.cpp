#include "kinetix_media_core.hpp"
#include <algorithm>
#include <cmath>
#include <stdexcept>
#include <utility>
namespace kinetix::media {
namespace { constexpr std::uint64_t us=1'000'000,rate=48'000,maxFrames=2'000'000,queueBudget=128ull*1024ull*1024ull,maxFrameBytes=64ull*1024ull*1024ull; }
FramePlan makeFramePlan(std::uint32_t w,std::uint32_t h,std::uint32_t fn,std::uint32_t fd,std::uint64_t duration) {
 if(w<16||h<16||w>3840||h>3840) throw std::invalid_argument("Render dimensions are outside native media-core limits.");
 const std::uint64_t pixels=static_cast<std::uint64_t>(w)*h;
 if(pixels>8'294'400ull) throw std::invalid_argument("Render resolution exceeds the 8.29-megapixel frame budget.");
 if(fn==0||fd==0||fn>240'000||fd>10'000) throw std::invalid_argument("Invalid rational frame rate.");
 const long double fps=static_cast<long double>(fn)/static_cast<long double>(fd);
 if(!std::isfinite(static_cast<double>(fps))||fps<1.0L||fps>120.0L) throw std::invalid_argument("Frame rate must be between 1 and 120 FPS.");
 if(duration==0||duration>14'400'000'000ull) throw std::invalid_argument("Render duration must be positive and no longer than four hours.");
 const std::uint64_t frameNum=duration*static_cast<std::uint64_t>(fn),frameDen=us*static_cast<std::uint64_t>(fd);
 const std::uint64_t frames=(frameNum+frameDen-1)/frameDen;
 if(frames==0||frames>maxFrames) throw std::invalid_argument("Render plan exceeds the native frame-count limit.");
 const std::uint64_t samples=(duration*rate+us-1)/us,bytes=pixels*4ull;
 if(bytes==0||bytes>maxFrameBytes) throw std::invalid_argument("RGBA frame exceeds the 64 MiB native transfer limit.");
 FramePlan p;p.width=w;p.height=h;p.fpsNumerator=fn;p.fpsDenominator=fd;p.durationMicroseconds=duration;p.frameCount=frames;
 p.timeBaseNumerator=fd;p.timeBaseDenominator=fn;p.audioSampleRate=static_cast<std::uint32_t>(rate);
 p.audioSampleFrames=samples;p.rgbaFrameBytes=bytes;
 p.recommendedQueueFrames=static_cast<std::uint32_t>(std::min<std::uint64_t>(3,std::max<std::uint64_t>(1,queueBudget/bytes)));
 return p;
}
double frameTimeSeconds(const FramePlan& p,std::uint64_t i) {
 if(p.timeBaseDenominator==0||i>=p.frameCount) throw std::out_of_range("Frame index is outside the native render plan.");
 return static_cast<double>(static_cast<long double>(i)*p.timeBaseNumerator/p.timeBaseDenominator);
}
BoundedFrameQueue::BoundedFrameQueue(std::size_t maxBytes):maxBytes_(maxBytes){if(!maxBytes_)throw std::invalid_argument("Frame queue memory budget must be greater than zero.");}
bool BoundedFrameQueue::push(FramePacket frame){
 const auto bytes=frame.rgba.size();if(!bytes||bytes>maxBytes_)return false;
 std::unique_lock<std::mutex> lock(mutex_);writable_.wait(lock,[&]{return closed_||bytes<=maxBytes_-queuedBytes_;});
 if(closed_)return false;queuedBytes_+=bytes;frames_.push_back(std::move(frame));lock.unlock();readable_.notify_one();return true;
}
bool BoundedFrameQueue::pop(FramePacket& frame){
 std::unique_lock<std::mutex> lock(mutex_);readable_.wait(lock,[&]{return closed_||!frames_.empty();});
 if(frames_.empty())return false;frame=std::move(frames_.front());frames_.pop_front();queuedBytes_-=frame.rgba.size();lock.unlock();writable_.notify_one();return true;
}
void BoundedFrameQueue::close(){{std::lock_guard<std::mutex> lock(mutex_);closed_=true;}readable_.notify_all();writable_.notify_all();}
std::size_t BoundedFrameQueue::queuedBytes()const{std::lock_guard<std::mutex> lock(mutex_);return queuedBytes_;}
}
