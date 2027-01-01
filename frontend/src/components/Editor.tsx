import { useState, useCallback, useRef, useEffect, useMemo } from "react";
import CodeMirror, {
    type ReactCodeMirrorProps,
    type ReactCodeMirrorRef,
} from "@uiw/react-codemirror";
import { cpp } from "@/lib/cppLanguage";
// import { oneDark } from "@codemirror/theme-one-dark";
import { vscodeDarkInit } from "@uiw/codemirror-theme-vscode";
import {
    editorTooltips,
    MONO,
    positionCompletionInfo,
} from "@/lib/editorTooltips";
import { EditorView, rectangularSelection } from "@codemirror/view";
import {
    acceptCompletion,
    autocompletion,
    type CompletionContext,
    type CompletionResult,
} from "@codemirror/autocomplete";
import { linter } from "@codemirror/lint";
import { Prec, StateEffect, type Extension } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { cppKeywords } from "../config/cppKeywords";
import {
    codeStore,
    editorRefStore,
    runModeStore,
    editorErrorStore,
    runStatusStore,
} from "@/store/atom";
import { getDefaultStore, useAtom, useAtomValue } from "jotai";
import { handleRun, handleRunAll } from "@/service/run";
import { addErrorEffect, clearErrorsEffect, errorField } from "./Error";
import { commandKeyPress } from "@/lib/utils";
import { alertFormatFailed, formatUserCode } from "@/lib/format";
import { editorFontSizeStore, editorTabSizeStore } from "@/store/configStore";
import {
    languageServiceCompletions,
    useLanguageService,
} from "@/service/languageService";

type CppEditorProps = Omit<ReactCodeMirrorProps, "value" | "onChange"> & {
    defaultValue?: string;
    onChange?: (value: string) => void;
};

async function cppCompletions(
    context: CompletionContext,
): Promise<CompletionResult | null> {
    const server = await languageServiceCompletions(context);
    if (server !== undefined) return server;
    const word = context.matchBefore(/\w*/);
    if (!word || (word.from === word.to && !context.explicit)) return null;
    return {
        from: word.from,
        options: cppKeywords,
    };
}

const baseExtensions: Extension[] = [
    cpp(),
    // Keeps clangd's diagnostics when the extensions are reconfigured.
    linter(null),
    autocompletion({
        override: [cppCompletions],
        positionInfo: positionCompletionInfo,
    }),
    // Over the vscode theme's popups
    Prec.highest(editorTooltips),
    // No ligatures, as in VS Code.
    EditorView.theme({ ".cm-scroller": { fontVariantLigatures: "none" } }),
    EditorView.lineWrapping,
    // As in VS Code: Alt+click adds a cursor, Shift+Alt+drag selects a column.
    EditorView.clickAddsSelectionRange.of((e) => e.altKey && !e.shiftKey),
    rectangularSelection({
        eventFilter: (e) => e.altKey && e.shiftKey && e.button === 0,
    }),
    errorField,
    Prec.highest(
        keymap.of([
            {
                key: "Tab",
                run: acceptCompletion,
            },
        ]),
    ),
];
const noExtensions: Extension[] = [];

const themes = new Map<number, Extension>();
function getTheme(fontSize: number) {
    let theme = themes.get(fontSize);
    if (!theme) {
        theme = vscodeDarkInit({
            settings: {
                fontSize: `${fontSize}px`,
                fontFamily: MONO,
                background: "#1F1F1F",
                gutterBackground: "#1F1F1F",
            },
        });
        themes.set(fontSize, theme);
    }
    return theme;
}

