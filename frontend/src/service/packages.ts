import { atom, getDefaultStore } from "jotai";
import {
    CLANGD_ID,
    COMPRESSED_SUFFIX,
    TOOLCHAIN_ASSETS,
    TOOLCHAIN_ID,
    pchFile,
} from "@/compiler/config";
import {
    WrongLength,
    downloadFile,
    fetchToolchainFile,
    refreshFile,
} from "@/compiler/downloads";
import {
    deleteOldDownloads,
    openToolchainCache,
} from "@/compiler/toolchainCache";

// The page's downloads: what each feature needs, fetched one way.

const store = getDefaultStore();

const publicUrl = (path: string) =>
    new URL(import.meta.env.BASE_URL + path, location.origin).href;
export const toolchainBase = () => publicUrl(`toolchain/${TOOLCHAIN_ID}/`);
export const clangdBase = () => publicUrl(`clangd/${CLANGD_ID}/`);

export const CLANGD_FILE = "clangd.wasm" + COMPRESSED_SUFFIX;
const SYSROOT = "llvm-resources.tar";
const MANIFEST = "manifest.json";

/** "pch:<std>": that standard's PCH. */
export type Package = "sysroot" | "compiler" | "clangd" | `pch:${string}`;

interface Files {
    base: string;
    names: string[];
}

/** Each base also has a manifest.json. */
function filesOf(name: Package): Files[] {
    const toolchain = (names: string[]) => ({ base: toolchainBase(), names });
    const sysroot = toolchain([SYSROOT + COMPRESSED_SUFFIX, "stdcxx.h"]);
    if (name === "sysroot") return [sysroot];
    if (name === "clangd")
        return [sysroot, { base: clangdBase(), names: [CLANGD_FILE] }];
    if (name === "compiler")
        return [
            sysroot,
            toolchain([
                // public/sw.js serves it offline.
                "bundle.js",
                ...TOOLCHAIN_ASSETS.filter((asset) => asset !== SYSROOT).map(
                    (asset) => asset + COMPRESSED_SUFFIX,
                ),
                "memory-helpers.o",
            ]),
        ];
    return [toolchain([pchFile(name.slice("pch:".length))])];
}

export interface Manifest {
    /** Standards with a PCH. */
    pch?: string[];
    /** Compressed responses have no Content-Length. */
    sizes?: Record<string, number>;
}
const manifests = new Map<string, Promise<Manifest>>();

/** `base`'s manifest.json, cached. */
export function readManifest(base: string): Promise<Manifest> {
    let manifest = manifests.get(base);
    if (!manifest) {
        manifest = fetchToolchainFile(base + MANIFEST)
            .then((response) => response.json() as Promise<Manifest>)
            .catch((error) => {
                manifests.delete(base);
                throw error;
            });
        manifests.set(base, manifest);
    }
    return manifest;
}

export async function packagesDownloaded(names: Package[]): Promise<boolean> {
    const cache = await openToolchainCache();
    if (!cache) return false;
    const urls = names
        .flatMap(filesOf)
        .flatMap(({ base, names }) =>
            [MANIFEST, ...names].map((name) => base + name),
        );
    const hits = await Promise.all(urls.map((url) => cache.match(url)));
    return hits.every(Boolean);
}

export interface Bytes {
    loaded: number;
    total: number;
}
const PUBLISH_INTERVAL_MS = 50;

/** Downloads shown as one bar; totals stay until the next starts. */
export function createTransfer(onPublish?: (bytes: Bytes) => void) {
    const bytesStore = atom<Bytes>({ loaded: 0, total: 0 });
    const sum = { loaded: 0, total: 0, active: 0 };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const publish = (now = false) => {
        const set = () => {
            timer = undefined;
            const bytes = { loaded: sum.loaded, total: sum.total };
            store.set(bytesStore, bytes);
            onPublish?.(bytes);
        };
        if (now) {
            clearTimeout(timer);
            set();
        } else timer ??= setTimeout(set, PUBLISH_INTERVAL_MS);
    };
    /** Zero, unless downloading. */
    const reset = () => {
        if (sum.active) return;
        sum.loaded = sum.total = 0;
        publish(true);
    };
    /** Adds a part of `total` bytes. */
    const begin = (total: number) => {
        reset();
        sum.active++;
        sum.total += total;
        let loaded = 0;
        publish(true);
        return {
            add(bytes: number) {
                const counted = Math.min(bytes, total - loaded);
                loaded += counted;
                sum.loaded += counted;
                publish();
            },
            /** A failed part no longer counts. */
            end(ok: boolean) {
                sum.active--;
                if (ok) sum.loaded += total - loaded;
                else {
                    sum.loaded -= loaded;
                    sum.total -= total;
                }
                publish(true);
            },
        };
    };
    return { bytesStore, reset, begin };
}
export type Transfer = ReturnType<typeof createTransfer>;

