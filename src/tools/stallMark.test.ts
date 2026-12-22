import { expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

// A tool call holds a stall slot while it runs — tool name, agent, run id and a hash of the code, never the code.
test("a running tool call is visible to the stall watchdog and leaves no slot behind", async () => {
    const c: any = await mkTestCtx();
    const marks: any[] = [];
    const done: number[] = [];
    c.state.registry.stall.mark = (_c: any, _s: any, o: any) => { marks.push(o); return 7; };
    c.state.registry.stall.done = (_c: any, _s: any, o: any) => { done.push(o.token); };
    const agent = await c.fns.agent.start({ model: "mock:test" });
    let seenDuring = 0;
    c.state.registry.repl.eval = async () => { seenDuring = marks.length - done.length; return { output: "ok", return: 1, error: null }; };
    await c.fns.tools.call({ name: "eval", args: { code: "secret-looking code 42" }, agent });
    expect(seenDuring).toBe(1);
    expect(done).toEqual([7]);
    expect(marks[0]).toMatchObject({ kind: "tool", label: "eval", agentId: agent.id });
    expect(marks[0].runId).toBeTruthy();
    expect(marks[0].codeHash).toMatch(/^[0-9a-f]{1,8}$/);
    expect(JSON.stringify(marks)).not.toContain("secret-looking");
});
