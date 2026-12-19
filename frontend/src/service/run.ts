import { LOCAL_WORKER_MARKER } from "../compiler/config";
// `?worker&url` makes Vite bundle the worker; a bare new URL("….ts") inside
// super() is not recognized as one and would ship the TypeScript source.
import runtimeWorkerUrl from "../compiler/runtime.worker.ts?worker&url";
import {
    codeStore,
    codeWorkersStore,
    cppVersionStore,
    editorErrorStore,
    inputStore,
    panelDrawerStore,
    runStatusStore,
    testCasesStore,
} from "@/store/atom";
import {
    addOutputChunk,
    clearOutputBuffer,
    hasOutputChunks,
    outputStore,
    type OutputCase,
} from "@/store/outputStore";
import {
    DEFAULT_TIME_LIMIT_S,
    MAX_PARALLEL_RUNS,
    MEMORY_LIMIT_MIB,
    NO_TIME_LIMIT,
    OUTPUT_LIMIT_BYTES,
} from "@/config/runLimits";
import { timeLimitStore } from "@/store/configStore";
import i18next from "i18next";
import { addAlert } from "@/lib/alert";
import { getDefaultStore } from "jotai";
import { randomId } from "@/lib/utils";
import { judgedLines } from "@/lib/outputDiff";
import {
    build,
    cancelBuild,
    suggestOtherCompiler,
    type BuildTarget,
} from "./build";
import { reportRun } from "./statsReport";
import { track, truncate } from "@/lib/productEvents";

const defaultStore = getDefaultStore();

export type LimitKind = "time" | "output" | "memory";

type Verdict =
    | "accepted"
    | "wrong_answer"
    | "no_expected"
    | "runtime_error"
    | "time_limit"
    | "memory_limit"
    | "output_limit";

const LIMIT_VERDICT: Record<LimitKind, Verdict> = {
    time: "time_limit",
    memory: "memory_limit",
    output: "output_limit",
};

const MAX_RUNTIME_ERRORS = 3;

class RunReport {
    private readonly counts: Record<Verdict, number> = {
        accepted: 0,
        wrong_answer: 0,
        no_expected: 0,
        runtime_error: 0,
        time_limit: 0,
        memory_limit: 0,
        output_limit: 0,
    };
    private ended = 0;
    private readonly started = performance.now();
    private maxCaseMs = 0;
    private outputBytes = 0;
    private readonly runtimeErrors = new Set<string>();
    private sent = false;

    constructor(
        private readonly info: {
            mode: "single" | "all";
            compiler: BuildTarget | null;
            cppVersion: string;
            caseCount: number;
            inputBytes: number;
        },
    ) {}

    output(text: string) {
        this.outputBytes += text.length;
    }

    runtimeError(message: string) {
        if (this.runtimeErrors.size < MAX_RUNTIME_ERRORS)
            this.runtimeErrors.add(truncate(message.trim(), 200));
    }

    caseEnded(verdict: Verdict, caseStarted: number) {
        if (this.sent) return;
        this.counts[verdict]++;
        this.ended++;
        this.maxCaseMs = Math.max(
            this.maxCaseMs,
            Math.round(performance.now() - caseStarted),
        );
        if (this.ended >= this.info.caseCount) this.send();
    }

    send(beacon = false) {
        if (this.sent) return;
        this.sent = true;
        if (currentRun === this) currentRun = undefined;
        const { mode, compiler, cppVersion, caseCount, inputBytes } = this.info;
        track(
            "run_finished",
            {
                mode,
                compiler,
                cpp_version: cppVersion,
                case_count: caseCount,
                ...this.counts,
                stopped: caseCount - this.ended,
                all_accepted: this.counts.accepted === caseCount,
                duration_ms: Math.round(performance.now() - this.started),
                max_case_ms: this.maxCaseMs,
                time_limit_s: getTimeLimit(),
                input_bytes: inputBytes,
                output_bytes: this.outputBytes,
                runtime_errors: [...this.runtimeErrors],
            },
            { beacon },
        );
    }
}

