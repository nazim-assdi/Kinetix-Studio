#pragma once

#if defined(_WIN32)
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <GL/gl.h>
#elif defined(__APPLE__)
#include <OpenGL/gl.h>
#else
#include <GL/gl.h>
#endif
#ifndef APIENTRY
#define APIENTRY
#endif

#include <cstdint>
#include <string>
#include <vector>

class OfxOpenGLContext {
public:
  using TextureId = std::uint32_t;
  using FramebufferId = std::uint32_t;

  OfxOpenGLContext();
  ~OfxOpenGLContext();
  OfxOpenGLContext(const OfxOpenGLContext&) = delete;
  OfxOpenGLContext& operator=(const OfxOpenGLContext&) = delete;

  bool create();
  bool makeCurrent();
  void releaseCurrent();
  bool ready() const { return _ready; }
  bool supportsFramebuffer() const { return _framebufferReady; }
  bool hardwareAccelerated() const { return _hardwareAccelerated; }
  const std::string& vendor() const { return _vendor; }
  const std::string& renderer() const { return _renderer; }
  const std::string& version() const { return _version; }

  bool uploadInputTexture(int width, int height, const std::vector<std::uint8_t>& rgbaTopDown,
                          const std::string& pixelFormat, TextureId& texture);
  bool beginOutputTarget(int width, int height, const std::string& pixelFormat,
                         TextureId& texture, FramebufferId& framebuffer);
  bool readOutputTarget(FramebufferId framebuffer, int width, int height,
                        const std::string& pixelFormat, std::vector<std::uint8_t>& bottomUpPixels);
  void destroyInputTexture(TextureId texture);
  void destroyOutputTarget(TextureId texture, FramebufferId framebuffer);
  void flush();

private:
#if defined(_WIN32)
  void* _window = nullptr;
  void* _deviceContext = nullptr;
  void* _glContext = nullptr;
#elif defined(__APPLE__)
  void* _glContext = nullptr;
#else
  void* _display = nullptr;
  void* _surface = nullptr;
  void* _glContext = nullptr;
#endif
  using GenFramebuffersProc = void (APIENTRY*)(int, unsigned int*);
  using BindFramebufferProc = void (APIENTRY*)(unsigned int, unsigned int);
  using FramebufferTexture2DProc = void (APIENTRY*)(unsigned int, unsigned int, unsigned int, unsigned int, int);
  using CheckFramebufferStatusProc = unsigned int (APIENTRY*)(unsigned int);
  using DeleteFramebuffersProc = void (APIENTRY*)(int, const unsigned int*);

  GenFramebuffersProc _genFramebuffers = nullptr;
  BindFramebufferProc _bindFramebuffer = nullptr;
  FramebufferTexture2DProc _framebufferTexture2D = nullptr;
  CheckFramebufferStatusProc _checkFramebufferStatus = nullptr;
  DeleteFramebuffersProc _deleteFramebuffers = nullptr;

  bool _ready = false;
  bool _framebufferReady = false;
  bool _hardwareAccelerated = false;
  std::string _vendor;
  std::string _renderer;
  std::string _version;

  void* resolveProc(const char* name) const;
  bool loadFramebufferApi();
  static unsigned int internalFormat(const std::string& pixelFormat);
  static unsigned int dataType(const std::string& pixelFormat);
  static std::size_t bytesPerPixel(const std::string& pixelFormat);
};


OfxOpenGLContext* getOfxOpenGLContext();
bool ensureOfxOpenGLContext();
