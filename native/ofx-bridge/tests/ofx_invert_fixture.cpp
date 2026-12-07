// Copyright OpenFX and contributors to the OpenFX project.
// SPDX-License-Identifier: BSD-3-Clause


/*
  Ofx Example plugin that show a very simple plugin that inverts an image.

  It is meant to illustrate certain features of the API, as opposed to being a perfectly
  crafted piece of image processing software.

  The main features are
    - basic plugin definition
    - basic property usage
    - basic image access and rendering
 */
#include <cstring>
#include <cmath>
#include <stdexcept>
#include <new>
#include <vector>
#include "ofxImageEffect.h"
#include "ofxMemory.h"
#include "ofxMultiThread.h"
#include "ofxPixels.h"
#include "ofxDrawSuite.h"
#include "ofxInteract.h"

#if defined __APPLE__ || defined __linux__ || defined __FreeBSD__
#  define EXPORT __attribute__((visibility("default")))
#elif defined _WIN32
#  define EXPORT OfxExport
#else
#  error Not building on your operating system quite yet
#endif

// pointers to various bits of the host
OfxHost               *gHost;
OfxImageEffectSuiteV1 *gEffectHost = 0;
OfxPropertySuiteV1    *gPropHost = 0;
OfxParameterSuiteV1   *gParamHost = 0;
OfxDrawSuiteV1         *gDrawHost = 0;
static double gOverlayPenX = 4.0;
static double gOverlayPenY = 4.0;
static double gOverlayPressure = 0.0;

// look up a pixel in the image, does bounds checking to see if it is in the image rectangle
inline OfxRGBAColourB *
pixelAddress(OfxRGBAColourB *img, OfxRectI rect, int x, int y, int bytesPerLine)
{  
  if(x < rect.x1 || x >= rect.x2 || y < rect.y1 || y > rect.y2)
    return 0;
  OfxRGBAColourB *pix = (OfxRGBAColourB *) (((char *) img) + (y - rect.y1) * bytesPerLine);
  pix += x - rect.x1;  
  return pix;
}

// throws this if it can't fetch an image
class NoImageEx {};

