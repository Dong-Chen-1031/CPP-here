# in-browser compiler

Experimental. `PUBLIC_LOCAL_COMPILER=true` (the default) ships the toolchain
and adds a Compiler setting with three modes; `false` keeps the backend as the
only compiler and hides the setting. Sharing and other API features are
unaffected.

The PostHog flag `compiler-menu` then picks per device: `auto`, `server` or
`browser` show the setting with that mode as its default (a mode the user
picked wins); `disable`, the flag off or an unknown variant hides it and builds
on the server. The flags are kept in localStorage (`featureFlags`) so they apply
before PostHog loads on the next visit. Until PostHog has ever reported flags
(no `PUBLIC_POSTHOG_PROJECT_TOKEN`, blocked, or a first visit) the setting shows
with Auto.

| Mode       | Builds with                                                                                                                                                                                                |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auto       | The browser when its compiler is downloaded and the device has 4+ cores and 4+ GB (when reported), otherwise the server. If the chosen one cannot be used (network, outage, download), it tries the other. |
| In browser | Always the browser; the first build downloads the compiler with a progress bar and offers to switch to Auto.                                                                                               |
| Server     | Always `/api/build`.                                                                                                                                                                                       |

Unless the mode is Server, on a capable device with a fast, unmetered connection
(Network Information API: no data saver, not cellular, effective type 4g;
without it, devices without a coarse pointer), the compiler is downloaded in
the background 3 seconds after the editor loads and after each server build,
once clangd's own download is over. A failed verification or server build marks the server
unavailable for the session, so Auto then builds in the browser.

