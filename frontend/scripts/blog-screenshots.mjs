// Takes the blog's pictures of the editor again, for when its look changes. The
// ones of the extension come from extensions/scripts/generate-screenshots.ts,
// which has to run first, and are only copied.
//
//     PRIVATE_JWT_SECRET=anything bun run build && bun run preview
//     node scripts/blog-screenshots.mjs http://localhost:4321
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const [origin = "http://localhost:4321"] = process.argv.slice(2);
const file = (path) => fileURLToPath(new URL(path, import.meta.url));
const blog = "../src/assets/blog";

async function takeSettings(browser, locale, path) {
    const { settings } = JSON.parse(
        await fs.readFile(file(`../../i18n/${locale}/editor.json`), "utf8"),
    );
    const context = await browser.newContext({
        locale,
        viewport: { width: 1280, height: 860 },
        deviceScaleFactor: 3,
    });
    await context.addInitScript((locale) => {
        localStorage.setItem("i18nextLng", locale);
        // Enough for "Auto" to compile in the browser.
        Object.defineProperty(navigator, "hardwareConcurrency", { value: 8 });
    }, locale);
    await context.route("https://challenges.cloudflare.com/**", () => {});
    const page = await context.newPage();
    await page.goto(new URL("/editor/", origin).href);
    await page.locator("button:visible:has(svg.lucide-settings)").click();
    const dialog = page.getByRole("dialog");
    await dialog
        .locator("svg.lucide-circle-question-mark:visible")
        .first()
        .hover();
    await page
        .getByText(settings.compilerDownload.downloaded)
        .waitFor({ timeout: 60_000 });
    await page.evaluate(() =>
        Promise.all(document.getAnimations().map((a) => a.finished)),
    );
    const { x, y, width } = await dialog.boundingBox();
    await page.screenshot({
        path,
        clip: { x: x - 64, y: y - 16, width: width + 96, height: 380 },
    });
    await context.close();
    console.log(path);
}

const browser = await chromium.launch();
try {
    const post = `${blog}/in-browser-clang-and-privacy-mode`;
    await takeSettings(browser, "en", file(`${post}/en/settings.png`));
    await takeSettings(browser, "zh-TW", file(`${post}/zh-tw/settings.png`));
} finally {
    await browser.close();
}

const copies = file(`${blog}/browser-extension/`);
for (const name of await fs.readdir(copies))
    await fs.copyFile(
        file(`../../extensions/media/screenshots/${name}`),
        copies + name,
    );
