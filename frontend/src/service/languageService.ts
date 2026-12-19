import { useEffect, useState } from "react";
import { atom, getDefaultStore, useAtomValue, type Getter } from "jotai";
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
import {
    deleteOldClangd,
    isToolchainFileCached,
} from "@/compiler/toolchainCache";
import { definitionLink } from "@/lib/definitionLink";
import { privacyMode } from "@/lib/privacy";
import { cppVersionStore } from "@/store/atom";
import { languageFeaturesStore } from "@/store/configStore";
import { featureFlagsStore } from "@/store/featureFlagStore";
import {
    browserCompilerAvailable,
    deviceCanCompile,
    exceptionsAvailableStore,
} from "./build";
import {
    DOWNLOADED,
    browserCompilerProgressStore,
    toolchainBase,
} from "./browserBuild";

// clangd in the editor (compiler/clangd.worker.ts). It uses the in-browser
// compiler's headers, so it runs only once the compiler is downloaded.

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

export const languageServiceAvailableStore = atom(
    (get) =>
        !!CLANGD_ID &&
        browserCompilerAvailable(get as Getter) &&
        get(languageServiceFlagStore),
);

/** The switch: as the user set it, else on where the device can compile. */
export const languageFeaturesOnStore = atom(
    (get) => get(languageFeaturesStore) ?? deviceCanCompile(),
);

const languageServiceFailedStore = atom(false);

/** The user agreed to download clangd.wasm with data saver on. */
const saveDataDownloadStore = atom(false);

type Phase =
    | { state: "starting" }
    | { state: "saveData" }
    | { state: "downloading"; loaded: number; total: number }
    | { state: "ready" };

const phaseStore = atom<Phase>({ state: "starting" });

/** What the switch has led to, for the settings to show. */
export type LanguageServiceStatus =
    Phase | { state: "off" } | { state: "needsCompiler" } | { state: "failed" };

export const languageServiceStatusStore = atom<LanguageServiceStatus>((get) => {
    if (!get(languageFeaturesOnStore)) return { state: "off" };
    if (get(browserCompilerProgressStore) !== DOWNLOADED)
        return { state: "needsCompiler" };
    if (get(languageServiceFailedStore)) return { state: "failed" };
    return get(phaseStore);
});

export const languageServiceActiveStore = atom(
    (get) =>
        get(languageServiceAvailableStore) &&
        get(languageFeaturesOnStore) &&
        get(browserCompilerProgressStore) === DOWNLOADED &&
        !get(languageServiceFailedStore),
);

export function retryLanguageService() {
    store.set(languageServiceFailedStore, false);
}

export function downloadLanguageServiceAnyway() {
    store.set(saveDataDownloadStore, true);
}

function clangdUrl() {
    return new URL(
        import.meta.env.BASE_URL + `clangd/${CLANGD_ID}/clangd.wasm.gz.bin`,
        location.origin,
    ).href;
}

/** With data saver on, clangd.wasm (9 MB more) waits for the user's OK. */
async function waitsForSaveData(url: string): Promise<boolean> {
    const { connection } = navigator as Navigator & {
        connection?: { saveData?: boolean };
    };
    return (
        !!connection?.saveData &&
        !store.get(saveDataDownloadStore) &&
        !(await isToolchainFileCached(url))
    );
}

function capture(event: string, properties: Record<string, unknown>) {
    window.posthog?.capture(event, properties);
}

/** As the next build would compile it. */
const compileOptions = () => ({
    std: store.get(cppVersionStore),
    exceptions: store.get(exceptionsAvailableStore),
});

/** Connects only once clangd has loaded, so loading can't time out requests. */
function start(clangd: string, onReady: (client: LSPClient) => void) {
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
        const message = JSON.parse(data);
        if (message.method === "cppHere/progress") {
            const { loaded, total } = message.params;
            store.set(
                phaseStore,
                total > 0 && loaded >= total
                    ? { state: "starting" }
                    : { state: "downloading", loaded, total },
            );
            return;
        }
        if (message.method !== "cppHere/loaded") return;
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
    worker.addEventListener("error", (event) => {
        console.warn("Editor language service failed:", event.message);
        capture("editor_language_service_failed", {
            error: String(event.message).slice(0, 300),
            clangd: true,
        });
        store.set(languageServiceFailedStore, true);
    });
    const transport: Transport = {
        send: (message) => worker.postMessage(message),
        subscribe: (handler) => handlers.add(handler),
        unsubscribe: (handler) => handlers.delete(handler),
    };
    worker.postMessage(
        JSON.stringify({
            jsonrpc: "2.0",
            method: "cppHere/load",
            params: { base: toolchainBase(), clangd },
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
    const saveDataDownload = useAtomValue(saveDataDownloadStore);
    const [extension, setExtension] = useState(NONE);
    useEffect(() => {
        if (!active) return;
        let stop = () => {};
        let unsubscribe = () => {};
        let stopped = false;
        const clangd = clangdUrl();
        deleteOldClangd(clangd).catch(() => {});
        store.set(phaseStore, { state: "starting" });
        waitsForSaveData(clangd).then((waits) => {
            if (stopped) return;
            if (waits) {
                store.set(phaseStore, { state: "saveData" });
                return;
            }
            stop = start(clangd, (client) => {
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
                    client.notification("cppHere/setCompileOptions", options);
                };
                const subscriptions = [
                    store.sub(cppVersionStore, update),
                    store.sub(exceptionsAvailableStore, update),
                ];
                unsubscribe = () => subscriptions.forEach((stop) => stop());
            });
        });
        return () => {
            stopped = true;
            unsubscribe();
            setExtension(NONE);
            stop();
            store.set(phaseStore, { state: "starting" });
        };
    }, [active, saveDataDownload]);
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
