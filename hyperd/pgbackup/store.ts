// Object store for pgbackup: a local directory (tests, second copy) or S3 (Bun.S3Client).
// PGBACKUP_REPO = /abs/dir | s3://bucket/prefix; S3 credentials from AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY,
// PGBACKUP_S3_ENDPOINT (e.g. https://fsn1.your-objectstorage.com), PGBACKUP_S3_REGION.
// "Not found" is ONLY a confirmed NoSuchKey (S3) / ENOENT (dir); every other failure throws, so callers never
// mistake a network or auth error for a missing object.
import { closeSync, fsyncSync, openSync } from "node:fs";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";

export interface Sink { write(b: Uint8Array): Promise<void>; end(): Promise<void>; abort(): Promise<void> }
export interface Store {
    /** Write a whole object; atomic for readers (tmp + fsync + rename / single PUT). */
    put(name: string, data: Uint8Array): Promise<void>;
    /** Streaming writer for large objects (multipart on S3) with real backpressure. */
    writer(name: string): Sink;
    /** Object bytes, or null only when the object is confirmed absent. */
    get(name: string): Promise<Uint8Array | null>;
    /** Read a large object in ranges, each range retried on its own. */
    stream(name: string): AsyncIterable<Uint8Array>;
    size(name: string): Promise<number | null>;
    list(prefix: string): Promise<string[]>;
    /** Object count and total bytes under a prefix. */
    usage(prefix: string): Promise<{ count: number; bytes: number }>;
    remove(name: string): Promise<void>;
}

const RANGE = 16 << 20;

function fsyncPath(p: string) { const fd = openSync(p, "r"); try { fsyncSync(fd); } finally { closeSync(fd); } }

class DirStore implements Store {
    constructor(private root: string) {}
    private p(n: string) { return join(this.root, n); }
    private async publish(tmp: string, p: string) { fsyncPath(tmp); await rename(tmp, p); fsyncPath(dirname(p)); }
    async put(n: string, d: Uint8Array) {
        const p = this.p(n); await mkdir(dirname(p), { recursive: true });
        const tmp = `${p}.tmp${process.pid}`; await Bun.write(tmp, d); await this.publish(tmp, p);
    }
    writer(n: string): Sink {
        const p = this.p(n), tmp = `${p}.tmp${process.pid}`;
        let w: ReturnType<ReturnType<typeof Bun.file>["writer"]> | null = null;
        const open = async () => { if (!w) { await mkdir(dirname(p), { recursive: true }); w = Bun.file(tmp).writer({ highWaterMark: 4 << 20 }); } return w; };
        return {
            write: async b => { const x = await open(); x.write(b); await x.flush(); },
            end: async () => { const x = await open(); await x.end(); await this.publish(tmp, p); },
            abort: async () => { await rm(tmp, { force: true }); },
        };
    }
    async get(n: string) { try { return new Uint8Array(await Bun.file(this.p(n)).arrayBuffer()); } catch (e: any) { if (e?.code === "ENOENT") return null; throw e; } }
    async *stream(n: string) { yield* Bun.file(this.p(n)).stream(); }
    async size(n: string) { try { return (await stat(this.p(n))).size; } catch (e: any) { if (e?.code === "ENOENT") return null; throw e; } }
    async list(prefix: string) {
        const dir = this.p(prefix.endsWith("/") ? prefix : dirname(prefix));
        let ents;
        try { ents = await readdir(dir, { recursive: true, withFileTypes: true }); } catch (e: any) { if (e?.code === "ENOENT") return []; throw e; }
        return ents.filter(e => e.isFile() && !e.name.includes(".tmp")).map(e => join(e.parentPath, e.name).slice(this.root.length + 1)).filter(n => n.startsWith(prefix)).sort();
    }
    async remove(n: string) { await rm(this.p(n), { force: true }); }
    async usage(prefix: string) {
        let count = 0, bytes = 0;
        for (const n of await this.list(prefix)) { count++; bytes += (await stat(this.p(n))).size; }
        return { count, bytes };
    }
}

