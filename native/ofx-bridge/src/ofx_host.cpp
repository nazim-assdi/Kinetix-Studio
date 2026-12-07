#include <algorithm>
#include <array>
#include <cstdarg>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <iostream>
#include <memory>
#include <map>
#include <cmath>
#include <cstdio>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

#include "ofxCore.h"
#include "ofxImageEffect.h"
#include "ofxParam.h"
#include "ofxPixels.h"
#include "ofxDrawSuite.h"

// HostSupport headers are order-dependent: Property, Plugin and API cache
// definitions must be visible before clip, image-effect and API headers.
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

struct KinetixDrawCommand {
  int kind = 0; // 0 = primitive, 1 = text
  int primitive = 0;
  std::vector<OfxPointD> points;
  OfxRGBAColourF colour{1.0f, 1.0f, 1.0f, 1.0f};
  float lineWidth = 1.0f;
  int stipple = kOfxDrawLineStipplePatternSolid;
  std::string text;
  int alignment = kOfxDrawTextAlignmentLeft | kOfxDrawTextAlignmentBaseline;
};

struct KinetixDrawCapture {
  bool active = false;
  OfxRGBAColourF colour{1.0f, 1.0f, 1.0f, 1.0f};
  float lineWidth = 1.0f;
  int stipple = kOfxDrawLineStipplePatternSolid;
  std::vector<KinetixDrawCommand> commands;
};

struct OfxDrawContext {
  KinetixDrawCapture* capture = nullptr;
};

namespace {
struct RenderContext {
  int width = 0;
  int height = 0;
  double fps = 30.0;
  double duration = 1.0;
  double time = 0.0;
  std::uint64_t frameSerial = 0;
  std::vector<unsigned char> input;
  std::vector<unsigned char> output;
  std::map<std::string, std::vector<unsigned char>> auxiliaryInputs;
  std::map<std::string, std::vector<double>> overrides;
  std::map<std::string, std::string> stringOverrides;
  std::string lastError;
};

static std::vector<std::string> split(const std::string& value, char delimiter) {
  std::vector<std::string> result;
  std::stringstream stream(value);
  std::string part;
  while (std::getline(stream, part, delimiter)) result.push_back(part);
  return result;
}

static KinetixDrawCapture* activeDrawCapture(OfxDrawContextHandle handle) {
  auto* drawContext = reinterpret_cast<OfxDrawContext*>(handle);
  if (!drawContext || !drawContext->capture || !drawContext->capture->active) return nullptr;
  return drawContext->capture;
}

static OfxStatus drawGetColour(OfxDrawContextHandle handle, OfxStandardColour standard, OfxRGBAColourF* colour) {
  if (!activeDrawCapture(handle)) return kOfxStatFailed;
  if (!colour || standard < kOfxStandardColourOverlayBackground || standard > kOfxStandardColourOverlayText) return kOfxStatErrValue;
  static const OfxRGBAColourF palette[] = {
    {0.08f, 0.09f, 0.11f, 1.0f}, {0.25f, 0.68f, 1.0f, 1.0f},
    {1.0f, 0.78f, 0.22f, 1.0f}, {0.76f, 0.78f, 0.82f, 1.0f},
    {0.35f, 0.72f, 1.0f, 1.0f}, {0.18f, 0.42f, 0.75f, 0.25f},
    {1.0f, 1.0f, 1.0f, 1.0f}
  };
  *colour = palette[static_cast<std::size_t>(standard)];
  return kOfxStatOK;
}

static OfxStatus drawSetColour(OfxDrawContextHandle handle, const OfxRGBAColourF* colour) {
  auto* capture = activeDrawCapture(handle);
  if (!capture || !colour) return kOfxStatFailed;
  if (!std::isfinite(colour->r) || !std::isfinite(colour->g) ||
      !std::isfinite(colour->b) || !std::isfinite(colour->a)) return kOfxStatErrValue;
  capture->colour = *colour;
  return kOfxStatOK;
}

static OfxStatus drawSetLineWidth(OfxDrawContextHandle handle, float width) {
  auto* capture = activeDrawCapture(handle);
  if (!capture) return kOfxStatFailed;
  if (!std::isfinite(width) || width < 0.0f || width > 64.0f) return kOfxStatErrValue;
  capture->lineWidth = width;
  return kOfxStatOK;
}

static OfxStatus drawSetLineStipple(OfxDrawContextHandle handle, OfxDrawLineStipplePattern pattern) {
  auto* capture = activeDrawCapture(handle);
  if (!capture) return kOfxStatFailed;
  if (pattern < kOfxDrawLineStipplePatternSolid || pattern > kOfxDrawLineStipplePatternDotDash) return kOfxStatErrValue;
  capture->stipple = static_cast<int>(pattern);
  return kOfxStatOK;
}

static bool validPrimitivePoints(OfxDrawPrimitive primitive, int count) {
  switch (primitive) {
    case kOfxDrawPrimitiveLines: return count >= 2 && count % 2 == 0;
    case kOfxDrawPrimitiveLineStrip:
    case kOfxDrawPrimitiveLineLoop: return count >= 2;
    case kOfxDrawPrimitiveRectangle:
    case kOfxDrawPrimitiveEllipse: return count == 2;
    case kOfxDrawPrimitivePolygon: return count >= 3;
    default: return false;
  }
}

static OfxStatus drawPrimitive(OfxDrawContextHandle handle, OfxDrawPrimitive primitive, const OfxPointD* points, int pointCount) {
  auto* capture = activeDrawCapture(handle);
  if (!capture) return kOfxStatFailed;
  if (!points || pointCount > 1024 || !validPrimitivePoints(primitive, pointCount)) return kOfxStatErrValue;
  if (capture->commands.size() >= 512) return kOfxStatFailed;
  KinetixDrawCommand command;
  command.kind = 0;
  command.primitive = static_cast<int>(primitive);
  command.colour = capture->colour;
  command.lineWidth = capture->lineWidth;
  command.stipple = capture->stipple;
  command.points.reserve(static_cast<std::size_t>(pointCount));
  for (int i = 0; i < pointCount; ++i) {
    if (!std::isfinite(points[i].x) || !std::isfinite(points[i].y) ||
        std::abs(points[i].x) > 1.0e7 || std::abs(points[i].y) > 1.0e7) return kOfxStatErrValue;
    command.points.push_back(points[i]);
  }
  capture->commands.push_back(std::move(command));
  return kOfxStatOK;
}

static OfxStatus drawText(OfxDrawContextHandle handle, const char* text, const OfxPointD* position, int alignment) {
  auto* capture = activeDrawCapture(handle);
  if (!capture) return kOfxStatFailed;
  if (!text || !position || !std::isfinite(position->x) || !std::isfinite(position->y) ||
      std::abs(position->x) > 1.0e7 || std::abs(position->y) > 1.0e7 ||
      (alignment & ~0x1f) != 0) return kOfxStatErrValue;
  const std::size_t length = std::strlen(text);
  if (length > 4096 || capture->commands.size() >= 512) return kOfxStatErrValue;
  KinetixDrawCommand command;
  command.kind = 1;
  command.points.push_back(*position);
  command.colour = capture->colour;
  command.lineWidth = capture->lineWidth;
  command.stipple = capture->stipple;
  command.text.assign(text, length);
  command.alignment = alignment;
  capture->commands.push_back(std::move(command));
  return kOfxStatOK;
}

static const OfxDrawSuiteV1 gDrawSuite = {
  drawGetColour,
  drawSetColour,
  drawSetLineWidth,
  drawSetLineStipple,
  drawPrimitive,
  drawText
};

static bool parseFinite(const std::string& value, double& out) {
  try {
    std::size_t used = 0;
    const double parsed = std::stod(value, &used);
    if (used != value.size() || !std::isfinite(parsed)) return false;
    out = parsed;
    return true;
  } catch (...) {
    return false;
  }
}

static void parseOverrides(const std::string& text, RenderContext& context) {
  // Compact, non-JSON transport: name=number[,number...];name2=value
  for (const auto& entry : split(text, ';')) {
    const auto equals = entry.find('=');
    if (equals == std::string::npos || equals == 0) continue;
    const std::string name = entry.substr(0, equals);
    const std::string raw = entry.substr(equals + 1);
    std::vector<double> values;
    bool numeric = true;
    for (const auto& token : split(raw, ',')) {
      double value = 0.0;
      if (!parseFinite(token, value)) { numeric = false; break; }
      values.push_back(value);
    }
    if (numeric && !values.empty() && values.size() <= 4) {
      context.overrides[name] = std::move(values);
    } else if (raw.size() <= 4096) {
      context.stringOverrides[name] = raw;
    }
  }
}

class KinetixEffectInstance;

class KinetixImage final : public OFX::Host::ImageEffect::Image {
public:
  KinetixImage(OFX::Host::ImageEffect::ClipInstance& clip,
               RenderContext& context,
               bool outputImage,
               std::vector<unsigned char>* connectedInput = nullptr)
    : OFX::Host::ImageEffect::Image(
        clip,
        1.0,
        1.0,
        (outputImage ? context.output.data() : (connectedInput ? connectedInput->data() : context.input.data())),
        OfxRectI{0, 0, context.width, context.height},
        OfxRectI{0, 0, context.width, context.height},
        context.width * 4,
        kOfxImageFieldNone,
        std::string(outputImage ? "kinetix-output-" : "kinetix-input-") + std::to_string(context.time))
  {
  }
};

class KinetixClip final : public OFX::Host::ImageEffect::ClipInstance {
  RenderContext& _context;
  std::string _name;
  KinetixImage* _output = nullptr;

public:
  KinetixClip(KinetixEffectInstance* effect,
              OFX::Host::ImageEffect::ClipDescriptor& descriptor,
              RenderContext& context);

