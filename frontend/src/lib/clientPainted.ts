import type { ClientDirective } from "astro";
import { painted } from "./painted";

/** Like client:visible, but waits for the first paint. */
const clientPainted: ClientDirective = async (load, _options, el) => {
    await painted;
    const observer = new IntersectionObserver(async (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        const hydrate = await load();
        await hydrate();
    });
    // The island itself has no box.
    for (const child of el.children) observer.observe(child);
};

export default clientPainted;
