import { beforeEach, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

let c: any;
let runs: any[];
let toasts: any[];

async function register(rel: string, name: string, def: any, moduleDir = "plugin") {
    await c.fns.chat.registerCommands({ entries: [{ rel, name, moduleDir, mod: { default: def } }] });
}

beforeEach(async () => {
    c = await mkTestCtx();
    runs = [];
    toasts = [];
    c.state.registry.ui.notify = (_c: any, _s: any, o: any) => { toasts.push(o); };
    await register("plugin/$command_side.ts", "side", {
        description: "Ask aside", hint: "<question>", aliases: ["btw"], order: 50,
        run: async (_c: any, _s: any, input: any) => { runs.push(input); return { notice: "opened " + input.args }; },
    });
});

test("a /command runs instead of a message: nothing reaches the transcript and the agent does not wake", async () => {
    const agent = await c.fns.agent.start({ model: "mock:test" });
    const before = (await c.fns.session.getMessages({ id: agent.id })).length;
    const out = await c.fns.agent.submitMessage({ agentId: agent.id, text: "/side why is it slow?", requestId: "r1" });
    expect(out).toMatchObject({ messageIdx: -1, command: "plugin.side" });
    expect(runs).toEqual([{ agentId: agent.id, name: "side", args: "why is it slow?", text: "/side why is it slow?", requestId: "r1" }]);
    expect((await c.fns.session.getMessages({ id: agent.id })).length).toBe(before);
    expect(toasts.map(t => t.message)).toEqual(["opened why is it slow?"]);
});

test("an alias runs the same command; a repeat with the same requestId runs it once", async () => {
    const agent = await c.fns.agent.start({ model: "mock:test" });
    await c.fns.agent.submitMessage({ agentId: agent.id, text: "/btw one", requestId: "same" });
    await c.fns.agent.submitMessage({ agentId: agent.id, text: "/btw one", requestId: "same" });
    expect(runs.map(r => r.name)).toEqual(["btw"]);
});

test("an unknown /word and a path stay ordinary messages", async () => {
    const agent = await c.fns.agent.start({ model: "mock:test" });
    const a = await c.fns.agent.submitMessage({ agentId: agent.id, text: "/nosuch thing" });
    const b = await c.fns.agent.submitMessage({ agentId: agent.id, text: "/usr/bin/env is missing" });
    expect(a.messageIdx).toBeGreaterThanOrEqual(0);
    expect(b.messageIdx).toBeGreaterThanOrEqual(0);
    expect(runs).toEqual([]);
});

test("a command may send a rewritten message; a throw becomes a red toast and sends nothing", async () => {
    await register("plugin/$command_ask.ts", "ask", { description: "Rewrite", run: async (_c: any, _s: any, i: any) => ({ message: "Please: " + i.args }) });
    await register("plugin/$command_boom.ts", "boom", { description: "Fails", run: async () => { throw new Error("no access"); } });
    const agent = await c.fns.agent.start({ model: "mock:test" });
    const sent = await c.fns.agent.submitMessage({ agentId: agent.id, text: "/ask fix it" });
    const rows = await c.fns.session.getMessages({ id: agent.id });
    expect(rows.find((m: any) => m.idx === sent.messageIdx)?.content).toBe("Please: fix it");
    const failed = await c.fns.agent.submitMessage({ agentId: agent.id, text: "/boom" });
    expect(failed).toMatchObject({ messageIdx: -1, error: "/boom: no access" });
    expect(toasts.at(-1)).toMatchObject({ level: "error", message: "/boom: no access" });
});

test("GET /chat/commands lists commands first, with hint, and hides a skill of the same name", async () => {
    const agent = await c.fns.agent.start({ model: "mock:test" });
    c.state.registry.skills.enabledFor = () => true;
    c.state.registry.skills.list = async () => [
        { id: "p/side", name: "side", pack: "p", description: "skill side", argumentHint: null },
        { id: "p/review", name: "review", pack: "p", description: "review code", argumentHint: "<pr>" },
    ];
    const res = await c.fns.procs.http.dispatch({ method: "GET", url: `/chat/commands?agent=${agent.id}` });
    const rows = await res.json();
    expect(rows.filter((r: any) => r.name === "side")).toEqual([{ name: "side", kind: "command", description: "Ask aside", hint: "<question>", order: 50 }]);
    expect(rows.some((r: any) => r.kind === "skill" && r.name === "review")).toBe(true);
    expect(rows.filter((r: any) => r.aliasOf === "side").map((r: any) => r.name)).toEqual(["btw"]);  // "/btw" is suggested too
    expect(rows.findIndex((r: any) => r.kind === "skill")).toBeGreaterThan(rows.findIndex((r: any) => r.name === "side"));
});

test("bad declarations are refused at load", async () => {
    await expect(register("x/$command_Bad.ts", "Bad", { description: "d", run: () => {} })).rejects.toThrow("lower-case");
    await expect(register("x/$command_nodesc.ts", "nodesc", { run: () => {} })).rejects.toThrow("description");
    await expect(register("x/$command_norun.ts", "norun", { description: "d" })).rejects.toThrow("run()");
});

test("/selfcompact is now a core command and still never reaches the transcript", async () => {
    const agent = await c.fns.agent.start({ model: "mock:test" });
    expect(c.state.chat.commands.selfcompact?.id).toBe("agent.selfcompact");
    const out = await c.fns.agent.submitMessage({ agentId: agent.id, text: "/selfcompact on" });
    expect(out.messageIdx).toBe(-1);
    expect((await c.fns.agent.selfCompactionConfig({ agentId: agent.id })).enabled).toBe(true);
});
