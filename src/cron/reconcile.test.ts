import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";
import loader from "./$loader_cron";

let ctx: any;
const id = crypto.randomUUID().slice(0, 8);
const a = `test-rec-a-${id}`, b = `test-rec-b-${id}`;
const entry = (name: string, every = "1h") => ({ kind: "cron", name, rel: `x/$cron_${name}.ts`, abs: "", fn: { fn: "testCron.echo", every } });
const enabled = async () => Object.fromEntries((await ctx.fns.procs.db.select({ sql: "SELECT name, enabled FROM cron_tasks WHERE name IN (?, ?)", params: [a, b] })).map((r: any) => [r.name, r.enabled]));

beforeAll(async () => { ctx = await mkTestCtx(); await ctx.fns.procs.migrate.up({}); });
afterAll(async () => {
    await ctx.fns.procs.db.run({ sql: "DELETE FROM cron_tasks WHERE name IN (?, ?)", params: [a, b] });
    await ctx.fns.procs.db.close?.({});
});

test("hot reload of one $cron file keeps the other tasks; only a deleted file disables its task", async () => {
    ctx.state.cron = {};
    let files = [entry(a), entry(b)];
    ctx.state.registry.procs.project.scan = async () => files;
    await loader(ctx, null, { entries: files });
    await ctx.fns.cron.reconcile({});
    expect(await enabled()).toEqual({ [a]: true, [b]: true });

    await loader(ctx, null, { entries: [entry(a, "2h")] });
    expect(Object.keys(ctx.state.cron.declarations).sort()).toEqual([a, b].sort());
    const reloaded = await ctx.fns.cron.reconcile({});
    expect(reloaded.applied).toEqual([a]);
    expect(await enabled()).toEqual({ [a]: true, [b]: true });

    // Declarations lost from memory while the files are still there: nothing is disabled.
    ctx.state.cron.declarations = {};
    await ctx.fns.cron.reconcile({});
    expect(await enabled()).toEqual({ [a]: true, [b]: true });

    await loader(ctx, null, { entries: files });
    files = [entry(a)];
    expect((await ctx.fns.cron.reconcile({})).disabledMissing).toContain(b);
    expect(await enabled()).toEqual({ [a]: true, [b]: false });
    expect(Object.keys(ctx.state.cron.declarations)).toEqual([a]);
});
