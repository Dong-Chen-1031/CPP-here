import { openEditor } from "./recorder.mjs";

export const UNTIDY = `#include <bits/stdc++.h>
using namespace std;
int main(){
int n;cin>>n;
map<int,int>cnt;
for(int i=0;i<n;i++){int x;cin>>x;cnt[x]++;}
for(auto&[k,v]:cnt)if(v>1){
cout<<k<<" "<<v<<"\\n";}
}
`;

// Each test case meets its own end.
const FAILING = `#include <bits/stdc++.h>
using namespace std;

vector<vector<int>> seen;

int main() {
    string s;
    cin >> s;
    if (s == "slow")
        for (volatile int i = 0;; i = i + 1);
    if (s == "big")
        while (true) seen.emplace_back(1 << 20, 1);
    if (s == "crash") abort();
    cout << s << "\\n";
}
`;

export const UNDO = "button:visible:has([class*='lucide-undo'])";

const SHARED = {
    code: `#include <bits/stdc++.h>
using namespace std;

int main() {
    int a, b;
    cin >> a >> b;
    cout << gcd(a, b) << "\\n";
}
`,
    inputData: "12 18",
    outputData: [],
};

async function openLink({ page, e, wait, ready, cut }, { origin }, prepare) {
    let hidden;
    await cut(async () => {
        await page.goto(`${origin}/editor/?shareId=demo`);
        await ready();
        await page.getByText(e("shareReceive.title")).waitFor();
        // The dialog blocks the mouse.
        hidden = await page.addStyleTag({
            content: `body { pointer-events: auto !important; }
                [data-slot^="alert-dialog"] { display: none !important; }`,
        });
        await prepare?.();
        await wait(500);
    });
    return () => hidden.evaluate((style) => style.remove());
}

export async function recordShare(editor, options, testCase, prepare) {
    const { page, e, wait, click, scene, alerts, loopFrom } = editor;
    await page.route("**/shared/**", async (route) => {
        // Any faster and the button flickers.
        await wait(500);
        await route.fulfill({ json: { ...SHARED, testCase } });
    });
    await page.evaluate(() => {
        for (const key of ["testCases", "output"])
            localStorage.setItem(key, "[]");
    });
    const receive = async () => {
        await wait(1600);
        await click(
            page.getByRole("button", { name: e("shareReceive.receive") }),
        );
        await wait(1900);
        await click(alerts.first());
        await alerts.first().waitFor({ state: "detached" });
        await wait(1200);
    };
    const show = await openLink(editor, options, prepare);
    await show();
    await wait(500);
    await scene("share", async () => {
        await receive();
        const showAgain = await openLink(editor, options, prepare);
        await loopFrom();
        await wait(900);
        await showAgain();
        await receive();
    });
}

function inside({ x, y, width, height }, border = 0) {
    const [left, top] = [Math.ceil(x + border), Math.ceil(y + border)];
    return {
        x: left,
        y: top,
        width: Math.floor(x + width - border) - left,
        height: Math.floor(y + height - border) - top,
    };
}

export async function recordWall(browser, options) {
    const viewport = { width: 820, height: 540 };
    const editor = await openEditor(browser, {
        ...options,
        name: "wall",
        viewport,
    });
    const {
        page,
        e,
        wait,
        ready,
        warmedUp,
        setUp,
        alerts,
        moveTo,
        click,
        scene,
        cut,
        layOut,
        loopFrom,
        takePicture,
    } = editor;
    const button = (name) =>
        page.getByText(name).locator("visible=true").first();
    const tests = ["slow", "big", "crash"].map((input, i) => ({
        id: `test-${i}`,
        name: e("testCase.defaultName").replace("{{index}}", i + 1),
        input,
        expectedOutput: input,
    }));
    const one = tests.slice(0, 1);

    await setUp({ code: UNTIDY, fontSize: 14, timeLimit: 1, testCases: one });
    const panels = { side: 300, input: 150, tests: 150 };
    await layOut(panels);

    await scene("format", async () => {
        const format = async () => {
            await wait(1200);
            await click(button(e("headerActions.formatCode")));
            await wait(2000);
        };
        await format();
        await loopFrom();
        await wait(600);
        await click(page.locator(UNDO));
        await format();
    });

    await page.setViewportSize({ width: 820, height: 900 });
    const settings = page.getByRole("dialog");
    await click(page.locator("button:visible:has(svg.lucide-settings)"));
    await settings.waitFor();
    await wait(500);
    const version = settings.getByRole("combobox").first();
    await scene(
        "version",
        async () => {
            const open = async () => {
                await wait(700);
                await click(version);
                await wait(1100);
            };
            const choose = async (name) => {
                await click(page.getByRole("option", { name }));
                await wait(1300);
            };
            await open();
            await choose("C++ 23");
            await loopFrom();
            await open();
            await takePicture();
            await choose("C++ 17");
            await open();
            await choose("C++ 23");
        },
        inside(await settings.boundingBox()),
    );
    await page.keyboard.press("Escape");
    await wait(300);
    await page.keyboard.press("Escape");
    await settings.waitFor({ state: "detached" });

    // Off camera: other code, and wider side panels.
    await page.evaluate(
        ([code, tests]) => {
            localStorage.setItem("code", JSON.stringify(code));
            localStorage.setItem("testCases", JSON.stringify(tests));
        },
        [FAILING, tests],
    );
    await cut(async () => {
        await page.setViewportSize({ width: 820, height: 640 });
        await page.reload();
        await ready();
        await layOut({ side: 470, input: 100, tests: 150 });
        await warmedUp();
    });
    const output = page
        .locator('[data-slot="resizable-panel"]:visible .border-2')
        .last();
    await scene(
        "errors",
        async () => {
            const run = async () => {
                await click(button(e("headerActions.runTestCases")));
                const last = page.getByText("RuntimeError");
                await last.waitFor({ state: "detached" });
                await last.waitFor();
                await wait(2600);
                // The messages can be over the output, for much longer than it
                // takes to read it.
                await alerts.evaluateAll((all) => {
                    for (const alert of all) alert.click();
                });
                await alerts.first().waitFor({ state: "detached" });
            };
            await run();
            await loopFrom();
            await wait(600);
            await run();
        },
        // Without its border: the page draws its own.
        inside(await output.boundingBox(), 2),
    );

    await page.setViewportSize(viewport);
    // Hides the button's tooltip.
    await moveTo(page.locator(".cm-content"));
    await recordShare(editor, options, one, () => layOut(panels));
    await editor.save();
}
