// The editor's popups in the site's style, instead of CodeMirror's and
// lsp-client's light-grey base themes.
import type { Rect } from "@codemirror/view";
import { EditorView } from "@codemirror/view";

/** Like --font-jetbrains, which only exists as a class. */
export const MONO =
    'var(--font-jetbrains-mono), "Consolas", "Liberation Mono", ui-monospace, "PingFang TC", "Microsoft JhengHei", "Noto Sans TC", monospace';

const surface = {
    backgroundColor: "var(--popover)",
    color: "var(--popover-foreground)",
    border: "1px solid var(--border)",
    borderRadius: "calc(var(--radius) - 2px)",
    boxShadow: "0 8px 24px oklch(0 0 0 / 0.45)",
};

export const editorTooltips = EditorView.theme(
    {
        ".cm-tooltip": {
            ...surface,
            fontFamily: MONO,
            fontVariantLigatures: "none",
            fontSize: "0.92em",
            lineHeight: "1.5",
        },
        ".cm-tooltip .cm-tooltip-arrow:before, .cm-tooltip .cm-tooltip-arrow:after":
            { display: "none" },

        ".cm-tooltip.cm-tooltip-autocomplete": { padding: "4px" },
        ".cm-tooltip.cm-tooltip-autocomplete > ul": {
            fontFamily: MONO,
            maxHeight: "16em",
            minWidth: "16em",
            maxWidth: "min(40em, 90vw)",
        },
        ".cm-tooltip.cm-tooltip-autocomplete > ul > li": {
            display: "flex",
            alignItems: "baseline",
            gap: "0.6em",
            padding: "2px 8px",
            borderRadius: "calc(var(--radius) - 4px)",
            lineHeight: "1.6",
        },
        ".cm-tooltip-autocomplete ul li[aria-selected]": {
            backgroundColor: "var(--accent)",
            color: "var(--accent-foreground)",
        },
        ".cm-tooltip-autocomplete-disabled ul li[aria-selected]": {
            backgroundColor: "oklch(1 0 0 / 5%)",
        },
        ".cm-completionIcon": {
            width: "1em",
            padding: "0",
            marginRight: "0",
            opacity: "0.55",
            textAlign: "center",
            flexShrink: "0",
        },
        ".cm-completionLabel": { flexShrink: "0" },
        ".cm-completionMatchedText": {
            textDecoration: "none",
            fontWeight: "700",
            color: "oklch(0.82 0.11 240)",
        },
        ".cm-completionDetail": {
            marginLeft: "auto",
            paddingLeft: "1.5em",
            fontStyle: "normal",
            color: "var(--muted-foreground)",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
        },
        ".cm-tooltip.cm-completionInfo": {
            padding: "8px 12px",
            maxWidth: "min(32em, 60vw)",
        },
        ".cm-completionInfo.cm-completionInfo-right": { marginLeft: "4px" },
        ".cm-completionInfo.cm-completionInfo-left": { marginRight: "4px" },
        ".cm-completionInfo.cm-completionInfo-below": { marginTop: "4px" },
        ".cm-completionInfo.cm-completionInfo-hidden": { visibility: "hidden" },

        ".cm-tooltip-hover": {
            maxWidth: "min(40em, 90vw)",
            maxHeight: "min(24em, 50vh)",
            overflowY: "auto",
        },
        ".cm-lsp-documentation": {
            padding: "8px 12px",
            fontFamily: MONO,
            "& h1, & h2, & h3, & h4": {
                fontSize: "1em",
                fontWeight: "700",
                margin: "0 0 4px",
            },
            "& p": { margin: "4px 0" },
            "& ul": {
                margin: "4px 0",
                paddingLeft: "1.25em",
                listStyle: "disc",
            },
            "& hr": {
                border: "none",
                borderTop: "1px solid var(--border)",
                margin: "8px -12px",
            },
            "& code": {
                fontFamily: "inherit",
                border: "none",
                padding: "0",
                background: "none",
                fontSize: "1em",
                color: "oklch(0.86 0.09 200)",
            },
            "& pre": {
                fontFamily: "inherit",
                margin: "6px 0 0",
                padding: "6px 8px",
                borderRadius: "calc(var(--radius) - 4px)",
                backgroundColor: "oklch(0.145 0 0 / 0.6)",
                whiteSpace: "pre-wrap",
                overflowX: "auto",
            },
            "& pre code": { color: "inherit" },
            "& > :first-child": { marginTop: "0" },
            "& > :last-child": { marginBottom: "0" },
        },
        // The info box's pre-line would show the Markdown's trailing newline.
        ".cm-completionInfo .cm-lsp-documentation": {
            padding: "0",
            whiteSpace: "normal",
        },

        ".cm-lsp-signature-tooltip": {
            padding: "6px 10px",
            maxWidth: "min(40em, 90vw)",
            overflowY: "auto",
            "& .cm-lsp-signature": {
                display: "inline",
                textIndent: "0",
                paddingLeft: "0",
            },
            "& .cm-lsp-active-parameter": {
                fontWeight: "700",
                color: "oklch(0.82 0.11 240)",
            },
            "& .cm-lsp-documentation": {
                padding: "4px 0 0",
                fontSize: "0.9em",
                color: "var(--muted-foreground)",
            },
        },
        ".cm-lsp-signature-multiple": { paddingLeft: "10px" },
        ".cm-lsp-signature-tooltip .cm-lsp-signature-num": {
            position: "static",
            display: "inline-block",
            marginRight: "0.75em",
            fontSize: "0.85em",
            color: "var(--muted-foreground)",
        },

        ".cm-tooltip-lint": { padding: "4px", maxWidth: "min(40em, 90vw)" },
        ".cm-diagnostic": {
            padding: "6px 10px",
            marginLeft: "0",
            borderLeft: "none",
            whiteSpace: "pre-wrap",
            "&::before": {
                content: '""',
                display: "inline-block",
                width: "7px",
                height: "7px",
                marginRight: "8px",
                verticalAlign: "0.1em",
                borderRadius: "50%",
                backgroundColor: "var(--muted-foreground)",
            },
        },
        ".cm-diagnostic-error::before": {
            backgroundColor: "var(--destructive)",
        },
        ".cm-diagnostic-warning::before": { backgroundColor: "var(--warning)" },
        ".cm-diagnostic-info::before": {
            backgroundColor: "oklch(0.68 0.15 244)",
        },
        ".cm-diagnostic + .cm-diagnostic": { marginTop: "4px" },
        ".cm-diagnosticAction": {
            marginLeft: "0",
            marginTop: "6px",
            marginRight: "6px",
            padding: "1px 8px",
            border: "1px solid var(--border)",
            borderRadius: "calc(var(--radius) - 4px)",
            backgroundColor: "var(--secondary)",
            color: "var(--secondary-foreground)",
            font: "inherit",
            fontSize: "0.9em",
        },
        ".cm-diagnosticSource": { color: "var(--muted-foreground)" },

        ".cm-panels": {
            backgroundColor: "var(--popover)",
            color: "var(--popover-foreground)",
            fontFamily: MONO,
        },
        ".cm-panels.cm-panels-bottom": { borderTop: "1px solid var(--border)" },
        ".cm-panel.cm-lsp-rename-panel": {
            padding: "6px 10px",
            "& input": {
                ...surface,
                boxShadow: "none",
                backgroundColor: "var(--background)",
                padding: "2px 8px",
                margin: "0 6px",
                font: "inherit",
                outline: "none",
            },
            "& input:focus": { borderColor: "var(--ring)" },
            "& button[type=submit]": {
                display: "inline-block",
                padding: "2px 12px",
                border: "1px solid var(--border)",
                borderRadius: "calc(var(--radius) - 4px)",
                backgroundColor: "var(--secondary)",
                backgroundImage: "none",
                color: "var(--secondary-foreground)",
                font: "inherit",
                fontSize: "0.9em",
                cursor: "pointer",
            },
            "& button[type=submit]:hover": { backgroundColor: "var(--accent)" },
        },
        ".cm-lsp-reference-panel": {
            fontFamily: MONO,
            padding: "4px",
            maxHeight: "160px",
            // Focused for the arrow keys; the selected line shows where.
            outline: "none",
            "& .cm-lsp-reference-file": {
                padding: "2px 8px",
                color: "var(--muted-foreground)",
            },
            "& .cm-lsp-reference": {
                padding: "1px 8px",
                borderRadius: "calc(var(--radius) - 4px)",
            },
            "& .cm-lsp-reference[aria-selected]": {
                backgroundColor: "var(--accent)",
            },
        },
    },
    { dark: true },
);

