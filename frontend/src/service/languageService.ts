import { PUBLIC_LOCAL_COMPILER } from "astro:env/client";
import { useEffect, useState } from "react";
import { atom, getDefaultStore, useAtomValue } from "jotai";
import {
    LSPClient,
    LSPPlugin,
    findReferencesKeymap,
    hoverTooltips,
    jumpToDefinitionKeymap,
    renameKeymap,
    serverCompletionSource,
    serverDiagnostics,
    signatureHelp,
    type Transport,
} from "@codemirror/lsp-client";
import { keymap } from "@codemirror/view";
import type { CompletionContext } from "@codemirror/autocomplete";
import type { Extension } from "@codemirror/state";
import DOMPurify from "dompurify";
import { CLANGD_ID } from "@/compiler/config";
import { NotStored } from "@/compiler/downloads";
import { openToolchainCache } from "@/compiler/toolchainCache";
import { definitionLink } from "@/lib/definitionLink";
import { privacyMode } from "@/lib/privacy";
import { track, truncate } from "@/lib/productEvents";
import { cppVersionStore } from "@/store/atom";
import { languageFeaturesStore } from "@/store/configStore";
import { featureFlagsStore } from "@/store/featureFlagStore";
import { deviceCanCompile, exceptionsAvailableStore } from "./build";
import { browserCompilerSupported } from "./browserBuild";
import {
    CLANGD_FILE,
    clangdBase,
    createTransfer,
    downloadPackages,
    packagesDownloaded,
    toolchainBase,
} from "./packages";

// clangd in the editor (compiler/clangd.worker.ts).
// It downloads without the compiler.

/** PostHog flag; on (true or "on") shows the feature. */
export const LANGUAGE_SERVICE_FLAG = "editor-language-service";
const FILE_URI = "file:///main.cpp";
// The first request waits for the preamble (2-4 s).
const REQUEST_TIMEOUT_MS = 20_000;

const store = getDefaultStore();

/** On before PostHog reports flags and in privacy mode, like the compiler menu's. */
const languageServiceFlagStore = atom((get) => {
    if (privacyMode) return true;
    const flags = get(featureFlagsStore);
    if (!flags) return true;
    const value = flags[LANGUAGE_SERVICE_FLAG];
    return value === true || value === "on";
});

/** Needs the toolchain's headers, not the compiler. */
export const languageServiceAvailableStore = atom(
    (get) =>
        !!CLANGD_ID &&
        PUBLIC_LOCAL_COMPILER &&
        browserCompilerSupported() &&
        get(languageServiceFlagStore),
);

/** The switch: as the user set it, else on where the device can compile. */
export const languageFeaturesOnStore = atom(
    (get) => get(languageFeaturesStore) ?? deviceCanCompile(),
);

const languageServiceFailedStore = atom(false);

/** The user allowed the download. */
const downloadAllowedStore = atom(false);

type Phase =
    | { state: "starting" }
    | { state: "waiting" }
    | { state: "downloading" }
    | { state: "ready" };

const phaseStore = atom<Phase>({ state: "starting" });

/** What the switch has led to, for the settings to show. */
export type LanguageServiceStatus =
    Phase | { state: "off" } | { state: "failed" };

export const languageServiceStatusStore = atom<LanguageServiceStatus>((get) => {
    if (!get(languageFeaturesOnStore)) return { state: "off" };
    if (get(languageServiceFailedStore)) return { state: "failed" };
    return get(phaseStore);
});

export const languageServiceActiveStore = atom(
    (get) =>
        get(languageServiceAvailableStore) &&
        get(languageFeaturesOnStore) &&
        !get(languageServiceFailedStore),
);

export function retryLanguageService() {
    store.set(languageServiceFailedStore, false);
}

export function downloadLanguageServiceAnyway() {
    store.set(downloadAllowedStore, true);
}

const transfer = createTransfer();
/** Bytes of clangd's download. */
export const languageServiceBytesStore = transfer.bytesStore;

/** About 9 MB: not on data saver or 2g. */
function downloadsOnItsOwn() {
    const { connection } = navigator as Navigator & {
        connection?: { saveData?: boolean; effectiveType?: string };
    };
    return (
        !connection?.saveData &&
        !["slow-2g", "2g"].includes(connection?.effectiveType ?? "")
    );
}

let download: Promise<void> | undefined;

