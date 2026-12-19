// The editor's language server: clangd built for WASI (../../../clangd-wasm/),
// speaking LSP to @codemirror/lsp-client over postMessage. Single-threaded
// (-sync), one call per message: no SharedArrayBuffer or cross-origin isolation.
import {
    ConsoleStdout,
    Directory,
    File,
    OpenFile,
    PreopenDirectory,
    WASI,
} from "@bjorn3/browser_wasi_shim";
import { rankCompletions } from "./clangdRanking";
import { COMPILE_FLAGS } from "./config";
import { fetchToolchainFile, type DownloadProgress } from "./toolchainCache";

const scope = globalThis as unknown as {
    onmessage: ((event: MessageEvent<string>) => void) | null;
    postMessage: (data: string) => void;
};

type Id = number | string;
interface Message {
    jsonrpc: "2.0";
    id?: Id;
    method?: string;
    params?: any;
}

interface Exports {
    memory: WebAssembly.Memory;
    clangd_start(): number;
    clangd_alloc(size: number): number;
    clangd_handle(ptr: number, size: number): number;
}

const FILE = "/main.cpp";
const ARGS = [
    "clangd",
    "-sync",
    "-background-index=0",
    "-pch-storage=memory",
    "-clang-tidy=0",
    // clangd's own top 100 for `c` is mostly C macros (CHAR_BIT): take more
    // and let clangdRanking.ts choose.
    "--limit-results=500",
    "--completion-style=bundled",
    "--resource-dir=/usr",
    "--log=error",
];

// Contest code includes what it likes: no include warnings or insertions.
const CONFIG = `Diagnostics:
  UnusedIncludes: None
  MissingIncludes: None
Completion:
  HeaderInsertion: Never
`;

interface CompileOptions {
    std: string;
    exceptions?: boolean;
}

/** A build's flags (compile.worker.ts); the server's also allow exceptions. */
const flags = ({ std, exceptions }: CompileOptions) => [
    "-xc++",
    `-std=${std}`,
    "-isystem",
    "/inc",
    ...COMPILE_FLAGS.map((flag) =>
        exceptions && flag === "-fno-exceptions" ? "-fexceptions" : flag,
    ),
];

// Messages wait here, so a request cancelled meanwhile is not run.
const queue: Message[] = [];
let clangd: Exports | undefined;
let loading = false;
let pumpScheduled = false;

const post = (message: Message) => scope.postMessage(JSON.stringify(message));

// Completion requests in flight, whose answers are re-ranked.
const completions = new Set<Id>();
const MAX_ITEMS = 150;

// Diagnostics cost 35-85 ms a keystroke, which completion would wait for: a
// change just before a request asks for none (wantDiagnostics), and after
// DIAGNOSTICS_DELAY idle an empty change asks for them.
const DIAGNOSTICS_DELAY = 250;
let document: { uri: string; version: number } | undefined;
let diagnosticsOwed = false;
let diagnosticsTimer: ReturnType<typeof setTimeout> | undefined;

