import { EditorView } from "@codemirror/view";
import { StateField, StateEffect } from "@codemirror/state";
import { Decoration, type DecorationSet, WidgetType } from "@codemirror/view";
import { getDefaultStore } from "jotai";
import { editorErrorStore } from "@/store/atom";
import { editorFontSizeStore } from "@/store/configStore";
import { addAlert } from "@/lib/alert";
import i18next from "i18next";

type Severity = "error" | "warning" | "info";

interface ErrorDiagnostic {
    pos: number;
    message: string;
    severity: Severity;
}

export const addErrorEffect = StateEffect.define<ErrorDiagnostic>();
export const clearErrorsEffect = StateEffect.define<void>();
export const clearErrorAtLineEffect = StateEffect.define<number>();

class ErrorWidget extends WidgetType {
    // toDOM() runs on every render of the widget, so the font-size subscription
    // it registers has to be released in destroy() — otherwise every compile
    // error leaks a subscription that keeps its detached DOM node alive.
    private unsubFontSize?: () => void;

    constructor(
        readonly message: string,
        readonly severity: Severity = "error",
    ) {
        super();
    }

    eq(other: ErrorWidget) {
        return (
            other.message === this.message && other.severity === this.severity
        );
    }

    toDOM(view: EditorView): HTMLElement {
        const wrap = document.createElement("div");
        const severity = this.severity;
        const fontSize = getDefaultStore().get(editorFontSizeStore);

        // Padding, not margin: CodeMirror measures a block widget without its
        // margins, which would misalign the line numbers below.
        wrap.className = "py-1";
        const box = document.createElement("div");
        box.className = `flex items-center gap-2.5 py-0 pl-3 pr-1 rounded-md border border-border bg-popover text-popover-foreground shadow-sm animate-in fade-in zoom-in-95 duration-200`;
        box.style.transitionProperty = "opacity, box-shadow, scale";
        wrap.appendChild(box);
        this.unsubFontSize?.();
        this.unsubFontSize = getDefaultStore().sub(editorFontSizeStore, () => {
            const fontSize = getDefaultStore().get(editorFontSizeStore);
            wrap.style.fontSize = `${fontSize}px`;
            wrap.querySelectorAll("svg").forEach((icon) => {
                icon.style.width = `${fontSize * 1.3}px`;
                // icon.style.height = `${fontSize * 2}px`;
            });
        });
        wrap.style.fontSize = `${fontSize}px`;

        const dotColours: Record<Severity, string> = {
            error: "bg-destructive",
            warning: "bg-warning",
            info: "bg-[oklch(0.68_0.15_244)]",
        };
        const dot = document.createElement("span");
        dot.className = `size-[7px] flex-shrink-0 rounded-full ${dotColours[severity]}`;

        const textWrap = document.createElement("div");
        textWrap.className = "flex-1 leading-relaxed py-1 whitespace-pre-wrap";
        textWrap.textContent = this.message;

        const actionWrap = document.createElement("div");
        actionWrap.className = "flex items-center ml-2 space-x-1";
        const copyBtn = document.createElement("div");
        copyBtn.className =
            "flex-shrink-0 cursor-pointer text-muted-foreground hover:text-foreground transition-colors px-1";
        const copy = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-copy-icon lucide-copy "><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>`;
        copyBtn.innerHTML = copy;
        copyBtn.onclick = async (e) => {
            e.stopPropagation();
            try {
                await navigator.clipboard.writeText(this.message);
            } catch {
                addAlert({
                    title: i18next.t("editor:output.copyFailedTitle"),
                    description: i18next.t(
                        "editor:output.copyFailedDescription",
                    ),
                    variant: "destructive",
                });
                return;
            }
            copyBtn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-check"><path d="M20 6 9 17l-5-5"/></svg>`;

            const fontSize = getDefaultStore().get(editorFontSizeStore);
            copyBtn.querySelectorAll("svg").forEach((icon) => {
                icon.style.width = `${fontSize * 1.3}px`;
            });

            setTimeout(() => {
                copyBtn.innerHTML = copy;
                copyBtn.querySelectorAll("svg").forEach((icon) => {
                    icon.style.width = `${fontSize * 1.3}px`;
                });
            }, 1500);
        };

        const closeBtn = document.createElement("div");
        closeBtn.className =
            "flex-shrink-0 cursor-pointer text-muted-foreground hover:text-foreground transition-colors px-1";
        closeBtn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-x-icon lucide-x "><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>`;

        closeBtn.onclick = (e) => {
            e.stopPropagation();
            const pos = view.posAtDOM(wrap);
            if (pos !== null) {
                // Find the line from pos
                const line = view.state.doc.lineAt(pos);

                // Remove locally from view
                view.dispatch({
                    effects: clearErrorAtLineEffect.of(line.number),
                });

                // Remove globally from atom state
                const store = getDefaultStore();
                store.set(editorErrorStore, (prev) => {
                    return prev.filter((err) => err.line !== line.number);
                });
            }
        };

        actionWrap.appendChild(copyBtn);
        actionWrap.appendChild(closeBtn);

        box.appendChild(dot);
        box.appendChild(textWrap);
        box.appendChild(actionWrap);
        wrap.querySelectorAll("svg").forEach((icon) => {
            icon.style.width = `${fontSize * 1.3}px`;
            // icon.style.height = `${fontSize * 2}px`;
        });
        return wrap;
    }

    destroy() {
        this.unsubFontSize?.();
        this.unsubFontSize = undefined;
    }

    get estimatedHeight() {
        return -1;
    }
    ignoreEvent() {
        return false;
    }
}

export const errorField = StateField.define<DecorationSet>({
    create() {
        return Decoration.none;
    },
    update(underlines, tr) {
        underlines = underlines.map(tr.changes);

        if (tr.docChanged) {
            tr.changes.iterChangedRanges((fromA, toA, fromB, toB) => {
                const line = tr.state.doc.lineAt(fromB);
                underlines = underlines.update({
                    filter: (from, to) => {
                        return to < line.from || from > line.to;
                    },
                });
            });
        }

        for (let e of tr.effects) {
            if (e.is(addErrorEffect)) {
                const { pos, message, severity } = e.value;
                const line = tr.state.doc.lineAt(pos);
                const deco = Decoration.widget({
                    widget: new ErrorWidget(message, severity),
                    side: 1,
                    block: true,
                });
                // The whole line, edge to edge, not only its text.
                const lineMark = Decoration.line({
                    attributes: { class: `cm-error-line-${severity}` },
                });
                underlines = underlines.update({
                    add: [lineMark.range(line.from), deco.range(line.to)],
                });
            } else if (e.is(clearErrorsEffect)) {
                underlines = Decoration.none;
            } else if (e.is(clearErrorAtLineEffect)) {
                // e.value is the line number provided when clicking close
                const line = tr.state.doc.line(e.value);
                underlines = underlines.update({
                    filter: (from, to) => {
                        return to < line.from || from > line.to;
                    },
                });
            }
        }
        return underlines;
    },
    provide: (f) => EditorView.decorations.from(f),
});
