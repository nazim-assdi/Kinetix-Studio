// Copyright OpenFX and contributors to the OpenFX project.
// SPDX-License-Identifier: BSD-3-Clause
#include <iostream>
#include <fstream>
#include <cassert>
#include <algorithm>
#include <cmath>
#include <ctime>
#include <cstring>
#include <stdexcept>

// ofx
#include "ofxCore.h"
#include "ofxImageEffect.h"
#include "ofxPixels.h"

// ofx host
#include "ofxhBinary.h"
#include "ofxhPropertySuite.h"
#include "ofxhClip.h"
#include "ofxhParam.h"
#include "ofxhMemory.h"
#include "ofxhImageEffect.h"
#include "ofxhPluginAPICache.h"
#include "ofxhPluginCache.h"
#include "ofxhHost.h"
#include "ofxhImageEffectAPI.h"

// my host
#include "hostDemoEffectInstance.h"
#include "hostDemoClipInstance.h"

// We are hard coding everything in our example, in a real host you
// need to enquire things from your host.
namespace MyHost {

  static OfxRectI currentPixelBounds(int width, int height) {
    return {0, 0, width, height};
  }

  MyImage::MyImage(MyClipInstance &clip, OfxTime time, int view)
    : OFX::Host::ImageEffect::Image(clip), _data(nullptr)
  {
    const NativeOfxInputFrame* sourceFrame = clip.isOutputClip() ? nullptr : clip.findInputFrame(time);
    const int width = clip.isOutputClip() ? gRenderFrameContext.width : (sourceFrame ? sourceFrame->width : 0);
    const int height = clip.isOutputClip() ? gRenderFrameContext.height : (sourceFrame ? sourceFrame->height : 0);
    if (width < 1 || height < 1) {
      throw std::runtime_error("Requested OFX source clip has no connected frame at the requested time.");
    }
    _data = new OfxRGBAColourB[static_cast<std::size_t>(width) * static_cast<std::size_t>(height)];
    std::memset(_data, 0, static_cast<std::size_t>(width) * static_cast<std::size_t>(height) * sizeof(OfxRGBAColourB));
    if (!clip.isOutputClip() && sourceFrame) {
      const std::size_t expected = static_cast<std::size_t>(width) * static_cast<std::size_t>(height) * 4;
      if (sourceFrame->rgbaTopDown.size() != expected) {
        delete[] _data;
        _data = nullptr;
        throw std::runtime_error("The named OFX input frame size does not match its dimensions.");
      }
      auto* bytes = reinterpret_cast<std::uint8_t*>(_data);
      const std::size_t rowBytes = static_cast<std::size_t>(width) * 4;
      for (int y = 0; y < height; ++y) {
        const auto sourceOffset = static_cast<std::size_t>(height - 1 - y) * rowBytes;
        const auto destinationOffset = static_cast<std::size_t>(y) * rowBytes;
        std::memcpy(bytes + destinationOffset, sourceFrame->rgbaTopDown.data() + sourceOffset, rowBytes);
      }
    }

    setDoubleProperty(kOfxImageEffectPropRenderScale, 1.0, 0);
    setDoubleProperty(kOfxImageEffectPropRenderScale, 1.0, 1);
    setPointerProperty(kOfxImagePropData, _data);
    const OfxRectI bounds = currentPixelBounds(width, height);
    setIntProperty(kOfxImagePropBounds, bounds.x1, 0);
    setIntProperty(kOfxImagePropBounds, bounds.y1, 1);
    setIntProperty(kOfxImagePropBounds, bounds.x2, 2);
    setIntProperty(kOfxImagePropBounds, bounds.y2, 3);
    setIntProperty(kOfxImagePropRegionOfDefinition, bounds.x1, 0);
    setIntProperty(kOfxImagePropRegionOfDefinition, bounds.y1, 1);
    setIntProperty(kOfxImagePropRegionOfDefinition, bounds.x2, 2);
    setIntProperty(kOfxImagePropRegionOfDefinition, bounds.y2, 3);
    setIntProperty(kOfxImagePropRowBytes, width * static_cast<int>(sizeof(OfxRGBAColourB)));
  }