  ~KinetixClip() override {
    if (_output) _output->releaseReference();
  }

  const std::string& getUnmappedBitDepth() const override {
    static const std::string value(kOfxBitDepthByte);
    return value;
  }
  const std::string& getUnmappedComponents() const override {
    static const std::string value(kOfxImageComponentRGBA);
    return value;
  }
  const std::string& getPremult() const override {
    static const std::string value(kOfxImageUnPreMultiplied);
    return value;
  }
  double getAspectRatio() const override { return 1.0; }
  double getFrameRate() const override { return _context.fps; }
  void getFrameRange(double& start, double& end) const override {
    start = 0.0;
    end = std::max(1.0, _context.duration * _context.fps);
  }
  const std::string& getFieldOrder() const override {
    static const std::string value(kOfxImageFieldNone);
    return value;
  }
  bool getConnected() const override {
    if (isOutput() || _name == kOfxImageEffectSimpleSourceClipName) return true;
    return _context.auxiliaryInputs.find(_name) != _context.auxiliaryInputs.end();
  }
  double getUnmappedFrameRate() const override { return _context.fps; }
  void getUnmappedFrameRange(double& start, double& end) const override {
    getFrameRange(start, end);
  }
  bool getContinuousSamples() const override { return true; }
  OfxRectD getRegionOfDefinition(OfxTime) const override {
    return OfxRectD{0.0, 0.0, static_cast<double>(_context.width), static_cast<double>(_context.height)};
  }
  OFX::Host::ImageEffect::Image* getImage(OfxTime, const OfxRectD*) override {
    if (isOutput()) {
      if (!_output) _output = new KinetixImage(*this, _context, true);
      _output->addReference();
      return _output;
    }
    if (_name == kOfxImageEffectSimpleSourceClipName) return new KinetixImage(*this, _context, false);
    const auto input = _context.auxiliaryInputs.find(_name);
    if (input == _context.auxiliaryInputs.end()) return nullptr;
    return new KinetixImage(*this, _context, false, &input->second);
  }
  KinetixImage* outputImage() const { return _output; }
};

class KinetixParam final : public OFX::Host::Param::Instance {
  RenderContext& _context;
  std::array<double, 4> _values{0.0, 0.0, 0.0, 1.0};
  std::string _stringValue;
  std::uint64_t _lastFrameSerial = 0;

  int dimensions() const {
    const auto& type = getType();
    if (type == kOfxParamTypeRGBA) return 4;
    if (type == kOfxParamTypeRGB || type == kOfxParamTypeDouble3D || type == kOfxParamTypeInteger3D) return 3;
    if (type == kOfxParamTypeDouble2D || type == kOfxParamTypeInteger2D) return 2;
    return 1;
  }
  bool integerType() const {
    const auto& type = getType();
    return type == kOfxParamTypeInteger || type == kOfxParamTypeBoolean ||
      type == kOfxParamTypeChoice || type == kOfxParamTypeInteger2D ||
      type == kOfxParamTypeInteger3D;
  }
  void loadDefault() {
    const auto& props = getProperties();
    if (getType() == kOfxParamTypeString || getType() == kOfxParamTypeStrChoice) {
      try { _stringValue = props.getStringProperty(kOfxParamPropDefault); } catch (...) { _stringValue.clear(); }
    } else {
      for (int i = 0; i < dimensions(); ++i) {
        try {
          _values[static_cast<std::size_t>(i)] = integerType()
            ? static_cast<double>(props.getIntProperty(kOfxParamPropDefault, i))
            : props.getDoubleProperty(kOfxParamPropDefault, i);
        } catch (...) {
          _values[static_cast<std::size_t>(i)] = (i == 3 && getType() == kOfxParamTypeRGBA) ? 1.0 : 0.0;
        }
      }
    }
    const auto overrideIt = _context.overrides.find(getName());
    if (overrideIt != _context.overrides.end()) {
      for (std::size_t i = 0; i < std::min<std::size_t>(overrideIt->second.size(), static_cast<std::size_t>(dimensions())); ++i) {
        _values[i] = overrideIt->second[i];
      }
    }
    const auto stringIt = _context.stringOverrides.find(getName());
    if (stringIt != _context.stringOverrides.end()) _stringValue = stringIt->second;
  }

public:
  KinetixParam(OFX::Host::Param::Descriptor& descriptor,
               OFX::Host::Param::SetInstance* owner,
               RenderContext& context)
    : OFX::Host::Param::Instance(descriptor, owner), _context(context) {
    loadDefault();
    _lastFrameSerial = _context.frameSerial;
  }

  void refreshForCurrentFrame() {
    if (_lastFrameSerial == _context.frameSerial) return;
    const auto overrideIt = _context.overrides.find(getName());
    if (overrideIt != _context.overrides.end()) {
      for (std::size_t i = 0; i < std::min<std::size_t>(
          overrideIt->second.size(), static_cast<std::size_t>(dimensions())); ++i) {
        _values[i] = overrideIt->second[i];
      }
    }
    const auto stringIt = _context.stringOverrides.find(getName());
    if (stringIt != _context.stringOverrides.end()) _stringValue = stringIt->second;
    _lastFrameSerial = _context.frameSerial;
  }

