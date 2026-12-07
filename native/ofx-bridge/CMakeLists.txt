cmake_minimum_required(VERSION 3.20)
project(kinetix_ofx_host LANGUAGES C CXX)
enable_testing()
add_subdirectory(${CMAKE_CURRENT_SOURCE_DIR}/../media-engine ${CMAKE_BINARY_DIR}/media-engine)

include(FetchContent)

# The official BSD-3-Clause OpenFX HostSupport implementation provides the
# standard property, memory, parameter, clip and image-effect suites.
set(EXPAT_BUILD_TOOLS OFF CACHE BOOL "" FORCE)
set(EXPAT_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(EXPAT_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(EXPAT_SHARED_LIBS OFF CACHE BOOL "" FORCE)
FetchContent_Declare(kinetix_expat
  URL https://github.com/libexpat/libexpat/archive/refs/tags/R_2_7_1.tar.gz
  DOWNLOAD_EXTRACT_TIMESTAMP TRUE
)
FetchContent_GetProperties(kinetix_expat)
if(NOT kinetix_expat_POPULATED)
  FetchContent_Populate(kinetix_expat)
  add_subdirectory(${kinetix_expat_SOURCE_DIR}/expat ${kinetix_expat_BINARY_DIR}/expat EXCLUDE_FROM_ALL)
endif()

FetchContent_Declare(kinetix_openfx
  URL https://github.com/AcademySoftwareFoundation/openfx/archive/refs/tags/OFX_Release_1.5.1.tar.gz
  DOWNLOAD_EXTRACT_TIMESTAMP TRUE
)
FetchContent_GetProperties(kinetix_openfx)
if(NOT kinetix_openfx_POPULATED)
  FetchContent_Populate(kinetix_openfx)
endif()
# Kinetix enables the API-independent OverlayInteractV2 DrawSuite.
# OpenFX HostSupport 1.5.1 only reads the legacy V1 descriptor property, so
# patch its generated build tree to prefer V2 and pass the DrawContext handle.
set(OFX_IMAGE_EFFECT_HOST_SOURCE "${kinetix_openfx_SOURCE_DIR}/HostSupport/src/ofxhImageEffect.cpp")
file(READ "${OFX_IMAGE_EFFECT_HOST_SOURCE}" OFX_IMAGE_EFFECT_HOST_TEXT)
string(REPLACE
  "{ kOfxImageEffectPluginPropOverlayInteractV1, Property::ePointer, 1, false, NULL },"
  "{ kOfxImageEffectPluginPropOverlayInteractV1, Property::ePointer, 1, false, NULL },\n        { kOfxImageEffectPluginPropOverlayInteractV2, Property::ePointer, 1, false, NULL },"
  OFX_IMAGE_EFFECT_HOST_TEXT "${OFX_IMAGE_EFFECT_HOST_TEXT}")
string(REPLACE
  "return (OfxPluginEntryPoint *)(_properties.getPointerProperty(kOfxImageEffectPluginPropOverlayInteractV1));"
  "if (_properties.getPointerProperty(kOfxImageEffectPluginPropOverlayInteractV2)) return (OfxPluginEntryPoint *)(_properties.getPointerProperty(kOfxImageEffectPluginPropOverlayInteractV2));\n        return (OfxPluginEntryPoint *)(_properties.getPointerProperty(kOfxImageEffectPluginPropOverlayInteractV1));"
  OFX_IMAGE_EFFECT_HOST_TEXT "${OFX_IMAGE_EFFECT_HOST_TEXT}")
if(NOT OFX_IMAGE_EFFECT_HOST_TEXT MATCHES "kOfxImageEffectPluginPropOverlayInteractV2")
  message(FATAL_ERROR "Could not enable OpenFX OverlayInteractV2 in HostSupport.")
endif()
file(WRITE "${OFX_IMAGE_EFFECT_HOST_SOURCE}" "${OFX_IMAGE_EFFECT_HOST_TEXT}")

set(OFX_INTERACT_HOST_SOURCE "${kinetix_openfx_SOURCE_DIR}/HostSupport/src/ofxhInteract.cpp")
file(READ "${OFX_INTERACT_HOST_SOURCE}" OFX_INTERACT_HOST_TEXT)
string(REPLACE
  "{ kOfxPropKeySym, Property::eInt, 1, false, \"0\" },"
  "{ kOfxPropKeySym, Property::eInt, 1, false, \"0\" },\n        { \"OfxInteractPropDrawContext\", Property::ePointer, 1, false, NULL },"
  OFX_INTERACT_HOST_TEXT "${OFX_INTERACT_HOST_TEXT}")
if(NOT OFX_INTERACT_HOST_TEXT MATCHES "OfxInteractPropDrawContext")
  message(FATAL_ERROR "Could not add DrawSuite context to OpenFX interact arguments.")
endif()
file(WRITE "${OFX_INTERACT_HOST_SOURCE}" "${OFX_INTERACT_HOST_TEXT}")

set(OFX_HEADER_DIR "${kinetix_openfx_SOURCE_DIR}/include")
file(GLOB_RECURSE OFX_HEADER_FILES "${OFX_HEADER_DIR}/*.h")
set(expat_INCLUDE_DIR "${kinetix_expat_SOURCE_DIR}/expat/lib")
add_subdirectory(${kinetix_openfx_SOURCE_DIR}/HostSupport ${kinetix_openfx_BINARY_DIR}/HostSupport EXCLUDE_FROM_ALL)

add_executable(kinetix-ofx-scan src/ofx_scan.cpp)
target_compile_features(kinetix-ofx-scan PRIVATE cxx_std_17)
set_target_properties(kinetix-ofx-scan PROPERTIES
  CXX_EXTENSIONS OFF
  RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/bin"
  RUNTIME_OUTPUT_DIRECTORY_DEBUG "${CMAKE_BINARY_DIR}/bin"
  RUNTIME_OUTPUT_DIRECTORY_RELEASE "${CMAKE_BINARY_DIR}/bin"
  RUNTIME_OUTPUT_DIRECTORY_RELWITHDEBINFO "${CMAKE_BINARY_DIR}/bin"
  RUNTIME_OUTPUT_DIRECTORY_MINSIZEREL "${CMAKE_BINARY_DIR}/bin"
)
if(MSVC)
  target_compile_options(kinetix-ofx-scan PRIVATE /W4 /permissive- /EHsc)
  target_compile_definitions(kinetix-ofx-scan PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN)
else()
  target_compile_options(kinetix-ofx-scan PRIVATE -Wall -Wextra -Wpedantic)
  if(UNIX AND NOT APPLE)
    target_link_libraries(kinetix-ofx-scan PRIVATE dl)
  endif()
endif()

add_library(kinetix-ofx-fixture SHARED tests/ofx_fixture.cpp)
target_compile_features(kinetix-ofx-fixture PRIVATE cxx_std_17)
set_target_properties(kinetix-ofx-fixture PROPERTIES
  PREFIX ""
  SUFFIX ".ofx"
  LIBRARY_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/qa-plugins"
  RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/qa-plugins"
  LIBRARY_OUTPUT_DIRECTORY_DEBUG "${CMAKE_BINARY_DIR}/qa-plugins"
  LIBRARY_OUTPUT_DIRECTORY_RELEASE "${CMAKE_BINARY_DIR}/qa-plugins"
  RUNTIME_OUTPUT_DIRECTORY_DEBUG "${CMAKE_BINARY_DIR}/qa-plugins"
  RUNTIME_OUTPUT_DIRECTORY_RELEASE "${CMAKE_BINARY_DIR}/qa-plugins"
)

add_executable(kinetix-ofx-host src/ofx_host.cpp)
target_compile_features(kinetix-ofx-host PRIVATE cxx_std_17)
target_link_libraries(kinetix-ofx-host PRIVATE OfxHost)
target_include_directories(kinetix-ofx-host PRIVATE
  "${kinetix_openfx_SOURCE_DIR}/include"
  "${kinetix_openfx_SOURCE_DIR}/HostSupport/include"
)
set_target_properties(kinetix-ofx-host PROPERTIES
  CXX_EXTENSIONS OFF
  RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/bin"
  RUNTIME_OUTPUT_DIRECTORY_DEBUG "${CMAKE_BINARY_DIR}/bin"
  RUNTIME_OUTPUT_DIRECTORY_RELEASE "${CMAKE_BINARY_DIR}/bin"
  RUNTIME_OUTPUT_DIRECTORY_RELWITHDEBINFO "${CMAKE_BINARY_DIR}/bin"
  RUNTIME_OUTPUT_DIRECTORY_MINSIZEREL "${CMAKE_BINARY_DIR}/bin"
)

if(WIN32)
  set(OFX_BUNDLE_ARCH "win64")
elseif(APPLE)
  set(OFX_BUNDLE_ARCH "MacOS-x86-64")
else()
  if(CMAKE_SIZEOF_VOID_P EQUAL 8)
    set(OFX_BUNDLE_ARCH "Linux-x86-64")
  else()
    set(OFX_BUNDLE_ARCH "Linux-x86")
  endif()
endif()
set(OFX_FIXTURE_ROOT "${CMAKE_BINARY_DIR}/qa-plugins")
set(OFX_FIXTURE_BUNDLE "${OFX_FIXTURE_ROOT}/kinetix-ofx-invert-fixture.ofx.bundle")
set(OFX_FIXTURE_BINARY_DIR "${OFX_FIXTURE_BUNDLE}/Contents/${OFX_BUNDLE_ARCH}")
file(MAKE_DIRECTORY "${OFX_FIXTURE_BINARY_DIR}")

add_library(kinetix-ofx-invert-fixture SHARED tests/ofx_invert_fixture.cpp)
target_compile_features(kinetix-ofx-invert-fixture PRIVATE cxx_std_17)
target_include_directories(kinetix-ofx-invert-fixture PRIVATE "${kinetix_openfx_SOURCE_DIR}/include")
set_target_properties(kinetix-ofx-invert-fixture PROPERTIES
  PREFIX ""
  OUTPUT_NAME "kinetix-ofx-invert-fixture.ofx"
  SUFFIX ""
  LIBRARY_OUTPUT_DIRECTORY "${OFX_FIXTURE_BINARY_DIR}"
  RUNTIME_OUTPUT_DIRECTORY "${OFX_FIXTURE_BINARY_DIR}"
  LIBRARY_OUTPUT_DIRECTORY_DEBUG "${OFX_FIXTURE_BINARY_DIR}"
  LIBRARY_OUTPUT_DIRECTORY_RELEASE "${OFX_FIXTURE_BINARY_DIR}"
  RUNTIME_OUTPUT_DIRECTORY_DEBUG "${OFX_FIXTURE_BINARY_DIR}"
  RUNTIME_OUTPUT_DIRECTORY_RELEASE "${OFX_FIXTURE_BINARY_DIR}"
)