let cleaned: Promise<void> | undefined;
const deleteOldPackages = () =>
    (cleaned ??= deleteOldDownloads([
        toolchainBase(),
        ...(CLANGD_ID ? [clangdBase()] : []),
    ]).catch(() => {}));

// Shared files download once.
const fetching = new Map<string, Promise<void>>();
const downloading = new Map<Package, Promise<void>>();

/** The download of `name` under way, if any. */
export const packageDownload = (name: Package) => downloading.get(name);

export interface DownloadCounts {
    bytes: number;
    files: number;
}

interface Missing {
    url: string;
    size?: number;
}

/** Downloads what `names` lack; rejects on failure. */
export function downloadPackages(
    names: Package[],
    transfer: Transfer,
    options: { signal?: AbortSignal; counts?: DownloadCounts } = {},
): Promise<void> {
    const job = download(names, transfer, options).finally(() => {
        for (const name of names)
            if (downloading.get(name) === job) downloading.delete(name);
    });
    for (const name of names) downloading.set(name, job);
    return job;
}

async function download(
    names: Package[],
    transfer: Transfer,
    {
        signal,
        counts = { bytes: 0, files: 0 },
    }: { signal?: AbortSignal; counts?: DownloadCounts },
) {
    const sets = names.flatMap(filesOf);
    const bases = [...new Set(sets.map(({ base }) => base))];
    // Started now, awaited below.
    const manifestsRead = Promise.all(bases.map(readManifest));
    manifestsRead.catch(() => {});
    await deleteOldPackages();
    const cache = await openToolchainCache();
    const wanted = new Map<string, { base: string; name: string }>();
    for (const { base, names } of sets)
        for (const name of names) wanted.set(base + name, { base, name });
    const hits = await Promise.all(
        [...wanted.keys()].map((url) => cache?.match(url)),
    );
    const sizes = new Map(
        (await manifestsRead).map((manifest, i) => [
            bases[i],
            manifest.sizes ?? {},
        ]),
    );
    const missing = [...wanted]
        .filter((_, i) => !hits[i])
        .map(([url, { base, name }]): Missing => ({
            url,
            size: sizes.get(base)![name],
        }));
    const own = missing.filter(({ url }) => !fetching.has(url));
    counts.files = own.length;
    // One failed file ends the others.
    const abort = new AbortController();
    if (signal?.aborted) abort.abort();
    signal?.addEventListener("abort", () => abort.abort());
    const part = transfer.begin(
        own.reduce((sum, { size = 0 }) => sum + size, 0),
    );
    const fetchFile = ({ url, size }: Missing, counted = true) => {
        const job = downloadFile(url, {
            size,
            signal: abort.signal,
            onBytes(bytes) {
                counts.bytes += bytes;
                if (counted && !abort.signal.aborted) part.add(bytes);
            },
        }).finally(() => fetching.delete(url));
        fetching.set(url, job);
        return job;
    };
    // Another download's file is fetched here if that download fails.
    const shared = (file: Missing, job: Promise<void>) =>
        job.catch((error) => {
            if (abort.signal.aborted) throw error;
            return fetching.get(file.url) ?? fetchFile(file, false);
        });
    try {
        await Promise.all(
            missing.map((file) => {
                const job = fetching.get(file.url);
                return job ? shared(file, job) : fetchFile(file);
            }),
        );
        part.end(true);
    } catch (error) {
        abort.abort();
        part.end(false);
        // The stored sizes may be another build's.
        if (error instanceof WrongLength)
            for (const base of bases) {
                manifests.delete(base);
                await refreshFile(base + MANIFEST).catch(() => {});
            }
        throw error;
    }
}