// the process code  that the host sees
static OfxStatus render(OfxImageEffectHandle instance,
                        OfxPropertySetHandle inArgs,
                        OfxPropertySetHandle /*outArgs*/)
{
  OfxTime time = 0.0;
  OfxRectI renderWindow{};
  gPropHost->propGetDouble(inArgs, kOfxPropTime, 0, &time);
  gPropHost->propGetIntN(inArgs, kOfxImageEffectPropRenderWindow, 4, &renderWindow.x1);

  OfxPropertySetHandle effectProperties = NULL;
  gEffectHost->getPropertySet(instance, &effectProperties);
  char *contextValue = NULL;
  const std::string contextName =
    gPropHost->propGetString(effectProperties, kOfxImageEffectPropContext, 0, &contextValue) == kOfxStatOK && contextValue
      ? std::string(contextValue)
      : std::string(kOfxImageEffectContextFilter);

  OfxImageClipHandle outputClip = NULL;
  if (gEffectHost->clipGetHandle(instance, kOfxImageEffectOutputClipName, &outputClip, 0) != kOfxStatOK || !outputClip) {
    return kOfxStatFailed;
  }

  struct ImageFrame {
    OfxPropertySetHandle handle = NULL;
    OfxRGBAColourB *pixels = NULL;
    OfxRectI bounds{};
    int rowBytes = 0;
  };
  const auto fetchImage = [&](const char *clipName, bool required) -> ImageFrame {
    OfxImageClipHandle clip = NULL;
    if (gEffectHost->clipGetHandle(instance, clipName, &clip, 0) != kOfxStatOK || !clip) {
      if (required) throw NoImageEx();
      return {};
    }
    ImageFrame frame;
    if (gEffectHost->clipGetImage(clip, time, NULL, &frame.handle) != kOfxStatOK || !frame.handle) {
      if (required) throw NoImageEx();
      return {};
    }
    void *pixels = NULL;
    gPropHost->propGetInt(frame.handle, kOfxImagePropRowBytes, 0, &frame.rowBytes);
    gPropHost->propGetIntN(frame.handle, kOfxImagePropBounds, 4, &frame.bounds.x1);
    gPropHost->propGetPointer(frame.handle, kOfxImagePropData, 0, &pixels);
    frame.pixels = static_cast<OfxRGBAColourB *>(pixels);
    if (!frame.pixels && required) throw NoImageEx();
    return frame;
  };

  ImageFrame output;
  std::vector<ImageFrame> inputs;
  OfxStatus status = kOfxStatOK;
  try {
    output = fetchImage(kOfxImageEffectOutputClipName, true);

    double amount = 1.0;
    OfxParamSetHandle paramSet = NULL;
    OfxParamHandle amountParam = NULL;
    if (gEffectHost->getParamSet(instance, &paramSet) == kOfxStatOK && paramSet &&
        gParamHost->paramGetHandle(paramSet, "amount", &amountParam, NULL) == kOfxStatOK && amountParam) {
      gParamHost->paramGetValueAtTime(amountParam, time, &amount);
    }
    if (!std::isfinite(amount)) amount = 1.0;
    amount = std::max(0.0, std::min(1.0, amount));

    if (contextName == kOfxImageEffectContextGenerator) {
      for (int y = renderWindow.y1; y < renderWindow.y2; ++y) {
        if (gEffectHost->abort(instance)) break;
        OfxRGBAColourB *dst = pixelAddress(output.pixels, output.bounds, renderWindow.x1, y, output.rowBytes);
        for (int x = renderWindow.x1; x < renderWindow.x2; ++x) {
          if (dst) {
            const int red = output.bounds.x2 > output.bounds.x1
              ? (x - output.bounds.x1) * 255 / std::max(1, output.bounds.x2 - output.bounds.x1 - 1) : 0;
            const int green = output.bounds.y2 > output.bounds.y1
              ? (y - output.bounds.y1) * 255 / std::max(1, output.bounds.y2 - output.bounds.y1 - 1) : 0;
            dst->r = static_cast<unsigned char>(std::lround(red * amount));
            dst->g = static_cast<unsigned char>(std::lround(green * amount));
            dst->b = 192;
            dst->a = 255;
            ++dst;
          }
        }
      }
    } else if (contextName == kOfxImageEffectContextTransition) {
      inputs.push_back(fetchImage("From", true));
      inputs.push_back(fetchImage("To", true));
      const ImageFrame& from = inputs[0];
      const ImageFrame& to = inputs[1];
      for (int y = renderWindow.y1; y < renderWindow.y2; ++y) {
        if (gEffectHost->abort(instance)) break;
        OfxRGBAColourB *dst = pixelAddress(output.pixels, output.bounds, renderWindow.x1, y, output.rowBytes);
        for (int x = renderWindow.x1; x < renderWindow.x2; ++x) {
          OfxRGBAColourB *fromPixel = pixelAddress(from.pixels, from.bounds, x, y, from.rowBytes);
          OfxRGBAColourB *toPixel = pixelAddress(to.pixels, to.bounds, x, y, to.rowBytes);
          if (dst && fromPixel && toPixel) {
            dst->r = static_cast<unsigned char>(std::lround(fromPixel->r * (1.0 - amount) + toPixel->r * amount));
            dst->g = static_cast<unsigned char>(std::lround(fromPixel->g * (1.0 - amount) + toPixel->g * amount));
            dst->b = static_cast<unsigned char>(std::lround(fromPixel->b * (1.0 - amount) + toPixel->b * amount));
            dst->a = static_cast<unsigned char>(std::lround(fromPixel->a * (1.0 - amount) + toPixel->a * amount));
          } else if (dst) {
            dst->r = dst->g = dst->b = dst->a = 0;
          }
          if (dst) ++dst;
        }
      }
    } else {
      inputs.push_back(fetchImage(kOfxImageEffectSimpleSourceClipName, true));
      inputs.push_back(fetchImage("Mask", false));
      const ImageFrame& source = inputs[0];
      const ImageFrame& maskFrame = inputs[1];
      for (int y = renderWindow.y1; y < renderWindow.y2; ++y) {
        if (gEffectHost->abort(instance)) break;
        OfxRGBAColourB *dst = pixelAddress(output.pixels, output.bounds, renderWindow.x1, y, output.rowBytes);
        for (int x = renderWindow.x1; x < renderWindow.x2; ++x) {
          OfxRGBAColourB *src = pixelAddress(source.pixels, source.bounds, x, y, source.rowBytes);
          double maskAmount = 1.0;
          if (maskFrame.pixels) {
            OfxRGBAColourB *maskPixel = pixelAddress(maskFrame.pixels, maskFrame.bounds, x, y, maskFrame.rowBytes);
            maskAmount = maskPixel ? static_cast<double>(maskPixel->a) / 255.0 : 0.0;
          }
          const double effectiveAmount = amount * maskAmount;
          if (dst && src) {
            dst->r = static_cast<unsigned char>(std::lround(src->r * (1.0 - effectiveAmount) + (255 - src->r) * effectiveAmount));
            dst->g = static_cast<unsigned char>(std::lround(src->g * (1.0 - effectiveAmount) + (255 - src->g) * effectiveAmount));
            dst->b = static_cast<unsigned char>(std::lround(src->b * (1.0 - effectiveAmount) + (255 - src->b) * effectiveAmount));
            dst->a = static_cast<unsigned char>(std::lround(src->a * (1.0 - effectiveAmount) + (255 - src->a) * effectiveAmount));
          } else if (dst) {
            dst->r = dst->g = dst->b = dst->a = 0;
          }
          if (dst) ++dst;
        }
      }
    }
  } catch (NoImageEx &) {
    if (!gEffectHost->abort(instance)) status = kOfxStatFailed;
  }

  for (const auto& input : inputs) {
    if (input.handle) gEffectHost->clipReleaseImage(input.handle);
  }
  if (output.handle) gEffectHost->clipReleaseImage(output.handle);
  return status;
}

