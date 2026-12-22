import { preload } from "./player";

/**
 * Downloads all that the demos further down need as soon as the page is there,
 * so that nobody gets to one before it does.
 */
function preloadDemos() {
    const { connection } = navigator as {
        connection?: { saveData?: boolean };
    };
    if (connection?.saveData) return;
    // The windows of other screen sizes are hidden.
    const windows = [
        ...document.querySelectorAll<HTMLElement>("[data-recording]"),
    ].filter(({ offsetWidth }) => offsetWidth);
    for (const { firstElementChild: picture } of windows) {
        const img = picture!.querySelector("img")!;
        img.fetchPriority = "low";
        img.loading = "eager";
    }
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    void import("./StoryStage");
    for (const url of new Set(windows.map((w) => w.dataset.recording!)))
        preload(url);
}

if (document.readyState === "complete") preloadDemos();
else addEventListener("load", preloadDemos, { once: true });
