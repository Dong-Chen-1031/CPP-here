import { openEditor } from "./recorder.mjs";

const CODE = `#include <bits/stdc++.h>
using namespace std;

int main() {
    int a, b;
    cin >> a >> b;
    
}
`;

const TESTS = [
    ["12 18", "6"],
    ["35 64", "1"],
    ["1024 768", "256"],
];

export async function recordHeroMobile(browser, options) {
    const editor = await openEditor(browser, {
        ...options,
        name: "hero-mobile",
        viewport: { width: 390, height: 560 },
        touch: true,
    });
    const { page, e, wait, click, type, line, scene } = editor;

    await editor.setUp({
        code: CODE,
        fontSize: 13,
        testCases: TESTS.map(([input, expectedOutput], i) => ({
            id: `test-${i}`,
            name: e("testCase.defaultName").replace("{{index}}", i + 1),
            input,
            expectedOutput,
        })),
    });
    await click(line(7), { at: [0.5, 0.5] });
    await page.keyboard.press("End");
    await wait(300);
    await scene("run", async () => {
        await wait(700);
        await type('cout << gcd(a, b) << "\\n";', 75);
        await page.keyboard.press("Escape");
        await wait(500);
        await click(
            page
                .getByText(e("headerActions.runTestCases"))
                .locator("visible=true")
                .first(),
        );
        await page.locator(".output-card.success").nth(2).waitFor();
        await wait(3200);
    });
    await editor.save();
}
