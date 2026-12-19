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
import { browserCompilerAvailable, deviceCanCompile } from "./build";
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

/** The worker failed this session; it is not started again. */
const languageServiceFailedStore = atom(false);

export const languageServiceActiveStore = atom(
    (get) =>
        get(languageServiceAvailableStore) &&
        get(languageFeaturesStore) &&
        get(browserCompilerProgressStore) === DOWNLOADED &&
        !get(languageServiceFailedStore) &&
        deviceCanCompile(),
);

/** clangd.wasm's URL (9 MB more), or null with data saver on and none cached. */
async function clangdUrl(): Promise<string | null> {
    const url = new URL(
        import.meta.env.BASE_URL + `clangd/${CLANGD_ID}/clangd.wasm.gz.bin`,
        location.origin,
    ).href;
    deleteOldClangd(url).catch(() => {});
    const { connection } = navigator as Navigator & {
        connection?: { saveData?: boolean };
    };
    if (connection?.saveData && !(await isToolchainFileCached(url)))
        return null;
    return url;
}

function capture(event: string, properties: Record<string, unknown>) {
    window.posthog?.capture(event, properties);
}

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
        if (JSON.parse(data).method !== "cppHere/loaded") return;
        client = new LSPClient({
            rootUri: "file:///",
            initializationOptions: { std: store.get(cppVersionStore) },
            timeout: REQUEST_TIMEOUT_MS,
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
    const [extension, setExtension] = useState(NONE);
    useEffect(() => {
        if (!active) return;
        let stop = () => {};
        let unsubscribe = () => {};
        let stopped = false;
        clangdUrl().then((clangd) => {
            if (stopped || !clangd) return;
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
                unsubscribe = store.sub(cppVersionStore, () =>
                    client.notification("cppHere/setStandard", {
                        std: store.get(cppVersionStore),
                    }),
                );
            });
        });
        return () => {
            stopped = true;
            unsubscribe();
            setExtension(NONE);
            stop();
        };
    }, [active]);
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
