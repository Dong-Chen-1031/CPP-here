// Copies ../clangd-wasm/clangd.wasm(.gz), or $CLANGD_WASM, to
// public/clangd/<id>/clangd.wasm.gz.bin. Without one the site still builds.
import zlib from "node:zlib";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const frontend = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
);
const candidates = process.env.CLANGD_WASM
    ? [path.resolve(process.env.CLANGD_WASM)]
    : ["clangd.wasm", "clangd.wasm.gz"].map((name) =>
          path.join(frontend, "../clangd-wasm", name),
      );

/** The gzip-compressed clangd.wasm and its id, or null when there is none. */
export async function readClangd() {
    for (const file of candidates) {
        let bytes;
        try {
            bytes = await fs.readFile(file);
        } catch {
            continue;
        }
        const gz = file.endsWith(".gz")
            ? bytes
            : await promisify(zlib.gzip)(bytes, { level: 9 });
        const raw = file.endsWith(".gz") ? zlib.gunzipSync(bytes) : bytes;
        if (raw.subarray(0, 4).toString("binary") !== "\0asm")
            throw Error(`${file} is not a WebAssembly module`);
        const hash = crypto.createHash("sha256").update(raw).digest("hex");
        return { file, gz, id: hash.slice(0, 12) };
    }
    return null;
}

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
        await fs.mkdir(path.join(out, found.id), { recursive: true });
        await fs.writeFile(
            path.join(out, found.id, "clangd.wasm.gz.bin"),
            found.gz,
        );
        console.log(
            `clangd ${found.id} from ${path.relative(frontend, found.file)}: ` +
                `${(found.gz.length / 2 ** 20).toFixed(1)} MiB compressed`,
        );
    }
}
