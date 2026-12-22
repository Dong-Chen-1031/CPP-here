import { getImage } from "astro:assets";
import type { ImageMetadata } from "astro";
import { DEFAULT_LOCALE, findLocale } from "@/lib/locales";
import type { Demo } from "./StoryStage";

const recordings = import.meta.glob<string>("/src/assets/demo/*/*.json", {
    query: "?url",
    import: "default",
    eager: true,
});
const pictures = import.meta.glob<ImageMetadata>("/src/assets/demo/*/*.jpg", {
    import: "default",
    eager: true,
});

function folder(lang: string | undefined): string {
    const own = `/src/assets/demo/${findLocale(lang).code}`;
    return `${own}/desktop.json` in recordings
        ? own
        : `/src/assets/demo/${DEFAULT_LOCALE.code}`;
}

export const getPicture = (lang: string | undefined, name: string) =>
    pictures[`${folder(lang)}/${name}.jpg`];

export async function getDemo(
    lang: string | undefined,
    film: string,
    scene: string,
): Promise<Demo> {
    const picture = getPicture(lang, `${film}-${scene}`);
    const [first, last] = await Promise.all(
        [getPicture(lang, `${film}-${scene}-start`), picture].map((src) =>
            getImage({ src, format: "webp" }),
        ),
    );
    return {
        url: recordings[`${folder(lang)}/${film}.json`],
        first: first.src,
        last: last.src,
        // Recorded at 2x.
        width: picture.width / 2,
        height: picture.height / 2,
    };
}
