import { expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";
import widget from "./$widget_chats";

test("chats widget: a chat in a project carries the project title as its grey hint; others carry none", async () => {
    const ctx: any = await mkTestCtx();
    ctx.fns.project.list = async () => [{ id: "a", slug: "hyperDesign", title: "hyper-design", defaultDir: "/x", defaultHost: "" }];
    ctx.fns.nav.agents = async () => [
        { id: "p1", title: "in project", model: "m", runState: "idle", hasUnread: false },
        { id: "m1", title: "loose", model: "m", runState: "idle", hasUnread: false },
    ];
    ctx.fns.mentions.list = async () => [];
    ctx.fns.auth.pinnedIds = async () => new Set<string>();
    ctx.fns.procs.db.select = async () => [{ id: "p1", project_id: "a" }];
    const out: any = await widget.render(ctx, null, { size: "tall", config: {} });
    const rows = out.sections.at(-1).items;
    expect(rows.find((r: any) => r.id === "agent:p1").hint).toBe("hyper-design");
    expect(rows.find((r: any) => r.id === "agent:m1").hint).toBeUndefined();
    const html = await ctx.fns.nav.rows({ items: rows });
    expect(html).toContain('<span class="w-row-hint">hyper-design</span>');
});

test("chats widget: a pinned chat is listed only under Pinned, and recent chats still fill the limit", async () => {
    const ctx: any = await mkTestCtx();
    const all = ["a", "b", "c", "d"].map(id => ({ id, title: id, model: "m", runState: "idle", hasUnread: false }));
    ctx.fns.project.list = async () => [];
    ctx.fns.nav.agents = async (o: any) => (o.ids ? all.filter(a => o.ids.includes(a.id)) : all).slice(0, o.limit);
    ctx.fns.mentions.list = async () => [];
    ctx.fns.auth.pinnedIds = async () => new Set(["d", "b"]);
    const out: any = await widget.render(ctx, null, { size: "tall", config: { limit: 2 } });
    const ids = (s: any) => s.items.map((i: any) => i.id);
    expect(ids(out.sections.find((s: any) => s.title === "Pinned"))).toEqual(["agent:d", "agent:b"]); // the person's order, not by time
    expect(ids(out.sections.at(-1))).toEqual(["agent:a", "agent:c"]);
});
