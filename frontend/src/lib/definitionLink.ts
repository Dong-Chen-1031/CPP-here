import { jumpToDefinition, LSPPlugin } from "@codemirror/lsp-client";
import { StateEffect, StateField, type Extension } from "@codemirror/state";
import {
    Decoration,
    EditorView,
    ViewPlugin,
    type DecorationSet,
    type ViewUpdate,
} from "@codemirror/view";
import { commandKeyPress } from "@/lib/utils";

type Word = { from: number; to: number };
type Location = { uri: string };

const setLink = StateEffect.define<Word | null>();
const linkMark = Decoration.mark({ class: "cm-definition-link" });

const linkField = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(links, tr) {
        if (tr.docChanged) links = Decoration.none;
        for (const effect of tr.effects)
            if (effect.is(setLink))
                links = effect.value
                    ? Decoration.set(
                          linkMark.range(effect.value.from, effect.value.to),
                      )
                    : Decoration.none;
        return links;
    },
    provide: (field) => EditorView.decorations.from(field),
});

function wordUnder(view: EditorView, x: number, y: number): Word | null {
    const pos = view.posAtCoords({ x, y });
    if (pos === null) return null;
    // Right of a line's end still maps to its last position.
    const end = view.coordsAtPos(pos, -1);
    if (pos === view.state.doc.lineAt(pos).to && end && x > end.right)
        return null;
    return view.state.wordAt(pos);
}

/** Standard headers cannot be opened. */
async function definedHere(view: EditorView, pos: number): Promise<boolean> {
    const plugin = LSPPlugin.get(view);
    if (!plugin) return false;
    plugin.client.sync();
    const result = await plugin.client.request<
        unknown,
        Location | Location[] | null
    >("textDocument/definition", {
        textDocument: { uri: plugin.uri },
        position: plugin.toPosition(pos),
    });
    const location = Array.isArray(result) ? result[0] : result;
    return location?.uri === plugin.uri;
}

class DefinitionLink {
    private mouse: { x: number; y: number } | null = null;
    private word: Word | null = null;

    constructor(private readonly view: EditorView) {
        window.addEventListener("keydown", this.onKey);
        window.addEventListener("keyup", this.onKey);
        window.addEventListener("blur", this.hide);
    }

    private onKey = (event: KeyboardEvent) =>
        this.track(
            commandKeyPress(event) &&
                (event.key === "Meta" || event.key === "Control"),
        );

    hide = () => this.track(false);

    move(event: MouseEvent) {
        this.mouse = { x: event.clientX, y: event.clientY };
        this.track(commandKeyPress(event));
    }

    leave() {
        this.mouse = null;
        this.hide();
    }

    private track(active: boolean) {
        const word =
            active && this.mouse
                ? wordUnder(this.view, this.mouse.x, this.mouse.y)
                : null;
        if (word?.from === this.word?.from && word?.to === this.word?.to)
            return;
        this.word = word;
        if (this.view.state.field(linkField).size)
            this.view.dispatch({ effects: setLink.of(null) });
        if (!word) return;
        definedHere(this.view, word.from).then(
            (found) => {
                if (found && this.word === word)
                    this.view.dispatch({ effects: setLink.of(word) });
            },
            () => {},
        );
    }

    update(update: ViewUpdate) {
        if (update.docChanged) this.word = null;
    }

    destroy() {
        this.word = null;
        window.removeEventListener("keydown", this.onKey);
        window.removeEventListener("keyup", this.onKey);
        window.removeEventListener("blur", this.hide);
    }
}

/** Ctrl/Cmd+click jumps to the definition. */
export const definitionLink: Extension = [
    linkField,
    ViewPlugin.fromClass(DefinitionLink, {
        eventHandlers: {
            mousemove(event) {
                this.move(event);
            },
            mouseleave() {
                this.leave();
            },
            mousedown(event, view) {
                if (event.button !== 0 || !commandKeyPress(event)) return false;
                const word = wordUnder(view, event.clientX, event.clientY);
                if (!word) return false;
                this.hide();
                view.focus();
                view.dispatch({ selection: { anchor: word.from } });
                return jumpToDefinition(view);
            },
        },
    }),
    EditorView.baseTheme({
        ".cm-definition-link": {
            textDecoration: "underline 2px",
            textUnderlineOffset: "3px",
            cursor: "pointer",
        },
        // VS Code's link color.
        ".cm-definition-link, .cm-definition-link *": { color: "#4e94ce" },
    }),
];
