// Downloads the tested clangd.wasm of these sources (or the newest) to
// ../clangd-wasm/. Needs gh (logged in) and jq.
//   --if-needed  keeps a clangd.wasm of your own, and only warns on failure
//   --main       only one built on main
import zlib from "node:zlib";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { existsSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const frontend = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
);
const root = path.resolve(frontend, "..");
const dir = path.join(root, "clangd-wasm");
const built = path.join(dir, "clangd.wasm");
const target = path.join(dir, "clangd.wasm.gz");
// Which artifact the target came from.
const nameFile = path.join(dir, "clangd.wasm.gz.name");
// In the same directory, so rename works.
const partial = path.join(dir, "clangd.wasm.gz.part");
const REPO = process.env.GITHUB_REPOSITORY || "Dong-Chen-1031/CPP-here";
const ifNeeded = process.argv.includes("--if-needed");
const mainOnly = process.argv.includes("--main");

async function run(command, args, timeout) {
    try {
        const { stdout } = await promisify(execFile)(command, args, {
            cwd: root,
            timeout,
            env: { ...process.env, GITHUB_REPOSITORY: REPO },
        });
        return stdout.trim();
    } catch (error) {
        if (error.code === "ENOENT") throw Error(`${command} is not installed`);
        if (error.killed) throw Error(`${command} timed out`);
        throw Error(error.stderr?.trim() || error.message);
    }
}

/** The artifact's name, as hashFiles() in clangd-wasm.yml makes it. */
async function artifactName() {
    const hash = crypto.createHash("sha256");
    for (const file of ["build.sh", "clangd-wasi.patch"]) {
        const bytes = await fs.readFile(path.join(dir, file));
        hash.update(crypto.createHash("sha256").update(bytes).digest());
    }
    return `clangd-wasm-${hash.digest("hex")}`;
}

const find = (name) =>
    run(
        "bash",
        [
            ".github/scripts/find-clangd-artifact.sh",
            ...(mainOnly ? ["--main"] : []),
            "--tested",
            name,
        ],
        60_000,
    );

async function download() {
    const wanted = await artifactName();
    const current = existsSync(target)
        ? await fs.readFile(nameFile, "utf8").catch(() => "")
        : null;
    if (ifNeeded) {
        if (process.env.CI || process.env.CLANGD_WASM || existsSync(built))
            return;
        if (current === "" || current === wanted) return;
    }

    await run("gh", ["auth", "token"], 10_000).catch((error) => {
        throw /not installed/.test(error.message)
            ? error
            : Error("not logged in to GitHub: run `gh auth login`");
    });
    let found = await find(wanted);
    if (!found) {
        console.warn(
            "No tested clangd.wasm for the current build.sh and patch yet: using an older one. CI builds it once they are pushed.",
        );
        // A deploy checks that the older one is main's too.
        if (ifNeeded && current && !mainOnly) return;
        found = await find("--newest");
        if (!found) throw Error("no tested clangd.wasm found");
    }
    const [id, name] = found.split(" ");
    if (name === current) {
        console.log("clangd.wasm is up to date.");
        return;
    }

    console.log("Downloading clangd.wasm (9 MB)...");
    const runId = await run(
        "gh",
        [
            "api",
            `repos/${REPO}/actions/artifacts/${id}`,
            "--jq",
            ".workflow_run.id",
        ],
        30_000,
    );
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), "clangd-"));
    try {
        await run(
            "gh",
            ["run", "download", runId, "-R", REPO, "-n", name, "-D", temp],
            300_000,
        );
        const file = path.join(temp, "clangd.wasm.gz");
        const wasm = zlib.gunzipSync(await fs.readFile(file));
        if (wasm.subarray(0, 4).toString("binary") !== "\0asm")
            throw Error("the download is not a WebAssembly module");
        // Stopped at any step, the target is whole.
        await fs.copyFile(file, partial);
        await fs.rm(nameFile, { force: true });
        await fs.rename(partial, target);
        await fs.writeFile(nameFile, name);
    } finally {
        await fs.rm(partial, { force: true });
        await fs.rm(temp, { recursive: true, force: true });
    }
    console.log(`Saved ${path.relative(root, target)}.`);
    if (existsSync(built))
        console.warn("clangd-wasm/clangd.wasm is used before it: delete that.");
}

if (ifNeeded) {
    try {
        process.loadEnvFile(path.join(frontend, ".env"));
    } catch {}
    if ((process.env.PUBLIC_LOCAL_COMPILER ?? "true") !== "true")
        process.exit(0);
}
try {
    await download();
} catch (error) {
    console.warn(`Could not download clangd.wasm: ${error.message}`);
    if (!ifNeeded) process.exit(1);
    console.warn("Continuing without it; `bun run clangd:download` retries.");
}
