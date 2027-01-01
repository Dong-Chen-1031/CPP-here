import { PUBLIC_LOCAL_COMPILER } from "astro:env/client";
import { atom, getDefaultStore, type Getter } from "jotai";
import i18next from "i18next";
import {
    compilerFlagStore,
    compilerModeStore,
    type CompilerMode,
} from "@/store/configStore";
import {
    alertDialogStore,
    codeStore,
    cppVersionStore,
    serverUnavailableStore,
    verifyJwtStore,
} from "@/store/atom";
import { addAlert } from "@/lib/alert";
import { waitForJwt } from "@/lib/apiClient";
import { openToolchainCache } from "@/compiler/toolchainCache";
import { isOffline } from "@/lib/offline";
import { privacyMode } from "@/lib/privacy";
import {
    codeHash,
    countLines,
    diagnostics,
    includedHeaders,
    track,
    truncate,
    type BuildOutcome,
} from "@/lib/productEvents";
import { packageDownload } from "./packages";
import { serverBuild } from "./serverBuild";
import { failedBuild } from "./buildResult";
import {
    DOWNLOADED,
    NOT_DOWNLOADED,
    browserBuild,
    browserBuildDownloads,
    browserCompilerProgressStore,
    browserCompilerSupported,
    cancelBrowserBuild,
    downloadBrowserCompiler,
    downloadForBrowserBuild,
    isBrowserCompilerDownloaded,
    precompiledHeadersOf,
    warmBrowserCompiler,
} from "./browserBuild";

export type BuildTarget = "browser" | "server";

export type BuildTrigger = "run" | "run_all";

export interface BuildTelemetry {
    cache?: "page" | "server";
    compileMs?: number;
    requestMs?: number;
    cold?: boolean;
    warmed?: boolean;
    pchWaitMs?: number;
}

export interface BuildResult {
    ok: boolean;
    js_code: string;
    errors: string[];
    warnings?: string[];
    wasmModule?: WebAssembly.Module;
    /**
     * The compiler could not be used at all (network, download, outage), as
     * opposed to rejecting the code, so the other one may still work.
     */
    unavailable?: boolean;
    /** In-browser builds: compile time without the download. */
    durationMs?: number;
    /** In-browser builds: size of the linked program, for the stats. */
    wasmSizeBytes?: number;
    /** In-browser builds: whether a precompiled bits/stdc++.h was used. */
    usedPch?: boolean;
    /** In-browser builds: whether a PCH of the code's own includes was. */
    usedIncludesPch?: boolean;
    /** The user stopped the build. */
    cancelled?: boolean;
    /** The compiler that produced this result. */
    target?: BuildTarget;
    /** Auto mode tried the other compiler too. */
    triedBoth?: boolean;
    /** Auto mode could not use this compiler and built with `target`. */
    fallbackFrom?: BuildTarget;
    telemetry?: BuildTelemetry;
}

interface BuildWaits {
    verifyMs: number;
    downloadMs: number;
}

const elapsedSince = (start: number) => Math.round(performance.now() - start);

/** The compiler the current build uses; null while not building. */
export const buildingWithStore = atom<{
    target: BuildTarget;
    downloading: boolean;
    /** Waiting for Turnstile to verify before building on the server. */
    verifying?: boolean;
    /** Set when `target` stands in for this compiler, which could not be used. */
    fallbackFrom?: BuildTarget;
} | null>(null);

const store = getDefaultStore();
const get: Getter = (anAtom) => store.get(anAtom);

// Let the page finish loading before a background download competes with it.
const BACKGROUND_DOWNLOAD_DELAY_MS = 3_000;
// An in-browser compile slower than this suggests the server instead.
const SLOW_BUILD_MS = 7_000;
// How long auto mode leaves a failed server alone before trying it again.
const SERVER_RETRY_MS = 60_000;
// After the page has loaded, before the compiler is warmed up in its worker.
const WARM_UP_DELAY_MS = 3_000;
// After the code's leading #include lines last changed, before a warm-up
// precompiles them.
const HEADERS_SETTLE_MS = 2_000;

let serverRetryTimer: ReturnType<typeof setTimeout> | undefined;

