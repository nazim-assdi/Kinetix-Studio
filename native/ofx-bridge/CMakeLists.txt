cmake_minimum_required(VERSION 3.20)
project(kinetix_ofx_scan LANGUAGES CXX)

add_executable(kinetix-ofx-scan src/ofx_scan.cpp)
target_compile_features(kinetix-ofx-scan PRIVATE cxx_std_17)
set_target_properties(kinetix-ofx-scan PROPERTIES
  CXX_EXTENSIONS OFF
  RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/bin"
)
foreach(CONFIG DEBUG RELEASE RELWITHDEBINFO MINSIZEREL)
  set(CMAKE_RUNTIME_OUTPUT_DIRECTORY_${CONFIG} "${CMAKE_BINARY_DIR}/bin")
endforeach()
if(MSVC)
  target_compile_options(kinetix-ofx-scan PRIVATE /W4 /permissive- /EHsc)
  target_compile_definitions(kinetix-ofx-scan PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN)
else()
  target_compile_options(kinetix-ofx-scan PRIVATE -Wall -Wextra -Wpedantic)
  if(UNIX AND NOT APPLE)
    target_link_libraries(kinetix-ofx-scan PRIVATE dl)
  endif()
endif()
