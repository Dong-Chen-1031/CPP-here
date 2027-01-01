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

// One mistake per line, so that each shows its message.
const BROKEN = `#include <bits/stdc++.h>
using namespace std;

int main() {
    int n;
    cin >> n;
    vector<int> a(n);
    for (int& x : a) cin >> x
    sort(a);
    cout << a[0] << "\\n";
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
        for (const key of ["testCases", "output", "editorErrors"])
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
    const one = [
        {
            id: "test-0",
            name: e("testCase.defaultName").replace("{{index}}", 1),
            input: "3\n2 3 1",
            expectedOutput: "1",
        },
    ];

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

    await page.evaluate(
        (code) => localStorage.setItem("code", JSON.stringify(code)),
        BROKEN,
    );
    await cut(async () => {
        await page.setViewportSize({ width: 820, height: 640 });
        await page.reload();
        await ready();
        await layOut({ ...panels, side: 320 });
        await warmedUp();
    });
    // The loop has to start with the caret where it ends.
    await click(editor.line(8), { at: [0.7, 0.5] });
    const code = inside(await page.locator(".cm-editor").boundingBox());
    await scene(
        "errors",
        async () => {
            const errors = page.locator(".cm-error-line-error");
            const close = page.locator(".cm-content .lucide-x");
            const run = async () => {
                await click(button(e("headerActions.runTestCases")));
                await errors.nth(1).waitFor();
                await wait(3200);
            };
            await wait(900);
            await run();
            await loopFrom();
            await click(close.last());
            await wait(300);
            await click(close.first());
            await errors.first().waitFor({ state: "detached" });
            await wait(700);
            await run();
        },
        { ...code, height: 340 },
    );

    await page.setViewportSize(viewport);
    // Hides the button's tooltip.
    await moveTo(page.locator(".cm-content"));
    await recordShare(editor, options, one, () => layOut(panels));
    await editor.save();
}
