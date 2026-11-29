import { describe, expect, test } from "bun:test";
import read from "./read";

type Snapshot = { content: string; url?: string; title?: string; truncated?: boolean };

function context(snapshots: Snapshot[], options: { navigateError?: Error; closeError?: Error } = {}) {
    const calls = { navigate: 0, snapshot: [] as any[], close: 0 };
    let index = 0;
    const ctx = {
        fns: {
            browser: {
                navigate: async () => { calls.navigate += 1; if (options.navigateError) throw options.navigateError; },
                snapshot: async (opts: any) => {
                    calls.snapshot.push(opts);
                    const value = snapshots[Math.min(index, snapshots.length - 1)];
                    index += 1;
                    return { url: "https://example.test/final", title: "Example", truncated: false, ...value };
                },
                tabClose: async () => { calls.close += 1; if (options.closeError) throw options.closeError; },
            },
        },
    } as unknown as Context;
    return { ctx, calls };
}

describe("websearch.read", () => {
    test("keeps the longest capture and stops once its length stabilizes", async () => {
        const { ctx, calls } = context([{ content: "short" }, { content: "a longer capture" }, { content: "same-sized text!" }]);
        const result = await read(ctx, null, { url: "https://example.test/start", settleMs: 0, stabilizeMs: 0, maxAttempts: 5 });
        expect(result.markdown).toBe("a longer capture");
        expect(result.attempts).toBe(3);
        expect(calls.snapshot).toHaveLength(3);
        expect(calls.close).toBe(1);
    });

    test("requests the 2000-node browser cap for Markdown snapshots", async () => {
        const { ctx, calls } = context([{ content: "content" }, { content: "content" }]);
        await read(ctx, null, { url: "https://example.test", settleMs: 0, stabilizeMs: 0 });
        expect(calls.snapshot[0]).toMatchObject({ mode: "markdown", readable: true, maxNodes: 2_000 });
    });

    test("stops immediately at browser truncation", async () => {
        const { ctx, calls } = context([{ content: "bounded", truncated: true }, { content: "never reached" }]);
        const result = await read(ctx, null, { url: "https://example.test", settleMs: 0, stabilizeMs: 0 });
        expect(result.truncated).toBe(true);
        expect(result.attempts).toBe(1);
        expect(calls.snapshot).toHaveLength(1);
    });

    test("closes its tab after navigation, snapshot, or empty-content failures", async () => {
        const navigation = context([{ content: "unused" }], { navigateError: new Error("navigation failed") });
        await expect(read(navigation.ctx, null, { url: "https://example.test", settleMs: 0 })).rejects.toThrow("navigation failed");
        expect(navigation.calls.close).toBe(1);

        const empty = context([{ content: "" }, { content: "" }]);
        await expect(read(empty.ctx, null, { url: "https://example.test", settleMs: 0, stabilizeMs: 0 })).rejects.toThrow("no readable content");
        expect(empty.calls.close).toBe(1);
    });

    test("ignores tab-close errors after a successful read", async () => {
        const { ctx } = context([{ content: "ok" }, { content: "ok" }], { closeError: new Error("already closed") });
        const result = await read(ctx, null, { url: "https://example.test", settleMs: 0, stabilizeMs: 0 });
        expect(result.markdown).toBe("ok");
    });
});
