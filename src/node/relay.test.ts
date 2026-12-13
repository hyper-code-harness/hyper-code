import { describe, expect, test } from "bun:test";
import relay from "./relay";

async function mkTestCtx(): Promise<any> {
    const registry: any = { node: { relay }, llm: {}, procs: { log: { info: () => {} } } };
    const ctx: any = { state: { registry }, env: {} };
    const proxy = (obj: any): any => new Proxy({}, { get: (_t, key) => typeof obj[key] === "function"
        ? (opts: any) => obj[key](ctx, null, opts) : proxy(obj[key]) });
    ctx.fns = proxy(registry);
    return ctx;
}

describe("node.relay", () => {
    test("merges the client's anthropic-beta with the host's identity betas", async () => {
        const ctx: any = await mkTestCtx();
        const reg = ctx.state.registry;
        reg.node.authorize = async () => ({ ok: true, client: { name: "c", providers: ["claude-code"] }, hops: 0 });
        reg.node.catalog = async () => [{ id: "claude-x", api: "anthropic", provider: "claude-code", account: "default" }];
        reg.node.upstream = async () => ({ url: "https://upstream.test/v1/messages", kind: "subscription", headers: { "content-type": "application/json", "anthropic-beta": "claude-code-20250219,oauth-2025-04-20" } });
        reg.llm.fetchClaude = async (_c: any, _s: any, o: any) => ({ response: await fetch(o.url, o.init) });
        const realFetch = globalThis.fetch;
        let sent: Record<string, string> = {};
        globalThis.fetch = (async (_url: any, init: any) => { sent = init.headers; return new Response("{}", { status: 200 }); }) as any;
        try {
            const req = new Request("http://host/v1/anthropic", { method: "POST", headers: { "anthropic-beta": "claude-code-20250219,compact-2026-09-04" }, body: JSON.stringify({ model: "claude-x" }) });
            const res = await ctx.fns.node.relay({ req, api: "anthropic" });
            expect(res.status).toBe(200);
            expect(sent["anthropic-beta"]).toBe("claude-code-20250219,oauth-2025-04-20,compact-2026-09-04");
        } finally { globalThis.fetch = realFetch; }
    });

    for (const stream of [false, true]) {
        test(`${stream ? "streaming" : "non-streaming"} request: header wait ${stream ? "stays default" : "is llm.callTimeoutMs"} and idle cut ${stream ? "is kept" : "is lifted"}`, async () => {
            const ctx: any = await mkTestCtx();
            const reg = ctx.state.registry;
            reg.settings = { getNumber: async () => 250000 };
            reg.node.authorize = async () => ({ ok: true, client: { name: "c", providers: ["claude-code"] }, hops: 0 });
            reg.node.catalog = async () => [{ id: "claude-x", api: "anthropic", provider: "claude-code", account: "default" }];
            reg.node.upstream = async () => ({ url: "https://upstream.test/v1/messages", kind: "subscription", headers: { "content-type": "application/json" } });
            let connectMs: number | undefined = -1;
            reg.llm.fetchClaude = async (_c: any, _s: any, o: any) => { connectMs = o.connectMs; return { response: new Response("{}", { status: 200 }) }; };
            const lifted: Request[] = [];
            ctx.state.procs = { http: { server: { server: { timeout: (req: Request, seconds: number) => { if (seconds === 0) lifted.push(req); } } } } };
            const req = new Request("http://host/v1/anthropic", { method: "POST", body: JSON.stringify({ model: "claude-x", stream }) });
            expect((await ctx.fns.node.relay({ req, api: "anthropic" })).status).toBe(200);
            if (stream) expect(connectMs).toBeUndefined();
            else expect(connectMs).toBe(250000);
            expect(lifted).toEqual(stream ? [] : [req]);
        });
    }
});

