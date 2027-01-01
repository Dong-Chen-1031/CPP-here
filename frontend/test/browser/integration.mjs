import { createServer } from "vite";
import { chromium } from "playwright";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { toolchainId } from "../../scripts/toolchain-id.mjs";
import { locales } from "../../scripts/locales.mjs";
import { testEnv } from "./test-env.mjs";
const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../..",
);
const server = await createServer({
    configFile: false,
    optimizeDeps: {
        entries: ["test/browser/integration.html"],
        include: [
            "@uiw/react-codemirror",
            "@bjorn3/browser_wasi_shim",
            "zstddec/stream",
        ],
    },
    root,
    plugins: [
        toolchainId(),
        // src/lib/i18n.ts imports the locale list and messages from it.
        locales(),
        testEnv(),
    ],
    server: { host: "127.0.0.1", port: 5180 },
});
await server.listen();
const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || undefined,
    args: ["--no-sandbox"],
});
try {
    const context = await browser.newContext();
    const page = await context.newPage();
    page.on("pageerror", (e) => console.error(e.message));
    let requests = 0;
    page.on("request", (r) => {
        if (new URL(r.url()).pathname === "/api/build") requests++;
    });
    await page.goto("http://127.0.0.1:5180/test/browser/integration.html");
    await page.waitForFunction(() => !!window.integration);
    const result = await page.evaluate(() => window.integration());
    console.log(result, "backend build requests", requests);
    if (
        result.single !== "42\n" ||
        result.auto !== "10\n" ||
        result.a !== "4\n" ||
        result.b !== "6\n" ||
        result.all.some((x) => x.status !== "ac") ||
        result.queued.peak > result.queued.parallel ||
        result.queued.started !== 8 ||
        result.queued.statuses.join() !== "ac,ac,ac,ac,ac,ac,ac,wa" ||
        result.stopped.started !== result.queued.parallel ||
        result.stopped.during.running !== result.queued.parallel ||
        result.stopped.during.queued !== 8 - result.queued.parallel ||
        result.stopped.queued !== 8 - result.queued.parallel ||
        result.stopped.shared !== result.queued.parallel ||
        result.stopped.running !== 0 ||
        result.stopped.status !== "idle" ||
        result.matches.some((ok) => !ok) ||
        requests
    )
        throw Error("Integration failed");
    await page
        .locator("#results")
        .evaluate(
            (el, result) => (el.textContent = JSON.stringify(result, null, 2)),
            result,
        );
    await page.screenshot({
        path: path.join(root, "test/browser/results/integration.png"),
        fullPage: true,
    });

    // Warm-up: a new page in the same context finds the compiler downloaded,
    // loads it into a worker by itself, and its first build is a warm one,
    // with the PCH of bits/stdc++.h or one made of the code's own includes.
    for (const [code, pch] of [
        ["stdcxx", "used_pch"],
        ["includes", "used_includes_pch"],
    ]) {
        const fresh = await context.newPage();
        fresh.on("pageerror", (e) => console.error(e.message));
        await fresh.goto("http://127.0.0.1:5180/test/browser/integration.html");
        await fresh.waitForFunction(() => !!window.startWarmUp);
        const worker = fresh.waitForEvent("worker", {
            predicate: (w) => w.url().includes("compile.worker"),
            timeout: 30_000,
        });
        const started = Date.now();
        await fresh.evaluate((code) => window.startWarmUp(code), code);
        await worker;
        const warmUpStartedMs = Date.now() - started;
        const warm = await fresh.evaluate(
            (code) => window.afterWarmUp(code),
            code,
        );
        console.log("warm-up started after", warmUpStartedMs, "ms:", warm);
        if (
            warm.output !== "42\n" ||
            warm.build?.warmed !== true ||
            warm.build?.cold !== false ||
            warm.build?.[pch] !== true ||
            warm.build?.outcome !== "success" ||
            warm.build?.compiler !== "browser" ||
            warm.run?.case_count !== 1 ||
            warm.run?.no_expected !== 1 ||
            warm.run?.stopped !== 0 ||
            warmUpStartedMs < 3_000
        )
            throw Error("Warm-up failed");
        await fresh.close();
    }
} finally {
    await browser.close();
    await server.close();
}
