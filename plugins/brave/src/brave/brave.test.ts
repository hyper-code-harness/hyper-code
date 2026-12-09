import { afterEach, expect, test } from "bun:test";
import search from "./search.ts";
import usage from "./usage.ts";

// Spend journal: every Brave request is a brave.calls row (billed only on success); brave.usage sums it with the configured price.
const rows: any[][] = [];
const ctx: any = {
    env: { BRAVE_SEARCH_API_KEY: "k" },
    state: {},
    fns: {
        procs: {
            log: { warn: () => {} },
            db: {
                run: async ({ params }: any) => { rows.push(params); },
                select: async ({ sql }: any) => sql.includes("GROUP BY")
                    ? [{ key: "dealInsights.leadResearch", requests: 3, billed: 2, failed: 1 }]
                    : [{ at: "2026-11-30T10:00:00Z", status: 402, code: "CREDIT_EXHAUSTED", error: "x" }],
            },
        },
        settings: { getNumber: async () => 0.01 },
        // upstream observer (braveUsage) off: just performs the request
        braveUsage: { observe: async ({ send }: any) => send(() => {}) },
    },
};
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; rows.length = 0; });

test("a successful request is journaled as billed with its source and agent", async () => {
    globalThis.fetch = (async () => new Response(JSON.stringify({ web: { results: [{ title: "A", url: "https://a" }] } }), { status: 200 })) as any;
    const r = await search(ctx, { agentId: "ab" } as any, { query: "aidbox", count: 5, source: "dealInsights.leadResearch" });
    expect(r.results).toHaveLength(1);
    const p = rows[0]!;
    expect([p[0], p[1], p[3], p[4], p[5], p[7], p[9], p[10]]).toEqual(["aidbox", 5, 200, true, null, 1, "dealInsights.leadResearch", "ab"]);
});

test("a 402 is journaled as not billed with Brave's error code, and still throws", async () => {
    globalThis.fetch = (async () => new Response('{"error":{"code":"CREDIT_EXHAUSTED"}}', { status: 402, statusText: "Payment Required" })) as any;
    await expect(search(ctx, null, { query: "x" })).rejects.toThrow("402");
    expect([rows[0]![3], rows[0]![4], rows[0]![5], rows[0]![9]]).toEqual([402, false, "CREDIT_EXHAUSTED", "direct"]);
});

test("usage: totals and cost from billed requests, the last error", async () => {
    const u = await usage(ctx, null, { groupBy: "source" });
    expect(u.total).toEqual({ requests: 3, billed: 2, failed: 1, costUsd: 0.02 });
    expect(u.rows[0]!.key).toBe("dealInsights.leadResearch");
    expect(u.lastError?.code).toBe("CREDIT_EXHAUSTED");
});
