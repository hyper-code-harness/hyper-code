// A JavaScript array passed as ONE bind value must reach Postgres as an array for the type the SQL casts it
// to. The codebase relies on it in two shapes: `= ANY(?::text[])` / `unnest(?::bigint[])` (agent cache,
// canvas, news, hackernews) and `?::jsonb` for JSON columns. A driver change that joins arrays into
// "a,b" (reported for an older Bun in PR #43) or a helper that turns every array into a Postgres array
// literal (that PR's fix) breaks one of the two. Both are pinned here against the real test database.
import { test, expect } from "bun:test";
import { testCtx } from "../../$test";

const ctx = await testCtx();

async function table() {
    await ctx.fns.procs.db.exec({ sql: "DROP TABLE IF EXISTS arr_params; CREATE TABLE arr_params (id TEXT, n BIGINT, doc JSONB)" });
    await ctx.fns.procs.db.run({
        sql: "INSERT INTO arr_params (id, n) VALUES (?, ?), (?, ?), (?, ?), (?, ?)",
        params: ["a", 1, "b", 2, "c", 3, "a,b", 4],
    });
}

test("an array bind value works with ANY(?::text[]) and ANY(?::bigint[])", async () => {
    await table();
    const text = await ctx.fns.procs.db.select({ sql: "SELECT id FROM arr_params WHERE id = ANY(?::text[]) ORDER BY id", params: [["a", "c"]] });
    expect(text).toEqual([{ id: "a" }, { id: "c" }]);
    const nums = await ctx.fns.procs.db.select({ sql: "SELECT n FROM arr_params WHERE n = ANY(?::bigint[]) ORDER BY n", params: [[1, 3]] });
    expect(nums.map((r: any) => Number(r.n))).toEqual([1, 3]);
    const none = await ctx.fns.procs.db.select({ sql: "SELECT id FROM arr_params WHERE id = ANY(?::text[])", params: [[]] });
    expect(none).toEqual([]);
});

test("an element with a comma, a quote or a backslash stays one element", async () => {
    await table();
    // Joined into "a,b" the list would match "a" and "b"; as an array it matches only the row "a,b".
    const comma = await ctx.fns.procs.db.select({ sql: "SELECT id FROM arr_params WHERE id = ANY(?::text[])", params: [["a,b"]] });
    expect(comma).toEqual([{ id: "a,b" }]);
    const [row] = await ctx.fns.procs.db.select({ sql: "SELECT ?::text[] AS v", params: [['say "hi"', "back\\slash", "{x}"]] });
    expect(row.v).toEqual(['say "hi"', "back\\slash", "{x}"]);
});

test("unnest(?::bigint[]) WITH ORDINALITY keeps the order of the array", async () => {
    const rows = await ctx.fns.procs.db.select({
        sql: "SELECT id, n FROM unnest(?::bigint[]) WITH ORDINALITY AS t(id, n) ORDER BY n",
        params: [[30, 10, 20]],
    });
    expect(rows.map((r: any) => [Number(r.id), Number(r.n)])).toEqual([[30, 1], [10, 2], [20, 3]]);
});

test("an array bound to ?::jsonb is stored as a JSON array, not a Postgres array literal", async () => {
    await table();
    await ctx.fns.procs.db.run({ sql: "UPDATE arr_params SET doc = ?::jsonb WHERE id = ?", params: [[1, "x", { k: true }], "a"] });
    const [row] = await ctx.fns.procs.db.select({ sql: "SELECT doc, jsonb_typeof(doc) AS t FROM arr_params WHERE id = ?", params: ["a"] });
    expect(row.t).toBe("array");
    expect(row.doc).toEqual([1, "x", { k: true }]);
    const [lit] = await ctx.fns.procs.db.select({ sql: "SELECT ?::jsonb AS j", params: [[{ a: 1 }]] });
    expect(lit.j).toEqual([{ a: 1 }]);
});
