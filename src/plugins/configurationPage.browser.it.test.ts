// Real headless Chrome CDP regression test for /plugins/:name Settings & Overview UI.
// Compiles production CSS (app.css, w.css, plugins.css) and checks rendered geometry, borders,
// visual button hierarchy, aligned boolean switches, and zero horizontal overflow.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { testChrome } from "../../test/chrome/headless";
import buildStyle from "../procs/styles/build";
import wEscape from "../w/escape";
import wMarks from "../w/marks";
import wHooks from "../w/hooks";
import wActionAttrs from "../w/actionAttrs";
import wIcon from "../w/icon";
import wKbd from "../w/kbd";
import wButton from "../w/button";
import configurationPage from "./configurationPage";
import detailRoute from "./$route_$name_GET";

const CDP = (await testChrome()) ?? "";
let server: ReturnType<typeof Bun.serve>;
let origin: string;
const builtStyleFiles: string[] = [];

const sampleConfig = {
    name: "code-safety",
    widget: null,
    secrets: [],
    settings: [
        {
            name: "codeSafety.enabled",
            key: "enabled",
            module: "codeSafety",
            descriptor: {
                type: "boolean",
                title: "Enable Code Safety",
                description: "Turn deterministic code analysis and agent write guards on or off.",
                env: "HYPER_CODE_SAFETY_ENABLED",
            },
            currentValue: true,
            source: "default" as const,
            secret: false,
            configured: true,
        },
        {
            name: "codeSafety.guardWrites",
            key: "guardWrites",
            module: "codeSafety",
            descriptor: {
                type: "boolean",
                title: "Guard agent code writes",
                description: "Verify edits automatically after the agent writes source files.",
                env: "HYPER_CODE_SAFETY_GUARD_WRITES",
            },
            currentValue: true,
            source: "db" as const,
            secret: false,
            configured: true,
        },
        {
            name: "codeSafety.projectRoot",
            key: "projectRoot",
            module: "codeSafety",
            descriptor: {
                type: "string",
                title: "Project root",
                description: "Workspace path inspected by Code Safety checks.",
                env: "HYPER_CODE_SAFETY_PROJECT_ROOT",
            },
            currentValue: "/workspace/project",
            source: "default" as const,
            secret: false,
            configured: true,
        },
        {
            name: "codeSafety.failThreshold",
            key: "failThreshold",
            module: "codeSafety",
            descriptor: {
                type: "enum",
                title: "Fail threshold",
                description: "Minimum issue severity that fails a quality gate check.",
                options: ["error", "warning", "info"],
                env: "HYPER_CODE_SAFETY_FAIL_THRESHOLD",
            },
            currentValue: "error",
            source: "db" as const,
            secret: false,
            configured: true,
        },
        {
            name: "codeSafety.timeoutMs",
            key: "timeoutMs",
            module: "codeSafety",
            descriptor: {
                type: "number",
                title: "Timeout (ms)",
                description: "Maximum time allowed for a single static analysis check.",
                min: 1000,
                max: 120000,
            },
            currentValue: 15000,
            source: "env" as const,
            secret: false,
            configured: true,
        },
    ],
};

