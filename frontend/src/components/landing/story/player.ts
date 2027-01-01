import type { Replayer } from "@rrweb/replay";
import chineseBold from "@/assets/demo/fonts/chinese-bold.woff2?url";
import chineseRegular from "@/assets/demo/fonts/chinese-regular.woff2?url";
import { loaded, painted } from "@/lib/painted";

interface Recording {
    touch?: boolean;
    scenes: {
        id: string;
        start: number;
        /** Where a loop goes on from. */
        loop?: number;
        end: number;
        crop?: { x: number; y: number };
    }[];
    offline?: number;
    /** `events` refers to these as {text: index}. */
    texts: string[];
    events: Event[];
}

interface Event {
    type: number;
    timestamp: number;
    data: any;
}

const recordings = new Map<string, Promise<Recording>>();
function getRecording(
    url: string,
    priority?: RequestPriority,
): Promise<Recording> {
    let recording = recordings.get(url);
    if (!recording) {
        recording = fetch(url, { priority }).then((res) => {
            if (!res.ok) throw new Error(`${url}: ${res.status}`);
            return res.json();
        });
        recordings.set(url, recording);
        recording.catch(() => recordings.delete(url));
    }
    return recording;
}

// rrweb's EventType
const SNAPSHOT = 2;
const CHANGE = 3;
const META = 4;
const CUSTOM = 5;
const MOUSE_MOVE = 1;

const FADE_MS = 500;
const FONTS_MS = 3000;

/** The events that build on one snapshot of the page. */
interface Take {
    from: number;
    start: number;
    end: number;
    events: Event[];
}

function getTakes({ scenes, events, offline }: Recording): Take[] {
    const firsts = events.flatMap(({ type }, i) => (type === META ? [i] : []));
    const starts = firsts.map(
        (first) =>
            events.slice(first).find(({ type }) => type === SNAPSHOT)!
                .timestamp + 1,
    );
    const last = scenes[scenes.length - 1].end;
    let mouse: Event | undefined;
    let cursor: Event | undefined;
    return firsts.map((first, i) => {
        const start = starts[i];
        const end = starts[i + 1] ?? last + 1;
        const own = events.slice(first, firsts[i + 1]);
        const built = own.findIndex(({ type }) => type === SNAPSHOT) + 1;
        const page = own[built - 1].data.node.childNodes.find(
            ({ tagName }: { tagName?: string }) => tagName === "html",
        );
        // Its old target is gone, which would put it in the corner.
        if (mouse)
            mouse = {
                ...mouse,
                data: {
                    ...mouse.data,
                    positions: [
                        {
                            ...mouse.data.positions.at(-1),
                            id: page.id,
                            timeOffset: 0,
                        },
                    ],
                },
            };
        if (cursor && own[0].timestamp === offline)
            cursor = { ...cursor, data: { ...cursor.data, payload: "auto" } };
        const pointer = [mouse, cursor].flatMap((event) =>
            event ? [{ ...event, timestamp: start - 1 }] : [],
        );
        const isMouse = ({ type, data }: Event) =>
            type === CHANGE && data.source === MOUSE_MOVE;
        const isCursor = ({ type, data }: Event) =>
            type === CUSTOM && data.tag === "cursor";
        mouse = own.findLast(isMouse) ?? mouse;
        cursor = own.findLast(isCursor) ?? cursor;
        return {
            from: own[0].timestamp,
            start,
            end,
            events: [
                ...own.slice(0, built),
                ...pointer,
                ...own.slice(built),
                // The clock stops after the last event.
                {
                    type: CUSTOM,
                    timestamp: end + 1000,
                    data: { tag: "end", payload: {} },
                },
            ],
        };
    });
}

function fontFaces(): string[] {
    return [...document.styleSheets].flatMap((sheet) => {
        try {
            return [...sheet.cssRules]
                .filter((rule) => rule instanceof CSSFontFaceRule)
                .map((rule) => rule.cssText);
        } catch {
            // Another origin's stylesheet.
            return [];
        }
    });
}

/** The fonts of the pictures (scripts/demo-fonts.py), or the text would jump. */
const STAND_INS = [
    ["PingFang TC", 400, chineseRegular],
    ["PingFang TC", 700, chineseBold],
].map(
    ([family, weight, url]) =>
        `@font-face { font-family: "${family}"; font-weight: ${weight}; src: url("${url}") format("woff2"); unicode-range: U+2E80-FFEF; }`,
);

const preloadFonts = () =>
    document.documentElement.lang.startsWith("zh")
        ? [chineseRegular, chineseBold].map((url) =>
              fetch(url, { priority: "low" }),
          )
        : [];

export const preload = (url: string, priority?: RequestPriority) =>
    Promise.allSettled([
        import("@rrweb/replay"),
        getRecording(url, priority),
        ...preloadFonts(),
    ]);

class Layer {
    readonly element = document.createElement("div");
    private readonly replayer: Replayer;
    /** Where it is stopped; NaN while it plays. */
    time!: number;
    ready!: Promise<void>;

