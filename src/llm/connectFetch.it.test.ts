import { describe, expect, test } from "bun:test";
import connectFetch from "./connectFetch";

const call = (opts: Parameters<typeof connectFetch>[2]) => connectFetch({} as any, null, opts);

describe("llm.connectFetch", () => {
    test("no headers within ms → rejects with diagnostic AND the server sees the request aborted", async () => {
        let aborted = false;
        const server = Bun.serve({ port: 0, idleTimeout: 0, fetch: async (req) => {
            req.signal.addEventListener("abort", () => { aborted = true; });
            await Bun.sleep(2000); return new Response("late");
        } });
        try {
            const t = performance.now();
            const err = await call({ url: `http://127.0.0.1:${server.port}/`, init: {}, ms: 150 }).catch((e) => e);
            expect(err).toBeInstanceOf(Error);
            expect(err.message).toContain("no response from provider in 0.15s");
            expect(err.message).toContain("response headers timed out");
            expect(err.message).toContain("llm.responseHeadersTimeoutMs");
            expect((err as { code?: string }).code).toBe("RESPONSE_HEADERS_TIMEOUT");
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
        const server = Bun.serve({ port: 0, idleTimeout: 0, fetch: async () => { await Bun.sleep(200); return new Response("whole answer"); } });
        try {
            expect(await (await call({ url: `http://127.0.0.1:${server.port}/`, init: {}, ms: 2000 })).text()).toBe("whole answer");
        } finally { server.stop(true); }
    });

    test("caller cancellation aborts in-flight fetch and cleans up abort listener", async () => {
        let serverAborted = false;
        const server = Bun.serve({ port: 0, idleTimeout: 0, fetch: async (req) => {
            req.signal.addEventListener("abort", () => { serverAborted = true; });
            await Bun.sleep(2000);
            return new Response("late");
        } });
        try {
            const controller = new AbortController();
            let added = 0;
            let removed = 0;
            const origAdd = controller.signal.addEventListener.bind(controller.signal);
            const origRemove = controller.signal.removeEventListener.bind(controller.signal);
            controller.signal.addEventListener = ((...args: Parameters<AbortSignal["addEventListener"]>) => { added++; return origAdd(...args); }) as AbortSignal["addEventListener"];
            controller.signal.removeEventListener = ((...args: Parameters<AbortSignal["removeEventListener"]>) => { removed++; return origRemove(...args); }) as AbortSignal["removeEventListener"];

            setTimeout(() => controller.abort(new Error("caller cancelled")), 80);
            await expect(call({ url: `http://127.0.0.1:${server.port}/`, init: { signal: controller.signal }, ms: 5000 })).rejects.toThrow("caller cancelled");
            expect(added).toBeGreaterThan(0);
            expect(removed).toBe(added);
            for (let i = 0; i < 20 && !serverAborted; i++) await Bun.sleep(25);
            expect(serverAborted).toBe(true);
        } finally { server.stop(true); }
    });

    test("already-aborted caller signal rejects immediately without contacting server", async () => {
        let hits = 0;
        const server = Bun.serve({ port: 0, idleTimeout: 0, fetch: () => { hits++; return new Response("ok"); } });
        try {
            const controller = new AbortController();
            controller.abort(new Error("already cancelled"));
            await expect(call({ url: `http://127.0.0.1:${server.port}/`, init: { signal: controller.signal }, ms: 5000 })).rejects.toThrow("already cancelled");
            expect(hits).toBe(0);
        } finally { server.stop(true); }
    });

    test("caller signal still cancels body streaming after headers arrive, while listener is cleaned up", async () => {
        const server = Bun.serve({ port: 0, idleTimeout: 0, fetch: () => new Response(new ReadableStream({
            async start(c) {
                c.enqueue(new TextEncoder().encode("first"));
                await Bun.sleep(2000);
                try { c.enqueue(new TextEncoder().encode("second")); c.close(); } catch { /* stream closed on client abort */ }
            },
        })) });
        try {
            const controller = new AbortController();
            let added = 0;
            let removed = 0;
            const origAdd = controller.signal.addEventListener.bind(controller.signal);
            const origRemove = controller.signal.removeEventListener.bind(controller.signal);
            controller.signal.addEventListener = ((...args: Parameters<AbortSignal["addEventListener"]>) => { added++; return origAdd(...args); }) as AbortSignal["addEventListener"];
            controller.signal.removeEventListener = ((...args: Parameters<AbortSignal["removeEventListener"]>) => { removed++; return origRemove(...args); }) as AbortSignal["removeEventListener"];

            const res = await call({ url: `http://127.0.0.1:${server.port}/`, init: { signal: controller.signal }, ms: 500 });
            expect(removed).toBe(added);
            const reader = res.body!.getReader();
            const first = await reader.read();
            expect(new TextDecoder().decode(first.value)).toBe("first");
            setTimeout(() => controller.abort(new Error("stop mid-stream")), 60);
            await expect(reader.read()).rejects.toThrow();
        } finally { server.stop(true); }
    });
});
