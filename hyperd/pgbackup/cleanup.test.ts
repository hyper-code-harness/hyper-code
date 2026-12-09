import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, existsSync, chmodSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanupStale, sockDir } from "./verify.ts";

// Several Hypers (OS users) share /tmp on one Mac: the verify housekeeping may only remove its own user's dead
// socket dirs and must never fail the restore test over a leftover it cannot remove (2026-12-09 incident: EACCES).
test("cleanupStale: own dead dirs removed, others and alive ones kept, unremovable ones only warned", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "pgbv-clean-"));
    const uid = process.getuid!();
    const dead = 999_999;   // no such pid
    const mine = join(tmp, `pgbv-${uid}-${dead}`), other = join(tmp, `pgbv-${uid + 1}-${dead}`), old = join(tmp, `pgbv-${dead}`);
    const alive = join(tmp, `pgbv-${uid}-${process.ppid}`), locked = join(tmp, "locked"), stuck = join(locked, "x");
    for (const d of [mine, other, old, alive]) mkdirSync(d);
    const warnings: string[] = [];
    await cleanupStale(join(tmp, "no-such-dir"), "pg_ctl", tmp, m => warnings.push(m));
    expect([existsSync(mine), existsSync(other), existsSync(old), existsSync(alive)]).toEqual([false, true, true, true]);

    // a dir of ours that cannot be removed (parent not writable) → a warning, no throw
    mkdirSync(stuck, { recursive: true }); const lockedTmp = locked;
    mkdirSync(join(lockedTmp, `pgbv-${uid}-${dead}`)); mkdirSync(join(lockedTmp, `pgbv-${uid}-${dead}`, "f"));
    chmodSync(lockedTmp, 0o500);
    try {
        await cleanupStale(join(tmp, "no-such-dir"), "pg_ctl", lockedTmp, m => warnings.push(m));
        if (uid !== 0) expect(warnings.some(w => w.includes("cannot remove"))).toBe(true);
    } finally { chmodSync(lockedTmp, 0o700); rmSync(tmp, { recursive: true, force: true }); }

    expect(sockDir(42, 501)).toBe("/tmp/pgbv-501-42");
});
