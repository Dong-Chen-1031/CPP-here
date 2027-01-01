// Times the first in-browser build of a page with and without a warm-up
// (warmBrowserCompiler), and checks that a warm-up downloads nothing it was
// not allowed to. Run from `frontend` after `npm run toolchain`.
import { createServer } from "vite";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
    readToolchainInputs,
    toolchainId,
} from "../../scripts/toolchain-id.mjs";
import { COMPRESSED_SUFFIX, pchFile } from "../../scripts/zstd.mjs";
import { testEnv } from "./test-env.mjs";

const frontend = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../..",
);
const server = await createServer({
    configFile: false,
    optimizeDeps: {
        entries: ["test/browser/index.html"],
        include: ["@bjorn3/browser_wasi_shim", "zstddec/stream"],
    },
    root: frontend,
    publicDir: path.join(frontend, "public"),
    plugins: [toolchainId(), testEnv()],
    // No HMR socket: when Chrome drops it, Vite's client reloads the page.
    server: { host: "127.0.0.1", port: 5182, ws: false, hmr: false },
});
await server.listen();
const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || undefined,
    args: ["--no-sandbox"],
});
const STD = "c++17";
const toolchainDir = path.join(
    frontend,
    "public/toolchain",
    (await readToolchainInputs()).id,
);
const pchSize = (await fs.stat(path.join(toolchainDir, pchFile(STD)))).size;
// The "compiler" package, less the manifest.
const toolchainFiles = [
    "bundle.js",
    ...JSON.parse(
        await fs.readFile(
            path.join(frontend, "src/compiler/toolchain.json"),
            "utf8",
        ),
    ).assets.map((name) => name + COMPRESSED_SUFFIX),
    "stdcxx.h",
    "memory-helpers.o",
];
const ROUNDS = Number(process.env.ROUNDS || 3);
const plain = (n) =>
    `#include <iostream>\nint main() { int x = ${n}; std::cout << x * 2; }\n`;
const bits = (n) =>
    `#include <bits/stdc++.h>\nusing namespace std;\nint main() { vector<int> v(${n}); sort(v.begin(), v.end()); cout << v.size(); }\n`;

async function openPage(context) {
    const page = await context.newPage();
    const toolchainRequests = [];
    page.on("request", (request) => {
        if (request.url().includes("/toolchain/"))
            toolchainRequests.push(request.url().split("/").pop());
    });
    page.on("pageerror", (e) => console.error("page:", e.message));
    await page.goto("http://127.0.0.1:5182/test/browser/index.html");
    await page.waitForFunction(() => !!window.compilerTest);
    return { page, toolchainRequests };
}

const compile = (page, source) =>
    page.evaluate(
        async ({ source, std }) => {
            const t = performance.now();
            const result = await window.compilerTest.compileLocal(source, std);
            return {
                ok: result.ok,
                errors: result.errors,
                usedPch: !!result.usedPch,
                usedIncludesPch: !!result.usedIncludesPch,
                ms: Math.round(performance.now() - t),
            };
        },
        { source, std: STD },
    );

// Warms up for `source`, as the editor does for its code.
const warm = (page, source, downloadPch) =>
    page.evaluate(
        async ({ std, source, downloadPch }) => {
            const t = performance.now();
            const ok = await window.compilerTest.warm(std, source, downloadPch);
            return { ok, ms: Math.round(performance.now() - t) };
        },
        { std: STD, source, downloadPch },
    );

// Runs in the page: the URLs of the stored PCHs of a source's own includes.
const storedIncludesPchs = async () => {
    const urls = [];
    for (const cacheName of await caches.keys()) {
        const cache = await caches.open(cacheName);
        for (const request of await cache.keys())
            if (request.url.includes("/includes/")) urls.push(request.url);
    }
    return urls;
};

// The name the compile worker stores the PCH of these headers under
// (toolchainCache.ts): a hash of the standard and the headers.
const includesPchName = (headers) =>
    crypto
        .createHash("sha256")
        .update(STD + "\n" + headers.join("\n"))
        .digest("hex")
        .slice(0, 32) + ".pch";

