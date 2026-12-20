// The model picker popup as its model (docs/draw-functions.md): which subscription types, models and accounts it
// offers, what each row says and which route choosing it sets. How it is drawn is agent.modelPickerDraw's, checked
// in popupDraws.test.ts.
import { describe, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

// A test world: the catalogue, the accounts and the Hyper nodes the picker reads; no shared Claude pool.
async function world(w: { models: Record<string, string[]>; accounts?: any[]; nodes?: any[] }) {
    const ctx: any = await mkTestCtx();
    ctx.fns.llm.claudePoolSelect = async () => ({ enabled: false, account: null, accounts: [], resetsAt: null });
    ctx.fns.llm.listModels = async () => w.models;
    if (w.accounts) ctx.fns.llm.listAccounts = async () => w.accounts;
    if (w.nodes) ctx.fns.node.list = async () => w.nodes;
    const picker = async (model: string) => (await ctx.fns.agent.modelPicker({ agentId: (await ctx.fns.agent.start({ model })).id, onlyModel: true })).picker;
    return { ctx, picker };
}
const NOTE = "Choose the account for this model.";

describe("agent.modelPicker", () => {
    test("groups model routes by provider, the chat's own first, and marks the current model", async () => {
        const { ctx } = await world({ models: { mock: ["mock:test", "mock:other"], openai: ["openai:gpt-test"] } });
        const agent = await ctx.fns.agent.start({ model: "mock:test" });
        const model = await ctx.fns.agent.modelPicker({ agentId: agent.id, onlyModel: true });
        const main = (route: string, current = false) => ({ name: "main", detail: "usage —", ...(current ? { status: "current" } : {}), disabled: false, current, route });
        expect(model).toEqual({ agentId: agent.id, picker: { mode: "agent", agentId: agent.id, providers: [
            { name: "Mock", proxy: false, logo: "mock:test", count: "2", label: "Show Mock models", selected: true, accountsHeading: "3. Account", note: NOTE, models: [
                { name: "test", current: true, selected: true, accounts: [main("mock:test", true)] },
                { name: "other", current: false, selected: false, accounts: [main("mock:other")] },
            ] },
            { name: "OpenAI API", proxy: false, logo: "openai:gpt-test", count: "1", label: "Show OpenAI API models", selected: false, accountsHeading: "3. Account", note: NOTE, models: [
                { name: "gpt-test", current: false, selected: true, accounts: [main("openai:gpt-test")] },
            ] },
        ] } });
        // What the popup shows is exactly that model, drawn.
        const response = await ctx.fns.agent.modelPicker({ agentId: agent.id });
        expect(response.status).toBe(200);
        expect(await response.text()).toBe(ctx.fns.agent.modelPickerDraw(model));
    });

    test("expands named credential accounts into concrete model routes, with the plan and what is left", async () => {
        const { picker } = await world({ models: { codex: ["codex:gpt-test"] }, accounts: [
            { provider: "codex", account: "default", available: true, usedPercent: 84, planType: "team" },
            { provider: "codex", account: "persona", available: true, usedPercent: 0, planType: "pro" },
            { provider: "codex", account: "lite", available: true, usedPercent: 10, planType: "prolite" },
            { provider: "codex", account: "entry", available: true, usedPercent: 25, planType: "go" },
        ] });
        expect((await picker("codex:gpt-test")).providers[0].models[0].accounts).toEqual([
            { name: "main", detail: "Team · 16% left", status: "current", disabled: false, current: true, route: "codex:gpt-test" },
            { name: "persona", detail: "Pro · 100% left", disabled: false, current: false, route: "codex/persona:gpt-test" },
            { name: "lite", detail: "Pro Lite · 90% left", disabled: false, current: false, route: "codex/lite:gpt-test" },
            { name: "entry", detail: "ChatGPT Go · 75% left", disabled: false, current: false, route: "codex/entry:gpt-test" },
        ]);
    });

    test("shows each Hyper node as a proxy with the host's providers as accounts", async () => {
        const { picker } = await world({
            models: { codex: ["codex:gpt-x"], "hyper/anna": ["hyper/anna:gpt-x", "hyper/anna:claude-y"] },
            accounts: [{ provider: "hyper", account: "anna", available: true, usedPercent: 3, planType: "pro" }],
            nodes: [{ name: "anna", url: "http://x", enabled: true, catalogAt: 1, usageAt: 1, lastError: null,
                catalog: [{ id: "gpt-x", api: "responses", provider: "codex", account: "default", kind: "subscription" }, { id: "claude-y", api: "anthropic", provider: "claude-code", account: "default", kind: "subscription" }],
                usage: [{ provider: "codex", account: "default", usedPercent: 3, resetsAt: null, planType: "pro", parkedAgents: 0 }] }],
        });
        const providers = (await picker("hyper/anna:gpt-x")).providers;
        // The node stands under its own name, not as one "Hyper nodes" provider.
        expect(providers.map((p: any) => p.name)).toEqual(["Codex", "anna"]);
        expect(providers[1]).toEqual({
            name: "anna", proxy: true, count: "2", label: "Show models relayed by Hyper node anna", selected: true, accountsHeading: "3. Managed on host",
            note: "Credentials managed on host anna; this does not change the remote account.",
            models: [
                { name: "gpt-x", current: false, selected: true, accounts: [{ name: "Use model on host", detail: "Pro · 97% left", status: "current", disabled: false, current: true, route: "hyper/anna:gpt-x" }] },
                { name: "claude-y", current: false, selected: false, accounts: [{ name: "Use model on host", detail: "usage —", disabled: false, current: false, route: "hyper/anna:claude-y" }] },
            ],
        });
    });

    test("an exhausted Claude on the host leaves the node's Codex models selectable", async () => {
        const { picker } = await world({
            models: { "hyper/anna": ["hyper/anna:gpt-x", "hyper/anna:claude-y"] },
            accounts: [{ provider: "hyper", account: "anna", available: true, usedPercent: 100, planType: "team" }],
            nodes: [{ name: "anna", url: "http://x", enabled: true, catalogAt: 1, usageAt: 1, lastError: null,
                catalog: [{ id: "gpt-x", api: "responses", provider: "codex", account: "default", kind: "subscription" }, { id: "claude-y", api: "anthropic", provider: "claude-code", account: "default", kind: "subscription" }],
                usage: [{ provider: "codex", account: "default", usedPercent: 2, resetsAt: null, planType: "pro", parkedAgents: 0 }, { provider: "claude-code", account: "default", usedPercent: 100, resetsAt: null, planType: "team", parkedAgents: 0 }] }],
        });
        const anna = (await picker("hyper/anna:gpt-x")).providers.find((p: any) => p.name === "anna");
        expect(anna.models.find((m: any) => m.name === "gpt-x").accounts[0]).toMatchObject({ disabled: false, detail: "Pro · 98% left" });
        expect(anna.models.find((m: any) => m.name === "claude-y").accounts[0]).toMatchObject({ disabled: true, status: "Quota exhausted" });
    });

    test("keeps the current route visible when it is absent from the catalogue", async () => {
        const { picker } = await world({ models: {} });
        expect((await picker("mock:private")).providers).toMatchObject([{ name: "Mock", models: [{ name: "private", current: true, accounts: [{ route: "mock:private", current: true }] }] }]);
    });

    test("returns 404 for an unknown agent, and no model", async () => {
        const { ctx } = await world({ models: {} });
        expect((await ctx.fns.agent.modelPicker({ agentId: "missing" })).status).toBe(404);
        expect(await ctx.fns.agent.modelPicker({ agentId: "missing", onlyModel: true })).toBeNull();
    });

    test("switches through the HTTP route and asks HTMX to refresh the chat", async () => {
        const ctx: any = await mkTestCtx();
        ctx.fns.llm.claudePoolSelect = async () => ({enabled:false,account:null,accounts:[],resetsAt:null});
        const agent = await ctx.fns.agent.start({ model: "mock:test" });
        const response = await ctx.fns.procs.http.dispatch({
            url: `/agent/${agent.id}/model`,
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded", "hx-request": "true" },
            body: new URLSearchParams({ model: "mock:other" }).toString(),
        });

        expect(response.status).toBe(204);
        expect(response.headers.get("HX-Refresh")).toBe("true");
        expect((await ctx.fns.session.load({ id: agent.id })).model).toBe("mock:other");
    });

    test("says how many models a provider has; an account out of quota or needing a reconnect cannot be chosen", async () => {
        const claude = await world({ models: { "claude-code": ["claude-code:claude-haiku-4-5", "claude-code:claude-sonnet-5", "claude-code:claude-opus-5"] },
            accounts: [{ provider: "claude-code", account: "default", available: false, needsReconnect: false, usedPercent: 100, planType: "team" }] });
        const provider = (await claude.picker("codex:gpt-test")).providers.find((p: any) => p.name === "Claude Code");
        expect(provider.count).toBe("3");
        expect(provider.models[2].accounts).toEqual([{ name: "main", detail: "Team · 0% left", status: "Quota exhausted", disabled: true, current: false, route: "claude-code:claude-opus-5" }]);

        const codex = await world({ models: { codex: ["codex:gpt-test"] }, accounts: [{ provider: "codex", account: "expired", available: false, needsReconnect: true, usedPercent: null, planType: null }] });
        expect((await codex.picker("codex:gpt-test")).providers[0].models[0].accounts[1])
            .toEqual({ name: "expired", detail: "usage —", status: "Reconnect required in LLM connections", disabled: true, current: false, route: "codex/expired:gpt-test" });
    });

    test("model tabs rely on aria-selected without aria-current so only one model row is highlighted at a time", async () => {
        const { ctx } = await world({
            models: {
                "claude-code": ["claude-code:claude-opus-5", "claude-code:claude-fable-5"],
                codex: ["codex:gpt-6.1-terra", "codex:gpt-6.2-astra"],
            },
            accounts: [
                { provider: "claude-code", account: "default", available: true, usedPercent: 0, planType: "max" },
                { provider: "codex", account: "aileron", available: true, usedPercent: 0, planType: "pro" },
            ],
        });
        for (const mode of ["form", "agent"] as const) {
            const html = await ctx.fns.agent.modelPickerHtml({ current: "claude-code:claude-opus-5", mode, agentId: "a1" });
            const modelTabs = [...html.matchAll(/<button[^>]*data-picker-model-tab[^>]*>/g)].map(m => m[0]);
            expect(modelTabs.length).toBe(4);
            for (const tab of modelTabs) expect(tab).not.toContain("aria-current");
            // Exactly one model tab per provider panel starts selected.
            const panels = html.split("<div data-model-provider-panel").slice(1);
            expect(panels.length).toBe(2);
            for (const panel of panels) {
                expect(panel.match(/data-picker-model-tab[^>]*aria-selected="true"/g)?.length).toBe(1);
            }
        }
    });
});
