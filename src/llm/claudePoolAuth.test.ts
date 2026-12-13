import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

// 2026-12: hs's refresh token was refused ("token exchange rejected") and six chats
// failed on it while adam and work still had quota. A refused login must send the
// request to the next account; quota, outages and throttling must not.
const url = "https://api.anthropic.com/v1/messages";
const body = JSON.stringify({ model: "claude-fable-5-1", stream: true, messages: [{ role: "user", content: "ok" }] });
let c: any;
let sent: string[];
let exchanges: number;
let tokenService: () => Response;
const realFetch = globalThis.fetch;

async function current(account: string) {
    await c.fns.procs.db.run({ sql: "INSERT INTO kv(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value", params: ["llm:claude-pool:current", account] });
}
async function expire(account: string) {
    await c.fns.procs.db.run({ sql: "UPDATE oauth_credentials SET expires_at = ? WHERE provider = 'anthropic-oauth' AND account = ?", params: [Date.now() - 1000, account] });
}
async function request() {
    return c.fns.llm.fetchClaude({ provider: "claude-code", url, init: { method: "POST", headers: { "anthropic-beta": "identity" }, body } });
}
function answer(fn: (account: string) => Response) {
    c.state.registry.llm.connectFetch = async (_: any, __: any, o: any) => {
        const account = new Headers(o.init.headers).get("authorization")!.replace("Bearer token-", "");
        sent.push(account);
        return fn(account);
    };
}
const reconnect = async () => (await c.fns.llm.accountAuthHealth({ action: "list" })).filter((h: any) => h.needsReconnect).map((h: any) => `${h.provider}/${h.account}`);

beforeEach(async () => {
    c = await mkTestCtx({ env: { HYPER_OAUTH_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64") } });
    await c.fns.settings.set({ module: "llm", scopeType: "global", key: "claudeSubscriptionPool", value: true });
    for (const account of ["adam", "hs", "work"]) await c.fns.llm.saveAnthropicOAuth({ account, access: `token-${account}`, refresh: `refresh-${account}`, expiresAt: Date.now() + 3_600_000 });
    c.state.registry.ui.notify = async () => {};
    c.state.registry.llm.refreshClaudeCode = async () => { throw new Error("pool must not read CLI credentials"); };
    c.state.registry.llm.refreshUsage = async () => [];
    sent = [];
    exchanges = 0;
    tokenService = () => Response.json({ error: "invalid_grant" }, { status: 400 });
    globalThis.fetch = (async () => { exchanges++; return tokenService(); }) as unknown as typeof fetch;
    answer(() => new Response("ok"));
});
afterEach(() => { globalThis.fetch = realFetch; });

describe("Claude pool when an account loses its login (isolated Postgres)", () => {
    test("a refused token refresh marks the account for sign-in and the request runs on the next account", async () => {
        await current("hs");
        await expire("hs");
        const first = await request();
        // The next available account in the pool's order takes it.
        expect(first.account).toBe("adam");
        expect(sent).toEqual(["adam"]);
        expect(await reconnect()).toEqual(["anthropic-oauth/hs"]);
        const pool = await c.fns.llm.claudePoolSelect({});
        expect(pool.account).toBe("adam");
        expect(pool.accounts.find((a: any) => a.account === "hs")).toMatchObject({ available: false, needsReconnect: true });
        // The next request does not knock on the refused account again.
        expect((await request()).account).toBe("adam");
        expect(exchanges).toBe(1);
        expect((await c.fns.llm.resolveEndpoint({ model: "claude-code/hs:claude-fable-5-1" })).account).toBe("adam");
        await expect(c.fns.llm.claudePoolSelect({ preferredAccount: "hs" })).rejects.toThrow("needs a new sign-in");
    });

    test("a 401 on the request marks that account and replays the unanswered request once on the next", async () => {
        await current("adam");
        answer(account => account === "adam" ? Response.json({ type: "error", error: { type: "authentication_error" } }, { status: 401 }) : new Response("ok"));
        const result = await request();
        expect(result.account).toBe("hs");
        expect(sent).toEqual(["adam", "hs"]);
        expect(await reconnect()).toEqual(["anthropic-oauth/adam"]);
    });

    test("an outage of the token service, throttling and server errors are not a lost login", async () => {
        await current("hs");
        await expire("hs");
        tokenService = () => new Response("busy", { status: 503 });
        await expect(request()).rejects.toThrow("token service unavailable");
        tokenService = () => new Response("slow down", { status: 429 });
        await expect(request()).rejects.toThrow("token service unavailable");
        expect(sent).toEqual([]);
        await c.fns.llm.saveAnthropicOAuth({ account: "hs", access: "token-hs", refresh: "refresh-hs", expiresAt: Date.now() + 3_600_000 });
        answer(() => new Response("overloaded", { status: 529 }));
        expect((await request()).response.status).toBe(529);
        answer(() => new Response("forbidden", { status: 403 }));
        expect((await request()).response.status).toBe(403);
        expect(sent).toEqual(["hs", "hs"]);
        expect(await reconnect()).toEqual([]);
        expect((await c.fns.llm.claudePoolSelect({})).account).toBe("hs");
    });

    test("when every account needs a sign-in the error says so instead of parking for a quota reset", async () => {
        for (const account of ["adam", "hs", "work"]) await expire(account);
        await expect(request()).rejects.toMatchObject({ failure: { kind: "auth", provider: "claude-pool" } });
        expect(exchanges).toBe(3);
        expect(sent).toEqual([]);
        await expect(c.fns.llm.resolveEndpoint({ model: "claude-code:claude-fable-5-1" })).rejects.toThrow("needs a new sign-in");
        // Signing in again puts the account straight back into the pool.
        await c.fns.llm.saveAnthropicOAuth({ account: "work", access: "token-work", refresh: "refresh-work", expiresAt: Date.now() + 3_600_000 });
        expect(await reconnect()).toEqual(["anthropic-oauth/adam", "anthropic-oauth/hs"]);
        expect((await request()).account).toBe("work");
    });

    test("pooled callers leave the bearer to fetchClaude, so a refused current account costs no request", async () => {
        await current("hs");
        await expire("hs");
        const ep = await c.fns.llm.resolveEndpoint({ model: "claude-code:claude-fable-5-1" });
        expect(ep).toMatchObject({ provider: "anthropic-oauth", account: "hs", pooled: true });
        answer(() => Response.json({ content: [{ type: "text", text: "done" }], stop_reason: "end_turn" }));
        const out = await c.fns.llm.call({ model: "claude-code:claude-fable-5-1", user: "hi" });
        expect(out.text).toBe("done");
        expect(sent).toEqual(["adam"]);
    });
});
