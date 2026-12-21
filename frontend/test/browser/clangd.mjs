// node test/browser/clangd.mjs [chromium|webkit]
// After `npm run toolchain` with a clangd.wasm (see LOCAL-COMPILER.md).
import { createServer } from "vite";
import * as playwright from "playwright";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
    readToolchainInputs,
    toolchainId,
} from "../../scripts/toolchain-id.mjs";
import { clangdId, readClangd } from "../../scripts/clangd.mjs";
import { COMPRESSED_SUFFIX } from "../../scripts/zstd.mjs";
import { locales } from "../../scripts/locales.mjs";
import { testEnv } from "./test-env.mjs";
const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../..",
);
const server = await createServer({
    configFile: false,
    // The worker's imports too: a dependency found late reloads the page.
    optimizeDeps: {
        entries: ["test/browser/clangd.html"],
        include: ["@bjorn3/browser_wasi_shim", "zstddec/stream"],
    },
    root,
    plugins: [toolchainId(), clangdId(), locales(), testEnv()],
    server: { host: "127.0.0.1", port: 5182 },
});
await server.listen();
const engine = process.argv[2] ?? "chromium";
const browser = await playwright[engine].launch(
    engine === "chromium"
        ? {
              headless: true,
              executablePath: process.env.CHROME_PATH || undefined,
              args: ["--no-sandbox"],
          }
        : { headless: true },
);
try {
    const page = await browser.newPage();
    page.on("pageerror", (e) => console.error(e.message));
    page.on("console", (m) => m.type() === "warning" && console.warn(m.text()));
    await page.goto("http://127.0.0.1:5182/test/browser/clangd.html");
    await page.waitForFunction(() => !!window.clangd);
    const result = await page.evaluate(() => window.clangd());
    console.log(JSON.stringify(result, null, 2));
    // No compiler files.
    const size = async (...file) =>
        (await fs.stat(path.join(root, "public", ...file))).size;
    const toolchain = (await readToolchainInputs()).id;
    const clangd = "clangd.wasm" + COMPRESSED_SUFFIX;
    const sysroot = "llvm-resources.tar" + COMPRESSED_SUFFIX;
    assert.deepEqual(result.download, {
        total:
            (await size("clangd", (await readClangd()).id, clangd)) +
            (await size("toolchain", toolchain, sysroot)) +
            (await size("toolchain", toolchain, "stdcxx.h")),
        stored: [clangd, sysroot, "manifest.json", "manifest.json", "stdcxx.h"],
    });
    const messages = result.diagnostics.map((d) => d.message).join("\n");
    if (
        !result.hoverProvider ||
        !/No viable conversion/.test(messages) ||
        !/no member named 'pu'/i.test(messages) ||
        result.afterFix.length !== 0 ||
        !result.memberCompletion.push_back ||
        result.memberCompletion.first[0] !== "push_back" ||
        result.typing.first[0] !== "sort" ||
        result.statementStart.slice(0, 2).join() !== "cin,cout" ||
        !result.hover.text.includes("push_back") ||
        !result.definition.value?.length ||
        !(result.renameEdits >= 2) ||
        !result.cxx98.some((m) => /auto/.test(m)) ||
        !result.noExceptions.some((m) => /exceptions disabled/.test(m)) ||
        result.exceptions.length !== 0 ||
        result.workerErrors.length
    )
        throw Error("clangd failed");
} finally {
    await browser.close();
    await server.close();
}
