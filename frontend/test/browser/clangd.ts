// The editor's language service on clangd end to end: a CodeMirror editor,
// the LSP client and clangd.worker.ts on what clangd downloads by itself.
import { EditorView } from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import {
    LSPClient,
    serverDiagnostics,
    signatureHelp,
    type Transport,
} from "@codemirror/lsp-client";
import { cpp } from "../../src/lib/cppLanguage";
import { CLANGD_ID } from "../../src/compiler/config";
import { getDefaultStore } from "jotai";
import {
    CLANGD_FILE,
    clangdBase,
    createTransfer,
    downloadPackages,
    toolchainBase,
} from "../../src/service/packages";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const URI = "file:///main.cpp";

async function waitFor<T>(get: () => T | undefined, ms = 60_000) {
    const end = Date.now() + ms;
    for (;;) {
        const value = get();
        if (value !== undefined) return value;
        if (Date.now() > end) throw Error("Timed out");
        await sleep(25);
    }
}

(window as any).clangd = async () => {
    const result: Record<string, unknown> = { clangdId: CLANGD_ID };
    if (!CLANGD_ID) throw Error("Built without clangd.wasm");
    const transfer = createTransfer();
    await downloadPackages(["clangd"], transfer);
    const stored: string[] = [];
    for (const name of await caches.keys())
        for (const request of await (await caches.open(name)).keys())
            stored.push(request.url.split("/").pop()!);
    result.download = {
        total: getDefaultStore().get(transfer.bytesStore).total,
        stored: stored.sort(),
    };
    const worker = new Worker(
        new URL("../../src/compiler/clangd.worker.ts", import.meta.url),
        { type: "module" },
    );
    const errors: string[] = [];
    worker.onerror = (e) => errors.push(e.message);
    const handlers = new Set<(m: string) => void>();
    const log: string[] = [];
    worker.onmessage = ({ data }) => {
        log.push(data);
        for (const h of handlers) h(data);
    };
    const transport: Transport = {
        send: (m) => worker.postMessage(m),
        subscribe: (h) => handlers.add(h),
        unsubscribe: (h) => handlers.delete(h),
    };
    const clangd = clangdBase() + CLANGD_FILE;
    let started = performance.now();
    const client = new LSPClient({
        rootUri: "file:///",
        initializationOptions: { base: toolchainBase(), std: "c++17", clangd },
        timeout: 60_000,
        extensions: [serverDiagnostics(), signatureHelp()],
    }).connect(transport);
    await client.initializing;
    result.initializeMs = Math.round(performance.now() - started);
    result.hoverProvider = !!client.serverCapabilities?.hoverProvider;

    const code = `#include <iostream>
#include <vector>
#include <string>
using namespace std;
int main() {
    vector<int> v;
    /* 中文 */ string s = 1;
    v.pu
}
`;
    const view = new EditorView({
        parent: document.getElementById("editor")!,
        state: EditorState.create({
            doc: code,
            extensions: [cpp(), client.plugin(URI, "cpp")],
        }),
    });
    const published = () => log.filter((m) => m.includes("publishDiagnostics"));
    const lastDiagnostics = () => {
        const doc = view.state.doc;
        const at = (p: { line: number; character: number }) =>
            doc.line(p.line + 1).from + p.character;
        return (
            JSON.parse(published().at(-1)!).params.diagnostics as any[]
        ).map((d) => ({
            line: d.range.start.line + 1,
            text: view.state.sliceDoc(at(d.range.start), at(d.range.end)),
            message: d.message.split("\n")[0],
        }));
    };
    started = performance.now();
    await waitFor(() => (published().length ? true : undefined));
    result.firstDiagnosticsMs = Math.round(performance.now() - started);
    result.diagnostics = lastDiagnostics();

    const before = published().length;
    started = performance.now();
    view.dispatch({
        changes: [
            {
                from: code.indexOf("string s = 1"),
                to: code.indexOf("string s = 1") + 12,
                insert: 'string s = "1"',
            },
            {
                from: code.indexOf("v.pu"),
                to: code.indexOf("v.pu") + 4,
                insert: "v.push_back(1);",
            },
        ],
    });
    await waitFor(() => (published().length > before ? true : undefined));
    result.afterFixMs = Math.round(performance.now() - started);
    result.afterFix = lastDiagnostics();

    const lines = view.state.doc.toString().split("\n");
    const vLine = lines.findIndex((l) => l.includes("v.push_back"));
    const timed = async (method: string, params: unknown) => {
        const t = performance.now();
        const value: any = await client.request(method, params);
        return { ms: Math.round(performance.now() - t), value };
    };
    client.sync();
    const member = await timed("textDocument/completion", {
        textDocument: { uri: URI },
        position: { line: vLine, character: 6 },
        context: { triggerKind: 2, triggerCharacter: "." },
    });
    const byRank = (items: any[]) =>
        [...items]
            .sort((a, b) => a.sortText.localeCompare(b.sortText))
            .map((i) => (i.filterText ?? i.label).trim());
    result.memberCompletion = {
        ms: member.ms,
        count: member.value.items.length,
        push_back: member.value.items.some((i: any) =>
            i.label.includes("push_back"),
        ),
        first: byRank(member.value.items).slice(0, 6),
    };
    const hover = await timed("textDocument/hover", {
        textDocument: { uri: URI },
        position: { line: vLine, character: 8 },
    });
    result.hover = {
        ms: hover.ms,
        text: String(hover.value?.contents?.value ?? "").slice(0, 80),
    };
    const definition = await timed("textDocument/definition", {
        textDocument: { uri: URI },
        position: { line: vLine, character: 4 },
    });
    result.definition = { ms: definition.ms, value: definition.value };
    const rename = await timed("textDocument/rename", {
        textDocument: { uri: URI },
        position: { line: vLine, character: 4 },
        newName: "values",
    });
    result.renameEdits =
        rename.value?.changes?.[URI]?.length ??
        rename.value?.documentChanges?.[0]?.edits?.length;

    // A completion request per keystroke, as the editor sends.
    const typeAt = view.state.doc.line(vLine + 1).to;
    const typed = " sor";
    const keystrokes: number[] = [];
    let last: any;
    for (let i = 0; i < typed.length; i++) {
        view.dispatch({
            changes: { from: typeAt + i, insert: typed[i] },
        });
        client.sync();
        const t = performance.now();
        last = await client.request("textDocument/completion", {
            textDocument: { uri: URI },
            position: { line: vLine, character: lines[vLine].length + i + 1 },
            context: { triggerKind: 1 },
        });
        keystrokes.push(Math.round(performance.now() - t));
    }
    const typedAt = performance.now();
    await waitFor(() =>
        published().at(-1)?.includes("'sor'") ? true : undefined,
    );
    result.typing = {
        keystrokeMs: keystrokes,
        diagnosticsAfterMs: Math.round(performance.now() - typedAt),
        first: byRank(last.items).slice(0, 6),
    };
    view.dispatch({
        changes: { from: typeAt, to: typeAt + typed.length },
    });
    // The first letter of a statement: cin and cout before char and const.
    view.dispatch({ changes: { from: typeAt, insert: " c" } });
    client.sync();
    const c: any = await client.request("textDocument/completion", {
        textDocument: { uri: URI },
        position: { line: vLine, character: lines[vLine].length + 2 },
        context: { triggerKind: 1 },
    });
    result.statementStart = byRank(c.items).slice(0, 6);
    view.dispatch({ changes: { from: typeAt, to: typeAt + 2 } });

    // C++98 has no list initialization: changing the standard re-checks.
    view.dispatch({
        changes: {
            from: 0,
            to: view.state.doc.length,
            insert: "#include <vector>\nint main() { std::vector<int> v{1, 2}; auto x = 1; }\n",
        },
    });
    const beforeStd = published().length;
    client.notification("cppHere/setCompileOptions", { std: "c++98" });
    await waitFor(() =>
        published().length > beforeStd && published().at(-1)!.includes("auto")
            ? true
            : undefined,
    );
    result.cxx98 = lastDiagnostics().map((d) => d.message);

    // No exceptions as the in-browser compiler builds; the server has them.
    view.dispatch({
        changes: {
            from: 0,
            to: view.state.doc.length,
            insert: "int main() { try { throw 1; } catch (...) {} }\n",
        },
    });
    await waitFor(() =>
        published().at(-1)!.includes("exceptions disabled") ? true : undefined,
    );
    result.noExceptions = lastDiagnostics().map((d) => d.message);
    const beforeExceptions = published().length;
    client.notification("cppHere/setCompileOptions", {
        std: "c++98",
        exceptions: true,
    });
    await waitFor(() =>
        published().length > beforeExceptions &&
        !published().at(-1)!.includes("exceptions disabled")
            ? true
            : undefined,
    );
    result.exceptions = lastDiagnostics().map((d) => d.message);

    // bits/stdc++.h: the first parse builds its preamble.
    view.dispatch({
        changes: {
            from: 0,
            to: view.state.doc.length,
            insert: "#include <bits/stdc++.h>\nint main() { int x = y; }\n",
        },
    });
    client.notification("cppHere/setCompileOptions", { std: "c++17" });
    started = performance.now();
    await waitFor(() =>
        published().at(-1)?.includes("undeclared identifier 'y'")
            ? true
            : undefined,
    );
    result.stdcxxMs = Math.round(performance.now() - started);
    result.workerErrors = errors;
    return result;
};
