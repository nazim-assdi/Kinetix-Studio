cmake_minimum_required(VERSION 3.20)
project(kinetix_ofx_host LANGUAGES C CXX)

include(FetchContent)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

set(OFX_SUPPORTS_OPENGLRENDER OFF CACHE BOOL "" FORCE)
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

add_executable(kinetix-ofx-host
  main.cpp
  render/renderFrameContext.cpp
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
target_link_libraries(kinetix-ofx-host PRIVATE OfxHost expat)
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
