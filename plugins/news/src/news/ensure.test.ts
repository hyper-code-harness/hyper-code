import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import ensure from "./ensure";

test("news.ensure applies exactly the News migrations, never other modules' pending ones", async () => {
    const calls: any[] = [];
    const ctx: any = { fns: { procs: { migrate: { up: async (opts: any) => { calls.push(opts); } } } } };
    await ensure(ctx, null, {});
    expect(calls).toHaveLength(1);
    const own = readdirSync(import.meta.dir)
        .map(f => /^\$migration_(\d{14}_.+)\.ts$/.exec(f)?.[1])
        .filter((id): id is string => !!id)
        .sort();
    expect(own.length).toBeGreaterThan(0);
    expect([...calls[0].only].sort()).toEqual(own);
});
