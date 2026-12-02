#include "ofxOpenGLContext.h"

#include <algorithm>
#include <cctype>
#include <cstring>
#include <string>
#include <vector>

#if defined(_WIN32)
  #include <GL/gl.h>
#elif defined(__APPLE__)
  #include <OpenGL/OpenGL.h>
  #include <OpenGL/gl.h>
  #include <dlfcn.h>
#else
  #include <EGL/egl.h>
  #include <EGL/eglext.h>
  #include <GL/gl.h>
  #include <dlfcn.h>
#endif

namespace {
constexpr GLenum kFramebuffer = 0x8D40;
constexpr GLenum kColorAttachment0 = 0x8CE0;
constexpr GLenum kFramebufferComplete = 0x8CD5;
constexpr GLenum kRgba8 = 0x8058;
constexpr GLenum kRgba16f = 0x881A;
constexpr GLenum kRgba32f = 0x8814;
constexpr GLenum kHalfFloat = 0x140B;

std::string lower(std::string value) {
  std::transform(value.begin(), value.end(), value.begin(),
    [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  return value;
}
}

OfxOpenGLContext::OfxOpenGLContext() = default;

OfxOpenGLContext::~OfxOpenGLContext() {
  releaseCurrent();
#if defined(_WIN32)
  if (_glContext) wglDeleteContext(static_cast<HGLRC>(_glContext));
  if (_deviceContext && _window) ReleaseDC(static_cast<HWND>(_window), static_cast<HDC>(_deviceContext));
  if (_window) DestroyWindow(static_cast<HWND>(_window));
#elif defined(__APPLE__)
  if (_glContext) {
    CGLSetCurrentContext(nullptr);
    CGLDestroyContext(static_cast<CGLContextObj>(_glContext));
  }
#else
  if (_display) {
    eglMakeCurrent(static_cast<EGLDisplay>(_display), EGL_NO_SURFACE, EGL_NO_SURFACE, EGL_NO_CONTEXT);
    if (_glContext) eglDestroyContext(static_cast<EGLDisplay>(_display), static_cast<EGLContext>(_glContext));
    if (_surface) eglDestroySurface(static_cast<EGLDisplay>(_display), static_cast<EGLSurface>(_surface));
    eglTerminate(static_cast<EGLDisplay>(_display));
  }
#endif
}

bool OfxOpenGLContext::create() {
  if (_ready) return true;
#if defined(_WIN32)
  const HINSTANCE module = GetModuleHandleA(nullptr);
  const char* className = "KinetixOfxHiddenGLWindow";
  WNDCLASSA windowClass{};
  windowClass.style = CS_OWNDC;
  windowClass.lpfnWndProc = DefWindowProcA;
  windowClass.hInstance = module;
  windowClass.lpszClassName = className;
  if (!RegisterClassA(&windowClass) && GetLastError() != ERROR_CLASS_ALREADY_EXISTS) return false;
  HWND window = CreateWindowExA(0, className, "Kinetix OFX GL", WS_POPUP,
    0, 0, 1, 1, nullptr, nullptr, module, nullptr);
  if (!window) return false;
  HDC dc = GetDC(window);
  if (!dc) { DestroyWindow(window); return false; }
  PIXELFORMATDESCRIPTOR pfd{};
  pfd.nSize = sizeof(pfd);
  pfd.nVersion = 1;
  pfd.dwFlags = PFD_DRAW_TO_WINDOW | PFD_SUPPORT_OPENGL;
  pfd.iPixelType = PFD_TYPE_RGBA;
  pfd.cColorBits = 32;
  pfd.cAlphaBits = 8;
  pfd.iLayerType = PFD_MAIN_PLANE;
  const int pixelFormat = ChoosePixelFormat(dc, &pfd);
  if (!pixelFormat || !SetPixelFormat(dc, pixelFormat, &pfd)) {
    ReleaseDC(window, dc); DestroyWindow(window); return false;
  }
  HGLRC context = wglCreateContext(dc);
  if (!context || !wglMakeCurrent(dc, context)) {
    if (context) wglDeleteContext(context);
    ReleaseDC(window, dc); DestroyWindow(window); return false;
  }
  _window = window;
  _deviceContext = dc;
  _glContext = context;
#elif defined(__APPLE__)
  CGLPixelFormatAttribute attributes[] = {
    kCGLPFAOpenGLProfile, static_cast<CGLPixelFormatAttribute>(kCGLOGLPVersion_Legacy),
    kCGLPFAColorSize, static_cast<CGLPixelFormatAttribute>(24),
    kCGLPFAAlphaSize, static_cast<CGLPixelFormatAttribute>(8),
    kCGLPFADepthSize, static_cast<CGLPixelFormatAttribute>(0),
    static_cast<CGLPixelFormatAttribute>(0)
  };
  CGLPixelFormatObj pixelFormat = nullptr;
  GLint pixelFormatCount = 0;
  if (CGLChoosePixelFormat(attributes, &pixelFormat, &pixelFormatCount) != kCGLNoError || !pixelFormat) return false;
  CGLContextObj context = nullptr;
  const CGLError createStatus = CGLCreateContext(pixelFormat, nullptr, &context);
  CGLDestroyPixelFormat(pixelFormat);
  if (createStatus != kCGLNoError || !context || CGLSetCurrentContext(context) != kCGLNoError) {
    if (context) CGLDestroyContext(context);
    return false;
  }
  _glContext = context;
#else
  EGLDisplay display = EGL_NO_DISPLAY;
  auto getPlatformDisplay = reinterpret_cast<PFNEGLGETPLATFORMDISPLAYEXTPROC>(
    eglGetProcAddress("eglGetPlatformDisplayEXT"));
#ifdef EGL_PLATFORM_SURFACELESS_MESA
  if (getPlatformDisplay) {
    display = getPlatformDisplay(EGL_PLATFORM_SURFACELESS_MESA, EGL_DEFAULT_DISPLAY, nullptr);
  }
#endif
  if (display == EGL_NO_DISPLAY) display = eglGetDisplay(EGL_DEFAULT_DISPLAY);
  if (display == EGL_NO_DISPLAY) return false;
  EGLint major = 0, minor = 0;
  if (!eglInitialize(display, &major, &minor)) return false;
  if (!eglBindAPI(EGL_OPENGL_API)) { eglTerminate(display); return false; }
  const EGLint configAttributes[] = {
    EGL_SURFACE_TYPE, EGL_PBUFFER_BIT,
    EGL_RENDERABLE_TYPE, EGL_OPENGL_BIT,
    EGL_RED_SIZE, 8, EGL_GREEN_SIZE, 8, EGL_BLUE_SIZE, 8, EGL_ALPHA_SIZE, 8,
    EGL_NONE
  };
  EGLConfig config = nullptr;
  EGLint configCount = 0;
  if (!eglChooseConfig(display, configAttributes, &config, 1, &configCount) || configCount < 1) {
    eglTerminate(display); return false;
  }
  const EGLint surfaceAttributes[] = { EGL_WIDTH, 1, EGL_HEIGHT, 1, EGL_NONE };
  EGLSurface surface = eglCreatePbufferSurface(display, config, surfaceAttributes);
  if (surface == EGL_NO_SURFACE) { eglTerminate(display); return false; }
  EGLContext context = eglCreateContext(display, config, EGL_NO_CONTEXT, nullptr);
  if (context == EGL_NO_CONTEXT || !eglMakeCurrent(display, surface, surface, context)) {
    if (context != EGL_NO_CONTEXT) eglDestroyContext(display, context);
    eglDestroySurface(display, surface);
    eglTerminate(display);
    return false;
  }
  _display = display;
  _surface = surface;
  _glContext = context;
#endif

  const auto* vendor = reinterpret_cast<const char*>(glGetString(GL_VENDOR));
  const auto* renderer = reinterpret_cast<const char*>(glGetString(GL_RENDERER));
  const auto* version = reinterpret_cast<const char*>(glGetString(GL_VERSION));
  _vendor = vendor ? vendor : "";
  _renderer = renderer ? renderer : "";
  _version = version ? version : "";
  if (_version.empty() || !_renderer.size()) return false;
  const std::string rendererLower = lower(_renderer);
  _hardwareAccelerated = rendererLower.find("llvmpipe") == std::string::npos &&
    rendererLower.find("softpipe") == std::string::npos &&
    rendererLower.find("swrast") == std::string::npos &&
    rendererLower.find("software") == std::string::npos &&
    rendererLower.find("gdi generic") == std::string::npos &&
    rendererLower.find("swiftshader") == std::string::npos;
  _framebufferReady = loadFramebufferApi();
  _ready = _framebufferReady;
  return _ready;
}

bool OfxOpenGLContext::makeCurrent() {
  if (!_glContext) return false;
#if defined(_WIN32)
  return wglMakeCurrent(static_cast<HDC>(_deviceContext), static_cast<HGLRC>(_glContext)) == TRUE;
#elif defined(__APPLE__)
  return CGLSetCurrentContext(static_cast<CGLContextObj>(_glContext)) == kCGLNoError;
#else
  return eglMakeCurrent(static_cast<EGLDisplay>(_display), static_cast<EGLSurface>(_surface),
                        static_cast<EGLSurface>(_surface), static_cast<EGLContext>(_glContext)) == EGL_TRUE;
#endif
}

void OfxOpenGLContext::releaseCurrent() {
#if defined(_WIN32)
  if (_deviceContext) wglMakeCurrent(nullptr, nullptr);
#elif defined(__APPLE__)
  CGLSetCurrentContext(nullptr);
#else
  if (_display) eglMakeCurrent(static_cast<EGLDisplay>(_display), EGL_NO_SURFACE, EGL_NO_SURFACE, EGL_NO_CONTEXT);
#endif
}

void* OfxOpenGLContext::resolveProc(const char* name) const {
#if defined(_WIN32)
  PROC address = wglGetProcAddress(name);
  if (address == nullptr || address == reinterpret_cast<PROC>(1) ||
      address == reinterpret_cast<PROC>(2) || address == reinterpret_cast<PROC>(3) ||
      address == reinterpret_cast<PROC>(-1)) {
    static HMODULE opengl = LoadLibraryA("opengl32.dll");
    address = opengl ? GetProcAddress(opengl, name) : nullptr;
  }
  return reinterpret_cast<void*>(address);
#elif defined(__APPLE__)
  return dlsym(RTLD_DEFAULT, name);
#else
  void* address = reinterpret_cast<void*>(eglGetProcAddress(name));
  return address ? address : dlsym(RTLD_DEFAULT, name);
#endif
}

bool OfxOpenGLContext::loadFramebufferApi() {
  _genFramebuffers = reinterpret_cast<GenFramebuffersProc>(
    resolveProc("glGenFramebuffers") ? resolveProc("glGenFramebuffers") : resolveProc("glGenFramebuffersEXT"));
  _bindFramebuffer = reinterpret_cast<BindFramebufferProc>(
    resolveProc("glBindFramebuffer") ? resolveProc("glBindFramebuffer") : resolveProc("glBindFramebufferEXT"));
  _framebufferTexture2D = reinterpret_cast<FramebufferTexture2DProc>(
    resolveProc("glFramebufferTexture2D") ? resolveProc("glFramebufferTexture2D") : resolveProc("glFramebufferTexture2DEXT"));
  _checkFramebufferStatus = reinterpret_cast<CheckFramebufferStatusProc>(
    resolveProc("glCheckFramebufferStatus") ? resolveProc("glCheckFramebufferStatus") : resolveProc("glCheckFramebufferStatusEXT"));
  _deleteFramebuffers = reinterpret_cast<DeleteFramebuffersProc>(
    resolveProc("glDeleteFramebuffers") ? resolveProc("glDeleteFramebuffers") : resolveProc("glDeleteFramebuffersEXT"));
  return _genFramebuffers && _bindFramebuffer && _framebufferTexture2D &&
    _checkFramebufferStatus && _deleteFramebuffers;
}

unsigned int OfxOpenGLContext::internalFormat(const std::string& format) {
  if (format == "RGBA16F") return kRgba16f;
  if (format == "RGBA32F") return kRgba32f;
  return kRgba8;
}

unsigned int OfxOpenGLContext::dataType(const std::string& format) {
  if (format == "RGBA16F") return kHalfFloat;
  if (format == "RGBA32F") return GL_FLOAT;
  return GL_UNSIGNED_BYTE;
}

std::size_t OfxOpenGLContext::bytesPerPixel(const std::string& format) {
  if (format == "RGBA16F") return 8;
  if (format == "RGBA32F") return 16;
  return 4;
}

bool OfxOpenGLContext::uploadInputTexture(
    int width, int height, const std::vector<std::uint8_t>& rgbaTopDown,
    const std::string& pixelFormat, TextureId& texture) {
  if (!_ready || !makeCurrent() || width < 1 || height < 1 ||
      rgbaTopDown.size() != static_cast<std::size_t>(width) * height * 4) return false;
  std::vector<std::uint8_t> bottomUp(rgbaTopDown.size());
  const std::size_t rowBytes = static_cast<std::size_t>(width) * 4;
  for (int y = 0; y < height; ++y) {
    std::memcpy(bottomUp.data() + static_cast<std::size_t>(y) * rowBytes,
      rgbaTopDown.data() + static_cast<std::size_t>(height - 1 - y) * rowBytes, rowBytes);
  }
  glGenTextures(1, &texture);
  if (!texture) return false;
  glBindTexture(GL_TEXTURE_2D, texture);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP);
  glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
  glTexImage2D(GL_TEXTURE_2D, 0, static_cast<GLint>(internalFormat(pixelFormat)),
    width, height, 0, GL_RGBA, GL_UNSIGNED_BYTE, bottomUp.data());
  return glGetError() == GL_NO_ERROR;
}

bool OfxOpenGLContext::beginOutputTarget(
    int width, int height, const std::string& pixelFormat,
    TextureId& texture, FramebufferId& framebuffer) {
  if (!_ready || !makeCurrent() || width < 1 || height < 1) return false;
  const bool allocate = texture == 0 || framebuffer == 0;
  if (allocate) {
    if (texture) glDeleteTextures(1, &texture);
    if (framebuffer) _deleteFramebuffers(1, &framebuffer);
    texture = 0;
    framebuffer = 0;
    glGenTextures(1, &texture);
    if (!texture) return false;
    glBindTexture(GL_TEXTURE_2D, texture);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP);
    glTexImage2D(GL_TEXTURE_2D, 0, static_cast<GLint>(internalFormat(pixelFormat)),
      width, height, 0, GL_RGBA, dataType(pixelFormat), nullptr);
    _genFramebuffers(1, &framebuffer);
    if (!framebuffer) return false;
  } else {
    glBindTexture(GL_TEXTURE_2D, texture);
    glTexImage2D(GL_TEXTURE_2D, 0, static_cast<GLint>(internalFormat(pixelFormat)),
      width, height, 0, GL_RGBA, dataType(pixelFormat), nullptr);
  }
  _bindFramebuffer(kFramebuffer, framebuffer);
  _framebufferTexture2D(kFramebuffer, kColorAttachment0, GL_TEXTURE_2D, texture, 0);
  const bool complete = _checkFramebufferStatus(kFramebuffer) == kFramebufferComplete;
  glDrawBuffer(kColorAttachment0);
  glViewport(0, 0, width, height);
  return complete && glGetError() == GL_NO_ERROR;
}