//  describe the plugin in context
static OfxStatus
describeInContext(OfxImageEffectHandle effect, OfxPropertySetHandle inArgs)
{
  char *contextValue = NULL;
  if (gPropHost->propGetString(inArgs, kOfxImageEffectPropContext, 0, &contextValue) != kOfxStatOK || !contextValue) {
    return kOfxStatErrValue;
  }
  const std::string contextName(contextValue);

  OfxPropertySetHandle outputProps;
  if (gEffectHost->clipDefine(effect, kOfxImageEffectOutputClipName, &outputProps) != kOfxStatOK) return kOfxStatFailed;
  gPropHost->propSetString(outputProps, kOfxImageEffectPropSupportedComponents, 0, kOfxImageComponentRGBA);

  const auto defineClip = [&](const char *name, bool optional, bool mask) -> OfxStatus {
    OfxPropertySetHandle props = NULL;
    const OfxStatus clipStatus = gEffectHost->clipDefine(effect, name, &props);
    if (clipStatus != kOfxStatOK || !props) return kOfxStatFailed;
    gPropHost->propSetString(props, kOfxImageEffectPropSupportedComponents, 0, kOfxImageComponentRGBA);
    if (optional) gPropHost->propSetInt(props, kOfxImageClipPropOptional, 0, 1);
    if (mask) gPropHost->propSetInt(props, kOfxImageClipPropIsMask, 0, 1);
    return kOfxStatOK;
  };

  if (contextName == kOfxImageEffectContextFilter) {
    if (defineClip(kOfxImageEffectSimpleSourceClipName, false, false) != kOfxStatOK) return kOfxStatFailed;
    if (defineClip("Mask", true, true) != kOfxStatOK) return kOfxStatFailed;
  } else if (contextName == kOfxImageEffectContextTransition) {
    if (defineClip("From", false, false) != kOfxStatOK) return kOfxStatFailed;
    if (defineClip("To", false, false) != kOfxStatOK) return kOfxStatFailed;
  } else if (contextName != kOfxImageEffectContextGenerator) {
    return kOfxStatErrUnsupported;
  }

  OfxParamSetHandle paramSet;
  if (gEffectHost->getParamSet(effect, &paramSet) != kOfxStatOK) return kOfxStatFailed;
  OfxPropertySetHandle amountProps;
  if (gParamHost->paramDefine(paramSet, kOfxParamTypeDouble, "amount", &amountProps) != kOfxStatOK) return kOfxStatFailed;
  gPropHost->propSetString(amountProps, kOfxPropLabel, 0, "Amount / Progress");
  gPropHost->propSetDouble(amountProps, kOfxParamPropDefault, 0, contextName == kOfxImageEffectContextTransition ? 0.5 : 1.0);
  gPropHost->propSetDouble(amountProps, kOfxParamPropMin, 0, 0.0);
  gPropHost->propSetDouble(amountProps, kOfxParamPropMax, 0, 1.0);
  gPropHost->propSetDouble(amountProps, kOfxParamPropIncrement, 0, 0.01);
  return kOfxStatOK;
}

