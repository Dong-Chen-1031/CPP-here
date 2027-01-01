import { openEditor } from "./recorder.mjs";
import { TESTS, importTests } from "./desktop.mjs";

export async function menu({ page, e, wait, click, inspect }, name) {
    await click(page.getByText(e("commands.menuBtn")).first());
    await wait(600);
    await inspect("menu");
    await click(page.locator("[cmdk-item]").getByText(name).first());
    await wait(700);
}

export async function recordMobile(browser, options) {
    const editor = await openEditor(browser, {
        ...options,
        name: "mobile",
        viewport: { width: 390, height: 700 },
        touch: true,
    });
    const { page, text, e, wait, ready, click, type } = editor;
    const { line, suggestion, scene, cut, reloadOffline, inspect, alerts } =
        editor;
    const drawer = page.locator('[data-slot="drawer-content"]');
    const close = async () => {
        await click(drawer.getByText(e("drawer.closeBtn")));
        await drawer.waitFor({ state: "detached" });
    };
    const run = page
        .getByText(e("headerActions.runTestCases"))
        .locator("visible=true")
        .first();
    const judged = async (passed) => {
        await page
            .getByText(e("output.compiler.browser"))
            .first()
            .waitFor({ timeout: 3000 });
        await page
            .locator(".output-card.success")
            .nth(passed - 1)
            .waitFor();
        if (passed < TESTS.length)
            await page
                .locator(".output-card.fail")
                .nth(TESTS.length - passed - 1)
                .waitFor();
    };

    await editor.setUp({ fontSize: 13 });

    await scene("import", async () => {
        await wait(900);
        await importTests(page, text("landing", "story.problem.title"));
        await drawer.waitFor();
        await alerts.first().waitFor({ state: "detached" });
        await wait(1200);
    });

    await scene("write", async () => {
        await close();
        await click(line(5), { at: [0.5, 0.5] });
        await page.keyboard.press("End");
        await wait(250);
        await type("int n;\ncin >> n;\n");
        await type("vec", 110);
        await suggestion.waitFor();
        await wait(1100);
        await click(suggestion, { at: [0.3, 0.5] });
        await wait(400);
        await type("int", 80);
        await page.keyboard.press("End");
        await type(" a(n);\nfor (int &x : a) cin >> x;\nint sum = 0;\n", 36);
        await type("for (int x : a) {\nsum += x\n", 40);
        await wait(200);
        await page.keyboard.press("Backspace");
        await type('cout << sum << "\\n";', 40);
        const error = page.locator(".cm-lintRange").first();
        await error.waitFor();
        await wait(1500);
        await click(line(11), { at: [0.8, 0.5] });
        await page.keyboard.press("End");
        await wait(200);
        await type(";");
        await error.waitFor({ state: "detached" });
        await wait(1200);
    });

    await scene("compile", async () => {
        await click(run);
        await judged(2);
        await wait(2200);
    });

    await scene("test", async () => {
        const diff = drawer.getByText(e("output.showDiff"));
        await wait(500);
        await click(diff);
        await wait(600);
        await inspect("diff");
        await wait(2400);
        await page.keyboard.press("Escape");
        await drawer.waitFor({ state: "detached" });
        await wait(300);
        const word = line(9).getByText("int", { exact: true });
        const box = await word.boundingBox();
        await page.mouse.dblclick(box.x + 10, box.y + box.height / 2);
        await wait(400);
        await type("long long", 75);
        await wait(500);
        await page.keyboard.press("Escape");
        await click(run);
        await judged(3);
        await wait(2200);
    });

    await scene("local", async () => {
        await page.keyboard.press("Escape");
        await drawer.waitFor({ state: "detached" });
        await menu(editor, e("headerActions.settings"));
        const privacy = page.getByRole("switch", { name: e("privacy.label") });
        await privacy.waitFor();
        await wait(500);
        await click(privacy);
        const reload = page.getByRole("button", { name: e("privacy.reload") });
        await reload.waitFor();
        await wait(700);
        await reloadOffline(() => click(reload));
        await wait(900);
        // Changed code, or the run would reuse the last build.
        await click(line(4), { at: [0.6, 0.5] });
        await page.keyboard.press("End");
        await wait(250);
        await type("\ncin.tie(0)->sync_with_stdio(0);", 40);
        await wait(400);
        await page.keyboard.press("Escape");
        await click(run);
        await judged(3);
        await wait(1800);
    });

    await editor.picture("phone", { width: 390, height: 844 });
    await editor.save();
}
