import { clsx, type ClassValue } from "clsx";
import { useEffect, useState } from "react";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
    return twMerge(clsx(inputs));
}

/**
 * `text` without the word joiners scripts/locales.mjs puts inside "C++". For
 * text that is not laid out on the page (titles, meta tags, feeds), where they
 * prevent no line break and could only get in the way of search and copying.
 */
export function plainText(text: string): string {
    return text.replace(/⁠/g, "");
}

/** Body of a `<script type="application/ld+json">`, safe to inline. */
export function jsonLd(data: Record<string, unknown>): string {
    return plainText(
        JSON.stringify({
            "@context": "https://schema.org",
            ...data,
        }),
    ).replace(/</g, "\\u003c");
}

/** crypto.randomUUID, which insecure origins (the dev server by LAN IP) lack. */
export function randomId(): string {
    if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(
        "",
    );
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function useIsMobile() {
    const [isMobile, setIsMobile] = useState(false);

    useEffect(() => {
        // The exact opposite of Tailwind's md, or 768px hides both layouts
        const mql = window.matchMedia("not all and (min-width: 48rem)");
        const handler = (e: { matches: boolean }) => setIsMobile(e.matches);

        // Set initial value inside useEffect
        setIsMobile(mql.matches);

        mql.addEventListener("change", handler);
        return () => mql.removeEventListener("change", handler);
    }, []);

    return isMobile;
}
export const isMac =
    typeof navigator !== "undefined" && navigator.platform?.includes("Mac");

export const commandKeyIcon = isMac ? "⌘" : "Ctrl";

export const commandKeyPress = (e: KeyboardEvent | MouseEvent) =>
    isMac ? e.metaKey : e.ctrlKey;

export const optionsKeyIcon = isMac ? "⌥" : "Alt";

export const shiftKeyIcon = "⇧";
