// Copies ../clangd-wasm/clangd.wasm(.gz), or $CLANGD_WASM, to
// public/clangd/<id>/clangd.wasm.zst.bin, with a manifest.json of its size.
// Without one the site still builds.
import zlib from "node:zlib";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { COMPRESSED_SUFFIX, zstd } from "./zstd.mjs";

const frontend = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
);
const candidates = process.env.CLANGD_WASM
    ? [path.resolve(process.env.CLANGD_WASM)]
    : ["clangd.wasm", "clangd.wasm.gz"].map((name) =>
          path.join(frontend, "../clangd-wasm", name),
      );

/** The clangd.wasm and its id, or null when there is none. */
export async function readClangd() {
    for (const file of candidates) {
        let bytes;
        try {
            bytes = await fs.readFile(file);
        } catch {
            continue;
        }
        const raw = file.endsWith(".gz") ? zlib.gunzipSync(bytes) : bytes;
        if (raw.subarray(0, 4).toString("binary") !== "\0asm")
            throw Error(`${file} is not a WebAssembly module`);
        const hash = crypto.createHash("sha256").update(raw).digest("hex");
        return { file, raw, id: hash.slice(0, 12) };
    }
    return null;
}

const MANIFEST = "manifest.json";

let cached;
const clangd = () => (cached ??= readClangd());

/**
 * Vite plugin defining `__CLANGD_ID__`: the clangd.wasm's id, or "".
 * @returns {import("vite").Plugin}
 */
export function clangdId() {
    return {
        name: "clangd-id",
        async config() {
            const found = await clangd();
            return {
                define: { __CLANGD_ID__: JSON.stringify(found?.id ?? "") },
            };
        },
    };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const out = path.join(frontend, "public/clangd");
    const found = await clangd();
    // Drop older builds from the deployed assets.
    for (const name of await fs.readdir(out).catch(() => []))
        if (name !== found?.id)
            await fs.rm(path.join(out, name), { recursive: true, force: true });
    if (!found) {
        console.log(
            "No clangd.wasm: the editor will have no errors and completions as you type.",
        );
    } else {
        const dir = path.join(out, found.id);
        const name = "clangd.wasm" + COMPRESSED_SUFFIX;
        await fs.mkdir(dir, { recursive: true });
        for (const other of await fs.readdir(dir))
            if (other !== name && other !== MANIFEST)
                await fs.rm(path.join(dir, other));
        // Same id, same file.
        let size = (await fs.stat(path.join(dir, name)).catch(() => null))
            ?.size;
        if (!size) {
            const compressed = await zstd(found.raw);
            // Renamed: no partial file.
            await fs.writeFile(path.join(dir, name + ".tmp"), compressed);
            await fs.rename(
                path.join(dir, name + ".tmp"),
                path.join(dir, name),
            );
            size = compressed.length;
        }
        await fs.writeFile(
            path.join(dir, MANIFEST),
            JSON.stringify({ sizes: { [name]: size } }) + "\n",
        );
        console.log(
            `clangd ${found.id} from ${path.relative(frontend, found.file)}: ` +
                `${(size / 2 ** 20).toFixed(1)} MiB compressed`,
        );
    }
}