bool OfxOpenGLContext::readOutputTarget(
    FramebufferId framebuffer, int width, int height, const std::string& pixelFormat,
    std::vector<std::uint8_t>& bottomUpPixels) {
  if (!_ready || !makeCurrent() || !framebuffer || width < 1 || height < 1) return false;
  const std::size_t size = static_cast<std::size_t>(width) * height * bytesPerPixel(pixelFormat);
  bottomUpPixels.assign(size, 0);
  _bindFramebuffer(kFramebuffer, framebuffer);
  glPixelStorei(GL_PACK_ALIGNMENT, 1);
  glFinish();
  glReadPixels(0, 0, width, height, GL_RGBA, dataType(pixelFormat), bottomUpPixels.data());
  return glGetError() == GL_NO_ERROR;
}

void OfxOpenGLContext::destroyInputTexture(TextureId texture) {
  if (texture && makeCurrent()) glDeleteTextures(1, &texture);
}

void OfxOpenGLContext::destroyOutputTarget(TextureId texture, FramebufferId framebuffer) {
  if (!makeCurrent()) return;
  if (framebuffer && _deleteFramebuffers) _deleteFramebuffers(1, &framebuffer);
  if (texture) glDeleteTextures(1, &texture);
}

void OfxOpenGLContext::flush() {
  if (_ready && makeCurrent()) glFinish();
}

namespace {
OfxOpenGLContext* gKinetixOpenGLContext = nullptr;
}

OfxOpenGLContext* getOfxOpenGLContext() {
  return gKinetixOpenGLContext;
}

bool ensureOfxOpenGLContext() {
  if (gKinetixOpenGLContext && gKinetixOpenGLContext->ready()) return true;
  if (!gKinetixOpenGLContext) gKinetixOpenGLContext = new OfxOpenGLContext();
  if (gKinetixOpenGLContext->create()) return true;
  delete gKinetixOpenGLContext;
  gKinetixOpenGLContext = nullptr;
  return false;
}
