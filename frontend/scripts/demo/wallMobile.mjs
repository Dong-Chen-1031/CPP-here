import { openEditor } from "./recorder.mjs";
import { menu } from "./mobile.mjs";
import { UNDO, UNTIDY, recordShare } from "./wall.mjs";

export async function recordWallMobile(browser, options) {
    const editor = await openEditor(browser, {
        ...options,
        name: "wall-mobile",
        viewport: { width: 390, height: 560 },
        touch: true,
    });
    const { page, e, wait, click, scene, loopFrom } = editor;

    await editor.setUp({ code: UNTIDY, fontSize: 12 });
    await scene("format", async () => {
        const format = async () => {
            await wait(1000);
            await menu(editor, e("headerActions.formatCode"));
            await wait(1700);
        };
        await format();
        await loopFrom();
        await wait(600);
        await click(page.locator(UNDO));
        await format();
    });

    await recordShare(editor, options, []);
    await editor.save();
}
