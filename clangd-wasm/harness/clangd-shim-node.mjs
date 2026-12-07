// Same as worker.mjs but in Node: browser_wasi_shim, in-memory files.
import fs from "node:fs";
import { WASI, File, Directory, PreopenDirectory, OpenFile, ConsoleStdout } from "@bjorn3/browser_wasi_shim";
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


const scenario = process.argv[2] ?? "basic";
const t0 = performance.now();
const module = await WebAssembly.compile(fs.readFileSync(process.env.CLANGD_WASM ?? "../clangd.wasm"));
const usr = untar(fs.readFileSync("../yowasp-pkg/package/gen/llvm-resources.tar"));
const header = fs.readFileSync("../work/inc/bits/stdc++.h");
const work = new Map([["inc", new Directory(new Map([["bits", new Directory(new Map([["stdc++.h", new File(header)]]))]]))]]);
const wasi = new WASI(
    ["clangd", "-sync", "-background-index=0", "-pch-storage=memory", "-clang-tidy=0", "--resource-dir=/usr", `--log=${process.env.CLANGD_LOG ?? "error"}`],
    [],
    [
        new OpenFile(new File([])),
        ConsoleStdout.lineBuffered((l) => console.log("out: " + l)),
        ConsoleStdout.lineBuffered((l) => console.error(l.slice(0, 300))),
        new PreopenDirectory("/usr", usr),
        new PreopenDirectory("/work", work),
    ],
);
const instance = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: wasi.wasiImport });
wasi.initialize(instance);
const rc = instance.exports.clangd_start();
console.log(`setup ${(performance.now() - t0).toFixed(0)} ms (rc ${rc})`);
runScenario(instance.exports, scenario, console.log);
