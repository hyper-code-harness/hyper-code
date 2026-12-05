import { describe, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

describe("encrypted local secret store", () => {
    test("persists encrypted values and binds namespace/name", async () => {
        const ctx = await mkTestCtx({ env: { HYPER_OAUTH_ENCRYPTION_KEY: Buffer.alloc(32, 11).toString("base64") } });
        await ctx.fns.secrets.putLocal({ namespace: "google", name: "token:a", value: "refresh-secret", source: "test" });
        const [row] = await ctx.fns.procs.db.select({ sql: "SELECT value_enc,source,version FROM local_secrets WHERE namespace=? AND name=?", params: ["google", "token:a"] });
        expect(row.value_enc).not.toContain("refresh-secret");
        expect(row.source).toBe("test");
        expect(await ctx.fns.secrets.getLocal({ namespace: "google", name: "token:a" })).toBe("refresh-secret");
        await expect(ctx.fns.secrets.decryptLocal({ namespace: "google", name: "token:b", envelope: row.value_enc })).rejects.toThrow("cannot be decrypted");
    });

    test("transparent get uses encrypted local value before bootstrap provider", async () => {
        const ctx = await mkTestCtx({ env: { HYPER_OAUTH_ENCRYPTION_KEY: Buffer.alloc(32, 12).toString("base64") } });
        await ctx.fns.secrets.putLocal({ namespace: "service", name: "api", value: "cached-secret" });
        ctx.state.registry.secrets.resolve = async () => { throw new Error("bootstrap must not run"); };
        expect(await ctx.fns.secrets.get({ ref: "op://vault/item/field", namespace: "service", name: "api" })).toBe("cached-secret");
    });

    test("first bootstrap resolution is encrypted and survives memory reset", async () => {
        const ctx = await mkTestCtx({ env: { HYPER_OAUTH_ENCRYPTION_KEY: Buffer.alloc(32, 13).toString("base64") } });
        let calls = 0;
        ctx.state.registry.secrets.resolve = async () => { calls++; return "from-provider"; };
        expect(await ctx.fns.secrets.get({ ref: "op://vault/item/field", namespace: "service", name: "api" })).toBe("from-provider");
        (ctx.state as any).secrets = undefined;
        ctx.state.registry.secrets.resolve = async () => { throw new Error("provider offline"); };
        expect(await ctx.fns.secrets.get({ ref: "op://vault/item/field", namespace: "service", name: "api" })).toBe("from-provider");
        expect(calls).toBe(1);
    });

    test("secret://<ns>/… goes to a registered provider and is never stored locally", async () => {
        const ctx = await mkTestCtx({ env: { HYPER_OAUTH_ENCRYPTION_KEY: Buffer.alloc(32, 14).toString("base64") } });
        let calls = 0;
        ctx.fns.procs.hooks.register({ name: "secrets.provider.hn", id: "test", fn: async (_c: any, _s: any, o: any) => { calls++; return { value: o.path === "ops/github/password" ? "remote-secret" : null }; } });
        expect(await ctx.fns.secrets.get({ ref: "secret://hn/ops/github/password" })).toBe("remote-secret");
        expect(await ctx.fns.secrets.get({ ref: "secret://hn/ops/github/password" })).toBe("remote-secret");
        expect(calls).toBe(1);
        expect(await ctx.fns.secrets.get({ ref: "secret://hn/ops/missing/password" })).toBeNull();
        const rows = await ctx.fns.procs.db.select({ sql: "SELECT count(*) AS n FROM local_secrets WHERE namespace = 'hn'", params: [] });
        expect(Number(rows[0].n)).toBe(0);
    });

    test("set, list and move go to the plugged-in store; nothing of its namespace is stored locally", async () => {
        const ctx = await mkTestCtx({ env: { HYPER_OAUTH_ENCRYPTION_KEY: Buffer.alloc(32, 15).toString("base64") } });
        const store = new Map<string, string>();
        ctx.fns.procs.hooks.register({ name: "secrets.provider.hn", id: "test", fn: async (_c: any, _s: any, o: any) => {
            if (o.op === "set") { store.set(o.ref, o.value); return { stored: true, version: 1 }; }
            if (o.op === "list") return { items: [...store.keys()].filter(r => r.includes(o.query ?? "")).map(ref => ({ ref, name: ref.slice(12) })) };
            return { value: store.get(o.ref) ?? null };
        } });
        expect(await ctx.fns.secrets.store({ op: "stores" })).toEqual(["hn"]);
        expect(await ctx.fns.secrets.set({ ref: "secret://hn/ops/github/token", value: "t1" })).toEqual({ ref: "secret://hn/ops/github/token", version: 1 });
        expect(await ctx.fns.secrets.get({ ref: "secret://hn/ops/github/token" })).toBe("t1");
        await ctx.fns.secrets.set({ ref: "secret://brave/apiKey", value: "k1" });
        const moved = await ctx.fns.secrets.move({ from: "secret://brave/apiKey", to: "secret://hn/api-keys/brave/api_key", removeLocal: true });
        expect(moved).toMatchObject({ verified: true, removedLocal: true });
        expect(await ctx.fns.secrets.getLocal({ namespace: "brave", name: "apiKey" })).toBeNull();
        const refs = (await ctx.fns.secrets.list({})).map((x: any) => x.ref).sort();
        expect(refs).toEqual(["secret://hn/api-keys/brave/api_key", "secret://hn/ops/github/token"]);
        expect(JSON.stringify(await ctx.fns.secrets.list({}))).not.toContain("k1");
        const rows = await ctx.fns.procs.db.select({ sql: "SELECT count(*) AS n FROM local_secrets WHERE namespace = 'hn'", params: [] });
        expect(Number(rows[0].n)).toBe(0);
    });
});
