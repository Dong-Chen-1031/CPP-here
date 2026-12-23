# C++ Here - Online C++ Editor

C++ Here is a next-generation in-browser (online) C++ editor built for competitive programming, engineered to be fast, lightweight, and full-featured.

> [!NOTE]
> This readme also has a [Traditional Chinese version](README-TW.md).

> [!TIP]
> Try it now: https://cpp.doong.me

![The editor after running three test cases, all passed](frontend/src/assets/demo/en/desktop-test.jpg)

## Features

### Import

- **One-click test import**: the [browser extension](https://cpp.doong.me/en/blog/browser-extension/) for Chrome, Edge, and Firefox brings in the sample tests from 100+ sites, including Codeforces, AtCoder, and CSES.

### Write

- **A real language server**: [clangd runs in your browser](https://cpp.doong.me/en/blog/in-browser-clangd/), with live errors, completion, hover, and go to definition.
- **Automatic formatting**: clang-format with seven styles, on `Shift + Alt + F`.
- **C++98, C++14, C++17, C++20, and C++23**, with `<bits/stdc++.h>` precompiled for each.

### Compile

- **Compiles in your browser**: [Clang itself runs on your device](https://cpp.doong.me/en/blog/in-browser-clang-and-privacy-mode/). On slower devices, the server compiles instead.
- **Fast rebuilds**: headers are compiled once and kept. Hello World with `<iostream>` went from 1467 ms to 101 ms (Chromium on 4 cores, C++17, after warming up).

### Test

- **Runs every test case at once** and compares wrong answers with the expected output line by line.
- **Clear verdicts** for time limit, memory limit, and runtime errors.

### On your device

- **Works offline** once the compiler has been downloaded (about 17 MB).
- **[Privacy Mode](https://cpp.doong.me/en/blog/in-browser-clang-and-privacy-mode/)**: nothing leaves your device, and a Content Security Policy enforces it.
- **Phones, tablets, and computers**: the layout adapts to the screen, and there is nothing to install.

### And also

- **One-link sharing** of code, test cases, input, and output.
- **English and Traditional Chinese**, with translations open to everyone on [Crowdin](https://crowdin.com/project/cpp-here).
- **Open source and free**, with no ads and no account.

## Tech Stack & Dependencies

- **Frontend**: Astro, Bun, Motion, React, Shadcn, Tailwind CSS, TypeScript, cloudflare turnstile, codemirror, i18next, Jotai Atom, lucide
- **In the browser**: Clang, clangd, and clang-format, all compiled to WebAssembly
- **Browser Extension**: Bun, TypeScript, esbuild, web-ext
- **Backend**: FastAPI, PyJWT, PyTurnstile, Python, SQLAlchemy, Uvicorn, aiodocker, aiofiles, aiosqlite, apscheduler, [safe-cpp2wasm](builder/)

## How It Works

C++ Here compiles C++ to WebAssembly and always runs the result in your browser. There are two ways to compile:

|                | In the browser                                                    | On the server                                                        |
| -------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------- |
| Compiler       | Clang, itself compiled to WebAssembly                             | [safe-cpp2wasm](builder/), in a single-use container with no network |
| Used by        | Devices with 4+ cores and 4+ GB of memory, once it has downloaded | Slower devices, or while the compiler is downloading                 |
| Your code      | Never leaves the device                                           | Is sent to the server to be compiled                                 |
| Works offline  | Yes                                                               | No                                                                   |
| C++ exceptions | Not supported                                                     | Supported                                                            |

That is the default, "Auto". You can always choose one in the settings.

Running in the browser has three advantages:

1. **Fast**: there is no queue for a shared server, and test cases run in parallel in Web Workers.
2. **Secure**: programs run in the WebAssembly sandbox and can't touch your files or system.
3. **Private**: your input and output stay on your device.

## Local Development

### Frontend

Bun (recommended) or npm both work — the repo is a workspace monorepo, so run every command below from the repository root.

1. Clone

```shell
git clone https://github.com/Dong-Chen-1031/CPP-here.git
cd CPP-here
```

2. Install dependencies

```shell
bun install
# or
npm install
```

3. Run frontend

```shell
bun run frontend
# or
npm run frontend
```

> [!TIP]
> Every setting works out of the box. To change one, copy `frontend/.env.example` to
> `frontend/.env` — each variable is documented inline with its default and whether it is
> read at build time or at runtime.
>
> Errors and completions as you type need clangd, which is downloaded on the first run if the
> [GitHub CLI](https://cli.github.com) (logged in) and `jq` are installed. To get it later, run
> `bun run clangd:download` and restart.

### Backend

Python 3.14 + UV is recommended.
Make sure Docker is running.

1. Clone

```shell
git clone https://github.com/Dong-Chen-1031/CPP-here.git
cd CPP-here
```

2. Install dependencies

```shell
uv venv
source .venv/bin/activate  # Adjust for your operating system
uv pip install -r backend/requirements.txt
```

3. Pull Docker image

```shell
# The builder image tag the backend is pinned to
docker pull "$(grep -oE 'ghcr.io/dong-chen-1031/safe-cpp2wasm:[a-z0-9-]+' backend/services/build.py)"
```

4. Run backend

```shell
bun run backend
# or
npm run backend
```

> [!TIP]
> Every setting works out of the box. To change one, copy `backend/.env.example` to
> `backend/.env` — each variable is documented inline with its default.

### Run Frontend and Backend Together (Recommended)

1. Complete the environment setup above.
2. Start both frontend and backend with one command:

```shell
bun run dev
# or
npm run dev
```

### Landing Page Demos

The demos on the landing page are recordings of the real editor, replayed as DOM, not videos. After changing how the editor looks, record them again:

```shell
cd frontend
PUBLIC_SHARE=true PUBLIC_S3_BUCKET_URL=http://localhost:4321/shared PRIVATE_JWT_SECRET=anything bun run build
bunx astro preview --port 4321               # keep it running
node scripts/record-demo.mjs http://localhost:4321  # in another terminal
```

This needs [Playwright](https://playwright.dev) with Chromium. What happens in each demo is in `frontend/scripts/demo/`.

### Code Formatting

`bun install` / `npm install` sets up a Git pre-commit hook (Husky + lint-staged) that formats
staged files before each commit: Prettier for `frontend/`, Ruff for `backend/` Python files.
Ruff runs through `uvx`, so [uv](https://docs.astral.sh/uv/) must be installed. CI runs the same checks.

```shell
bun run format        # format frontend and backend
bun run format:check  # check frontend only, as CI does
```

## Deployment

### Full deployment with Docker Compose

```shell
curl -sS "https://cpp.doong.me/script/docker-compose.yml" > docker-compose.yml
docker compose up --pull always
```

> [!TIP]
>
> - Add `-d` to the second command to run in background mode.
> - You can modify environment variables based on the comments inside `docker-compose.yml`.

> [!WARNING]
> Since the backend needs to create ephemeral containers to build user code, Docker Compose mounts the Docker socket into the container. On operating systems other than Linux and macOS, additional adjustments may be required.

<details>
<summary>Build Docker images manually</summary>

#### Clone

```shell
git clone https://github.com/Dong-Chen-1031/CPP-here.git
cd CPP-here
```

#### Build frontend

```shell
docker build \
  -f ./docker/frontend/Dockerfile \
  -t cpp-here-frontend:latest \
  .
```

#### Build backend

```shell
docker build \
  -f ./docker/backend/Dockerfile \
  -t cpp-here-backend:latest \
  .
```

</details>

### Deploy frontend

- The frontend uses Astro SSG mode. After running `bun run build`, it outputs a **fully static** website that can be easily deployed to services such as Cloudflare Pages and GitHub Pages. This approach is highly recommended because it improves loading speed and reduces backend workload.

- Deploy frontend with Docker Compose in one command (the image uses Caddy as the web server):

```shell
curl -sS "https://cpp.doong.me/script/frontend/docker-compose.yml" > docker-compose.yml
docker compose up --pull always
```

### Deploy backend

Docker Compose is recommended for backend deployment, as it automatically handles dependencies, versions, and environment setup.

```shell
curl -sS "https://cpp.doong.me/script/backend/docker-compose.yml" > docker-compose.yml
docker compose up --pull always
```

> [!WARNING]
> Since the backend needs to create ephemeral containers to build user code, Docker Compose mounts the Docker socket into the container. On operating systems other than Linux and macOS, additional adjustments may be required.

## Contributing

Any contributions are greatly appreciated. If you have suggestions for improvement, please fork this repository and create a Pull Request. You can also [open an issue](https://github.com/Dong-Chen-1031/Cpp-Here/issues).

## License

This project is licensed under the [MIT LICENSE](LICENSE.txt).
