// agent.answerHtml / markdown.snapshotFences / the snapshot route against the real registry and the test database.
import { describe, test, expect, beforeAll } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

let ctx: any;
let runs = 0;
let lastSession: any = null;

beforeAll(async () => {
    ctx = await mkTestCtx();
    // markdown.render itself is stubbed by the fixture; these tests are about the real one.
    ctx.state.registry.markdown.render = (await import("../markdown/render")).default;
    ctx.state.registry.markdown.highlight = async (_c: any, _s: any, { code }: any) => `<pre><code>${Bun.escapeHTML(String(code))}</code></pre>`;
    ctx.state.markdown ??= {};
    ctx.state.markdown.fences = {
        // A world-dependent block: counts its runs, sees the session, can emit hostile HTML.
        live: { lang: "live", module: "t", rel: "t", snapshot: true, render: async (_c: any, session: any, { source }: any) => {
            runs++; lastSession = session;
            if (source === "boom") throw new Error("renderer exploded");
            if (source === "evil") return `<p>run ${runs}</p><script>alert(1)</script><img src=x onerror="alert(2)">`;
            return `<p>run ${runs} in ${session?.agent?.workspaceDir ?? "none"}</p>`;
        } },
        // A pure block: drawn from its text on every read, never framed.
        pure: { lang: "pure", module: "t", rel: "t", render: async (_c: any, _s: any, { source }: any) => `<div class="pure">${Bun.escapeHTML(source)}</div>` },
        // Snapshot only for some blocks of the language, like vega-lite eval.
        mixed: { lang: "mixed", module: "t", rel: "t", snapshot: ({ info }: any) => info.includes("eval"), render: async () => { runs++; return `<p>mixed ${runs}</p>`; } },
    };
    await ctx.fns.procs.db.run({ sql: "INSERT INTO agents (id, title, model, workspace_dir, created_at, updated_at) VALUES ('snap', 't', 'mock:x', '/tmp/snap-ws', 1, 1)", params: [] });
});

const answer = (text: string, extra: any = {}) => ({ type: "assistant", idx: 5, ts: 1_700_000_000_000, text, ...extra });

