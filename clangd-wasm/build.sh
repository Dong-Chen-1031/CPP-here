#!/bin/sh -ex
# Builds clangd.wasm from @yowasp/clang 21.1.4-3's LLVM plus clangd-wasi.patch.
# Needs git, curl, python3, ninja, a host clang and CMake >= 3.31.
cd "$(dirname "$0")"
HERE=$(pwd)
mkdir -p build && cd build

LLVM_COMMIT=c37f6c36d202f1454181a98a68fda9fb44b45671
if ! [ -d llvm-src ]; then
  git init -q llvm-src
  git -C llvm-src fetch -q --depth 1 https://github.com/YoWASP/llvm-project $LLVM_COMMIT
  git -C llvm-src checkout -q FETCH_HEAD
  git -C llvm-src apply "$HERE/clangd-wasi.patch"
fi

WASI_SDK=wasi-sdk-27.0-x86_64-linux
if ! [ -d $WASI_SDK ]; then
  curl -L https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-27/$WASI_SDK.tar.gz | tar xzf -
fi
W=$(pwd)/$WASI_SDK

cmake -G Ninja -B tblgen-build -S llvm-src/llvm -DCMAKE_BUILD_TYPE=Release \
  -DLLVM_BUILD_TOOLS=OFF -DLLVM_INCLUDE_UTILS=OFF -DLLVM_INCLUDE_RUNTIMES=OFF \
  -DLLVM_INCLUDE_EXAMPLES=OFF -DLLVM_INCLUDE_TESTS=OFF -DLLVM_INCLUDE_BENCHMARKS=OFF \
  -DLLVM_INCLUDE_DOCS=OFF -DLLVM_TARGETS_TO_BUILD=WebAssembly \
  -DLLVM_ENABLE_PROJECTS="clang;clang-tools-extra" -DCLANG_INCLUDE_TESTS=OFF
ninja -C tblgen-build llvm-tblgen clang-tblgen llvm-min-tblgen clang-tidy-confusable-chars-gen

# Flags follow YoWASP's build.sh; the patch builds clangd itself without LTO.
CF="--sysroot $W/share/wasi-sysroot -mcpu=lime1 -D_WASI_EMULATED_MMAN -flto=thin"
LF="--sysroot $W/share/wasi-sysroot -lwasi-emulated-mman -Wl,--max-memory=4294967296 -Wl,-z,stack-size=8388608,--stack-first -flto=thin -Wl,--strip-all"
cat > Toolchain-WASI.cmake <<END
set(CMAKE_SYSTEM_NAME WASI)
set(CMAKE_SYSTEM_VERSION 1)
set(CMAKE_SYSTEM_PROCESSOR wasm32)
set(CMAKE_FIND_ROOT_PATH_MODE_PROGRAM NEVER)
set(CMAKE_FIND_ROOT_PATH_MODE_LIBRARY ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_INCLUDE ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_PACKAGE ONLY)
set(CMAKE_C_COMPILER $W/bin/clang)
set(CMAKE_C_COMPILER_TARGET wasm32-wasip1)
set(CMAKE_CXX_COMPILER $W/bin/clang++)
set(CMAKE_CXX_COMPILER_TARGET wasm32-wasip1)
set(CMAKE_LINKER $W/bin/wasm-ld)
set(CMAKE_AR $W/bin/ar)
set(CMAKE_RANLIB $W/bin/ranlib)
set(CMAKE_C_FLAGS "$CF")
set(CMAKE_CXX_FLAGS "$CF")
set(CMAKE_EXE_LINKER_FLAGS "$LF")
END

cmake -G Ninja -B clangd-build -S llvm-src/llvm \
  -DCMAKE_TOOLCHAIN_FILE=$(pwd)/Toolchain-WASI.cmake \
  -DLLVM_NATIVE_TOOL_DIR=$(pwd)/tblgen-build/bin \
  -DCLANG_TIDY_CONFUSABLE_CHARS_GEN=$(pwd)/tblgen-build/bin/clang-tidy-confusable-chars-gen \
  -DCMAKE_BUILD_TYPE=MinSizeRel -DLLVM_ENABLE_ASSERTIONS=OFF \
  -DLLVM_BUILD_SHARED_LIBS=OFF -DLLVM_ENABLE_PIC=OFF -DLLVM_BUILD_STATIC=ON \
  -DLLVM_ENABLE_THREADS=OFF -DLLVM_BUILD_RUNTIME=OFF -DLLVM_BUILD_TOOLS=OFF \
  -DLLVM_INCLUDE_UTILS=OFF -DLLVM_BUILD_UTILS=OFF -DLLVM_INCLUDE_RUNTIMES=OFF \
  -DLLVM_INCLUDE_EXAMPLES=OFF -DLLVM_INCLUDE_TESTS=OFF -DLLVM_INCLUDE_BENCHMARKS=OFF -DLLVM_INCLUDE_DOCS=OFF \
  -DLLVM_TARGETS_TO_BUILD=WebAssembly -DLLVM_DEFAULT_TARGET_TRIPLE=wasm32-wasip1 \
  -DLLVM_ENABLE_PROJECTS="clang;clang-tools-extra" \
  -DLLVM_ENABLE_ZLIB=OFF -DLLVM_ENABLE_ZSTD=OFF -DLLVM_ENABLE_LIBXML2=OFF -DLLVM_ENABLE_TERMINFO=OFF \
  -DCLANG_ENABLE_ARCMT=OFF -DCLANG_ENABLE_STATIC_ANALYZER=OFF -DCLANG_INCLUDE_TESTS=OFF \
  -DCLANG_BUILD_EXAMPLES=OFF -DCLANG_INCLUDE_DOCS=OFF \
  -DCLANGD_TIDY_CHECKS=OFF -DCLANGD_MALLOC_TRIM=OFF -DCLANGD_BUILD_XPC=OFF \
  -DCLANGD_ENABLE_REMOTE=OFF -DCLANGD_BUILD_DEXP=OFF \
  -DDEFAULT_SYSROOT=/usr -DCLANG_RESOURCE_DIR=/usr
ninja -C clangd-build clangd
cp clangd-build/bin/clangd "$HERE/clangd.wasm"

# Test inputs for harness/.
cd "$HERE"
if ! [ -f yowasp-pkg/package/gen/llvm-resources.tar ]; then
  mkdir -p yowasp-pkg && (cd yowasp-pkg && npm pack @yowasp/clang@21.1.4-3 && tar xzf yowasp-clang-21.1.4-3.tgz)
fi
mkdir -p work/inc/bits
grep -v -E '^\s*#\s*include\s*<(csetjmp|csignal|cstdalign)>' \
  ../builder/docker/inner/bits/stdc++.h > work/inc/bits/stdc++.h
ls -l clangd.wasm
