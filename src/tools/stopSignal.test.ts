import { expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

// cgga, 12.12: an in-process eval re-ran its own code, found in messages, through new Function — endless nesting.
// The user stopped the call after 13 min; the tool answered "stopped", but the code kept going for 4.5 hours:
// 16.3M queries and as many suspended async frames, RSS 214 GB. Stopping a call must stop its code.
test("stopping an in-process eval also stops the code it runs", async () => {
    const ctx: any = await mkTestCtx();
    ctx.state.registry.repl.eval = (await import("../repl/eval.ts")).default; // the fixture stubs it
    await ctx.fns.settings.set({ module: "repl", scopeType: "global", key: "typecheckEval", value: false });
    const agent = await ctx.fns.agent.start({ model: "mock:test" });
    const g = globalThis as any;
    g.__stopSignalCalls = 0;
    const code = `for (;;) { await ctx.fns.procs.db.select({ sql: "SELECT 1", params: [] }); globalThis.__stopSignalCalls++; }`;
    const pending = ctx.fns.tools.call({ name: "eval", args: { code }, agent });
    while (g.__stopSignalCalls < 20) await Bun.sleep(10);
    const [run] = ctx.fns.tools.runs({ agentId: agent.id });
    ctx.fns.tools.abortRun({ id: run.id });
    expect(String((await pending).output)).toContain("stopped by the user");
    await Bun.sleep(50);
    const atStop = g.__stopSignalCalls;
    await Bun.sleep(300);
    expect(g.__stopSignalCalls).toBe(atStop);
});

test("a ctx with an aborted signal refuses ctx.fns calls; its parent and siblings keep working", async () => {
    const ctx: any = await mkTestCtx();
    let ran = 0;
    ctx.state.registry.agent.__probe = () => ++ran;
    const controller = new AbortController();
    const child = Object.create(ctx);
    child.signal = controller.signal;
    const sibling = Object.create(ctx);
    expect(child.fns.agent.__probe({})).toBe(1);
    controller.abort("aborted_by_user");
    expect(() => child.fns.agent.__probe({})).toThrow();
    const grandchild = Object.create(child);           // what tools call downstream derive from the call's ctx
    expect(() => grandchild.fns.agent.__probe({})).toThrow();
    expect(ran).toBe(1);                               // no body ran after Stop
    expect(sibling.fns.agent.__probe({})).toBe(2);
    expect(ctx.fns.agent.__probe({})).toBe(3);
});
