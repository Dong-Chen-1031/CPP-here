// LSP scenario shared by the Node and browser harnesses. `ex` is the
// instance's exports after _initialize() and clangd_start().
export function runScenario(ex, scenario, log) {
    const enc = new TextEncoder();
    const dec = new TextDecoder();
    let nextId = 1;

    function send(msg) {
        const bytes = enc.encode(JSON.stringify({ jsonrpc: "2.0", ...msg }));
        const ptr = ex.clangd_alloc(bytes.length);
        new Uint8Array(ex.memory.buffer, ptr, bytes.length).set(bytes);
        const t = performance.now();
        const out = ex.clangd_handle(ptr, bytes.length);
        const ms = performance.now() - t;
        if (out === 0) return { ms, messages: [] };
        const mem = new Uint8Array(ex.memory.buffer);
        let end = out;
        while (mem[end] !== 0) end++;
        const text = dec.decode(mem.subarray(out, end));
        const messages = text
            .split("\n")
            .filter(Boolean)
            .map((l) => JSON.parse(l));
        return { ms, messages };
    }
    const request = (method, params) => send({ id: nextId++, method, params });
    const notify = (method, params) => send({ method, params });

    const uri = "file:///work/main.cpp";
    const memMB = () => (ex.memory.buffer.byteLength / 2 ** 20).toFixed(0);
    const report = (label, r, summary) =>
        log(
            `${label.padEnd(28)} ${r.ms.toFixed(0).padStart(6)} ms  heap ${memMB()} MB  ${summary ?? ""}`,
        );
    const diagsOf = (r) =>
        r.messages
            .filter((m) => m.method === "textDocument/publishDiagnostics")
            .flatMap((m) => m.params.diagnostics);
    const resultOf = (r) => r.messages.find((m) => "result" in m || "error" in m);


    let r = request("initialize", {
        processId: null,
        rootUri: "file:///work",
        capabilities: {
            textDocument: {
                completion: { completionItem: { snippetSupport: true } },
                publishDiagnostics: { relatedInformation: true },
                hover: { contentFormat: ["markdown", "plaintext"] },
            },
        },
        initializationOptions: {
            fallbackFlags: [
                "-xc++",
                "-std=c++17",
                "-isystem",
                "/work/inc",
                "-fno-exceptions",
                "-D_WASI_EMULATED_PROCESS_CLOCKS",
            ],
        },
    });
    report("initialize", r, resultOf(r)?.result?.serverInfo?.version);
    notify("initialized", {});

    const sources = {
        basic: `#include <iostream>
    #include <vector>
    #include <string>
    #include <map>
    #include <algorithm>
    using namespace std;

    int main() {
        vector<int> v = {3, 1, 2};
        sort(v.begin(), v.end());
        string s = "hello";
        int x = s;
        undeclared(1);
        map<string, int> m;
        m["a"] = 1
        cout << v[0] << endl;
    }
    `,
        bits: `#include <bits/stdc++.h>
    using namespace std;

    int main() {
        vector<int> v = {3, 1, 2};
        sort(v.begin(), v.end());
        string s = "hello";
        int x = s;
        undeclared(1);
        cout << v[0] << endl;
    }
    `,
    };
    // Template lines were indented with the function body.
    let text = sources[scenario].replace(/^    /gm, "");
    let version = 1;
    r = notify("textDocument/didOpen", {
        textDocument: { uri, languageId: "cpp", version, text },
    });
    let d = diagsOf(r);
    report(
        "didOpen (preamble + AST)",
        r,
        `${d.length} diags: ${d.map((x) => `${x.range.start.line + 1}:${x.range.start.character + 1} ${x.message.split("\n")[0]}`).join(" | ")}`,
    );

    text = text.replace("int x = s;", "int x = s.size();");
    r = notify("textDocument/didChange", {
        textDocument: { uri, version: ++version },
        contentChanges: [{ text }],
    });
    d = diagsOf(r);
    report("didChange (body edit)", r, `${d.length} diags`);

    const lines = text.split("\n");
    const line = lines.findIndex((l) => l.includes("s.size()"));
    const character = lines[line].indexOf("s.size()") + 2;
    for (let i = 0; i < 3; i++) {
        r = request("textDocument/completion", {
            textDocument: { uri },
            position: { line, character },
        });
        const items = resultOf(r)?.result?.items ?? [];
        report(
            `completion s. #${i + 1}`,
            r,
            `${items.length} items, first: ${items
                .slice(0, 4)
                .map((x) => x.label.trim())
                .join(", ")}`,
        );
    }

    // Twice: the second reuses the first's std::async index query, which
    // aborted without threads.
    const gLine = lines.findIndex((l) => l.includes("undeclared("));
    for (let i = 0; i < 2; i++) {
        r = request("textDocument/completion", {
            textDocument: { uri },
            position: { line: gLine, character: lines[gLine].indexOf("undeclared") + 2 },
        });
        const items = resultOf(r)?.result?.items ?? [];
        report(`completion global #${i + 1}`, r, `${items.length} items`);
    }

    // wantDiagnostics, as clangd.worker.ts uses it.
    text = text.replace("int x = s.size();", "int x = s.size() + y;");
    r = notify("textDocument/didChange", {
        textDocument: { uri, version: ++version },
        contentChanges: [{ text }],
        wantDiagnostics: false,
    });
    report("didChange (no diagnostics)", r, `${diagsOf(r).length} diags`);
    r = notify("textDocument/didChange", {
        textDocument: { uri, version },
        contentChanges: [],
        wantDiagnostics: true,
    });
    d = diagsOf(r);
    report("diagnostics on request", r, `${d.length} diags`);
    text = text.replace("int x = s.size() + y;", "int x = s.size();");
    notify("textDocument/didChange", {
        textDocument: { uri, version: ++version },
        contentChanges: [{ text }],
    });

    const sortLine = lines.findIndex((l) => l.includes("sort("));
    r = request("textDocument/hover", {
        textDocument: { uri },
        position: { line: sortLine, character: lines[sortLine].indexOf("sort") + 1 },
    });
    report(
        "hover sort",
        r,
        JSON.stringify(resultOf(r)?.result?.contents?.value ?? "").slice(0, 100),
    );

    const vLine = lines.findIndex((l) => l.includes("sort("));
    r = request("textDocument/definition", {
        textDocument: { uri },
        position: { line: vLine, character: lines[vLine].indexOf("v.begin") },
    });
    report("definition v", r, JSON.stringify(resultOf(r)?.result).slice(0, 120));

    r = request("textDocument/signatureHelp", {
        textDocument: { uri },
        position: { line: sortLine, character: lines[sortLine].indexOf("(") + 1 },
    });
    report(
        "signatureHelp sort(",
        r,
        `${resultOf(r)?.result?.signatures?.length ?? 0} signatures`,
    );

    text = text.replace("#include <algorithm>", "#include <algorithm>\n#include <set>");
    r = notify("textDocument/didChange", {
        textDocument: { uri, version: ++version },
        contentChanges: [{ text }],
    });
    d = diagsOf(r);
    report("didChange (new #include)", r, `${d.length} diags`);

    r = request("textDocument/formatting", {
        textDocument: { uri },
        options: { tabSize: 4, insertSpaces: true },
    });
    report("formatting", r, `${resultOf(r)?.result?.length ?? "?"} edits`);

    r = request("shutdown", null);
    report("shutdown", r);
    notify("exit", null);
    log(`peak memory ${memMB()} MB`);
}
