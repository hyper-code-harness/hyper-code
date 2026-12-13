// Two snapshots → one interval of "who used what". Only what both snapshots
// saw counts as use: a process that started, exited or reused a pid, a GPU
// client that appeared or vanished, a counter that went backwards (reset) —
// none of these is charged.

type Row = types.telemetry.ProcMinute["cpu"][number];

/**
 * Turn two process snapshots into the interval's top processes by CPU, memory and GPU time.
 *
 * CPU: Δ CPU seconds of processes present in both (same pid AND start), as percent
 * of one core. RSS: the later snapshot. GPU: Δ accumulatedGPUTime per client
 * (creator pid + ioreg client id) present in both, summed per process, in ms; a
 * negative delta is a reset and is dropped. GPU is null when either side had no
 * ioreg reading.
 *
 * @param opts.prev Earlier snapshot.
 * @param opts.cur Later snapshot.
 * @param opts.top Rows kept per list. @default 10 @minimum 1 @maximum 50
 */
export default function (_ctx: Context, _session: Session | null, opts: {
    /** Earlier snapshot. */
    prev: types.telemetry.ProcSnapshot;
    /** Later snapshot. */
    cur: types.telemetry.ProcSnapshot;
    /** Rows kept per list. @default 10 @minimum 1 @maximum 50 */
    top?: number;
}): types.telemetry.ProcMinute {
    const { prev, cur } = opts;
    const top = Math.max(1, Math.min(Number(opts.top ?? 10), 50));
    const intervalSec = Math.max(0.001, (cur.at - prev.at) / 1000);
    const key = (p: { pid: number; start: number }) => `${p.pid}@${p.start}`;
    const before = new Map(prev.procs.map(p => [key(p), p]));
    const cutTop = (rows: Row[]) => rows.filter(r => r.value > 0).sort((a, b) => b.value - a.value).slice(0, top);

    const cpu: Row[] = [];
    for (const p of cur.procs) {
        const old = before.get(key(p));
        if (!old) continue;
        const d = p.cpuSec - old.cpuSec;
        if (d > 0) cpu.push({ pid: p.pid, start: p.start, name: p.name, value: Math.round((d / intervalSec) * 1000) / 10 });
    }
    const rss = cur.procs.map(p => ({ pid: p.pid, start: p.start, name: p.name, value: p.rss }));

    let gpu: Row[] | null = null;
    if (prev.gpu && cur.gpu) {
        const oldClient = new Map(prev.gpu.map(c => [`${c.pid}/${c.client}`, c.gpuNs]));
        const perPid = new Map<number, number>();
        for (const c of cur.gpu) {
            const was = oldClient.get(`${c.pid}/${c.client}`);
            if (was == null || c.gpuNs < was) continue; // new client or reset: not use
            perPid.set(c.pid, (perPid.get(c.pid) ?? 0) + (c.gpuNs - was));
        }
        const live = new Map(cur.procs.map(p => [p.pid, p]));
        const oldPids = new Set(prev.procs.map(key));
        gpu = [];
        for (const [pid, ns] of perPid) {
            const p = live.get(pid);
            // a pid that was reused between snapshots is a different process
            if (p && prev.procs.length && !oldPids.has(key(p))) continue;
            gpu.push({ pid, start: p?.start ?? 0, name: p?.name ?? `pid ${pid}`, value: Math.round(ns / 1e5) / 10 });
        }
    }
    return { ts: new Date(cur.at).toISOString(), intervalSec: Math.round(intervalSec * 10) / 10, cpu: cutTop(cpu), rss: cutTop(rss), gpu: gpu && cutTop(gpu) };
}