describe("snapshot blocks", () => {
    test("snapshotFences runs only snapshot blocks, once, with the session it is called with", async () => {
        runs = 0;
        const agentCtx = Object.create(ctx); agentCtx.session = { agent: { id: "snap", workspaceDir: "/tmp/snap-ws" } };
        const text = "a\n\n```live\nx\n```\n\n```pure\ny\n```\n\n```mixed\nplain\n```\n\n```mixed eval\nz\n```\n\n```live\nx\n```";
        const snaps = await agentCtx.fns.markdown.snapshotFences({ source: text });
        expect(Object.keys(snaps).length).toBe(2); // live x (twice, same hash) + mixed eval
        expect(runs).toBe(2);
        expect(Object.values(snaps).join()).toContain("in /tmp/snap-ws");
    });

    test("display shows the stored original in a frame and never runs the block", async () => {
        const text = "before\n\n```live\nx\n```\n\nafter";
        const [block] = ctx.fns.markdown.fenceBlocks({ source: text });
        runs = 0;
        const html = await ctx.fns.agent.answerHtml({ event: answer(text, { snapshots: { [block.hash]: "<p>ORIGINAL</p>" } }), agentId: "snap", interactive: true });
        expect(runs).toBe(0);
        expect(html).toContain('class="md-snapshot" data-state="original"');
        expect(html).toContain("ORIGINAL");
        expect(html).toContain("snapshot");
        expect(html).toContain('hx-post="/agent/snap/snapshot"');
        expect(html).toContain("before");
        expect(html).toContain("after");
        expect(html).not.toContain("\uE000");
    });

    test("an old answer without a snapshot shows the code, marked, without running", async () => {
        runs = 0;
        const html = await ctx.fns.agent.answerHtml({ event: answer("```live\nsecret-code()\n```"), agentId: "snap", interactive: true });
        expect(runs).toBe(0);
        expect(html).toContain('data-state="missing"');
        expect(html).toContain("no snapshot");
        expect(html).toContain("secret-code()");
    });

    test("pure blocks render on read and are not framed; mixed language frames only its snapshot blocks", async () => {
        runs = 0;
        const html = await ctx.fns.agent.answerHtml({ event: answer("```pure\nhello\n```\n\n```mixed\nq\n```\n\n```mixed eval\nw\n```"), agentId: "snap" });
        expect(html).toContain("hello");
        expect(html.match(/class="md-snapshot"/g)?.length).toBe(1);
        expect(runs).toBe(1); // the plain mixed block rendered on read; the eval one did not run
    });

    test("stored snapshot HTML is sanitized on display (web and mobile share the path)", async () => {
        const text = "```live\nx\n```";
        const [block] = ctx.fns.markdown.fenceBlocks({ source: text });
        const html = await ctx.fns.agent.answerHtml({ event: answer(text, { snapshots: { [block.hash]: '<p>ok</p><script>alert(1)</script><img src=x onerror="alert(2)"><a href="javascript:alert(3)">l</a>' } }), agentId: "snap" });
        expect(html).toContain("ok");
        expect(html).not.toMatch(/<script|onerror|javascript:/i);
        // Without interactive (mobile) there is no button.
        expect(html).not.toContain("hx-post");
    });

    test("a respondHtml answer is its stored HTML, sanitized", async () => {
        const html = await ctx.fns.agent.answerHtml({ event: answer("t", { terminal: true, html: "<p><b>yes</b></p><script>x()</script>" }), agentId: "snap" });
        expect(html).toContain("<b>yes</b>");
        expect(html).not.toContain("<script");
    });

    test("raw HTML in Markdown is sanitized", async () => {
        const html = await ctx.fns.agent.answerHtml({ event: answer('hi <img src=x onerror="alert(1)"> <script>bad()</script>'), agentId: "snap" });
        expect(html).not.toMatch(/onerror|<script/i);
    });

    test("a snapshot block inside a list item is still framed", async () => {
        const text = "- item\n\n  ```live\n  x\n  ```\n";
        const blocks = ctx.fns.markdown.fenceBlocks({ source: text });
        const snaps = Object.fromEntries(blocks.map((b: any) => [b.hash, "<p>NESTED</p>"]));
        expect(blocks.length).toBe(1);
        // Same block, same hash, indented or not: a snapshot is found wherever the block moved.
        expect(blocks[0]!.hash).toBe(ctx.fns.markdown.fenceBlocks({ source: "```live\nx\n```" })[0]!.hash);
        runs = 0;
        const html = await ctx.fns.agent.answerHtml({ event: answer(text, { snapshots: snaps }), agentId: "snap" });
        expect(runs).toBe(0);
        expect(html).not.toContain("\uE000");
        expect(html).toContain("item");
        expect(html).toMatch(/<li>[\s\S]*md-snapshot[\s\S]*NESTED[\s\S]*<\/li>/);
        // A pure block in a list is drawn in place, inside the item.
        const pure = await ctx.fns.agent.answerHtml({ event: answer("- item\n\n  ```pure\n  y\n  ```\n"), agentId: "snap" });
        expect(pure).toMatch(/<li>[\s\S]*class="pure"[\s\S]*<\/li>/);
    });

    test("a snapshot over 500 KB is not kept: the block shows as code", async () => {
        const saved = ctx.state.markdown.fences.live.render;
        ctx.state.markdown.fences.live.render = async () => "<p>" + "x".repeat(600_000) + "</p>";
        try {
            const snaps = await ctx.fns.markdown.snapshotFences({ source: "```live\nbig\n```" });
            expect(Object.keys(snaps).length).toBe(0);
        } finally {
            ctx.state.markdown.fences.live.render = saved;
        }
    });

    test("text that imitates a slot cannot inject a frame", async () => {
        const html = await ctx.fns.agent.answerHtml({ event: answer('<div class="md-snapshot-slot">\uE000abc\uE000</div>'), agentId: "snap" });
        expect(html).not.toContain("md-snapshot\"");
    });

    test("pure-block renderers get the agent's session", async () => {
        let seen: any = null;
        ctx.state.markdown.fences.peek = { lang: "peek", module: "t", rel: "t", render: async (_c: any, s: any) => { seen = s; return "<p>p</p>"; } };
        await ctx.fns.agent.answerHtml({ event: answer("```peek\n.\n```"), agentId: "snap" });
        expect(seen?.agent?.workspaceDir).toBe("/tmp/snap-ws");
        delete ctx.state.markdown.fences.peek;
    });
});