function CppEditor({
    onChange,
    extensions = noExtensions,
    basicSetup,
    className,
    style,
    ...rest
}: CppEditorProps) {
    const [, setEditorGlobal] = useAtom(editorRefStore);
    const [code, setCode] = useAtom(codeStore);
    const [fontSize] = useAtom(editorFontSizeStore);
    const [tabSize] = useAtom(editorTabSizeStore);
    const editorError = useAtomValue(editorErrorStore);
    const editorRef = useRef<ReactCodeMirrorRef | null>(null);

    const [isEditorReady, setIsEditorReady] = useState(false);
    // Empty unless the language service is running.
    const languageService = useLanguageService();

    useEffect(() => {
        if (!editorRef.current?.view) return;
        const view = editorRef.current.view;
        if (!editorError || editorError.length === 0) {
            view.dispatch({ effects: [clearErrorsEffect.of()] });
            return;
        }

        try {
            const doc = view.state.doc;
            const effects: StateEffect<any>[] = [clearErrorsEffect.of()];

            for (const err of editorError) {
                // Safely access line to avoid out-of-bounds error
                const safeLine = Math.max(1, Math.min(err.line, doc.lines));
                const lineInfo = doc.line(safeLine);

                effects.push(
                    addErrorEffect.of({
                        pos: lineInfo.to,
                        message: err.msg,
                        severity: err.severity || "error",
                    }),
                );
            }

            view.dispatch({ effects });
        } catch (err) {
            console.error("CodeMirror error dispatch failed:", err);
        }
    }, [editorError, isEditorReady]);

    useEffect(() => {
        return () => {
            setEditorGlobal(null);
        };
    }, []);

    const defaultStore = getDefaultStore();
    useEffect(() => {
        const handleKeyDownCapture = (event: KeyboardEvent) => {
            if (event.key === "Enter" && commandKeyPress(event)) {
                event.preventDefault();
            }
            if (event.code === "KeyF" && event.altKey && event.shiftKey) {
                event.preventDefault();
            }
        };

        const handleKeyDown = (event: KeyboardEvent) => {
            const runMode = defaultStore.get(runModeStore);
            const runStatus = defaultStore.get(runStatusStore);
            if (event.key === "Enter" && commandKeyPress(event)) {
                if (runStatus !== "idle") {
                    return;
                }
                if (runMode === "single") {
                    handleRun();
                } else if (runMode === "all") {
                    handleRunAll();
                }
            }

            if (event.code === "KeyF" && event.altKey && event.shiftKey) {
                const code = defaultStore.get(codeStore);
                formatUserCode(code, "shortcut")
                    .then((formatted) => {
                        defaultStore.set(codeStore, formatted);
                    })
                    .catch(alertFormatFailed);
            }
        };

        window.addEventListener("keydown", handleKeyDownCapture, {
            capture: true,
        });
        window.addEventListener("keydown", handleKeyDown);

        return () => {
            window.removeEventListener("keydown", handleKeyDownCapture, {
                capture: true,
            });
            window.removeEventListener("keydown", handleKeyDown, {});
        };
    }, []);

    const allExtensions = useMemo(
        () => [...baseExtensions, ...extensions, languageService],
        [extensions, languageService],
    );
    const setup = useMemo(
        () => ({
            lineNumbers: true,
            foldGutter: true,
            highlightActiveLine: true,
            rectangularSelection: false,
            tabSize: tabSize,
            ...(typeof basicSetup === "object" ? basicSetup : {}),
        }),
        [tabSize, basicSetup],
    );

    const handleChange = useCallback(
        (value: string) => {
            setCode(value);
            onChange?.(value);
        },
        [onChange],
    );

    return (
        <div className="relative h-full w-full" translate="no">
            {/* <div className="absolute bottom-5 right-5 z-10">

      </div> */}

            <div className="absolute inset-0">
                <CodeMirror
                    className={className}
                    style={style}
                    value={code}
                    height="100%"
                    theme={getTheme(fontSize)}
                    ref={editorRef}
                    onCreateEditor={() => {
                        setEditorGlobal(editorRef);
                        setIsEditorReady(true);
                    }}
                    extensions={allExtensions}
                    onChange={handleChange}
                    basicSetup={setup}
                    {...rest}
                />
            </div>
        </div>
    );
}

export default CppEditor;