function setServerUnavailable(unavailable: boolean) {
    clearTimeout(serverRetryTimer);
    store.set(serverUnavailableStore, unavailable);
    if (!unavailable) return;
    serverRetryTimer = setTimeout(
        () => store.set(serverUnavailableStore, false),
        SERVER_RETRY_MS,
    );
}

/** The in-browser compiler has no C++ exceptions; the server has them. */
function needsExceptions(result: BuildResult) {
    return (
        result.target === "browser" &&
        !result.ok &&
        !result.unavailable &&
        result.errors.some((error) =>
            error.includes("with exceptions disabled"),
        )
    );
}

/**
 * Shipped (PUBLIC_LOCAL_COMPILER), not hidden by the compiler-menu flag, and
 * supported by this browser. Privacy mode ignores the flag: the in-browser
 * compiler is the only one it can use.
 */
export function browserCompilerAvailable(getter: Getter = get) {
    return (
        PUBLIC_LOCAL_COMPILER &&
        (privacyMode || getter(compilerFlagStore) !== null) &&
        browserCompilerSupported()
    );
}

export const browserCompilerAvailableStore = atom((getter) =>
    browserCompilerAvailable(getter),
);

/**
 * Without the in-browser compiler only the server is left; privacy mode
 * always builds in the browser (and fails to when it cannot).
 */
export function effectiveCompilerMode(getter: Getter = get): CompilerMode {
    if (privacyMode) return "browser";
    return browserCompilerAvailable(getter)
        ? getter(compilerModeStore)
        : "server";
}

/** The server has C++ exceptions, and auto mode falls back to it for them. */
export const exceptionsAvailableStore = atom((getter) => {
    const mode = effectiveCompilerMode(getter);
    return (
        mode === "server" ||
        (mode === "auto" && !getter(serverUnavailableStore))
    );
});

interface NavigatorHints {
    deviceMemory?: number;
    connection?: {
        saveData?: boolean;
        type?: string;
        effectiveType?: string;
    };
}

/** Clang in WebAssembly needs a few cores and some memory to be usable. */
export function deviceCanCompile() {
    if (typeof navigator === "undefined") return false;
    const { deviceMemory } = navigator as Navigator & NavigatorHints;
    return (
        (navigator.hardwareConcurrency ?? 0) >= 4 &&
        (deviceMemory === undefined || deviceMemory >= 4)
    );
}

/** About 17 MB: only on a capable device with a fast, unmetered connection. */
export function canDownloadInBackground() {
    if (!deviceCanCompile()) return false;
    const { connection } = navigator as Navigator & NavigatorHints;
    if (connection)
        return (
            !connection.saveData &&
            connection.type !== "cellular" &&
            (connection.effectiveType ?? "4g") === "4g"
        );
    // Safari and Firefox tell nothing about the connection: skip phones and
    // tablets, which may be on mobile data.
    return !matchMedia("(pointer: coarse)").matches;
}

function chooseTarget(getter: Getter): BuildTarget {
    const mode = effectiveCompilerMode(getter);
    if (mode !== "auto") return mode;
    if (getter(serverUnavailableStore)) return "browser";
    const downloaded = getter(browserCompilerProgressStore) === DOWNLOADED;
    // Offline the server cannot be reached, however slow this device is.
    return downloaded && (deviceCanCompile() || isOffline())
        ? "browser"
        : "server";
}

// One failed background download is reported; retrying after every build
// would repeat the same message.
let backgroundDownloadFailed = false;

function downloadInBackground() {
    tryDownloadInBackground().catch((error) =>
        console.error("Background download failed:", error),
    );
}

async function tryDownloadInBackground() {
    const ready = () =>
        !backgroundDownloadFailed &&
        effectiveCompilerMode() !== "server" &&
        store.get(browserCompilerProgressStore) === NOT_DOWNLOADED;
    if (!ready() || !canDownloadInBackground()) return;
    // clangd downloads first.
    await packageDownload("clangd")?.catch(() => {});
    // Without Cache Storage (insecure origins, some private windows) nothing
    // would be kept: every page load would download it again.
    if (!(await openToolchainCache()) || !ready()) return;
    if (await downloadBrowserCompiler("background")) return;
    backgroundDownloadFailed = true;
    // Only auto mode keeps compiling on the server.
    const auto = effectiveCompilerMode() === "auto";
    addAlert({
        title: i18next.t(
            auto
                ? "editor:compiler.backgroundDownloadFailedTitle"
                : "editor:compiler.downloadFailedTitle",
        ),
        description: i18next.t(
            auto
                ? "editor:compiler.backgroundDownloadFailedDescription"
                : "editor:compiler.downloadFailed",
        ),
    });
}