  OfxRGBAColourB* MyImage::pixel(int x, int y) const {
    const OfxRectI bounds = getBounds();
    if (x < bounds.x1 || x >= bounds.x2 || y < bounds.y1 || y >= bounds.y2) return nullptr;
    const int rowBytes = getIntProperty(kOfxImagePropRowBytes);
    const int offset = (y - bounds.y1) * rowBytes + (x - bounds.x1) * static_cast<int>(sizeof(OfxRGBAColourB));
    return reinterpret_cast<OfxRGBAColourB*>(reinterpret_cast<char*>(_data) + offset);
  }

  MyImage::~MyImage() {
    delete[] _data;
    _data = nullptr;
  }

  MyClipInstance::MyClipInstance(MyEffectInstance* effect, OFX::Host::ImageEffect::ClipDescriptor *desc)
    : OFX::Host::ImageEffect::ClipInstance(effect, *desc)
    , _effect(effect)
    , _name(desc->getName())
    , _outputImage(NULL)
  {
  }

  MyClipInstance::~MyClipInstance()
  {
    if(_outputImage)
      _outputImage->releaseReference();
  }

  void MyClipInstance::prepareForFrame()
  {
    if (!_outputImage || !_outputImage->data()) return;
    const std::size_t bytes =
      static_cast<std::size_t>(gRenderFrameContext.width) *
      static_cast<std::size_t>(gRenderFrameContext.height) * 4;
    std::memset(_outputImage->data(), 0, bytes);
  }
   
  /// Get the Raw Unmapped Pixel Depth from the host. We are always 8 bits in our example
  const std::string &MyClipInstance::getUnmappedBitDepth() const
  {
    static const std::string v(kOfxBitDepthByte);
    return v;
  }
    
  /// Get the Raw Unmapped Components from the host. In our example we are always RGBA
  const std::string &MyClipInstance::getUnmappedComponents() const
  {
    static const std::string v(kOfxImageComponentRGBA);
    return v;
  }

  // PreMultiplication -
  //
  //  kOfxImageOpaque - the image is opaque and so has no premultiplication state
  //  kOfxImagePreMultiplied - the image is premultiplied by it's alpha
  //  kOfxImageUnPreMultiplied - the image is unpremultiplied
  const std::string &MyClipInstance::getPremult() const
  {
    static const std::string v(kOfxImageUnPreMultiplied);
    return v;
  }

  // Pixel Aspect Ratio -
  //
  //  The pixel aspect ratio of a clip or image.
  double MyClipInstance::getAspectRatio() const
  {
    /// our clip is pretending to be progressive PAL SD, so return 1.06666
    return gRenderFrameContext.pixelAspect;
  }
  
  // Frame Rate -
  double MyClipInstance::getFrameRate() const
  {
    /// our clip is pretending to be progressive PAL SD, so return 25
    return gRenderFrameContext.fps;
  }
  
  // Frame Range (startFrame, endFrame) -
  //
  //  The frame range over which a clip has images.
  void MyClipInstance::getFrameRange(double &startFrame, double &endFrame) const
  {
    const auto found = gRenderFrameContext.inputFrames.find(_name);
    if (found == gRenderFrameContext.inputFrames.end() || found->second.empty()) {
      startFrame = 0.0;
      endFrame = 0.0;
      return;
    }
    startFrame = found->second.front().timeSeconds;
    endFrame = found->second.front().timeSeconds;
    for (const auto& frame : found->second) {
      startFrame = std::min(startFrame, frame.timeSeconds);
      endFrame = std::max(endFrame, frame.timeSeconds);
    }
  }

