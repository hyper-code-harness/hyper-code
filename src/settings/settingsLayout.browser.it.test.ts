// Real /settings markup + compiled production CSS in disposable headless Chrome.
// Verifies strict column alignment, @container wide/narrow layouts, form accessibility,
// and zero horizontal overflow across viewports in both light and dark themes.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { mkTestCtx } from "../_testCtx.entry";
import { hasTestChrome, requireHeadlessChrome, type HeadlessChrome } from "../../test/chrome/headless";

const repo = resolve(import.meta.dir, "../..");
let chrome: HeadlessChrome | undefined;
let server: ReturnType<typeof Bun.serve> | undefined;
let temp = "";
const pages = new Map<string, string>();

beforeAll(async () => {
    if (!hasTestChrome()) return;
    chrome = await requireHeadlessChrome();
    await mkdir(join(repo, ".test-tmp"), { recursive: true });
    temp = await mkdtemp(join(repo, ".test-tmp/settings-layout-"));
    const ctx = await mkTestCtx({ env: { HYPER_HOME: join(temp, "home"), CDP_BROWSER_URL: chrome.url } });

    // Mix of set and unset keys exercises both Save-only and Save+Clear rows side by side.
    ctx.env.OPENAI_API_KEY = "sk-fixture-openai";
    ctx.env.GROQ_API_KEY = "gsk-fixture-groq";
    delete ctx.env.ANTHROPIC_API_KEY;
    delete ctx.env.KIMI_API_KEY;
    delete ctx.env.OPENROUTER_API_KEY;

    const framework = join(repo, "src/procs");
    const pkgPath = Bun.resolveSync("@tailwindcss/cli/package.json", framework);
    const pkg = await Bun.file(pkgPath).json();
    const cli = join(dirname(pkgPath), typeof pkg.bin === "string" ? pkg.bin : pkg.bin.tailwindcss);
    const sources = ["procs/styles/$style_app.css", "w/$style_w.css", "dock/$style_dock.css", "settings/$style_settings.css"];
    const input = `@import ${JSON.stringify(Bun.resolveSync("tailwindcss/index.css", framework))} source(none);\n@plugin ${JSON.stringify(Bun.resolveSync("@tailwindcss/typography", framework))};\n@source ${JSON.stringify(join(repo, "src"))};\n${sources.map(p => `@import ${JSON.stringify(join(repo, "src", p))};`).join("\n")}`;
    await Bun.write(join(temp, "input.css"), input);
    const compile = Bun.spawn([process.execPath, cli, "-i", join(temp, "input.css"), "-o", join(temp, "style.css"), "--minify"], { stdout: "pipe", stderr: "pipe" });
    const [, error, status] = await Promise.all([new Response(compile.stdout).text(), new Response(compile.stderr).text(), compile.exited]);
    if (status !== 0) throw new Error(`Settings fixture stylesheet compilation failed: ${error}`);

    const res = await ctx.fns.procs.http.dispatch({ url: "/settings" });
    expect(res.status).toBe(200);
    const rendered = await res.text();
    const stripped = rendered
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
        .replace(/<link\b[^>]*rel="stylesheet"[^>]*>/gi, "")
        .replace("</head>", '<link rel="stylesheet" href="/style.css"></head>');

    for (const theme of ["light", "dark"] as const) {
        pages.set(
            theme,
            stripped.replace("<html", `<html data-chrome="flat" data-dock-mode="bar" data-theme="${theme}" data-w-theme="${theme}"`),
        );
    }

    server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch(req) {
            const path = new URL(req.url).pathname;
            if (path === "/style.css") return new Response(Bun.file(join(temp, "style.css")), { headers: { "content-type": "text/css; charset=utf-8" } });
            const html = pages.get(path.slice(1));
            return html ? new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } }) : new Response("Not found", { status: 404 });
        },
    });
}, 60_000);

afterAll(async () => {
    server?.stop(true);
    await chrome?.stop();
    if (temp) await rm(temp, { recursive: true, force: true });
});

