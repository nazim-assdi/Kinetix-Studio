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
#include "ofxOpenGLContext.h"

// We are hard coding everything in our example, in a real host you
// need to enquire things from your host.
namespace MyHost {

#ifdef OFX_SUPPORTS_OPENGLRENDER
  namespace {
    std::string texturePixelFormat(const char* requested) {
      if (!requested || !*requested || std::strcmp(requested, kOfxBitDepthNone) == 0) {
        return gRenderFrameContext.pixelFormat;
      }
      if (std::strcmp(requested, kOfxBitDepthHalf) == 0) return "RGBA16F";
      if (std::strcmp(requested, kOfxBitDepthFloat) == 0) return "RGBA32F";
      if (std::strcmp(requested, kOfxBitDepthByte) == 0) return "RGBA8";
      return {};
    }

    std::size_t textureComponentBytes(const std::string& format) {
      return format == "RGBA16F" ? 2 : format == "RGBA32F" ? 4 : 1;
    }

    class MyOfxGpuTexture final : public OFX::Host::ImageEffect::Texture {
    public:
      MyOfxGpuTexture(MyClipInstance& clip, OfxOpenGLContext::TextureId texture,
                      bool ownsTexture, int width, int height,
                      const std::string& format, OfxTime time)
        : OFX::Host::ImageEffect::Texture(
            clip, 1.0, 1.0, static_cast<int>(texture), GL_TEXTURE_2D,
            OfxRectI{0, 0, width, height}, OfxRectI{0, 0, width, height},
            static_cast<int>(static_cast<std::size_t>(width) * 4 * textureComponentBytes(format)),
            kOfxImageFieldNone, "kinetix-gpu-" + std::to_string(time)),
          _texture(texture), _ownsTexture(ownsTexture) {
        setStringProperty(kOfxImageEffectPropPixelDepth,
          format == "RGBA16F" ? kOfxBitDepthHalf : format == "RGBA32F" ? kOfxBitDepthFloat : kOfxBitDepthByte);
      }

      ~MyOfxGpuTexture() override {
        if (_ownsTexture) {
          if (auto* context = getOfxOpenGLContext()) context->destroyInputTexture(_texture);
        }
      }

    private:
      OfxOpenGLContext::TextureId _texture = 0;
      bool _ownsTexture = false;
    };
  }
#endif

  static std::size_t bytesPerComponent() {
    if (gRenderFrameContext.pixelFormat == "RGBA16F") return 2;
    if (gRenderFrameContext.pixelFormat == "RGBA32F") return 4;
    return 1;
  }

  static const std::string& bitDepthName() {
    static const std::string byteDepth(kOfxBitDepthByte);
    static const std::string halfDepth(kOfxBitDepthHalf);
    static const std::string floatDepth(kOfxBitDepthFloat);
    if (gRenderFrameContext.pixelFormat == "RGBA16F") return halfDepth;
    if (gRenderFrameContext.pixelFormat == "RGBA32F") return floatDepth;
    return byteDepth;
  }

  static std::uint16_t floatToHalf(float value) {
    std::uint32_t bits = 0;
    std::memcpy(&bits, &value, sizeof(bits));
    const std::uint32_t sign = (bits >> 16) & 0x8000U;
    const std::uint32_t exponent = (bits >> 23) & 0xffU;
    const std::uint32_t mantissa = bits & 0x7fffffU;
    if (exponent == 0xffU) {
      return static_cast<std::uint16_t>(sign | 0x7c00U | (mantissa ? 0x0200U : 0U));
    }
    int halfExponent = static_cast<int>(exponent) - 127 + 15;
    if (halfExponent <= 0) {
      if (halfExponent < -10) return static_cast<std::uint16_t>(sign);
      const std::uint32_t normalized = (mantissa | 0x800000U) >> (1 - halfExponent);
      return static_cast<std::uint16_t>(sign | ((normalized + 0x1000U) >> 13));
    }
    if (halfExponent >= 31) return static_cast<std::uint16_t>(sign | 0x7c00U);
    std::uint32_t roundedMantissa = (mantissa + 0x1000U) >> 13;
    if (roundedMantissa == 0x400U) {
      roundedMantissa = 0;
      ++halfExponent;
      if (halfExponent >= 31) return static_cast<std::uint16_t>(sign | 0x7c00U);
    }
    return static_cast<std::uint16_t>(sign | (static_cast<std::uint32_t>(halfExponent) << 10) | roundedMantissa);
  }

  static void writeComponent(std::uint8_t* destination, std::uint8_t input) {
    if (gRenderFrameContext.pixelFormat == "RGBA16F") {
      const std::uint16_t half = floatToHalf(static_cast<float>(input) / 255.0f);
      std::memcpy(destination, &half, sizeof(half));
    } else if (gRenderFrameContext.pixelFormat == "RGBA32F") {
      const float normalized = static_cast<float>(input) / 255.0f;
      std::memcpy(destination, &normalized, sizeof(normalized));
    } else {
      *destination = input;
    }
  }