/** Downloads the in-browser compiler now, telling the user if that fails. */
export async function startBrowserCompilerDownload() {
    if (await downloadBrowserCompiler("settings")) return;
    addAlert({
        title: i18next.t("editor:compiler.downloadFailedTitle"),
        description: i18next.t("editor:compiler.downloadFailed"),
        variant: "destructive",
    });
}

let prepared = false;
/**
 * Reads whether the in-browser compiler is downloaded and, unless builds go to
 * the server, downloads it in the background on a capable device.
 * Then keeps it warmed up whenever the next build would use it.
 */
export function prepareBuild() {
    if (prepared || !browserCompilerAvailable()) return;
    prepared = true;
    void isBrowserCompilerDownloaded().then((downloaded) => {
        if (!downloaded)
            setTimeout(downloadInBackground, BACKGROUND_DOWNLOAD_DELAY_MS);
        scheduleWarmUp();
    });
    // Each of these can make the next build use the browser, or need a PCH
    // that is not loaded yet.
    store.sub(browserCompilerProgressStore, () => {
        if (store.get(browserCompilerProgressStore) === DOWNLOADED)
            scheduleWarmUp();
    });
    store.sub(compilerModeStore, scheduleWarmUp);
    store.sub(serverUnavailableStore, scheduleWarmUp);
    store.sub(cppVersionStore, scheduleWarmUp);
    // Which headers are precompiled for the code: the PCH of bits/stdc++.h,
    // or one made of the headers it starts with. Wait until an #include being
    // typed has stopped changing, not to precompile every prefix of its name.
    const headersOf = () =>
        JSON.stringify(precompiledHeadersOf(store.get(codeStore)));
    let headers = headersOf();
    let headersTimer: ReturnType<typeof setTimeout> | undefined;
    store.sub(codeStore, () => {
        const now = headersOf();
        if (now === headers) return;
        headers = now;
        clearTimeout(headersTimer);
        headersTimer = setTimeout(scheduleWarmUp, HEADERS_SETTLE_MS);
    });
}

let warmUpScheduled = false;
// A compiler that failed to warm up is left for the next build to report.
let warmUpFailed = false;

/**
 * The first build in a page loads the in-browser compiler into its worker,
 * and V8 runs clang unoptimized at first: it took about twice as long as the
 * next. When the next build would use the browser, this does both in the
 * background, once the page has loaded, while it is visible and idle. It uses
 * the downloaded compiler only; a PCH the code needs and has never used is
 * downloaded only where the compiler itself would be.
 */
function scheduleWarmUp() {
    if (warmUpScheduled || warmUpFailed || !browserCompilerAvailable()) return;
    warmUpScheduled = true;
    whenIdle(() => {
        warmUpScheduled = false;
        warmUp().catch((error) =>
            console.warn("In-browser compiler warm-up failed:", error),
        );
    });
}

async function warmUp() {
    if (chooseTarget(get) !== "browser") return;
    // A build loads the compiler itself, and schedules this when it ends.
    if (store.get(buildingWithStore)) return;
    const ok = await warmBrowserCompiler(
        store.get(cppVersionStore),
        store.get(codeStore),
        canDownloadInBackground() && !isOffline(),
    );
    if (!ok) warmUpFailed = true;
}

/** After the load event and a delay, once the page is visible and idle. */
function whenIdle(callback: () => void) {
    const idle = () => {
        if (document.visibilityState !== "visible") {
            document.addEventListener("visibilitychange", idle, {
                once: true,
            });
            return;
        }
        // The page may be hidden again by the time the browser is idle.
        const run = () =>
            document.visibilityState === "visible" ? callback() : idle();
        // Safari has no requestIdleCallback.
        if (typeof requestIdleCallback === "function")
            requestIdleCallback(run, { timeout: 5_000 });
        else setTimeout(run, 0);
    };
    const wait = () => setTimeout(idle, WARM_UP_DELAY_MS);
    if (document.readyState === "complete") wait();
    else addEventListener("load", wait, { once: true });
}

