#include "kinetix_media_core.hpp"
#include <iostream>
#include <stdexcept>
#include <string>
#include <utility>
namespace {
void check(bool b,const std::string&m){if(!b)throw std::runtime_error(m);}
void clocks(){auto p=kinetix::media::makeFramePlan(1920,1080,24,1,1'000'000);
 check(p.frameCount==24,"24 FPS frame count");check(p.timeBaseNumerator==1&&p.timeBaseDenominator==24,"rational timebase");
 check(p.audioSampleRate==48'000&&p.audioSampleFrames==48'000,"48 kHz sample clock");
 check(p.rgbaFrameBytes==1920ull*1080ull*4ull,"RGBA byte count");check(p.recommendedQueueFrames==3,"bounded 1080p queue");
 check(kinetix::media::frameTimeSeconds(p,12)==0.5,"frame timestamp");}
void fractional(){auto p=kinetix::media::makeFramePlan(1280,720,24'000,1'001,1'000'000);
 check(p.frameCount==24,"23.976 frame coverage");check(p.timeBaseNumerator==1'001&&p.timeBaseDenominator==24'000,"fractional timebase");
 auto t=kinetix::media::frameTimeSeconds(p,1);check(t>0.041&&t<0.042,"fractional timestamp");}
void queue(){kinetix::media::BoundedFrameQueue q(16);kinetix::media::FramePacket a;a.pts=10;a.rgba.assign(8,0x11);check(q.push(std::move(a)),"queue push 1");
 kinetix::media::FramePacket b;b.pts=11;b.rgba.assign(8,0x22);check(q.push(std::move(b)),"queue push 2");check(q.queuedBytes()==16,"queue byte count");
 kinetix::media::FramePacket out;check(q.pop(out)&&out.pts==10&&out.rgba.size()==8,"queue order");check(q.queuedBytes()==8,"queue byte decrement");
 q.close();check(q.pop(out)&&out.pts==11,"queue drains after close");check(!q.pop(out),"closed queue is empty");
 kinetix::media::FramePacket huge;huge.rgba.assign(17,0);check(!q.push(std::move(huge)),"oversized frame rejected");}
void invalid(){bool failed=false;try{(void)kinetix::media::makeFramePlan(0,1080,24,1,1'000'000);}catch(const std::invalid_argument&){failed=true;}check(failed,"zero dimension rejected");
 failed=false;try{(void)kinetix::media::makeFramePlan(1920,1080,240,1,1'000'000);}catch(const std::invalid_argument&){failed=true;}check(failed,"excess FPS rejected");
 failed=false;try{(void)kinetix::media::makeFramePlan(1920,1080,24,1,14'400'000'001ull);}catch(const std::invalid_argument&){failed=true;}check(failed,"long render rejected");}
}
int main(){try{clocks();fractional();queue();invalid();std::cout<<"Kinetix Native Media Core tests passed."<<std::endl;return 0;}catch(const std::exception&e){std::cerr<<"Native media-core test failure: "<<e.what()<<std::endl;return 1;}}
