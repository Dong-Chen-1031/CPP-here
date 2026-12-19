import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnv } from "vite";

function upload(assets, env, logger) {
    const hog = createRequire(import.meta.url).resolve("hog/bin/hog.cjs");
    const { status } = spawnSync(
        process.execPath,
        [
            hog,
            "error-tracking",
            "process",
            assets,
            "--release-name",
            "cpp-here",
        ],
        {
            env: {
                ...process.env,
                HOG_PERSONAL_API_KEY: env.POSTHOG_PERSONAL_API_KEY,
                HOG_PROJECT_ID: env.POSTHOG_PROJECT_ID,
                HOG_HOST: env.POSTHOG_HOST,
                HOG_NO_TELEMETRY: "1",
            },
            stdio: "inherit",
        },
    );
    // A failed upload does not fail the build.
    if (status !== 0) logger.warn("Could not upload source maps to PostHog");
}

async function deleteMaps(dir) {
    for (const file of await fs.readdir(dir, { recursive: true }))
        if (file.endsWith(".map")) await fs.rm(path.join(dir, file));
}

export function posthogSourcemaps() {
    let config;
    return {
        name: "cpp-here-posthog-sourcemaps",
        hooks: {
            "astro:config:setup": ({ command, updateConfig }) => {
                if (command !== "build") return;
                updateConfig({
                    vite: {
                        environments: {
                            client: { build: { sourcemap: "hidden" } },
                        },
                    },
                });
            },
            "astro:config:done": (params) => {
                config = params.config;
            },
            "astro:build:done": async ({ logger }) => {
                const client = fileURLToPath(config.build.client);
                const root = fileURLToPath(config.root);
                const env = loadEnv("production", root, "POSTHOG_");

                if (env.POSTHOG_PERSONAL_API_KEY && env.POSTHOG_PROJECT_ID)
                    upload(path.join(client, config.build.assets), env, logger);
                else
                    logger.info(
                        "POSTHOG_PERSONAL_API_KEY or POSTHOG_PROJECT_ID not set, skipping source map upload",
                    );

                await deleteMaps(client);
            },
        },
    };
}
