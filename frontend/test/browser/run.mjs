import { createServer, transformWithEsbuild } from "vite";
import { chromium } from "playwright";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { toolchainId } from "../../scripts/toolchain-id.mjs";
import { testEnv } from "./test-env.mjs";
const frontend = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../..",
);
const root = path.resolve(frontend, "..");
const dir = path.join(root, "builder/test/regression/cases");
const resultsDir = path.join(frontend, "test/browser/results");
await fs.mkdir(resultsDir, { recursive: true });
const { code } = await transformWithEsbuild(
    await fs.readFile(path.join(frontend, "src/compiler/pchRule.ts"), "utf8"),
    "pchRule.ts",
);
const { startsWithStdcxx, leadingIncludes } = await import(
    "data:text/javascript;base64," + Buffer.from(code).toString("base64")
);
const server = await createServer({
    configFile: false,
    // Pre-bundle the run worker's dependency too, or Vite finds it at the
    // first run and reloads the page mid-test.
    optimizeDeps: {
        entries: ["test/browser/index.html"],
        include: ["@bjorn3/browser_wasi_shim", "zstddec/stream"],
    },
    root: frontend,
    publicDir: path.join(frontend, "public"),
    plugins: [toolchainId(), testEnv()],
    server: { host: "127.0.0.1", port: 5178 },
});
await server.listen();
const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || undefined,
    args: ["--no-sandbox"],
});
// Each page has its own compile worker, and a compile uses one core.
const PAGES = Number(
    process.env.PAGES || Math.min(4, os.availableParallelism()),
);
try {
    const context = await browser.newContext();
    const openPage = async () => {
        const page = await context.newPage();
        page.on("console", (msg) => {
            if (msg.type() === "error") console.error("browser:", msg.text());
        });
        page.on("pageerror", (e) => console.error("page:", e.message));
        await page.goto("http://127.0.0.1:5178/test/browser/index.html");
        await page.waitForFunction(() => !!window.compilerTest);
        return page;
    };
    const page = await openPage();
    // Downloads the compiler once, into the Cache Storage the other pages
    // share; a warm-up before that would do nothing.
    await page.evaluate(() =>
        window.compilerTest.compileLocal("int main() {}", "c++17"),
    );
    const pages = [page];
    while (pages.length < PAGES) pages.push(await openPage());

    const read = async (file) => fs.readFile(file, "utf8").catch(() => "");
    let pass = 0,
        fail = 0;
    const summary = [];
    const deadline = process.env.MAX_MS
        ? Date.now() + Number(process.env.MAX_MS)
        : Infinity;
    // INCLUDES_PCH=1 runs every case that starts with includes with a PCH of
    // them, made by a warm-up as in the editor, instead of the shipped PCH of
    // bits/stdc++.h: <bits/./stdc++.h> is the same header under a name the
    // shipped PCH's rule does not match. A case without such includes would
    // only repeat the plain run.
    const includesPch = process.env.INCLUDES_PCH === "1";
    const files = (await fs.readdir(dir))
        .filter((f) => f.endsWith(".cpp"))
        .filter((name) => !process.env.CASE || name.includes(process.env.CASE))
        .filter((name) => !process.env.AFTER || name > process.env.AFTER)
        .sort();
    const jobs = [];
    for (const name of files) {
        const original = await read(path.join(dir, name)),
            base = name.slice(0, -4);
        const source = includesPch
            ? original.replace(
                  /^([ \t]*#[ \t]*include[ \t]*<)bits\/stdc\+\+\.h>/m,
                  "$1bits/./stdc++.h>",
              )
            : original;
        const headers = leadingIncludes(source);
        if (includesPch && !headers.length) continue;
        const stds = (
            source.match(/@std:\s*(.*)/)?.[1] || "c++11 c++14 c++17 c++20 c++23"
        )
            .trim()
            .split(/\s+/);
        const expectation = source.match(/@expect:\s*(.*)/)?.[1] || "ok";
        const [kind, ...pattern] = expectation.split(" ");
        for (const std of stds)
            jobs.push({
                name,
                base,
                source,
                std,
                kind,
                pattern,
                group: std + "\n" + headers.join("\n"),
                pch: !includesPch && startsWithStdcxx(source),
            });
    }
    // With INCLUDES_PCH, the builds that share a PCH run on one page, so that
    // it is made once; the largest groups first.
    const groups = includesPch
        ? Object.values(Object.groupBy(jobs, (job) => job.group)).sort(
              (a, b) => b.length - a.length,
          )
        : jobs.map((job) => [job]);
    const left = new Map();
    for (const job of jobs) left.set(job.name, (left.get(job.name) ?? 0) + 1);

    console.log(
        `${jobs.length} builds on ${pages.length} pages` +
            (includesPch ? ", each with a PCH of its includes" : ""),
    );
    let written = Promise.resolve();
    const runJob = async (page, { name, base, source, std, kind, pattern }) => {
        const row = await page.evaluate(
            async ({ source, std, input, timeout, warm }) => {
                if (warm) await window.compilerTest.warm(std, source, false);
                const t = performance.now();
                const build = await window.compilerTest.compileLocal(
                    source,
                    std,
                );
                const compileMs = performance.now() - t;
                if (!build.ok)
                    return {
                        ok: false,
                        error: build.errors.join("\n"),
                        compileMs,
                    };
                return {
                    ok: true,
                    usedPch: build.usedPch,
                    usedIncludesPch: build.usedIncludesPch,
                    compileMs,
                    ...(await window.compilerTest.run(
                        build.wasmModule,
                        input,
                        timeout,
                    )),
                };
            },
            {
                source,
                std,
                input: await read(path.join(dir, base + ".in")),
                timeout: kind === "tle" ? 3000 : 20_000,
                warm: includesPch,
            },
        );
        let success = false;
        if (kind === "compile-error")
            success =
                !row.ok &&
                (!pattern.length ||
                    new RegExp(
                        pattern.join(" ").replace(name, "main.cpp"),
                    ).test(row.error));
        else if (kind === "ok")
            success =
                row.ok &&
                row.status === "exit" &&
                row.stdout === (await read(path.join(dir, base + ".out")));
        else if (kind === "runtime-error")
            success = row.ok && row.status?.startsWith("error:");
        else if (kind === "tle")
            success =
                row.status === "limit:time" &&
                row.stdout === (await read(path.join(dir, base + ".out"))) &&
                row.stderr === (await read(path.join(dir, base + ".err")));
        else success = row.status === "limit:" + kind.replace("limit-", "");
        return { row, success };
    };

    const runPage = async (page) => {
        for (let group; Date.now() <= deadline && (group = groups.shift());)
            for (const job of group) {
                const { row, success: outputOk } = await runJob(page, job);
                // A build that compiled must have used the PCH it was meant
                // to: without one it still passes, only slower.
                const pchOk =
                    !row.ok ||
                    (includesPch
                        ? row.usedIncludesPch
                        : row.usedPch === job.pch && !row.usedIncludesPch);
                const success = outputOk && pchOk;
                success ? pass++ : fail++;
                summary.push({ case: job.base, std: job.std, success, ...row });
                left.set(job.name, left.get(job.name) - 1);
                console.log(
                    `[${summary.length}/${jobs.length}]`,
                    success ? "PASS" : "FAIL",
                    job.base,
                    job.std,
                    Math.round(row.compileMs) + "ms",
                    row.usedPch
                        ? "PCH"
                        : row.usedIncludesPch
                          ? "includes PCH"
                          : "",
                    row.status ||
                        row.error?.split("\n").find((x) => x.includes("error")),
                    pchOk ? "" : "(PCH not used as expected)",
                );
                written = written.then(() =>
                    fs.writeFile(
                        path.join(
                            resultsDir,
                            (includesPch ? "includes-pch-" : "") +
                                (process.env.AFTER || "start") +
                                "-summary.json",
                        ),
                        JSON.stringify(
                            { pass, fail, results: summary },
                            null,
                            2,
                        ),
                    ),
                );
            }
    };
    await Promise.all(pages.map(runPage));
    await written;
    // For AFTER: the last file whose builds, and those of every file before
    // it, all ran.
    console.log(
        "Last file:",
        files
            .slice(0, files.findIndex((name) => left.get(name)) >>> 0)
            .at(-1) ?? "",
    );
    // Cache hit: same source/std returns without another compiler job.
    const cache = await page.evaluate(async () => {
        const src = '#include <cstdio>\nint main(){puts("cache");}';
        await window.compilerTest.compileLocal(src, "c++17");
        const t = performance.now();
        const build = await window.compilerTest.compileLocal(src, "c++17");
        return { ok: build.ok, ms: performance.now() - t };
    });
    console.log("Cache hit", cache);
    // A real compile takes seconds; a hit is one message to the worker.
    if (!cache.ok || cache.ms > 500) {
        console.error("FAIL cache hit", cache);
        fail++;
    }
    await page.evaluate(
        (text) => (document.querySelector("#results").textContent = text),
        `${pass} passed, ${fail} failed\n` +
            summary
                .map((x) => `${x.success ? "PASS" : "FAIL"} ${x.case} ${x.std}`)
                .join("\n"),
    );
    await page.screenshot({
        path: path.join(resultsDir, "screenshot.png"),
        fullPage: true,
    });
    console.log({ pass, fail });
    if (fail) process.exitCode = 1;
} finally {
    await browser.close();
    await server.close();
}