    constructor(
        Rrweb: typeof Replayer,
        { texts, touch }: Recording,
        readonly take: Take,
        root: HTMLElement,
        time: number,
    ) {
        const unpack = (value: any): any => {
            if (typeof value !== "object" || value === null) return value;
            if (Array.isArray(value)) return value.map(unpack);
            if (typeof value.text === "number") return texts[value.text];
            return Object.fromEntries(
                Object.entries(value).map(([k, v]) => [k, unpack(v)]),
            );
        };
        // Below the shown one, not hidden: it has to be painted.
        root.insertBefore(this.element, root.firstChild);
        this.replayer = new Rrweb(unpack(take.events), {
            root: this.element,
            mouseTail: false,
            showWarning: false,
            triggerFocus: false,
            insertStyleRules: [
                ...fontFaces(),
                ...STAND_INS,
                // macOS makes light text on black bolder than in the pictures.
                "html { -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; }",
                // Rounding must not add scrollbars.
                "html { overflow: hidden !important; }",
                // Wrong and slow when scaled.
                "* { backdrop-filter: none !important; }",
                // What closes would flash before it is removed.
                "[data-state=closed] { animation-fill-mode: forwards !important; }",
            ],
        });
        this.replayer.on("custom-event", (event) => {
            const { tag, payload } = (event as Event).data;
            if (tag === "cursor") this.element.dataset.cursor = payload;
        });
        if (touch) this.element.dataset.touch = "";
        this.replayer.iframe.tabIndex = -1;
        this.goTo(time);
    }

    goTo(time: number) {
        this.time = time;
        this.replayer.pause(time - this.take.from);
        settle(this.replayer);
        this.ready = this.painted();
    }

    private async painted() {
        const { body, fonts } = this.replayer.iframe.contentDocument!;
        // Layout makes it ask for its fonts.
        void body.offsetHeight;
        // Not `fonts.ready`, which never resolves here in Firefox.
        await Promise.race([
            Promise.allSettled(
                [...fonts]
                    .filter(({ status }) => status === "loading")
                    .map(({ loaded }) => loaded),
            ),
            new Promise((resolve) => setTimeout(resolve, FONTS_MS)),
        ]);
        // Safari skips layers in the first frames.
        for (let i = 0; i < 5; i++)
            await new Promise((resolve) => requestAnimationFrame(resolve));
    }

    now() {
        return this.take.from + this.replayer.getCurrentTime();
    }

    play() {
        const { time } = this;
        if (Number.isNaN(time)) return;
        this.time = NaN;
        this.replayer.play(time - this.take.from);
    }

    pause() {
        if (!Number.isNaN(this.time)) return;
        this.time = this.now();
        this.replayer.pause();
    }

    destroy() {
        this.replayer.destroy();
        this.element.remove();
    }
}

/** Builds what comes next out of sight: rebuilding what is shown would flash. */
export class Player {
    readonly scenes: Recording["scenes"];
    readonly offline: number;
    private readonly takes: Take[];
    private shown?: Layer;
    private next?: Layer;
    private turn = 0;

    constructor(
        private readonly Rrweb: typeof Replayer,
        private readonly recording: Recording,
        private readonly root: HTMLElement,
    ) {
        this.scenes = recording.scenes;
        this.offline = recording.offline ?? Infinity;
        this.takes = getTakes(recording);
    }

    get time() {
        return this.shown!.now();
    }

    get takeEnd() {
        return this.shown!.take.end;
    }

    prepare(time: number) {
        if (this.next?.time === time) return this.next;
        this.next?.destroy();
        const take = this.takes.findLast(({ from }) => from <= time)!;
        this.next = new Layer(
            this.Rrweb,
            this.recording,
            take,
            this.root,
            time,
        );
        return this.next;
    }

    async show(time: number, fade = false): Promise<boolean> {
        const turn = ++this.turn;
        if (this.shown?.time === time) return true;
        const layer = this.prepare(time);
        await layer.ready;
        if (turn !== this.turn) return false;
        const before = this.shown;
        this.shown = layer;
        this.next = undefined;
        // Moving it in the DOM would reload its iframe.
        layer.element.style.zIndex = `${turn}`;
        if (!before) return true;
        before.pause();
        if (fade) {
            const { finished } = layer.element.animate(
                { opacity: [0, 1] },
                { duration: FADE_MS, easing: "ease-in-out" },
            );
            finished.then(
                () => before.destroy(),
                () => {},
            );
        } else requestAnimationFrame(() => before.destroy());
        return true;
    }

    play() {
        this.shown?.play();
    }

    pause() {
        this.shown?.pause();
    }

    destroy() {
        this.turn++;
        this.shown?.destroy();
        this.next?.destroy();
        this.shown = this.next = undefined;
    }
}

/** Also used by scripts/demo/pictures.mjs. */
export async function load(url: string, root: HTMLElement, scene: number) {
    await painted;
    const [{ Replayer }, recording] = await Promise.all([
        import("@rrweb/replay"),
        getRecording(url),
        // Any earlier, and the page never stops loading in Firefox.
        loaded,
    ]);
    const player = new Player(Replayer, recording, root);
    await player.show(player.scenes[scene].start);
    return player;
}

/** After a jump, dialogs would fade in again or stay invisible. */
function settle({ iframe }: Replayer) {
    for (const animation of iframe.contentDocument?.getAnimations() ?? [])
        if (animation.effect?.getComputedTiming().endTime !== Infinity)
            animation.finish();
}
