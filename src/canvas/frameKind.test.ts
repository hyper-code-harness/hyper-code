import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkTestCtx } from "../_testCtx.entry";

// A kind as a plugin would declare it: its own sandboxed page (frame) and its own popup function.
function testKind(ctx: any, extra: Record<string, unknown> = {}) {
    ctx.state.canvas.kinds["demo.page"] = {
        name: "demo.page", module: "demo", rel: "demo/$canvas_page.ts", liveState: true,
        render: (c: any, o: any) => c.fns.canvas.frameTag({ agentId: o.agentId, item: o.item }),
        frame: async (_c: any, o: any) => ({ html: `<main id="demo">${o.item.args.name}</main>`, data: { hello: o.item.args.name, tricky: "</script><b>" } }),
        ...extra,
    };
}

test("a kind with `frame` gets its own sandboxed page with the bridge, its data and no way out", async () => {
    const ctx: any = await mkTestCtx();
    testKind(ctx);
    const a = await ctx.fns.agent.start({ model: "mock:test" });
    const it = await ctx.fns.canvas.show({ agentId: a.id, kind: "demo.page", title: "Demo", args: { name: "World" } });
    const panel = await ctx.fns.canvas.panelHtml({ agentId: a.id });
    expect(panel).toContain(`<iframe data-canvas-frame="${it.id}" sandbox="allow-scripts`);
    expect(panel).not.toContain("allow-same-origin");
    expect(panel).not.toContain("data-canvas-popup");   // this kind declares no popup
    const frame = await ctx.fns.procs.http.dispatch({ method: "GET", url: `http://localhost/canvas/${a.id}/item/${it.id}/frame` });
    expect(frame.status).toBe(200);
    const csp = frame.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("sandbox allow-scripts");
    expect(csp).not.toContain("allow-same-origin");
    expect(csp).toContain("connect-src 'none'");
    const doc = await frame.text();
    expect(doc).toContain('<main id="demo">World</main>');
    expect(doc).toContain('"hello":"World"');
    expect(doc).not.toContain('"tricky":"</script>');   // data cannot close the bridge script
    expect(doc.indexOf("window.hyper")).toBeLessThan(doc.indexOf('<main id="demo">'));
    for (const api of ["setState(patch)", "ping(text,data)", "popup(params,at)", "reload()"]) expect(doc).toContain(api);
    // a frame that throws shows the error, escaped, instead of a broken tab
    testKind(ctx, { frame: async () => { throw new Error("no <design>"); } });
    const broken = await (await ctx.fns.canvas.htmlFrame({ agentId: a.id, itemId: it.id })).text();
    expect(broken).toContain("demo.page: no &lt;design&gt;");
    // a kind without a page of its own has no frame
    const file = await ctx.fns.canvas.show({ agentId: a.id, args: { path: "package.json" } });
    expect((await ctx.fns.canvas.htmlFrame({ agentId: a.id, itemId: file.id })).status).toBe(404);
});