// Set while a build waits for a foreground download; switching to auto mode
// lets that build go elsewhere instead of waiting.
let leaveDownload: (() => void) | undefined;

function suggestAutoWhileDownloading() {
    addAlert({
        title: i18next.t("editor:compiler.downloadingTitle"),
        description: i18next.t("editor:compiler.downloadingDescription"),
        action: {
            text: i18next.t("editor:compiler.switchToAuto"),
            onClick: () => {
                store.set(compilerModeStore, "auto");
                leaveDownload?.();
            },
        },
        duration: 10_000,
    });
}

/**
 * Resolves to null when the user left the download for auto mode or stopped
 * the build (`stop` resolves).
 */
async function buildInBrowser(
    code: string,
    cppVersion: string,
    stop: Promise<null>,
    offerAuto: boolean,
    waits: BuildWaits,
    fallbackFrom?: BuildTarget,
): Promise<BuildResult | null> {
    const compilerMissing = !(await isBrowserCompilerDownloaded());
    // The compiler, or only this standard's PCH.
    const downloading = await browserBuildDownloads(code, cppVersion);
    store.set(buildingWithStore, {
        target: "browser",
        downloading,
        fallbackFrom,
    });
    if (downloading) {
        if (compilerMissing && offerAuto) suggestAutoWhileDownloading();
        const left = new Promise<null>((resolve) => {
            leaveDownload = () => resolve(null);
        });
        // Stopping leaves the download running: the next build can use it.
        const downloadStarted = performance.now();
        const downloaded = await Promise.race([
            downloadForBrowserBuild(code, cppVersion),
            left,
            stop,
        ]);
        waits.downloadMs += elapsedSince(downloadStarted);
        leaveDownload = undefined;
        if (downloaded === null) return null;
        if (!downloaded)
            return failedBuild(i18next.t("editor:compiler.downloadFailed"));
        store.set(buildingWithStore, {
            target: "browser",
            downloading: false,
            fallbackFrom,
        });
    }
    return Promise.race([browserBuild(code, cppVersion), stop]);
}

async function buildWith(
    target: BuildTarget,
    code: string,
    cppVersion: string,
    stop: Promise<null>,
    offerAuto: boolean,
    waits: BuildWaits,
    fallbackFrom?: BuildTarget,
): Promise<BuildResult | null> {
    let result: BuildResult | null;
    if (privacyMode && (target === "server" || !browserCompilerAvailable())) {
        // Nothing may be sent, so the server is never used.
        result = failedBuild(i18next.t("editor:privacy.compileUnavailable"));
    } else if (target === "server" && isOffline()) {
        // Without this the build would wait for Turnstile until it times out.
        result = failedBuild(i18next.t("editor:compiler.offline"));
    } else if (target === "server") {
        const verifying = !store.get(verifyJwtStore);
        store.set(buildingWithStore, {
            target,
            downloading: false,
            verifying,
            fallbackFrom,
        });
        // null: stopped while verifying
        const verifyStarted = performance.now();
        const jwt = verifying ? await Promise.race([waitForJwt(), stop]) : true;
        if (verifying) waits.verifyMs += elapsedSince(verifyStarted);
        if (jwt === null) return null;
        if (verifying)
            store.set(buildingWithStore, {
                target,
                downloading: false,
                fallbackFrom,
            });
        result = !jwt
            ? failedBuild(i18next.t("editor:run.verificationFailed"))
            : // The request cannot be withdrawn; its answer is ignored.
              await Promise.race([serverBuild(code, cppVersion), stop]);
        if (result) setServerUnavailable(!!result.unavailable);
    } else {
        result = await buildInBrowser(
            code,
            cppVersion,
            stop,
            offerAuto,
            waits,
            fallbackFrom,
        );
    }
    return result && { ...result, target, fallbackFrom };
}

/**
 * Builds with the compiler the setting picks. Auto mode prefers a downloaded
 * in-browser compiler on a capable device, otherwise the server, and falls
 * back to the other one when the first cannot be used. `target` forces one
 * compiler for this build only.
 */
