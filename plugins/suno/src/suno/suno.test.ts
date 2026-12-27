// suno.* against a fake browser tab: no network, no account, nothing spent.
import { afterAll, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { testCtx } from "../../../../src/$test";

const ID = "22d39734-bb8a-475d-8b87-34a4b929ffa8";
const dir = `${process.cwd()}/.test-tmp/suno-${process.pid}`;
afterAll(() => rm(dir, { recursive: true, force: true }));

const clip = (status: string) => ({ id: ID, title: "Desert", status, metadata: { duration: 12, tags: "slow" }, major_model_version: "v6.1", created_at: "2026-12-26" });
async function mk(answer: (expression: string) => any) {
    const ctx = (await testCtx({ env: { PROCS_PLUGINS: "./plugins" } })) as any;
    const seen: string[] = [];
    ctx.state.registry.browser.navigate = async () => "";
    ctx.state.registry.browser.evaluate = async (_c: any, _s: any, o: any) => {
        if (o.expression === "location.href") return "https://suno.com/create";
        seen.push(o.expression);
        return answer(o.expression);
    };
    return { suno: ctx.fns.suno, seen };
}
const billing = { status: 200, body: { plan: { name: "Premier" }, total_credits_left: 100, models: [] } };

test("api accepts only /api/ paths and says when nobody is signed in", async () => {
    const { suno } = await mk(() => ({ status: 401, body: null }));
    await expect(suno.api({ path: "https://example.com" })).rejects.toThrow("must start with /api/");
    await expect(suno.api({ path: "/api/billing/info/" })).rejects.toThrow("not signed in");
});

test("status turns a clip into a short song", async () => {
    const { suno } = await mk(() => ({ status: 200, body: clip("complete") }));
    expect(await suno.status({ ids: [ID] })).toMatchObject([{ id: ID, title: "Desert", done: true, failed: false, seconds: 12, model: "v6.1" }]);
    await expect(suno.status({ ids: ["../x"] })).rejects.toThrow("invalid ids");
});

test("create without confirmSpend only fills the form", async () => {
    const { suno, seen } = await mk(e => e.includes("billing/info") ? billing : { style: "slow", lyrics: "", title: "", exclude: "" });
    expect(await suno.create({ style: "slow" })).toMatchObject({ dryRun: true, creditsLeft: 100, ids: [] });
    expect(seen.some(e => e.includes("Create song"))).toBe(false);
});

test("create stops when a field was not filled as asked, even with confirmSpend", async () => {
    const { suno, seen } = await mk(e => e.includes("billing/info") ? billing : { style: "other", lyrics: "", title: "", exclude: "" });
    await expect(suno.create({ style: "slow", confirmSpend: true })).rejects.toThrow("field style");
    expect(seen.some(e => e.includes("Create song"))).toBe(false);
});

test("download refuses an unfinished song before unlocking it", async () => {
    const { suno, seen } = await mk(() => ({ status: 200, body: clip("streaming") }));
    await expect(suno.download({ id: ID, out: `${dir}/a.mp3` })).rejects.toThrow("not complete");
    expect(seen.some(e => e.includes("download/authorize"))).toBe(false);
});

test("download unlocks the song, then saves the file", async () => {
    const server = Bun.serve({ port: 0, fetch: () => new Response("sound") });
    const realFetch = globalThis.fetch;
    globalThis.fetch = ((url: any, init: any) => realFetch(String(url).replace("https://cdn.test", `http://127.0.0.1:${server.port}`), init)) as any;
    try {
        const { suno, seen } = await mk(e => e.includes("download/authorize") ? { status: 200, body: { ok: true, already_unlocked: false, credit_deducted: true } }
            : e.includes("/api/download/clip/") ? { status: 200, body: { ok: true, status: "ready", download_url: "https://cdn.test/a.mp3" } }
            : { status: 200, body: clip("complete") });
        expect(await suno.download({ id: ID, out: `${dir}/a.mp3` })).toEqual({ id: ID, path: `${dir}/a.mp3`, bytes: 5 });
        expect(seen.findIndex(e => e.includes("download/authorize"))).toBeLessThan(seen.findIndex(e => e.includes("/api/download/clip/")));
    } finally { globalThis.fetch = realFetch; server.stop(true); }
});

test("a closed tab is forgotten and opened again", async () => {
    const ctx = (await testCtx({ env: { PROCS_PLUGINS: "./plugins" } })) as any, b = ctx.state.registry.browser;
    let open = false, forgotten = 0;
    b.sessionForget = async () => { forgotten++; open = true; return { forgotten: true }; };
    b.navigate = async () => { if (!open) throw new Error("CDP target was closed"); return ""; };
    b.evaluate = async () => { if (!open) throw new Error("CDP target was closed"); return { status: 200, body: clip("complete") }; };
    expect(await ctx.fns.suno.status({ ids: [ID] })).toMatchObject([{ id: ID, done: true }]);
    expect(forgotten).toBe(1);
});