Whenever the next build would use the in-browser compiler (the mode, the
device and the server's state say so) and it is downloaded, it is warmed up
in the background: 3 seconds after the page's load event, while the page is
visible, in an idle callback (a timeout on Safari, which has none). The
compile worker loads the toolchain from Cache Storage, gets the precompiled
headers of the editor's code ready (see [Precompiled headers](#precompiled-headers))
and compiles a small program with them. Loading alone saves less
than half: V8 runs clang's code unoptimized at first and optimizes it as it runs,
so the first compile in a worker was about twice as slow as the next even with
the toolchain loaded. In headless Chromium on 4 cores, `#include <iostream>`:
first build 3.9 s, 2.1 s after a warm-up (loading only: 3.0 s);
`bits/stdc++.h` with its PCH: 2.5 s, 1.0 s after a warm-up. The warm-up never
downloads the compiler, and loads a PCH that was never used only where the
background download would run (fast, unmetered, online). The page downloads
that PCH into Cache Storage before the warm-up takes the worker, so a build
does not wait for the download unless it needs that PCH itself, and then at
most 15 seconds before the worker fetches it. A build started
during a warm-up waits for it, and a warm-up queued behind a build only loads
files. Stopping a build that waits for a warm-up skips it. It runs
again after the standard changes, the headers the code starts with change
(2 seconds after the last change, so that an `#include` being typed is not
precompiled letter by letter), the download finishes, the mode changes, and
after each build (stopping a compile discards the worker). A warm-up that
fails stops them for the page.

An in-browser compile slower than 7 seconds suggests the server, once per
session. Measured on an iPhone in production: 4 to 6 seconds for the first
compile after a page load (the toolchain is loaded into the worker), about 2
seconds after that, for `#include <iostream>` without a PCH.

"Stop compiling" (the run button while compiling, or the button in the output
panel) ends the build: a running compile terminates the compile worker, so the
next one loads the toolchain again from Cache Storage; a server request is
left to finish and its answer ignored; a download keeps going for later use.

The output panel names the compiler under "Compiling" in every mode, with the
download progress and a note when Auto fell back to the other one.

The download's progress counts bytes against the sizes in `manifest.json`
(`sizes`, written by `prepare-toolchain.mjs`), not `Content-Length`: Cloudflare
compresses `bundle.js` and `manifest.json` in transit and sends no length for
them, and without every length the bar counted finished files, so it jumped to
77% at once (seven of the nine files are small) and moved twice more. A build of
code that starts with `#include <bits/stdc++.h>` downloads its standard's PCH
alongside the compiler, in the same bar, also when only the PCH is missing;
before, the worker fetched it after the compiler, with nothing shown. The
build waits for that PCH while its bytes arrive, at most 15 seconds without
one; the worker then fetches it, and the build does not wait again.
`browserCompilerBytesStore` holds the bytes, published at most every 50 ms;
`useDownloadProgress()` (`src/components/compilerDownload.tsx`) eases them
with a critically damped spring for the bar and the percentage. A `.zst.bin`
file whose length differs from the manifest's is not stored, and the manifest
is read again from the network (10 seconds at most): its sizes may be an
older build's.

Everything the page downloads goes one way (`src/service/packages.ts`). A
package names the files a feature needs, each next to a `manifest.json` with
their sizes:

| Package     | Files                                                         | Download |
| ----------- | ------------------------------------------------------------- | -------- |
| `sysroot`   | `llvm-resources.tar`, `stdcxx.h`                              | 2.1 MB   |
| `compiler`  | `sysroot`, `bundle.js`, `llvm.core*.wasm`, `memory-helpers.o` | 17.4 MB  |
| `clangd`    | `sysroot`, `clangd.wasm` (`public/clangd/<id>/`)              | 8.6 MB   |
| `pch:<std>` | that standard's PCH of `bits/stdc++.h`                        | 6–15 MB  |

`downloadPackages()` fetches what is missing with `downloadFile()`
(`src/compiler/downloads.ts`) and counts it in a transfer
(`createTransfer()`): the compiler and a build's PCH share one, clangd has its
own. A file two packages share is downloaded once, also when both downloads
run at the same time, so the compiler after clangd is 15.3 MB; if the download
that fetches it fails, the other one fetches it. The workers read
the files with `fetchToolchainFile()`, which downloads only on a miss.

After a failure the user is pointed at the other compiler: a dialog to switch
modes when a forced compiler cannot be used, and a "Try on server" action when
the in-browser compiler rejects the code (the server is also Clang, through
Emscripten, but compiles code that uses C++ exceptions).

Nothing fails silently: `build()` and `browserBuild()` turn any thrown error
into a failed result, `handleRun` and `handleRunAll` report anything else that
throws, and failed downloads (background or started from Settings) show an
alert.

PostHog events: `browser_compiler_download` (`success`, `trigger`: build,
background or settings, `duration_ms`, `bytes`, `files`, `error`) and
`browser_compiler_build` (`success`, `cpp_version`, `cached`, `cold`: the
first compile in a worker, which loads the toolchain, `warmed`: the worker was
warmed up before this build, `used_pch`: the PCH of `bits/stdc++.h`,
`used_includes_pch`: a PCH made of the code's own includes,
`duration_ms` without the download, `failure`: compile_error, unavailable,
cancelled or exception, `error` except for compile errors, which quote the
user's code). Stopping a build sends `code_build_cancelled`.

## Code layout

- `src/service/build.ts`: picks the compiler from the setting and the device,
  falls back, suggests switching. `buildNeedsVerificationStore` tells the UI
  whether the next build needs a Turnstile token.
- `src/service/packages.ts`: the packages, their download and its progress.
- `src/service/browserBuild.ts`: `browserBuild`, `downloadBrowserCompiler`,
  `downloadForBrowserBuild` (the compiler and the build's PCH),
  `isBrowserCompilerDownloaded`, `browserCompilerProgressStore` (`-1` not
  downloaded, `0`–`100` downloading, `101` downloaded) and
  `browserCompilerBytesStore` (the bytes of what is downloading now).
- `src/service/serverBuild.ts`: `/api/build`.
- `src/service/run.ts`: runs the built program.

## How it works

- **Compiler**: [`@yowasp/clang`](https://www.npmjs.com/package/@yowasp/clang)
  `21.1.4-3` (LLVM/Clang/LLD 21.1.4 built for WASI, target `wasm32-wasip1`).
- `src/compiler/toolchainCache.ts` keeps the downloaded files in Cache Storage
  (`cpp-here-downloads`; a download deletes the files of other toolchain and
  clangd ids), so they survive reloads and "downloaded" can be checked
  offline. Insecure origins have no Cache Storage and fetch from the network
  every time. Files are stored from a Blob: Chrome took seconds to commit a
  stored clone of the streamed response, and a page closed before that lost
  the file.
- `src/compiler/compile.worker.ts` loads the toolchain once per worker, then
  runs `clang++` for each build. Every clang/wasm-ld run gets a fresh wasm
  instance; only the downloaded and compiled modules are kept.
- `src/compiler/runtime.worker.ts` runs the program with
  `@bjorn3/browser_wasi_shim`: stdin, stdout and stderr only, no filesystem or
  sockets.
- `src/compiler/toolchain.json` holds the toolchain version and the compile,
  PCH and link flags, shared by the worker and `scripts/prepare-toolchain.mjs`.
- `scripts/toolchain-id.mjs` derives the toolchain id: the version plus a hash
  of every input of the toolchain (`toolchain.json`, `bits/stdc++.h`,
  `memory-helpers.cpp`, the scripts). It names the URL and the Cache Storage
  entry, so changing any input makes browsers download the new toolchain
  instead of reusing cached files of the old one; the version needs no bump.
  Its Vite plugin defines `__TOOLCHAIN_ID__` for the app and the tests.

Flags match the backend where it matters: `-O2`, template/constexpr depth 50,
8 MB stack (`-z stack-size`, `--stack-first`), 512 MiB memory
(`--max-memory`, with `malloc`/`calloc`/`realloc` wrapped to report the limit),
32 MiB output, the UI's time limit. Integer division by zero traps. No C++
exceptions, `setjmp`/`longjmp` or signals (WASI preview 1). Linked with
`-lc-printscan-long-double` (wasi-libc otherwise traps on long double I/O) and
WASI's process clock emulation, so `clock()` works; it measures wall time and
`CLOCKS_PER_SEC` is 10⁹, not Linux's 10⁶.

`prepare-toolchain.mjs` patches YoWASP's `bundle.js`: its in-memory filesystem
copied a file on every write, quadratic in the file's size, so an object file
with a large zero-initialized array (`int a[8000000];`, 32 MB) took 30 to 70
seconds to write. The script fails if a new release changes that code.

YoWASP's Clang is built with assertions enabled (the wasm holds about 15,000
of their messages, and one fires under `-ftime-trace` with a PCH). A build
without them would compile everything faster, but it would be our own build:
see [Trust](#trust).

## Precompiled headers

Parsing the standard headers is most of a build that has to: 1.4 of the 1.5
seconds of an `#include <iostream>` hello world. So every build that can
loads them precompiled:

- Code that starts with `#include <bits/stdc++.h>` (the server's rule,
  `startsWithStdcxx()` in `src/compiler/pchRule.ts`) uses the PCH shipped for
  its standard.
- Other code gets a PCH of the headers it starts with: its `#include <...>`
  lines up to the first line that is not one, comments, blank lines and
  `#pragma GCC optimize/target` aside (`leadingIncludes()`). Loaded before
  line 1 it means the same as the source, as nothing comes before those lines
  and including a standard header twice does nothing; a `#define` or anything
  else first means no PCH, as it could change what a header declares. The
  compile worker makes it on a warm-up, with clang, in 2 to 4 seconds; keeps
  the last two in memory; and stores the last three in the toolchain's Cache
  Storage (`includes/<hash of the standard and the headers>.pch`, about 13 MB
  each, as libc++'s `<iostream>` alone is most of that), so that a returning
  visitor's first build has one. A build never waits for one to be made:
  without one it compiles as before, and the warm-up after that build makes
  it for the next. A stored PCH is not trusted until a build with it has
  succeeded, or failed with the same errors as without it: a build that fails
  with it is repeated without, and the PCH is deleted if that one succeeds.

Both are built with `-fpch-instantiate-templates` (`pchFlags` in
`toolchain.json`). Without it clang repeated, in every build, the template
instantiations pending at the end of the PCH: 0.3 seconds for an empty `main`
after `bits/stdc++.h`. The linked program is the same, byte for byte, with a
PCH of its includes as without one (24 regression cases compared).

The worker also asks clang's driver what to run (`clang++ -###`) once per set
of arguments, not before every build as YoWASP's `runClang` does, which
started clang a third time (20 ms).

Where a build spends its time (Node, same wasm): the compiler proper (cc1)
95%, the linker 60 ms, the driver 20 ms. What is left after the headers is
mostly `-O2` on the instantiated templates (0.7 of the 0.9 seconds of the
shortest-path program below), which is the same work as on the server.

Headless Chromium on 4 cores, c++17, milliseconds. In a worker that has
compiled before (`node test/browser/speed.mjs`, median of 7 builds, each of
slightly different code):

| Program                                                     | Before | Now |
| ----------------------------------------------------------- | ------ | --- |
| Hello world, `<iostream>`                                   | 1467   | 101 |
| Hello world, `<bits/stdc++.h>`                              | 531    | 266 |
| Shortest path (vector, map, queue, string, sort), 6 headers | 2072   | 918 |
| Shortest path, `<bits/stdc++.h>`                            | 1044   | 818 |

The first build of a page (`node test/browser/warmup.mjs`, median of 5):

| Code                                         | Without a warm-up | The warm-up takes | After a warm-up |
| -------------------------------------------- | ----------------- | ----------------- | --------------- |
| `<iostream>`, before                         | 3013              | 3065              | 1631            |
| `<iostream>`, first visit with these headers | 3236              | 3870              | 148             |
| `<iostream>`, a later visit                  | 1150              | 1307              | 157             |
| `<bits/stdc++.h>`, before                    | 1993              | 1636              | 854             |
| `<bits/stdc++.h>`, now                       | 1587              | 1121              | 613             |

## Errors and completions as you type

The editor checks the code as it is typed
with clangd (see "clangd" below), in a worker of its own
(`src/compiler/clangd.worker.ts`), so that it never holds up a build. The
worker speaks the Language Server Protocol (JSON-RPC strings over
`postMessage`) to
[`@codemirror/lsp-client`](https://www.npmjs.com/package/@codemirror/lsp-client),
which the editor uses for diagnostics, completion, signature help, hover, go
to definition (F12 or Ctrl/Cmd+click), references (Shift-F12) and rename (F2).

It runs (`src/service/languageService.ts`) when the site was built with a
`clangd.wasm` and the toolchain (`PUBLIC_LOCAL_COMPILER`), the browser has
workers and WebAssembly, the PostHog flag `editor-language-service` is on (or
flags were never reported, or privacy mode) and the setting "Errors and
Completions" is on. It needs neither the compiler nor the compiler menu's
flag. The setting is on by default where the device passes Auto mode's
test (4+ cores, 4+ GB); a slower one can turn it on. Under it, the settings
show what clangd is doing or waiting for. A worker that fails
(`editor_language_service_failed`) starts again only from its retry button, or
on the next visit. Without a `clangd.wasm` there is none, and
the editor offers only its keyword completions.

An earlier version ran the compiler's own clang for this
(`-fsyntax-only` and `-code-completion-at`, parsing their output); clangd
replaced it, being faster after an edit (35-85 ms against 200-300 ms) and
adding hover, go to definition, references and rename.

## clangd

The site is built with a `clangd.wasm` (`../clangd-wasm/`, built by
`build.sh` or downloaded from the `clangd.wasm` workflow's artifact), which
`src/compiler/clangd.worker.ts` runs.

`npm run dev` and the builds download the tested one for these sources when
there is none yet, or when the sources changed (`scripts/download-clangd.mjs`).
Until CI has built and tested those sources, it warns and keeps the one already
there, or downloads the newest tested one, so you may be testing an older clangd.
That needs `jq` and the GitHub CLI, logged in (`gh auth login`); without them
the site runs without clangd. A `clangd.wasm` or `clangd.wasm.gz` you put there
yourself is kept; `npm run clangd:download` replaces the latter. CI skips this.
To build with a file elsewhere, set `CLANGD_WASM` to its path in the shell (not
in `.env`, which not every script reads); nothing is downloaded then.
`npm run deploy` only downloads one built on main (`--main`).

Deploys (`.github/workflows/deploy-frontend.yml`) wait for the `clangd.wasm`
that `clangd-wasm.yml` built from the same `build.sh` and `clangd-wasi.patch`
and tested, and never take an older one. There is one already
(`tested-clangd-wasm-<hash>` in the branch's or main's cache), or another
branch built it and it is tested again (its artifact `clangd-wasm-<hash>`,
kept 90 days; minutes), or it is built (hours). So change those two files on
a branch: main then only tests that branch's build again. When only the
editor's code around clangd changed, the tests run again: a preview does not
wait for them, production does. Production also waits for the CI and Browser
Compiler Regression runs of the same push
(`.github/scripts/wait-for-workflows.sh`), and does not deploy if one failed;
`npm run deploy` from your own machine waits for nothing.

clangd is built for WASI as a single-threaded "reactor": each LSP message is
one call into the module (`clangd_handle`), which returns what clangd sends
back, so it needs no threads, SharedArrayBuffer, JSPI or cross-origin
isolation. It parses with the compiler's own headers (`llvm-resources.tar`,
from the toolchain's Cache Storage) and the build's flags; a `/.clangd` turns
off include-cleaner warnings and header insertion. `cppHere/setCompileOptions`
(the standard, and whether the build may run on the server, which has
exceptions) becomes a compile command for `/main.cpp`.

`scripts/clangd.mjs` (part of `npm run toolchain` and the builds) copies it to
`public/clangd/<id>/clangd.wasm.zst.bin`, 6.2 MiB (8.9 as gzip), with a
`manifest.json` of its size, and defines `CLANGD_ID`;
without one, `CLANGD_ID` is empty and there is no language service. Privacy
mode does not change it (it all runs on the device). The page downloads the
`clangd` package (8.6 MB, 6.5 MB once the compiler is there) as soon as the
editor loads, on any connection, and then starts the worker; only with the
browser's data saver on, or an effective connection type of 2g, it waits for
the user's OK in the settings, also where there is no Cache Storage. The
settings show the download's progress. A file the cache does not take (out of
quota) does not stop clangd: the worker fetches it. A new `CLANGD_ID` deletes
the old file. The setting "Errors and Completions"
turns it off.

Headless Chromium, 4 cores (`node test/browser/clangd.mjs [chromium|webkit]`):

| Step                                                           | ms    |
| -------------------------------------------------------------- | ----- |
| Loading clangd (headers cached)                                | 370   |
| First diagnostics, five headers (the preamble)                 | 2465  |
| Diagnostics after an edit (includes the client's 500 ms delay) | 560   |
| Completion after `v.`                                          | 50    |
| Hover                                                          | 13    |
| Go to definition                                               | 1     |
| bits/stdc++.h, first diagnostics                               | 4040  |
| A keystroke with completion while typing                       | 32-53 |
| Diagnostics after typing stops                                 | 300   |

clangd is single-threaded: while it builds a preamble (a new `#include`),
other requests wait. The worker drops requests the client cancelled in the
meantime.

While the user types, diagnostics wait. clangd -sync builds the AST for
diagnostics on every `didChange` (35-85 ms), and the client sends one before
every completion request; so the worker sends those with clangd's
`wantDiagnostics: false` (4 ms), and once clangd has been idle for 250 ms an
empty `didChange` with `wantDiagnostics: true` brings the latest text's.

Completions are re-sorted for contest code (`src/compiler/clangdRanking.ts`):
`cin` and `cout` first, then each item's clangd score multiplied by how often
contest code uses its name (`push_back`, `size`, `sort` up; reserved `_`
names, C library macros such as `ARG_MAX`, `atomic_*` and namespaces other
than `std` down). clangd sends its best 500 (`--limit-results`, with
overloads bundled into one item), since its own best 100 for `c` or `p` are
mostly C library macros; the worker passes on the best 150. CodeMirror still
ranks by how well the typed text matches first, and by this order among
equal matches.

## Offline

Once the compiler is downloaded, the editor opens, compiles and runs without a
network. `public/sw.js`, a service worker registered by the editor page
(`src/lib/offline.ts`, production builds only), keeps what the toolchain cache
does not:

- The editor page, network first: after 4 seconds without an answer, or none
  at all, the cached copy. Offline, `/` opens the editor too (on the server it
  redirects to a language).
- Every script, stylesheet and wasm module the editor can load, including both
  workers, cache first (they are named by content hash). They are precached
  when the worker installs, so features not yet used work offline too.
- `/toolchain/<id>/` from Cache Storage: `bundle.js` is one of the toolchain
  files, so the compile worker's `import()` of it works offline. Other files
  of `public/` (icons, fonts) are cached as they load.

`/api/*` and other origins (Turnstile, PostHog) are never touched. Offline
(`navigator.onLine` false), Auto mode builds in the browser on any device that
has the compiler downloaded, and a server build fails at once instead of
waiting 30 seconds for Turnstile.

`scripts/service-worker.mjs` writes the worker's manifest after `astro build`:
the precache list, found by following references from the editor's HTML, and
every file of `_astro/`. Its version is a hash of both, so each deploy that
changes an asset installs a new worker; it copies over the cached files the
new build still has (fonts loaded on use), then deletes the old cache. A
failed install leaves the previous version serving. `/reset` unregisters the
worker and deletes its cache and the downloads.

## Generated assets

`npm run toolchain` (in `frontend`) writes
`public/toolchain/<id>/`, ignored by Git. `dev`, `build` and `deploy` run it
first while PUBLIC_LOCAL_COMPILER is on (the first time takes a few minutes):

| File                                                                                                                    | Size                                                       |
| ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `bundle.js` (YoWASP's loader)                                                                                           | 0.25 MB                                                    |
| `llvm.core*.wasm.zst.bin` (Clang/LLD)                                                                                   | 15.1 MB (gzip: 21.9)                                       |
| `llvm-resources.tar.zst.bin` (sysroot, libc++)                                                                          | 2.1 MB (gzip, not pruned: 4.3)                             |
| `cxx<nn>.pch.zst.bin`, downloaded only for its standard and only when the source starts with `#include <bits/stdc++.h>` | 6.2 (c++98) to 15.1 (c++23) MB; c++17 10.3 MB (gzip: 12.2) |
| `stdcxx.h`, `memory-helpers.o`, `manifest.json`, licenses                                                               | small                                                      |

Large files are zstd bytes named `.zst.bin` (level 22, a 16 MB window, with a
checksum; `scripts/zstd.mjs`) and decompressed in the worker by
[`zstddec`](https://www.npmjs.com/package/zstddec), zstd's own decoder as
60 KB of WebAssembly (`src/compiler/zstd.ts`): Cloudflare static assets have a
25 MiB per-file cap, and no browser's `DecompressionStream` reads zstd or
brotli yet. zstd made the compiler a third smaller than gzip -9 and
decompresses its 73 MB in 75 ms, against 135 ms for the browser's gunzip; xz
was 8% smaller still but took 800 ms on every load, and a decoder in plain
JavaScript (`fzstd`) 450 ms or more. The decoder keeps a window's worth of
memory for the worker's life, hence 16 MB (a 128 MB window saves 0.25 MB).
Do not serve them with a `Content-Encoding` header. Cloudflare's default
`max-age=0, must-revalidate` plus ETags means a returning visitor revalidates
instead of downloading again.

The script checks the installed `@yowasp/clang` version, prunes the sysroot,
builds a PCH per standard and compiles and runs a smoke test with each, and
skips the work when its inputs are unchanged. The sysroot loses what no build
for `wasm32-wasip1` reads (`pruneSysroot`): other targets' intrinsics, OpenCL,
HLSL, CUDA and OpenMP wrappers, sanitizer and profiling interfaces, libc++'s
frozen C++03 headers (used only with `_LIBCPP_USE_FROZEN_CXX03_HEADERS`) and
wasi-libc's symbol lists: 29.6 to 16.2 MB unpacked, which the worker and
clangd also no longer unpack on every load. The PCHs and smoke tests are built
from the pruned sysroot, so pruning a header `bits/stdc++.h` needs fails the
script. It needs Node 22.15 or newer (zlib's zstd). It deletes toolchains of other ids under
`public/toolchain/`. The PCHs build in parallel worker threads
(`scripts/toolchain-worker.mjs`, at most `TOOLCHAIN_JOBS` at a time, by
default one per core): about 1 minute on 4 cores, 2 minutes one at a time.

`build`, `build:static`, `deploy` and `deploy:preview` run it with
`--if-enabled`, which skips the toolchain when `PUBLIC_LOCAL_COMPILER`
(environment or `frontend/.env`) is set to anything but `true`.

The Docker image (`docker/frontend/Dockerfile`) generates the toolchain in its
own build stage, so with `PUBLIC_LOCAL_COMPILER` enabled the container finds
it up to date at container start. Run the script with Node, not Bun: Bun's
`node:wasi` ignores the `stdout` fd and the PCH smoke test fails.

## Trust

Pinned to `21.1.4-3`: the last release with npm provenance, built by
[YoWASP's GitHub Actions](https://github.com/YoWASP/clang/blob/release/.github/workflows/package.yml).
YoWASP moved to Codeberg in March 2026 and later releases are published without
provenance. Verify with `npm audit signatures`. Upgrading means either trusting
an unattested build or building YoWASP Clang ourselves.

## Tests

From `frontend`, after `npm run toolchain`:

```sh
npm run test:browser                # regression cases × standards
INCLUDES_PCH=1 npm run test:browser # the same, each with a PCH of its includes
node test/browser/pch-rule.mjs      # PCH eligibility matches the backend rule
node test/browser/build.mjs && node test/browser/bundled.mjs
node test/browser/integration.mjs   # run flows, asserts no /api/build request
node test/browser/warmup.mjs        # first build with and without a warm-up
node test/browser/speed.mjs         # build times in a warmed-up worker
node test/browser/clangd.mjs        # the language service, with a clangd.wasm
npx astro sync && npx wrangler types && npx tsc --noEmit
```

Set `CHROME_PATH` to use an installed Chrome. `CASE`, `AFTER` and `MAX_MS`
filter the regression run, which builds on `PAGES` pages at once (by default
the number of cores, at most 4). `ROUNDS` sets how many times `warmup.mjs`
times each first build (default 3).

CI (`.github/workflows/browser-compiler.yml`) runs `pch-rule.mjs`, the
regression cases (also with `INCLUDES_PCH=1`) and `warmup.mjs` when the
compiler, its toolchain inputs or the cases change, with `public/toolchain/`
cached by toolchain id. The deploy workflow
(`.github/workflows/deploy-frontend.yml`) uses the same cache key, so a deploy
only builds the toolchain when it changed.

Verified in headless Chromium:

- 77/77 regression case/standard combinations, including `cpp23_features`
  (`std::flat_map`) and the new `large_local_array` (needs the 8 MB stack);
  and again with `INCLUDES_PCH=1`, where `bits/stdc++.h` too goes through a
  PCH made in the browser (64 of the builds used one; the others fail to
  compile, start with something else or ran before the download).
- 49 PCH eligibility cases match `cpp-here-build`.
- `warmup.mjs`: a warm-up downloads nothing without the compiler, and no PCH
  unless allowed; the first build after one is faster. A PCH of the code's
  own includes is made by a warm-up, used by the next build and by the next
  page's, not used after a `#define`, and deleted when clang cannot read it
  (the build then succeeds without); a missing header and an error below the
  includes are reported on their lines. `integration.mjs`: a new page warms
  up by itself 3 seconds after `prepareBuild()`, and its first build reports
  `warmed`, not `cold`, and the PCH of its kind.
- Production build with the feature enabled; clicking Run in the built
  editor compiles and runs locally with no `/api/build` request.

Not yet measured on phones, Safari or Firefox.

## Known gaps

- First use downloads about 17 MB, plus the PCH (10 MB for c++17); the
  in-memory build cache (eight entries) does not survive a reload. What is
  left is Clang's code itself (63 of its 73 MB are the code section, 15 MB
  compressed); less would take a build of our own (see [Trust](#trust)).
- Offline, a `-std` whose PCH was never used compiles without one (slower).
- A PCH of the code's own includes exists after the first warm-up or build
  with those includes and that standard: a build before that, such as one
  right after an `#include` was added, takes as long as it used to. Up to
  three are stored, about 40 MB.
- Compiler timeout is 180 seconds after the download.
