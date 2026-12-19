# clangd.wasm

clangd 21.1.4 built for WebAssembly (WASI). The editor runs it in a Web
Worker for errors, completions, hover, go to definition and rename as you
type (`frontend/src/compiler/clangd.worker.ts`).

It runs on a single thread and handles one LSP message per call, so the page
needs no threads, `SharedArrayBuffer` or cross-origin isolation.

## Build

```sh
pip install cmake   # CMake 3.31 or later
./build.sh          # about 1 hour on 4 cores; writes clangd.wasm
```

The source is the same LLVM as the site's compiler (`@yowasp/clang`
21.1.4-3), plus `clangd-wasi.patch`.

You rarely need to build it yourself: the `clangd.wasm` workflow
(`.github/workflows/clangd-wasm.yml`) builds and tests it whenever
`build.sh` or the patch changes, and deploys wait for its output. See
`frontend/LOCAL-COMPILER.md`, "clangd".

## What the patch changes

- Lets clangd build without threads. Work it would hand to a thread runs
  right away, or when its result is first needed.
- Replaces clangd's stdin loop with exported functions (below).
- Links clangd as a WASI reactor. LLVM and Clang use ThinLTO as in YoWASP,
  but clangd's own code does not (ThinLTO broke some of its virtual calls).
- Adds two functions WASI is missing.

## Using it

1. Call `_initialize()`, then `clangd_start()`. The command line comes from
   the WASI args, for example
   `clangd -sync -background-index=0 -pch-storage=memory -clang-tidy=0 --resource-dir=/usr`.
2. For each LSP message: `p = clangd_alloc(n)`, write the JSON there, then
   `out = clangd_handle(p, n)`. `out` points to a NUL-terminated string with
   one JSON-RPC message per line (replies, diagnostics), possibly empty,
   valid until the next call. It is 0 after the `exit` notification.

Headers go in `/usr` (the compiler's `llvm-resources.tar`). Compile flags go
in `initializationOptions.fallbackFlags`.

## Test

```sh
cd harness && npm install
npx playwright install chromium         # and webkit, to test it
node clangd-shim-node.mjs basic        # in Node
python3 -m http.server 8765 -d .. &    # serves clangd-wasm/
node run-browser.mjs basic             # in headless Chromium (or webkit)
```

They need `clangd.wasm` and the test headers that `build.sh` also fetches
(`yowasp-pkg/`, `work/`). `basic` opens a file with five common headers; `bits` uses
`<bits/stdc++.h>`. The Node test uses `@bjorn3/browser_wasi_shim`, because
Node's own `node:wasi` crashes while clangd parses headers.
