// Copyright OpenFX and contributors to the OpenFX project.
// SPDX-License-Identifier: BSD-3-Clause

#include <iostream>
#include <fstream>
#include <cmath>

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
#include "hostDemoParamInstance.h"
#include "renderFrameContext.h"

namespace MyHost {

  static double numericValue(const std::string& name,
                             OFX::Host::Param::Descriptor& descriptor,
                             bool integerValue = false) {
    const auto supplied = gRenderFrameContext.numericParameters.find(name);
    if (supplied != gRenderFrameContext.numericParameters.end()) return supplied->second;
    try {
      return integerValue
        ? static_cast<double>(descriptor.getProperties().getIntProperty(kOfxParamPropDefault))
        : descriptor.getProperties().getDoubleProperty(kOfxParamPropDefault);
    } catch (...) {
      return 0.0;
    }
  }

  static bool booleanValue(const std::string& name,
                           OFX::Host::Param::Descriptor& descriptor) {
    const auto supplied = gRenderFrameContext.booleanParameters.find(name);
    if (supplied != gRenderFrameContext.booleanParameters.end()) return supplied->second;
    try { return descriptor.getProperties().getIntProperty(kOfxParamPropDefault) != 0; }
    catch (...) { return false; }
  }

  //
  // MyIntegerInstance
  //

  MyIntegerInstance::MyIntegerInstance(MyEffectInstance* effect,
                                       const std::string& name,
                                       OFX::Host::Param::Descriptor& descriptor)
    : _effect(effect), _descriptor(descriptor), _name(name), OFX::Host::Param::IntegerInstance(descriptor)
  {
  }

  OfxStatus MyIntegerInstance::get(int& value)
  {
    value = static_cast<int>(std::llround(numericValue(_name, _descriptor, true)));
    return kOfxStatOK;
  }

  OfxStatus MyIntegerInstance::get(OfxTime, int& value)
  {
    return get(value);
  }

  OfxStatus MyIntegerInstance::set(int value)
  {
    gRenderFrameContext.numericParameters[_name] = value;
    return kOfxStatOK;
  }

  OfxStatus MyIntegerInstance::set(OfxTime, int value)
  {
    return set(value);
  }

  //
  // MyDoubleInstance
  //

  MyDoubleInstance::MyDoubleInstance(MyEffectInstance* effect,
                                     const std::string& name,
                                     OFX::Host::Param::Descriptor& descriptor)
    : _effect(effect), _descriptor(descriptor), _name(name), OFX::Host::Param::DoubleInstance(descriptor)
  {
  }

  OfxStatus MyDoubleInstance::get(double& value)
  {
    value = numericValue(_name, _descriptor);
    std::cerr << "[OFX param query] " << _name << "=" << value << "\\n";
    return kOfxStatOK;
  }

  OfxStatus MyDoubleInstance::get(OfxTime, double& value)
  {
    return get(value);
  }

  OfxStatus MyDoubleInstance::set(double value)
  {
    if (!std::isfinite(value)) return kOfxStatErrValue;
    gRenderFrameContext.numericParameters[_name] = value;
    return kOfxStatOK;
  }

  OfxStatus MyDoubleInstance::set(OfxTime, double value)
  {
    return set(value);
  }

  OfxStatus MyDoubleInstance::derive(OfxTime time, double&)
  {
    return kOfxStatErrMissingHostFeature;
  }

  OfxStatus MyDoubleInstance::integrate(OfxTime time1, OfxTime time2, double&)
  {
    return kOfxStatErrMissingHostFeature;
  }

  //
  // MyBooleanInstance
  //

  MyBooleanInstance::MyBooleanInstance(MyEffectInstance* effect,
                                       const std::string& name,
                                       OFX::Host::Param::Descriptor& descriptor)
    : _effect(effect), _descriptor(descriptor), _name(name), OFX::Host::Param::BooleanInstance(descriptor)
  {
  }

  OfxStatus MyBooleanInstance::get(bool& value)
  {
    value = booleanValue(_name, _descriptor);
    return kOfxStatOK;
  }

  OfxStatus MyBooleanInstance::get(OfxTime, bool& value)
  {
    return get(value);
  }

  OfxStatus MyBooleanInstance::set(bool value)
  {
    gRenderFrameContext.booleanParameters[_name] = value;
    return kOfxStatOK;
  }

  OfxStatus MyBooleanInstance::set(OfxTime, bool value)
  {
    return set(value);
  }

  //
  // MyChoiceInteger
  //

  MyChoiceInstance::MyChoiceInstance(MyEffectInstance* effect,
                                     const std::string& name,
                                     OFX::Host::Param::Descriptor& descriptor)
    : _effect(effect), _descriptor(descriptor), _name(name), OFX::Host::Param::ChoiceInstance(descriptor)
  {
  }

