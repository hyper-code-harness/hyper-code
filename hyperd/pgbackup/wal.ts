// WAL archive: push (archive_command) and fetch (restore_command), WAL-G style.
// Objects: wal/<name>.zst.enc. Identity guard: cluster.json { systemId, segSize, keyCheck } written on first push;
// every pushed segment's long page header must carry the same system id and the key must match keyCheck.
// Speed: push uploads the requested segment plus other .ready segments in parallel and leaves
// pg_wal/pgbackup/<name>.done markers (holding repo + key check), so the next archive_command calls return at once.
// Fetch prefetches the next segments in a detached process into pg_wal/pgbackup/prefetch/.
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { decrypt, encrypt, keyCheck } from "./crypto.ts";
import type { Store } from "./store.ts";

export const walKey = (name: string) => `wal/${name}.zst.enc`;
export const isSegment = (n: string) => /^[0-9A-F]{24}$/.test(n);
const SEG = 16 << 20;

export function segmentSysId(seg: Uint8Array): { sysId: bigint; segSize: number } {
    const v = new DataView(seg.buffer, seg.byteOffset, seg.byteLength);
    // XLogLongPageHeaderData: magic u16, info u16, tli u32, pageaddr u64, rem_len u32, pad, sysid u64 @24, seg_size u32 @32
    if (v.getUint16(2, true) % 4 < 2) throw new Error("not a long WAL page header (XLP_LONG_HEADER missing)");
    return { sysId: v.getBigUint64(24, true), segSize: v.getUint32(32, true) };
}

/** system identifier of the cluster in pgdata (first 8 bytes of global/pg_control). */
export async function controlSysId(pgdata: string): Promise<bigint> {
    const b = new Uint8Array(await Bun.file(join(pgdata, "global/pg_control")).arrayBuffer());
    return new DataView(b.buffer).getBigUint64(0, true);
}

export interface Cluster { systemId: string; segSize: number; keyCheck: string; createdAt: string }

/** Read cluster.json; create it on first use. Refuses another system id or another key. */
export async function checkIdentity(store: Store, key: Buffer, sysId: bigint, segSize: number): Promise<Cluster> {
    const kc = keyCheck(key);
    let raw = await store.get("cluster.json");
    if (!raw) {
        await store.put("cluster.json", Buffer.from(JSON.stringify({ systemId: sysId.toString(), segSize, keyCheck: kc, createdAt: new Date().toISOString() })));
        raw = await store.get("cluster.json");   // read back: if two writers raced, both now check the winner
        if (!raw) throw new Error("cluster.json vanished right after writing it");
    }
    const c: Cluster = JSON.parse(Buffer.from(raw).toString());
    if (c.systemId !== sysId.toString()) throw new Error(`repo belongs to system ${c.systemId}, this cluster is ${sysId} — refusing to mix archives`);
    if (c.keyCheck !== kc) throw new Error("key file does not match the key this repo was created with — refusing to encrypt with another key");
    if (c.segSize && c.segSize !== segSize) throw new Error(`repo segment size ${c.segSize} != ${segSize}`);
    return c;
}

/** Repo identity for clients that only read (restore side): checks the key, returns segment size. */
export async function readCluster(store: Store, key: Buffer): Promise<Cluster | null> {
    const raw = await store.get("cluster.json");
    if (!raw) return null;
    const c: Cluster = JSON.parse(Buffer.from(raw).toString());
    if (c.keyCheck && c.keyCheck !== keyCheck(key)) throw new Error("key file does not match this repo");
    return c;
}

async function pushOne(store: Store, key: Buffer, path: string, level: number, sysId: bigint, segSize: number): Promise<"uploaded" | "exists"> {
    const name = basename(path);
    const data = new Uint8Array(await Bun.file(path).arrayBuffer());
    if (isSegment(name)) {
        if (data.length !== segSize) throw new Error(`${name}: size ${data.length} != segment size ${segSize}`);
        const s = segmentSysId(data);
        if (s.sysId !== sysId) throw new Error(`${name}: segment system id ${s.sysId} != cluster ${sysId}`);
    }
    const obj = walKey(name);
    const sealed = encrypt(key, obj, Bun.zstdCompressSync(data, { level }));
    const have = await store.size(obj);
    if (have !== null) {
        // Postgres retries after a crash between upload and exit 0: same bytes → success, different → refuse.
        const old = await store.get(obj);
        const same = old && Buffer.from(Bun.zstdDecompressSync(decrypt(key, obj, old))).equals(Buffer.from(data));
        if (same) return "exists";
        throw new Error(`${name} already archived with DIFFERENT content — refusing to overwrite`);
    }
    await store.put(obj, sealed);
    // read back and decrypt: the object is really there and really ours (catches a racing writer too)
    const back = await store.get(obj);
    if (!back || !Buffer.from(Bun.zstdDecompressSync(decrypt(key, obj, back))).equals(Buffer.from(data))) throw new Error(`${name}: read-back after upload does not match`);
    return "uploaded";
}

