// Records the clangd post's video. Needs ffmpeg.
//
//     PUBLIC_SHARE=true PRIVATE_JWT_SECRET=anything bun run build && bun run preview
//     node scripts/blog-video.mjs http://localhost:4321
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { openPlayer } from "./demo/pictures.mjs";
import { openEditor } from "./demo/recorder.mjs";
import { readLocales } from "./locales.mjs";

const [origin = "http://localhost:4321"] = process.argv.slice(2);
const video = fileURLToPath(
    new URL(
        "../src/assets/blog/in-browser-clangd/In-Browser-Clangd-Demo.mp4",
        import.meta.url,
    ),
);
const locale = "en";
const crop = { x: 0, y: 0, width: 880, height: 488 };
const SCALE = 2.5;

async function record(browser, folder) {
    const editor = await openEditor(browser, {
        origin,
        locale,
        messages: readLocales().messages,
        name: "clangd",
        folder,
        viewport: { width: 1700, height: 900 },
    });
    const { page, wait, moveTo, click, type, line, scene } = editor;
    const word = (n, text) => ({
        boundingBox: () =>
            line(n).evaluate((element, text) => {
                const texts = document.createTreeWalker(
                    element,
                    NodeFilter.SHOW_TEXT,
                );
                while (texts.nextNode()) {
                    const { currentNode: node } = texts;
                    const at = node.data.indexOf(text);
                    if (at < 0) continue;
                    const range = document.createRange();
                    range.setStart(node, at);
                    range.setEnd(node, at + text.length);
                    const { x, y, width, height } =
                        range.getBoundingClientRect();
                    return { x, y, width, height };
                }
                throw new Error(`No ${text} in the line`);
            }, text),
    });
    const complete = async (letter) => {
        await type(letter);
        await page.locator(".cm-tooltip-autocomplete").waitFor();
        await wait(1100);
        await page.keyboard.press("Tab");
        await wait(250);
    };
    const hover = async (n, text, says) => {
        await moveTo(word(n, text));
        await page
            .locator(".cm-tooltip-hover")
            .filter({ hasText: says })
            .waitFor();
        await wait(2400);
    };
    const mistake = page.locator(".cm-lintRange").first();

    await editor.setUp();
    await click(line(5), { at: [0.3, 0.6] });
    await page.keyboard.press("End");
    await wait(600);
    await scene(
        "clangd",
        async () => {
            await wait(700);
            await complete("i");
            await type(' num = "hi";', 80);
            await mistake.waitFor();
            await wait(500);
            await hover(5, "num", "annot initialize");
            await click(line(5), { at: [0.4, 0.5] });
            await page.keyboard.press("End");
            await page.keyboard.press("ArrowLeft");
            for (let i = 0; i < 4; i++) {
                await page.keyboard.press("Backspace");
                await wait(110);
            }
            await type("100", 90);
            await mistake.waitFor({ state: "detached" });
            await wait(500);
            await page.keyboard.press("End");
            await page.keyboard.press("Enter");
            await complete("n");
            await type("++;", 90);
            await wait(500);
            await hover(6, "num", "100");
            await moveTo(line(6), { at: [0.4, 0.9] });
            await wait(1200);
        },
        crop,
    );
    await editor.save();
    return path.join(folder, "clangd.json");
}

async function film(browser, file, folder) {
    const size = {
        width: crop.width * SCALE,
        height: crop.height * SCALE,
    };
    const page = await openPlayer(browser, {
        origin,
        locale,
        file,
        viewport: size,
    });
    const frames = [];
    const session = await page.context().newCDPSession(page);
    session.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
        frames.push({ data, time: metadata.timestamp });
        session.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
    });
    await page.evaluate(async (scale) => {
        const root = document.createElement("div");
        root.style = `position: fixed; top: 0; left: 0; z-index: 9999;
            transform: scale(${scale}); transform-origin: 0 0`;
        document.body.replaceChildren(root);
        document.documentElement.style.overflow = "hidden";
        window.player = await window.demoPlayer.load(
            "/recording.json",
            root,
            0,
        );
    }, SCALE);
    await session.send("Page.startScreencast", {
        format: "jpeg",
        quality: 95,
        maxWidth: size.width,
        maxHeight: size.height,
    });
    await page.waitForTimeout(500);
    const [start, end] = await page.evaluate(async () => {
        const { player } = window;
        const start = Date.now();
        player.play();
        while (player.time < player.scenes[0].end)
            await new Promise((resolve) => requestAnimationFrame(resolve));
        return [start / 1000, Date.now() / 1000];
    });
    await session.send("Page.stopScreencast");
    await page.context().close();

    const first = frames.findLastIndex(({ time }) => time <= start);
    const shown = frames
        .slice(Math.max(first, 0))
        .filter(({ time }) => time < end);
    const list = [];
    for (const [i, { data, time }] of shown.entries()) {
        const name = path.join(folder, `${i}.jpg`);
        await fs.writeFile(name, data, "base64");
        const until = shown[i + 1]?.time ?? end;
        list.push(
            `file '${name}'`,
            `duration ${(until - Math.max(time, start)).toFixed(4)}`,
        );
    }
    // Or ffmpeg drops the last duration.
    list.push(list.at(-2));
    const frameList = path.join(folder, "frames.txt");
    await fs.writeFile(frameList, list.join("\n"));
    execFileSync("ffmpeg", [
        ...["-v", "error", "-y", "-f", "concat", "-safe", "0"],
        ...["-i", frameList, "-r", "30", "-c:v", "libx264", "-crf", "20"],
        ...["-preset", "veryslow", "-pix_fmt", "yuv420p"],
        ...["-movflags", "+faststart", video],
    ]);
    console.log(video, `${size.width}x${size.height}`, shown.length, "frames");
}

const folder = await fs.mkdtemp(path.join(os.tmpdir(), "blog-video-"));
const browser = await chromium.launch();
try {
    await film(browser, await record(browser, folder), folder);
} finally {
    await browser.close();
    await fs.rm(folder, { recursive: true });
}