  OfxStatus getV(va_list args) override {
    refreshForCurrentFrame();
    if (getType() == kOfxParamTypeString || getType() == kOfxParamTypeStrChoice) {
      auto destination = va_arg(args, char**);
      if (!destination) return kOfxStatErrBadHandle;
      *destination = const_cast<char*>(_stringValue.c_str());
      return kOfxStatOK;
    }
    const int count = dimensions();
    for (int i = 0; i < count; ++i) {
      if (integerType()) {
        auto destination = va_arg(args, int*);
        if (!destination) return kOfxStatErrBadHandle;
        *destination = static_cast<int>(std::llround(_values[static_cast<std::size_t>(i)]));
      } else {
        auto destination = va_arg(args, double*);
        if (!destination) return kOfxStatErrBadHandle;
        *destination = _values[static_cast<std::size_t>(i)];
      }
    }
    return kOfxStatOK;
  }

  OfxStatus getV(OfxTime, va_list args) override { return getV(args); }

  OfxStatus setV(va_list args) override {
    if (getType() == kOfxParamTypeString || getType() == kOfxParamTypeStrChoice) {
      const char* value = va_arg(args, const char*);
      if (!value) return kOfxStatErrBadHandle;
      _stringValue.assign(value, std::min<std::size_t>(std::strlen(value), 4096));
      return kOfxStatOK;
    }
    const int count = dimensions();
    for (int i = 0; i < count; ++i) {
      if (integerType()) {
        auto value = va_arg(args, int);
        _values[static_cast<std::size_t>(i)] = static_cast<double>(value);
      } else {
        _values[static_cast<std::size_t>(i)] = va_arg(args, double);
      }
    }
    return kOfxStatOK;
  }

  OfxStatus setV(OfxTime, va_list args) override { return setV(args); }
  OfxStatus deriveV(OfxTime time, va_list args) override { return getV(time, args); }
  OfxStatus integrateV(OfxTime, OfxTime time2, va_list args) override { return getV(time2, args); }
};

class KinetixEffectInstance final : public OFX::Host::ImageEffect::Instance {
  RenderContext& _context;
  double _timelineTime = 0.0;

public:
  KinetixEffectInstance(OFX::Host::ImageEffect::ImageEffectPlugin* plugin,
                        OFX::Host::ImageEffect::Descriptor& descriptor,
                        const std::string& contextName,
                        RenderContext& context)
    : OFX::Host::ImageEffect::Instance(plugin, descriptor, contextName, false),
      _context(context) {}

  const std::string& getDefaultOutputFielding() const override {
    static const std::string value(kOfxImageFieldNone);
    return value;
  }
  OFX::Host::ImageEffect::ClipInstance* newClipInstance(
      OFX::Host::ImageEffect::Instance*,
      OFX::Host::ImageEffect::ClipDescriptor* descriptor,
      int) override {
    if (!descriptor) return nullptr;
    return new KinetixClip(this, *descriptor, _context);
  }
  OfxStatus vmessage(const char*, const char*, const char* format, va_list args) override {
    char buffer[2048]{};
    std::vsnprintf(buffer, sizeof(buffer), format ? format : "", args);
    _context.lastError = buffer;
    std::cerr << "[OpenFX] " << buffer << "\n";
    return kOfxStatOK;
  }
  OfxStatus setPersistentMessage(const char* type, const char* id, const char* format, va_list args) override {
    return vmessage(type, id, format, args);
  }
  OfxStatus clearPersistentMessage() override { return kOfxStatOK; }
  void getProjectSize(double& x, double& y) const override {
    x = _context.width; y = _context.height;
  }
  void getProjectOffset(double& x, double& y) const override { x = 0.0; y = 0.0; }
  void getProjectExtent(double& x, double& y) const override {
    x = _context.width; y = _context.height;
  }
  double getProjectPixelAspectRatio() const override { return 1.0; }
  double getEffectDuration() const override { return _context.duration * _context.fps; }
  double getFrameRate() const override { return _context.fps; }
  double getFrameRecursive() const override { return _context.time * _context.fps; }
  void getRenderScaleRecursive(double& x, double& y) const override { x = 1.0; y = 1.0; }
  OFX::Host::Param::Instance* newParam(const std::string&, OFX::Host::Param::Descriptor& descriptor) override {
    const auto& type = descriptor.getType();
    if (type == kOfxParamTypeGroup) return new OFX::Host::Param::GroupInstance(descriptor, this);
    if (type == kOfxParamTypePage) return new OFX::Host::Param::PageInstance(descriptor, this);
    if (type == kOfxParamTypePushButton) return new OFX::Host::Param::PushbuttonInstance(descriptor, this);
    if (type == kOfxParamTypeCustom || type == kOfxParamTypeBytes) return nullptr;
    return new KinetixParam(descriptor, this, _context);
  }
  OfxStatus editBegin(const std::string&) override { return kOfxStatOK; }
  OfxStatus editEnd() override { return kOfxStatOK; }
  void progressStart(const std::string&, const std::string&) override {}
  void progressEnd() override {}
  bool progressUpdate(double) override { return true; }
  double timeLineGetTime() override { return _timelineTime; }
  void timeLineGotoTime(double time) override { _timelineTime = time; }
  void timeLineGetBounds(double& start, double& end) override {
    start = 0.0; end = _context.duration * _context.fps;
  }
};

KinetixClip::KinetixClip(KinetixEffectInstance* effect,
                         OFX::Host::ImageEffect::ClipDescriptor& descriptor,
                         RenderContext& context)
  : OFX::Host::ImageEffect::ClipInstance(effect, descriptor),
    _context(context), _name(descriptor.getName()) {}

class KinetixHost final : public OFX::Host::ImageEffect::Host {
  RenderContext& _context;

public:
  const void* fetchSuite(const char* suiteName, int suiteVersion) override {
    if (suiteName && std::strcmp(suiteName, kOfxDrawSuite) == 0) {
      return suiteVersion == 1 ? static_cast<const void*>(&gDrawSuite) : nullptr;
    }
    return OFX::Host::ImageEffect::Host::fetchSuite(suiteName, suiteVersion);
  }