let currentRun: RunReport | undefined;

function startRunReport(info: ConstructorParameters<typeof RunReport>[0]) {
    currentRun?.send();
    currentRun = new RunReport(info);
    return currentRun;
}

if (typeof window !== "undefined")
    window.addEventListener("pagehide", () => currentRun?.send(true));

export function stopRun() {
    defaultStore.get(codeWorkersStore).forEach((worker) => worker.terminate());
    defaultStore.set(runStatusStore, "idle");
    currentRun?.send();
}

interface RunOptions {
    onStdout?: (output: string) => void;
    onError?: (error: string) => void;
    onLimit?: (kind: LimitKind) => void;
    onInit?: () => void;
    onStderr?: (stderr: string) => void;
    onEvent?: (event: any) => void;
    onExit?: () => void;
    wasmModule: WebAssembly.Module;
}

export class CodeWorker extends (typeof Worker !== "undefined"
    ? Worker
    : (class {
          constructor() {}
          postMessage() {}
          addEventListener() {}
          removeEventListener() {}
      } as typeof Worker)) {
    running: boolean = false;
    timer: ReturnType<typeof setTimeout> | null = null;

    constructor({ js_code }: { js_code: string }) {
        const blobUrl = URL.createObjectURL(
            new Blob([js_code], { type: "application/javascript" }),
        );
        super(
            js_code === LOCAL_WORKER_MARKER ? runtimeWorkerUrl : blobUrl,
            js_code === LOCAL_WORKER_MARKER ? { type: "module" } : undefined,
        );
        try {
            defaultStore.set(codeWorkersStore, (prev) => [...prev, this]);
            this.running = true;
        } catch (error) {
            console.error("Failed to create CodeWorker:", error);
            throw error;
        } finally {
            URL.revokeObjectURL(blobUrl);
        }
    }

    terminate() {
        super.terminate();
        if (this.timer) {
            clearTimeout(this.timer);
            this.timer = null;
        }
        this.running = false;
        defaultStore.set(codeWorkersStore, (prev) =>
            prev.filter((w) => w !== this),
        );
    }
}

function getTimeLimit() {
    return Number(defaultStore.get(timeLimitStore)) || DEFAULT_TIME_LIMIT_S;
}