async function openSettings(theme: "light" | "dark", width: number, height = 900) {
    const target = await (await fetch(`${chrome!.url}/json/new?about:blank`, { method: "PUT" })).json() as { id: string; webSocketDebuggerUrl: string };
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let id = 0;
    const pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void; timer: ReturnType<typeof setTimeout> }>();
    ws.onmessage = event => {
        const msg = JSON.parse(String(event.data));
        const job = pending.get(msg.id);
        if (!job) return;
        clearTimeout(job.timer);
        pending.delete(msg.id);
        if (msg.error) job.reject(new Error(JSON.stringify(msg.error)));
        else job.resolve(msg.result);
    };
    const send = (method: string, params: Record<string, unknown> = {}) => new Promise<any>((resolve, reject) => {
        const key = ++id;
        const timer = setTimeout(() => { pending.delete(key); reject(new Error(`CDP timeout: ${method}`)); }, 5_000);
        pending.set(key, { resolve, reject, timer });
        ws.send(JSON.stringify({ id: key, method, params }));
    });
    const evaluate = async (expression: string) => {
        const ans = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
        if (ans.exceptionDetails) throw new Error(JSON.stringify(ans.exceptionDetails));
        return ans.result?.value;
    };
    const close = async () => {
        for (const job of pending.values()) { clearTimeout(job.timer); job.reject(new Error("Tab closed")); }
        pending.clear();
        ws.close();
        await fetch(`${chrome!.url}/json/close/${target.id}`);
    };
    try {
        await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
        await send("Page.navigate", { url: `http://127.0.0.1:${server!.port}/${theme}` });
        const deadline = Date.now() + 5_000;
        while (!(await evaluate(`document.readyState === 'complete' && !!document.querySelector('[data-settings-keys]')`))) {
            if (Date.now() > deadline) throw new Error("Settings fixture did not load");
            await Bun.sleep(20);
        }
        await evaluate("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))");
        return { evaluate, send, close };
    } catch (err) {
        await close();
        throw err;
    }
}

const measureScript = `(() => {
    const doc = document.documentElement;
    const main = document.getElementById("main");
    const wrap = document.querySelector(".settings-keys-wrap");
    const keys = document.querySelector("[data-settings-keys]");
    const rows = [...document.querySelectorAll(".settings-key-row")].map(form => {
        const rowRect = form.getBoundingClientRect();
        const meta = form.querySelector(".settings-key-meta");
        const label = form.querySelector("label");
        const prefix = form.querySelector(".settings-key-prefix");
        const input = form.querySelector("input[name='value']");
        const status = form.querySelector(".settings-key-status");
        const save = form.querySelector("[data-action='save-env']");
        const clear = form.querySelector("[data-action='clear-env']");
        const box = el => {
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) };
        };
        return {
            provider: form.getAttribute("data-provider"),
            row: box(form),
            meta: box(meta),
            labelFor: label?.getAttribute("for"),
            inputId: input?.id,
            labelCount: input?.labels?.length ?? 0,
            autocomplete: input?.getAttribute("autocomplete"),
            spellcheck: input?.getAttribute("spellcheck"),
            prefix: box(prefix),
            input: box(input),
            status: box(status),
            save: box(save),
            clear: box(clear),
        };
    });
    const bg = getComputedStyle(document.querySelector(".w-page[data-page='settings']")).backgroundColor;
    const inputStyle = getComputedStyle(document.querySelector(".settings-key-field"));
    return {
        docOverflow: doc.scrollWidth - doc.clientWidth,
        mainOverflow: main ? main.scrollWidth - main.clientWidth : 0,
        keysOverflow: keys ? keys.scrollWidth - keys.clientWidth : 0,
        wrapWidth: Math.round(wrap.getBoundingClientRect().width),
        pageBg: bg,
        inputBg: inputStyle.backgroundColor,
        rows,
    };
})()`;