  explicit KinetixHost(RenderContext& context) : _context(context) {
    _properties.setIntProperty(kOfxPropAPIVersion, 1, 0);
    _properties.setIntProperty(kOfxPropAPIVersion, 5, 1);
    _properties.setStringProperty(kOfxPropName, "Kinetix Studio");
    _properties.setStringProperty(kOfxPropLabel, "Kinetix Studio OpenFX CPU Host");
    _properties.setIntProperty(kOfxPropVersion, 1, 0);
    _properties.setIntProperty(kOfxPropVersion, 0, 1);
    _properties.setStringProperty(kOfxPropVersionLabel, "1.0");
    _properties.setIntProperty(kOfxImageEffectHostPropIsBackground, 0);
    _properties.setIntProperty(kOfxImageEffectPropSupportsOverlays, 1);
    _properties.setIntProperty(kOfxImageEffectPropSupportsMultiResolution, 0);
    _properties.setIntProperty(kOfxImageEffectPropSupportsTiles, 0);
    _properties.setIntProperty(kOfxImageEffectPropTemporalClipAccess, 0);
    _properties.setStringProperty(kOfxImageEffectPropSupportedComponents, kOfxImageComponentRGBA, 0);
    _properties.setStringProperty(kOfxImageEffectPropSupportedContexts, kOfxImageEffectContextFilter, 0);
    _properties.setStringProperty(kOfxImageEffectPropSupportedContexts, kOfxImageEffectContextGenerator, 1);
    _properties.setStringProperty(kOfxImageEffectPropSupportedContexts, kOfxImageEffectContextTransition, 2);
    _properties.setStringProperty(kOfxImageEffectPropSupportedContexts, kOfxImageEffectContextGeneral, 3);
    _properties.setIntProperty(kOfxImageEffectPropSupportsMultipleClipDepths, 0);
    _properties.setIntProperty(kOfxImageEffectPropSupportsMultipleClipPARs, 0);
    _properties.setIntProperty(kOfxImageEffectPropSetableFrameRate, 0);
    _properties.setIntProperty(kOfxImageEffectPropSetableFielding, 0);
    _properties.setIntProperty(kOfxParamHostPropSupportsCustomInteract, 0);
    _properties.setIntProperty(kOfxParamHostPropSupportsStringAnimation, 0);
    _properties.setIntProperty(kOfxParamHostPropSupportsChoiceAnimation, 0);
    _properties.setIntProperty(kOfxParamHostPropSupportsBooleanAnimation, 0);
    _properties.setIntProperty(kOfxParamHostPropSupportsCustomAnimation, 0);
    _properties.setIntProperty(kOfxParamHostPropMaxParameters, -1);
    _properties.setIntProperty(kOfxParamHostPropMaxPages, 0);
    _properties.setIntProperty(kOfxParamHostPropPageRowColumnCount, 0, 0);
    _properties.setIntProperty(kOfxParamHostPropPageRowColumnCount, 0, 1);
  }

  OFX::Host::ImageEffect::Instance* newInstance(
      void* clientData,
      OFX::Host::ImageEffect::ImageEffectPlugin* plugin,
      OFX::Host::ImageEffect::Descriptor& descriptor,
      const std::string& contextName) override {
    auto* context = clientData ? static_cast<RenderContext*>(clientData) : &_context;
    return new KinetixEffectInstance(plugin, descriptor, contextName, *context);
  }
  OFX::Host::ImageEffect::Descriptor* makeDescriptor(
      OFX::Host::ImageEffect::ImageEffectPlugin* plugin) override {
    return new OFX::Host::ImageEffect::Descriptor(plugin);
  }
  OFX::Host::ImageEffect::Descriptor* makeDescriptor(
      const OFX::Host::ImageEffect::Descriptor& root,
      OFX::Host::ImageEffect::ImageEffectPlugin* plugin) override {
    return new OFX::Host::ImageEffect::Descriptor(root, plugin);
  }
  OFX::Host::ImageEffect::Descriptor* makeDescriptor(
      const std::string& bundlePath,
      OFX::Host::ImageEffect::ImageEffectPlugin* plugin) override {
    return new OFX::Host::ImageEffect::Descriptor(bundlePath, plugin);
  }
  OfxStatus vmessage(const char*, const char*, const char* format, va_list args) override {
    char buffer[2048]{};
    std::vsnprintf(buffer, sizeof(buffer), format ? format : "", args);
    std::cerr << "[OpenFX Host] " << buffer << "\n";
    return kOfxStatOK;
  }
  OfxStatus setPersistentMessage(const char* type, const char* id, const char* format, va_list args) override {
    return vmessage(type, id, format, args);
  }
  OfxStatus clearPersistentMessage() override { return kOfxStatOK; }
};

class KinetixOverlayInteract final : public OFX::Host::ImageEffect::OverlayInteract {
  RenderContext& _context;
  KinetixDrawCapture capture_;
  OfxDrawContext drawContext_{&capture_};

public:
  explicit KinetixOverlayInteract(OFX::Host::ImageEffect::Instance& effect, RenderContext& context)
    : OFX::Host::ImageEffect::OverlayInteract(effect, 8, true), _context(context) {}

  const std::vector<KinetixDrawCommand>& commands() const { return capture_.commands; }

  double _pixelScaleX = 1.0;
  double _pixelScaleY = 1.0;
  void getViewportSize(double& width, double& height) const override {
    width = static_cast<double>(_context.width);
    height = static_cast<double>(_context.height);
  }
  void getPixelScale(double& x, double& y) const override { x = _pixelScaleX; y = _pixelScaleY; }
  void getBackgroundColour(double& r, double& g, double& b) const override { r = 0.08; g = 0.09; b = 0.11; }
  bool getSuggestedColour(double&, double&, double&) const override { return false; }
  OfxStatus swapBuffers() override { return kOfxStatOK; }
  OfxStatus redraw() override { return kOfxStatOK; }

  OfxStatus callEntry(const char* action, OFX::Host::Property::Set* inArgs) override {
    const bool isDraw = action && std::strcmp(action, kOfxInteractActionDraw) == 0 && inArgs;
    capture_.active = isDraw;
    if (isDraw) {
      capture_.commands.clear();
      inArgs->setPointerProperty(kOfxInteractPropDrawContext, &drawContext_);
    }
    const OfxStatus status = OFX::Host::Interact::Instance::callEntry(action, inArgs);
    capture_.active = false;
    return status;
  }
};
} // namespace

