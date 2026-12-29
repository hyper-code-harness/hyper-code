import { afterEach, describe, expect, test } from "bun:test";
import live from "./claudeModelCapabilities";
import capabilities from "./reasoningCapabilities";
import resolve from "./resolveReasoningEffort";

// Hand-made ctx and a stubbed Models API: no network, no real login.
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const yes = { supported: true }, no = { supported: false };
const model = (id: string, levels: string[], o: { adaptive?: boolean; disabled?: boolean } = {}) => ({ id, capabilities: {
    effort: { supported: levels.length > 0, ...Object.fromEntries(["low", "medium", "high", "xhigh", "max"].map(l => [l, levels.includes(l) ? yes : no])) },
    thinking: { supported: true, types: { adaptive: o.adaptive === false ? no : yes, disabled: o.disabled ? yes : no } },
} });
const ALL = ["low", "medium", "high", "xhigh", "max"];
const DATA = [model("claude-fable-5-2", ALL), model("claude-opus-4-8", ALL, { disabled: true }), model("claude-opus-4-6", ["low", "medium", "high", "max"], { disabled: true }), model("claude-opus-4-5-20251101", ["low", "medium", "high"], { adaptive: false, disabled: true })];

function mk(o: { status?: number; stored?: unknown } = {}) {
    const kv: Record<string, string> = o.stored ? { "claude-model-capabilities": JSON.stringify(o.stored) } : {};
    const seen = { calls: 0, kv };
    globalThis.fetch = (async () => { seen.calls++; await Bun.sleep(5); return o.status ? new Response("{}", { status: o.status }) : Response.json({ data: DATA }); }) as any;
    const ctx: any = { state: {}, fns: {
        procs: { log: { warn() {} }, db: {
            select: async ({ sql, params }: any) => sql.includes("oauth_credentials") ? [{ account: "me" }] : kv[params[0]] ? [{ value: kv[params[0]] }] : [],
            run: async ({ params }: any) => { kv[params[0]] = params[1]; },
        } },
        llm: { getAnthropicOAuthToken: async () => "t" },
    } };
    ctx.fns.llm.claudeModelCapabilities = (x: any) => live(ctx, null, x);
    ctx.fns.llm.reasoningCapabilities = (x: any) => capabilities(ctx, null, x);
    return { ctx, seen };
}
const route = (id: string) => `anthropic-oauth/me:${id}`;

describe("Claude effort levels from the Models API", () => {
    test("each model gets exactly the levels the API lists; Off only where thinking can be disabled", async () => {
        const { ctx } = mk();
        expect((await capabilities(ctx, null, { model: route("claude-fable-5-2") })).supported).toEqual(["auto", "low", "medium", "high", "xhigh", "max"]);
        expect((await capabilities(ctx, null, { model: route("claude-opus-4-8") })).supported).toEqual(["auto", "off", "low", "medium", "high", "xhigh", "max"]);
        expect((await capabilities(ctx, null, { model: route("claude-opus-4-6") })).supported).toEqual(["auto", "off", "low", "medium", "high", "max"]);
    });
    test("a model without adaptive thinking keeps no levels, also when listed under a dated id", async () => {
        const { ctx } = mk();
        expect(await capabilities(ctx, null, { model: route("claude-opus-4-5") })).toMatchObject({ supported: ["auto", "off"], mode: "none" });
    });
    test("auto keeps its meaning and Off on Fable becomes the lowest level", async () => {
        const { ctx } = mk();
        const r = (id: string, effort: any) => resolve(ctx, null, { model: route(id), effort });
        expect((await r("claude-opus-4-8", "auto")).applied).toBe("off");
        expect((await r("claude-opus-4-6", "auto")).applied).toBe("medium");
        expect((await r("claude-fable-5-2", "off")).applied).toBe("low");
    });
    test("parallel calls share one request and the answer is stored", async () => {
        const { ctx, seen } = mk();
        await Promise.all([1, 2, 3].map(() => live(ctx, null, { modelId: "claude-opus-4-8" })));
        expect(seen.calls).toBe(1);
        expect(seen.kv["claude-model-capabilities"]).toContain("claude-opus-4-8");
    });
    test("a stale stored catalogue answers at once and is renewed behind it", async () => {
        const { ctx, seen } = mk({ stored: { at: 1, models: { "claude-opus-4-8": { effort: ["low"], adaptive: true, canDisable: false } } } });
        expect((await live(ctx, null, { modelId: "claude-opus-4-8" }))!.effort).toEqual(["low"]);
        await Bun.sleep(30);
        expect(seen.calls).toBe(1);
        expect((await live(ctx, null, { modelId: "claude-opus-4-8" }))!.effort).toEqual(ALL as any);
    });
    test("when the API fails the built-in rules answer and the request is not repeated at once", async () => {
        const { ctx, seen } = mk({ status: 500 });
        expect((await capabilities(ctx, null, { model: route("claude-opus-5-6") })).supported).toEqual(["auto", "low", "medium", "high", "xhigh", "max"]);
        expect((await capabilities(ctx, null, { model: route("claude-fable-5-2") })).mode).toBe("none");
        expect(seen.calls).toBe(1);
    });
});
