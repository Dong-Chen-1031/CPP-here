// Made by scripts/og-image.mjs.
const DEFAULT = {
    src: "/og-image.png",
    alt: "C++ Here — next-generation online C++ editor for competitive programming",
};
const TRANSLATED: Partial<Record<string, typeof DEFAULT>> = {
    "zh-TW": {
        src: "/og-image-zh-TW.png",
        alt: "C++ Here — 專為競賽程式設計打造的新世代線上 C++ 編譯器",
    },
};

export const getOgImage = (code: string) => TRANSLATED[code] ?? DEFAULT;