namespace {
std::string jsonEscape(const std::string& value) {
  std::ostringstream escaped;
  for (unsigned char character : value) {
    switch (character) {
      case '"': escaped << "\\\""; break;
      case '\\': escaped << "\\\\"; break;
      case '\b': escaped << "\\b"; break;
      case '\f': escaped << "\\f"; break;
      case '\n': escaped << "\n"; break;
      case '\r': escaped << "\\r"; break;
      case '\t': escaped << "\\t"; break;
      default:
        if (character < 0x20) {
          const char* digits = "0123456789abcdef";
          escaped << "\\u00" << digits[(character >> 4) & 0x0f] << digits[character & 0x0f];
        } else escaped << static_cast<char>(character);
    }
  }
  return escaped.str();
}

static std::string serializeOverlayCommands(const KinetixOverlayInteract& overlay) {
  std::ostringstream json;
  json << "[";
  const auto& commands = overlay.commands();
  for (std::size_t index = 0; index < commands.size(); ++index) {
    if (index) json << ",";
    const auto& command = commands[index];
    json.precision(9);
    if (command.kind == 1) {
      const auto& point = command.points.front();
      json << "{\"kind\":\"text\",\"text\":\"" << jsonEscape(command.text)
           << "\",\"position\":[" << point.x << "," << point.y
           << "],\"alignment\":" << command.alignment;
    } else {
      json << "{\"kind\":\"primitive\",\"primitive\":" << command.primitive << ",\"points\":[";
      for (std::size_t pointIndex = 0; pointIndex < command.points.size(); ++pointIndex) {
        if (pointIndex) json << ",";
        json << "[" << command.points[pointIndex].x << "," << command.points[pointIndex].y << "]";
      }
      json << "]";
    }
    json << ",\"colour\":[" << command.colour.r << "," << command.colour.g
         << "," << command.colour.b << "," << command.colour.a
         << "],\"lineWidth\":" << command.lineWidth
         << ",\"stipple\":" << command.stipple << "}";
  }
  json << "]";
  return json.str();
}

int describeOpenFxPlugin(const std::string& folder, const std::string& identifier, const std::string& requestedContext) {
  RenderContext context;
  std::streambuf* originalStdout = std::cout.rdbuf();
  std::cout.rdbuf(std::cerr.rdbuf());
  try {
    OFX::Host::PluginCache::getPluginCache()->setCacheVersion("KinetixOpenFX1.5.1");
    KinetixHost host(context);
    OFX::Host::ImageEffect::PluginCache apiCache(host);
    apiCache.registerInCache(*OFX::Host::PluginCache::getPluginCache());
    auto* binaryCache = OFX::Host::PluginCache::getPluginCache();
    binaryCache->setPluginSeekEnabled(true);
    binaryCache->addFileToPath(folder, true);
    binaryCache->scanPluginFiles();

    auto* plugin = apiCache.getPluginById(identifier);
    if (!plugin) {
      throw std::runtime_error("OpenFX plugin identifier was not found: " + identifier);
    }

    const auto& availableContexts = plugin->getContexts();
    std::vector<std::string> contexts;
    for (const auto& supported : availableContexts) {
      if (supported == kOfxImageEffectContextFilter ||
          supported == kOfxImageEffectContextGenerator ||
          supported == kOfxImageEffectContextTransition ||
          supported == kOfxImageEffectContextGeneral) {
        contexts.push_back(supported);
      }
    }

    std::string contextName = requestedContext;
    if (contextName.empty()) {
      if (availableContexts.count(kOfxImageEffectContextFilter)) contextName = kOfxImageEffectContextFilter;
      else if (availableContexts.count(kOfxImageEffectContextGenerator)) contextName = kOfxImageEffectContextGenerator;
      else if (availableContexts.count(kOfxImageEffectContextTransition)) contextName = kOfxImageEffectContextTransition;
      else if (availableContexts.count(kOfxImageEffectContextGeneral)) contextName = kOfxImageEffectContextGeneral;
      else if (!availableContexts.empty()) contextName = *availableContexts.begin();
    }

    auto* descriptor = plugin->getContext(contextName);
    if (!descriptor) {
      throw std::runtime_error("OpenFX plugin does not expose the requested context: " + contextName);
    }

    std::vector<std::string> clips;
    for (const auto* clip : descriptor->getClipsByOrder()) {
      if (!clip) continue;
      std::ostringstream item;
      item << "{\"name\":\"" << jsonEscape(clip->getName())
           << "\",\"label\":\"" << jsonEscape(clip->getLabel())
           << "\",\"isOutput\":" << (clip->isOutput() ? "true" : "false")
           << ",\"isOptional\":" << (clip->isOptional() ? "true" : "false")
           << ",\"isMask\":" << (clip->isMask() ? "true" : "false") << "}";
      clips.push_back(item.str());
      if (clips.size() >= 32) break;
    }

    std::vector<std::string> parameters;
    for (const auto* parameter : descriptor->getParamList()) {
      if (!parameter) continue;
      const std::string type = parameter->getType();
      const bool isInteger = type == kOfxParamTypeInteger ||
        type == kOfxParamTypeBoolean || type == kOfxParamTypeChoice;
      if (!isInteger && type != kOfxParamTypeDouble) continue;
      if (parameter->getSecret()) continue;

      const auto& properties = parameter->getProperties();
      double defaultValue = 0.0;
      double minimum = isInteger ? -1000.0 : -10000.0;
      double maximum = isInteger ? 1000.0 : 10000.0;
      double step = isInteger ? 1.0 : 0.01;
      try {
        defaultValue = isInteger
          ? static_cast<double>(properties.getIntProperty(kOfxParamPropDefault))
          : properties.getDoubleProperty(kOfxParamPropDefault);
      } catch (...) {}
      try {
        minimum = isInteger
          ? static_cast<double>(properties.getIntProperty(kOfxParamPropMin))
          : properties.getDoubleProperty(kOfxParamPropMin);
      } catch (...) {}
      try {
        maximum = isInteger
          ? static_cast<double>(properties.getIntProperty(kOfxParamPropMax))
          : properties.getDoubleProperty(kOfxParamPropMax);
      } catch (...) {}
      try {
        const double increment = properties.getDoubleProperty(kOfxParamPropIncrement);
        if (std::isfinite(increment) && increment > 0.0) step = increment;
      } catch (...) {}

      if (!std::isfinite(defaultValue)) defaultValue = 0.0;
      if (!std::isfinite(minimum)) minimum = isInteger ? -1000.0 : -10000.0;
      if (!std::isfinite(maximum) || maximum <= minimum) maximum = isInteger ? 1000.0 : 10000.0;
      defaultValue = std::max(minimum, std::min(maximum, defaultValue));
      std::string label = parameter->getLabel();
      if (label.empty()) label = parameter->getName();

      std::ostringstream item;
      item.precision(12);
      item << "{\"id\":\"" << jsonEscape(parameter->getName())
           << "\",\"label\":\"" << jsonEscape(label)
           << "\",\"type\":\"" << jsonEscape(type)
           << "\",\"defaultValue\":" << defaultValue
           << ",\"min\":" << minimum
           << ",\"max\":" << maximum
           << ",\"step\":" << step << "}";
      parameters.push_back(item.str());
      if (parameters.size() >= 128) break;
    }

    std::ostringstream json;
    json << "{\"ok\":true,\"identifier\":\"" << jsonEscape(identifier)
         << "\",\"label\":\"" << jsonEscape(descriptor->getLabel())
         << "\",\"context\":\"" << jsonEscape(contextName)
         << "\",\"contexts\":[";
    for (std::size_t index = 0; index < contexts.size(); ++index) {
      if (index) json << ',';
      json << "\"" << jsonEscape(contexts[index]) << "\"";
    }
    json << "],\"clips\":[";
    for (std::size_t index = 0; index < clips.size(); ++index) {
      if (index) json << ',';
      json << clips[index];
    }
    json << "],\"parameters\":[";
    for (std::size_t index = 0; index < parameters.size(); ++index) {
      if (index) json << ',';
      json << parameters[index];
    }
    json << "]}";

    OFX::Host::PluginCache::clearPluginCache();
    std::cout.rdbuf(originalStdout);
    std::cout << json.str() << "\n";
    return 0;
  } catch (const std::exception& error) {
    std::cerr << "OpenFX descriptor query failed: " << error.what() << "\n";
    OFX::Host::PluginCache::clearPluginCache();
    std::cout.rdbuf(originalStdout);
    return 5;
  } catch (...) {
    std::cerr << "OpenFX descriptor query failed with an unknown exception.\n";
    OFX::Host::PluginCache::clearPluginCache();
    std::cout.rdbuf(originalStdout);
    return 6;
  }
}

static bool acceptedOfxStatus(OfxStatus status) {
  return status == kOfxStatOK || status == kOfxStatReplyDefault;
}

// Keep the OFX binary cache and host alive in --serve mode. Individual effect
// instances are still scoped to one frame so transient plugin state cannot leak
// across unrelated timeline frames; loading/scanning the plugin binary is done
// once for the lifetime of this isolated worker process.
static std::string renderPersistentFrame(
    OFX::Host::ImageEffect::Instance& instance,
    KinetixOverlayInteract* overlay,
    RenderContext& context,
    std::string& overlayJson) {
  overlayJson = "[]";
  try {
    OfxStatus status = kOfxStatOK;
    const OfxPointD scale{1.0, 1.0};
    const OfxRectI renderWindow{0, 0, context.width, context.height};
    const OfxRectD renderRoi{
      0.0, 0.0, static_cast<double>(context.width), static_cast<double>(context.height)
    };
    const OfxTime frame = context.time * context.fps;
    status = instance.beginRenderAction(frame, frame, 1.0, false, scale, true, false);
    if (!acceptedOfxStatus(status)) {
      return "OpenFX begin-render action failed: " + std::to_string(status);
    }

    std::map<OFX::Host::ImageEffect::ClipInstance*, OfxRectD> rois;
    status = instance.getRegionOfInterestAction(frame, scale, renderRoi, rois);
    if (!acceptedOfxStatus(status)) {
      instance.endRenderAction(frame, frame, 1.0, false, scale, true, false);
      return "OpenFX region-of-interest action failed: " + std::to_string(status);
    }

    status = instance.renderAction(
      frame, kOfxImageFieldNone, renderWindow, scale, true, false, false);
    const OfxStatus endStatus = instance.endRenderAction(
      frame, frame, 1.0, false, scale, true, false);
    if (!acceptedOfxStatus(status)) {
      return "OpenFX frame render failed: " + std::to_string(status);
    }
    if (!acceptedOfxStatus(endStatus)) {
      return "OpenFX end-render action failed: " + std::to_string(endStatus);
    }

    // OverlayInteractV2 is hosted through the API-independent DrawSuite. The
    // captured primitives are returned beside the frame for the preview canvas;
    // they are never burned into export pixels.
    if (overlay && overlay->getState() == OFX::Host::Interact::eCreated) {
      const OfxStatus overlayDraw = overlay->drawAction(frame, scale);
      if (acceptedOfxStatus(overlayDraw)) overlayJson = serializeOverlayCommands(*overlay);
    }
    return {};
  } catch (const OFX::Host::Property::Exception& error) {
    return "OpenFX property-suite error: " + std::to_string(error.getStatus());
  } catch (const std::exception& error) {
    return std::string("OpenFX frame failed: ") + error.what();
  } catch (...) {
    return "OpenFX frame failed with an unknown native exception.";
  }
}

static std::string protocolSafeMessage(const std::string& message) {
  std::string safe;
  safe.reserve(std::min<std::size_t>(message.size(), 1024));
  for (char value : message) {
    if (safe.size() >= 1024) break;
    safe += (value == '\r' || value == '\n' || value == '\t') ? ' ' : value;
  }
  return safe;
}

static int servePersistentOpenFxWorker(
    const std::string& folder,
    const std::string& identifier,
    int width,
    int height,
    const std::string& contextName) {
  RenderContext context;
  context.width = width;
  context.height = height;
  const std::size_t pixels = static_cast<std::size_t>(width) * static_cast<std::size_t>(height);
  if (width < 1 || height < 1 || width > 3840 || height > 2160 || pixels > 4'000'000) {
    std::cerr << "Persistent OpenFX worker dimensions exceed the 4-megapixel CPU limit.\n";
    return 2;
  }
  const std::size_t expectedBytes = pixels * 4;
  context.input.resize(expectedBytes);
  context.output.resize(expectedBytes);

  std::streambuf* protocolStdout = std::cout.rdbuf();
  std::cout.rdbuf(std::cerr.rdbuf());
  try {
    OFX::Host::PluginCache::getPluginCache()->setCacheVersion("KinetixOpenFX1.5.1");
    KinetixHost host(context);
    OFX::Host::ImageEffect::PluginCache apiCache(host);
    apiCache.registerInCache(*OFX::Host::PluginCache::getPluginCache());

    OFX::Host::PluginCache* binaryCache = OFX::Host::PluginCache::getPluginCache();
    binaryCache->setPluginSeekEnabled(true);
    binaryCache->addFileToPath(folder, true);
    binaryCache->scanPluginFiles();

    OFX::Host::ImageEffect::ImageEffectPlugin* plugin = apiCache.getPluginById(identifier);
    if (!plugin) {
      throw std::runtime_error("OpenFX plugin identifier was not found: " + identifier);
    }

    if (!plugin->getContext(contextName)) {
      throw std::runtime_error("OpenFX plugin does not expose the requested context: " + contextName);
    }
    std::cerr << "[OFX worker] plug-in context loaded\\n";

    // The effect and overlay instances live for the entire worker lifetime.
    // Parameter overrides refresh once per frame; OFX interact state survives
    // pointer events and the following redraw actions.
    std::unique_ptr<OFX::Host::ImageEffect::Instance> persistentInstance(
      plugin->createInstance(contextName, &context));
    if (!persistentInstance) throw std::runtime_error("OpenFX effect instance could not be created.");
    const OfxStatus createStatus = persistentInstance->createInstanceAction();
    if (!acceptedOfxStatus(createStatus)) throw std::runtime_error("OpenFX create-instance action failed: " + std::to_string(createStatus));
    if (!persistentInstance->getClipPreferences()) throw std::runtime_error("OpenFX plugin rejected the host's byte-RGBA clip preferences.");
    std::cerr << "[OFX worker] persistent effect instance created\\n";

    std::unique_ptr<KinetixOverlayInteract> persistentOverlay;
    auto overlayCandidate = std::make_unique<KinetixOverlayInteract>(*persistentInstance, context);
    if (overlayCandidate->getState() == OFX::Host::Interact::eDescribed) {
      const OfxStatus overlayCreate = overlayCandidate->createInstanceAction();
      if (acceptedOfxStatus(overlayCreate)) persistentOverlay = std::move(overlayCandidate);
    }
    std::cerr << "[OFX worker] persistent overlay instance "
              << (persistentOverlay ? "created" : "not supported") << "\\n";

    std::cout.rdbuf(protocolStdout);
    std::cout << "READY\n";
    std::cout.flush();
    std::cout.rdbuf(std::cerr.rdbuf());

    std::string header;
    while (std::getline(std::cin, header)) {
      const auto fields = split(header, '\t');
      if (fields.size() != 7) {
        std::cout.rdbuf(protocolStdout);
        std::cout << "ERR\tInvalid persistent OpenFX frame header.\n";
        std::cout.flush();
        std::cout.rdbuf(std::cerr.rdbuf());
        continue;
      }

      double fps = 0.0;
      double duration = 0.0;
      double time = 0.0;
      const bool validTiming =
        parseFinite(fields[0], fps) && parseFinite(fields[1], duration) &&
        parseFinite(fields[2], time) && fps > 0.0 && fps <= 120.0 &&
        duration > 0.0 && duration <= 3600.0 && time >= 0.0 && time <= duration;
      if (!validTiming) {
        std::cout.rdbuf(protocolStdout);
        std::cout << "ERR\tInvalid persistent OpenFX frame timing.\n";
        std::cout.flush();
        std::cout.rdbuf(std::cerr.rdbuf());
        continue;
      }

      context.fps = fps;
      context.duration = duration;
      context.time = time;
      const std::string& operation = fields[6];
      const bool isFrame = operation == "frame";
      if (isFrame) {
        context.frameSerial++;
        context.overrides.clear();
        context.stringOverrides.clear();
        context.auxiliaryInputs.clear();
        parseOverrides(fields[3], context);
      }
      int auxiliaryCount = -1;
      try { auxiliaryCount = std::stoi(fields[4]); } catch (...) {}
      const auto auxiliaryNames = fields[5] == "-" ? std::vector<std::string>{} : split(fields[5], ',');
      if (auxiliaryCount < 0 || auxiliaryCount > 16 || static_cast<std::size_t>(auxiliaryCount) != auxiliaryNames.size()) {
        std::cout.rdbuf(protocolStdout);
        std::cout << "ERR\tInvalid auxiliary OpenFX input count.\n";
        std::cout.flush();
        std::cout.rdbuf(std::cerr.rdbuf());
        continue;
      }
      bool invalidAuxiliary = false;
      for (const auto& name : auxiliaryNames) {
        if (name.empty() || name.size() > 128 || name == kOfxImageEffectOutputClipName ||
            name == kOfxImageEffectSimpleSourceClipName || name.find_first_of("\t\r\n,;") != std::string::npos) invalidAuxiliary = true;
      }
      if (invalidAuxiliary) {
        std::cout.rdbuf(protocolStdout);
        std::cout << "ERR\tInvalid auxiliary OpenFX clip name.\n";
        std::cout.flush();
        std::cout.rdbuf(std::cerr.rdbuf());
        continue;
      }
      if (!isFrame) {
        const auto eventFields = split(operation, ',');
        double x = 0.0;
        double y = 0.0;
        double pressure = 0.0;
        if (eventFields.size() != 4 || auxiliaryCount != 0 ||
            !parseFinite(eventFields[1], x) || !parseFinite(eventFields[2], y) ||
            !parseFinite(eventFields[3], pressure) ||
            x < 0.0 || y < 0.0 || x > context.width || y > context.height ||
            pressure < 0.0 || pressure > 1.0) {
          std::cout.rdbuf(protocolStdout);
          std::cout << "ERR\tInvalid OpenFX overlay pointer event.\n";
          std::cout.flush();
          std::cout.rdbuf(std::cerr.rdbuf());
          continue;
        }
        if (!persistentOverlay || persistentOverlay->getState() != OFX::Host::Interact::eCreated) {
          std::cout.rdbuf(protocolStdout);
          std::cout << "ERR\tThis OpenFX plug-in has no active OverlayInteract instance.\n";
          std::cout.flush();
          std::cout.rdbuf(std::cerr.rdbuf());
          continue;
        }
        const OfxPointD renderScale{1.0, 1.0};
        const OfxPointD penPosition{x, y};
        const OfxPointI viewportPosition{
          static_cast<int>(std::llround(x)), static_cast<int>(std::llround(y))
        };
        const OfxTime eventTime = context.time * context.fps;
        OfxStatus eventStatus = kOfxStatErrValue;
        std::cerr << "[OFX worker] pointer event " << eventFields[0] << " received\\n";
        if (eventFields[0] == "penDown") {
          eventStatus = persistentOverlay->penDownAction(eventTime, renderScale, penPosition, viewportPosition, pressure);
        } else if (eventFields[0] == "penMotion") {
          eventStatus = persistentOverlay->penMotionAction(eventTime, renderScale, penPosition, viewportPosition, pressure);
        } else if (eventFields[0] == "penUp") {
          eventStatus = persistentOverlay->penUpAction(eventTime, renderScale, penPosition, viewportPosition, pressure);
        }
        if (!acceptedOfxStatus(eventStatus)) {
          std::cout.rdbuf(protocolStdout);
          std::cout << "ERR\tOpenFX overlay pointer action failed: " << eventStatus << "\n";
          std::cout.flush();
          std::cout.rdbuf(std::cerr.rdbuf());
          continue;
        }
        std::cerr << "[OFX worker] pointer action returned " << eventStatus << "\\n";
        const OfxStatus drawStatus = persistentOverlay->drawAction(eventTime, renderScale);
        if (!acceptedOfxStatus(drawStatus)) {
          std::cout.rdbuf(protocolStdout);
          std::cout << "ERR\tOpenFX overlay redraw after pointer action failed: " << drawStatus << "\n";
          std::cout.flush();
          std::cout.rdbuf(std::cerr.rdbuf());
          continue;
        }
        const std::string eventOverlayJson = serializeOverlayCommands(*persistentOverlay);
        std::cout.rdbuf(protocolStdout);
        std::cout << "EVENT_OK\t" << eventOverlayJson.size() << "\n";
        std::cout.write(eventOverlayJson.data(), static_cast<std::streamsize>(eventOverlayJson.size()));
        std::cout.flush();
        std::cout.rdbuf(std::cerr.rdbuf());
        continue;
      }

      if (auxiliaryNames.empty() && auxiliaryCount == 0) {
        // No auxiliary clips are connected for this frame.
      }
      std::cin.read(reinterpret_cast<char*>(context.input.data()), static_cast<std::streamsize>(expectedBytes));
      if (static_cast<std::size_t>(std::cin.gcount()) != expectedBytes) {
        std::cerr << "Persistent OpenFX worker received a truncated RGBA frame.\n";
        break;
      }
      bool truncatedAuxiliary = false;
      for (const auto& name : auxiliaryNames) {
        auto& pixels = context.auxiliaryInputs[name];
        pixels.resize(expectedBytes);
        std::cin.read(reinterpret_cast<char*>(pixels.data()), static_cast<std::streamsize>(expectedBytes));
        if (static_cast<std::size_t>(std::cin.gcount()) != expectedBytes) { truncatedAuxiliary = true; break; }
      }
      if (truncatedAuxiliary) {
        std::cerr << "Persistent OpenFX worker received a truncated auxiliary clip frame.\n";
        break;
      }
      std::fill(context.output.begin(), context.output.end(), 0);

      std::string overlayJson = "[]";
      std::cerr << "[OFX worker] rendering frame at " << context.time << "\\n";
      const std::string renderError = renderPersistentFrame(*persistentInstance, persistentOverlay.get(), context, overlayJson);
      std::cerr << "[OFX worker] frame render " << (renderError.empty() ? "completed" : "failed") << "\\n";
      std::cout.rdbuf(protocolStdout);
      if (renderError.empty()) {
        std::cout << "OK\t" << expectedBytes << "\t" << overlayJson.size() << "\n";
        std::cout.write(overlayJson.data(), static_cast<std::streamsize>(overlayJson.size()));
        std::cout.write(
          reinterpret_cast<const char*>(context.output.data()),
          static_cast<std::streamsize>(context.output.size()));
      } else {
        std::cout << "ERR\t" << protocolSafeMessage(renderError) << "\n";
      }
      std::cout.flush();
      std::cout.rdbuf(std::cerr.rdbuf());
      if (!std::cout.good()) break;
    }

    // Destroy instances before unloading the plug-in binary: OverlayInteract's
    // destructor calls kOfxActionDestroyInstance through the plug-in entry point.
    persistentOverlay.reset();
    persistentInstance.reset();
    OFX::Host::PluginCache::clearPluginCache();
    std::cout.rdbuf(protocolStdout);
    return 0;
  } catch (const std::exception& error) {
    OFX::Host::PluginCache::clearPluginCache();
    std::cout.rdbuf(protocolStdout);
    std::cout << "ERROR\t" << protocolSafeMessage(error.what()) << "\n";
    std::cout.flush();
    return 3;
  } catch (...) {
    OFX::Host::PluginCache::clearPluginCache();
    std::cout.rdbuf(protocolStdout);
    std::cout << "ERROR\tPersistent OpenFX worker initialization failed.\n";
    std::cout.flush();
    return 4;
  }
}
} // namespace

