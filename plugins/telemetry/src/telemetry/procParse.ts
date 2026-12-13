// Pure parsing of the raw ps / ioreg text into a ProcSnapshot. Only the
// executable's basename survives: `ps -c` already drops path and arguments,
// and anything after a slash is cut again here as a second guard.

const cpuSeconds = (text: string): number => {
    const [days, rest] = text.includes("-") ? [Number(text.split("-")[0]), text.split("-")[1]!] : [0, text];
    let sec = 0;
    for (const p of rest.split(":").map(Number)) sec = sec * 60 + p;
    return days * 86_400 + sec;
};

/**
 * Parse `ps -axco pid=,lstart=,time=,rss=,command=` and `ioreg -r -c AGXDeviceUserClient -l` output into a process snapshot.
 *
 * Processes: pid, start (epoch ms), executable basename (≤64 chars), total CPU
 * seconds, RSS bytes. GPU clients: creator pid, ioreg client id and the sum of
 * accumulatedGPUTime (ns) over its AppUsage entries. Unparseable lines are skipped.
 *
 * @param opts.at Moment of the reading, epoch ms.
 * @param opts.ps Raw ps output (LC_ALL=C), or null when ps failed.
 * @param opts.ioreg Raw ioreg output, or null when unavailable.
 */
export default function (_ctx: Context, _session: Session | null, opts: {
    /** Moment of the reading, epoch ms. */
    at: number;
    /** Raw ps output (LC_ALL=C), or null when ps failed. */
    ps: string | null;
    /** Raw ioreg output, or null when unavailable. */
    ioreg: string | null;
}): types.telemetry.ProcSnapshot {
    const procs: types.telemetry.ProcSnapshot["procs"] = [];
    for (const line of (opts.ps ?? "").split("\n")) {
        const t = line.trim().split(/\s+/);
        if (t.length < 9) continue;
        const pid = Number(t[0]);
        const start = Date.parse(t.slice(1, 6).join(" "));
        const cpuSec = cpuSeconds(t[6]!);
        const rss = Number(t[7]) * 1024;
        // some programs rewrite their title ("postgres: user db [local] SELECT"): keep the part before ": "
        const name = t.slice(8).join(" ").split("/").pop()!.split(": ")[0]!.slice(0, 64);
        if (!name || ![pid, start, cpuSec, rss].every(Number.isFinite)) continue;
        procs.push({ pid, start, name, cpuSec, rss });
    }
    let gpu: types.telemetry.ProcSnapshot["gpu"] = null;
    if (opts.ioreg != null) {
        gpu = [];
        for (const block of opts.ioreg.split("+-o AGXDeviceUserClient").slice(1)) {
            const client = block.match(/id (0x[0-9a-f]+)/)?.[1];
            const pid = Number(block.match(/"IOUserClientCreator" = "pid (\d+)/)?.[1]);
            if (!client || !Number.isFinite(pid)) continue;
            let gpuNs = 0;
            for (const m of block.matchAll(/"accumulatedGPUTime"=(\d+)/g)) gpuNs += Number(m[1]);
            gpu.push({ pid, client, gpuNs });
        }
    }
    return { at: opts.at, procs, gpu };
}
