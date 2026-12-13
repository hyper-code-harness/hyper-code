// The decisions behind the resources page, as data: which slot a sample falls
// in, where a restart or a gap is, what each card says. No I/O and no clock —
// `now` and the points come in — so a test feeds samples and reads words back.

type Point = types.telemetry.ProcessPoint;
type Model = Parameters<Context["fns"]["telemetry"]["resourcesDraw"]>[0];

const GB = 1024 ** 3;

/**
 * Build the CPU / Memory / GPU page model from process samples.
 *
 * Buckets samples into fixed time slots (average per slot; empty slot = gap),
 * marks restarts where the process id changes, and writes the cards and chart
 * series for the chosen view. Machine and Hyper figures are never added up:
 * machine used memory is split into Hyper (OS RSS) and the rest.
 *
 * @param opts.view Which resource to describe.
 * @param opts.hours Window length in hours. @minimum 1
 * @param opts.slotMin Slot width in minutes. @minimum 1
 * @param opts.points Samples in the window, oldest first.
 * @param opts.now End of the window, epoch ms.
 */
export default function (_ctx: Context, _session: Session | null, opts: {
    /** Which resource to describe. */
    view: "cpu" | "memory" | "gpu";
    /** Window length in hours. @minimum 1 */
    hours: number;
    /** Slot width in minutes. @minimum 1 */
    slotMin: number;
    /** Samples in the window, oldest first. */
    points: Point[];
    /** End of the window, epoch ms. */
    now: number;
}): Model {
    const { view, points } = opts;
    const slotMs = Math.max(1, opts.slotMin) * 60_000;
    const end = Math.floor(opts.now / slotMs) * slotMs + slotMs;
    const start = end - Math.ceil((opts.hours * 3_600_000) / slotMs) * slotMs;
    const n = Math.round((end - start) / slotMs);
    const slotOf = (p: Point) => Math.floor((Date.parse(p.ts) - start) / slotMs);

    const buckets: Point[][] = Array.from({ length: n }, () => []);
    for (const p of points) {
        const i = slotOf(p);
        if (i >= 0 && i < n) buckets[i]!.push(p);
    }
    const avg = (pick: (p: Point) => number | null | undefined) => buckets.map(b => {
        const vs = b.map(pick).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
        return vs.length ? vs.reduce((a, v) => a + v, 0) / vs.length : null;
    });

    const fmtTime = (ms: number) => {
        const d = new Date(ms);
        const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
        return opts.hours > 24 ? `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")} ${hm}` : hm;
    };
    const slots = Array.from({ length: n }, (_, i) => fmtTime(start + i * slotMs));

    // Restarts: the pid changed between consecutive samples.
    const restarts: Model["restarts"] = [];
    for (let i = 1; i < points.length; i++) {
        const prev = points[i - 1]!;
        const cur = points[i]!;
        if (cur.pid === prev.pid) continue;
        const at = slotOf(cur);
        if (at >= 0 && at < n) restarts.push({ at, label: `restart: pid ${prev.pid} → ${cur.pid}, ${fmtTime(Date.parse(cur.startedAt))}` });
    }

    // Gaps: runs of empty slots after the first sample (before it is just "no history yet").
    const gaps: Model["gaps"] = [];
    const first = buckets.findIndex(b => b.length);
    const empty = (i: number) => !buckets[i]?.length;
    for (let i = Math.max(0, first); first >= 0 && i < n; i++) {
        if (!empty(i)) continue;
        let j = i;
        while (j + 1 < n && empty(j + 1)) j++;
        gaps.push({ from: i, to: j + 1 });
        i = j;
    }

    const last = points.at(-1);
    const windowLabel = opts.hours === 1 ? "last hour" : opts.hours === 24 ? "last day" : "last week";
    const base: Model = {
        title: view === "cpu" ? "CPU" : view === "memory" ? "Memory" : "GPU",
        subtitle: last
            ? `${windowLabel} · ${points.length} samples, one a minute · pid ${last.pid}, started ${fmtTime(Date.parse(last.startedAt))}, uptime ${fmtUptime(last.uptimeSec)} · restarts: ${restarts.length}`
            : windowLabel,
        tabs: [], ranges: [], cards: [], slots, restarts, gaps, charts: [], notes: [],
    };
    if (!last) return { ...base, empty: "No samples for this period — the sampler writes once a minute (telemetry.processTimer)." };

    const pct = (v: number | null | undefined) => (v == null ? "—" : `${Math.round(v)}%`);
    const gb = (v: number | null | undefined) => (v == null ? "—" : `${(v / GB).toFixed(v >= 10 * GB ? 0 : 1)} GB`);
    const count = (v: number | null | undefined) => (v == null ? "—" : v >= 1e4 ? `${Math.round(v / 1e3)}k` : String(v));
    const maxOf = (...arrays: Array<Array<number | null>>) => Math.max(1, ...arrays.flat().filter((v): v is number => v != null));

    if (view === "cpu") {
        const cores = last.sys.cores || 1;
        // Hyper in percent of one core; machine across all cores. On the shared
        // chart Hyper is converted to machine percent so the two never overstate.
        const hyperOfMachine = avg(p => (p.cpuPct == null ? null : p.cpuPct / (p.sys.cores || cores)));
        const machine = avg(p => p.sys.cpuPct);
        const others = machine.map((m, i) => (m == null || hyperOfMachine[i] == null ? null : Math.max(0, m - hyperOfMachine[i]!)));
        const hyperCore = avg(p => p.cpuPct);
        base.cards = [
            { label: "Hyper CPU", value: pct(last.cpuPct), hint: "100% = one core", tone: (last.cpuPct ?? 0) >= 90 ? "warn" : "default" },
            { label: "Machine CPU", value: pct(last.sys.cpuPct), hint: `${cores} cores combined` },
            { label: "Load 1m", value: last.sys.load1.toFixed(2), hint: `on ${cores} cores` },
            { label: "Active spans", value: String(last.activeSpans), hint: `agents in memory: ${last.agents}` },
        ];
        base.charts = [
            { title: "Hyper, % of one core", unit: "%", max: Math.max(100, maxOf(hyperCore)), series: [{ label: "Hyper", color: "#2563eb", values: hyperCore }] },
            { title: "Machine, % of all cores", unit: "%", note: "Hyper is its share of the machine load; the rest is all other processes", max: 100, series: [
                { label: "Machine total", color: "#6b7280", values: machine },
                { label: "Hyper", color: "#2563eb", values: hyperOfMachine },
                { label: "Others", color: "#d97706", values: others, dashed: true },
            ] },
            { title: "Load average 1m", unit: "tasks", max: Math.max(cores, maxOf(avg(p => p.sys.load1))), series: [{ label: "load1", color: "#6b7280", values: avg(p => p.sys.load1) }] },
        ];
        base.notes = ["Process CPU is the process.cpuUsage() delta between samples; machine CPU is the os.cpus() tick delta.", "Averages per slot; empty slots are shaded (server down or sampler silent)."];
    } else if (view === "memory") {
        const used = avg(p => p.sys.memTotal - p.sys.memFree);
        const hyper = avg(p => p.osRss);
        const rest = used.map((u, i) => (u == null || hyper[i] == null ? null : Math.max(0, u - hyper[i]!)));
        base.cards = [
            { label: "Hyper RSS (OS)", value: gb(last.osRss), hint: `Bun RSS: ${gb(last.bunRss)} — different sources` },
            { label: "Heap", value: gb(last.heapUsed), hint: `JSC heap ${gb(last.jscHeap)}, extra ${gb(last.jscExtra)}` },
            { label: "Promise / AsyncGen", value: `${count(last.promises)} / ${count(last.asyncGenerators)}`, hint: "live JSC objects" },
            { label: "Machine", value: `${gb(last.sys.memTotal - last.sys.memFree)} of ${gb(last.sys.memTotal)}`, hint: `Hyper — ${pct(last.osRss == null ? null : (last.osRss / last.sys.memTotal) * 100)} of all RAM` },
        ];
        base.charts = [
            { title: "Hyper: process memory", unit: "bytes", note: "RSS (OS) is what the kernel counts (ps); Bun RSS is process.memoryUsage(); on macOS they differ", max: maxOf(hyper, avg(p => p.bunRss), avg(p => p.heapUsed)), series: [
                { label: "RSS (OS)", color: "#2563eb", values: hyper },
                { label: "Bun RSS", color: "#7c3aed", values: avg(p => p.bunRss), dashed: true },
                { label: "Heap used", color: "#059669", values: avg(p => p.heapUsed) },
                { label: "External", color: "#d97706", values: avg(p => p.external) },
            ] },
            { title: "Hyper: live Promises", unit: "count", note: "Growth without a drop within one pid points to a leak or stuck awaits", max: maxOf(avg(p => p.promises)), series: [
                { label: "Promise", color: "#2563eb", values: avg(p => p.promises) },
            ] },
            { title: "Hyper: live AsyncFunctionGenerators", unit: "count", note: "Each is an unfinished async function; growth within one pid means stuck loops", max: maxOf(avg(p => p.asyncGenerators)), series: [
                { label: "AsyncFunctionGenerator", color: "#dc2626", values: avg(p => p.asyncGenerators) },
            ] },
            { title: "Machine: used memory", unit: "bytes", note: "Hyper (OS RSS) is part of used; others = used − Hyper", max: last.sys.memTotal, series: [
                { label: "Used total", color: "#6b7280", values: used },
                { label: "Hyper", color: "#2563eb", values: hyper },
                { label: "Others", color: "#d97706", values: rest, dashed: true },
            ] },
        ];
        base.notes = ["\"Used\" = total − free from os.freemem(); macOS keeps a file cache, so this is an upper bound."];
    } else {
        const gpuPoints = points.filter(p => p.sys.gpu);
        const lg = gpuPoints.at(-1)?.sys.gpu ?? null;
        base.cards = [
            { label: "GPU device", value: pct(lg?.devicePct), hint: "whole machine" },
            { label: "Renderer", value: pct(lg?.rendererPct), hint: "whole machine" },
            { label: "Tiler", value: pct(lg?.tilerPct), hint: "whole machine" },
            { label: "GPU memory", value: gb(lg?.memInUse), hint: "in use system memory" },
        ];
        if (!gpuPoints.length) return { ...base, empty: "No GPU samples: ioreg AGXAccelerator is unavailable on this machine or not polled yet." };
        base.charts = [
            { title: "Machine GPU, %", unit: "%", note: "System-wide Apple GPU load (ioreg AGXAccelerator); Hyper does not render on the GPU and is not charged for it", max: 100, series: [
                { label: "Device", color: "#2563eb", values: avg(p => p.sys.gpu?.devicePct) },
                { label: "Renderer", color: "#059669", values: avg(p => p.sys.gpu?.rendererPct) },
                { label: "Tiler", color: "#d97706", values: avg(p => p.sys.gpu?.tilerPct), dashed: true },
            ] },
            { title: "GPU memory in use", unit: "bytes", max: maxOf(avg(p => p.sys.gpu?.memInUse)), series: [{ label: "in use", color: "#7c3aed", values: avg(p => p.sys.gpu?.memInUse) }] },
        ];
        base.notes = ["No sudo: powermetrics is not used. An empty slot means ioreg did not answer within 2 s or the sampler was silent."];
    }
    return base;
}

function fmtUptime(sec: number): string {
    if (sec < 3600) return `${Math.round(sec / 60)} min`;
    if (sec < 86_400) return `${Math.floor(sec / 3600)} h ${Math.round((sec % 3600) / 60)} min`;
    return `${Math.floor(sec / 86_400)} d ${Math.floor((sec % 86_400) / 3600)} h`;
}
