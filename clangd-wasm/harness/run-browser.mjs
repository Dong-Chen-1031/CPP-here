// node run-browser.mjs [scenario] [chromium|webkit|firefox]
// Serve clangd-wasm/ on :8765 first (python3 -m http.server 8765 -d ..).
import * as pw from "playwright";
const scenario = process.argv[2] ?? "basic";
const engine = process.argv[3] ?? "chromium";
const browser = await pw[engine].launch();
const page = await browser.newPage();
await page.goto("http://localhost:8765/harness/index.html");
console.log(`${engine} crossOriginIsolated:`, await page.evaluate(() => crossOriginIsolated));
const out = await page.evaluate((s) => window.run(s), scenario);
console.log(out);
await browser.close();
if (!/didOpen .* [1-9]\d* diags/.test(out) || !/completion s\. #1 .* [1-9]\d* items/.test(out) || !/completion global #2 .* [1-9]\d* items/.test(out) || !/diagnostics on request .* [1-9]\d* diags/.test(out)) {
    console.error("clangd did not answer as expected");
    process.exit(1);
}
