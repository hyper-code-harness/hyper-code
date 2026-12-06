// Base backups: pg_basebackup tar stream → zstd → chunked AES-GCM → store (multipart), no temp files.
// base/<id>/data.tar.zst.enc (tar includes backup_manifest), base/<id>/meta.json (no secrets).
import { appendFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { Decryptor, Encryptor } from "./crypto.ts";
import type { Store } from "./store.ts";
import { TarScan } from "./tarscan.ts";
import { checkIdentity, isSegment, nextSegment, walKey } from "./wal.ts";

export interface BackupMeta { id: string; systemId: string; startLsn: string; stopLsn: string; startWal: string; timeline: number; startedAt: string; finishedAt: string; bytes: number; stored: number;
    verify?: { at: string; ok: boolean; seconds: number; databases?: number; detail?: string } }   // from base/<id>/verify.json (restore test of this backup), not stored in meta.json

export function lsnToWal(lsn: string, tli: number, segSize = 16 << 20): string {
    const [hi, lo] = lsn.split("/").map(x => BigInt(`0x${x}`));
    const pos = (hi! << 32n) | lo!;
    const seg = pos / BigInt(segSize), per = BigInt(0x100000000 / segSize);
    const hex = (x: bigint) => x.toString(16).toUpperCase().padStart(8, "0");
    return hex(BigInt(tli)) + hex(seg / per) + hex(seg % per);
}

export async function backupPush(o: { store: Store; key: Buffer; bin: string; level: number; conn: string[]; walWaitMs?: number }): Promise<BackupMeta> {
    const startedAt = new Date();
    // time for sorting + random suffix: two runs in the same second never share objects
    const id = startedAt.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z") + "-" + randomBytes(3).toString("hex");
    const obj = `base/${id}/data.tar.zst.enc`;
    const p = Bun.spawn([o.bin ? `${o.bin}/pg_basebackup` : "pg_basebackup", ...o.conn, "-D", "-", "-Ft", "-X", "none", "-c", "fast", "-v", "--manifest-checksums=CRC32C"],
        { stdout: "pipe", stderr: "pipe", env: { ...process.env } });   // PG* / PGPASSFILE may come from --env, set after start
    // tar → 8 MB blocks → zstd each (async, 4 in flight, order kept) → one AES-GCM chunk per block
    const BLOCK = 8 << 20, INFLIGHT = 4;
    const enc = new Encryptor(o.key, obj);
    const sink = o.store.writer(obj);
    let bytes = 0, stored = 0;
    const scan = new TarScan(["backup_label", "backup_manifest"]);
    const put = async (b: Buffer) => { stored += b.length; await sink.write(b); };
    const errText = new Response(p.stderr).text();
    try {
    await put(enc.header());
    const queue: Promise<Uint8Array>[] = [];
    const drain = async (keep: number) => { while (queue.length > keep) await put(enc.block(await queue.shift()!)); };
    let parts: Uint8Array[] = [], plen = 0;
    const flush = async () => { if (!plen) return; const b = Buffer.concat(parts, plen); parts = []; plen = 0; queue.push(Bun.zstdCompress(b, { level: o.level })); await drain(INFLIGHT); };
    for await (const c of p.stdout) {
        bytes += c.byteLength; scan.push(c);
        parts.push(c); plen += c.byteLength;
        if (plen >= BLOCK) await flush();
    }
    await flush(); await drain(0);
    await put(enc.end());
    const code = await p.exited, err = await errText;
    if (code !== 0) throw new Error(`pg_basebackup exited ${code}: ${err.trim().split("\n").slice(-3).join(" | ")}`);
    await sink.end();
    } catch (e) { p.kill(); await sink.abort(); throw e; }
    const label = scan.files.backup_label?.toString() ?? "", manifest = scan.files.backup_manifest?.toString();
    const sm = label.match(/START WAL LOCATION: ([0-9A-F]+\/[0-9A-F]+) \(file ([0-9A-F]{24})\)/), tl = label.match(/START TIMELINE: (\d+)/);
    const man = manifest ? JSON.parse(manifest) : undefined, range = man?.["WAL-Ranges"]?.at(-1);
    if (!sm || !tl || !range) throw new Error("backup_label / backup_manifest not found in the tar stream");
    // read as text: JSON.parse would round the 64-bit id
    const systemId = manifest!.match(/"System-Identifier":\s*(\d+)/)?.[1];
    if (!systemId) throw new Error("backup_manifest has no System-Identifier");
    // the backup must belong to this repo's cluster and key
    await checkIdentity(o.store, o.key, BigInt(systemId), 16 << 20);
    // and every WAL segment from start to stop must be in the archive, or the backup cannot be restored
    const stopWal = lsnToWal(range["End-LSN"], Number(tl[1]));
    const deadline = Date.now() + (o.walWaitMs ?? 300_000);
    for (let seg = sm[2]!; ; seg = nextSegment(seg)) {
        while ((await o.store.size(walKey(seg))) === null) {
            if (Date.now() > deadline) throw new Error(`backup ${id}: WAL ${seg} not archived — is archive_mode on? (data uploaded, meta not written)`);
            await Bun.sleep(2000);
        }
        if (seg >= stopWal) break;
    }
    const meta: BackupMeta = { id, systemId, startLsn: sm[1]!, stopLsn: range["End-LSN"], timeline: Number(tl[1]), startWal: sm[2]!,
        startedAt: startedAt.toISOString(), finishedAt: new Date().toISOString(), bytes, stored };
    await o.store.put(`base/${id}/meta.json`, Buffer.from(JSON.stringify(meta, null, 2)));
    return meta;
}

export async function listBackups(store: Store): Promise<BackupMeta[]> {
    const names = (await store.list("base/")).filter(n => n.endsWith("/meta.json"));
    const out: BackupMeta[] = [];
    for (const n of names) {
        const b = await store.get(n); if (!b) continue;
        const m: BackupMeta = JSON.parse(Buffer.from(b).toString());
        const v = await store.get(n.replace(/meta\.json$/, "verify.json"));   // restore test result of this backup, if any
        if (v) { const r = JSON.parse(Buffer.from(v).toString()); m.verify = { at: r.at, ok: r.ok, seconds: r.seconds, databases: r.databases, detail: r.detail }; }
        out.push(m);
    }
    return out.sort((a, b) => a.id.localeCompare(b.id));
}

/** Pick the newest backup that finished before `before` (ISO / any Date-parsable), or the newest. */
export async function pickBackup(store: Store, which: string, before?: string): Promise<BackupMeta> {
    const all = await listBackups(store);
    const cut = before ? new Date(before).getTime() : Infinity;
    const ok = all.filter(b => (which === "LATEST" || b.id === which) && new Date(b.finishedAt).getTime() <= cut);
    const b = ok.at(-1);
    if (!b) throw new Error(`no backup ${which}${before ? ` finished before ${before}` : ""}`);
    return b;
}

export async function backupFetch(o: { store: Store; key: Buffer; meta: BackupMeta; dest: string; allowMarker?: string }) {
    if (existsSync(o.dest) && readdirSync(o.dest).some(f => f !== o.allowMarker)) throw new Error(`${o.dest} is not empty — restore only into a new empty directory`);
    mkdirSync(o.dest, { recursive: true, mode: 0o700 });
    const obj = `base/${o.meta.id}/data.tar.zst.enc`;
    const tar = Bun.spawn(["tar", "-x", "-f", "-", "-C", o.dest], { stdin: "pipe", stderr: "pipe" });
    const tarErr = new Response(tar.stderr).text();
    const dec = new Decryptor(o.key, obj);
    let stored = 0;
    for await (const c of o.store.stream(obj)) {
        stored += c.byteLength;
        for (const blk of dec.push(c)) if (blk.length) { tar.stdin.write(await Bun.zstdDecompress(blk)); await tar.stdin.flush(); }
    }
    dec.end();
    await tar.stdin.end();
    const code = await tar.exited;
    if (code !== 0) throw new Error(`tar exited ${code}: ${await tarErr}`);
    // a restored copy has the same system id: it must never archive into the production repo by itself
    appendFileSync(join(o.dest, "postgresql.auto.conf"), "\n# pgbackup backup-fetch: restored copy, archiving off (turn on deliberately)\narchive_mode = off\n");
    return { stored };
}

/** Delete backups beyond retention, and WAL whose segment number is below EVERY kept backup's start (any timeline). */
export async function expire(o: { store: Store; keepDays: number; minFull: number; now?: number; dryRun?: boolean }) {
    const all = await listBackups(o.store);
    const now = o.now ?? Date.now(), cut = now - o.keepDays * 86400_000;
    // keep: everything newer than cut, plus the newest one at/older than cut (it covers the window start), at least minFull
    let keepFrom = all.findLastIndex(b => new Date(b.finishedAt).getTime() <= cut);
    if (keepFrom < 0) keepFrom = 0;
    keepFrom = Math.min(keepFrom, Math.max(0, all.length - o.minFull));
    const drop = all.slice(0, keepFrom), kept = all.slice(keepFrom);
    const oldest = kept[0];
    // segment number without timeline; after a PITR/promote a newer backup may start on another timeline at a LOWER number
    const cutSeg = kept.map(b => b.startWal.slice(8)).sort()[0];
    const wal = cutSeg ? (await o.store.list("wal/")).filter(k => { const n = k.slice(4, 28); return isSegment(n) && k === walKey(n) && n.slice(8) < cutSeg; }) : [];
    // data objects of runs that never wrote meta.json (failed backup-push), older than a day
    const metaIds = new Set(all.map(b => b.id));
    const orphans = (await o.store.list("base/")).filter(k => { const id = k.split("/")[1]!; return !metaIds.has(id) && Date.parse(id.slice(0, 4) + "-" + id.slice(4, 6) + "-" + id.slice(6, 11) + ":" + id.slice(11, 13) + ":" + id.slice(13, 15) + "Z") < now - 86400_000; });
    if (!o.dryRun) {
        for (const k of orphans) await o.store.remove(k);
        for (const b of drop) {
            await o.store.remove(`base/${b.id}/meta.json`);   // first: an interrupted run never leaves a listed-but-broken backup
            for (const k of await o.store.list(`base/${b.id}/`)) await o.store.remove(k);
        }
        for (let i = 0; i < wal.length; i += 32) await Promise.all(wal.slice(i, i + 32).map(k => o.store.remove(k)));
    }
    return { dropBackups: drop.map(b => b.id), dropWal: wal.length, dropOrphans: orphans.length, oldestKept: oldest?.id, oldestWal: cutSeg };
}
