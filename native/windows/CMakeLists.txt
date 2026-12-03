cmake_minimum_required(VERSION 3.24)
project(KinetixGpuNative VERSION 1.0.0 LANGUAGES CXX)

if(NOT WIN32)
  message(FATAL_ERROR "Kinetix native GPU bridge currently targets Windows only.")
endif()

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

option(KINETIX_ENABLE_DAWN_INTEROP "Build the optional native Dawn shared-texture import layer" OFF)
set(KINETIX_DAWN_ROOT "" CACHE PATH "Dawn SDK root containing include/webgpu/webgpu_cpp.h")
set(KINETIX_DAWN_LIBRARIES "" CACHE STRING "Semicolon-separated Dawn native/WebGPU libraries")

add_library(kinetix_gpu_bridge SHARED src/gpu_bridge.cpp)
target_include_directories(kinetix_gpu_bridge PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/include)
target_link_libraries(kinetix_gpu_bridge PRIVATE d3d11 dxgi dxguid opengl32)
target_compile_definitions(kinetix_gpu_bridge PRIVATE KINETIX_GPU_BRIDGE_EXPORTS WIN32_LEAN_AND_MEAN NOMINMAX)
if(MSVC)
  target_compile_options(kinetix_gpu_bridge PRIVATE /W4 /permissive- /EHsc)
endif()

add_executable(kinetix-gpu-host src/gpu_host.cpp src/openfx_host.cpp)
target_include_directories(kinetix-gpu-host PRIVATE
  ${CMAKE_CURRENT_SOURCE_DIR}/include
  ${CMAKE_CURRENT_SOURCE_DIR}/../third_party/openfx/include
)
target_link_libraries(kinetix-gpu-host PRIVATE kinetix_gpu_bridge d3d11 dxgi dxguid opengl32)
target_compile_definitions(kinetix-gpu-host PRIVATE WIN32_LEAN_AND_MEAN NOMINMAX)
if(MSVC)
  target_compile_options(kinetix-gpu-host PRIVATE /W4 /permissive- /EHsc)
endif()

add_library(kinetix-ofx-fixture MODULE tests/ofx_sample_plugin.cpp)
target_include_directories(kinetix-ofx-fixture PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/../third_party/openfx/include)
set_target_properties(kinetix-ofx-fixture PROPERTIES
  PREFIX ""
  RUNTIME_OUTPUT_DIRECTORY ${CMAKE_CURRENT_BINARY_DIR}/ofx-fixtures
  LIBRARY_OUTPUT_DIRECTORY ${CMAKE_CURRENT_BINARY_DIR}/ofx-fixtures
  RUNTIME_OUTPUT_DIRECTORY_RELEASE ${CMAKE_CURRENT_BINARY_DIR}/ofx-fixtures
  LIBRARY_OUTPUT_DIRECTORY_RELEASE ${CMAKE_CURRENT_BINARY_DIR}/ofx-fixtures
)

set(KINETIX_NATIVE_BIN ${CMAKE_CURRENT_SOURCE_DIR}/bin)
set_target_properties(kinetix_gpu_bridge PROPERTIES
  RUNTIME_OUTPUT_DIRECTORY ${KINETIX_NATIVE_BIN}
  LIBRARY_OUTPUT_DIRECTORY ${KINETIX_NATIVE_BIN}
  ARCHIVE_OUTPUT_DIRECTORY ${KINETIX_NATIVE_BIN}
  RUNTIME_OUTPUT_DIRECTORY_RELEASE ${KINETIX_NATIVE_BIN}
  LIBRARY_OUTPUT_DIRECTORY_RELEASE ${KINETIX_NATIVE_BIN}
  ARCHIVE_OUTPUT_DIRECTORY_RELEASE ${KINETIX_NATIVE_BIN}
)
set_target_properties(kinetix-gpu-host PROPERTIES
  RUNTIME_OUTPUT_DIRECTORY ${KINETIX_NATIVE_BIN}
  RUNTIME_OUTPUT_DIRECTORY_RELEASE ${KINETIX_NATIVE_BIN}
)

if(KINETIX_ENABLE_DAWN_INTEROP)
  if(NOT KINETIX_DAWN_ROOT OR
     NOT EXISTS "${KINETIX_DAWN_ROOT}/include/webgpu/webgpu_cpp.h" OR
     NOT EXISTS "${KINETIX_DAWN_ROOT}/include/dawn/native/D3D11Backend.h")
    message(FATAL_ERROR "KINETIX_ENABLE_DAWN_INTEROP requires KINETIX_DAWN_ROOT with Dawn native headers.")
  endif()
  if(NOT KINETIX_DAWN_LIBRARIES)
    message(FATAL_ERROR "Set KINETIX_DAWN_LIBRARIES to the Dawn native and WebGPU C++ libraries.")
  endif()

  add_library(kinetix_dawn_interop SHARED src/dawn_shared_texture.cpp)
  target_include_directories(kinetix_dawn_interop PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}/include
    ${KINETIX_DAWN_ROOT}/include
  )
  target_compile_definitions(kinetix_dawn_interop PRIVATE
    KINETIX_DAWN_INTEROP_EXPORTS WIN32_LEAN_AND_MEAN NOMINMAX
  )
  target_link_libraries(kinetix_dawn_interop PRIVATE
    kinetix_gpu_bridge ${KINETIX_DAWN_LIBRARIES} d3d11 dxgi
  )
  if(MSVC)
    target_compile_options(kinetix_dawn_interop PRIVATE /W4 /permissive- /EHsc)
  endif()
  set_target_properties(kinetix_dawn_interop PROPERTIES
    RUNTIME_OUTPUT_DIRECTORY ${KINETIX_NATIVE_BIN}
    LIBRARY_OUTPUT_DIRECTORY ${KINETIX_NATIVE_BIN}
    RUNTIME_OUTPUT_DIRECTORY_RELEASE ${KINETIX_NATIVE_BIN}
    LIBRARY_OUTPUT_DIRECTORY_RELEASE ${KINETIX_NATIVE_BIN}
  )
endif()