  OfxStatus MyChoiceInstance::get(int& value)
  {
    value = static_cast<int>(std::llround(numericValue(_name, _descriptor, true)));
    return kOfxStatOK;
  }

  OfxStatus MyChoiceInstance::get(OfxTime, int& value)
  {
    return get(value);
  }

  OfxStatus MyChoiceInstance::set(int value)
  {
    gRenderFrameContext.numericParameters[_name] = value;
    return kOfxStatOK;
  }

  OfxStatus MyChoiceInstance::set(OfxTime, int value)
  {
    return set(value);
  }

  //
  // MyRGBAInstance
  //

  MyRGBAInstance::MyRGBAInstance(MyEffectInstance* effect, 
                                 const std::string& name, 
                                 OFX::Host::Param::Descriptor& descriptor)
    : _effect(effect), _descriptor(descriptor), OFX::Host::Param::RGBAInstance(descriptor)
  {
  }

  OfxStatus MyRGBAInstance::get(double&,double&,double&,double&)
  {
    return kOfxStatErrMissingHostFeature;
  }

  OfxStatus MyRGBAInstance::get(OfxTime time, double&,double&,double&,double&)
  {
    return kOfxStatErrMissingHostFeature;
  }

  OfxStatus MyRGBAInstance::set(double,double,double,double)
  {
    return kOfxStatErrMissingHostFeature;
  }

  OfxStatus MyRGBAInstance::set(OfxTime time, double,double,double,double)
  {
    return kOfxStatErrMissingHostFeature;
  }

  //
  // MyRGBInstance
  //

  MyRGBInstance::MyRGBInstance(MyEffectInstance* effect, 
                               const std::string& name, 
                               OFX::Host::Param::Descriptor& descriptor)
    : _effect(effect), _descriptor(descriptor), OFX::Host::Param::RGBInstance(descriptor)
  {
  }

  OfxStatus MyRGBInstance::get(double&,double&,double&)
  {
    return kOfxStatErrMissingHostFeature;
  }

  OfxStatus MyRGBInstance::get(OfxTime time, double&,double&,double&)
  {
    return kOfxStatErrMissingHostFeature;
  }

  OfxStatus MyRGBInstance::set(double,double,double)
  {
    return kOfxStatErrMissingHostFeature;
  }

  OfxStatus MyRGBInstance::set(OfxTime time, double,double,double)
  {
    return kOfxStatErrMissingHostFeature;
  }

  //
  // MyDouble2DInstance
  //

  MyDouble2DInstance::MyDouble2DInstance(MyEffectInstance* effect, 
                                         const std::string& name, 
                                         OFX::Host::Param::Descriptor& descriptor)
    : _effect(effect), _descriptor(descriptor), OFX::Host::Param::Double2DInstance(descriptor)
  {
  }

  OfxStatus MyDouble2DInstance::get(double&,double&)
  {
    return kOfxStatErrMissingHostFeature;
  }

  OfxStatus MyDouble2DInstance::get(OfxTime time,double&,double&)
  {
    return kOfxStatErrMissingHostFeature;
  }

  OfxStatus MyDouble2DInstance::set(double,double)
  {
    return kOfxStatErrMissingHostFeature;
  }

  OfxStatus MyDouble2DInstance::set(OfxTime time,double,double)
  {
    return kOfxStatErrMissingHostFeature;
  }

  //
  // MyInteger2DInstance
  //

  MyInteger2DInstance::MyInteger2DInstance(MyEffectInstance* effect, 
                                           const std::string& name, 
                                           OFX::Host::Param::Descriptor& descriptor)
    : _effect(effect), _descriptor(descriptor), OFX::Host::Param::Integer2DInstance(descriptor)
  {
  }

  OfxStatus MyInteger2DInstance::get(int&,int&)
  {
    return kOfxStatErrMissingHostFeature;
  }

  OfxStatus MyInteger2DInstance::get(OfxTime time,int&,int&)
  {
    return kOfxStatErrMissingHostFeature;
  }

  OfxStatus MyInteger2DInstance::set(int,int)
  {
    return kOfxStatErrMissingHostFeature;
  }

  OfxStatus MyInteger2DInstance::set(OfxTime time,int,int)
  {
    return kOfxStatErrMissingHostFeature;
  }

  //
  // MyInteger2DInstance
  //

  MyPushbuttonInstance::MyPushbuttonInstance(MyEffectInstance* effect, 
                                             const std::string& name, 
                                             OFX::Host::Param::Descriptor& descriptor)
    : _effect(effect), _descriptor(descriptor), OFX::Host::Param::PushbuttonInstance(descriptor)
  {
  }

}
