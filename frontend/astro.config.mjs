// @ts-check
import { defineConfig, envField, fontProviders } from "astro/config";
import react from "@astrojs/react";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import { toolchainId } from "./scripts/toolchain-id.mjs";
import { clangdId } from "./scripts/clangd.mjs";
import cloudflare from "@astrojs/cloudflare";
import { strictPrerender } from "./strict-prerender.mjs";
import { DEV_JWT_SECRET } from "./env.defaults.mjs";
import mdx from "@astrojs/mdx";
import { blogLastmod } from "./scripts/blog-lastmod.mjs";
import { rehypeNewTabLinks } from "./scripts/rehype-new-tab-links.mjs";
import { rehypeScrollTables } from "./scripts/rehype-scroll-tables.mjs";
import { locales } from "./scripts/locales.mjs";
import { codeBlocks } from "./scripts/code-blocks.mjs";
import { serviceWorker } from "./scripts/service-worker.mjs";
import { packageFonts } from "./scripts/package-fonts.mjs";
import { fixContentHang } from "./scripts/fix-content-hang.mjs";
import { posthogSourcemaps } from "./scripts/posthog-sourcemaps.mjs";

const isProd = process.env.NODE_ENV === "production";
const lastmod = blogLastmod();

// import starlight from "@astrojs/starlight";

