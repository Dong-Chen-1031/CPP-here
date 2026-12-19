// Keep ANALYTICS.md in step with the events here.
// Not named "analytics": tracker blockers match chunks with such names.
import { getDefaultStore } from "jotai";
import i18next from "i18next";
import { compilerModeStore } from "@/store/configStore";
import { privacyMode } from "@/lib/privacy";

export type BuildTarget = "browser" | "server";
export type BuildOutcome =
    "success" | "compile_error" | "unavailable" | "cancelled";
export type BuildCache = "none" | "page" | "server";

export interface CodeBuiltProperties {
    compiler: BuildTarget | null;
    outcome: BuildOutcome;
    trigger: "run" | "run_all";
    forced: boolean;
    fallback_from: BuildTarget | null;
    cpp_version: string;
    duration_ms: number;
    compile_ms?: number;
    request_ms?: number;
    verify_ms?: number;
    download_ms?: number;
    pch_wait_ms?: number;
    cache: BuildCache;
    cold?: boolean;
    warmed?: boolean;
    used_pch?: boolean;
    used_includes_pch?: boolean;
    needs_exceptions?: boolean;
    code_lines: number;
    code_hash: string;
    headers: string[];
    wasm_size_bytes?: number;
    warning_count: number;
    error_count: number;
    warnings?: string[];
    errors?: string[];
    error?: string;
}

export interface RunFinishedProperties {
    mode: "single" | "all";
    compiler: BuildTarget | null;
    cpp_version: string;
    case_count: number;
    accepted: number;
    wrong_answer: number;
    no_expected: number;
    runtime_error: number;
    time_limit: number;
    memory_limit: number;
    output_limit: number;
    stopped: number;
    all_accepted: boolean;
    duration_ms: number;
    max_case_ms: number;
    time_limit_s: number;
    input_bytes: number;
    output_bytes: number;
    runtime_errors: string[];
}

export type SettingName =
    | "ui_language"
    | "compiler_mode"
    | "cpp_version"
    | "time_limit"
    | "format_style"
    | "language_features"
    | "privacy_mode";

export interface ProductEvents {
    code_built: CodeBuiltProperties;
    run_finished: RunFinishedProperties;
    browser_compiler_download_finished: {
        success: boolean;
        trigger: "build" | "background" | "settings";
        duration_ms: number;
        bytes: number;
        files: number;
        error?: string;
    };
    browser_compiler_warmed_up: {
        success: boolean;
        cpp_version: string;
        duration_ms: number;
        primed: boolean;
        loaded_pch: boolean;
        includes_pch: boolean;
        error?: string;
    };
    setting_changed: {
        setting: SettingName;
        value: string | number | boolean;
        previous?: string | number | boolean | null;
    };
    settings_reset: Record<string, never>;
    editor_language_service_failed: { error: string; clangd: boolean };
    privacy_mode_dialog_opened: Record<string, never>;
    code_formatted: {
        success: boolean;
        source: "button" | "shortcut";
        duration_ms: number;
        style: string;
        error?: string;
    };
    code_shared: { success: boolean; clipboard_copied: boolean };
    share_link_opened: Record<string, never>;
    shared_code_imported: {
        success: boolean;
        code: boolean;
        input: boolean;
        test_cases: boolean;
        output: boolean;
    };
    code_uploaded: {
        file_name: string;
        file_extension: string;
        file_bytes: number;
        code_lines: number;
    };
    code_downloaded: { code_lines: number };
    test_case_added: { has_expected_output: boolean };
    test_case_deleted: Record<string, never>;
    extension_test_cases_imported: {
        test_case_count: number;
        problem_count: number;
        problem_name: string;
        group: string | null;
        mode: "overwrite" | "insert";
    };
}

interface TrackOptions {
    beacon?: boolean;
}

export function track<E extends keyof ProductEvents>(
    event: E,
    properties: ProductEvents[E],
    options: TrackOptions = {},
) {
    if (privacyMode || typeof window === "undefined") return;
    try {
        window.posthog?.capture(
            event,
            {
                compiler_mode: getDefaultStore().get(compilerModeStore),
                ui_language: i18next.language,
                ...properties,
            },
            options.beacon
                ? { transport: "sendBeacon", send_instantly: true }
                : undefined,
        );
    } catch (error) {
        console.warn("Failed to capture", event, error);
    }
}

export function countLines(source: string): number {
    if (!source) return 0;
    const lines = source.split(/\r\n|\r|\n/);
    if (lines.at(-1) === "") lines.pop();
    return lines.length;
}

const INCLUDE = /^[ \t]*#[ \t]*include[ \t]*[<"]([^>"\n]+)[>"]/gm;
const MAX_HEADERS = 30;

export function includedHeaders(source: string): string[] {
    const headers = new Set<string>();
    for (const match of source.matchAll(INCLUDE)) {
        headers.add(match[1].trim());
        if (headers.size >= MAX_HEADERS) break;
    }
    return [...headers];
}

export function codeHash(source: string, std: string): string {
    // cyrb53: crypto.subtle is missing on insecure origins (dev by LAN IP).
    const text = std + "\0" + source;
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) {
        const ch = text.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
    h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
    h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (
        (h2 >>> 0).toString(16).padStart(8, "0") +
        (h1 >>> 0).toString(16).padStart(8, "0")
    );
}

const MAX_MESSAGES = 5;
const MAX_MESSAGE_LENGTH = 200;

export function diagnostics(
    output: readonly string[] | undefined,
    kind: "error" | "warning",
): { count: number; messages: string[] } {
    // The tool-name prefix ("wasm-ld: ") counts link errors too.
    const pattern =
        kind === "error"
            ? /^(?:.*?:\d+:(?:\d+:)?\s*|[\w.+-]+:\s+)?(?:fatal )?error:\s*(.*)$/gim
            : /^(?:.*?:\d+:(?:\d+:)?\s*|[\w.+-]+:\s+)?warning:\s*(.*)$/gim;
    const messages: string[] = [];
    let count = 0;
    for (const text of output ?? []) {
        for (const match of text.matchAll(pattern)) {
            count++;
            if (messages.length < MAX_MESSAGES)
                messages.push(truncate(match[1], MAX_MESSAGE_LENGTH));
        }
    }
    return { count, messages };
}

export function truncate(text: string, length = 300): string {
    return text.length > length ? text.slice(0, length) : text;
}