static OfxStatus
overlayMain(const char* action, const void* handle, OfxPropertySetHandle inArgs, OfxPropertySetHandle /*outArgs*/)
{
  if (!action) return kOfxStatErrValue;
  if (std::strcmp(action, kOfxActionDescribe) == 0 ||
      std::strcmp(action, kOfxActionCreateInstance) == 0 ||
      std::strcmp(action, kOfxActionDestroyInstance) == 0) return kOfxStatOK;
  if (std::strcmp(action, kOfxInteractActionPenDown) == 0 ||
      std::strcmp(action, kOfxInteractActionPenMotion) == 0 ||
      std::strcmp(action, kOfxInteractActionPenUp) == 0) {
    if (!gPropHost || !inArgs) return kOfxStatErrMissingHostFeature;
    if (gPropHost->propGetDouble(inArgs, kOfxInteractPropPenPosition, 0, &gOverlayPenX) != kOfxStatOK ||
        gPropHost->propGetDouble(inArgs, kOfxInteractPropPenPosition, 1, &gOverlayPenY) != kOfxStatOK ||
        gPropHost->propGetDouble(inArgs, kOfxInteractPropPenPressure, 0, &gOverlayPressure) != kOfxStatOK) {
      return kOfxStatErrValue;
    }
    return kOfxStatOK;
  }
  if (std::strcmp(action, kOfxInteractActionDraw) != 0) return kOfxStatReplyDefault;
  if (!gPropHost || !gDrawHost || !inArgs) return kOfxStatErrMissingHostFeature;
  void* rawContext = NULL;
  if (gPropHost->propGetPointer(inArgs, kOfxInteractPropDrawContext, 0, &rawContext) != kOfxStatOK || !rawContext) {
    return kOfxStatErrBadHandle;
  }
  auto drawContext = reinterpret_cast<OfxDrawContextHandle>(rawContext);
  const OfxRGBAColourF colour{0.12f, 0.82f, 1.0f, 0.92f};
  if (gDrawHost->setColour(drawContext, &colour) != kOfxStatOK) return kOfxStatFailed;
  gDrawHost->setLineWidth(drawContext, 2.0f);
  const OfxPointD line[] = {{4.0, 4.0}, {18.0, 12.0}, {gOverlayPenX, gOverlayPenY}};
  if (gDrawHost->draw(drawContext, kOfxDrawPrimitiveLineStrip, line, 3) != kOfxStatOK) return kOfxStatFailed;
  const OfxPointD labelPosition{4.0, 24.0};
  return gDrawHost->drawText(drawContext, "Kinetix Overlay V2", &labelPosition,
    kOfxDrawTextAlignmentLeft | kOfxDrawTextAlignmentBaseline);
}

