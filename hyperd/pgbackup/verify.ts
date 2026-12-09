// Restore test: fetch a backup into a NEW throwaway cluster, check it, replay the archived WAL, promote,
// read every page (pg_amcheck: heap + btree, data checksums verified on read), then drop the cluster.
// The result goes to the repo as base/<id>/verify.json (next to the backup, listed by backup-list) and verify/last.json (plain JSON, no secrets) — the status widget reads it.
// The throwaway cluster: listen_addresses='' (socket only, private dir), archive_mode=off, pg_cron not loaded
// (no scheduled jobs run against the copy), pg_hba = local trust inside that private socket dir.
import { mkdirSync, rmSync, appendFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { backupFetch, type BackupMeta } from "./backup.ts";
import type { Store } from "./store.ts";

export interface VerifyResult { at: string; ok: boolean; backupId: string; seconds: number; restoredTo?: string; replayedLsn?: string; databases?: number; detail?: string }

async function run(cmd: string[], timeoutMs = 3600_000): Promise<string> {
    const p = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe", timeout: timeoutMs, env: { ...process.env } });
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    if (code !== 0) throw new Error(`${cmd[0]!.split("/").pop()} exited ${code}: ${(err || out).trim().slice(-600)}`);
    return out;
}

const MARK = ".pgbackup-verify";   // marks a directory as ours: only such a directory is ever removed

/** Socket dir of one run: /tmp/pgbv-<uid>-<pid>. The uid keeps several Hypers (OS users) on one Mac apart in the
 *  shared /tmp; short, because a Unix socket path is limited to ~103 bytes on macOS. */
export const sockDir = (pid = process.pid, uid = process.getuid?.() ?? 0) => `/tmp/pgbv-${uid}-${pid}`;

/** Remove what an earlier, killed run left behind: its cluster (stopped first), socket dirs of OUR dead runs.
 *  Never throws for /tmp: a leftover it cannot remove is logged and skipped — housekeeping must not fail the test. */
export async function cleanupStale(dir: string, pgCtl: string, tmp = "/tmp", warn: (m: string) => void = m => console.error(m)) {
    if (existsSync(dir)) {
        if (!existsSync(join(dir, MARK))) throw new Error(`${dir} exists and is not a pgbackup verify directory — not touching it`);
        if (existsSync(join(dir, "postmaster.pid"))) await run([pgCtl, "-D", dir, "-m", "immediate", "-w", "stop"]).catch(() => "");
        rmSync(dir, { recursive: true, force: true });
    }
    const uid = process.getuid?.() ?? 0;
    let names: string[] = [];
    try { names = readdirSync(tmp); } catch (e) { warn(`verify: cannot list ${tmp}: ${(e as Error).message}`); }
    for (const f of names) {
        const m = f.match(/^pgbv-(\d+)-(\d+)$/);
        if (!m || Number(m[1]) !== uid) continue;                 // only our own user's dirs (old pgbv-<pid> names: left alone)
        const pid = Number(m[2]);
        if (pid === process.pid) continue;
        let alive = true; try { process.kill(pid, 0); } catch (e) { alive = (e as NodeJS.ErrnoException).code === "EPERM"; }
        if (alive) continue;
        try { rmSync(join(tmp, f), { recursive: true, force: true }); } catch (e) { warn(`verify: cannot remove ${join(tmp, f)}: ${(e as Error).message}`); }
    }
}

export async function verifyRestore(o: { store: Store; key: Buffer; meta: BackupMeta; bin: string; dir: string; port: number; restoreCommand: string; log: string; user: string; preload?: string }): Promise<VerifyResult> {
    const t0 = Date.now(), at = new Date().toISOString();
    const b = (x: string) => (o.bin ? join(o.bin, x) : x);
    const sock = sockDir();
    const psql = (db: string, sql: string) => run([b("psql"), "-h", sock, "-p", String(o.port), "-U", o.user, "-d", db, "-XAtqc", sql]).then(s => s.trim());
    let started = false;
    const cleanup = async () => {
        if (started || existsSync(join(o.dir, "postmaster.pid"))) await run([b("pg_ctl"), "-D", o.dir, "-m", "fast", "-w", "stop"]).catch(() => run([b("pg_ctl"), "-D", o.dir, "-m", "immediate", "-w", "stop"]).catch(() => ""));
        started = false;
        if (existsSync(join(o.dir, MARK))) rmSync(o.dir, { recursive: true, force: true });
        try { rmSync(sock, { recursive: true, force: true }); } catch { /* best effort */ }
    };
    // killed by the unit / Ctrl-C: still stop the throwaway server and delete its files
    const onSignal = (sig: string) => { void cleanup().finally(() => process.exit(sig === "SIGINT" ? 130 : 143)); };
    process.once("SIGTERM", () => onSignal("SIGTERM")); process.once("SIGINT", () => onSignal("SIGINT"));
    try {
        rmSync(o.log, { force: true });
        await cleanupStale(o.dir, b("pg_ctl"), "/tmp", m => appendFileSync(o.log, m + "\n"));
        mkdirSync(o.dir, { recursive: true, mode: 0o700 });
        writeFileSync(join(o.dir, MARK), `${process.pid} ${new Date().toISOString()}\n`);
        await backupFetch({ store: o.store, key: o.key, meta: o.meta, dest: o.dir, allowMarker: MARK });
        // file checksums against backup_manifest, before the server touches anything (-n: WAL is checked by replay)
        await run([b("pg_verifybackup"), "-n", "-q", "-i", MARK, o.dir]);
        mkdirSync(sock, { recursive: true, mode: 0o700 });
        writeFileSync(join(o.dir, "pg_hba.conf"), "local all all trust\n");
        appendFileSync(join(o.dir, "postgresql.auto.conf"), [
            "", "# pgbackup verify: throwaway restore test",
            `port = ${o.port}`, "listen_addresses = ''", `unix_socket_directories = '${sock}'`,
            "archive_mode = off", ...(o.preload !== undefined ? [`shared_preload_libraries = '${o.preload}'`] : []),
            "shared_buffers = '256MB'", "logging_collector = off",   // max_connections etc. must stay >= primary for recovery
            `restore_command = '${o.restoreCommand.replaceAll("'", "''")}'`,
            "recovery_target_action = 'promote'", "",
        ].join("\n"));
        writeFileSync(join(o.dir, "recovery.signal"), "");
        rmSync(join(o.dir, "postmaster.pid"), { force: true });
        await run([b("pg_ctl"), "-D", o.dir, "-l", o.log, "-w", "-t", "3600", "start"]);
        started = true;
        // replay every archived segment, then promote at the end of the archive
        const deadline = Date.now() + 3600_000;
        while ((await psql("postgres", "select pg_is_in_recovery()")) === "t") {
            if (Date.now() > deadline) throw new Error("recovery did not finish within 1 h");
            await Bun.sleep(2000);
        }
        const lsn = await psql("postgres", "select pg_current_wal_lsn()");
        const dbs = (await psql("postgres", "select datname from pg_database where datallowconn")).split("\n").filter(Boolean);
        // every heap page and btree index in every database; data checksums are verified on each page read.
        // Same OS as production (macOS), so text btree order matches; bm25 (pg_search) indexes are not btree and are skipped.
        await run([b("pg_amcheck"), "-h", sock, "-p", String(o.port), "-U", o.user, "--all", "--install-missing", "--jobs", "4"], 4 * 3600_000);
        const last = (await Bun.file(o.log).text()).match(/last completed transaction was at log time ([0-9-]+ [0-9:.]+)([+-]\d\d)/g)?.at(-1);
        const m = last?.match(/log time ([0-9-]+) ([0-9:.]+)([+-]\d\d)/);
        return { at, ok: true, backupId: o.meta.id, seconds: Math.round((Date.now() - t0) / 1000), restoredTo: m ? new Date(`${m[1]}T${m[2]}${m[3]}:00`).toISOString() : undefined, replayedLsn: lsn, databases: dbs.length };
    } catch (e: any) {
        return { at, ok: false, backupId: o.meta.id, seconds: Math.round((Date.now() - t0) / 1000), detail: String(e?.message ?? e).slice(0, 800) };
    } finally {
        await cleanup();
    }
}