function flushDiagnostics() {
    diagnosticsTimer = undefined;
    if (!clangd || !document || !diagnosticsOwed || queue.length) return;
    diagnosticsOwed = false;
    handle(clangd, {
        jsonrpc: "2.0",
        method: "textDocument/didChange",
        params: {
            textDocument: document,
            contentChanges: [],
            wantDiagnostics: true,
        },
    });
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** /usr/include/c++/v1/string:1001:71 -> <string>:1001, /main.cpp -> line N. */
export function shortenPaths(message: string): string {
    return message
        .replace(
            /\/(?:usr\/include\/(?:c\+\+\/v1\/|wasm32-wasip1\/)?|inc\/)([^\s:]+):(\d+):\d+:/g,
            "<$1>:$2:",
        )
        .replace(new RegExp(`${FILE}:(\\d+):\\d+:`, "g"), "line $1:");
}

/** One message into clangd; posts what clangd sends back. */
function handle(exports: Exports, message: Message) {
    const bytes = encoder.encode(JSON.stringify(message));
    const ptr = exports.clangd_alloc(bytes.length);
    new Uint8Array(exports.memory.buffer, ptr, bytes.length).set(bytes);
    const out = exports.clangd_handle(ptr, bytes.length);
    if (!out) return;
    const memory = new Uint8Array(exports.memory.buffer);
    const end = memory.indexOf(0, out);
    for (const line of decoder.decode(memory.subarray(out, end)).split("\n")) {
        if (!line) continue;
        if (line.includes('"textDocument/publishDiagnostics"')) {
            const notification = JSON.parse(line) as Message;
            for (const diagnostic of notification.params.diagnostics)
                diagnostic.message = shortenPaths(diagnostic.message);
            scope.postMessage(JSON.stringify(notification));
            continue;
        }
        if (completions.size) {
            const reply = JSON.parse(line) as Message & { result?: any };
            if (reply.id !== undefined && completions.delete(reply.id)) {
                const items = Array.isArray(reply.result)
                    ? reply.result
                    : reply.result?.items;
                if (items) {
                    rankCompletions(items);
                    if (items.length > MAX_ITEMS) {
                        // The rest come back as the user types on.
                        items.length = MAX_ITEMS;
                        if (!Array.isArray(reply.result))
                            reply.result.isIncomplete = true;
                    }
                    scope.postMessage(JSON.stringify(reply));
                    continue;
                }
            }
        }
        scope.postMessage(line);
    }
}

function pump() {
    pumpScheduled = false;
    if (!clangd) return;
    while (queue.length) {
        const message = queue.shift()!;
        if (message.method === "$/cancelRequest") continue;
        const cancelled =
            message.id !== undefined &&
            message.method &&
            queue.some(
                (m) =>
                    m.method === "$/cancelRequest" &&
                    m.params?.id === message.id,
            );
        if (cancelled) {
            post({
                jsonrpc: "2.0",
                id: message.id,
                error: { code: -32800, message: "Request cancelled" } as any,
            } as Message);
            continue;
        }
        if (message.method === "textDocument/completion")
            completions.add(message.id!);
        if (
            message.method === "textDocument/didOpen" ||
            message.method === "textDocument/didChange"
        ) {
            const { uri, version } = message.params.textDocument;
            document = { uri, version };
            if (message.method === "textDocument/didChange") {
                const wanted = queue[0]?.id === undefined;
                message.params.wantDiagnostics = wanted;
                diagnosticsOwed = !wanted;
            }
        }
        // A trap is thrown out of the worker; languageService.ts then stops it.
        handle(clangd, message);
        // Queue what arrived during a long call, so cancellations are seen.
        if (queue.length) {
            schedulePump();
            return;
        }
    }
    if (diagnosticsOwed && diagnosticsTimer === undefined)
        diagnosticsTimer = setTimeout(flushDiagnostics, DIAGNOSTICS_DELAY);
}

function schedulePump() {
    if (pumpScheduled) return;
    pumpScheduled = true;
    setTimeout(pump, 0);
}

async function gunzip(
    url: string,
    onProgress?: DownloadProgress,
): Promise<Response> {
    const response = await fetchToolchainFile(url, onProgress);
    return new Response(
        response.body!.pipeThrough(new DecompressionStream("gzip")),
    );
}

/** A tar archive as browser_wasi_shim's directory tree. */
function untar(bytes: Uint8Array): Map<string, File | Directory> {
    const root = new Map<string, File | Directory>();
    const field = (offset: number, length: number) =>
        decoder
            .decode(bytes.subarray(offset, offset + length))
            .replace(/\0.*$/s, "");
    let offset = 0;
    while (offset + 512 <= bytes.length) {
        const name = field(offset, 100);
        if (!name) break;
        const prefix = field(offset + 345, 155);
        const size = parseInt(field(offset + 124, 12).trim() || "0", 8);
        const type = String.fromCharCode(bytes[offset + 156] || 48);
        const parts = (prefix ? prefix + "/" + name : name)
            .split("/")
            .filter((part) => part && part !== ".");
        let dir = root;
        const dirs = type === "5" ? parts.length : parts.length - 1;
        for (let i = 0; i < dirs; i++) {
            let next = dir.get(parts[i]);
            if (!(next instanceof Directory)) {
                next = new Directory(new Map());
                dir.set(parts[i], next);
            }
            dir = next.contents as Map<string, File | Directory>;
        }
        if (type === "0" || type === "\0")
            dir.set(
                parts.at(-1)!,
                new File(bytes.subarray(offset + 512, offset + 512 + size), {
                    readonly: true,
                }),
            );
        offset += 512 + Math.ceil(size / 512) * 512;
    }
    return root;
}

/** Posts cppHere/progress while clangd.wasm downloads, at most every 100 ms. */
function reportDownload(): DownloadProgress {
    let last = 0;
    return (loaded, total) => {
        const done = total > 0 && loaded >= total;
        const now = performance.now();
        if (!done && loaded > 0 && now - last < 100) return;
        last = now;
        post({
            jsonrpc: "2.0",
            method: "cppHere/progress",
            params: { loaded, total },
        });
    };
}

async function load(base: string, url: string): Promise<Exports> {
    const [module, resources, header] = await Promise.all([
        gunzip(url, reportDownload()).then((r) =>
            WebAssembly.compileStreaming(
                new Response(r.body, {
                    headers: { "Content-Type": "application/wasm" },
                }),
            ),
        ),
        gunzip(base + "llvm-resources.tar.gz.bin").then((r) => r.arrayBuffer()),
        fetchToolchainFile(base + "stdcxx.h").then((r) => r.arrayBuffer()),
    ]);
    const root = new Map<string, File | Directory>([
        [".clangd", new File(encoder.encode(CONFIG), { readonly: true })],
        ["usr", new Directory(untar(new Uint8Array(resources)))],
        [
            "inc",
            new Directory([
                ["bits", new Directory([["stdc++.h", new File(header)]])],
            ]),
        ],
    ]);
    const log = ConsoleStdout.lineBuffered((line) => {
        // Printed for every request: WASI has no working directory to set.
        if (!line.includes("failed to set CWD")) console.debug(line);
    });
    const wasi = new WASI(
        ARGS,
        [],
        [new OpenFile(new File([])), log, log, new PreopenDirectory("/", root)],
    );
    const instance = await WebAssembly.instantiate(module, {
        wasi_snapshot_preview1: wasi.wasiImport,
    });
    wasi.initialize(instance as any);
    const exports = instance.exports as unknown as Exports;
    if (exports.clangd_start() !== 0) throw new Error("clangd did not start");
    return exports;
}

function startLoading(base: string, url: string) {
    if (loading) return;
    loading = true;
    load(base, url).then(
        (exports) => {
            clangd = exports;
            post({ jsonrpc: "2.0", method: "cppHere/loaded" });
            schedulePump();
        },
        (error) => {
            // Thrown out of the worker, like a trap.
            setTimeout(() => {
                throw error;
            });
        },
    );
}

scope.onmessage = ({ data }) => {
    const message = JSON.parse(data) as Message;
    if (message.method === "cppHere/load") {
        startLoading(message.params.base, message.params.clangd);
        return;
    }
    // Typing goes on: diagnostics wait until it stops.
    if (diagnosticsTimer !== undefined) {
        clearTimeout(diagnosticsTimer);
        diagnosticsTimer = undefined;
    }
    if (message.method === "cppHere/setCompileOptions") {
        // The file's compile command, which replaces the fallback flags.
        queue.push({
            jsonrpc: "2.0",
            method: "workspace/didChangeConfiguration",
            params: {
                settings: {
                    compilationDatabaseChanges: {
                        [FILE]: {
                            workingDirectory: "/",
                            compilationCommand: [
                                "clang++",
                                ...flags(message.params),
                                FILE,
                            ],
                        },
                    },
                },
            },
        });
    } else if (message.method === "initialize") {
        const {
            base,
            clangd: url,
            ...options
        } = message.params.initializationOptions ?? {};
        message.params.initializationOptions = {
            fallbackFlags: flags(options),
        };
        queue.push(message);
        if (url) startLoading(base, url);
    } else {
        queue.push(message);
    }
    schedulePump();
};
