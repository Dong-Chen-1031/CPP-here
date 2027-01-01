// Serves variable fonts from an installed @fontsource-variable package, so a
// build downloads nothing. Astro's own Fontsource provider uses jsDelivr.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

/** @returns {import("astro").FontProvider<{ package: string }>} */
export function packageFonts() {
    return {
        name: "package-fonts",
        resolveFont({ weights, styles, subsets, options }) {
            const dir = `@fontsource-variable/${options?.package}`;
            const unicode = require(`${dir}/unicode.json`);
            return {
                fonts: subsets.flatMap((subset) =>
                    styles.map((style) => ({
                        src: [
                            {
                                url: require.resolve(
                                    `${dir}/files/${options?.package}-${subset}-wght-${style}.woff2`,
                                ),
                                format: "woff2",
                            },
                        ],
                        weight: weights[0],
                        style,
                        unicodeRange: unicode[subset].split(","),
                        meta: { subset },
                    })),
                ),
            };
        },
    };
}
