// FUNCTIONAL test in a real (headless) Chrome: pressing Enter in a chat input
// card's free-text field ("other option") submits the form with the typed value
// instead of cancelling it, while clicking Cancel still cancels (including when
// a required field is empty). Skipped without Chrome.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";
import { testChrome } from "../../test/chrome/headless";

const CDP = (await testChrome()) ?? "";
const ctx: any = await mkTestCtx({ env: { HYPER_OAUTH_ENCRYPTION_KEY: Buffer.alloc(32, 21).toString("base64") } });
let server: ReturnType<typeof Bun.serve>;

beforeAll(async () => {
    await ctx.fns.procs.http.loadRoutes({});
    (ctx.state.procs as any).stylesBootRebuild = true;
    server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        idleTimeout: 60,
        fetch: (req, srv) => ctx.fns.procs.http.handle({ req, server: srv }),
    });
});
afterAll(() => server?.stop(true));

async function withTab<T>(url: string, run: (helpers: {
    evaluate: (expression: string) => Promise<any>;
    until: (expression: string) => Promise<any>;
    click: (selector: string) => Promise<void>;
    type: (text: string) => Promise<void>;
    enter: () => Promise<void>;
}) => Promise<T>): Promise<T> {
    const tab: any = await (await fetch(`${CDP}/json/new?${encodeURIComponent(url)}`, { method: "PUT" })).json();
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
    let n = 0;
    const pending = new Map<number, (v: any) => void>();
    ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); pending.get(m.id)?.(m); };
    const send = (method: string, params: Record<string, unknown> = {}) => new Promise<any>((ok) => {
        pending.set(++n, ok);
        ws.send(JSON.stringify({ id: n, method, params }));
    });
    const evaluate = async (expression: string) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
    const until = async (expression: string) => {
        let now: any = null;
        for (let i = 0; i < 200; i++) {
            now = await evaluate(expression);
            if (now) break;
            await Bun.sleep(50);
        }
        return now;
    };
    const mouse = (type: string, x: number, y: number) => send("Input.dispatchMouseEvent", {
        type, x, y, button: type === "mouseMoved" ? "none" : "left", clickCount: type === "mouseMoved" ? 0 : 1,
    });
    const click = async (selector: string) => {
        await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: "center" })`);
        const at = await evaluate(`(() => { const b = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
        await mouse("mouseMoved", at.x, at.y);
        await mouse("mousePressed", at.x, at.y);
        await mouse("mouseReleased", at.x, at.y);
    };
    const type = (text: string) => send("Input.insertText", { text }).then(() => undefined);
    const enter = async () => {
        await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
        await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    };
    try {
        await send("Emulation.setFocusEmulationEnabled", { enabled: true });
        await send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
        return await run({ evaluate, until, click, type, enter });
    } finally {
        ws.close();
        await fetch(`${CDP}/json/close/${tab.id}`).catch(() => null);
    }
}

test.skipIf(!CDP)("Enter in choice 'other' input submits the typed answer instead of cancelling, and Cancel click cancels cleanly", async () => {
    const agent = await ctx.fns.agent.start({ model: "mock:test" });
    await ctx.fns.session.save({ agent });

    const withPick = await ctx.fns.input.request({
        agentId: agent.id,
        kind: "choice",
        title: "Choose approach",
        spec: { options: ["Alpha", "Beta"], allowOther: true },
    });
    const otherOnly = await ctx.fns.input.request({
        agentId: agent.id,
        kind: "choice",
        title: "Custom note",
        spec: { options: ["One", "Two"], allowOther: true },
    });
    const toCancel = await ctx.fns.input.request({
        agentId: agent.id,
        kind: "choice",
        title: "Abort this one",
        spec: { options: ["Yes", "No"], allowOther: true },
    });
    const secretCancel = await ctx.fns.input.request({
        agentId: agent.id,
        kind: "secret",
        title: "Optional token",
        spec: { saveAs: "secret://test/cancelled-token" },
    });

    await withTab(`http://127.0.0.1:${server.port}/agent/${agent.id}`, async ({ evaluate, until, click, type, enter }) => {
        expect(await until(`!!(window.htmx && document.querySelector('#input-${withPick.id} input[name="other"]') && document.querySelector('#input-${secretCancel.id} [data-action="input-cancel"]'))`)).toBe(true);

        // 1. Pick an option, type into "other", press Enter -> must submit with both pick and other.
        await click(`#input-${withPick.id} input[name="pick"][value="Alpha"]`);
        await click(`#input-${withPick.id} input[name="other"]`);
        await type("ship on Friday");
        await enter();
        expect(await until(`document.querySelector('#input-${withPick.id}')?.dataset.inputState === 'submitted'`)).toBe(true);
        expect(await evaluate(`document.querySelector('#input-${withPick.id}')?.textContent`)).toContain("ship on Friday");

        const row1 = await ctx.fns.input.get({ id: withPick.id });
        expect(row1.state).toBe("submitted");
        expect(row1.result).toEqual({ value: "Alpha", other: "ship on Friday" });

        // 2. Type only into "other" without picking a radio, press Enter -> must submit with other.
        await click(`#input-${otherOnly.id} input[name="other"]`);
        await type("neither option");
        await enter();
        expect(await until(`document.querySelector('#input-${otherOnly.id}')?.dataset.inputState === 'submitted'`)).toBe(true);

        const row2 = await ctx.fns.input.get({ id: otherOnly.id });
        expect(row2.state).toBe("submitted");
        expect(row2.result).toEqual({ other: "neither option" });

        // 3. Explicit Cancel click on choice cancels cleanly (even with text typed in the field).
        await click(`#input-${toCancel.id} input[name="other"]`);
        await type("discard me");
        await click(`#input-${toCancel.id} [data-action="input-cancel"]`);
        expect(await until(`document.querySelector('#input-${toCancel.id}')?.dataset.inputState === 'cancelled'`)).toBe(true);

        const row3 = await ctx.fns.input.get({ id: toCancel.id });
        expect(row3.state).toBe("cancelled");
        expect(row3.result).toBeNull();

        // 4. Explicit Cancel click on secret cancels cleanly even though the required password input is empty.
        await click(`#input-${secretCancel.id} [data-action="input-cancel"]`);
        expect(await until(`document.querySelector('#input-${secretCancel.id}')?.dataset.inputState === 'cancelled'`)).toBe(true);

        const row4 = await ctx.fns.input.get({ id: secretCancel.id });
        expect(row4.state).toBe("cancelled");
        expect(row4.result).toBeNull();
    });
}, 60_000);