  /// Field Order - Which spatial field occurs temporally first in a frame.
  /// \returns 
  ///  - kOfxImageFieldNone - the clip material is unfielded
  ///  - kOfxImageFieldLower - the clip material is fielded, with image rows 0,2,4.... occurring first in a frame
  ///  - kOfxImageFieldUpper - the clip material is fielded, with image rows line 1,3,5.... occurring first in a frame
  const std::string &MyClipInstance::getFieldOrder() const
  {
    /// our clip is pretending to be progressive PAL SD, so return kOfxImageFieldNone
    static const std::string v(kOfxImageFieldNone);
    return v;
  }
        
  // Connected -
  //
  //  Says whether the clip is actually connected at the moment.
  bool MyClipInstance::getConnected() const
  {
    if (_name == kOfxImageEffectOutputClipName) return true;
    const auto found = gRenderFrameContext.inputFrames.find(_name);
    return found != gRenderFrameContext.inputFrames.end() && !found->second.empty();
  }

  const NativeOfxInputFrame* MyClipInstance::findInputFrame(OfxTime time) const
  {
    const auto found = gRenderFrameContext.inputFrames.find(_name);
    if (found == gRenderFrameContext.inputFrames.end() || found->second.empty()) return nullptr;
    const NativeOfxInputFrame* best = &found->second.front();
    double bestDistance = std::abs(best->timeSeconds - time);
    for (const auto& frame : found->second) {
      const double distance = std::abs(frame.timeSeconds - time);
      if (distance < bestDistance) {
        best = &frame;
        bestDistance = distance;
      }
    }
    return best;
  }
  
  // Unmapped Frame Rate -
  //
  //  The unmaped frame range over which an output clip has images.
  double MyClipInstance::getUnmappedFrameRate() const
  {
    /// our clip is pretending to be progressive PAL SD, so return 25
    return gRenderFrameContext.fps;
  }
  
  // Unmapped Frame Range -
  //
  //  The unmaped frame range over which an output clip has images.
  // this is applicable only to hosts and plugins that allow a plugin to change frame rates
  void MyClipInstance::getUnmappedFrameRange(double &unmappedStartFrame, double &unmappedEndFrame) const
  {
    // pretend we have a second's worth of PAL SD
    unmappedStartFrame = 0;
    unmappedEndFrame = 1.0;
  }

  // Continuous Samples -
  //
  //  0 if the images can only be sampled at discrete times (eg: the clip is a sequence of frames),
  //  1 if the images can only be sampled continuously (eg: the clip is in fact an animating roto spline and can be rendered anywhen). 
  bool MyClipInstance::getContinuousSamples() const
  {
    return false;
  }


  /// override this to return the rod on the clip canonical coords!
  OfxRectD MyClipInstance::getRegionOfDefinition(OfxTime time) const
  {
    const NativeOfxInputFrame* frame = isOutputClip() ? nullptr : findInputFrame(time);
    const int width = isOutputClip() ? gRenderFrameContext.width : (frame ? frame->width : gRenderFrameContext.width);
    const int height = isOutputClip() ? gRenderFrameContext.height : (frame ? frame->height : gRenderFrameContext.height);
    const double pixelAspect = frame ? frame->pixelAspect : gRenderFrameContext.pixelAspect;
    OfxRectD v;
    v.x1 = v.y1 = 0;
    v.x2 = width * pixelAspect;
    v.y2 = height;
    return v;
  }
  
  /// override this to fill in the image at the given time.
  /// The bounds of the image on the image plane should be 
  /// 'appropriate', typically the value returned in getRegionsOfInterest
  /// on the effect instance. Outside a render call, the optionalBounds should
  /// be 'appropriate' for the.
  /// If bounds is not null, fetch the indicated section of the canonical image plane.
  OFX::Host::ImageEffect::Image* MyClipInstance::getImage(OfxTime time, const OfxRectD *optionalBounds)
  {
    if(_name == kOfxImageEffectOutputClipName) {
      if(!_outputImage) _outputImage = new MyImage(*this, time);
      _outputImage->addReference();
      return _outputImage;
    }
    if (!getConnected()) return nullptr;
    return new MyImage(*this, time);
  }

} // MyHost
