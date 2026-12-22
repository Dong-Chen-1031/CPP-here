import { openEditor } from "./recorder.mjs";

export const TESTS = [
    ["2\n1 2\n", "1\n3\n"],
    ["2\n10 -4\n", "10\n6\n"],
    ["2\n2000000000 2000000000\n", "2000000000\n4000000000\n"],
].map(([input, output]) => ({ input, output }));

export const importTests = (page, name) =>
    page.evaluate(
        ([name, tests]) =>
            window.dispatchEvent(
                new CustomEvent("ext", {
                    detail: { name, tests },
                    cancelable: true,
                }),
            ),
        [name, TESTS],
    );

export async function recordDesktop(browser, options) {
    const viewport = { width: 1080, height: 800 };
    const editor = await openEditor(browser, {
        ...options,
        name: "desktop",
        viewport,
    });
    const { page, text, e, wait, ready, mouse, moveTo, click, type } = editor;
    const { line, suggestion, scene, cut, reloadOffline, layOut } = editor;
    const button = (name) => page.getByRole("button", { name }).first();
    const passed = (n) =>
        page
            .getByText(
                e("testCase.summary")
                    .replace("{{passed}}", n)
                    .replace("{{total}}", TESTS.length),
            )
            .first()
            .waitFor();
    const finished = () =>
        page
            .getByText(e("output.compiler.browser"))
            .waitFor({ timeout: 3000 })
            .then(() => page.locator(".output-card").first().waitFor());
    const panels = { side: 416, input: 148, tests: 244 };

    await editor.setUp();
    await layOut(panels);

    await scene("import", async () => {
        await wait(900);
        await importTests(page, text("landing", "story.problem.title"));
        await wait(6000);
    });

    await scene("write", async () => {
        await click(line(5), { at: [0.3, 0.6] });
        await page.keyboard.press("End");
        await wait(250);
        await type("int n;\ncin >> n;\n");
        await type("vec", 110);
        await suggestion.waitFor();
        await wait(1300);
        await page.keyboard.press("Tab");
        await wait(500);
        await type("int", 80);
        await page.keyboard.press("End");
        await type(" a(n);\nfor (int &x : a) cin >> x;\nint sum = 0;\n", 36);
        await type("for (int x : a) {\nsum += x\n", 40);
        // Without the semicolon the editor indents this line one level more.
        await wait(200);
        await page.keyboard.press("Backspace");
        await type('cout << sum << "\\n";', 40);
        const error = page.locator(".cm-lintRange").first();
        await error.waitFor();
        await wait(400);
        await moveTo(error);
        await page.locator(".cm-tooltip-hover").waitFor();
        await wait(1800);
        const statement = line(11);
        await click(statement, { at: [0.6, 0.5] });
        await page.keyboard.press("End");
        await wait(200);
        await type(";");
        await error.waitFor({ state: "detached" });
        await wait(1200);
    });

    const run = button(e("headerActions.runTestCases"));
    await scene("compile", async () => {
        await click(run);
        await passed(2);
        await wait(1800);
    });

    await scene("test", async () => {
        const diff = page.getByText(e("output.showDiff"));
        await click(diff);
        await wait(500);
        for (let i = 0; i < 12; i++) {
            await page.mouse.wheel(0, 14);
            await wait(24);
        }
        await wait(2600);
        const word = line(9);
        const box = await word.boundingBox();
        await moveTo(word, { at: [60 / box.width, 0.5] });
        await page.mouse.dblclick(mouse.x, mouse.y);
        await wait(400);
        await type("long long", 75);
        await wait(500);
        await page.keyboard.press("Escape");
        await click(run);
        await finished();
        await passed(3);
        await wait(1800);
    });

    await scene("local", async () => {
        await click(button(e("headerActions.settings")));
        const privacy = page.getByRole("switch", { name: e("privacy.label") });
        await privacy.waitFor();
        await wait(700);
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
        await finished();
        await passed(3);
        await wait(1500);
    });

    await editor.save();
}