export async function runCode(
    js_code: string,
    inputData: string,
    {
        onStdout,
        onError,
        onLimit,
        onInit,
        onStderr = (err) => {
            console.error("Standard error occurred.", err);
        },
        onEvent,
        onExit,
        wasmModule,
    }: RunOptions,
) {
    if (typeof Worker === "undefined") {
        const errorMsg = i18next.t("editor:run.workersUnsupported");
        console.error(errorMsg);
        onError && onError(errorMsg);
        onExit && onExit();
        return;
    }
    try {
        const worker = new CodeWorker({ js_code });
        reportRun();
        const taskId = randomId();
        let receivedBytes = 0;
        // Set between a TLE and reporting it, see stopForLimit
        let draining = false;

        const stopForLimit = (kind: LimitKind) => {
            if (kind !== "time") {
                worker.terminate();
                onLimit && onLimit(kind);
                onExit && onExit();
                return;
            }
            // Output the worker posted before the time limit may still be
            // queued on this thread (busy rendering earlier output), and
            // terminate() discards it. Let it through first, then stop.
            draining = true;
            setTimeout(() => {
                draining = false;
                // Stopped by the user in the meantime
                if (!worker.running) return;
                worker.terminate();
                onLimit && onLimit(kind);
                onExit && onExit();
            }, 0);
        };

        const timeLimit = getTimeLimit();
        if (timeLimit !== NO_TIME_LIMIT) {
            worker.timer = setTimeout(
                () => stopForLimit("time"),
                timeLimit * 1000,
            );
        }

        worker.onerror = (event) => {
            if (!worker.running || draining) return;
            worker.terminate();
            // A worker that fails to load has no message.
            onError && onError(event.message || "Failed to start the program.");
            onExit && onExit();
        };
        worker.onmessage = (event) => {
            const { type, content } = event.data;
            if (!worker.running) return;
            // Past the time limit only output still counts: the TLE is
            // reported even if the program exits in the meantime
            if (draining && type !== "stdout" && type !== "stderr") return;
            onEvent && onEvent(event);
            switch (type) {
                case "stdout":
                case "stderr":
                    receivedBytes +=
                        event.data.byteLength ??
                        (js_code === LOCAL_WORKER_MARKER
                            ? new TextEncoder().encode(content).length
                            : content.length);
                    if (receivedBytes > OUTPUT_LIMIT_BYTES) {
                        // While draining the TLE is reported anyway
                        if (!draining) stopForLimit("output");
                        break;
                    }
                    if (type === "stdout") onStdout && onStdout(content);
                    else onStderr && onStderr(content);
                    break;
                case "limit":
                    stopForLimit(content);
                    break;
                case "error":
                    worker.terminate();
                    onError && onError(content);
                    onExit && onExit();

                    break;
                case "status":
                    switch (content) {
                        case "Running":
                            onInit && onInit();
                            break;
                        case "exit":
                            worker.terminate();
                            onExit && onExit();
                            break;
                        default:
                            console.warn(
                                "Unknown status from worker:",
                                content,
                            );
                    }
                    break;
                default:
                    console.warn("Unknown status from worker:", content);
            }
        };
        worker.postMessage({
            taskId: taskId,
            inputData: inputData,
            module_: wasmModule,
        });
    } catch (error) {
        console.error("Error during code execution:", error);
        onError && onError(String(error));
        onExit && onExit();
    }
}

const store = getDefaultStore();

const SINGLE_CASE_ID = "single";

interface ShowErrorOptions {
    testCaseId?: string;
    testCaseName?: string;
    replaceOutput?: boolean;
}

function markDiagnostics(text: string) {
    const regex = /:(\d+):(?:\d+:)?\s*(error|warning|fatal error):\s*(.*)/gi;
    const matches = [...text.matchAll(regex)];

    if (matches.length > 0) {
        const newErrors = matches.map((match) => {
            const line = parseInt(match[1], 10);
            const type = match[2].toLowerCase();
            const severity: "warning" | "error" = type.includes("warning")
                ? "warning"
                : "error";
            const msg = match[3];
            return { line, msg, severity };
        });

        store.set(editorErrorStore, (prev) => [...(prev || []), ...newErrors]);
    }
}

export function showError(err: string, options?: ShowErrorOptions) {
    markDiagnostics(err);

    const testCaseId = options?.testCaseId ?? SINGLE_CASE_ID;
    const prev = options?.replaceOutput ? [] : store.get(outputStore);
    // Not the store's entry: Run all adds a case before it prints anything.
    const hasOutput = !options?.replaceOutput && hasOutputChunks(testCaseId);
    addOutputChunk(testCaseId, {
        type: "error",
        content: (hasOutput ? "\n" : "") + err,
    });
    store.set(
        outputStore,
        upsertCase(prev, {
            type: "err",
            testCaseId,
            testCaseName: options?.testCaseName,
            status: options?.testCaseId ? "error" : undefined,
        }),
    );
}

/** The toast for a program that failed while it ran. */
function alertRuntimeError(testCaseName?: string) {
    addAlert({
        title: testCaseName
            ? i18next.t("editor:run.runtimeErrorIn", { testCaseName })
            : i18next.t("editor:run.runtimeErrorTitle"),
        description: i18next.t("editor:run.runtimeErrorDescription"),
        variant: "destructive",
    });
}