// https://astro.build/config
export default defineConfig({
    output: "static",
    adapter: strictPrerender(
        cloudflare({
            // prerenderEnvironment: "node",
            imageService: "compile",
        }),
    ),
    site: "https://cpp.doong.me",
    // MDX extends this, so it covers both .md and .mdx posts.
    markdown: {
        rehypePlugins: [rehypeNewTabLinks, rehypeScrollTables],
    },
    integrations: [
        // `astro build`, `check` and `sync` optimize dependencies too (the
        // Cloudflare plugin starts its runner), and in the shared
        // node_modules/.vite they replace the files a running dev server
        // imports, which then fails with "The file does not exist ... in the
        // optimize deps directory". Give every command but dev its own cache.
        {
            name: "separate-vite-cache",
            hooks: {
                "astro:config:setup": ({ command, updateConfig }) => {
                    if (command !== "dev")
                        updateConfig({
                            vite: { cacheDir: `node_modules/.vite-${command}` },
                        });
                },
            },
        },
        {
            name: "client-painted",
            hooks: {
                "astro:config:setup": ({ addClientDirective }) =>
                    addClientDirective({
                        name: "painted",
                        entrypoint: "./src/lib/clientPainted.ts",
                    }),
            },
        },
        // Before mdx(), so it renders the code blocks in .mdx posts too.
        codeBlocks(),
        mdx(),
        react(),
        sitemap({
            // Whole path segments, so a post like /en/blog/test-cases/ stays.
            filter: (page) =>
                !new URL(page).pathname
                    .split("/")
                    .some((segment) => ["test"].includes(segment)),
            serialize(item) {
                const date = lastmod.get(new URL(item.url).pathname);
                if (date) item.lastmod = date;
                return item;
            },
        }),
        // Before serviceWorker(), so its manifest lists no maps.
        posthogSourcemaps(),
        // Fills in public/sw.js once the build is done.
        serviceWorker(),
        // starlight({
        //     title: "C++ Here Docs",
        //     Logo: `./public/favicon.svg`,
        //     disable404Route: true,
        // }),
    ],
    vite: {
        plugins: [
            tailwindcss(),
            toolchainId(),
            clangdId(),
            locales(),
            fixContentHang(),
        ],
        worker: { format: "es" },
        optimizeDeps: {
            include: ["react-dom/client", "zstddec/stream"],
            exclude: ["@wasm-fmt/clang-format"],
        },
        ssr: {
            noExternal: ["@wasm-fmt/clang-format"],
        },
    },
    build: {
        inlineStylesheets: "auto",
    },
    fonts: [
        {
            provider: packageFonts(),
            options: { package: "jetbrains-mono" },
            name: "JetBrains Mono",
            cssVariable: "--font-jetbrains-mono",
            weights: ["100 800"],
            styles: ["normal", "italic"],
            subsets: [
                "latin",
                "latin-ext",
                "cyrillic",
                "cyrillic-ext",
                "greek",
                "vietnamese",
            ],
            fallbacks: [],
        },
        {
            provider: packageFonts(),
            options: { package: "inter" },
            name: "Inter",
            cssVariable: "--font-inter",
            weights: ["100 900"],
            styles: ["normal", "italic"],
            subsets: [
                "latin",
                "latin-ext",
                "cyrillic",
                "cyrillic-ext",
                "greek",
                "vietnamese",
            ],
            fallbacks: ["sans-serif"],
        },
        {
            provider: fontProviders.local(),
            name: "iA Writer Quattro",
            cssVariable: "--font-ia-writer-quattro",
            fallbacks: [],
            options: {
                variants: [
                    {
                        src: [
                            "./src/assets/fonts/ia-writer-quattro/iAWriterQuattroV.woff2",
                        ],
                        weight: "400 700",
                        style: "normal",
                    },
                    {
                        src: [
                            "./src/assets/fonts/ia-writer-quattro/iAWriterQuattroV-Italic.woff2",
                        ],
                        weight: "400 700",
                        style: "italic",
                    },
                ],
            },
        },
    ],
    env: {
        schema: {
            // Also read outside the schema by scripts/prepare-toolchain.mjs
            // --if-enabled, which treats anything but unset or the literal
            // string "true" as disabled.
            PUBLIC_LOCAL_COMPILER: envField.boolean({
                context: "client",
                access: "public",
                default: true,
            }),
            PUBLIC_TURNSTILE_SITE_KEY: envField.string({
                context: "client",
                access: "public",
                optional: true,
                default: "1x00000000000000000000BB",
            }),
            PUBLIC_API_URL: envField.string({
                context: "client",
                access: "public",
                optional: true,
                url: true,
                default: "",
            }),
            PUBLIC_SKIP_API_FETCH: envField.boolean({
                context: "client",
                access: "public",
                optional: true,
                default: true,
            }),
            // access "public" on the server context means "inlined at build from
            // process.env", not "visible to the browser" - it stays out of the client
            // bundle. A secret would be read from the Worker env instead, which the
            // prerender step cannot see, so the default would always win.
            PRIVATE_BUILD_TIME_STATUS_URL: envField.string({
                context: "server",
                access: "public",
                optional: true,
                url: true,
                // Full endpoint, not a base URL: the landing page fetches it as-is.
                default: "http://127.0.0.1:8000/api/status",
            }),
            PUBLIC_GITHUB_LINK: envField.string({
                context: "client",
                access: "public",
                optional: true,
                url: true,
                default: "https://github.com/Dong-Chen-1031/CPP-here",
            }),
            PUBLIC_OG_ORIGIN: envField.string({
                context: "server",
                access: "public",
                optional: true,
                url: true,
                default: "https://cpp.doong.me",
            }),
            PUBLIC_POSTHOG_PROJECT_TOKEN: envField.string({
                context: "client",
                access: "public",
                optional: true,
                default: "",
            }),
            PUBLIC_POSTHOG_HOST: envField.string({
                context: "client",
                access: "public",
                optional: true,
                url: true,
                default: "https://us.i.posthog.com",
            }),
            PUBLIC_STATUS_PAGE: envField.string({
                context: "client",
                access: "public",
                optional: true,
                url: true,
                default: "https://cpp-status.doong.me/",
            }),
            PUBLIC_SHARE: envField.boolean({
                context: "client",
                access: "public",
                optional: true,
                default: false,
            }),
            PUBLIC_S3_BUCKET_URL: envField.string({
                context: "client",
                access: "public",
                optional: true,
                url: true,
                default: "",
            }),
            PUBLIC_S3_BUCKET_NAME: envField.string({
                context: "client",
                access: "public",
                optional: true,
                // Shared code is read from
                // `${PUBLIC_S3_BUCKET_URL}/${PUBLIC_S3_BUCKET_NAME}/share/<id>`,
                // skipping the bucket segment when this is empty. Leave it empty
                // for an R2 custom domain; set it to the backend's S3_BUCKET_NAME
                // for a path-style S3 URL.
                default: "",
            }),
            // In production there is no default, so `astro build` fails fast when
            // the secret is missing instead of shipping a Worker that signs
            // tokens anyone could forge. NODE_ENV is set by the build command.
            PRIVATE_JWT_SECRET: envField.string({
                context: "server",
                access: "secret",
                optional: true,
                ...(isProd ? {} : { default: DEV_JWT_SECRET }),
            }),
            PRIVATE_JWT_EXPIRATION_SECONDS: envField.number({
                context: "server",
                access: "secret",
                optional: true,
                default: 60 * 60, // 1 hour
            }),
            // Also read server-side by src/middleware.ts, which skips the token
            // check entirely when it is true. The Python backend then needs
            // BYPASS_CAPTCHA="true" as well, since no token is sent.
            PUBLIC_BYPASS_CAPTCHA: envField.boolean({
                context: "client",
                access: "public",
                optional: false,
                default: false,
            }),
            PRIVATE_TURNSTILE_SECRET_KEY: envField.string({
                context: "server",
                access: "secret",
                optional: true,
                default: "1x0000000000000000000000000000000AA",
            }),
            PRIVATE_TURNSTILE_CHECK_IP: envField.boolean({
                context: "server",
                access: "secret",
                optional: true,
                default: true,
            }),
            PRIVATE_TEST_JWT: envField.string({
                context: "server",
                access: "secret",
                optional: true,
                default: "",
            }),
            // TODO: Remove this after the complete migration to the new central control architecture.
            PRIVATE_BUILDER_NODE_ENDPOINT: envField.string({
                context: "server",
                access: "secret",
                optional: true,
                default: "http://127.0.0.1:8000",
            }),
            // Sent as the bearer token to the builder node; must equal its
            // CAPTCHA_TEST_TOKEN, or the node needs BYPASS_CAPTCHA="true".
            PRIVATE_BUILDER_NODE_KEY: envField.string({
                context: "server",
                access: "secret",
                optional: true,
                default: "",
            }),
        },
    },
});
