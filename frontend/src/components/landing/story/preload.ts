import { loaded, painted } from "@/lib/painted";
import { preload } from "./player";

async function preloadDemos() {
    const { connection } = navigator as {
        connection?: { saveData?: boolean };
    };
    if (connection?.saveData) return;
    // The windows of other screen sizes are hidden.
    const windows = [
        ...document.querySelectorAll<HTMLElement>("[data-recording]"),
    ].filter(({ offsetWidth }) => offsetWidth);
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const [first, ...others] = new Set(
        windows.map((w) => w.dataset.recording!),
    );
    if (!still)
        await Promise.allSettled([import("./StoryStage"), preload(first)]);
    // These would hold up the first replay.
    await loaded;
    for (const { firstElementChild: picture } of windows) {
        const img = picture!.querySelector("img")!;
        img.fetchPriority = "low";
        img.loading = "eager";
    }
    if (!still) for (const url of others) void preload(url, "low");
}

void painted.then(preloadDemos);