function showLimit(
    kind: LimitKind,
    options?: Pick<ShowErrorOptions, "testCaseId" | "testCaseName">,
    notify = true,
) {
    const title = i18next.t(`editor:limit.${kind}.title`);
    const description = i18next.t(`editor:limit.${kind}.description`, {
        seconds: getTimeLimit(),
        size:
            kind === "memory"
                ? MEMORY_LIMIT_MIB
                : OUTPUT_LIMIT_BYTES / 1024 / 1024,
    });
    showError(`${title}: ${description}`, options);
    // Run all alerts once; the test case panel shows each case.
    if (notify)
        addAlert({
            title: options?.testCaseName
                ? `${title} (${options.testCaseName})`
                : title,
            description,
            variant: "destructive",
        });
}

type RunSingleOptions = { code?: string; input?: string; target?: BuildTarget };

/** Builds and runs the code with the current input. Never fails silently. */
export async function handleRun(options: RunSingleOptions = {}) {
    try {
        await runSingle(options);
    } catch (error) {
        reportUnexpected(error);
    }
}

/** Builds once and runs every test case. Never fails silently. */
export async function handleRunAll(
    options: { target?: BuildTarget; caseIds?: string[] } = {},
) {
    try {
        await runAll(options);
    } catch (error) {
        reportUnexpected(error);
    }
}

function reportUnexpected(error: unknown) {
    console.error("Run failed unexpectedly:", error);
    currentRun?.send();
    defaultStore.get(codeWorkersStore).forEach((worker) => worker.terminate());
    store.set(runStatusStore, "idle");
    showError(String(error));
    addAlert({
        title: i18next.t("editor:run.unexpectedErrorTitle"),
        description: i18next.t("editor:run.unexpectedErrorDescription"),
        variant: "destructive",
    });
}

// Bumped by every run and by stopBuild: a run whose build finishes after
// that must not go on to execute.
let runGeneration = 0;

/** Stops the build in progress. Running programs stop with their workers. */
export function stopBuild() {
    if (store.get(runStatusStore) !== "building") return;
    runGeneration++;
    cancelBuild();
    store.set(runStatusStore, "idle");
}

/** Whether the build was stopped; the run then ends quietly. */
function buildStopped(generation: number, cancelled?: boolean) {
    if (generation === runGeneration && !cancelled) return false;
    if (generation === runGeneration) store.set(runStatusStore, "idle");
    return true;
}

/**
 * Retries a failed build from an alert, unless a run has started since: that
 * one already builds the current code.
 */
function retryWhenIdle(run: () => Promise<void>) {
    if (store.get(runStatusStore) === "idle") {
        void run();
        return;
    }
    addAlert({
        title: i18next.t("editor:compiler.retryBusyTitle"),
        description: i18next.t("editor:compiler.retryBusyDescription"),
    });
}

function buildErrorText(errors: string[]) {
    return (
        errors.filter(Boolean).join("\n") ||
        i18next.t("editor:run.unknownBuildError")
    );
}