  static OfxRectI currentPixelBounds() {
    return {0, 0, gRenderFrameContext.width, gRenderFrameContext.height};
  }

  MyImage::MyImage(MyClipInstance &clip, OfxTime time, const std::vector<std::uint8_t>* rgbaTopDown, int view)
    : OFX::Host::ImageEffect::Image(clip)
  {
    std::cerr << "[OFX render] Building " << (clip.isOutputClip() ? "output" : "input") << " image\\n";
    const int width = gRenderFrameContext.width;
    const int height = gRenderFrameContext.height;
    if (width < 1 || height < 1) throw std::runtime_error("Invalid OFX render dimensions.");
    const std::size_t componentBytes = bytesPerComponent();
    const std::size_t rowBytes = static_cast<std::size_t>(width) * 4 * componentBytes;
    const std::size_t expectedBytes = static_cast<std::size_t>(width) * static_cast<std::size_t>(height) * 4;
    _storage.assign(rowBytes * static_cast<std::size_t>(height), 0);

    if (!clip.isOutputClip() && rgbaTopDown) {
      if (rgbaTopDown->size() != expectedBytes) {
        throw std::runtime_error("The connected input frame must be RGBA8 before native OFX depth conversion.");
      }
      for (int y = 0; y < height; ++y) {
        const auto sourceOffset = static_cast<std::size_t>(height - 1 - y) * static_cast<std::size_t>(width) * 4;
        const auto destinationOffset = static_cast<std::size_t>(y) * rowBytes;
        for (int x = 0; x < width; ++x) {
          for (int channel = 0; channel < 4; ++channel) {
            const auto sourceIndex = sourceOffset + static_cast<std::size_t>(x) * 4 + static_cast<std::size_t>(channel);
            const auto destinationIndex = destinationOffset +
              (static_cast<std::size_t>(x) * 4 + static_cast<std::size_t>(channel)) * componentBytes;
            writeComponent(_storage.data() + destinationIndex, (*rgbaTopDown)[sourceIndex]);
          }
        }
      }
    }

    setDoubleProperty(kOfxImageEffectPropRenderScale, 1.0, 0);
    setDoubleProperty(kOfxImageEffectPropRenderScale, 1.0, 1);
    setPointerProperty(kOfxImagePropData, _storage.data());
    setStringProperty(kOfxImageEffectPropPixelDepth, bitDepthName());
    const OfxRectI bounds = currentPixelBounds();
    setIntProperty(kOfxImagePropBounds, bounds.x1, 0);
    setIntProperty(kOfxImagePropBounds, bounds.y1, 1);
    setIntProperty(kOfxImagePropBounds, bounds.x2, 2);
    setIntProperty(kOfxImagePropBounds, bounds.y2, 3);
    setIntProperty(kOfxImagePropRegionOfDefinition, bounds.x1, 0);
    setIntProperty(kOfxImagePropRegionOfDefinition, bounds.y1, 1);
    setIntProperty(kOfxImagePropRegionOfDefinition, bounds.x2, 2);
    setIntProperty(kOfxImagePropRegionOfDefinition, bounds.y2, 3);
    setIntProperty(kOfxImagePropRowBytes, static_cast<int>(rowBytes));
  }

  OfxRGBAColourB* MyImage::pixel(int x, int y) const {
    if (gRenderFrameContext.pixelFormat != "RGBA8") return nullptr;
    const OfxRectI bounds = getBounds();
    if (x < bounds.x1 || x >= bounds.x2 || y < bounds.y1 || y >= bounds.y2) return nullptr;
    const int rowBytes = getIntProperty(kOfxImagePropRowBytes);
    const int offset = (y - bounds.y1) * rowBytes + (x - bounds.x1) * static_cast<int>(sizeof(OfxRGBAColourB));
    return reinterpret_cast<OfxRGBAColourB*>(const_cast<std::uint8_t*>(_storage.data()) + offset);
  }

