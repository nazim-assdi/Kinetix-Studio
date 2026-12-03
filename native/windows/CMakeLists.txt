cmake_minimum_required(VERSION 3.24)
project(KinetixGpuNative VERSION 1.0.0 LANGUAGES CXX)

if(NOT WIN32)
  message(FATAL_ERROR "Kinetix native GPU bridge currently targets Windows only.")
endif()

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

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
target_link_libraries(kinetix-gpu-host PRIVATE kinetix_gpu_bridge d3d11 dxgi dxguid)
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
