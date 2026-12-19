import { WASI, File, OpenFile, ConsoleStdout } from "@bjorn3/browser_wasi_shim";
import { OUTPUT_LIMIT_BYTES } from "../config/runLimits";
const scope = globalThis as unknown as {
    onmessage: ((event: MessageEvent) => void) | null;
    postMessage: (data: unknown) => void;
};
class OutputLimit extends Error {}
class MemoryLimit extends Error {}
// Line by line up to this much, so a timed-out program shows all it printed;
// then in batches, since a message per line lagged the page.
const LINE_BY_LINE_BYTES = 256 * 1024;
const FLUSH_BYTES = 64 * 1024;
const FLUSH_INTERVAL_MS = 50;
let started = false;
scope.onmessage = async ({ data }) => {
    if (started) return;
    started = true;
    let total = 0;
    const decoders = { stdout: new TextDecoder(), stderr: new TextDecoder() };
    let pending = "";
    let pendingType: "stdout" | "stderr" = "stdout";
    let pendingBytes = 0;
    let first = true;
    let lastFlush = -Infinity;
    const flushPending = () => {
        if (pending) {
            scope.postMessage({
                type: pendingType,
                content: pending,
                byteLength: pendingBytes,
            });
            // Only a flush that sends something starts a new interval
            lastFlush = performance.now();
        }
        pending = "";
        pendingBytes = 0;
    };
    const emit = (type: "stdout" | "stderr", bytes: Uint8Array) => {
        if (total + bytes.length > OUTPUT_LIMIT_BYTES) {
            flushPending();
            scope.postMessage({ type: "limit", content: "output" });
            throw new OutputLimit();
        }
        if (!bytes.length) return;
        total += bytes.length;
        // Decided before the switch flush below, which restarts the interval
        const due = performance.now() - lastFlush >= FLUSH_INTERVAL_MS;
        if (type !== pendingType) flushPending();
        pendingType = type;
        pending += decoders[type].decode(bytes, { stream: true });
        pendingBytes += bytes.length;
        // Bound the message queue when user code emits one character at a time.
        if (
            total <= LINE_BY_LINE_BYTES
                ? first || pending.includes("\n") || pendingBytes >= 16 * 1024
                : due || pendingBytes >= FLUSH_BYTES
        ) {
            first = false;
            flushPending();
        }
    };
    const flush = () => {
        flushPending();
        for (const type of ["stdout", "stderr"] as const) {
            const content = decoders[type].decode();
            if (content) scope.postMessage({ type, content, byteLength: 0 });
        }
    };
    try {
        const fds = [
            new OpenFile(new File(new TextEncoder().encode(data.inputData))),
            new ConsoleStdout((b) => emit("stdout", b)),
            new ConsoleStdout((b) => emit("stderr", b)),
        ];
        const wasi = new WASI(["main"], [], fds);
        const instance = await WebAssembly.instantiate(
            data.module_ as WebAssembly.Module,
            {
                wasi_snapshot_preview1: wasi.wasiImport,
                env: {
                    memory_limit: () => {
                        throw new MemoryLimit();
                    },
                },
            },
        );
        scope.postMessage({ type: "status", content: "Running" });
        const code = wasi.start(instance as Parameters<WASI["start"]>[0]);
        flush();
        if (code !== 0)
            scope.postMessage({
                type: "error",
                content: `Program exited with status ${code}`,
            });
        else scope.postMessage({ type: "status", content: "exit" });
    } catch (error) {
        if (error instanceof OutputLimit) return;
        if (error instanceof MemoryLimit) {
            flush();
            scope.postMessage({ type: "limit", content: "memory" });
            return;
        }
        flush();
        scope.postMessage({ type: "error", content: String(error) });
    }
};
