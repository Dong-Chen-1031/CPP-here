import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { out } from "./recorder.mjs";

const PLAYER = "../../src/components/landing/story/player.ts";
/** rrweb's EventType.Meta */
const META = 4;

let player;
async function bundlePlayer() {
    const [{ output }] = await build({
        configFile: false,
        logLevel: "error",
        resolve: {
            alias: {
                "@": fileURLToPath(new URL("../../src", import.meta.url)),
            },
        },
        build: {
            write: false,
            lib: {
                entry: fileURLToPath(new URL(PLAYER, import.meta.url)),
                formats: ["iife"],
                name: "demoPlayer",
            },
        },
    });
    return output[0].code;
}

export async function openPlayer(
    browser,
    { origin, locale, file, ...options },
) {
    player ??= await bundlePlayer();
    const context = await browser.newContext(options);
    const page = await context.newPage();
    await page.route("**/recording.json", (route) =>
        route.fulfill({ path: file }),
    );
    // For its fonts and replay.css.
    await page.goto(`${origin}/${locale.toLowerCase()}/`);
    await page.addScriptTag({ content: player });
    return page;
}

export async function drawFirstFrames(browser, { origin, locale, name }) {
    const file = path.join(out, locale, `${name}.json`);
    const { scenes, events } = JSON.parse(await fs.readFile(file, "utf8"));
    const page = await openPlayer(browser, {
        origin,
        locale,
        file,
        deviceScaleFactor: 2,
    });
    for (const [i, { id, start, crop }] of scenes.entries()) {
        const { width, height } = events.findLast(
            ({ type, timestamp }) => type === META && timestamp <= start,
        ).data;
        await page.setViewportSize({ width, height });
        await page.evaluate(async (scene) => {
            const root = document.createElement("div");
            root.style = "position: fixed; inset: 0; z-index: 9999";
            document.body.replaceChildren(root);
            const { load } = window.demoPlayer;
            await load("/recording.json", root, scene);
        }, i);
        await page.screenshot({
            path: path.join(out, locale, `${name}-${id}-start.jpg`),
            type: "jpeg",
            quality: 90,
            clip: crop,
        });
    }
    await page.context().close();
    console.log(locale, name, "first frames");
}
