#include "kinetix_media_core.hpp"
#include <charconv>
#include <cstdint>
#include <exception>
#include <iostream>
#include <string_view>
namespace {
bool number(std::string_view s,std::uint64_t& v){if(s.empty())return false;auto r=std::from_chars(s.data(),s.data()+s.size(),v);return r.ec==std::errc{}&&r.ptr==s.data()+s.size();}
void caps(){std::cout<<"{\"engine\":\"Kinetix Native Media Core\",\"version\":\"0.1.0\",\"language\":\"C++17\",\"rationalFrameScheduler\":true,\"audioSampleClock\":true,\"boundedFrameQueue\":true,\"decodeBackend\":\"Chromium local-file media pipeline (offline-capable)\",\"nativeDecoder\":false,\"gpuBackend\":\"not integrated\",\"nativeFfmpegLibraries\":false}"<<std::endl;}
void planJson(const kinetix::media::FramePlan&p){
 std::cout<<"{\"engine\":\"Kinetix Native Media Core\",\"version\":\"0.1.0\","
 <<"\"width\":"<<p.width<<",\"height\":"<<p.height<<",\"fpsNumerator\":"<<p.fpsNumerator<<",\"fpsDenominator\":"<<p.fpsDenominator
 <<",\"durationMicroseconds\":"<<p.durationMicroseconds<<",\"frameCount\":"<<p.frameCount
 <<",\"timeBaseNumerator\":"<<p.timeBaseNumerator<<",\"timeBaseDenominator\":"<<p.timeBaseDenominator
 <<",\"audioSampleRate\":"<<p.audioSampleRate<<",\"audioSampleFrames\":"<<p.audioSampleFrames
 <<",\"rgbaFrameBytes\":"<<p.rgbaFrameBytes<<",\"recommendedQueueFrames\":"<<p.recommendedQueueFrames<<"}"<<std::endl;
}
}
int main(int argc,char**argv){try{
 if(argc==2&&std::string_view(argv[1])=="--capabilities"){caps();return 0;}
 if(argc!=7||std::string_view(argv[1])!="--plan"){std::cerr<<"Usage: kinetix-media-engine --capabilities | --plan <width> <height> <fps-num> <fps-den> <duration-us>\n";return 64;}
 std::uint64_t w=0,h=0,fn=0,fd=0,d=0;
 if(!number(argv[2],w)||!number(argv[3],h)||!number(argv[4],fn)||!number(argv[5],fd)||!number(argv[6],d)||w>UINT32_MAX||h>UINT32_MAX||fn>UINT32_MAX||fd>UINT32_MAX)throw std::invalid_argument("Render plan arguments must be unsigned integers.");
 planJson(kinetix::media::makeFramePlan(static_cast<std::uint32_t>(w),static_cast<std::uint32_t>(h),static_cast<std::uint32_t>(fn),static_cast<std::uint32_t>(fd),d));return 0;
 }catch(const std::exception&e){std::cerr<<"Kinetix Native Media Core: "<<e.what()<<std::endl;return 2;}}
