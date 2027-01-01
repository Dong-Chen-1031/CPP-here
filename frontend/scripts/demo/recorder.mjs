import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

export const out = fileURLToPath(
    new URL("../../src/assets/demo/", import.meta.url),
);
const recorder = path.join(
    path.dirname(createRequire(import.meta.url).resolve("@rrweb/record")),
    "record.umd.min.cjs",
);

const CLANGD_MS = 180_000;

export const TEMPLATE =
    "#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    \n}\n";

/** Runs in the page. */
export function findCutOff(crop) {
    const view = crop
        ? [crop.x, crop.y, crop.x + crop.width, crop.y + crop.height]
        : [0, 0, innerWidth, innerHeight];
    const intersect = (a, b) => [
        Math.max(a[0], b[0]),
        Math.max(a[1], b[1]),
        Math.min(a[2], b[2]),
        Math.min(a[3], b[3]),
    ];
    const toBox = ({ left, top, right, bottom }) => [left, top, right, bottom];
    const found = [];
    const dialog = crop && document.querySelector("[role='dialog']");
    const check = (el, [...box], name) => {
        if (el.closest(".cm-editor") || !el.checkVisibility()) return;
        if (dialog && !el.closest("[role='dialog'], [role='listbox']")) return;
        let shown = intersect(box, view);
        for (let up = el; up; up = up.parentElement) {
            const style = getComputedStyle(up);
            const area = toBox(up.getBoundingClientRect());
            const clips = /auto|scroll|hidden|clip/.test(style.overflow);
            if (+style.opacity === 0) return;
            if (style.textOverflow === "ellipsis") {
                box[0] = Math.max(box[0], area[0]);
                box[2] = Math.min(box[2], area[2]);
            }
            // For screen readers only.
            if (clips && (area[2] - area[0] <= 1 || area[3] - area[1] <= 1))
                return;
            if (up !== el && clips) shown = intersect(shown, area);
            if (style.position === "fixed") break;
        }
        const hidden = shown[2] <= shown[0] || shown[3] <= shown[1];
        const lost = Math.max(...box.map((n, i) => Math.abs(n - shown[i])));
        if (!hidden && lost > 1.5)
            found.push(`${name} (${Math.round(lost)}px)`);
    };
    for (const el of document.querySelectorAll(
        "button, input, textarea, .output-card, [data-slot='resizable-handle'] > *",
    ))
        check(
            el,
            toBox(el.getBoundingClientRect()),
            `<${el.tagName.toLowerCase()}> ${el.textContent.trim().slice(0, 30)}`,
        );
    const texts = document.createTreeWalker(
        document.body,
        NodeFilter.SHOW_TEXT,
    );
    while (texts.nextNode()) {
        const node = texts.currentNode;
        if (!node.data.trim() || node.parentElement.closest("script, style"))
            continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const box = toBox(range.getBoundingClientRect());
        if (box[2] > box[0])
            check(
                node.parentElement,
                box,
                `"${node.data.trim().slice(0, 30)}"`,
            );
    }
    return [...new Set(found)];
}

/** rrweb's EventType.Meta */
const META = 4;

async function differing(browser, ...images) {
    const page = await browser.newPage();
    const share = await page.evaluate(
        async (urls) => {
            const [a, b] = await Promise.all(
                urls.map(async (url) => {
                    const image = new Image();
                    image.src = url;
                    await image.decode();
                    const canvas = document.createElement("canvas");
                    canvas.width = image.width;
                    canvas.height = image.height;
                    const context = canvas.getContext("2d");
                    context.drawImage(image, 0, 0);
                    return context.getImageData(0, 0, image.width, image.height)
                        .data;
                }),
            );
            let count = 0;
            for (let i = 0; i < a.length; i += 4)
                if ([0, 1, 2].some((c) => Math.abs(a[i + c] - b[i + c]) > 16))
                    count++;
            return count / (a.length / 4);
        },
        images.map(
            (image) => `data:image/png;base64,${image.toString("base64")}`,
        ),
    );
    await page.close();
    return share;
}

