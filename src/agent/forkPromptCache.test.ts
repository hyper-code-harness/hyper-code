import { expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

// A fork (/fork, a hidden /btw fork) must send the parent's system prompt byte for byte: the first request of
// a fork then reads the parent's prompt cache instead of writing the whole history again (22.12: every /btw
// on a 600K chat wrote 650K tokens to the cache because a fork lost the canvas section). Only a delegated team
// member works without the canvas.
test("a fork keeps the parent's prompt; a delegated team member drops the canvas section", async () => {
    const ctx: any = await mkTestCtx();
    const parent = await ctx.fns.agent.start({ model: "mock:test" });
    const fork = await ctx.fns.session.fork({ id: parent.id, visibility: "hidden" });
    const member = await ctx.fns.session.fork({ id: parent.id, visibility: "team" });
    const prompt = async (a: any) => ctx.fns.agent.fullSystemPrompt({ agent: await ctx.fns.agent.getLive({ id: a.id, touch: false }) });
    const [p, f, m] = await Promise.all([prompt(parent), prompt(fork), prompt(member)]);
    expect(p).toContain("## Canvas");
    expect(f).toBe(p);
    expect(m).not.toContain("## Canvas");
});