export async function build(
    code: string,
    cppVersion: string,
    target?: BuildTarget,
    trigger: BuildTrigger = "run",
): Promise<BuildResult> {
    const started = performance.now();
    const waits: BuildWaits = { verifyMs: 0, downloadMs: 0 };
    const result = await buildChoosing(code, cppVersion, waits, target);
    reportBuilt(result, {
        code,
        cppVersion,
        trigger,
        forced: !!target,
        durationMs: elapsedSince(started),
        waits,
    });
    return result;
}

async function buildChoosing(
    code: string,
    cppVersion: string,
    waits: BuildWaits,
    target?: BuildTarget,
): Promise<BuildResult> {
    let chosen = target;
    let stopped = false;
    let resolveStop!: (value: null) => void;
    const stop = new Promise<null>((resolve) => (resolveStop = resolve));
    const cancel = () => {
        stopped = true;
        cancelBrowserBuild();
        resolveStop(null);
    };
    cancelCurrent = cancel;
    const cancelled = (): BuildResult => ({
        ok: false,
        js_code: "",
        errors: [],
        cancelled: true,
        target: chosen,
    });
    try {
        if (browserCompilerAvailable()) await isBrowserCompilerDownloaded();
        for (;;) {
            if (stopped) return cancelled();
            chosen = target ?? chooseTarget(get);
            const offerAuto =
                !target &&
                !privacyMode &&
                effectiveCompilerMode() === "browser";
            let result = await buildWith(
                chosen,
                code,
                cppVersion,
                stop,
                offerAuto,
                waits,
            );
            if (stopped || result?.cancelled) return cancelled();
            // Left the download: now in auto mode, choose again.
            if (!result) continue;
            if (
                (result.unavailable || needsExceptions(result)) &&
                !target &&
                effectiveCompilerMode() === "auto"
            ) {
                const other = chosen === "server" ? "browser" : "server";
                if (other === "browser" || !store.get(serverUnavailableStore)) {
                    const failed = chosen;
                    chosen = other;
                    const fallback = await buildWith(
                        other,
                        code,
                        cppVersion,
                        stop,
                        false,
                        waits,
                        failed,
                    );
                    if (stopped || fallback?.cancelled) return cancelled();
                    if (fallback?.unavailable && result.unavailable)
                        // Neither works: show why for both.
                        result = {
                            ...fallback,
                            errors: [
                                ...labelErrors(result),
                                ...labelErrors(fallback),
                            ],
                            triedBoth: true,
                        };
                    // Otherwise keep a compile error over an unusable
                    // fallback; suggestOtherCompiler then still offers it.
                    else if (fallback && !fallback.unavailable)
                        result = { ...fallback, triedBoth: true };
                }
            }
            if (result.target === "server" && !result.unavailable)
                downloadInBackground();
            if ((result.durationMs ?? 0) > SLOW_BUILD_MS)
                suggestServerForSpeed();
            return result;
        }
    } catch (error) {
        // Callers show a failed result; a rejection would go unnoticed.
        console.error("Build failed unexpectedly:", error);
        return { ...failedBuild(String(error)), target: chosen };
    } finally {
        if (cancelCurrent === cancel) cancelCurrent = undefined;
        store.set(buildingWithStore, null);
        // Stopping a compile, or a compiler failure, discards the worker:
        // load it again for the next build.
        scheduleWarmUp();
    }
}

function outcomeOf(result: BuildResult): BuildOutcome {
    if (result.cancelled) return "cancelled";
    if (result.ok) return "success";
    return result.unavailable ? "unavailable" : "compile_error";
}

