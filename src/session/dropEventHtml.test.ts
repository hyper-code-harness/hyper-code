import { expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";
import migration from "./$migration_20330308120000_drop_event_html";

// Events keep data, not markup: answers are rendered from Markdown on every read; only respondHtml keeps its html.
const payloads = async (ctx: any, id: string) => (await ctx.fns.procs.db.select({ sql: "SELECT idx, type, payload FROM events WHERE agent_id = ? ORDER BY idx", params: [id] }) as any[]).map((r: any) => ({ idx: r.idx, type: r.type, ...JSON.parse(r.payload) }));

test("new answers store no html; the chat renders the Markdown now; respondHtml keeps its html", async () => {
    const ctx: any = await mkTestCtx();
    // mkTestCtx stubs markdown.render; record what the chat asks it to render instead.
    const rendered: any[] = [];
    ctx.state.registry.markdown.render = async (_c: any, _s: any, opts: any) => { rendered.push(opts); return "<p>MD:" + opts.source + "</p>"; };
    const a = await ctx.fns.agent.start({ model: "mock:echo", title: "render" });
    await ctx.fns.session.save({ agent: a });
    await ctx.fns.session.appendUserMessage({ id: a.id, text: "hi" });
    await ctx.fns.session.appendAssistantEvent({ id: a.id, payload: { text: "see [agent](/agent/x1) and **bold**", html: "<p>stale</p>", messageIdx: 1 } });
    await ctx.fns.session.appendAssistantEvent({ id: a.id, payload: { text: "HTML response", html: "<p>chosen <b>markup</b></p>", terminal: true, messageIdx: 2 } });
    const [user, answer, terminal] = await payloads(ctx, a.id);
    expect(user.html).toBeUndefined();
    expect(answer.html).toBeUndefined();
    expect(terminal.html).toBe("<p>chosen <b>markup</b></p>");
    const shown = await ctx.fns.agent.renderEventHtml({ event: answer, agentId: a.id });
    expect(shown).toContain("MD:see [agent](/agent/x1)");
    expect(shown).not.toContain("stale");
    expect(rendered.at(-1)).toMatchObject({ source: "see [agent](/agent/x1) and **bold**", fileBaseDir: a.workspaceDir });
    expect(await ctx.fns.agent.renderEventHtml({ event: terminal, agentId: a.id })).toContain("<b>markup</b>");
});

test("migration drops stored html from old events and keeps it on old respondHtml answers", async () => {
    const ctx: any = await mkTestCtx();
    const id = "mig1";
    await ctx.fns.procs.db.exec({ sql: `INSERT INTO agents(id,model,system_prompt,scratchpad,created_at,updated_at) VALUES ('${id}','mock:echo','','{}',0,0)` });
    const rows: Array<[string, any]> = [
        ["user", { type: "user", text: "hi", html: "<div>bubble</div>" }],
        ["assistant", { type: "assistant", text: "**md**", html: "<p><b>md</b></p>" }],
        ["tool_call", { type: "tool_call", name: "respondHtml", args: { html: "<p>x</p>" }, result: "ok" }],
        ["assistant", { type: "assistant", text: "HTML response", html: "<p>x</p>" }],
        ["tool_call", { type: "tool_call", name: "respondHtml", args: { html: "<p>bad</p>" }, isError: true }],
        ["assistant", { type: "assistant", text: "after failed respondHtml", html: "<p>after</p>" }],
        ["tool_call", { type: "tool_call", name: "eval", args: { code: "1" }, result: { html: "<i>tool result keeps its html</i>" } }],
        ["input", { type: "input", inputId: "i1", html: "<form></form>" }],
    ];
    for (const [i, [type, payload]] of rows.entries()) await ctx.fns.procs.db.run({ sql: "INSERT INTO events(agent_id, idx, type, payload, ts) VALUES (?, ?, ?, ?, 0)", params: [id, i, type, JSON.stringify(payload)] });
    await ctx.fns.procs.db.run({ sql: "INSERT INTO events(agent_id, idx, type, payload, ts) VALUES (?, 99, 'note', 'not json', 0)", params: [id] });
    await migration.up(ctx);
    await migration.up(ctx);   // idempotent
    const out = await ctx.fns.procs.db.select({ sql: "SELECT idx, payload FROM events WHERE agent_id = ? ORDER BY idx", params: [id] }) as any[];
    const p = (i: number) => JSON.parse(out.find((r: any) => r.idx === i).payload);
    expect(p(0)).toEqual({ type: "user", text: "hi" });
    expect(p(1)).toEqual({ type: "assistant", text: "**md**" });
    expect(p(3)).toEqual({ type: "assistant", text: "HTML response", html: "<p>x</p>", terminal: true });
    expect(p(5)).toEqual({ type: "assistant", text: "after failed respondHtml" });
    expect(p(6).result.html).toBe("<i>tool result keeps its html</i>");
    expect(p(7)).toEqual({ type: "input", inputId: "i1" });
    expect(out.find((r: any) => r.idx === 99).payload).toBe("not json");
});
