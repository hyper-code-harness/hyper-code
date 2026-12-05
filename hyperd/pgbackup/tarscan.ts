// Minimal streaming tar reader: watches a tar stream passing through and keeps the bodies of chosen small
// members (backup_label, backup_manifest). Plain ustar/pax from pg_basebackup -Ft.
export class TarScan {
    private buf: Buffer = Buffer.alloc(0);
    private skip = 0;              // bytes of the current member body (+ padding) still to pass
    private want: string | null = null;
    private body: Buffer[] = [];
    private left = 0;              // body bytes of a wanted member still to collect
    files: Record<string, Buffer> = {};
    constructor(private names: string[]) {}
    push(chunk: Uint8Array) {
        this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : Buffer.from(chunk);
        for (;;) {
            if (this.skip > 0) {
                const n = Math.min(this.skip, this.buf.length);
                if (this.want && this.left > 0) { const k = Math.min(n, this.left); this.body.push(Buffer.from(this.buf.subarray(0, k))); this.left -= k;
                    if (this.left === 0) { this.files[this.want] = Buffer.concat(this.body); this.want = null; this.body = []; } }
                this.buf = this.buf.subarray(n); this.skip -= n;
                if (this.skip > 0) return;
            }
            if (this.buf.length < 512) return;
            const h = this.buf.subarray(0, 512); this.buf = this.buf.subarray(512);
            if (h.every(b => b === 0)) continue;
            const str = (a: number, b: number) => h.subarray(a, b).toString("latin1").replace(/\0.*$/s, "");
            const name = (str(345, 500) ? str(345, 500) + "/" : "") + str(0, 100);
            // size: octal, or GNU base-256 (first byte 0x80) for members of 8 GiB and more
            const size = h[124]! >= 0x80 ? h.subarray(125, 136).reduce((a, b) => a * 256 + b, 0) : parseInt(str(124, 136).trim() || "0", 8);
            if (!Number.isFinite(size)) throw new Error(`tar: bad size in header of ${name}`);
            this.skip = Math.ceil(size / 512) * 512;
            if (this.names.includes(name.replace(/^\.\//, ""))) { this.want = name.replace(/^\.\//, ""); this.left = size; this.body = [];
                if (size === 0) { this.files[this.want] = Buffer.alloc(0); this.want = null; } }
        }
    }
}