beforeAll(async () => {
    if (!CDP) return;
    const repoRoot = resolve(import.meta.dir, "../..");
    const styleCtx = {
        state: { procs: {} },
        fns: {
            procs: {
                project: { projectRoot: () => repoRoot },
                modules: { discover: async () => [{ dir: join(repoRoot, "src") }] },
                log: { debug: () => {}, warn: () => {} },
            },
        },
    } as unknown as Context;
    const key = `plugins-settings-browser-${process.pid}-${Date.now()}`;
    const sheets = new Map<string, string>();
    for (const [name, source] of [
        ["app", "../procs/styles/$style_app.css"],
        ["w", "../w/$style_w.css"],
        ["plugins", "./$style_plugins.css"],
    ]) {
        const cssPath = await buildStyle(styleCtx, null, { abs: join(import.meta.dir, source!), key: `${key}-${name}`, force: true });
        sheets.set(`/css/${name}.css`, cssPath);
        builtStyleFiles.push(cssPath, cssPath.replace(/\.css$/, ".in.css"));
    }

    const pluginModule = {
        name: "code-safety",
        label: "Code Safety",
        dir: "/project/plugins/code-safety",
        source: "user",
        description: "Deterministic quality gates, findings, and impact analysis.",
        icon: "ph-shield-check",
        plugin: true,
        optional: true,
        fns: ["codeSafety.check"],
        routes: [],
        namespaces: ["codeSafety"],
        skill: null,
    };

    const routeCtx = {
        fns: {
            procs: {
                modules: { list: () => [pluginModule] },
                project: { projectRoot: () => "/project" },
            },
            w: {} as any,
            runtime: { docs: { get: () => ({ name: "codeSafety.check", summary: "Run check", doc: "", paramsSchema: null, returnType: "void" }) } },
            markdown: { render: () => "" },
            plugins: {
                configuration: async () => sampleConfig,
                configurationPage: async (opts: { name: string }) => configurationPage(routeCtx, null, opts),
                readMetadata: async () => ({
                    homepage: "https://docs.example.com",
                    author: { name: "Example Org", url: "https://example.com" },
                }),
                clonePanel: async () => "",
            },
        },
    } as unknown as Context;
    (routeCtx.fns as any).w = {
        escape: (opts: any) => wEscape(routeCtx, null, opts),
        marks: (opts: any) => wMarks(routeCtx, null, opts),
        hooks: (opts: any) => wHooks(routeCtx, null, opts),
        actionAttrs: (opts: any) => wActionAttrs(routeCtx, null, opts),
        icon: (opts: any) => wIcon(routeCtx, null, opts),
        kbd: (opts: any) => wKbd(routeCtx, null, opts),
        button: (opts: any) => wButton(routeCtx, null, opts),
    };

    server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch: async (request) => {
            const url = new URL(request.url);
            const sheetPath = sheets.get(url.pathname) ?? (url.pathname === "/plugins/plugins.css" ? sheets.get("/css/plugins.css") : undefined);
            if (sheetPath) return new Response(Bun.file(sheetPath), { headers: { "content-type": "text/css; charset=utf-8" } });
            if (url.pathname === "/plugins/code-safety") {
                const theme = url.searchParams.get("theme") === "dark" ? "dark" : "light";
                const page = await detailRoute(routeCtx, null, { req: request, params: { name: "code-safety" } });
                if (page instanceof Response) return page;
                const html = `<!doctype html><html lang="en" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${Bun.escapeHTML(page.title)}</title><link rel="stylesheet" href="/css/app.css"><link rel="stylesheet" href="/css/w.css"><link rel="stylesheet" href="/css/plugins.css"></head><body class="bg-base-100 text-base-content"><main>${page.main}</main></body></html>`;
                return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
            }
            return new Response("Not found", { status: 404 });
        },
    });
    origin = `http://127.0.0.1:${server.port}`;
}, 90_000);

afterAll(async () => {
    server?.stop(true);
    await Promise.all(builtStyleFiles.map((file) => rm(file, { force: true })));
});