const notFound = (e: any) => e?.code === "NoSuchKey";
const fatal = (e: any) => /NoSuchKey|NoSuchBucket|AccessDenied|InvalidAccessKeyId|SignatureDoesNotMatch|ERR_S3_MISSING_CREDENTIALS/.test(String(e?.code ?? ""));

class S3Store implements Store {
    private c: Bun.S3Client;
    private timeoutMs = Number(process.env.PGBACKUP_S3_TIMEOUT_MS ?? 60_000);
    constructor(bucket: string, private prefix: string) {
        this.c = new Bun.S3Client({
            bucket, endpoint: process.env.PGBACKUP_S3_ENDPOINT, region: process.env.PGBACKUP_S3_REGION,
            accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
        });
    }
    private k(n: string) { return this.prefix ? `${this.prefix}/${n}` : n; }
    async put(n: string, d: Uint8Array) { await this.retry(() => this.c.write(this.k(n), d)); }
    writer(n: string): Sink {
        const w = this.c.file(this.k(n)).writer({ partSize: 16 << 20, queueSize: 4, retry: 5 });
        // write() only buffers; flush() waits until the bytes are handed to the upload — this is the backpressure.
        return { async write(b) { w.write(b); await w.flush(); }, async end() { await w.end(); }, async abort() { try { await w.end(new Error("aborted")); } catch { /* upload already failed */ } } };
    }
    async get(n: string) {
        try { return await this.retry(() => this.c.file(this.k(n)).bytes()); }
        catch (e) { if (notFound(e)) return null; throw e; }
    }
    async *stream(n: string) {
        const size = await this.size(n);
        if (size === null) throw new Error(`${n}: not found`);
        for (let off = 0; off < size; off += RANGE) yield await this.retry(() => this.c.file(this.k(n)).slice(off, Math.min(size, off + RANGE)).bytes());
    }
    async size(n: string) { try { return (await this.retry(() => this.c.stat(this.k(n)))).size; } catch (e) { if (notFound(e)) return null; throw e; } }
    async list(prefix: string) {
        const out: string[] = []; let token: string | undefined;
        do {
            const r: any = await this.retry(() => this.c.list({ prefix: this.k(prefix), continuationToken: token, maxKeys: 1000 }));
            for (const o of r.contents ?? []) out.push(this.prefix ? o.key.slice(this.prefix.length + 1) : o.key);
            token = r.isTruncated ? r.nextContinuationToken : undefined;
        } while (token);
        return out.sort();
    }
    async remove(n: string) { await this.retry(() => this.c.delete(this.k(n))); }
    async usage(prefix: string) {
        let count = 0, bytes = 0, token: string | undefined;
        do {
            const r: any = await this.retry(() => this.c.list({ prefix: this.k(prefix), continuationToken: token, maxKeys: 1000 }));
            for (const o of r.contents ?? []) { count++; bytes += Number(o.size ?? 0); }
            token = r.isTruncated ? r.nextContinuationToken : undefined;
        } while (token);
        return { count, bytes };
    }
    /** Retry transient failures with backoff; each attempt has its own timeout. Confirmed-absent / auth errors are not retried. */
    private async retry<T>(f: () => Promise<T>, n = 5): Promise<T> {
        for (let i = 0; ; i++) {
            let timer: Timer | undefined;
            try {
                return await Promise.race([f(), new Promise<never>((_, rej) => { timer = setTimeout(() => rej(Object.assign(new Error(`S3 request timed out after ${this.timeoutMs} ms`), { code: "Timeout" })), this.timeoutMs); })]);
            } catch (e: any) {
                if (i >= n - 1 || fatal(e)) throw e;
                await Bun.sleep(500 * 2 ** i);
            } finally { clearTimeout(timer); }
        }
    }
}

export function openStore(repo = process.env.PGBACKUP_REPO): Store {
    if (!repo) throw new Error("PGBACKUP_REPO is not set");
    if (repo.startsWith("s3://")) { const [bucket, ...rest] = repo.slice(5).split("/"); return new S3Store(bucket!, rest.join("/").replace(/\/$/, "")); }
    return new DirStore(repo);
}
