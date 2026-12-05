import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore } from "./store.ts";
import { expire } from "./backup.ts";

// every temp repo is removed after the test, also when an expect fails
import { afterEach } from "bun:test";
const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "pgb-exp-")); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const day = 86400_000, now = Date.parse("2026-12-31T00:00:00Z");
const seg = (n: number) => "00000001" + "00000000" + n.toString(16).toUpperCase().padStart(8, "0");

test("expire keeps the window + one older backup and all WAL from its start", async () => {
    const dir = tmp(), s = openStore(dir);
    // weekly backups 70, 63, …, 0 days ago; backup k starts at segment 10*k
    const ages = [70, 63, 56, 49, 42, 35, 28, 21, 14, 7, 0];
    for (const [k, age] of ages.entries()) {
        const id = `b${String(k).padStart(2, "0")}`, at = new Date(now - age * day).toISOString();
        await s.put(`base/${id}/meta.json`, Buffer.from(JSON.stringify({ id, finishedAt: at, startWal: seg(10 * k) })));
        await s.put(`base/${id}/data.tar.zst.enc`, Buffer.from("x"));
    }
    for (let n = 0; n <= 110; n++) await s.put(`wal/${seg(n)}.zst.enc`, Buffer.from("w"));
    await s.put("wal/00000002.history.enc", Buffer.from("h"));

    const dry = await expire({ store: s, keepDays: 30, minFull: 1, now, dryRun: true });
    expect(dry.oldestKept).toBe("b05");                 // 35 days: the newest one older than 30 days — covers the window start
    expect(dry.dropBackups).toEqual(["b00", "b01", "b02", "b03", "b04"]);
    expect((await s.list("wal/")).length).toBe(112);   // dry run deletes nothing

    const r = await expire({ store: s, keepDays: 30, minFull: 1, now });
    expect(r.dropWal).toBe(50);                         // segments 0..49, before b5's start (50)
    const wal = await s.list("wal/");
    expect(wal).toContain("wal/00000002.history.enc");   // history files are kept
    expect(wal).toContain(`wal/${seg(50)}.zst.enc`);
    expect(wal).not.toContain(`wal/${seg(49)}.zst.enc`);
    expect((await s.list("base/")).some(k => k.startsWith("base/b04/"))).toBe(false);
    expect((await s.list("base/")).some(k => k.startsWith("base/b05/"))).toBe(true);

    // a single old backup is never removed (minFull)
    const d2 = tmp(), s2 = openStore(d2);
    await s2.put("base/only/meta.json", Buffer.from(JSON.stringify({ id: "only", finishedAt: new Date(now - 90 * day).toISOString(), startWal: seg(5) })));
    expect((await expire({ store: s2, keepDays: 30, minFull: 1, now })).dropBackups).toEqual([]);
});

test("expire keeps WAL of a newer backup on another timeline that starts at a lower segment", async () => {
    const dir = tmp(), s = openStore(dir);
    const tl = (t: number, n: number) => t.toString(16).toUpperCase().padStart(8, "0") + "00000000" + n.toString(16).toUpperCase().padStart(8, "0");
    const put = (id: string, age: number, startWal: string) => s.put(`base/${id}/meta.json`, Buffer.from(JSON.stringify({ id, finishedAt: new Date(now - age * day).toISOString(), startWal })));
    await put("b0", 20, tl(1, 0x50)); await put("b1", 5, tl(1, 0x100)); await put("b2", 1, tl(1, 0x200)); await put("b3", 0, tl(2, 0x150));   // c: after PITR, TLI 2 forked at 0x140
    for (let n = 0xF0; n <= 0x210; n++) await s.put(`wal/${tl(1, n)}.zst.enc`, Buffer.from("w"));
    for (let n = 0x140; n <= 0x160; n++) await s.put(`wal/${tl(2, n)}.zst.enc`, Buffer.from("w"));
    const r = await expire({ store: s, keepDays: 2, minFull: 1, now });
    expect(r.dropBackups).toEqual(["b0"]);                // b1 = newest one older than the window, kept with b2, b3
    const wal = await s.list("wal/");
    for (let n = 0x150; n <= 0x160; n++) expect(wal).toContain(`wal/${tl(2, n)}.zst.enc`);   // c restorable
    expect(wal).toContain(`wal/${tl(1, 0x100)}.zst.enc`);       // a's start
    expect(wal).not.toContain(`wal/${tl(1, 0xF0)}.zst.enc`);
});