describe("POST /agent/:id/snapshot", () => {
    const post = (vals: Record<string, string>) => {
        const body = new URLSearchParams(vals);
        return ctx.fns.procs.http.dispatch({ method: "POST", url: "/agent/snap/snapshot", body: body.toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
    };
    let idx = 0;
    let hash = "";
    let boomHash = "";
    beforeAll(async () => {
        const text = "```live\nx\n```\n\n```live\nboom\n```";
        const blocks = ctx.fns.markdown.fenceBlocks({ source: text });
        hash = blocks[0].hash; boomHash = blocks[1].hash;
        const out = await ctx.fns.session.appendAssistantEvent({ id: "snap", payload: { text, snapshots: { [hash]: "<p>ORIGINAL</p>" } } });
        idx = out.idx;
    });

    test("live recomputes with the agent's session and saves nothing", async () => {
        runs = 0;
        const res = await post({ idx: String(idx), hash, mode: "live" });
        const html = await res.text();
        expect(res.status).toBe(200);
        expect(html).toContain('data-state="live"');
        expect(html).toContain("not saved");
        expect(html).toContain("in /tmp/snap-ws");
        const [row] = await ctx.fns.procs.db.select({ sql: "SELECT payload FROM events WHERE agent_id = 'snap' AND idx = ?", params: [idx] });
        expect(JSON.parse(row.payload).snapshots[hash]).toBe("<p>ORIGINAL</p>");
    });

    test("original swaps back to the stored picture", async () => {
        const html = await (await post({ idx: String(idx), hash, mode: "original" })).text();
        expect(html).toContain('data-state="original"');
        expect(html).toContain("ORIGINAL");
    });

    test("a failing recompute shows the error and the code, with the way back", async () => {
        const html = await (await post({ idx: String(idx), hash: boomHash, mode: "live" })).text();
        expect(html).toContain('data-state="failed"');
        expect(html).toContain("renderer exploded");
        expect(html).toContain("boom");
        expect(html).toContain("show code");
    });

    test("unknown event, unknown block and bad input are refused", async () => {
        expect((await post({ idx: "99999", hash, mode: "live" })).status).toBe(404);
        expect((await post({ idx: String(idx), hash: "nope", mode: "live" })).status).toBe(404);
        expect((await post({ idx: "-1", hash, mode: "live" })).status).toBe(400);
    });
});

describe("mobile events", () => {
    test("answers come through answerHtml (sanitized, snapshots framed) and a mention finds a jsonb-rewritten event", async () => {
        const text = "see\n\n```live\nx\n```";
        const [block] = ctx.fns.markdown.fenceBlocks({ source: text });
        const a = await ctx.fns.session.appendAssistantEvent({ id: "snap", payload: { text, messageIdx: 70, snapshots: { [block.hash]: "<p>MOBILE</p><script>x()</script>" } } });
        // The drop_event_html migration rewrote payloads through jsonb: `"messageIdx": 70` with a space.
        await ctx.fns.procs.db.run({ sql: "UPDATE events SET payload = (payload::jsonb)::text WHERE agent_id = 'snap' AND idx = ?", params: [a.idx] });
        const route = (await import("../api/$route_mobile_v1_agents_$id_events_GET")).default;
        const res = await route(ctx, null, { req: new Request("http://x/api/mobile/v1/agents/snap/events?aroundMessageIdx=70"), params: { id: "snap" } });
        const body: any = await res.json();
        expect(body.targetEventIdx).toBe(a.idx);
        const ev = body.events.find((e: any) => e.idx === a.idx);
        expect(ev.html).toContain("MOBILE");
        expect(ev.html).toContain('data-state="original"');
        expect(ev.html).not.toContain("<script");
        expect(ev.html).not.toContain("hx-post");
    });
});