function reportBuilt(
    result: BuildResult,
    context: {
        code: string;
        cppVersion: string;
        trigger: BuildTrigger;
        forced: boolean;
        durationMs: number;
        waits: BuildWaits;
    },
) {
    const { code, cppVersion, waits } = context;
    const outcome = outcomeOf(result);
    const telemetry = result.telemetry ?? {};
    const browser = result.target === "browser";
    const errors = diagnostics(result.errors, "error");
    const warnings = diagnostics(result.warnings, "warning");
    const compileError = outcome === "compile_error";
    const compiled = browser && outcome !== "cancelled";
    track("code_built", {
        compiler: result.target ?? null,
        outcome,
        trigger: context.trigger,
        forced: context.forced,
        fallback_from: result.fallbackFrom ?? null,
        cpp_version: cppVersion,
        duration_ms: context.durationMs,
        compile_ms: telemetry.compileMs,
        request_ms: telemetry.requestMs,
        verify_ms: waits.verifyMs || undefined,
        download_ms: waits.downloadMs || undefined,
        pch_wait_ms: telemetry.pchWaitMs,
        cache: telemetry.cache ?? "none",
        cold: browser ? telemetry.cold : undefined,
        warmed: browser ? telemetry.warmed : undefined,
        used_pch: compiled ? !!result.usedPch : undefined,
        used_includes_pch: compiled ? !!result.usedIncludesPch : undefined,
        needs_exceptions: compiled ? needsExceptions(result) : undefined,
        code_lines: countLines(code),
        code_hash: codeHash(code, cppVersion),
        headers: includedHeaders(code),
        wasm_size_bytes: result.wasmSizeBytes,
        warning_count: warnings.count,
        error_count: compileError ? errors.count : 0,
        warnings: warnings.messages.length ? warnings.messages : undefined,
        // No match (a timeout, a link failure): the first message as it is.
        errors: compileError
            ? errors.messages.length
                ? errors.messages
                : result.errors
                      .filter(Boolean)
                      .slice(0, 1)
                      .map((text) => truncate(text, 200))
            : undefined,
        error:
            outcome === "unavailable"
                ? truncate(result.errors.filter(Boolean).join("\n"))
                : undefined,
    });
}

/** Prefixes each error with the compiler that reported it. */
function labelErrors(result: BuildResult) {
    const name = i18next.t(`editor:settings.compilerMode.${result.target}`);
    return result.errors.filter(Boolean).map((error) => `${name}: ${error}`);
}

let cancelCurrent: (() => void) | undefined;

/** Stops the build in progress; it resolves as cancelled. */
export function cancelBuild() {
    cancelCurrent?.();
}

let slowBuildReported = false;

function suggestServerForSpeed() {
    if (slowBuildReported || privacyMode) return;
    slowBuildReported = true;
    addAlert({
        title: i18next.t("editor:compiler.slowTitle"),
        description: i18next.t("editor:compiler.slowDescription"),
        action: {
            text: i18next.t("editor:compiler.use.server"),
            onClick: () => store.set(compilerModeStore, "server"),
        },
        duration: 15_000,
    });
}

/**
 * After a failed build, points to the compiler that may work. `retry` reruns
 * the build, on `target` only when given.
 */
export function suggestOtherCompiler(
    result: BuildResult,
    retry: (target?: BuildTarget) => void,
) {
    // Privacy mode has no other compiler to point to.
    if (
        privacyMode ||
        !browserCompilerAvailable() ||
        !result.target ||
        result.triedBoth
    )
        return;
    const t = i18next.t;
    if (!result.unavailable) {
        if (needsExceptions(result))
            addAlert({
                title: t("editor:compiler.clangFailedTitle"),
                description: t("editor:compiler.clangFailedDescription"),
                action: {
                    text: t("editor:compiler.retryOnServer"),
                    onClick: () => retry("server"),
                },
                duration: 10_000,
            });
        return;
    }
    const use = (mode: CompilerMode) => () => {
        store.set(compilerModeStore, mode);
        retry();
    };
    if (effectiveCompilerMode() === "auto") {
        // Auto mode skipped a server that failed a moment ago; it may be back.
        if (result.target === "browser")
            addAlert({
                title: t("editor:compiler.browserUnavailableTitle"),
                description: t("editor:compiler.serverSkippedDescription"),
                action: {
                    text: t("editor:compiler.retryOnServer"),
                    onClick: () => retry("server"),
                },
                duration: 10_000,
            });
        return;
    }
    const other: BuildTarget =
        result.target === "browser" ? "server" : "browser";
    store.set(alertDialogStore, {
        title: t(`editor:compiler.${result.target}UnavailableTitle`),
        description: t(
            `editor:compiler.${result.target}UnavailableDescription`,
        ),
        actions: [
            { text: t(`editor:compiler.use.${other}`), onClick: use(other) },
            {
                text: t("editor:compiler.use.auto"),
                onClick: use("auto"),
                autoFocus: true,
            },
        ],
    });
}