int main(int argc, char** argv) {
#ifdef _WIN32
  // Raw RGBA frames are binary; disable CRT newline and Ctrl+Z translation.
  _setmode(_fileno(stdin), _O_BINARY);
  _setmode(_fileno(stdout), _O_BINARY);
#endif
  if ((argc == 4 || argc == 5) && std::string(argv[1]) == "--describe") {
    return describeOpenFxPlugin(argv[2], argv[3], argc == 5 ? argv[4] : "");
  }
  if ((argc == 6 || argc == 7) && std::string(argv[1]) == "--serve") {
    int width = 0;
    int height = 0;
    try {
      width = std::stoi(argv[4]);
      height = std::stoi(argv[5]);
    } catch (...) {
      std::cerr << "Invalid persistent OpenFX worker dimensions.\n";
      return 2;
    }
    const std::string contextName = argc == 7 ? argv[6] : kOfxImageEffectContextFilter;
    return servePersistentOpenFxWorker(argv[2], argv[3], width, height, contextName);
  }
  if (argc < 8 || argc > 9) {
    std::cerr << "Usage: kinetix-ofx-host <plugin-folder> <plugin-id> <width> <height> <fps> <duration> <time> [param-overrides]\n";
    return 2;
  }
  RenderContext context;
  try {
    context.width = std::stoi(argv[3]);
    context.height = std::stoi(argv[4]);
    context.fps = std::stod(argv[5]);
    context.duration = std::stod(argv[6]);
    context.time = std::stod(argv[7]);
  } catch (...) {
    std::cerr << "Invalid render dimensions or timing values.\n";
    return 2;
  }
  const std::size_t pixels = static_cast<std::size_t>(context.width) * static_cast<std::size_t>(context.height);
  if (context.width < 1 || context.height < 1 || context.width > 3840 || context.height > 2160 ||
      pixels > 4'000'000 || context.fps <= 0.0 || context.fps > 120.0 ||
      context.duration <= 0.0 || context.duration > 3600.0 ||
      context.time < 0.0 || context.time > context.duration) {
    std::cerr << "Render parameters exceed the native OpenFX worker limits.\n";
    return 2;
  }
  const std::size_t expectedBytes = pixels * 4;
  context.input.resize(expectedBytes);
  context.output.assign(expectedBytes, 0);
  if (argc == 9) parseOverrides(argv[8], context);
  std::cin.read(reinterpret_cast<char*>(context.input.data()), static_cast<std::streamsize>(expectedBytes));
  if (static_cast<std::size_t>(std::cin.gcount()) != expectedBytes) {
    std::cerr << "Expected exactly " << expectedBytes << " bytes of RGBA input.\n";
    return 2;
  }

  // Third-party plugins occasionally write diagnostic text to stdout. Keep the
  // binary RGBA frame protocol clean by routing their console output to stderr.
  std::streambuf* binaryStdout = std::cout.rdbuf();
  std::cout.rdbuf(std::cerr.rdbuf());
  try {
    OFX::Host::PluginCache::getPluginCache()->setCacheVersion("KinetixOpenFX1.5.1");
    KinetixHost host(context);
    OFX::Host::ImageEffect::PluginCache apiCache(host);
    apiCache.registerInCache(*OFX::Host::PluginCache::getPluginCache());

    OFX::Host::PluginCache* binaryCache = OFX::Host::PluginCache::getPluginCache();
    binaryCache->setPluginSeekEnabled(true);
    binaryCache->addFileToPath(argv[1], true);
    binaryCache->scanPluginFiles();

    OFX::Host::ImageEffect::ImageEffectPlugin* plugin = apiCache.getPluginById(argv[2]);
    if (!plugin) {
      std::cerr << "OpenFX plugin identifier was not found: " << argv[2] << "\n";
      OFX::Host::PluginCache::clearPluginCache();
      return 3;
    }

    {
      std::unique_ptr<OFX::Host::ImageEffect::Instance> instance(
        plugin->createInstance(kOfxImageEffectContextFilter, &context));
      if (!instance) {
        std::cerr << "OpenFX filter context could not be instantiated.\n";
        OFX::Host::PluginCache::clearPluginCache();
        return 4;
      }
      const OfxStatus createStatus = instance->createInstanceAction();
      if (createStatus != kOfxStatOK && createStatus != kOfxStatReplyDefault) {
        std::cerr << "OpenFX create-instance action failed: " << createStatus << "\n";
        return 5;
      }
      if (!instance->getClipPreferences()) {
        std::cerr << "OpenFX plugin rejected the host's byte-RGBA clip preferences.\n";
        return 6;
      }

      const OfxPointD scale{1.0, 1.0};
      const OfxRectI renderWindow{0, 0, context.width, context.height};
      const OfxRectD renderRoi{0.0, 0.0, static_cast<double>(context.width), static_cast<double>(context.height)};
      const OfxTime frame = context.time * context.fps;
      OfxStatus status = instance->beginRenderAction(frame, frame, 1.0, false, scale, true, false);
      if (status != kOfxStatOK && status != kOfxStatReplyDefault) {
        std::cerr << "OpenFX begin-render action failed: " << status << "\n";
        return 7;
      }
      std::map<OFX::Host::ImageEffect::ClipInstance*, OfxRectD> rois;
      status = instance->getRegionOfInterestAction(frame, scale, renderRoi, rois);
      if (status != kOfxStatOK && status != kOfxStatReplyDefault) {
        std::cerr << "OpenFX region-of-interest action failed: " << status << "\n";
        instance->endRenderAction(frame, frame, 1.0, false, scale, true, false);
        return 8;
      }
      status = instance->renderAction(frame, kOfxImageFieldNone, renderWindow, scale, true, false, false);
      const OfxStatus endStatus = instance->endRenderAction(frame, frame, 1.0, false, scale, true, false);
      if (status != kOfxStatOK && status != kOfxStatReplyDefault) {
        std::cerr << "OpenFX frame render failed: " << status << "\n";
        return 9;
      }
      if (endStatus != kOfxStatOK && endStatus != kOfxStatReplyDefault) {
        std::cerr << "OpenFX end-render action failed: " << endStatus << "\n";
        return 10;
      }
    }

    OFX::Host::PluginCache::clearPluginCache();
    std::cout.rdbuf(binaryStdout);
    std::cout.write(reinterpret_cast<const char*>(context.output.data()), static_cast<std::streamsize>(context.output.size()));
    std::cout.flush();
    return std::cout.good() ? 0 : 11;
  } catch (const OFX::Host::Property::Exception& error) {
    std::cerr << "OpenFX property-suite error: " << error.getStatus() << "\n";
    OFX::Host::PluginCache::clearPluginCache();
    return 12;
  } catch (const std::exception& error) {
    std::cerr << "OpenFX host failed: " << error.what() << "\n";
    OFX::Host::PluginCache::clearPluginCache();
    return 13;
  } catch (...) {
    std::cerr << "OpenFX host failed with an unknown native exception.\n";
    OFX::Host::PluginCache::clearPluginCache();
    return 14;
  }
}
