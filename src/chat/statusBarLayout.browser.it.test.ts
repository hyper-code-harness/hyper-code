// Headless Chrome CDP regression test for #status-bar pill layout under long chat titles.
// Verifies that `#status-bar > span > span` (`quiet 1m`) never wraps or clips horizontally,
// sibling badges stay on one horizontal row, and the long agent title truncates cleanly with ellipsis.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";
import { testChrome } from "../../test/chrome/headless";

const CDP = (await testChrome()) ?? "";
const LONG_TITLE = "Investigate COV001: scripts/code_graph_search.py:1311";

type BoxMetrics = {
    width: number;
    height: number;
    left: number;
    right: number;
    top: number;
    bottom: number;
    scrollWidth: number;
    clientWidth: number;
    whiteSpace: string;
    flexShrink: string;
    overflow: string;
    textOverflow: string;
    display: string;
};

type HeaderProbe = {
    viewportWidth: number;
    chatWidth: number;
    header: BoxMetrics;
    lead: BoxMetrics;
    label: BoxMetrics;
    actions: BoxMetrics;
    badges: BoxMetrics;
    statusBar: BoxMetrics;
    pill: BoxMetrics;
    pillText: string;
    pillLineCount: number;
};

let ctx: any;
let server: ReturnType<typeof Bun.serve> | undefined;
const builtSheets: string[] = [];

beforeAll(async () => {
    if (!CDP) return;
    ctx = await mkTestCtx();
    await ctx.fns.procs.http.loadRoutes({});
    for (const style of ctx.state.procs.styles ?? []) {
        style.key = `${style.key}_sb_it_${process.pid}_${Date.now()}`;
        const built = await ctx.fns.procs.styles.build({ abs: style.abs, key: style.key, force: true });
        builtSheets.push(built);
    }
    (ctx.state.procs as any).stylesBootRebuild = true;
    server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        idleTimeout: 60,
        fetch: (req, srv) => ctx.fns.procs.http.handle({ req, server: srv }),
    });
}, 90_000);

afterAll(async () => {
    server?.stop(true);
    for (const file of builtSheets) {
        for (const f of [file, file.replace(/\.css$/, ".in.css")]) {
            await Bun.file(f).delete().catch(() => undefined);
        }
    }
});

async function openTab() {
    const target: any = await (await fetch(`${CDP}/json/new?about:blank`, { method: "PUT" })).json();
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let id = 0;
    const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
    ws.onmessage = (event) => {
        const msg = JSON.parse(String(event.data));
        const req = pending.get(msg.id);
        if (!req) return;
        clearTimeout(req.timer);
        pending.delete(msg.id);
        if (msg.error) req.reject(new Error(JSON.stringify(msg.error)));
        else req.resolve(msg.result);
    };
    const send = (method: string, params: Record<string, unknown> = {}) => new Promise<any>((resolve, reject) => {
        const reqId = ++id;
        const timer = setTimeout(() => { pending.delete(reqId); reject(new Error(`CDP timeout: ${method}`)); }, 10_000);
        pending.set(reqId, { resolve, reject, timer });
        ws.send(JSON.stringify({ id: reqId, method, params }));
    });
    const evaluate = async (expression: string) => {
        const res = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
        if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails));
        return res.result?.value;
    };
    const close = async () => {
        for (const req of pending.values()) { clearTimeout(req.timer); req.reject(new Error("Tab closed")); }
        pending.clear();
        ws.close();
        await fetch(`${CDP}/json/close/${target.id}`).catch(() => undefined);
    };
    await send("Page.enable");
    return { send, evaluate, close };
}

const probeExpr = `(() => {
    const header = document.querySelector('#chat-panel > header');
    const lead = header.querySelector('.w-pane-lead');
    const label = header.querySelector('.w-disclosure-label');
    const actions = header.querySelector('.w-pane-actions');
    const badges = header.querySelector('[data-chat-badges]');
    const statusBar = document.getElementById('status-bar');
    const pill = statusBar.querySelector(':scope > span > span');
    const measure = (el) => {
        const rect = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return {
            width: rect.width,
            height: rect.height,
            left: rect.left,
            right: rect.right,
            top: rect.top,
            bottom: rect.bottom,
            scrollWidth: el.scrollWidth,
            clientWidth: el.clientWidth,
            whiteSpace: cs.whiteSpace,
            flexShrink: cs.flexShrink,
            overflow: cs.overflow,
            textOverflow: cs.textOverflow,
            display: cs.display,
        };
    };
    const range = document.createRange();
    range.selectNodeContents(pill.firstChild);
    const pillLineCount = range.getClientRects().length;
    return {
        viewportWidth: innerWidth,
        chatWidth: document.getElementById('chat-panel').getBoundingClientRect().width,
        header: measure(header),
        lead: measure(lead),
        label: measure(label),
        actions: measure(actions),
        badges: measure(badges),
        statusBar: measure(statusBar),
        pill: measure(pill),
        pillText: pill.textContent,
        pillLineCount,
    };
})()`;