  MyImage::~MyImage() = default;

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
#ifdef OFX_SUPPORTS_OPENGLRENDER
    if (_outputTexture || _outputFramebuffer) {
      if (auto* context = getOfxOpenGLContext()) {
        context->destroyOutputTarget(_outputTexture, _outputFramebuffer);
      }
      _outputTexture = 0;
      _outputFramebuffer = 0;
    }
#endif
  }
   
  /// Get the Raw Unmapped Pixel Depth from the host. We are always 8 bits in our example
  const std::string &MyClipInstance::getUnmappedBitDepth() const
  {
    static const std::string noDepth(kOfxBitDepthNone);
    return getConnected() ? bitDepthName() : noDepth;
  }
    
  /// Get the Raw Unmapped Components from the host. In our example we are always RGBA
  const std::string &MyClipInstance::getUnmappedComponents() const
  {
    static const std::string rgba(kOfxImageComponentRGBA);
    static const std::string none(kOfxImageComponentNone);
    return getConnected() ? rgba : none;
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
    const auto found = gRenderFrameContext.clipInputs.find(_name);
    if (found == gRenderFrameContext.clipInputs.end() || found->second.empty()) {
      startFrame = endFrame = 0.0;
      return;
    }
    startFrame = found->second.front().timeSeconds;
    endFrame = found->second.back().timeSeconds + (1.0 / gRenderFrameContext.fps);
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
    return isOutputClip() || gRenderFrameContext.hasConnectedInput(_name);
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
    getFrameRange(unmappedStartFrame, unmappedEndFrame);
  }

  // Continuous Samples -
  //
  //  0 if the images can only be sampled at discrete times (eg: the clip is a sequence of frames),
  //  1 if the images can only be sampled continuously (eg: the clip is in fact an animating roto spline and can be rendered anywhen). 
  bool MyClipInstance::getContinuousSamples() const
  {
    const auto found = gRenderFrameContext.clipInputs.find(_name);
    return found != gRenderFrameContext.clipInputs.end() && found->second.size() > 1;
  }


  /// override this to return the rod on the clip canonical coords!
  OfxRectD MyClipInstance::getRegionOfDefinition(OfxTime time) const
  {
    /// our clip is pretending to be progressive PAL SD, so return 0<=x<768, 0<=y<576 
    OfxRectD v;
    v.x1 = v.y1 = 0;
    v.x2 = gRenderFrameContext.width * gRenderFrameContext.pixelAspect;
    v.y2 = gRenderFrameContext.height;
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
    std::cerr << "[OFX render] Clip image requested: " << _name << "\\n";
    if(_name == "Output") {
      if(!_outputImage) {
        // make a new ref counted image
        _outputImage = new MyImage(*this, 0);
      }
     
      // add another reference to the member image for this fetch
      // as we have a ref count of 1 due to construction, this will
      // cause the output image never to delete by the plugin
      // when it releases the image
      _outputImage->addReference();

      // return it
      return _outputImage;
    }
    else {
      TimedInputFrame frame;
      const bool sampled = gRenderFrameContext.sampleInputFrame(_name, time, frame);
      if (!sampled) return nullptr;
      // Frame bytes are copied into the host image before this temporary sample is released.
      return new MyImage(*this, time, &frame.rgbaTopDown);
    }
  }

#ifdef OFX_SUPPORTS_OPENGLRENDER
  OFX::Host::ImageEffect::Texture* MyClipInstance::loadTexture(
      OfxTime time, const char* format, const OfxRectD* /*optionalBounds*/) {
    if (!gRenderFrameContext.useGpu) return nullptr;
    auto* context = getOfxOpenGLContext();
    if (!context || !context->makeCurrent()) return nullptr;
    const std::string requestedFormat = texturePixelFormat(format);
    if (requestedFormat.empty()) return nullptr;

    if (isOutputClip()) {
      if (!context->beginOutputTarget(gRenderFrameContext.width, gRenderFrameContext.height,
            requestedFormat, _outputTexture, _outputFramebuffer)) {
        return nullptr;
      }
      _outputGpuFormat = requestedFormat;
      return new MyOfxGpuTexture(*this, _outputTexture, false,
        gRenderFrameContext.width, gRenderFrameContext.height, requestedFormat, time);
    }

    TimedInputFrame frame;
    if (!gRenderFrameContext.sampleInputFrame(_name, time, frame)) return nullptr;
    OfxOpenGLContext::TextureId texture = 0;
    if (!context->uploadInputTexture(gRenderFrameContext.width, gRenderFrameContext.height,
          frame.rgbaTopDown, requestedFormat, texture)) {
      if (texture) context->destroyInputTexture(texture);
      return nullptr;
    }
    return new MyOfxGpuTexture(*this, texture, true,
      gRenderFrameContext.width, gRenderFrameContext.height, requestedFormat, time);
  }

  bool MyClipInstance::readGpuOutput(std::vector<std::uint8_t>& bottomUpPixels) {
    auto* context = getOfxOpenGLContext();
    if (!context || !_outputFramebuffer || _outputGpuFormat.empty()) return false;
    return context->readOutputTarget(_outputFramebuffer,
      gRenderFrameContext.width, gRenderFrameContext.height,
      _outputGpuFormat, bottomUpPixels);
  }
#endif

} // MyHost