////////////////////////////////////////////////////////////////////////////////
// the plugin's description routine
static OfxStatus
describe(OfxImageEffectHandle effect)
{
  OfxPropertySetHandle effectProps;
  gEffectHost->getPropertySet(effect, &effectProps);
  gPropHost->propSetInt(effectProps, kOfxImageEffectPropSupportsMultipleClipDepths, 0, 0);
  gPropHost->propSetString(effectProps, kOfxImageEffectPropSupportedPixelDepths, 0, kOfxBitDepthByte);
  gPropHost->propSetPointer(effectProps, kOfxImageEffectPluginPropOverlayInteractV2, 0, reinterpret_cast<void*>(overlayMain));
  gPropHost->propSetString(effectProps, kOfxPropLabel, 0, "Kinetix Multi-Context CPU Fixture");
  gPropHost->propSetString(effectProps, kOfxImageEffectPluginPropGrouping, 0, "Kinetix Host QA");
  gPropHost->propSetString(effectProps, kOfxImageEffectPropSupportedContexts, 0, kOfxImageEffectContextFilter);
  gPropHost->propSetString(effectProps, kOfxImageEffectPropSupportedContexts, 1, kOfxImageEffectContextGenerator);
  gPropHost->propSetString(effectProps, kOfxImageEffectPropSupportedContexts, 2, kOfxImageEffectContextTransition);
  return kOfxStatOK;
}

////////////////////////////////////////////////////////////////////////////////
// Called at load
static OfxStatus
onLoad(void)
{
    // fetch the host suites out of the global host pointer
    if(!gHost) return kOfxStatErrMissingHostFeature;
    
    gEffectHost     = (OfxImageEffectSuiteV1 *) gHost->fetchSuite(gHost->host, kOfxImageEffectSuite, 1);
    gPropHost       = (OfxPropertySuiteV1 *)    gHost->fetchSuite(gHost->host, kOfxPropertySuite, 1);
    gParamHost      = (OfxParameterSuiteV1 *)   gHost->fetchSuite(gHost->host, kOfxParameterSuite, 1);
    gDrawHost       = (OfxDrawSuiteV1 *)          gHost->fetchSuite(gHost->host, kOfxDrawSuite, 1);
    if(!gEffectHost || !gPropHost || !gParamHost || !gDrawHost)
        return kOfxStatErrMissingHostFeature;
    return kOfxStatOK;
}

////////////////////////////////////////////////////////////////////////////////
// The main entry point function
static OfxStatus
pluginMain(const char *action,  const void *handle, OfxPropertySetHandle inArgs,  OfxPropertySetHandle outArgs)
{
  try {
  // cast to appropriate type
  OfxImageEffectHandle effect = (OfxImageEffectHandle) handle;

  if(strcmp(action, kOfxActionLoad) == 0) {
    return onLoad();
  }
  else if(strcmp(action, kOfxActionDescribe) == 0) {
    return describe(effect);
  }
  else if(strcmp(action, kOfxImageEffectActionDescribeInContext) == 0) {
    return describeInContext(effect, inArgs);
  }
  else if(strcmp(action, kOfxImageEffectActionRender) == 0) {
    return render(effect, inArgs, outArgs);
  }    
  } catch (std::bad_alloc) {
    // catch memory
    //std::cout << "OFX Plugin Memory error." << std::endl;
    return kOfxStatErrMemory;
  } catch ( const std::exception& e ) {
    // standard exceptions
    //std::cout << "OFX Plugin error: " << e.what() << std::endl;
    return kOfxStatErrUnknown;
  } catch (int err) {
    // ho hum, gone wrong somehow
    return err;
  } catch ( ... ) {
    // everything else
    //std::cout << "OFX Plugin error" << std::endl;
    return kOfxStatErrUnknown;
  }
    
  // other actions to take the default value
  return kOfxStatReplyDefault;
}

// function to set the host structure
static void
setHostFunc(OfxHost *hostStruct)
{
  gHost = hostStruct;
}

////////////////////////////////////////////////////////////////////////////////
// the plugin struct 
static OfxPlugin basicPlugin = 
{       
  kOfxImageEffectPluginApi,
  1,
  "org.ntech.kinetix.ofx.cpu-invert-smoke-test",
  1,
  0,
  setHostFunc,
  pluginMain
};
   
// the two mandated functions
EXPORT OfxPlugin *
OfxGetPlugin(int nth)
{
  if(nth == 0)
    return &basicPlugin;
  return 0;
}
 
EXPORT int
OfxGetNumberOfPlugins(void)
{       
  return 1;
}
