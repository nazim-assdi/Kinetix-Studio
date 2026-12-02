// Copyright OpenFX and contributors to the OpenFX project.
// SPDX-License-Identifier: BSD-3-Clause

#include <iostream>
#include <fstream>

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
#include <cmath>

namespace MyHost {

  //
  // MyIntegerInstance
  //

  MyIntegerInstance::MyIntegerInstance(MyEffectInstance* effect, 
                                       const std::string& name, 
                                       OFX::Host::Param::Descriptor& descriptor)
    : _effect(effect), _descriptor(descriptor), OFX::Host::Param::IntegerInstance(descriptor), _name(name)
  {
  }

  OfxStatus MyIntegerInstance::get(int& value)
  {
    const auto found = gRenderFrameContext.parameterValues.find(_name);
    double fallback = 0.0;
    if (found == gRenderFrameContext.parameterValues.end()) {
      try { fallback = _descriptor.getProperties().getIntProperty(kOfxParamPropDefault, 0); }
      catch (...) { fallback = 0.0; }
    }
    value = static_cast<int>(std::lround(found == gRenderFrameContext.parameterValues.end() ? fallback : found->second));
    return kOfxStatOK;
  }

  OfxStatus MyIntegerInstance::get(OfxTime, int& value)
  {
    return get(value);
  }

  OfxStatus MyIntegerInstance::set(int)
  {
    return kOfxStatErrMissingHostFeature;
  }

  OfxStatus MyIntegerInstance::set(OfxTime time, int) {
    return kOfxStatErrMissingHostFeature;
  }

  //
  // MyDoubleInstance
  //

  MyDoubleInstance::MyDoubleInstance(MyEffectInstance* effect, 
                                     const std::string& name, 
                                     OFX::Host::Param::Descriptor& descriptor)
    : _effect(effect), _descriptor(descriptor), OFX::Host::Param::DoubleInstance(descriptor), _name(name)
  {
  }

  OfxStatus MyDoubleInstance::get(double& d)
  {
    const auto found = gRenderFrameContext.parameterValues.find(_name);
    if (found != gRenderFrameContext.parameterValues.end()) d = found->second;
    else {
      try { d = _descriptor.getProperties().getDoubleProperty(kOfxParamPropDefault, 0); }
      catch (...) { d = 0.0; }
    }
    return kOfxStatOK;
  }

  OfxStatus MyDoubleInstance::get(OfxTime, double& d)
  {
    return get(d);
  }

  OfxStatus MyDoubleInstance::set(double)
  {
    return kOfxStatErrMissingHostFeature;
  }

