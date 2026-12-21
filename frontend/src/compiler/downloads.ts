import { COMPRESSED_SUFFIX } from "./config";
import { openToolchainCache } from "./toolchainCache";

export interface DownloadOptions {
    /** Length, when known. */
    size?: number;
    signal?: AbortSignal;
    onBytes?: (bytes: number) => void;
}

/** A body that is not as long as its manifest says. */
export class WrongLength extends Error {}

/** Downloaded, but the cache did not take it (out of quota). */
export class NotStored extends Error {}

const stored = (body: Blob, type: string | null) =>
    new Response(body, {
        headers: { "Content-Type": type ?? "application/octet-stream" },
    });

async function read(url: string, { size, signal, onBytes }: DownloadOptions) {
    const response = await fetch(url, { signal });
    if (!response.ok || !response.body)
        throw new Error(`Download failed (${response.status}): ${url}`);
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let received = 0;
    const reader = response.body.getReader();
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.byteLength;
        onBytes?.(value.byteLength);
    }
    // A cut-off file would never be fetched again.
    if (size && url.endsWith(COMPRESSED_SUFFIX) && received !== size)
        throw new WrongLength(
            `Download incomplete (${received} of ${size}): ${url}`,
        );
    return {
        body: new Blob(chunks),
        type: response.headers.get("Content-Type"),
    };
}

// From a Blob: Chrome commits a streamed clone seconds late.

/** Downloads `url` into the cache. */
export async function downloadFile(url: string, options: DownloadOptions = {}) {
    const { body, type } = await read(url, options);
    const cache = await openToolchainCache();
    await cache?.put(url, stored(body, type)).catch((error) => {
        throw new NotStored(`${error}: ${url}`);
    });
}

const REFRESH_TIMEOUT_MS = 10_000;

/** Downloads `url` again; the query gets past the caches and public/sw.js. */
export async function refreshFile(url: string) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), REFRESH_TIMEOUT_MS);
    try {
        const { body, type } = await read(`${url}?${Date.now()}`, {
            signal: abort.signal,
        });
        await (await openToolchainCache())?.put(url, stored(body, type));
    } finally {
        clearTimeout(timer);
    }
}

/** From the cache, or downloaded into it. */
export async function fetchToolchainFile(url: string): Promise<Response> {
    const cache = await openToolchainCache();
    const hit = await cache?.match(url);
    if (hit) return hit;
    const { body, type } = await read(url, {});
    cache?.put(url, stored(body, type)).catch(() => {});
    return stored(body, type);
}
