import { describe, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

const RESETS_AT = Date.now() + 3 * 24 * 3_600_000;

function limitInfo(over: Partial<types.llm.FailureInfo> = {}): types.llm.FailureInfo {
    return {
        kind: "usage_limit",
        provider: "mock",
        account: "default",
        message: "Лимит подписки mock исчерпан.",
        retryable: false,
        resetsAt: RESETS_AT,
        ...over,
    } as types.llm.FailureInfo;
}

describe("agent.setModel", () => {
    test("changes the model, records it visibly, and reports the previous one", async () => {
        const ctx: any = await mkTestCtx();
        const a = await ctx.fns.agent.start({ model: "mock:test" });

        const result = await ctx.fns.agent.setModel({ id: a.id, model: "mock:other" });

        expect(result).toMatchObject({ changed: [a.id], model: "mock:other", from: "mock:test" });
        const row = (await ctx.fns.procs.db.select({ sql: "SELECT model FROM agents WHERE id = ?", params: [a.id] }))[0];
        expect(row.model).toBe("mock:other");
        expect((await ctx.fns.session.getEvents({ id: a.id })).at(-1)).toMatchObject({ type: "model_changed", from: "mock:test", to: "mock:other" });
    });

    test("an unknown provider fails here, not on the agent's next turn", async () => {
        const ctx: any = await mkTestCtx();
        const a = await ctx.fns.agent.start({ model: "mock:test" });
        await expect(ctx.fns.agent.setModel({ id: a.id, model: "nosuch:model" })).rejects.toThrow(/unknown provider/);
    });

    test("switching model lifts the parking and resumes the unanswered work", async () => {
        const ctx: any = await mkTestCtx();
        const a = await ctx.fns.agent.start({ model: "mock:test" });
        await ctx.fns.session.appendMessage({ id: a.id, message: { role: "user", content: "do the thing" } });
        await ctx.fns.agent.parkOnUsageLimit({ info: limitInfo() });

        await ctx.fns.agent.setModel({ id: a.id, model: "mock:other" });

        expect((await ctx.fns.session.load({ id: a.id })).scratchpad.parked).toBeUndefined();
        const row = (await ctx.fns.procs.db.select({ sql: "SELECT next_run_at FROM agents WHERE id = ?", params: [a.id] }))[0];
        expect(await ctx.fns.ui.automationRows({ id: a.id })).toEqual([]);
        expect(row.next_run_at).not.toBeNull();
    });

    test("scope=provider moves the whole parked group off the exhausted credential", async () => {
        const ctx: any = await mkTestCtx();
        const a = await ctx.fns.agent.start({ model: "mock:test" });
        const b = await ctx.fns.agent.start({ model: "mock:test" });
        const other = await ctx.fns.agent.start({ model: "mock/second:test" });
        await ctx.fns.agent.parkOnUsageLimit({ info: limitInfo() });

        const result = await ctx.fns.agent.setModel({ id: a.id, model: "mock/second:test", scope: "provider" });

        expect(result.changed.sort()).toEqual([a.id, b.id].sort());
        const rows = await ctx.fns.procs.db.select({ sql: "SELECT id, model FROM agents WHERE id IN (?, ?, ?)", params: [a.id, b.id, other.id] });
        for (const row of rows) expect(row.model).toBe("mock/second:test");
    });

    test("scope=agent leaves the other parked agents alone", async () => {
        const ctx: any = await mkTestCtx();
        const a = await ctx.fns.agent.start({ model: "mock:test" });
        const b = await ctx.fns.agent.start({ model: "mock:test" });
        await ctx.fns.agent.parkOnUsageLimit({ info: limitInfo() });

        await ctx.fns.agent.setModel({ id: a.id, model: "mock:other" });

        expect((await ctx.fns.session.load({ id: b.id })).scratchpad.parked).toMatchObject({ reason: "usage_limit" });
    });

    test("setting the same model twice is a no-op, not a second event", async () => {
        const ctx: any = await mkTestCtx();
        const a = await ctx.fns.agent.start({ model: "mock:test" });
        expect((await ctx.fns.agent.setModel({ id: a.id, model: "mock:test" })).changed).toEqual([]);
        expect((await ctx.fns.session.getEvents({ id: a.id })).some((e: any) => e.type === "model_changed")).toBe(false);
    });

    // cfux / HYPE-3 (2026-12): a 429 with a days-long Retry-After became a silent queue
    // date, and Stop (queue kept) followed by a model switch still waited for it.
    test("switching the model pulls a far-off automatic retry to now, also after Stop", async () => {
        const ctx: any = await mkTestCtx();
        const a = await ctx.fns.agent.start({ model: "mock:test" });
        await ctx.fns.session.appendMessage({ id: a.id, message: { role: "user", content: "still waiting" } });
        await ctx.fns.procs.db.run({
            sql: "UPDATE agents SET next_run_at = ?, last_error = ? WHERE id = ?",
            params: [Date.now() + 5 * 24 * 3_600_000, "anthropic-oauth: rate limited (429) — retry in 420722s", a.id],
        });
        await ctx.fns.agent.stop({ agent: a });
        expect(await ctx.fns.agent.claimPendingTurn({ now: Date.now() })).toBeNull();

        await ctx.fns.agent.setModel({ id: a.id, model: "mock:other" });

        expect((await ctx.fns.agent.claimPendingTurn({ now: Date.now() }))?.id).toBe(a.id);
        expect(await ctx.fns.agent.claimPendingTurn({ now: Date.now() })).toBeNull();   // one run, not two
    });

    test("a switch retries the turn that failed, but not work discarded with Stop nor a running turn", async () => {
        const ctx: any = await mkTestCtx();
        const failed = await ctx.fns.agent.start({ model: "mock:test" });
        const stopped = await ctx.fns.agent.start({ model: "mock:test" });
        const running = await ctx.fns.agent.start({ model: "mock:test" });
        for (const a of [failed, stopped, running]) await ctx.fns.session.appendMessage({ id: a.id, message: { role: "user", content: "answer me" } });
        await ctx.fns.procs.db.run({ sql: "UPDATE agents SET next_run_at = NULL, last_error = 'mock: boom' WHERE id = ?", params: [failed.id] });
        await ctx.fns.procs.db.run({ sql: "UPDATE agents SET next_run_at = NULL, last_error = NULL WHERE id = ?", params: [stopped.id] });
        const later = Date.now() + 3_600_000;
        await ctx.fns.procs.db.run({ sql: "UPDATE agents SET run_state = 'running', run_token = 'busy', next_run_at = ? WHERE id = ?", params: [later, running.id] });

        for (const a of [failed, stopped, running]) await ctx.fns.agent.setModel({ id: a.id, model: "mock:other" });

        const due = async (id: string) => (await ctx.fns.procs.db.select({ sql: "SELECT next_run_at FROM agents WHERE id = ?", params: [id] }))[0].next_run_at;
        const retry = await due(failed.id);
        expect(retry).not.toBeNull();
        expect(Number(retry)).toBeLessThanOrEqual(Date.now());
        expect(await due(stopped.id)).toBeNull();
        expect(Number(await due(running.id))).toBe(later);
    });

    test("a subscription signed in through Hyper OAuth is a credential: switching to it works, without a sign-in it does not", async () => {
        const ctx: any = await mkTestCtx();
        const a = await ctx.fns.agent.start({ model: "mock:test" });
        await expect(ctx.fns.agent.setModel({ id: a.id, model: "google-ultra:gemini-4-neon" })).rejects.toThrow(/no credential for google-ultra/);
        const now = Date.now();
        await ctx.fns.procs.db.run({ sql: "INSERT INTO oauth_credentials(provider, account, access_enc, refresh_enc, expires_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?)", params: ["google-ultra", "default", "x", "y", now + 3_600_000, now, now] });
        await ctx.fns.agent.setModel({ id: a.id, model: "google-ultra:gemini-4-neon" });
        expect(String((await ctx.fns.procs.db.select({ sql: "SELECT model FROM agents WHERE id=?", params: [a.id] }))[0].model)).toBe("google-ultra:gemini-4-neon");
    });

    test("a harness agent keeps its own sign-in: switching to it needs no key in Hyper", async () => {
        const ctx: any = await mkTestCtx();
        const a = await ctx.fns.agent.start({ model: "mock:test" });
        expect((await ctx.fns.agent.setModel({ id: a.id, model: "agy:gemini-4-carbon-high" })).changed).toEqual([a.id]);
    });
});