async function seedQuietAgent(withCanvasOpen = false) {
    const parent = await ctx.fns.agent.start({ model: "mock:test", title: "Parent" });
    const agent = await ctx.fns.agent.start({
        model: "mock:test",
        title: LONG_TITLE,
        workspaceDir: process.cwd(),
        parentId: parent.id,
    });
    const now = Date.now();
    await ctx.fns.procs.db.run({
        sql: "UPDATE agents SET run_state = ?, run_started_at = ? WHERE id = ?",
        params: ["running", now - 120_000, agent.id],
    });
    await ctx.fns.procs.db.run({
        sql: "INSERT INTO events(agent_id, idx, ts, type, payload) VALUES (?, 0, ?, ?, ?)",
        params: [agent.id, now - 90_000, "tool_call", "{}"],
    });
    if (withCanvasOpen) {
        await ctx.fns.canvas.show({ agentId: agent.id, kind: "html", title: "Preview", args: { html: "<p>canvas</p>" } });
    }
    return agent;
}

function assertStatusBadgeHealthy(probe: HeaderProbe, expectTitleTruncated: boolean) {
    expect(probe.pillText).toBe("quiet 1m");
    expect(probe.pill.whiteSpace).toBe("nowrap");
    expect(probe.pill.flexShrink).toBe("0");
    expect(probe.pillLineCount).toBe(1);
    expect(probe.pill.height).toBeLessThanOrEqual(28);
    expect(probe.pill.scrollWidth).toBeLessThanOrEqual(probe.pill.clientWidth);
    // Full status pill stays inside #status-bar and inside the header (no horizontal clipping).
    expect(probe.pill.left).toBeGreaterThanOrEqual(probe.statusBar.left - 1);
    expect(probe.pill.right).toBeLessThanOrEqual(probe.statusBar.right + 1);
    expect(probe.statusBar.right).toBeLessThanOrEqual(probe.header.right + 1);
    expect(probe.header.scrollWidth).toBeLessThanOrEqual(probe.header.clientWidth + 1);
    // Badge row stays single-line vertically inside the header.
    expect(probe.badges.height).toBeLessThanOrEqual(probe.header.height);
    // Title lead never overlaps actions and carries ellipsis truncation CSS.
    expect(probe.lead.right).toBeLessThanOrEqual(probe.actions.left + 1);
    expect(probe.label.whiteSpace).toBe("nowrap");
    expect(probe.label.overflow).toBe("hidden");
    expect(probe.label.textOverflow).toBe("ellipsis");
    if (expectTitleTruncated) {
        expect(probe.label.scrollWidth).toBeGreaterThan(probe.label.clientWidth);
    }
}

test.skipIf(!CDP)("long title truncates while #status-bar quiet pill stays single-line across desktop and narrow viewports", async () => {
    const agent = await seedQuietAgent(false);
    const url = `http://127.0.0.1:${server!.port}/agent/${agent.id}`;
    const tab = await openTab();
    try {
        for (const [width, expectTruncated] of [[1440, false], [1024, false], [768, true], [500, true]] as const) {
            await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
            await tab.send("Page.navigate", { url });
            let ready = false;
            for (let i = 0; i < 150; i++) {
                ready = Boolean(await tab.evaluate(
                    "document.readyState === 'complete' && !!document.querySelector('#status-bar > span > span') && [...document.querySelectorAll('link[rel=stylesheet]')].every(l => l.sheet && l.sheet.cssRules.length > 0)",
                ));
                if (ready) break;
                await Bun.sleep(25);
            }
            expect(ready).toBe(true);
            const probe: HeaderProbe = await tab.evaluate(probeExpr);
            assertStatusBadgeHealthy(probe, expectTruncated);
        }
    } finally {
        await tab.close();
    }
}, 45_000);

test.skipIf(!CDP)("open canvas split keeps #status-bar quiet pill single-line and visible inside narrow chat column", async () => {
    const agent = await seedQuietAgent(true);
    const url = `http://127.0.0.1:${server!.port}/agent/${agent.id}`;
    const tab = await openTab();
    try {
        await tab.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
        await tab.send("Page.navigate", { url });
        let ready = false;
        for (let i = 0; i < 150; i++) {
            ready = Boolean(await tab.evaluate(
                "document.readyState === 'complete' && !!document.querySelector('#status-bar > span > span') && !!document.querySelector('[data-page=\"agent\"][data-canvas-open]') && [...document.querySelectorAll('link[rel=stylesheet]')].every(l => l.sheet && l.sheet.cssRules.length > 0)",
            ));
            if (ready) break;
            await Bun.sleep(25);
        }
        expect(ready).toBe(true);
        const probe: HeaderProbe = await tab.evaluate(probeExpr);
        expect(probe.chatWidth).toBeLessThanOrEqual(450);
        assertStatusBadgeHealthy(probe, true);
    } finally {
        await tab.close();
    }
}, 45_000);