export async function openEditor(browser, options) {
    const { origin, locale, messages, name, viewport, touch } = options;
    const { folder = path.join(out, locale) } = options;
    const text = (ns, key) => {
        const read = (code) =>
            key.split(".").reduce((node, k) => node?.[k], messages[ns][code]);
        return read(locale) ?? read("en");
    };
    const e = (key) => text("editor", key);

    const context = await browser.newContext({
        viewport,
        deviceScaleFactor: 2,
        locale,
        ...(touch && { isMobile: true, hasTouch: true }),
    });
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    page.on("pageerror", (error) => console.error("page:", error.message));

    const events = [];
    let skipped = 0;
    const now = () => Date.now() - skipped;
    let offline = Infinity;
    await page.exposeFunction("saveDemoEvent", (event) => {
        event.timestamp -= skipped;
        events.push(event);
    });
    await context.addInitScript({ path: recorder });
    await context.addInitScript(() => {
        window.startDemo = () => {
            const { record } = window.rrwebRecord ?? window.rrweb;
            window.demoRecorder = record;
            record({
                emit: (event) => window.saveDemoEvent(event),
                sampling: { mousemove: 30, scroll: 40 },
                slimDOMOptions: "all",
                inlineImages: true,
            });
            let shape;
            document.addEventListener(
                "mousemove",
                ({ target }) => {
                    let { cursor } = getComputedStyle(target);
                    if (
                        cursor === "auto" &&
                        target.closest(".cm-content, textarea, input")
                    )
                        cursor = "text";
                    if (cursor === shape) return;
                    record.addCustomEvent("cursor", (shape = cursor));
                },
                true,
            );
        };
        const sizes = sessionStorage.getItem("demoReload");
        if (!sizes) return;
        sessionStorage.removeItem("demoReload");
        // Keeps the skeleton visible.
        const define = customElements.define.bind(customElements);
        customElements.define = (...island) =>
            setTimeout(() => define(...island), 900);
        document.addEventListener("DOMContentLoaded", () => {
            const style = document.createElement("style");
            style.textContent = sizes;
            document.head.append(style);
            window.startDemo();
        });
    });
    // rrweb can't see element.animate(); without it, Motion changes styles.
    await context.addInitScript(() => delete Element.prototype.animate);
    await context.addInitScript(() => {
        const { postMessage } = Worker.prototype;
        window.demoWarmUp = new Promise((resolve) => {
            Worker.prototype.postMessage = function (message, ...rest) {
                if (message?.warm)
                    this.addEventListener("message", ({ data }) => {
                        if (data.id === message.id) resolve(data.ok);
                    });
                return postMessage.call(this, message, ...rest);
            };
        });
    });
    await context.route("https://challenges.cloudflare.com/**", () => {});

    const wait = (ms) => page.waitForTimeout(ms);
    const ready = async () => {
        await page.waitForSelector(".cm-content");
        await page.evaluate(() =>
            document.querySelector("astro-dev-toolbar")?.remove(),
        );
        await wait(1200);
    };
    const warmedUp = async () => {
        const ok = await Promise.race([
            page.evaluate(() => window.demoWarmUp),
            wait(30000),
        ]);
        if (!ok) throw new Error("The compiler did not warm up");
    };
    const startRecording = () => page.evaluate(() => window.startDemo());

    const mouse = { x: viewport.width * 0.5, y: viewport.height * 0.8 };
    const spot = async (locator, [x, y]) => {
        const box = await locator.boundingBox();
        return { x: box.x + box.width * x, y: box.y + box.height * y };
    };
    async function moveTo(locator, { at = [0.5, 0.6], ms = 650 } = {}) {
        const from = { ...mouse };
        const to = await spot(locator, at);
        const start = performance.now();
        for (let p = 0; p < 1;) {
            p = Math.min((performance.now() - start) / ms, 1);
            const k = p * p * (3 - 2 * p);
            mouse.x = from.x + (to.x - from.x) * k;
            mouse.y = from.y + (to.y - from.y) * k;
            await page.mouse.move(mouse.x, mouse.y);
            await wait(12);
        }
    }
    async function click(locator, options = {}) {
        if (touch) {
            const { x, y } = await spot(locator, options.at ?? [0.5, 0.5]);
            await wait(350);
            return page.touchscreen.tap(x, y);
        }
        await moveTo(locator, options);
        await wait(120);
        await page.mouse.down();
        await wait(70);
        await page.mouse.up();
    }
    async function type(string, ms = 45) {
        let i = 0;
        for (const key of string) {
            await page.keyboard.type(key);
            await wait(ms * (0.5 + ((i++ * 0.618) % 1)));
        }
    }
    async function layOut({ side, input, tests }) {
        const handles = page.locator('[data-slot="resizable-handle"]:visible');
        const panel = (name) =>
            page
                .locator(`[data-slot="resizable-panel"]:visible`)
                .filter({ hasNot: page.locator(".cm-content") })
                .filter({
                    hasNot: page.locator('[data-slot="resizable-panel"]'),
                })
                .nth(name === "input" ? 0 : 1)
                .boundingBox();
        const drag = async (index, dx, dy) => {
            const box = await handles.nth(index).boundingBox();
            const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
            await page.mouse.move(x, y);
            await page.mouse.down();
            await page.mouse.move(x + dx, y + dy, { steps: 4 });
            await page.mouse.up();
        };
        if (side) await drag(0, (await panel("input")).width - side, 0);
        if (input) await drag(1, 0, input - (await panel("input")).height);
        if (tests) await drag(2, 0, tests - (await panel("tests")).height);
        await page.mouse.move(mouse.x, mouse.y);
        await wait(400);
    }
    const line = (n) => page.locator(".cm-line").nth(n - 1);
    const alerts = page.locator('[data-slot="alert"]');

    const suggestion = page
        .locator(".cm-tooltip-autocomplete")
        .getByText("vector<class Tp, class Alloc>");
    async function clangdReady() {
        // On a phone the results cover the code.
        await page.keyboard.press("Escape");
        await wait(600);
        await page.locator(".cm-content").focus();
        await page.keyboard.press("Control+Home");
        for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowDown");
        await page.keyboard.press("End");
        const deadline = Date.now() + CLANGD_MS;
        for (let ready = false; !ready;) {
            if (Date.now() > deadline)
                throw new Error("clangd gave no suggestions");
            await page.keyboard.type("vec", { delay: 60 });
            ready = await suggestion.waitFor({ timeout: 2500 }).then(
                () => true,
                () => false,
            );
            await page.keyboard.press("Escape");
            for (let i = 0; i < 3; i++) await page.keyboard.press("Backspace");
        }
        await page.locator(".cm-content").blur();
    }
    async function setUp(stored = {}) {
        const store = (values) =>
            page.evaluate(
                ([locale, values]) => {
                    localStorage.setItem("i18nextLng", locale);
                    for (const [key, value] of Object.entries(values))
                        localStorage.setItem(key, JSON.stringify(value));
                },
                [locale, values],
            );
        // The first visit sets lsVersion, or the editor clears these settings.
        await page.goto(`${origin}/editor/`);
        await ready();
        await store({
            compilerMode: "browser",
            languageFeatures: true,
            fontSize: 15,
            code: TEMPLATE,
            testCases: [],
            output: [],
            runMode: "single",
        });
        await page.reload();
        await ready();
        // Downloads the compiler.
        await page
            .getByText(e("headerActions.run"), { exact: true })
            .locator("visible=true")
            .first()
            .click();
        await clangdReady();
        await page.evaluate(() => navigator.serviceWorker.ready);
        await store({ output: [], runMode: "all", ...stored });
        await page.reload();
        await ready();
        if (!stored.code) await clangdReady();
        for (const alert of await alerts.all())
            await alert.click({ force: true }).catch(() => {});
    }

    const scenes = [];
    const pictures = [];
    const cutOff = [];
    async function inspect(id, crop) {
        for (const what of await page.evaluate(findCutOff, crop))
            cutOff.push(`${id}: ${what}`);
    }
    const messagesSettled = () =>
        page.waitForFunction(() =>
            [...document.querySelectorAll("[data-slot='alert']")].every(
                (el) => {
                    let opacity = 1;
                    for (let up = el; up; up = up.parentElement)
                        opacity *= getComputedStyle(up).opacity;
                    return opacity === 1;
                },
            ),
        );
    const look = async (crop) => ({
        // Hiding the text cursor would be recorded.
        image: await page.screenshot({ clip: crop, caret: "initial" }),
        mouse: { ...mouse },
    });
    let current;
    async function loopFrom() {
        await messagesSettled();
        current.looked = await look(current.crop);
        await page.evaluate(() => window.demoRecorder.takeFullSnapshot());
        current.loop = now();
    }
    async function takePicture() {
        const { id, crop } = current;
        await inspect(id, crop);
        current.picture = await page.screenshot({
            type: "jpeg",
            quality: 90,
            clip: crop,
            caret: "initial",
        });
    }
    async function checkLoop({ id, crop, looked }) {
        const { image, mouse } = await look(crop);
        const moved = Math.hypot(
            mouse.x - looked.mouse.x,
            mouse.y - looked.mouse.y,
        );
        const share = await differing(browser, looked.image, image);
        if ((moved > 2 && !touch) || share > 0.0005) {
            await fs.writeFile("record-demo-loop.png", looked.image);
            await fs.writeFile("record-demo-end.png", image);
            throw new Error(
                `${id} does not end as its loop starts: the pointer is ` +
                    `${Math.round(moved)}px off, and ` +
                    `${(share * 100).toFixed(2)}% of the picture differs`,
            );
        }
    }
    async function scene(id, play, crop) {
        if (scenes.length)
            await page.evaluate(() => window.demoRecorder.takeFullSnapshot());
        else await startRecording();
        // Records where the pointer is.
        if (!touch) {
            await page.mouse.move(mouse.x + 1, mouse.y);
            await wait(100);
        }
        const start = now();
        current = { id, crop };
        await play();
        await messagesSettled();
        const end = now();
        if (current.loop) await checkLoop(current);
        if (!current.picture) await takePicture();
        pictures.push([`${name}-${id}`, current.picture]);
        scenes.push({ id, start, loop: current.loop, end, crop });
        console.log(locale, name, id, scenes.at(-1).end - start, "ms");
    }
    async function picture(id, size) {
        await page.setViewportSize(size);
        await wait(800);
        await inspect(id);
        pictures.push([
            id,
            await page.screenshot({ type: "jpeg", quality: 90 }),
        ]);
    }
    async function cut(load) {
        const stopped = now();
        await load();
        skipped = Date.now() - stopped - 600;
        await startRecording();
    }
    async function reloadOffline(act) {
        await page.evaluate(() => {
            const panels = document.querySelectorAll(
                "[data-slot='resizable-panel']",
            );
            const sizes = [...panels].map(
                ({ id, style }) =>
                    `[id="${id}"] { flex-grow: ${style.flexGrow} !important; }`,
            );
            sessionStorage.setItem("demoReload", sizes.join("\n") || " ");
        });
        await context.setOffline(true);
        const before = events.length;
        await Promise.all([page.waitForEvent("load"), act()]);
        await ready();
        offline = events
            .slice(before)
            .find(({ type }) => type === META).timestamp;
    }

    async function save() {
        if (cutOff.length)
            throw new Error(`Cut off at the edges:\n  ${cutOff.join("\n  ")}`);
        // Snapshots repeat the stylesheets, so long texts are stored once.
        const texts = [];
        const pack = (value) => {
            if (typeof value === "string" && value.length > 500) {
                const text = value.replace(/@font-face\s*\{[^}]*\}/g, "");
                if (!texts.includes(text)) texts.push(text);
                return { text: texts.indexOf(text) };
            }
            if (typeof value === "string" && value.startsWith(origin))
                return value.slice(origin.length);
            if (Array.isArray(value)) return value.map(pack);
            if (typeof value !== "object" || value === null) return value;
            if (value.tagName === "link" && value.attributes.href) {
                const { href, rel, ...attributes } = value.attributes;
                value = { ...value, attributes };
            }
            return Object.fromEntries(
                Object.entries(value).map(([k, v]) => [k, pack(v)]),
            );
        };
        const zero = events[0].timestamp;
        const { end } = scenes.at(-1);
        const packed = pack(events.filter((event) => event.timestamp <= end));
        for (const event of packed) event.timestamp -= zero;
        for (const range of scenes) {
            range.start -= zero;
            if (range.loop) range.loop -= zero;
            range.end -= zero;
        }
        await fs.mkdir(folder, { recursive: true });
        await fs.writeFile(
            path.join(folder, `${name}.json`),
            JSON.stringify({
                ...(touch && { touch }),
                scenes,
                ...(offline < Infinity && { offline: offline - zero }),
                texts,
                events: packed,
            }),
        );
        for (const [id, image] of pictures)
            await fs.writeFile(path.join(folder, `${id}.jpg`), image);
        await context.close();
    }

    return {
        page,
        text,
        e,
        wait,
        ready,
        warmedUp,
        setUp,
        mouse,
        moveTo,
        click,
        type,
        layOut,
        line,
        alerts,
        loopFrom,
        takePicture,
        suggestion,
        scene,
        inspect,
        picture,
        cut,
        reloadOffline,
        save,
    };
}
