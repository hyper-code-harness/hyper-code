// A raw reading of every process (ps) and every GPU client (ioreg) at one
// moment. Two of these make a ProcMinute (telemetry.procDelta).

async function run(cmd: string[], timeoutMs: number): Promise<string | null> {
    try {
        const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "ignore", env: { ...process.env, LC_ALL: "C" } });
        const killer = setTimeout(() => proc.kill(), timeoutMs);
        const text = await new Response(proc.stdout).text();
        clearTimeout(killer);
        return (await proc.exited) === 0 ? text : null;
    } catch {
        return null; // tool missing: the snapshot records the absence
    }
}

/**
 * Read every process (pid, start, executable basename, CPU time, RSS) and every GPU client's accumulated GPU time.
 *
 * One `ps` and, on macOS, one `ioreg -c AGXDeviceUserClient`, run in parallel and
 * killed after the timeout. Paths, arguments and URLs never leave this function:
 * `ps -c` gives the basename only. GPU is null off macOS or when ioreg fails.
 *
 * @param opts.timeoutMs Kill ps/ioreg after this many ms. @default 2000 @minimum 100 @maximum 10000
 */
export default async function (ctx: Context, _session: Session | null, opts?: {
    /** Kill ps/ioreg after this many ms. @default 2000 @minimum 100 @maximum 10000 */
    timeoutMs?: number;
}): Promise<types.telemetry.ProcSnapshot> {
    const timeoutMs = Math.max(100, Math.min(Number(opts?.timeoutMs ?? 2000), 10_000));
    const at = Date.now();
    const [ps, ioreg] = await Promise.all([
        run(["ps", "-axco", "pid=,lstart=,time=,rss=,command="], timeoutMs),
        process.platform === "darwin" ? run(["ioreg", "-r", "-c", "AGXDeviceUserClient", "-l"], timeoutMs) : Promise.resolve(null),
    ]);
    return ctx.fns.telemetry.procParse({ at, ps, ioreg });
}
