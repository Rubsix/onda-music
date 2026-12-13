cmake_minimum_required(VERSION 3.22.1)
project(ondapitch CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# Rubber Band (GPL-2.0-or-later) en su compilación de un solo archivo: FFT y
# remuestreador integrados, sin hilos ni dependencias externas.
add_library(ondapitch SHARED
        ondapitch.cpp
        rubberband/single/RubberBandSingle.cpp)

target_include_directories(ondapitch PRIVATE ${CMAKE_CURRENT_SOURCE_DIR})
target_compile_definitions(ondapitch PRIVATE NDEBUG)
target_compile_options(ondapitch PRIVATE -O3 -fvisibility=hidden -Wno-unused-parameter)
target_link_options(ondapitch PRIVATE -Wl,--gc-sections -Wl,-z,max-page-size=16384)