const GAP = 4;
// Below the list the docs scroll, so they only need room for a few lines.
const MIN_BELOW = 80;

// Completion docs beside the list, else below it, else hidden (CodeMirror's
// default covers the list on phones). visibility, so it can still be measured.
export function positionCompletionInfo(
    _view: EditorView,
    list: Rect,
    option: Rect,
    info: Rect,
    space: Rect,
): { style?: string; class?: string } {
    const width = info.right - info.left;
    const height = info.bottom - info.top;
    const right = space.right - list.right - GAP;
    const left = list.left - space.left - GAP;
    if (width <= right || width <= left) {
        const top =
            Math.max(space.top, Math.min(option.top, space.bottom - height)) -
            list.top;
        const side = width <= right ? "right" : "left";
        return {
            style: `top: ${top}px; max-width: ${Math.min(400, side === "right" ? right : left)}px`,
            class: `cm-completionInfo-${side}`,
        };
    }
    const listWidth = list.right - list.left;
    const free = space.bottom - list.bottom - GAP;
    const style = `top: ${list.bottom - list.top}px; left: 0; max-width: ${listWidth}px`;
    if (free < MIN_BELOW) return { style, class: "cm-completionInfo-hidden" };
    return {
        style: `${style}; max-height: ${free}px; overflow-y: auto`,
        class: "cm-completionInfo-below",
    };
}
