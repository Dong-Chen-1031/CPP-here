// Browser harness: in-memory files, no cross-origin isolation.
import {
    WASI,
    File,
    Directory,
    PreopenDirectory,
    OpenFile,
    ConsoleStdout,
} from "./node_modules/@bjorn3/browser_wasi_shim/dist/index.js";
import { runScenario } from "./driver.mjs";

function untar(buf) {
    const root = new Map();
    const bytes = new Uint8Array(buf);
    const dec = new TextDecoder();
    const str = (o, n) => dec.decode(bytes.subarray(o, o + n)).replace(/\0.*$/s, "");
    let off = 0;
    while (off + 512 <= bytes.length) {
        const name0 = str(off, 100);
        if (!name0) break;
        const prefix = str(off + 345, 155);
        const name = (prefix ? prefix + "/" : "") + name0;
        const size = parseInt(str(off + 124, 12).trim() || "0", 8);
        const type = String.fromCharCode(bytes[off + 156] || 48);
        const parts = name.split("/").filter((p) => p && p !== ".");
        let dir = root;
        const last = type === "5" ? parts.length : parts.length - 1;
        for (let i = 0; i < last; i++) {
            let next = dir.get(parts[i]);
            if (!next) dir.set(parts[i], (next = new Directory(new Map())));
            dir = next.contents;
        }
        if (type === "0" || type === "\0")
            dir.set(parts.at(-1), new File(bytes.subarray(off + 512, off + 512 + size), { readonly: true }));
        off += 512 + Math.ceil(size / 512) * 512;
    }
    return root;
}

self.onmessage = async ({ data: { scenario } }) => {
    const lines = [];
    const stderr = [];
    let ok = true;
    try {
        await run(scenario, (s) => lines.push(s), stderr);
    } catch (e) {
        ok = false;
        lines.push("ERROR " + e + "\n" + stderr.slice(-20).join("\n"));
    }
    postMessage({ ok, out: lines.join("\n") });
};

async function run(scenario, log, stderr) {
    const t0 = performance.now();
    const [wasmResp, tar, header] = await Promise.all([
        fetch("../clangd.wasm"),
        fetch("../yowasp-pkg/package/gen/llvm-resources.tar").then((r) => r.arrayBuffer()),
        fetch("../work/inc/bits/stdc++.h").then((r) => r.arrayBuffer()),
    ]);
    const module = await WebAssembly.compileStreaming(wasmResp);
    const tCompile = performance.now() - t0;
    const usr = untar(tar);
    const work = new Map([
        ["inc", new Directory(new Map([["bits", new Directory(new Map([["stdc++.h", new File(header)]]))]]))],
    ]);
    const wasi = new WASI(
        ["clangd", "-sync", "-background-index=0", "-pch-storage=memory", "-clang-tidy=0", "--resource-dir=/usr", "--log=error"],
        [],
        [
            new OpenFile(new File([])),
            ConsoleStdout.lineBuffered((l) => stderr.push("out: " + l)),
            ConsoleStdout.lineBuffered((l) => stderr.push(l)),
            new PreopenDirectory("/usr", usr),
            new PreopenDirectory("/work", work),
        ],
    );
    const instance = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: wasi.wasiImport });
    const t1 = performance.now();
    wasi.initialize(instance);
    const rc = instance.exports.clangd_start();
    log(`fetch+compile ${tCompile.toFixed(0)} ms, clangd_start ${(performance.now() - t1).toFixed(0)} ms (rc ${rc})`);
    runScenario(instance.exports, scenario, log);
}