/** False while the user's OK is due. */
async function downloaded(): Promise<boolean> {
    const cache = await openToolchainCache();
    if (cache && (await packagesDownloaded(["clangd"]))) return true;
    if (!download && !downloadsOnItsOwn() && !store.get(downloadAllowedStore))
        return false;
    // No Cache Storage: the worker fetches.
    if (!cache) return true;
    store.set(phaseStore, { state: "downloading" });
    download ??= downloadPackages(["clangd"], transfer).finally(() => {
        download = undefined;
    });
    // Out of quota: the worker fetches what was not stored.
    await download.catch((error) => {
        if (!(error instanceof NotStored)) throw error;
    });
    return true;
}

function failed(error: unknown) {
    console.warn("Editor language service failed:", error);
    track("editor_language_service_failed", {
        error: truncate(String(error)),
        clangd: true,
    });
    store.set(languageServiceFailedStore, true);
}

/** As the next build would compile it. */
const compileOptions = () => ({
    std: store.get(cppVersionStore),
    exceptions: store.get(exceptionsAvailableStore),
});

/** Connects only once clangd has loaded, so loading can't time out requests. */
function start(onReady: (client: LSPClient) => void) {
    const worker = new Worker(
        new URL("../compiler/clangd.worker.ts", import.meta.url),
        { type: "module" },
    );
    const handlers = new Set<(message: string) => void>();
    let client: LSPClient | undefined;
    worker.addEventListener("message", ({ data }: MessageEvent<string>) => {
        if (client) {
            for (const handler of handlers) handler(data);
            return;
        }
        if (JSON.parse(data).method !== "cppHere/loaded") return;
        store.set(phaseStore, { state: "ready" });
        client = new LSPClient({
            rootUri: "file:///",
            initializationOptions: compileOptions(),
            timeout: REQUEST_TIMEOUT_MS,
            // It shows the code's comments, and the code may be shared.
            sanitizeHTML: (html) => DOMPurify.sanitize(html),
            extensions: [serverDiagnostics(), signatureHelp()],
        }).connect(transport);
        onReady(client);
    });
    worker.addEventListener("error", (event) => failed(event.message));
    const transport: Transport = {
        send: (message) => worker.postMessage(message),
        subscribe: (handler) => handlers.add(handler),
        unsubscribe: (handler) => handlers.delete(handler),
    };
    worker.postMessage(
        JSON.stringify({
            jsonrpc: "2.0",
            method: "cppHere/load",
            params: {
                base: toolchainBase(),
                clangd: clangdBase() + CLANGD_FILE,
            },
        }),
    );
    return () => {
        client?.disconnect();
        worker.terminate();
    };
}

const NONE: Extension = [];

/** The editor extension, empty while inactive; starts and stops the worker. */
export function useLanguageService(): Extension {
    const active = useAtomValue(languageServiceActiveStore);
    const downloadAllowed = useAtomValue(downloadAllowedStore);
    const [extension, setExtension] = useState(NONE);
    useEffect(() => {
        if (!active) return;
        let stop = () => {};
        let unsubscribe = () => {};
        let stopped = false;
        store.set(phaseStore, { state: "starting" });
        downloaded()
            .then((ready) => {
                if (stopped) return;
                if (!ready) {
                    store.set(phaseStore, { state: "waiting" });
                    return;
                }
                store.set(phaseStore, { state: "starting" });
                stop = start((client) => {
                    setExtension([
                        client.plugin(FILE_URI, "cpp"),
                        hoverTooltips(),
                        definitionLink,
                        keymap.of([
                            ...jumpToDefinitionKeymap,
                            ...findReferencesKeymap,
                            ...renameKeymap,
                        ]),
                    ]);
                    // As the client was just initialized with.
                    let sent = compileOptions();
                    const update = () => {
                        const options = compileOptions();
                        if (
                            options.std === sent.std &&
                            options.exceptions === sent.exceptions
                        )
                            return;
                        sent = options;
                        client.notification(
                            "cppHere/setCompileOptions",
                            options,
                        );
                    };
                    const subscriptions = [
                        store.sub(cppVersionStore, update),
                        store.sub(exceptionsAvailableStore, update),
                    ];
                    unsubscribe = () => subscriptions.forEach((stop) => stop());
                });
            })
            .catch((error) => stopped || failed(error));
        return () => {
            stopped = true;
            unsubscribe();
            setExtension(NONE);
            stop();
            store.set(phaseStore, { state: "starting" });
        };
    }, [active, downloadAllowed]);
    return extension;
}

/** The server's completions, or undefined for the editor's own list. */
export async function languageServiceCompletions(context: CompletionContext) {
    if (!context.view || !LSPPlugin.get(context.view)) return undefined;
    try {
        return await serverCompletionSource(context);
    } catch (error) {
        console.warn("Completion failed:", error);
        return undefined;
    }
}
