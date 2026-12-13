import { beforeEach, describe, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

// /llms: one choice of the managed Claude account for every pooled chat at once.
let c: any;
const pointer = async () => (await c.fns.procs.db.select({ sql: "SELECT value FROM kv WHERE key = 'llm:claude-pool:current'", params: [] }))[0]?.value;
async function chat(model: string, extra: { nextRunAt?: number | null; parked?: object } = {}) {
    const a = await c.fns.agent.start({ model: "mock:echo", title: model });
    await c.fns.procs.db.run({ sql: "UPDATE agents SET model = ?, next_run_at = ? WHERE id = ?", params: [model, extra.nextRunAt ?? null, a.id] });
    if (extra.parked) await c.fns.session.mutateScratchpad({ id: a.id, mutate: (s: any) => { s.parked = extra.parked; } });
    return String(a.id);
}
const model = async (id: string) => (await c.fns.procs.db.select({ sql: "SELECT model, next_run_at FROM agents WHERE id = ?", params: [id] }))[0];
const switchTo = (account: string) => c.fns.procs.http.dispatch({ method: "POST", url: "/llms/claude/switch", body: new URLSearchParams({ account }).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });

beforeEach(async () => {
    c = await mkTestCtx({ env: { HYPER_OAUTH_ENCRYPTION_KEY: Buffer.alloc(32, 5).toString("base64") } });
    await c.fns.settings.set({ module: "llm", scopeType: "global", key: "claudeSubscriptionPool", value: true });
    for (const account of ["adam", "hs", "work"]) await c.fns.llm.saveAnthropicOAuth({ account, access: `token-${account}`, refresh: `refresh-${account}`, expiresAt: Date.now() + 3_600_000 });
    c.state.registry.ui.notify = async () => {};
    c.state.registry.agent.wakeWorker = () => {};
});

describe("switching the shared Claude account from the LLM page (isolated Postgres)", () => {
    test("one switch moves every pooled chat, keeps their models and continues waiting work", async () => {
        const later = Date.now() + 4 * 86_400_000;
        const waiting = await chat("claude-code:claude-fable-5-1", { nextRunAt: later });
        const parked = await chat("claude-code:claude-opus-5-5", { parked: { reason: "usage_limit", provider: "claude-pool", resetsAt: later } });
        const other = await chat("codex:gpt-5", { nextRunAt: later });
        expect(await pointer()).not.toBe("work");
        const res = await switchTo("work");
        expect(res.status).toBe(200);
        expect(await res.text()).toContain("All Claude chats now use work");
        expect(await pointer()).toBe("work");
        expect((await c.fns.llm.resolveEndpoint({ model: "claude-code:claude-fable-5-1" })).account).toBe("work");
        expect((await model(waiting)).model).toBe("claude-code:claude-fable-5-1");
        expect(Number((await model(waiting)).next_run_at)).toBeLessThanOrEqual(Date.now());
        expect((await c.fns.session.load({ id: parked })).scratchpad.parked).toBeUndefined();
        expect((await model(parked)).model).toBe("claude-code:claude-opus-5-5");
        // Other providers are not touched.
        expect(Number((await model(other)).next_run_at)).toBe(later);
    });

    test("an account that needs a new sign-in or does not exist is refused and nothing moves", async () => {
        const later = Date.now() + 86_400_000;
        const waiting = await chat("claude-code:claude-fable-5-1", { nextRunAt: later });
        await c.fns.llm.accountAuthHealth({ action: "mark", provider: "anthropic-oauth", account: "hs" });
        const before = await pointer();
        for (const account of ["hs", "nobody"]) {
            const res = await switchTo(account);
            expect(res.status).toBe(400);
        }
        expect(await pointer()).toBe(before);
        expect(Number((await model(waiting)).next_run_at)).toBe(later);
    });

    test("the accounts card names the current account and offers the switch only on usable managed accounts", async () => {
        await c.fns.llm.claudePoolSelect({ preferredAccount: "adam" });
        await c.fns.llm.accountAuthHealth({ action: "mark", provider: "anthropic-oauth", account: "hs" });
        const res = await c.fns.procs.http.dispatch({ method: "GET", url: "/llms/accounts" });
        const html = await res.text();
        const row = (account: string) => html.slice(html.indexOf(`anthropic-oauth/${account}`), html.indexOf(`anthropic-oauth/${account}`) + 4000);
        expect(row("adam")).toContain("current for all Claude chats");
        expect(row("work")).toContain("Use for all Claude chats");
        expect(row("hs").split("anthropic-oauth/work")[0]).not.toContain("Use for all Claude chats");
    });
});
