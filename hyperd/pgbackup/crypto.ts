// Chunked AES-256-GCM for backup objects (WAL segments, base backup streams).
// Format: "PGB2" | salt(16, random per object) | chunks...
// chunk:  final(1 byte: 0|1) | length(u32be, plaintext bytes) | ciphertext | tag(16)
// Per object a fresh subkey = HKDF-SHA256(db key, salt, "pgbackup " + object name); nonce = chunk index (12 bytes).
// A new subkey per object means nonces never repeat across objects (no birthday limit on a 64-bit prefix).
// AAD = object name, chunk index, final flag: a changed byte, a dropped tail (no final chunk), reordered chunks,
// or an object copied under another name all fail authentication.
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";

export const CHUNK = 1 << 20;
const MAX_CHUNK = 64 << 20;
const MAGIC = Buffer.from("PGB2");
const SALT = 16;
const HDR = 5;

const subkey = (key: Buffer, salt: Buffer, name: string) => Buffer.from(hkdfSync("sha256", key, salt, `pgbackup ${name}`, 32));
const nonce = (i: number) => { const n = Buffer.alloc(12); n.writeUInt32BE(i, 8); return n; };
const aad = (name: string, i: number, final: boolean) => Buffer.from(`${name}\0${i}\0${final ? 1 : 0}`);

/** Key check value stored in cluster.json: proves later pushes use the same key, reveals nothing about it. */
export const keyCheck = (key: Buffer) => createHmac("sha256", key).update("pgbackup key check v1").digest("hex").slice(0, 32);

export class Encryptor {
    private salt = randomBytes(SALT);
    private k: Buffer;
    private i = 0;
    private parts: Buffer[] = [];
    private len = 0;
    constructor(key: Buffer, private name: string) { this.k = subkey(key, this.salt, name); }
    header(): Buffer { return Buffer.concat([MAGIC, this.salt]); }
    private seal(pt: Buffer, final: boolean): Buffer {
        const c = createCipheriv("aes-256-gcm", this.k, nonce(this.i));
        c.setAAD(aad(this.name, this.i, final));
        const h = Buffer.alloc(HDR); h[0] = final ? 1 : 0; h.writeUInt32BE(pt.length, 1);
        const out = Buffer.concat([h, c.update(pt), c.final(), c.getAuthTag()]);
        this.i++;
        return out;
    }
    /** Feed plaintext; returns sealed full chunks (maybe none). */
    push(data: Uint8Array): Buffer[] {
        this.parts.push(Buffer.from(data.buffer, data.byteOffset, data.byteLength)); this.len += data.byteLength;
        if (this.len < CHUNK) return [];
        const all = Buffer.concat(this.parts, this.len);
        const out: Buffer[] = [];
        let off = 0;
        for (; all.length - off >= CHUNK; off += CHUNK) out.push(this.seal(all.subarray(off, off + CHUNK), false));
        const rest = all.subarray(off);
        this.parts = rest.length ? [Buffer.from(rest)] : []; this.len = rest.length;
        return out;
    }
    /** Seal one whole block as its own chunk (the decryptor returns it as one buffer). */
    block(data: Uint8Array): Buffer { if (this.len) throw new Error("block() after push()"); return this.seal(Buffer.from(data.buffer, data.byteOffset, data.byteLength), false); }
    /** Seal the remainder as the final chunk (may be empty). */
    end(): Buffer { const pt = Buffer.concat(this.parts, this.len); this.parts = []; this.len = 0; return this.seal(pt, true); }
}

export class Decryptor {
    private buf: Buffer = Buffer.alloc(0);
    private k: Buffer | null = null;
    private i = 0;
    private done = false;
    constructor(private key: Buffer, private name: string) {}
    push(data: Uint8Array): Buffer[] {
        this.buf = this.buf.length ? Buffer.concat([this.buf, data]) : Buffer.from(data);
        if (!this.k) {
            if (this.buf.length < MAGIC.length + SALT) return [];
            if (!this.buf.subarray(0, 4).equals(MAGIC)) throw new Error(`${this.name}: not a pgbackup object`);
            this.k = subkey(this.key, Buffer.from(this.buf.subarray(4, 4 + SALT)), this.name); this.buf = this.buf.subarray(4 + SALT);
        }
        const out: Buffer[] = [];
        while (this.buf.length >= HDR) {
            if (this.done) throw new Error(`${this.name}: data after final chunk`);
            const final = this.buf[0] === 1, n = this.buf.readUInt32BE(1);
            if (this.buf[0]! > 1 || n > MAX_CHUNK) throw new Error(`${this.name}: bad chunk header`);
            if (this.buf.length < HDR + n + 16) break;
            const d = createDecipheriv("aes-256-gcm", this.k, nonce(this.i));
            d.setAAD(aad(this.name, this.i, final));
            d.setAuthTag(this.buf.subarray(HDR + n, HDR + n + 16));
            try { out.push(Buffer.concat([d.update(this.buf.subarray(HDR, HDR + n)), d.final()])); }
            catch { throw new Error(`${this.name}: chunk ${this.i} failed authentication (wrong key, damaged or swapped object)`); }
            this.buf = this.buf.subarray(HDR + n + 16); this.i++;
            if (final) this.done = true;
        }
        return out;
    }
    end(): void {
        if (!this.done) throw new Error(`${this.name}: truncated (no final chunk)`);
        if (this.buf.length) throw new Error(`${this.name}: trailing bytes`);
    }
}

export function encrypt(key: Buffer, name: string, data: Uint8Array): Buffer {
    const e = new Encryptor(key, name);
    return Buffer.concat([e.header(), ...e.push(data), e.end()]);
}

export function decrypt(key: Buffer, name: string, data: Uint8Array): Buffer {
    const d = new Decryptor(key, name);
    const out = d.push(data); d.end();
    return Buffer.concat(out);
}
