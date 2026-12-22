// Takes the pictures of the home page: the one that links to the site show
// (public/og-image.png), and those in ../screenshot/. Run it again when the top
// of the page changes, after record-demo.mjs if the editor's look did too:
//
//     PRIVATE_JWT_SECRET=anything bun run build && bun run preview
//     node scripts/og-image.mjs http://localhost:4321
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const [origin = "http://localhost:4321"] = process.argv.slice(2);
const file = (path) => fileURLToPath(new URL(path, import.meta.url));
const editor = await fs.readFile(
    file("../src/assets/demo/en/desktop-test.jpg"),
    "base64",
);

const browser = await chromium.launch();
async function take(path, { width, height, scale, header }) {
    const page = await browser.newPage({
        viewport: { width, height },
        deviceScaleFactor: scale,
    });
    // Keeps the picture, instead of the replay.
    await page.route("**/*.json", (route) => route.abort());
    await page.goto(origin);
    if (!header)
        await page.addStyleTag({
            content: `.landing-bar { display: none !important; }
                main, body > div { margin-top: -1.75rem; }`,
        });
    const picture = page.locator(".story-stage .demo img");
    await picture.waitFor();
    await picture.evaluate(async (image, editor) => {
        image.src = `data:image/jpeg;base64,${editor}`;
        await image.decode();
        await document.fonts.ready;
    }, editor);
    await page.screenshot({ path });
    await page.close();
    console.log(path);
}
try {
    // The size in Layout.astro's og:image tags.
    const og = file("../public/og-image.png");
    await take(og, { width: 1200, height: 630, scale: 1 });
    await fs.copyFile(og, file("../../screenshot/og-preview.png"));
    const wide = { width: 1440, height: 900, scale: 2 };
    await take(file("../../screenshot/image_landing.png"), {
        ...wide,
        header: true,
    });
    await take(file("../../screenshot/image_landing_noheader.png"), wide);
} finally {
    await browser.close();
}
