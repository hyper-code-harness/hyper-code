import { describe, expect, test } from "bun:test";
import connectFetch from "./connectFetch";

const call = (opts: Parameters<typeof connectFetch>[2]) => connectFetch({} as any, null, opts);

describe("llm.connectFetch", () => {
    test("no headers within ms → rejects AND the server sees the request aborted", async () => {
        let aborted = false;
        const server = Bun.serve({ port: 0, idleTimeout: 0, fetch: async (req) => {
            req.signal.addEventListener("abort", () => { aborted = true; });
            await Bun.sleep(2000); return new Response("late");
        } });
        try {
            const t = performance.now();
            await expect(call({ url: `http://127.0.0.1:${server.port}/`, init: {}, ms: 150 })).rejects.toThrow("no response from provider in 0.15s");
            expect(performance.now() - t).toBeLessThan(1000);
            for (let i = 0; i < 20 && !aborted; i++) await Bun.sleep(25);
            expect(aborted).toBe(true);
        } finally { server.stop(true); }
    });

    test("headers in time → the slow body is NOT cut by the deadline", async () => {
        const server = Bun.serve({ port: 0, idleTimeout: 0, fetch: () => new Response(new ReadableStream({
            async start(c) { c.enqueue(new TextEncoder().encode("a")); await Bun.sleep(300); c.enqueue(new TextEncoder().encode("b")); c.close(); },
        })) });
        try {
            const res = await call({ url: `http://127.0.0.1:${server.port}/`, init: {}, ms: 100 });
            expect(await res.text()).toBe("ab");
        } finally { server.stop(true); }
    });

    test("a long wait passes when ms allows it (non-streaming answer)", async () => {
        const server = Bun.serve({ port: 0, idleTimeout: 0, fetch: async () => { await Bun.sleep(400); return new Response("whole answer"); } });
        try {
            expect(await (await call({ url: `http://127.0.0.1:${server.port}/`, init: {}, ms: 2000 })).text()).toBe("whole answer");
        } finally { server.stop(true); }
    });

    test("the caller's signal still cancels", async () => {
        const server = Bun.serve({ port: 0, idleTimeout: 0, fetch: async () => { await Bun.sleep(2000); return new Response("late"); } });
        try {
            const controller = new AbortController();
            setTimeout(() => controller.abort(new Error("caller cancelled")), 100);
            await expect(call({ url: `http://127.0.0.1:${server.port}/`, init: { signal: controller.signal }, ms: 5000 })).rejects.toThrow();
        } finally { server.stop(true); }
    });
});
