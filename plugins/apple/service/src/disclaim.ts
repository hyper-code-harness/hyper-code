// macOS TCC attributes file access to the "responsible process". Started by hyperd (bun), apple-bridge would
// inherit bun's identity, and Full Disk Access granted to ~/.hyper/bin/apple-bridge would not count.
// So on start the binary re-spawns itself with responsibility disclaimed (the way Terminal launches shells):
// the child becomes responsible for itself, and TCC checks apple-bridge's own FDA grant.
import { CString, dlopen, FFIType, ptr } from "bun:ffi";

const MARK = "APPLE_BRIDGE_DISCLAIMED";

function cstrings(list: string[]): { buf: BigUint64Array; keep: Buffer[] } {
    const keep = list.map(s => Buffer.from(s + "\0", "utf8"));
    const buf = new BigUint64Array(list.length + 1);
    keep.forEach((b, i) => { buf[i] = BigInt(ptr(b)); });
    buf[list.length] = 0n;
    return { buf, keep };
}

/** Returns true when this process is the disclaimed child (or disclaiming is impossible) and should serve. */
export function disclaimOrServe(): boolean {
    if (process.platform !== "darwin" || process.env[MARK] === "1" || process.env.APPLE_BRIDGE_NO_DISCLAIM === "1") return true;
    let lib;
    try {
        lib = dlopen("/usr/lib/libSystem.B.dylib", {
            posix_spawnattr_init: { args: [FFIType.ptr], returns: FFIType.i32 },
            responsibility_spawnattrs_setdisclaim: { args: [FFIType.ptr, FFIType.i32], returns: FFIType.i32 },
            posix_spawn: { args: [FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
            waitpid: { args: [FFIType.i32, FFIType.ptr, FFIType.i32], returns: FFIType.i32 },
        });
    } catch {
        return true;
    }
    const attr = new BigUint64Array(1);
    if (lib.symbols.posix_spawnattr_init(ptr(attr)) !== 0) return true;
    if (lib.symbols.responsibility_spawnattrs_setdisclaim(ptr(attr), 1) !== 0) return true;
    const exe = process.execPath;
    const argv = cstrings([exe, ...process.argv.slice(2)]);
    const env = cstrings([...Object.entries(process.env).map(([k, v]) => `${k}=${v}`), `${MARK}=1`]);
    const path = Buffer.from(exe + "\0");
    const pid = new Int32Array(1);
    const rc = lib.symbols.posix_spawn(ptr(pid), ptr(path), null, ptr(attr), ptr(argv.buf), ptr(env.buf));
    if (rc !== 0) {
        console.error(`apple-bridge: disclaimed spawn failed (${rc}); serving without it`);
        return true;
    }
    console.log(`apple-bridge: serving from disclaimed child pid ${pid[0]}`);
    const status = new Int32Array(1);
    // blocks until the child exits; hyperd stops the whole process group, so the child goes with us
    lib.symbols.waitpid(pid[0]!, ptr(status), 0);
    const s = status[0]!;
    process.exit((s & 0x7f) === 0 ? (s >> 8) & 0xff : 128 + (s & 0x7f));
    void CString;
    return false;
}
