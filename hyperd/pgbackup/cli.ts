#!/usr/bin/env bun
// pgbackup — WAL-G-style continuous archiving for PostgreSQL 18 in Bun.
//   wal-push <path>                 archive_command = 'bun …/cli.ts --env FILE wal-push %p'
//   wal-fetch <name> <dest>         restore_command = 'bun …/cli.ts --env FILE wal-fetch %f %p'
//   backup-push                     base backup of the cluster PGHOST/PGPORT/PGUSER point to
//   backup-fetch <id|LATEST> <dir> [--before <time>]   into a NEW empty dir; archive_mode=off is appended
//   verify [id|LATEST]              restore test into a throwaway cluster (PGBACKUP_VERIFY_DIR, PGBACKUP_VERIFY_PORT 54499),
//                                   replay WAL, promote, pg_amcheck (PGBACKUP_VERIFY_PRELOAD overrides shared_preload_libraries, e.g. drop pg_cron); result → base/<id>/verify.json + verify/last.json in the repo; exit 1 if failed
//   standby-report <name>           warm standby lag (psql via PGHOST/PGPORT/PGUSER) → standby/<name>.json in the repo
//   repo-stats                      one JSON line: backups, bytes under base/ and wal/, last restore test (verify/last.json)
//   backup-list | expire [--keep-days N (PGBACKUP_KEEP_DAYS, default 2)] [--dry-run] | keygen
// Config: env, optionally loaded from --env <file> (KEY=VALUE lines):
//   PGBACKUP_REPO     /dir or s3://bucket/prefix   PGBACKUP_KEY_FILE  file with 64 hex chars (32-byte AES key), mode 0600
//   PGBACKUP_S3_ENDPOINT, PGBACKUP_S3_REGION, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, PGBACKUP_S3_TIMEOUT_MS (60000)
//   PGBACKUP_PGBIN (pg_basebackup dir, else PATH), PGBACKUP_CONCURRENCY (4), PGBACKUP_PREFETCH (8), PGBACKUP_ZSTD_LEVEL (3)
// Exit codes. wal-fetch: 0 restored, 1 confirmed not in the archive, 126 real error — Postgres treats exit > 125
// as fatal and stops, so a network/key/corruption problem can never look like "end of WAL" and end a PITR early.
// A warm standby (standby.signal) gets exit 1 on real errors instead: it keeps retrying rather than shutting down.
// Other commands: 0 ok, 1 error.
import { randomBytes } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { openStore } from "./store.ts";
import { walFetch, walPrefetch, walPush } from "./wal.ts";
import { backupFetch, backupPush, expire, listBackups, pickBackup } from "./backup.ts";
import { verifyRestore } from "./verify.ts";
import { standbyReport } from "./standby.ts";

const argv = process.argv.slice(2);
const flag = (n: string) => { const i = argv.indexOf(n); if (i < 0) return undefined; const v = argv[i + 1]; argv.splice(i, 2); return v; };
const bool = (n: string) => { const i = argv.indexOf(n); if (i < 0) return false; argv.splice(i, 1); return true; };
const envFile = flag("--env");
const before = flag("--before"), keepDays = flag("--keep-days"), dryRun = bool("--dry-run");
const [cmd, ...rest] = argv;
// archive_command / restore_command run with cwd = data directory (PGDATA from pg_ctl may be relative — ignore it there)
const pgdata = () => process.cwd();
const log = (o: object) => console.error(JSON.stringify({ t: new Date().toISOString(), ...o }));
const env = (k: string, d?: string) => process.env[k] ?? d;
const num = (k: string, d: number) => Number(env(k) ?? d);

