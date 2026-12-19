// node run-browser.mjs [scenario] [chromium|webkit|firefox]
// Serve clangd-wasm/ on :8765 first (python3 -m http.server 8765 -d ..).
import * as pw from "playwright";
const scenario = process.argv[2] ?? "basic";
const engine = process.argv[3] ?? "chromium";
const TIMEOUT_MS = 5 * 60_000;
const browser = await pw[engine].launch();
let timer;
try {
    const page = await browser.newPage();
    await page.goto("http://localhost:8765/harness/index.html");
    console.log(`${engine} crossOriginIsolated:`, await page.evaluate(() => crossOriginIsolated));
    const { ok, out } = await Promise.race([
        page.evaluate((s) => window.run(s), scenario),
        new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error("clangd timed out")), TIMEOUT_MS);
        }),
    ]);
    console.log(out);
    if (!ok || !/didOpen .* [1-9]\d* diags/.test(out) || !/completion s\. #1 .* [1-9]\d* items/.test(out) || !/completion global #2 .* [1-9]\d* items/.test(out) || !/diagnostics on request .* [1-9]\d* diags/.test(out))
        throw new Error("clangd did not answer as expected");
} finally {
    clearTimeout(timer);
    await browser.close();
}
