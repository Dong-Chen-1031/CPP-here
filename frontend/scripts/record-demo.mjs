// Records the home page's demos in the real editor. Needs fonts-noto-cjk.
//
//     PUBLIC_SHARE=true PUBLIC_S3_BUCKET_URL=http://localhost:4321/shared \
//         PRIVATE_JWT_SECRET=anything bun run build && bun run preview
//     node scripts/record-demo.mjs http://localhost:4321 [locale] [film]
//
// Then run scripts/demo-fonts.py. --pictures only redraws the first frames.
import { chromium } from "playwright";
import { readLocales } from "./locales.mjs";
import { recordDesktop } from "./demo/desktop.mjs";
import { recordHeroMobile } from "./demo/heroMobile.mjs";
import { drawFirstFrames } from "./demo/pictures.mjs";
import { recordMobile } from "./demo/mobile.mjs";
import { recordWall } from "./demo/wall.mjs";
import { recordWallMobile } from "./demo/wallMobile.mjs";

const FILMS = {
    desktop: recordDesktop,
    mobile: recordMobile,
    "hero-mobile": recordHeroMobile,
    wall: recordWall,
    "wall-mobile": recordWallMobile,
};

const args = process.argv.slice(2);
const onlyPictures = args.includes("--pictures");
const [origin = "http://localhost:4321", onlyLocale, onlyFilm] = args.filter(
    (arg) => !arg.startsWith("--"),
);
const { list, messages } = readLocales();
const browser = await chromium.launch();
try {
    for (const { code } of list)
        for (const [name, film] of Object.entries(FILMS))
            if (
                (!onlyLocale || onlyLocale === code) &&
                (!onlyFilm || onlyFilm === name)
            ) {
                if (!onlyPictures)
                    await film(browser, {
                        origin,
                        locale: code,
                        messages,
                    }).catch(async (error) => {
                        const page = browser.contexts()[0]?.pages()[0];
                        await page?.screenshot({
                            path: "record-demo-error.png",
                        });
                        throw error;
                    });
                await drawFirstFrames(browser, { origin, locale: code, name });
            }
} finally {
    await browser.close();
}