export async function walPush(o: { store: Store; key: Buffer; path: string; pgdata: string; repo: string; concurrency: number; level: number }) {
    const { store, key, pgdata } = o;
    const path = o.path.startsWith("/") ? o.path : join(pgdata, o.path);
    const name = basename(path);
    const walDir = dirname(path);
    const mark = join(walDir, "pgbackup");
    const stamp = `${o.repo}\n${keyCheck(key)}\n`;   // a marker counts only for the same repo and key
    const done = join(mark, `${name}.done`);
    if (existsSync(done)) {
        const ok = readFileSync(done, "utf8") === stamp;
        rmSync(done, { force: true });
        if (ok) return { name, result: "done-before", extra: 0 };
    }
    // stale markers (segments already behind this one, e.g. after a crash) are useless
    if (isSegment(name) && existsSync(mark)) for (const f of readdirSync(mark)) if (f.endsWith(".done") && isSegment(f.slice(0, 24)) && f.slice(0, 24) < name) rmSync(join(mark, f), { force: true });

    const sysId = await controlSysId(pgdata);
    let segSize = SEG;
    if (isSegment(name)) segSize = segmentSysId(new Uint8Array(await Bun.file(path).slice(0, 40).arrayBuffer())).segSize;
    await checkIdentity(store, key, sysId, segSize);

    // Other segments Postgres already marked ready: upload them now in parallel (oldest first).
    let extra: string[] = [];
    if (o.concurrency > 1 && isSegment(name)) {
        try {
            extra = readdirSync(join(walDir, "archive_status")).filter(f => f.endsWith(".ready")).map(f => f.slice(0, -6))
                .filter(n => isSegment(n) && n > name && !existsSync(join(mark, `${n}.done`))).sort().slice(0, o.concurrency - 1);
        } catch { extra = []; }   // archive_status unreadable → just push the one Postgres asked for
    }
    const results = await Promise.allSettled([path, ...extra.map(n => join(walDir, n))].map(p => pushOne(store, key, p, o.level, sysId, segSize)));
    const main = results[0]!;
    if (main.status === "rejected") throw main.reason;
    if (extra.length) mkdirSync(mark, { recursive: true });
    await Promise.all(extra.map((n, i) => results[i + 1]!.status === "fulfilled" ? Bun.write(join(mark, `${n}.done`), stamp) : 0));
    return { name, result: main.value, extra: extra.length };
}

export function nextSegment(name: string, segSize = SEG, k = 1): string {
    const tli = name.slice(0, 8);
    const per = BigInt(0x100000000 / segSize);
    const n = BigInt(`0x${name.slice(8, 16)}`) * per + BigInt(`0x${name.slice(16, 24)}`) + BigInt(k);
    const hex = (x: bigint) => x.toString(16).toUpperCase().padStart(8, "0");
    return tli + hex(n / per) + hex(n % per);
}

async function fetchOne(store: Store, key: Buffer, name: string, segSize: number): Promise<Uint8Array | null> {
    const obj = walKey(name);
    const raw = await store.get(obj);
    if (!raw) return null;
    const data = Bun.zstdDecompressSync(decrypt(key, obj, raw));
    if (isSegment(name) && data.length !== segSize) throw new Error(`${name}: restored size ${data.length} != ${segSize}`);
    return data;
}

function writeDurable(p: string, data: Uint8Array) {
    const tmp = `${p}.pgbtmp${process.pid}`;
    const fd = openSync(tmp, "w", 0o600);
    try { writeSync(fd, data); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(tmp, p);
}

export async function walFetch(o: { store: Store; key: Buffer; name: string; dest: string; pgdata: string; prefetch: number; cli: string; env: string }) {
    const dest = o.dest.startsWith("/") ? o.dest : join(o.pgdata, o.dest);
    const segSize = (await readCluster(o.store, o.key))?.segSize ?? SEG;
    const cached = join(o.pgdata, "pg_wal/pgbackup/prefetch", o.name);
    let source = "store";
    let used = false;
    if (existsSync(cached)) {
        if (statSync(cached).size === segSize) { renameSync(cached, dest); used = true; source = "prefetch"; }
        else rmSync(cached, { force: true });
    }
    if (!used) {
        const data = await fetchOne(o.store, o.key, o.name, segSize);
        if (!data) return { name: o.name, found: false };
        writeDurable(dest, data);
    }
    if (isSegment(o.name) && o.prefetch > 0) {
        const p = Bun.spawn([process.execPath, o.cli, "wal-prefetch", o.name, String(o.prefetch), ...(o.env ? ["--env", o.env] : [])],
            { cwd: o.pgdata, stdio: ["ignore", "ignore", "ignore"], env: process.env });
        p.unref();
    }
    return { name: o.name, found: true, source };
}

/** Download the next n segments after name into pg_wal/pgbackup/prefetch (skips ones present or locked by another prefetch). */
export async function walPrefetch(o: { store: Store; key: Buffer; name: string; n: number; pgdata: string }) {
    const pre = join(o.pgdata, "pg_wal/pgbackup/prefetch");
    mkdirSync(pre, { recursive: true });
    const segSize = (await readCluster(o.store, o.key))?.segSize ?? SEG;
    const now = Date.now();
    for (const f of readdirSync(pre)) {
        const p = join(pre, f), seg = f.slice(0, 24);
        if (isSegment(seg) && seg <= o.name && f === seg) rmSync(p, { force: true });                   // already replayed
        else if (f !== seg && now - statSync(p).mtimeMs > 10 * 60_000) rmSync(p, { force: true });      // stale lock / tmp of a killed prefetch
    }
    const want = Array.from({ length: o.n }, (_, i) => nextSegment(o.name, segSize, i + 1)).filter(n => !existsSync(join(pre, n)));
    await Promise.all(want.map(async n => {
        const lock = join(pre, `${n}.running`);
        let fd: number;
        try { fd = openSync(lock, "wx"); } catch { return; }   // another prefetch owns it
        try { const d = await fetchOne(o.store, o.key, n, segSize); if (d) writeDurable(join(pre, n), d); }
        catch { /* best effort: wal-fetch downloads it again and reports real errors */ }
        finally { closeSync(fd); rmSync(lock, { force: true }); }
    }));
}