test("a tab's popup is drawn only by the function its kind declares, with the tab's own agent and item", async () => {
    const ctx: any = await mkTestCtx();
    const calls: any[] = [];
    ctx.state.registry.demo = { popup: async (c: any, _s: any, opts: any) => { calls.push(opts); if (opts.fail) throw new Error("nope"); return c.fns.ui.popupContent({ title: "Demo", kind: "anchored", html: `<p>${c.fns.w.escape({ text: opts.what })}</p>` }); } };
    testKind(ctx, { popup: "demo.popup" });
    const a = await ctx.fns.agent.start({ model: "mock:test" });
    const it = await ctx.fns.canvas.show({ agentId: a.id, kind: "demo.page", title: "Demo", args: { name: "World" } });
    expect(await ctx.fns.canvas.panelHtml({ agentId: a.id })).toContain("data-canvas-popup");
    const post = (itemId: number, params: unknown) => { const body = new FormData(); body.set("params", typeof params === "string" ? params : JSON.stringify(params)); return ctx.fns.procs.http.dispatch({ method: "POST", url: `http://localhost/canvas/${a.id}/item/${itemId}/popup`, body }); };
    const res = await post(it.id, { what: "<row>", agentId: "forged", itemId: 1, method: "agent.delete" });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('data-popup-kind="anchored"');
    expect(html).toContain("<p>&lt;row&gt;</p>");
    expect(calls).toEqual([{ what: "<row>", method: "agent.delete", agentId: a.id, itemId: it.id }]);
    expect((await post(it.id, { fail: true })).status).toBe(400);
    expect((await post(it.id, "[1,2]")).status).toBe(400);
    expect((await post(it.id, JSON.stringify({ big: "x".repeat(5000) }))).status).toBe(400);
    expect((await post(999999, {})).status).toBe(404);
    // a kind that declares no popup (an html page the agent wrote) cannot open one
    const page = await ctx.fns.canvas.show({ agentId: a.id, kind: "html", title: "Board", args: { html: "<p>x</p><script>1</script>" } });
    expect((await post(page.id, { what: "x" })).status).toBe(404);
    testKind(ctx, { popup: "demo.missing" });
    expect((await post(it.id, {})).status).toBe(404);
});

test("frame icons: the font inlined and only the icons the page names", async () => {
    const ctx: any = await mkTestCtx();
    const runtime = mkdtempSync(join(tmpdir(), "hyper-runtime-"));
    try {
        ctx.state.registry.procs.project.runtimeDir = () => runtime;
        // nothing cached yet: no icons, and no failure
        expect(await ctx.fns.canvas.frameIcons({ text: '<i class="ph ph-user"></i>' })).toBe("");
        mkdirSync(join(runtime, "vendor"));
        writeFileSync(join(runtime, "vendor", "phosphor.css"), `@font-face { font-family: "Phosphor"; src: url("phosphor.woff2") format("woff2"); }\n.ph {\n  font-family: "Phosphor" !important;\n  line-height: 1;\n}\n.ph.ph-user:before {\n  content: "\\e4c2";\n}\n.ph.ph-warning:before {\n  content: "\\e4e0";\n}\n.ph.ph-acorn:before {\n  content: "\\eb9a";\n}\n`);
        writeFileSync(join(runtime, "vendor", "phosphor.woff2"), Buffer.from("font-bytes"));
        const css = await ctx.fns.canvas.frameIcons({ text: '<i class="w-icon ph ph-user"></i> "icon":"ph-warning" ph-nosuch' });
        expect(css).toContain(`src:url(data:font/woff2;base64,${Buffer.from("font-bytes").toString("base64")})`);
        expect(css).toContain('font-family: "Phosphor" !important');
        expect(css).toContain('.ph.ph-user:before{content:"\\e4c2"}');
        expect(css).toContain('.ph.ph-warning:before{content:"\\e4e0"}');
        expect(css).not.toContain("ph-acorn");
        expect(css).not.toContain("ph-nosuch");
        expect(css).not.toContain("url(\"phosphor.woff2\")");   // a frame cannot fetch it
        expect(await ctx.fns.canvas.frameIcons({ text: "<p>no icons here</p>" })).toBe("");
        // a framed page gets them in its head
        ctx.state.canvas.kinds["demo.page"] = { name: "demo.page", module: "demo", rel: "x", render: () => "", frame: async () => ({ html: '<i class="ph ph-user"></i>' }) };
        const a = await ctx.fns.agent.start({ model: "mock:test" });
        const it = await ctx.fns.canvas.show({ agentId: a.id, kind: "demo.page", title: "Icons", args: {} });
        expect(await (await ctx.fns.canvas.htmlFrame({ agentId: a.id, itemId: it.id })).text()).toContain('.ph.ph-user:before{content:"\\e4c2"}');
    } finally { rmSync(runtime, { recursive: true, force: true }); }
});