async function runSingle({ code, input, target }: RunSingleOptions) {
    code = code ?? store.get(codeStore);
    input = input ?? store.get(inputStore);
    const cppVersion = store.get(cppVersionStore);
    console.log(`Running code with C++ version: ${cppVersion}`);

    const generation = ++runGeneration;
    store.set(runStatusStore, "building");
    store.set(editorErrorStore, []);
    store.set(outputStore, []);
    await clearOutputBuffer();
    window.innerWidth < 768 && store.set(panelDrawerStore, "output");

    // Stopped before the build began
    if (generation !== runGeneration) return;
    const response = await build(code, cppVersion, target, "run");
    if (buildStopped(generation, response.cancelled)) return;

    if (!response.ok || !response.js_code || !response.wasmModule) {
        showError(
            i18next.t("editor:run.buildFailedOutput") +
                "\n" +
                buildErrorText(response.errors),
            { replaceOutput: true },
        );
        store.set(runStatusStore, "idle");
        suggestOtherCompiler(response, (target) =>
            retryWhenIdle(() => handleRun({ input, target })),
        );
        return;
    }

    markDiagnostics(response.warnings?.join("\n") ?? "");

    const report = startRunReport({
        mode: "single",
        compiler: response.target ?? null,
        cppVersion,
        caseCount: 1,
        inputBytes: input.length,
    });
    const caseStarted = performance.now();
    let verdict: Verdict = "no_expected";

    const addSingleOutput = (type: "stdout" | "stderr", content: string) => {
        report.output(content);
        addOutputChunk(SINGLE_CASE_ID, { type, content });
        if (store.get(outputStore).length === 0) {
            store.set(outputStore, [{ testCaseId: SINGLE_CASE_ID }]);
        }
    };

    runCode(response.js_code, input, {
        wasmModule: response.wasmModule,
        onStdout: (output) => addSingleOutput("stdout", output),
        onStderr: (output) => addSingleOutput("stderr", output),
        onError(error) {
            verdict = "runtime_error";
            report.runtimeError(error);
            showError(error);
            alertRuntimeError();
        },
        onLimit(kind) {
            verdict = LIMIT_VERDICT[kind];
            showLimit(kind);
        },
        onExit() {
            report.caseEnded(verdict, caseStarted);
            store.set(runStatusStore, "idle");
        },
    });
    store.set(runStatusStore, "running");
}

function upsertCase(prev: OutputCase[], item: OutputCase): OutputCase[] {
    const existingIdx = prev.findIndex((o) => o.testCaseId === item.testCaseId);
    if (existingIdx !== -1) {
        const existing = prev[existingIdx];
        const merged: OutputCase = {
            ...existing,
            type: item.type ?? existing.type,
            testCaseName: item.testCaseName ?? existing.testCaseName,
            status: item.status ?? existing.status,
            expectedOutput: item.expectedOutput ?? existing.expectedOutput,
        };
        return [
            ...prev.slice(0, existingIdx),
            merged,
            ...prev.slice(existingIdx + 1),
        ];
    }

    const orderedIds = store.get(testCasesStore).map((tc) => tc.id);

    const insertIdx = orderedIds.indexOf(item.testCaseId);
    let pos = prev.length;
    for (let i = prev.length - 1; i >= 0; i--) {
        const idx = orderedIds.indexOf(prev[i].testCaseId);
        if (idx <= insertIdx) {
            pos = i + 1;
            break;
        }
        pos = i;
    }
    return [...prev.slice(0, pos), item, ...prev.slice(pos)];
}