async function loadEnv() {
    if (!envFile) return;
    for (const raw of (await Bun.file(envFile).text()).split("\n")) {
        const m = raw.trim().match(/^([A-Z0-9_]+)\s*=\s*(.*)$/);
        if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!.trim().replace(/^(["'])(.*)\1$/, "$2");
    }
}
async function key(): Promise<Buffer> {
    const f = env("PGBACKUP_KEY_FILE"); if (!f) throw new Error("PGBACKUP_KEY_FILE is not set");
    if (statSync(f).mode % 64 !== 0) throw new Error(`${f}: key file must not be readable by group/others (chmod 600)`);
    const hex = (await Bun.file(f).text()).trim();
    if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error("key file must hold 64 hex chars");
    return Buffer.from(hex, "hex");
}

try {
    await loadEnv();
    const t0 = performance.now();
    switch (cmd) {
        case "keygen": console.log(randomBytes(32).toString("hex")); break;
        case "wal-push": {
            const r = await walPush({ store: openStore(), key: await key(), path: rest[0]!, pgdata: pgdata(), repo: env("PGBACKUP_REPO")!, concurrency: num("PGBACKUP_CONCURRENCY", 4), level: num("PGBACKUP_ZSTD_LEVEL", 3) });
            if (env("PGBACKUP_LOG")) log({ cmd, ...r, ms: Math.round(performance.now() - t0) });
            break;
        }
        case "wal-fetch": {
            const r = await walFetch({ store: openStore(), key: await key(), name: rest[0]!, dest: rest[1]!, pgdata: pgdata(), prefetch: num("PGBACKUP_PREFETCH", 8), cli: import.meta.path, env: envFile ?? "" });
            if (env("PGBACKUP_LOG")) log({ cmd, ...r, ms: Math.round(performance.now() - t0) });
            if (!r.found) process.exit(1);
            break;
        }
        case "wal-prefetch": await walPrefetch({ store: openStore(), key: await key(), name: rest[0]!, n: Number(rest[1] ?? 8), pgdata: pgdata() }); break;
        case "backup-push": {
            const m = await backupPush({ store: openStore(), key: await key(), bin: env("PGBACKUP_PGBIN", "")!, level: num("PGBACKUP_ZSTD_LEVEL", 3), conn: [] });
            console.log(JSON.stringify({ ...m, seconds: +((performance.now() - t0) / 1000).toFixed(1) }));
            break;
        }
        case "backup-fetch": {
            const store = openStore();
            const meta = await pickBackup(store, rest[0] ?? "LATEST", before);
            const r = await backupFetch({ store, key: await key(), meta, dest: rest[1]! });
            console.log(JSON.stringify({ id: meta.id, ...r, seconds: +((performance.now() - t0) / 1000).toFixed(1) }));
            break;
        }
        case "verify": {
            const store = openStore();
            const meta = await pickBackup(store, rest[0] ?? "LATEST");
            const home = env("HOME", "/tmp")!, dir = env("PGBACKUP_VERIFY_DIR", join(home, ".hyper/pgbackup/verify"))!;
            const cli = `${process.execPath} ${import.meta.path} --env ${resolve(envFile ?? "")}`;
            const r = await verifyRestore({ store, key: await key(), meta, bin: env("PGBACKUP_PGBIN", "")!, dir, port: num("PGBACKUP_VERIFY_PORT", 54499),
                restoreCommand: `${cli} wal-fetch %f %p`, log: `${dir}.log`, user: env("PGUSER", "postgres")!, preload: env("PGBACKUP_VERIFY_PRELOAD") });
            // next to the backup it tested (removed together with it by expire), and the latest one for the widget
            await store.put(`base/${meta.id}/verify.json`, Buffer.from(JSON.stringify(r)));
            await store.put("verify/last.json", Buffer.from(JSON.stringify(r)));
            console.log(JSON.stringify(r));
            if (!r.ok) process.exit(1);
            break;
        }
        case "standby-report": {
            const store = openStore();
            const r = await standbyReport({ store, bin: env("PGBACKUP_PGBIN", "")!, name: rest[0] ?? "standby" });
            await store.put(`standby/${r.name}.json`, Buffer.from(JSON.stringify(r)));
            console.log(JSON.stringify(r));
            break;
        }
        case "repo-stats": {
            const store = openStore();
            const [backups, base, wal, v] = await Promise.all([listBackups(store), store.usage("base/"), store.usage("wal/"), store.get("verify/last.json")]);
            const standby: unknown[] = [];
            for (const k of (await store.list("standby/")).filter(k => k.endsWith(".json"))) { const b = await store.get(k); if (b) standby.push(JSON.parse(Buffer.from(b).toString())); }
            // verify/last.json: plain JSON written by the restore test ({ at, ok, backupId, detail })
            console.log(JSON.stringify({ backups, base, wal, verify: v ? JSON.parse(Buffer.from(v).toString()) : null, standby }));
            break;
        }
        case "backup-list": for (const b of await listBackups(openStore())) console.log(JSON.stringify(b)); break;
        case "expire": console.log(JSON.stringify(await expire({ store: openStore(), keepDays: Number(keepDays ?? env("PGBACKUP_KEEP_DAYS", "2")), minFull: 1, dryRun }))); break;
        default: console.error("usage: pgbackup wal-push|wal-fetch|backup-push|backup-fetch|backup-list|repo-stats|verify|standby-report|expire|keygen …"); process.exit(2);
    }
} catch (e: any) {
    log({ cmd, error: e?.message ?? String(e) });
    if (cmd === "wal-fetch") process.exit(existsSync(join(pgdata(), "standby.signal")) ? 1 : 126);
    process.exit(1);
}
