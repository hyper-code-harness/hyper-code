// One reading of the Hyper process and of the machine it runs on, kept apart:
// "Hyper is slow" and "the Mac is busy" look the same from inside a request.
//
// Two RSS figures on purpose. `osRss` is what the kernel charges the process
// (ps), `bunRss` is what Bun reports through process.memoryUsage(); on macOS
// they drift apart, and the gap is itself the thing worth watching.
import os from "node:os";

type Cpu = { user: number; system: number; at: number };
type SysCpu = { idle: number; total: number };

/**
 * Take one sample of Hyper process health and of the host's load.
 *
 * Process: pid, start time, uptime, CPU percent of one core since the previous
 * sample, OS RSS (ps) and Bun RSS separately, heap used/total, external and
 * array buffers, JSC heap size and extra memory, live Promise and
 * AsyncFunctionGenerator object counts, agents loaded in memory and spans in
 * flight. System: load average, CPU busy percent across all cores, free and
 * total memory. Reads nothing from Postgres, so a sick database cannot stop it.
 *
 * @param opts.heapStats Count JSC objects by type (Promise, AsyncFunctionGenerator); costs ~50–100 ms of main-thread time. @default true
 */
export default async function (ctx: Context, _session: Session | null, opts?: {
    /** Count JSC objects by type (Promise, AsyncFunctionGenerator); costs ~50–100 ms of main-thread time. @default true */
    heapStats?: boolean;
}): Promise<types.telemetry.ProcessPoint> {
    const slot = ((ctx.state as any).telemetry ??= {}) as { cpuPrev?: Cpu; sysPrev?: SysCpu };
    const now = Date.now();

    // CPU of this process: user+system microseconds since the previous sample
    // over the wall time between them. 100 = one full core.
    const usage = process.cpuUsage();
    const cpu: Cpu = { user: usage.user, system: usage.system, at: now };
    const prev = slot.cpuPrev;
    const cpuPct = prev && now > prev.at
        ? ((cpu.user - prev.user) + (cpu.system - prev.system)) / 1000 / (now - prev.at) * 100
        : null;
    slot.cpuPrev = cpu;

    // CPU of the whole machine, same delta idea over os.cpus() tick counters.
    const cores = os.cpus();
    const sys: SysCpu = cores.reduce((acc, core) => {
        const t = core.times;
        acc.idle += t.idle;
        acc.total += t.user + t.nice + t.sys + t.idle + t.irq;
        return acc;
    }, { idle: 0, total: 0 });
    const sysPrev = slot.sysPrev;
    const sysCpuPct = sysPrev && sys.total > sysPrev.total
        ? (1 - (sys.idle - sysPrev.idle) / (sys.total - sysPrev.total)) * 100
        : null;
    slot.sysPrev = sys;

    const memory = process.memoryUsage();
    // When the collector Worker runs, everything that needs a spawn or a
    // syscall comes from its last snapshot file (no waiting on ps/ioreg here).
    const col = await ctx.fns.telemetry.collectorSnapshot({});
    const snap = col.running && col.snapshot && (col.ageMs ?? Infinity) < 180_000 ? col.snapshot : null;
    let osRss: number | null = null;
    if (col.running) osRss = snap?.hyper.pid === process.pid ? snap.hyper.osRss : null;
    else try {
        const ps = Bun.spawn(["ps", "-o", "rss=", "-p", String(process.pid)], { stdout: "pipe", stderr: "ignore" });
        const text = await new Response(ps.stdout).text();
        await ps.exited;
        const kb = Number(text.trim());
        if (Number.isFinite(kb) && kb > 0) osRss = kb * 1024;
    } catch { osRss = null; /* ps missing: the Bun figure still stands */ }

    let jsc: { heapSize: number; extraMemory: number; objects: number; promises: number; asyncGenerators: number } | null = null;
    if (opts?.heapStats !== false) {
        try {
            const { heapStats } = await import("bun:jsc");
            const hs: any = heapStats();
            const counts = hs.objectTypeCounts ?? {};
            jsc = {
                heapSize: Number(hs.heapSize ?? 0),
                extraMemory: Number(hs.extraMemorySize ?? 0),
                objects: Number(hs.objectCount ?? 0),
                promises: Number(counts.Promise ?? 0),
                asyncGenerators: Number(counts.AsyncFunctionGenerator ?? 0),
            };
        } catch { jsc = null; /* not on Bun: the sample is still useful */ }
    }

    const gpu = col.running ? (snap?.sys.gpu ?? null) : await ctx.fns.telemetry.gpuSample({});
    let diskFreePct: number | null = null;
    if (col.running) diskFreePct = snap?.sys.diskFreePct ?? null;
    else try {
        const { statfs } = await import("node:fs/promises");
        const fsStat = await statfs(ctx.fns.procs.project.runtimeDir({}));
        if (fsStat.blocks > 0) diskFreePct = Math.round((fsStat.bavail / fsStat.blocks) * 1000) / 10;
    } catch { diskFreePct = null; /* unreadable: skipped by alerts */ }
    const st = ctx.state.procs?.telemetry as types.procs.telemetry.State | undefined;
    const uptimeSec = process.uptime();
    return {
        ts: new Date(now).toISOString(),
        pid: process.pid,
        startedAt: new Date(now - uptimeSec * 1000).toISOString(),
        uptimeSec: Math.round(uptimeSec),
        cpuPct: cpuPct == null ? null : Math.round(cpuPct * 10) / 10,
        osRss,
        bunRss: memory.rss,
        heapUsed: memory.heapUsed,
        heapTotal: memory.heapTotal,
        external: memory.external,
        arrayBuffers: memory.arrayBuffers,
        jscHeap: jsc?.heapSize ?? null,
        jscExtra: jsc?.extraMemory ?? null,
        objects: jsc?.objects ?? null,
        promises: jsc?.promises ?? null,
        asyncGenerators: jsc?.asyncGenerators ?? null,
        agents: Object.keys((ctx.state as any).agent ?? {}).length,
        activeSpans: st?.active?.size ?? 0,
        sys: {
            cores: cores.length,
            cpuPct: sysCpuPct == null ? null : Math.round(sysCpuPct * 10) / 10,
            load1: Math.round((os.loadavg()[0] ?? 0) * 100) / 100,
            memFree: os.freemem(),
            memTotal: os.totalmem(),
            diskFreePct,
            gpu,
        },
    };
}
