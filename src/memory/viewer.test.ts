import { expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

// HYPE-2: the page failed for an agent without a project (and for an unknown project) — the "no project" marker
// carried a NUL byte, which Postgres refuses as a parameter. Such a reader sees the system records only. And a
// page without records dropped its search box, so a search that found nothing could not be changed.
test("memory.viewer draws for an agent without a project and for an unknown project, and keeps its search box when nothing is found", async () => {
    const ctx: any = await mkTestCtx();
    const a = await ctx.fns.agent.start({ model: "mock:echo" });
    await ctx.fns.session.save({ agent: a });
    const as = Object.create(ctx); as.session = { kind: "agent", agentId: a.id };
    const own: string = await as.fns.memory.viewer({ q: "alpha" });
    expect(own).toContain("No records");
    expect(own).toContain('action="/rpc/memory.viewer"');
    expect(own).toContain('name="q" value="alpha"');
    const other: string = await ctx.fns.memory.viewer({ project: "noSuchProject" });
    expect(other).toContain('name="project" value="noSuchProject"');
});