  OfxStatus MyDoubleInstance::set(OfxTime time, double) 
  {
    return kOfxStatErrMissingHostFeature;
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
    : _effect(effect), _descriptor(descriptor), OFX::Host::Param::BooleanInstance(descriptor), _name(name)
  {
  }

  OfxStatus MyBooleanInstance::get(bool& b)
  {
    const auto found = gRenderFrameContext.parameterValues.find(_name);
    double fallback = 0.0;
    if (found == gRenderFrameContext.parameterValues.end()) {
      try { fallback = _descriptor.getProperties().getIntProperty(kOfxParamPropDefault, 0); }
      catch (...) { fallback = 0.0; }
    }
    b = (found == gRenderFrameContext.parameterValues.end() ? fallback : found->second) != 0.0;
    return kOfxStatOK;
  }

  OfxStatus MyBooleanInstance::get(OfxTime, bool& b)
  {
    return get(b);
  }

  OfxStatus MyBooleanInstance::set(bool)
  {
    return kOfxStatErrMissingHostFeature;
  }

  OfxStatus MyBooleanInstance::set(OfxTime time, bool) {
    return kOfxStatErrMissingHostFeature;
  }

  //
  // MyChoiceInteger
  //

  MyChoiceInstance::MyChoiceInstance(MyEffectInstance* effect, 
                                     const std::string& name, 
                                     OFX::Host::Param::Descriptor& descriptor)
    : _effect(effect), _descriptor(descriptor), OFX::Host::Param::ChoiceInstance(descriptor), _name(name)
  {
  }

  OfxStatus MyChoiceInstance::get(int& value)
  {
    const auto found = gRenderFrameContext.parameterValues.find(_name);
    double fallback = 0.0;
    if (found == gRenderFrameContext.parameterValues.end()) {
      try { fallback = _descriptor.getProperties().getIntProperty(kOfxParamPropDefault, 0); }
      catch (...) { fallback = 0.0; }
    }
    value = static_cast<int>(std::lround(found == gRenderFrameContext.parameterValues.end() ? fallback : found->second));
    return kOfxStatOK;
  }

  OfxStatus MyChoiceInstance::get(OfxTime, int& value)
  {
    return get(value);
  }

  OfxStatus MyChoiceInstance::set(int)
  {
    return kOfxStatErrMissingHostFeature;
  }

  OfxStatus MyChoiceInstance::set(OfxTime time, int) 
  {
    return kOfxStatErrMissingHostFeature;
  }

  //
  // MyRGBAInstance
  //

  MyRGBAInstance::MyRGBAInstance(MyEffectInstance* effect, 
                                 const std::string& name, 
                                 OFX::Host::Param::Descriptor& descriptor)
    : _effect(effect), _descriptor(descriptor), OFX::Host::Param::RGBAInstance(descriptor), _name(name)
  {
  }

  OfxStatus   OfxStatus MyRGBAInstance::get(double& r,double& g,double& b,double& a)
  {
    const auto found = gRenderFrameContext.parameterValues.find(_name);
    double v0 = 0;
    if (found != gRenderFrameContext.parameterValues.end() && found->second.size() > 0) {
      v0 = static_cast<double>(found->second[0]);
    } else {
      try { v0 = static_cast<double>(_descriptor.getProperties().getDoubleProperty(kOfxParamPropDefault, 0)); }
      catch (...) { v0 = 0; }
    }    double v1 = 0;
    if (found != gRenderFrameContext.parameterValues.end() && found->second.size() > 1) {
      v1 = static_cast<double>(found->second[1]);
    } else {
      try { v1 = static_cast<double>(_descriptor.getProperties().getDoubleProperty(kOfxParamPropDefault, 1)); }
      catch (...) { v1 = 0; }
    }    double v2 = 0;
    if (found != gRenderFrameContext.parameterValues.end() && found->second.size() > 2) {
      v2 = static_cast<double>(found->second[2]);
    } else {
      try { v2 = static_cast<double>(_descriptor.getProperties().getDoubleProperty(kOfxParamPropDefault, 2)); }
      catch (...) { v2 = 0; }
    }    double v3 = 0;
    if (found != gRenderFrameContext.parameterValues.end() && found->second.size() > 3) {
      v3 = static_cast<double>(found->second[3]);
    } else {
      try { v3 = static_cast<double>(_descriptor.getProperties().getDoubleProperty(kOfxParamPropDefault, 3)); }
      catch (...) { v3 = 0; }
    }    r = v0;
    g = v1;
    b = v2;
    a = v3;
    return kOfxStatOK;
  }

  OfxStatus   OfxStatus MyRGBAInstance::get(OfxTime, double& r,double& g,double& b,double& a)
  {
    return get(r,g,b,a);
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
    : _effect(effect), _descriptor(descriptor), OFX::Host::Param::RGBInstance(descriptor), _name(name)
  {
  }

  OfxStatus   OfxStatus MyRGBInstance::get(double& r,double& g,double& b)
  {
    const auto found = gRenderFrameContext.parameterValues.find(_name);
    double v0 = 0;
    if (found != gRenderFrameContext.parameterValues.end() && found->second.size() > 0) {
      v0 = static_cast<double>(found->second[0]);
    } else {
      try { v0 = static_cast<double>(_descriptor.getProperties().getDoubleProperty(kOfxParamPropDefault, 0)); }
      catch (...) { v0 = 0; }
    }    double v1 = 0;
    if (found != gRenderFrameContext.parameterValues.end() && found->second.size() > 1) {
      v1 = static_cast<double>(found->second[1]);
    } else {
      try { v1 = static_cast<double>(_descriptor.getProperties().getDoubleProperty(kOfxParamPropDefault, 1)); }
      catch (...) { v1 = 0; }
    }    double v2 = 0;
    if (found != gRenderFrameContext.parameterValues.end() && found->second.size() > 2) {
      v2 = static_cast<double>(found->second[2]);
    } else {
      try { v2 = static_cast<double>(_descriptor.getProperties().getDoubleProperty(kOfxParamPropDefault, 2)); }
      catch (...) { v2 = 0; }
    }    r = v0;
    g = v1;
    b = v2;
    return kOfxStatOK;
  }

  OfxStatus   OfxStatus MyRGBInstance::get(OfxTime, double& r,double& g,double& b)
  {
    return get(r,g,b);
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
    : _effect(effect), _descriptor(descriptor), OFX::Host::Param::Double2DInstance(descriptor), _name(name)
  {
  }

  OfxStatus   OfxStatus MyDouble2DInstance::get(double& x,double& y)
  {
    const auto found = gRenderFrameContext.parameterValues.find(_name);
    double v0 = 0;
    if (found != gRenderFrameContext.parameterValues.end() && found->second.size() > 0) {
      v0 = static_cast<double>(found->second[0]);
    } else {
      try { v0 = static_cast<double>(_descriptor.getProperties().getDoubleProperty(kOfxParamPropDefault, 0)); }
      catch (...) { v0 = 0; }
    }    double v1 = 0;
    if (found != gRenderFrameContext.parameterValues.end() && found->second.size() > 1) {
      v1 = static_cast<double>(found->second[1]);
    } else {
      try { v1 = static_cast<double>(_descriptor.getProperties().getDoubleProperty(kOfxParamPropDefault, 1)); }
      catch (...) { v1 = 0; }
    }    x = v0;
    y = v1;
    return kOfxStatOK;
  }

  OfxStatus   OfxStatus MyDouble2DInstance::get(OfxTime, double& x,double& y)
  {
    return get(x,y);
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
    : _effect(effect), _descriptor(descriptor), OFX::Host::Param::Integer2DInstance(descriptor), _name(name)
  {
  }

  OfxStatus   OfxStatus MyInteger2DInstance::get(int& x,int& y)
  {
    const auto found = gRenderFrameContext.parameterValues.find(_name);
    int v0 = 0;
    if (found != gRenderFrameContext.parameterValues.end() && found->second.size() > 0) {
      v0 = static_cast<int>(std::lround(found->second[0]));
    } else {
      try { v0 = static_cast<int>(_descriptor.getProperties().getIntProperty(kOfxParamPropDefault, 0)); }
      catch (...) { v0 = 0; }
    }    int v1 = 0;
    if (found != gRenderFrameContext.parameterValues.end() && found->second.size() > 1) {
      v1 = static_cast<int>(std::lround(found->second[1]));
    } else {
      try { v1 = static_cast<int>(_descriptor.getProperties().getIntProperty(kOfxParamPropDefault, 1)); }
      catch (...) { v1 = 0; }
    }    x = v0;
    y = v1;
    return kOfxStatOK;
  }

  OfxStatus   OfxStatus MyInteger2DInstance::get(OfxTime, int& x,int& y)
  {
    return get(x,y);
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