async function runAll({
    target,
    caseIds,
}: {
    target?: BuildTarget;
    caseIds?: string[];
}) {
    const testCases = store
        .get(testCasesStore)
        .filter((testCase) => !caseIds || caseIds.includes(testCase.id));
    const code = store.get(codeStore);
    const cppVersion = store.get(cppVersionStore);
    console.log(`Running code with C++ version: ${cppVersion}`);

    // let exitCount = 0;

    if (testCases.length === 0) {
        addAlert({
            title: i18next.t("editor:run.noTestCasesTitle"),
            description: i18next.t("editor:run.noTestCasesDescription"),
            variant: "destructive",
        });
        return;
    }
    const generation = ++runGeneration;
    store.set(runStatusStore, "building");
    store.set(editorErrorStore, []);
    store.set(outputStore, []);
    await clearOutputBuffer();
    window.innerWidth < 768 && store.set(panelDrawerStore, "output");

    // Stopped before the build began
    if (generation !== runGeneration) return;
    const response = await build(code, cppVersion, target, "run_all");
    if (buildStopped(generation, response.cancelled)) return;
    if (!response.ok || !response.js_code || !response.wasmModule) {
        showError(
            i18next.t("editor:run.buildFailedOutput") +
                "\n" +
                buildErrorText(response.errors),
            { replaceOutput: true },
        );
        store.set(runStatusStore, "idle");
        suggestOtherCompiler(response, (target) =>
            retryWhenIdle(() => handleRunAll({ target, caseIds })),
        );
        return;
    }

    markDiagnostics(response.warnings?.join("\n") ?? "");

    const report = startRunReport({
        mode: "all",
        compiler: response.target ?? null,
        cppVersion,
        caseCount: testCases.length,
        inputBytes: testCases.reduce(
            (sum, testCase) => sum + testCase.input.length,
            0,
        ),
    });

    const wasmModule = response.wasmModule;

    // exitCount = 0;

    // A case's time limit starts with its worker, so waiting here does not
    // count towards it.
    const queue = [...testCases];
    store.set(outputStore, (prev) =>
        queue.reduce(
            (cases, testCase) =>
                upsertCase(cases, {
                    testCaseId: testCase.id,
                    testCaseName: testCase.name,
                    expectedOutput: testCase.expectedOutput,
                    status: "queued",
                }),
            prev,
        ),
    );
    let limitAlerted = false;
    const startNext = () => {
        const testCase = queue.shift();
        if (!testCase) return;
        let collected = "";
        let failed = false;
        let verdict: Verdict = "no_expected";
        const caseStarted = performance.now();
        const caseInfo = {
            testCaseId: testCase.id,
            testCaseName: testCase.name,
            expectedOutput: testCase.expectedOutput,
        };
        store.set(outputStore, (prev) =>
            upsertCase(prev, { ...caseInfo, status: "running" }),
        );
        const addCaseOutput = (type: "stdout" | "stderr", content: string) => {
            addOutputChunk(testCase.id, { type, content });
            if (
                !store
                    .get(outputStore)
                    .some((o) => o.testCaseId === testCase.id)
            ) {
                store.set(outputStore, (prev) =>
                    upsertCase(prev, { ...caseInfo, status: "running" }),
                );
            }
        };
        runCode(response.js_code, testCase.input, {
            wasmModule: wasmModule,
            onStdout(output) {
                collected += output;
                report.output(output);
                addCaseOutput("stdout", output);
            },
            onStderr(output) {
                report.output(output);
                addCaseOutput("stderr", output);
            },
            onError(error) {
                failed = true;
                verdict = "runtime_error";
                report.runtimeError(error);
                showError(error, caseInfo);
                alertRuntimeError(testCase.name);
            },
            onLimit(kind) {
                failed = true;
                verdict = LIMIT_VERDICT[kind];
                showLimit(kind, caseInfo, !limitAlerted);
                limitAlerted = true;
            },
            onExit() {
                if (!failed) {
                    let status: "finished" | "ac" | "wa" = "finished";
                    if (testCase.expectedOutput) {
                        status = outputMatches(
                            collected,
                            testCase.expectedOutput,
                        )
                            ? "ac"
                            : "wa";
                    }
                    store.set(outputStore, (prev) =>
                        upsertCase(prev, { ...caseInfo, status }),
                    );
                    verdict =
                        status === "ac"
                            ? "accepted"
                            : status === "wa"
                              ? "wrong_answer"
                              : "no_expected";
                }
                report.caseEnded(verdict, caseStarted);
                // Not after the user stopped the run or started another one
                if (
                    generation === runGeneration &&
                    store.get(runStatusStore) !== "idle"
                )
                    startNext();
                if (defaultStore.get(codeWorkersStore).length === 0) {
                    store.set(runStatusStore, "idle");
                }
            },
        });
    };
    const cores = navigator.hardwareConcurrency || 2;
    const parallel = Math.max(1, Math.min(MAX_PARALLEL_RUNS, cores - 1));
    for (let i = 0; i < parallel; i++) startNext();
    store.set(runStatusStore, "running");
}

/**
 * Whether a program's output is the expected one, ignoring whitespace at the
 * end of each line and around the whole output (blank lines, CRLF), as most
 * judges do: `cout << x << " "` leaves a space before every newline.
 */
export function outputMatches(output: string, expected: string) {
    const a = judgedLines(output);
    const b = judgedLines(expected);
    return a.length === b.length && a.every((line, i) => line === b[i]);
}