async function withTab<T>(url: string, width: number, fn: (evaluate: (expr: string) => Promise<any>) => Promise<T>): Promise<T> {
    const target = await (await fetch(`${CDP}/json/new?about:blank`, { method: "PUT" })).json() as { id: string; webSocketDebuggerUrl: string };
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
    try {
        await send("Page.enable");
        await send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
        const loaded = new Promise<void>((resolve) => {
            const prev = ws.onmessage;
            ws.onmessage = (event) => {
                const msg = JSON.parse(String(event.data));
                if (msg.method === "Page.loadEventFired") resolve();
                prev?.call(ws, event);
            };
        });
        await send("Page.navigate", { url });
        await loaded;
        await evaluate(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`);
        return await fn(evaluate);
    } finally {
        for (const req of pending.values()) { clearTimeout(req.timer); req.reject(new Error("Tab closed")); }
        pending.clear();
        ws.close();
        await fetch(`${CDP}/json/close/${target.id}`);
    }
}

for (const theme of ["light", "dark"] as const) {
    for (const width of [560, 1280] as const) {
        test.skipIf(!CDP)(`settings tab geometry, borders, switches and button hierarchy (${theme}, ${width}px)`, async () => {
            const metrics = await withTab(`${origin}/plugins/code-safety?tab=settings&theme=${theme}`, width, (evaluate) => evaluate(`(() => {
                const doc = document.documentElement;
                const cfg = document.querySelector('.pl-cfg');
                const select = document.getElementById('codeSafety.failThreshold');
                const textInput = document.getElementById('codeSafety.projectRoot');
                const numInput = document.getElementById('codeSafety.timeoutMs');
                const sw = document.getElementById('codeSafety.enabled');
                const swLabel = document.querySelector('label[for="codeSafety.enabled"]');
                const swRowHead = sw.closest('.pl-cfg-row-head');
                const resetBtn = document.querySelector('.pl-cfg-reset');
                const saveBtn = document.querySelector('.pl-cfg-save');

                const selStyle = getComputedStyle(select);
                const inpStyle = getComputedStyle(textInput);
                const resetStyle = getComputedStyle(resetBtn);
                const saveStyle = getComputedStyle(saveBtn);
                const swStyle = getComputedStyle(sw);

                const selRect = select.getBoundingClientRect();
                const inpRect = textInput.getBoundingClientRect();
                const numRect = numInput.getBoundingClientRect();
                const swRect = sw.getBoundingClientRect();
                const swLabelRect = swLabel.getBoundingClientRect();
                const swHeadRect = swRowHead.getBoundingClientRect();
                const resetRect = resetBtn.getBoundingClientRect();
                const saveRect = saveBtn.getBoundingClientRect();

                // Click label to verify switch toggles interactively
                const beforeChecked = sw.checked;
                swLabel.click();
                const afterLabelClick = sw.checked;
                sw.click();
                const afterSwitchClick = sw.checked;

                return {
                    docScrollWidth: doc.scrollWidth,
                    docClientWidth: doc.clientWidth,
                    cfgScrollWidth: cfg.scrollWidth,
                    cfgClientWidth: cfg.clientWidth,
                    selectBorderWidth: parseFloat(selStyle.borderTopWidth),
                    selectBorderStyle: selStyle.borderTopStyle,
                    selectBorderRadius: parseFloat(selStyle.borderTopLeftRadius),
                    selectHeight: selRect.height,
                    inputBorderWidth: parseFloat(inpStyle.borderTopWidth),
                    inputBorderRadius: parseFloat(inpStyle.borderTopLeftRadius),
                    inputHeight: inpRect.height,
                    numHeight: numRect.height,
                    selectLeft: selRect.left,
                    inputLeft: inpRect.left,
                    resetBg: resetStyle.backgroundColor,
                    saveBg: saveStyle.backgroundColor,
                    resetHeight: resetRect.height,
                    saveHeight: saveRect.height,
                    switchRole: sw.getAttribute('role'),
                    switchWidth: swRect.width,
                    switchHeight: swRect.height,
                    switchBg: swStyle.backgroundColor,
                    switchTop: swRect.top,
                    switchLabelTop: swLabelRect.top,
                    switchRight: swRect.right,
                    switchHeadRight: swHeadRect.right,
                    switchLeft: swRect.left,
                    switchLabelRight: swLabelRect.right,
                    beforeChecked,
                    afterLabelClick,
                    afterSwitchClick,
                };
            })()`));

            // Zero horizontal overflow
            expect(metrics.docScrollWidth).toBeLessThanOrEqual(metrics.docClientWidth);
            expect(metrics.cfgScrollWidth).toBeLessThanOrEqual(metrics.cfgClientWidth);

            // Bordered <select> matching .w-input height, border, radius, and left alignment
            expect(metrics.selectBorderWidth).toBeGreaterThanOrEqual(1);
            expect(metrics.selectBorderStyle).toBe("solid");
            expect(metrics.selectBorderRadius).toBe(metrics.inputBorderRadius);
            expect(Math.abs(metrics.selectHeight - metrics.inputHeight)).toBeLessThanOrEqual(1);
            expect(Math.abs(metrics.numHeight - metrics.inputHeight)).toBeLessThanOrEqual(1);
            expect(Math.abs(metrics.selectLeft - metrics.inputLeft)).toBeLessThanOrEqual(1);

            // Reset override visually secondary and smaller than primary Save settings
            expect(metrics.resetBg).not.toBe(metrics.saveBg);
            expect(metrics.resetHeight).toBeLessThan(metrics.saveHeight);

            // Boolean switch renders inline on the header row (not floating below description) and toggles
            expect(metrics.switchRole).toBe("switch");
            expect(metrics.switchWidth).toBeGreaterThanOrEqual(28);
            expect(metrics.switchHeight).toBeGreaterThanOrEqual(16);
            expect(Math.abs(metrics.switchTop - metrics.switchLabelTop)).toBeLessThanOrEqual(12);
            expect(metrics.switchLeft).toBeGreaterThan(metrics.switchLabelRight);
            expect(metrics.beforeChecked).toBe(true);
            expect(metrics.afterLabelClick).toBe(false);
            expect(metrics.afterSwitchClick).toBe(true);
        }, 30_000);
    }
}

test.skipIf(!CDP)("overview tab renders clickable Homepage and Author links without overflow", async () => {
    const res = await withTab(`${origin}/plugins/code-safety?tab=overview&theme=light`, 560, (evaluate) => evaluate(`(() => {
        const links = [...document.querySelectorAll('dl a[target="_blank"]')].map(a => ({
            href: a.getAttribute('href'),
            rel: a.getAttribute('rel'),
            text: a.textContent.trim(),
        }));
        return {
            links,
            scrollWidth: document.documentElement.scrollWidth,
            clientWidth: document.documentElement.clientWidth,
        };
    })()`));
    expect(res.scrollWidth).toBeLessThanOrEqual(res.clientWidth);
    expect(res.links).toEqual([
        { href: "https://docs.example.com", rel: "noopener noreferrer", text: "https://docs.example.com" },
        { href: "https://example.com", rel: "noopener noreferrer", text: "Example Org" },
    ]);
}, 30_000);