test.skipIf(!hasTestChrome())("desktop widths align all 5 API key inputs and Save buttons strictly with zero overflow", async () => {
    for (const theme of ["light", "dark"] as const) {
        for (const width of [900, 1024, 1280, 1440]) {
            const tab = await openSettings(theme, width);
            try {
                const m = await tab.evaluate(measureScript);
                expect(m.docOverflow).toBeLessThanOrEqual(0);
                expect(m.mainOverflow).toBeLessThanOrEqual(0);
                expect(m.keysOverflow).toBeLessThanOrEqual(0);
                expect(m.wrapWidth).toBeGreaterThanOrEqual(640);
                expect(m.rows.length).toBe(5);

                const inputLefts = m.rows.map((r: any) => r.input.left);
                const inputWidths = m.rows.map((r: any) => r.input.width);
                const saveLefts = m.rows.map((r: any) => r.save.left);
                const statusLefts = m.rows.map((r: any) => r.status.left);

                // Zero jagged misalignment across all 5 rows (even when some rows have Clear).
                expect(Math.max(...inputLefts) - Math.min(...inputLefts)).toBeLessThanOrEqual(1);
                expect(Math.max(...inputWidths) - Math.min(...inputWidths)).toBeLessThanOrEqual(1);
                expect(Math.max(...saveLefts) - Math.min(...saveLefts)).toBeLessThanOrEqual(1);
                expect(Math.max(...statusLefts) - Math.min(...statusLefts)).toBeLessThanOrEqual(1);

                for (const r of m.rows) {
                    // Single-line wide layout: meta sits left of input, prefix stays inside column and never clips.
                    expect(r.meta.right).toBeLessThanOrEqual(r.input.left);
                    expect(r.prefix.right).toBeLessThanOrEqual(r.input.left);
                    expect(r.prefix.right).toBeLessThanOrEqual(r.row.right);
                    expect(r.save.right).toBeLessThanOrEqual(r.row.right);
                    // Consistent --w-control (28px) height on both input and Save button.
                    expect(r.input.height).toBe(28);
                    expect(r.save.height).toBe(28);
                    // Explicit label association and safe input attributes.
                    expect(r.labelFor).toBe(r.inputId);
                    expect(r.labelCount).toBe(1);
                    expect(r.autocomplete).toBe("off");
                    expect(r.spellcheck).toBe("false");
                }

                // Theme tokens visibly resolve to light vs dark surfaces.
                expect(m.inputBg).toBe(theme === "dark" ? "rgb(31, 36, 48)" : "rgb(255, 255, 255)");
            } finally {
                await tab.close();
            }
        }
    }
}, 60_000);

test.skipIf(!hasTestChrome())("narrow panes (< 640px) stack each provider into 2 tidy lines with aligned inputs and zero overflow", async () => {
    for (const theme of ["light", "dark"] as const) {
        for (const width of [420, 560]) {
            const tab = await openSettings(theme, width);
            try {
                const m = await tab.evaluate(measureScript);
                expect(m.docOverflow).toBeLessThanOrEqual(0);
                expect(m.mainOverflow).toBeLessThanOrEqual(0);
                expect(m.keysOverflow).toBeLessThanOrEqual(0);
                expect(m.wrapWidth).toBeLessThan(640);
                expect(m.rows.length).toBe(5);

                const inputLefts = m.rows.map((r: any) => r.input.left);
                const inputWidths = m.rows.map((r: any) => r.input.width);
                const saveLefts = m.rows.map((r: any) => r.save.left);

                expect(Math.max(...inputLefts) - Math.min(...inputLefts)).toBeLessThanOrEqual(1);
                expect(Math.max(...inputWidths) - Math.min(...inputWidths)).toBeLessThanOrEqual(1);
                expect(Math.max(...saveLefts) - Math.min(...saveLefts)).toBeLessThanOrEqual(1);

                for (const r of m.rows) {
                    // 2-line stacked layout: input sits cleanly below meta, aligned horizontally with Save.
                    expect(r.input.top).toBeGreaterThanOrEqual(r.meta.bottom - 1);
                    expect(Math.abs(r.input.top - r.save.top)).toBeLessThanOrEqual(2);
                    expect(r.input.right).toBeLessThanOrEqual(r.save.left);
                    expect(r.save.right).toBeLessThanOrEqual(r.row.right);
                    expect(r.input.height).toBe(28);
                    expect(r.save.height).toBe(28);
                }

                // Clicking a <label> focuses its associated password input.
                const focusedId = await tab.evaluate(`(() => {
                    document.querySelector('label[for="env-key-kimi"]').click();
                    return document.activeElement?.id ?? "";
                })()`);
                expect(focusedId).toBe("env-key-kimi");
            } finally {
                await tab.close();
            }
        }
    }
}, 60_000);

test.skipIf(!hasTestChrome())("768px viewport has zero horizontal overflow in light and dark themes", async () => {
    for (const theme of ["light", "dark"] as const) {
        const tab = await openSettings(theme, 768);
        try {
            const m = await tab.evaluate(measureScript);
            expect(m.docOverflow).toBeLessThanOrEqual(0);
            expect(m.mainOverflow).toBeLessThanOrEqual(0);
            expect(m.keysOverflow).toBeLessThanOrEqual(0);
            expect(m.rows.length).toBe(5);
            const inputLefts = m.rows.map((r: any) => r.input.left);
            const inputWidths = m.rows.map((r: any) => r.input.width);
            expect(Math.max(...inputLefts) - Math.min(...inputLefts)).toBeLessThanOrEqual(1);
            expect(Math.max(...inputWidths) - Math.min(...inputWidths)).toBeLessThanOrEqual(1);
        } finally {
            await tab.close();
        }
    }
}, 20_000);
