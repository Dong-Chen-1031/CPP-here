# C++ Here - Online C++ Editor

C++ Here 是一個新世代的線上 C++ 編輯器，專為競程而生。不但快速、輕量，功能也十分完整。

> [!TIP]
> 立即體驗: https://cpp.doong.me

![編輯器跑完三筆測資，全部通過](frontend/src/assets/demo/zh-TW/desktop-test.jpg)

> [!NOTE]
> This readme also has a [English version](README.md).

## 功能亮點

### 匯入

- **一鍵匯入測資**：透過 Chrome、Edge、Firefox 的[瀏覽器擴充功能](https://cpp.doong.me/zh-tw/blog/browser-extension/)，從 Codeforces、AtCoder、CSES 等超過 100 個平台匯入範例測資。

### 寫

- **真正的語言伺服器**：[clangd 直接在瀏覽器裡執行](https://cpp.doong.me/zh-tw/blog/in-browser-clangd/)，提供即時錯誤、自動補全、懸停說明和跳到定義。
- **自動格式化**：內建 clang-format，有 7 種風格可選，按 `Shift + Alt + F` 就能排好。
- **支援 C++98、C++14、C++17、C++20、C++23**，每個版本都預先編譯好 `<bits/stdc++.h>`。

### 編譯

- **在瀏覽器內編譯**：[Clang 直接在你的裝置上執行](https://cpp.doong.me/zh-tw/blog/in-browser-clang-and-privacy-mode/)，比較慢的裝置則改由伺服器編譯。
- **再次編譯很快**：標頭檔只編譯一次就存起來。使用 `<iostream>` 的 Hello World 從 1467 毫秒縮短到 101 毫秒（4 核心 Chromium、C++17、暖機之後）。

### 測試

- **一次跑完所有測資**，答錯時逐行比對預期與實際輸出。
- **清楚說明原因**：超時、記憶體超限、執行錯誤都有明確提示。

### 全在你的裝置上

- **離線可用**：編譯器下載一次（約 26 MB）之後，斷網也能編譯和執行。
- **[隱私模式](https://cpp.doong.me/zh-tw/blog/in-browser-clang-and-privacy-mode/)**：資料不會離開你的裝置，並由 CSP（Content Security Policy）強制執行。
- **手機、平板、電腦都能用**：版面會配合螢幕調整，什麼都不用安裝。

### 還有這些

- **一個連結全部分享**：包含程式碼、測資、輸入和輸出。
- **英文與繁體中文介面**，歡迎到 [Crowdin](https://crowdin.com/project/cpp-here) 協助翻譯。
- **開源、免費**，沒有廣告，也不用帳號。

## 技術棧&依賴套件

- **前端**: Astro, Bun, Motion, React, Shadcn, Tailwind CSS, TypeScript, cloudflare turnstile, codemirror, i18next, Jotai Atom, lucide
- **在瀏覽器裡執行**: Clang、clangd、clang-format（皆編譯成 WebAssembly）
- **瀏覽器擴充**: Bun, TypeScript, esbuild, web-ext
- **後端**: FastAPI, PyJWT, PyTurnstile, Python, SQLAlchemy, Uvicorn, aiodocker, aiofiles, aiosqlite, apscheduler, [safe-cpp2wasm](builder/)

## 運作原理

C++ Here 會把 C++ 編譯成 WebAssembly，而且一律在你的瀏覽器裡執行。編譯則有兩種方式：

|            | 在瀏覽器內                                   | 在伺服器上                                                 |
| ---------- | -------------------------------------------- | ---------------------------------------------------------- |
| 編譯器     | 編譯成 WebAssembly 的 Clang                  | [safe-cpp2wasm](builder/)，在一次性且無法連網的容器中執行 |
| 什麼時候用 | 4 核心、4 GB 記憶體以上的裝置，且已下載完成 | 比較慢的裝置，或編譯器還在下載時                           |
| 你的程式碼 | 不會離開裝置                                 | 會傳到伺服器編譯                                           |
| 離線可用   | 可以                                         | 不行                                                       |
| C++ 例外   | 不支援                                       | 支援                                                       |

以上是預設的「自動」模式，你也可以在設定中指定其中一種。

在瀏覽器裡執行有三個優勢：

1. **快速**：不用排隊等共用伺服器，測資也會在 Web Worker 中並行執行。
2. **安全**：程式在 WebAssembly 沙盒中執行，無法存取你的檔案或系統。
3. **隱私**：輸入和輸出都留在你的裝置上。

## 本地開發

### 前端

Bun（推薦）與 npm 皆可使用；本專案採用 workspaces 單一儲存庫，以下指令請都在專案根目錄執行。

1. Clone
```shell
git clone https://github.com/Dong-Chen-1031/CPP-here.git
cd CPP-here
```

2. 安裝依賴項
```shell
bun install
# 或
npm install
```

3. 執行前端
```shell
bun run frontend
# 或
npm run frontend
```

> [!TIP]
> 所有設定都有可用的預設值。要調整的話，把 `frontend/.env.example` 複製成 `frontend/.env`，
> 檔案內每個變數都附有說明、預設值，以及它是在 build time 還是 runtime 被讀取。
>
> 即時錯誤與補全需要 clangd。如果已安裝 [GitHub CLI](https://cli.github.com)（並登入）和 `jq`，第一次執行時會自動下載。
> 之後要補裝的話，執行 `bun run clangd:download` 再重新啟動。

### 後端
推薦使用 Python 3.14 + UV
需要確保 Docker 在執行

1. Clone
```shell
git clone https://github.com/Dong-Chen-1031/CPP-here.git
cd CPP-here
```

2. 安裝依賴項
```shell
uv venv
source .venv/bin/activate  # 視作業系統進行調整
uv pip install -r backend/requirements.txt
```

3. 拉取 Docker 映像
```shell
# backend 目前 pin 的 builder 映像檔
docker pull "$(grep -oE 'ghcr.io/dong-chen-1031/safe-cpp2wasm:[a-z0-9-]+' backend/services/build.py)"
```

4. 執行後端
```shell
bun run backend
# 或
npm run backend
```

> [!TIP]
> 所有設定都有可用的預設值。要調整的話，把 `backend/.env.example` 複製成 `backend/.env`，
> 檔案內每個變數都附有說明與預設值。

### 前後端同時執行（推薦）
1. 依照前敘述完成環境設置
2. 一鍵同時執行前後端
```shell
bun run dev
# 或
npm run dev
```

### 首頁的示範動畫
首頁上的示範是真正的編輯器錄下來的，以 DOM 重播，不是影片。編輯器外觀有改動時，重新錄一次即可：
```shell
cd frontend
PUBLIC_SHARE=true PUBLIC_S3_BUCKET_URL=http://localhost:4321/shared PRIVATE_JWT_SECRET=anything bun run build
bunx astro preview --port 4321               # 保持執行
node scripts/record-demo.mjs http://localhost:4321  # 在另一個終端機執行
```
需要安裝 [Playwright](https://playwright.dev) 和 Chromium。每段示範的內容在 `frontend/scripts/demo/`。

### 程式碼格式化
`bun install` / `npm install` 會自動安裝 Git pre-commit hook（Husky + lint-staged），在每次 commit 前格式化暫存的檔案：
`frontend/` 使用 Prettier，`backend/` 的 Python 檔案使用 Ruff。Ruff 透過 `uvx` 執行，需先安裝 [uv](https://docs.astral.sh/uv/)。CI 也會執行相同的檢查。
```shell
bun run format        # 格式化前端與後端
bun run format:check  # 只檢查前端（與 CI 相同）
```

## 部署

### 使用 Docker Compose 一鍵完整部署
```shell
curl -sS "https://cpp.doong.me/script/docker-compose.yml" > docker-compose.yml
docker compose up --pull always
```
> [!TIP]
> - 可以在第二行指令加上 -d 讓他在背景長期執行
> - 可依 docker-compose.yml 內的註釋修改環境變數

> [!WARNING]
> 由於後端需建立一次性容器來建置使用者的程式碼，Docker Compose 會將 Docker Scoket 掛載到容器裡，在 Linux 及 macOS 以外的作業系統上可能需要稍微調整才能運作。


<details>
<summary>自行 Build Docker 映像</summary>

#### Clone

```shell
git clone https://github.com/Dong-Chen-1031/CPP-here.git
cd CPP-here
```

#### 建置前端

```shell
docker build \
  -f ./docker/frontend/Dockerfile \
  -t cpp-here-frontend:latest \
  .
```

#### 建置後端

```shell
docker build \
  -f ./docker/backend/Dockerfile \
  -t cpp-here-backend:latest \
  .
```

</details>

### 部署前端
- 前端使用 Astro SSG 模式，執行 bun run build 後會建置出**純靜態**的網頁，因此可以很輕鬆的將其部署至 Cloudflare Page、Github Page 等服務。由於可提升載入速度、降低後端負擔，因此非常推薦使用此類方式部署。

- 使用 Docker Compose 一鍵部署前端（映像內部使用 Caddy 作為網頁伺服器）
```shell
curl -sS "https://cpp.doong.me/script/frontend/docker-compose.yml" > docker-compose.yml
docker compose up --pull always
```

### 部署後端
推薦使用 Docker Compose 一鍵部署後端，此種方式會自動處理依賴項、版本等。
```shell
curl -sS "https://cpp.doong.me/script/backend/docker-compose.yml" > docker-compose.yml
docker compose up --pull always
```
> [!WARNING]
> 由於後端需建立一次性容器來建置使用者的程式碼，Docker Compose 會將 Docker Scoket 掛載到容器裡，在 Linux 及 macOS 以外的作業系統上可能需要稍微調整才能運作。

## 貢獻

我們非常感謝您的任何貢獻。如果您有任何改進建議，請 fork 此倉庫並建立 Pull Request。您也可以[提交 issue](https://github.com/Dong-Chen-1031/Cpp-Here/issues)。

## 許可證

本專案遵循 [MIT LICENSE](LICENSE.txt)。
