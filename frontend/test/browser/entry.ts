import { getDefaultStore } from "jotai";
import {
    browserBuild,
    browserBuildDownloads,
    browserCompilerBytesStore,
    browserCompilerProgressStore,
    cancelBrowserBuild,
    downloadForBrowserBuild,
    warmBrowserCompiler,
} from "../../src/service/browserBuild";
import {
    createTransfer,
    downloadPackages,
    type Package,
} from "../../src/service/packages";
const store = getDefaultStore();
const api = {
    compileLocal: browserBuild,
    cancel: cancelBrowserBuild,
    warm: warmBrowserCompiler,
    downloads: browserBuildDownloads,
    ensure: (names: Package[]) => downloadPackages(names, createTransfer()),
    /** Downloads for a build; returns what the bar saw. */
    download: async (source: string, std: string) => {
        const seen: { loaded: number; total: number; percent: number }[] = [];
        const stop = store.sub(browserCompilerBytesStore, () =>
            seen.push({
                ...store.get(browserCompilerBytesStore),
                percent: store.get(browserCompilerProgressStore),
            }),
        );
        const ok = await downloadForBrowserBuild(source, std);
        stop();
        return { ok, seen, state: store.get(browserCompilerProgressStore) };
    },
    run: (module: WebAssembly.Module, input: string, timeout = 10_000) =>
        new Promise((resolve) => {
            const worker = new Worker(
                new URL(
                    "../../src/compiler/runtime.worker.ts",
                    import.meta.url,
                ),
                { type: "module" },
            );
            let stdout = "",
                stderr = "";
            const finish = (status: string) => {
                clearTimeout(timer);
                worker.terminate();
                resolve({ status, stdout, stderr });
            };
            const timer = setTimeout(() => finish("limit:time"), timeout);
            worker.onerror = (e) => finish("error:" + e.message);
            worker.onmessage = ({ data }) => {
                if (data.type === "stdout") stdout += data.content;
                if (data.type === "stderr") stderr += data.content;
                if (data.type === "error") finish("error:" + data.content);
                if (data.type === "limit") finish("limit:" + data.content);
                if (data.type === "status" && data.content === "exit")
                    finish("exit");
            };
            worker.postMessage({ module_: module, inputData: input });
        }),
};
(window as any).compilerTest = api;