// Warms up for `source` and waits until the PCH of its includes is stored:
// the worker does not wait for that write. Chrome shows an entry to the page
// that wrote it before the write is done, and closing that page right after
// can lose it, so another page of the same context must see it.
async function warmAndStore(page, source, headers) {
    assert.equal((await warm(page, source, false)).ok, true);
    const probe = await page.context().newPage();
    await probe.goto(page.url());
    await probe.waitForFunction(
        async (name) => {
            for (const cacheName of await caches.keys()) {
                const cache = await caches.open(cacheName);
                for (const request of await cache.keys())
                    if (request.url.endsWith("/includes/" + name)) {
                        const hit = await cache.match(request);
                        return (await hit.arrayBuffer()).byteLength > 0;
                    }
            }
            return false;
        },
        includesPchName(headers),
        { polling: 200 },
    );
    await probe.close();
}

// Fails after `ms`. The timer is cleared, or it would keep Node running
// after the tests.
function within(promise, ms, message) {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const STEPS = 15;
let step = 0;
const progress = (title) => console.log(`[${++step}/${STEPS}] ${title}`);

const median = (values) =>
    [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

try {
    // Against the manifest's sizes, PCH included.
    progress("A first build's download reports its bytes");
    {
        const fresh = await browser.newContext();
        const { page, toolchainRequests } = await openPage(fresh);
        const manifest = JSON.parse(
            await fs.readFile(path.join(toolchainDir, "manifest.json"), "utf8"),
        );
        const expected = [...toolchainFiles, pchFile(STD)];
        const total = expected.reduce(
            (sum, name) => sum + manifest.sizes[name],
            0,
        );
        // About 3 seconds.
        const cdp = await fresh.newCDPSession(page);
        await cdp.send("Network.emulateNetworkConditions", {
            offline: false,
            latency: 0,
            downloadThroughput: total / 3,
            uploadThroughput: -1,
        });
        assert.equal(
            await page.evaluate(
                ({ source, std }) => window.compilerTest.downloads(source, std),
                { source: bits(0), std: STD },
            ),
            true,
        );
        const { ok, seen, state } = await page.evaluate(
            ({ source, std }) => window.compilerTest.download(source, std),
            { source: bits(0), std: STD },
        );
        assert.equal(ok, true);
        assert.equal(state, 101, "the compiler is not marked downloaded");
        for (const name of expected)
            assert.ok(toolchainRequests.includes(name), name + " not fetched");
        assert.deepEqual(seen.at(-1), { ...seen.at(-1), loaded: total, total });
        const counted = seen.filter((step) => step.total === total);
        assert.ok(
            counted.length >= 20,
            `the bar moved ${counted.length} times: ` + JSON.stringify(seen),
        );
        counted.reduce((before, step) => {
            assert.ok(step.loaded >= before.loaded, "the bar moved back");
            return step;
        });
        const largest = Math.max(
            ...counted
                .slice(1)
                .map((step, i) => step.loaded - counted[i].loaded),
        );
        assert.ok(
            largest < total / 5,
            `the bar jumped by ${Math.round((largest * 100) / total)}%`,
        );
        console.log(
            `  ${counted.length} updates, the largest ${((largest * 100) / total).toFixed(1)}% of ${(total / 1e6).toFixed(1)} MB`,
        );
        assert.equal(
            await page.evaluate(
                ({ source, std }) => window.compilerTest.downloads(source, std),
                { source: bits(0), std: STD },
            ),
            false,
            "a second build would download again",
        );
        const build = await compile(page, bits(1));
        assert.equal(build.ok, true, build.errors.join("\n"));
        assert.equal(build.usedPch, true);
        await fresh.close();
    }

    // The "sysroot" package.
    progress("Files two downloads share are downloaded once");
    {
        const sysroot = ["llvm-resources.tar" + COMPRESSED_SUFFIX, "stdcxx.h"];
        const manifest = JSON.parse(
            await fs.readFile(path.join(toolchainDir, "manifest.json"), "utf8"),
        );
        const download = (page) =>
            page.evaluate(
                ({ source, std }) => window.compilerTest.download(source, std),
                { source: plain(0), std: STD },
            );
        const once = (requests) =>
            assert.deepEqual(
                [...requests].sort(),
                [...toolchainFiles, "manifest.json"].sort(),
            );

        const after = await browser.newContext();
        const first = await openPage(after);
        await first.page.evaluate(() =>
            window.compilerTest.ensure(["sysroot"]),
        );
        assert.deepEqual(
            [...first.toolchainRequests].sort(),
            [...sysroot, "manifest.json"].sort(),
        );
        const { ok, seen } = await download(first.page);
        assert.equal(ok, true);
        assert.equal(
            seen.at(-1).total,
            toolchainFiles
                .filter((name) => !sysroot.includes(name))
                .reduce((sum, name) => sum + manifest.sizes[name], 0),
        );
        once(first.toolchainRequests);
        await after.close();

        const together = await browser.newContext();
        const second = await openPage(together);
        const [, both] = await Promise.all([
            second.page.evaluate(() => window.compilerTest.ensure(["sysroot"])),
            download(second.page),
        ]);
        assert.equal(both.ok, true);
        once(second.toolchainRequests);
        assert.equal((await compile(second.page, plain(1))).ok, true);
        await together.close();
    }

    const context = await browser.newContext();

    // Nothing downloaded yet: a warm-up must not start the download.
    progress("A warm-up does not download the compiler");
    {
        const { page, toolchainRequests } = await openPage(context);
        const result = await warm(page, bits(0), true);
        assert.equal(result.ok, true);
        assert.deepEqual(toolchainRequests, [], "warm-up downloaded files");
        // Downloads the compiler (not the PCH) for the cases below.
        assert.equal((await compile(page, plain(0))).ok, true);
        await page.close();
    }

    // The PCH has never been used: a warm-up that may not download it
    // leaves it alone; one that may fetches it.
    progress("A warm-up downloads the PCH only when allowed");
    {
        const { page, toolchainRequests } = await openPage(context);
        assert.equal((await warm(page, bits(0), false)).ok, true);
        assert.ok(
            !toolchainRequests.some((name) => name.includes(".pch")),
            "warm-up downloaded a PCH: " + toolchainRequests,
        );
        assert.equal((await warm(page, bits(0), true)).ok, true);
        assert.ok(
            toolchainRequests.includes(pchFile(STD)),
            "warm-up did not fetch the PCH",
        );
        const build = await compile(page, bits(1));
        assert.equal(build.ok, true, build.errors.join("\n"));
        assert.equal(build.usedPch, true);
        // Chrome shows the stored PCH to this page before the write is
        // durable; closing the page before that would drop it.
        await page.waitForFunction(
            async ({ name, size }) => {
                for (const cacheName of await caches.keys()) {
                    const cache = await caches.open(cacheName);
                    for (const request of await cache.keys())
                        if (request.url.endsWith("/" + name)) {
                            const response = await cache.match(request);
                            const body = await response.arrayBuffer();
                            return body.byteLength === size;
                        }
                }
                return false;
            },
            { name: pchFile(STD), size: pchSize },
            { polling: 500 },
        );
        await page.close();
    }

    progress("A build does not wait for another standard's PCH");
    {
        const OTHER_STD = "c++14";
        const { page } = await openPage(context);
        let release;
        const released = new Promise((resolve) => (release = resolve));
        let pchRequests = 0;
        let requested;
        const pchRequested = new Promise((resolve) => (requested = resolve));
        await context.route("**/" + pchFile(OTHER_STD), async (route) => {
            pchRequests++;
            requested();
            await released;
            await route.continue();
        });
        await page.evaluate(
            ({ std, source }) => {
                window.otherWarmUp = window.compilerTest.warm(
                    std,
                    source,
                    true,
                );
                window.otherWarmUp.then(() => (window.otherWarmedUp = true));
            },
            { std: OTHER_STD, source: bits(0) },
        );
        await pchRequested;
        // Waiting for the download would wait forever.
        const build = await within(
            compile(page, plain(5)),
            60_000,
            "the build waited for the PCH",
        );
        assert.equal(build.ok, true, build.errors.join("\n"));
        assert.equal(
            await page.evaluate(() => !!window.otherWarmedUp),
            false,
            "the PCH download ended before the build",
        );
        const withPch = page.evaluate(
            async ({ std, source }) => {
                const result = await window.compilerTest.compileLocal(
                    source,
                    std,
                );
                return {
                    ok: result.ok,
                    errors: result.errors,
                    usedPch: !!result.usedPch,
                };
            },
            { std: OTHER_STD, source: bits(9) },
        );
        release();
        assert.equal(await page.evaluate(() => window.otherWarmUp), true);
        const built = await withPch;
        assert.equal(built.ok, true, built.errors.join("\n"));
        assert.equal(built.usedPch, true);
        assert.equal(pchRequests, 1, "the PCH was downloaded twice");
        await context.unroute("**/" + pchFile(OTHER_STD));
        await page.close();
    }

    // Stalls the first download of a standard's PCH until released.
    async function stallPch(std, all) {
        let release;
        const released = new Promise((resolve) => (release = resolve));
        let requested;
        const firstRequest = new Promise((resolve) => (requested = resolve));
        const pattern = "**/" + pchFile(std);
        let requests = 0;
        const handled = [];
        await context.route(pattern, (route) => {
            requests++;
            requested();
            const stalled = all || requests === 1;
            handled.push(
                (stalled ? released : Promise.resolve()).then(() =>
                    route.continue(),
                ),
            );
        });
        return {
            firstRequest,
            requests: () => requests,
            done: async () => {
                release();
                await Promise.all(handled);
                await context.unroute(pattern);
            },
        };
    }

    const startWarmUp = (page, std) =>
        page.evaluate(
            ({ std, source }) => {
                window.stalledWarmUp = window.compilerTest.warm(
                    std,
                    source,
                    true,
                );
            },
            { std, source: bits(0) },
        );

    const buildBits = (page, std, stopAfterMs) =>
        within(
            buildBitsIn(page, std, stopAfterMs),
            90_000,
            "the build waited too long",
        );
    const buildBitsIn = (page, std, stopAfterMs) =>
        page.evaluate(
            async ({ std, source, stopAfterMs }) => {
                const t = performance.now();
                const build = window.compilerTest.compileLocal(source, std);
                if (stopAfterMs !== undefined)
                    setTimeout(() => window.compilerTest.cancel(), stopAfterMs);
                const result = await build;
                return {
                    ok: result.ok,
                    errors: result.errors,
                    cancelled: !!result.cancelled,
                    usedPch: !!result.usedPch,
                    ms: Math.round(performance.now() - t),
                };
            },
            { std, source: bits(10), stopAfterMs },
        );

    // A stalled download keeps a build waiting only so long: the worker then
    // fetches the PCH itself.
    progress("A stalled PCH download holds a build at most 15 s");
    {
        const { page } = await openPage(context);
        const stall = await stallPch("c++11", false);
        await startWarmUp(page, "c++11");
        await stall.firstRequest;
        const build = await buildBits(page, "c++11");
        assert.equal(build.ok, true, build.errors.join("\n"));
        assert.equal(build.usedPch, true);
        assert.ok(build.ms >= 14_000, `waited only ${build.ms} ms`);
        assert.ok(build.ms < 60_000, `waited ${build.ms} ms`);
        await stall.done();
        assert.equal(await page.evaluate(() => window.stalledWarmUp), true);
        await page.close();
    }

    // As the editor builds: the download step gives up, and the build that
    // follows does not wait again.
    progress("A stalled PCH download holds the download step at most 15 s");
    {
        const { page } = await openPage(context);
        const stall = await stallPch("c++23", false);
        const waited = await within(
            page.evaluate(
                async ({ std, source }) => {
                    const t = performance.now();
                    const { ok } = await window.compilerTest.download(
                        source,
                        std,
                    );
                    return { ok, ms: Math.round(performance.now() - t) };
                },
                { std: "c++23", source: bits(10) },
            ),
            60_000,
            "the download step waited too long",
        );
        assert.equal(waited.ok, true);
        assert.ok(waited.ms >= 14_000, `waited only ${waited.ms} ms`);
        assert.ok(waited.ms < 30_000, `waited ${waited.ms} ms`);
        const again = await page.evaluate(
            async ({ std, source }) => {
                const t = performance.now();
                await window.compilerTest.download(source, std);
                return Math.round(performance.now() - t);
            },
            { std: "c++23", source: bits(10) },
        );
        assert.ok(again < 14_000, `a retry waited ${again} ms more`);
        const build = await buildBits(page, "c++23");
        assert.equal(build.ok, true, build.errors.join("\n"));
        assert.equal(build.usedPch, true);
        assert.ok(build.ms < 14_000, `the build waited ${build.ms} ms more`);
        await stall.done();
        await page.close();
    }

    // Stopping a build that waits for a PCH download stops it at once. Two
    // warm-ups at once download the PCH once.
    progress("Stopping a build that waits for a PCH");
    {
        const { page } = await openPage(context);
        const stall = await stallPch("c++20", true);
        await Promise.all([
            startWarmUp(page, "c++20"),
            startWarmUp(page, "c++20"),
        ]);
        await stall.firstRequest;
        const build = await buildBits(page, "c++20", 500);
        assert.equal(build.cancelled, true, JSON.stringify(build));
        assert.ok(build.ms < 5_000, `stopped after ${build.ms} ms`);
        assert.equal(stall.requests(), 1);
        const next = await compile(page, plain(6));
        assert.equal(next.ok, true, next.errors.join("\n"));
        await stall.done();
        assert.equal(await page.evaluate(() => window.stalledWarmUp), true);
        await page.close();
    }

    // A PCH of the code's own includes: made by a warm-up, used by the builds
    // that follow, and stored for the next page.
    progress("A PCH of the code's own includes");
    {
        const { page, toolchainRequests } = await openPage(context);
        await warmAndStore(page, plain(0), ["iostream"]);
        const build = await compile(page, plain(1));
        assert.equal(build.ok, true, build.errors.join("\n"));
        assert.equal(build.usedIncludesPch, true);
        assert.equal(build.usedPch, false);
        assert.deepEqual(
            toolchainRequests.filter((name) => name !== "bundle.js"),
            [],
        );
        // Not for code that starts with something else, whose headers could
        // mean something different: it compiles without, as before.
        const defined = await compile(page, "#define NDEBUG\n" + plain(2));
        assert.equal(defined.ok, true, defined.errors.join("\n"));
        assert.equal(defined.usedIncludesPch, false);
        // A header that does not exist is clang's to report, on its line.
        const missing = "#include <iostream>\n#include <no_such_header>\n";
        assert.equal((await warm(page, missing, false)).ok, true);
        const failed = await compile(page, missing + "int main() {}\n");
        assert.equal(failed.ok, false);
        assert.match(
            failed.errors.join("\n"),
            /main\.cpp:2:10: fatal error: 'no_such_header' file not found/,
        );
        // An error below the includes reads the same with the PCH.
        const wrong = await compile(
            page,
            "#include <iostream>\nint main() { undeclared = 1; }\n",
        );
        assert.equal(wrong.ok, false);
        assert.match(
            wrong.errors.join("\n"),
            /main\.cpp:2:14: error: use of undeclared identifier 'undeclared'/,
        );
        await page.close();
    }
    // The next page builds with the stored PCH, without a warm-up.
    progress("The next page uses the stored PCH");
    {
        const { page } = await openPage(context);
        const build = await compile(page, plain(3));
        assert.equal(build.ok, true, build.errors.join("\n"));
        assert.equal(build.usedIncludesPch, true);
        // A stored PCH that clang cannot read must not fail the build: the
        // code compiles without it, and the PCH is deleted.
        await page.evaluate(async () => {
            for (const cacheName of await caches.keys()) {
                const cache = await caches.open(cacheName);
                for (const request of await cache.keys())
                    if (request.url.includes("/includes/"))
                        await cache.put(
                            request,
                            new Response(new Blob([new Uint8Array(1 << 20)])),
                        );
            }
        });
        await page.close();
    }
    progress("A stored PCH that clang cannot read");
    {
        const { page } = await openPage(context);
        // Code with an error first: it fails without the PCH too, but not
        // with the same errors, so the PCH must not be trusted from then on.
        const wrong = await compile(
            page,
            "#include <iostream>\nint main() { undeclared = 1; }\n",
        );
        assert.equal(wrong.ok, false);
        assert.match(wrong.errors.join("\n"), /undeclared identifier/);
        assert.doesNotMatch(wrong.errors.join("\n"), /precompiled|PCH/i);
        // The code fixed: it builds, without the PCH, which is deleted.
        const build = await compile(page, plain(4));
        assert.equal(build.ok, true, build.errors.join("\n"));
        assert.equal(build.usedIncludesPch, false);
        await page.waitForFunction(
            `(${storedIncludesPchs})().then((urls) => urls.length === 0)`,
            null,
            { polling: 200 },
        );
        await page.close();
    }

    // A stopped build discards the worker, and what it had loaded with it:
    // the next warm-up loads the compiler into a new worker again.
    progress("A stopped build discards the worker");
    {
        const { page } = await openPage(context);
        let workers = 0;
        page.on("worker", (worker) => {
            if (worker.url().includes("compile.worker")) workers++;
        });
        assert.equal((await warm(page, bits(0), false)).ok, true);
        assert.equal(workers, 1);
        const stopped = await page.evaluate(
            async ({ source, std }) => {
                const build = window.compilerTest.compileLocal(source, std);
                setTimeout(() => window.compilerTest.cancel(), 50);
                return !!(await build).cancelled;
            },
            { source: bits(7), std: STD },
        );
        assert.equal(stopped, true);
        assert.equal((await warm(page, bits(0), false)).ok, true);
        assert.equal(workers, 2, "no warm-up after a stopped build");
        const build = await compile(page, bits(8));
        assert.equal(build.ok, true, build.errors.join("\n"));
        assert.equal(build.usedPch, true);
        await page.close();
    }

    // Small headers whose subsets make sets of includes no page has
    // precompiled: round r uses the subset numbered r + 1 (by its bits), a
    // different one for each of up to 2^5 - 1 rounds.
    const SMALL_HEADERS = ["cstddef", "climits", "cctype", "cstdint", "cfloat"];
    assert.ok(ROUNDS < 2 ** SMALL_HEADERS.length, "ROUNDS is too large");
    let unseen = 0;
    const neverPrecompiled = (n) =>
        SMALL_HEADERS.filter((_, bit) => (unseen + 1) & (1 << bit))
            .map((header) => `#include <${header}>\n`)
            .join("") + plain(n);
    const rows = [];
    // What the first build of a page uses without a warm-up.
    for (const [kind, source, coldUses, prepare] of [
        ["iostream, includes not precompiled before", neverPrecompiled, null],
        [
            "iostream, includes precompiled on an earlier visit",
            plain,
            "usedIncludesPch",
            async () => {
                const { page } = await openPage(context);
                await warmAndStore(page, plain(0), ["iostream"]);
                await page.close();
            },
        ],
        ["bits/stdc++.h", bits, "usedPch"],
    ]) {
        progress(`First build of a page: ${kind}`);
        await prepare?.();
        const cold = [],
            warmed = [],
            warmUps = [];
        for (let round = 0; round < ROUNDS; round++) {
            // A new page is a new compile worker with nothing loaded.
            {
                const { page } = await openPage(context);
                const build = await compile(page, source(round + 1));
                assert.equal(build.ok, true, build.errors.join("\n"));
                const uses = `${kind}, round ${round}: ${JSON.stringify(build)}`;
                assert.equal(build.usedPch, coldUses === "usedPch", uses);
                assert.equal(
                    build.usedIncludesPch,
                    coldUses === "usedIncludesPch",
                    uses,
                );
                cold.push(build.ms);
                await page.close();
            }
            {
                const { page, toolchainRequests } = await openPage(context);
                const result = await warm(page, source(0), false);
                assert.equal(result.ok, true);
                warmUps.push(result.ms);
                const build = await compile(page, source(round + 100));
                assert.equal(build.ok, true, build.errors.join("\n"));
                assert.equal(build.usedPch || build.usedIncludesPch, true);
                warmed.push(build.ms);
                // Everything came from Cache Storage.
                assert.deepEqual(
                    toolchainRequests.filter((name) => name !== "bundle.js"),
                    [],
                );
                await page.close();
            }
            unseen++;
        }
        rows.push({
            code: kind,
            "first build (ms)": median(cold),
            "warm-up (ms)": median(warmUps),
            "first build after warm-up (ms)": median(warmed),
        });
        assert.ok(
            median(warmed) < median(cold),
            `${kind}: warmed ${warmed} not faster than cold ${cold}`,
        );
    }
    console.table(rows);
    console.log("warm-up: ok");
} finally {
    await browser.close();
    await server.close();
}
