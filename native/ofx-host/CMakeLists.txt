cmake_minimum_required(VERSION 3.20)
project(kinetix_ofx_host LANGUAGES C CXX)

include(FetchContent)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

set(OFX_SUPPORTS_OPENGLRENDER ON CACHE BOOL "" FORCE)
find_package(OpenGL REQUIRED)
set(BUILD_EXAMPLE_PLUGINS OFF CACHE BOOL "" FORCE)
set(EXPAT_BUILD_TOOLS OFF CACHE BOOL "" FORCE)
set(EXPAT_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(EXPAT_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(EXPAT_BUILD_DOCS OFF CACHE BOOL "" FORCE)
set(EXPAT_SHARED_LIBS OFF CACHE BOOL "" FORCE)
set(EXPAT_BUILD_PKGCONFIG OFF CACHE BOOL "" FORCE)

FetchContent_Declare(
  expat
  URL https://github.com/libexpat/libexpat/archive/f9a3eeb3e09fbea04b1c451ffc422ab2f1e45744.tar.gz
  SOURCE_SUBDIR expat
  DOWNLOAD_EXTRACT_TIMESTAMP TRUE
)
FetchContent_MakeAvailable(expat)

FetchContent_Declare(
  openfx
  URL https://github.com/AcademySoftwareFoundation/openfx/archive/4249fe1b590a7e65caf4b1e4693b6b53220703f5.tar.gz
  DOWNLOAD_EXTRACT_TIMESTAMP TRUE
)
FetchContent_GetProperties(openfx)
if(NOT openfx_POPULATED)
  FetchContent_Populate(openfx)
endif()

set(OFX_HEADER_DIR "${openfx_SOURCE_DIR}/include")
file(GLOB_RECURSE OFX_HEADER_FILES "${OFX_HEADER_DIR}/*.h")
set(expat_INCLUDE_DIR "${expat_SOURCE_DIR}/expat/lib")
add_subdirectory("${openfx_SOURCE_DIR}/HostSupport" "${CMAKE_BINARY_DIR}/openfx-hostsupport")

# Compile the pinned OpenFX HostSupport library with its real OpenGL render suite.
target_compile_definitions(OfxHost PUBLIC OFX_SUPPORTS_OPENGLRENDER)

add_executable(kinetix-ofx-host
  main.cpp
  render/renderFrameContext.cpp
  render/ofxOpenGLContext.cpp
  render/hostDemoClipInstance.cpp
  render/hostDemoEffectInstance.cpp
  render/hostDemoParamInstance.cpp
)
target_include_directories(kinetix-ofx-host PRIVATE
  "${OFX_HEADER_DIR}"
  "${openfx_SOURCE_DIR}/HostSupport/include"
  "${expat_INCLUDE_DIR}"
  "${CMAKE_CURRENT_SOURCE_DIR}/render"
)
target_compile_definitions(kinetix-ofx-host PRIVATE OFX_SUPPORTS_OPENGLRENDER)
target_link_libraries(kinetix-ofx-host PRIVATE OfxHost expat OpenGL::GL)
if(WIN32)
  target_link_libraries(kinetix-ofx-host PRIVATE opengl32 gdi32 user32)
elseif(APPLE)
  target_link_libraries(kinetix-ofx-host PRIVATE "-framework OpenGL")
else()
  find_library(EGL_LIBRARY EGL REQUIRED)
  target_link_libraries(kinetix-ofx-host PRIVATE ${EGL_LIBRARY} ${CMAKE_DL_LIBS})
endif()

# Official OpenFX Invert example used only for native host integration tests.
add_library(kinetix-test-invert MODULE test-plugin/invert.cpp)
target_include_directories(kinetix-test-invert PRIVATE "${OFX_HEADER_DIR}")
set_target_properties(kinetix-test-invert PROPERTIES
  PREFIX ""
  SUFFIX ".ofx"
  LIBRARY_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/test-plugin-bin"
  RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/test-plugin-bin"
  WINDOWS_EXPORT_ALL_SYMBOLS ON
)
if(WIN32)
  set(OFX_TEST_ARCH "win64")
elseif(APPLE)
  if(CMAKE_SYSTEM_PROCESSOR MATCHES "^(arm64|aarch64)$")
    set(OFX_TEST_ARCH "MacOS-arm64")
  else()
    set(OFX_TEST_ARCH "MacOS-x86-64")
  endif()
else()
  set(OFX_TEST_ARCH "Linux-x86-64")
endif()
set(OFX_TEST_BUNDLE_DIR "${CMAKE_BINARY_DIR}/test-plugins/kinetix-invert.ofx.bundle/Contents/${OFX_TEST_ARCH}")
add_custom_command(TARGET kinetix-test-invert POST_BUILD
  COMMAND ${CMAKE_COMMAND} -E make_directory "${OFX_TEST_BUNDLE_DIR}"
  COMMAND ${CMAKE_COMMAND} -E copy "$<TARGET_FILE:kinetix-test-invert>" "${OFX_TEST_BUNDLE_DIR}/kinetix-invert.ofx"
  VERBATIM
)

# A real Transition-context fixture verifies two connected clips and progress.
add_library(kinetix-test-transition MODULE test-plugin/transition.cpp)
target_include_directories(kinetix-test-transition PRIVATE "${OFX_HEADER_DIR}")
set_target_properties(kinetix-test-transition PROPERTIES
  PREFIX ""
  SUFFIX ".ofx"
  LIBRARY_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/test-plugin-bin"
  RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/test-plugin-bin"
  WINDOWS_EXPORT_ALL_SYMBOLS ON
)
set(OFX_TEST_TRANSITION_BUNDLE_DIR "${CMAKE_BINARY_DIR}/test-plugins/kinetix-transition-test.ofx.bundle/Contents/${OFX_TEST_ARCH}")
add_custom_command(TARGET kinetix-test-transition POST_BUILD
  COMMAND ${CMAKE_COMMAND} -E make_directory "${OFX_TEST_TRANSITION_BUNDLE_DIR}"
  COMMAND ${CMAKE_COMMAND} -E copy "$<TARGET_FILE:kinetix-test-transition>" "${OFX_TEST_TRANSITION_BUNDLE_DIR}/kinetix-transition-test.ofx"
  VERBATIM
)

# GPU fixture calls the real OfxImageEffectOpenGLRenderSuite and writes to the
# host-provided output framebuffer. Its CPU path verifies the optional fallback.
add_library(kinetix-test-gpu MODULE test-plugin/gpu.cpp)
target_include_directories(kinetix-test-gpu PRIVATE "${OFX_HEADER_DIR}")
target_link_libraries(kinetix-test-gpu PRIVATE OpenGL::GL)
set_target_properties(kinetix-test-gpu PROPERTIES
  PREFIX ""
  SUFFIX ".ofx"
  LIBRARY_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/test-plugin-bin"
  RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/test-plugin-bin"
  WINDOWS_EXPORT_ALL_SYMBOLS ON
)
set(OFX_TEST_GPU_BUNDLE_DIR "${CMAKE_BINARY_DIR}/test-plugins/kinetix-gpu-test.ofx.bundle/Contents/${OFX_TEST_ARCH}")
add_custom_command(TARGET kinetix-test-gpu POST_BUILD
  COMMAND ${CMAKE_COMMAND} -E make_directory "${OFX_TEST_GPU_BUNDLE_DIR}"
  COMMAND ${CMAKE_COMMAND} -E copy "$<TARGET_FILE:kinetix-test-gpu>" "${OFX_TEST_GPU_BUNDLE_DIR}/kinetix-gpu-test.ofx"
  VERBATIM
)



if(WIN32)
  target_compile_definitions(kinetix-ofx-host PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN)
endif()
set_target_properties(kinetix-ofx-host PROPERTIES
  RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/bin"
  RUNTIME_OUTPUT_DIRECTORY_DEBUG "${CMAKE_BINARY_DIR}/bin"
  RUNTIME_OUTPUT_DIRECTORY_RELEASE "${CMAKE_BINARY_DIR}/bin"
  RUNTIME_OUTPUT_DIRECTORY_RELWITHDEBINFO "${CMAKE_BINARY_DIR}/bin"
  RUNTIME_OUTPUT_DIRECTORY_MINSIZEREL "${CMAKE_BINARY_DIR}/bin"
)
