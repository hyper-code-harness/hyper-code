// "Processes" tab of telemetry.resources: pick a minute or an interval on the
// machine chart and see who loaded CPU, RAM and GPU in it. Reads the minute
// top lists (procRecord), the machine samples (processHistory) and, for the
// past, macOS Powerlog. When nothing was recorded for a selection that ends
// now, it takes two snapshots 3 s apart on demand — a reading, not collection.

const RANGES = [
    { hours: 1, label: "Hour", slotMin: 1 },
    { hours: 24, label: "Day", slotMin: 5 },
    { hours: 168, label: "Week", slotMin: 30 },
] as const;
const SPANS = [1, 5, 15, 60] as const;
const SORTS = [
    { key: "value", label: "by load" },
    { key: "peak", label: "by peak" },
    { key: "minutes", label: "by duration" },
] as const;

type Draw = Parameters<Context["fns"]["telemetry"]["procsDraw"]>[0];

/**
 * Show which processes loaded CPU, RAM and GPU in a chosen minute or interval, with the machine chart to pick it from.
 *
 * Top-N per resource with pid, start time, executable name (no paths or
 * arguments), mean/peak, minutes in the list and a per-minute sparkline. GPU
 * shows the system-wide utilization % next to per-process GPU ms. Gaps in the
 * recorded minutes are listed. Past intervals add per-app totals from macOS
 * Powerlog with its lag.
 * @view
 * @live telemetry-process
 * @param opts.hours Window of the picking chart: 1, 24 or 168 hours. @default 1
 * @param opts.at End of the selection, epoch ms; defaults to now.
 * @param opts.span Selection length in minutes: 1, 5, 15 or 60. @default 5
 * @param opts.sort Table order: value, peak or minutes. @default "value"
 * @param opts.onlyModel Return the model instead of HTML. @default false
 */
export default async function (ctx: Context, _session: Session | null, opts?: {
    /** Window of the picking chart: 1, 24 or 168 hours. @default 1 */
    hours?: 1 | 24 | 168;
    /** End of the selection, epoch ms; defaults to now. */
    at?: number;
    /** Selection length in minutes: 1, 5, 15 or 60. @default 5 */
    span?: 1 | 5 | 15 | 60;
    /** Table order: value, peak or minutes. @default "value" */
    sort?: "value" | "peak" | "minutes";
    /** Return the model instead of HTML. @default false */
    onlyModel?: boolean;
}): Promise<string | Draw> {
    const config = ctx.fns.procs.config.resolve({ module: "telemetry" }) as ConfigOf<typeof import("./$config").default>;
    const range = RANGES.find(r => r.hours === Number(opts?.hours)) ?? RANGES[0];
    const span = SPANS.find(s => s === Number(opts?.span)) ?? 5;
    const sort = SORTS.find(s => s.key === opts?.sort)?.key ?? "value";
    const now = Date.now();
    const atRaw = Number(opts?.at);
    const at = Number.isFinite(atRaw) && atRaw > 0 ? Math.min(atRaw, now) : now;
    const isNow = now - at < 90_000;
    const toMs = Math.ceil(at / 60_000) * 60_000;
    const fromMs = toMs - span * 60_000;

    const href = (p: Record<string, unknown>) => ctx.fns.rpc.url({ fn: "telemetry.resources", params: { view: "procs", ...p } });
    const base = { hours: range.hours, span, sort, ...(isNow ? {} : { at }) };
    const fmt = (ms: number, withDay = false) => {
        const d = new Date(ms);
        const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
        return withDay ? `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")} ${hm}` : hm;
    };

    // Picking chart: machine CPU / GPU / memory per slot, every slot is a link.
    const points = await ctx.fns.telemetry.processHistory({ hours: range.hours });
    const slotMs = range.slotMin * 60_000;
    const end = Math.floor(now / slotMs) * slotMs + slotMs;
    const n = Math.round((range.hours * 3_600_000) / slotMs);
    const start = end - n * slotMs;
    const buckets: types.telemetry.ProcessPoint[][] = Array.from({ length: n }, () => []);
    for (const p of points) {
        const i = Math.floor((Date.parse(p.ts) - start) / slotMs);
        if (i >= 0 && i < n) buckets[i]!.push(p);
    }
    const avg = (b: types.telemetry.ProcessPoint[], pick: (p: types.telemetry.ProcessPoint) => number | null | undefined) => {
        const vs = b.map(pick).filter((v): v is number => typeof v === "number");
        return vs.length ? vs.reduce((a, v) => a + v, 0) / vs.length : null;
    };
    const recorded = await ctx.fns.telemetry.procHistory({ fromMs: start, toMs: end + 60_000 });
    const recordedSlots = new Set(recorded.map(m => Math.floor((Date.parse(m.ts) - 1 - start) / slotMs)));
    const slots: Draw["slots"] = buckets.map((b, i) => {
        const slotEnd = start + (i + 1) * slotMs;
        return {
            label: fmt(start + i * slotMs, range.hours > 24),
            cpu: avg(b, p => p.sys.cpuPct),
            gpu: avg(b, p => p.sys.gpu?.devicePct),
            mem: avg(b, p => (p.sys.memTotal ? ((p.sys.memTotal - p.sys.memFree) / p.sys.memTotal) * 100 : null)),
            hasProcs: recordedSlots.has(i),
            selected: slotEnd > fromMs && slotEnd - slotMs < toMs,
            href: href({ ...base, at: Math.min(slotEnd, now) - 1, span: Math.max(span, range.slotMin) <= 60 ? (SPANS.find(s => s >= range.slotMin) ?? 60) : 60 }),
        };
    });

    // Selection: recorded minutes, or an on-demand reading when it ends now.
    let minutes = recorded.filter(m => { const t = Date.parse(m.ts); return t > fromMs && t <= toMs; });
    let source: Draw["source"] = "recorded";
    let snapAt: number | null = null;
    if (!minutes.length && isNow) {
        // Never collect here: take the collector's last minute and ask it for a
        // fresh one in the background; the live topic redraws when it lands.
        const col = await ctx.fns.telemetry.collectorSnapshot({ kick: true });
        if (col.snapshot?.minute) {
            minutes = [col.snapshot.minute];
            snapAt = col.snapshot.at;
            source = "ondemand";
        } else source = "none";
    } else if (!minutes.length) source = "none";
    const agg = ctx.fns.telemetry.procsAggregate({ minutes, top: Number(config.processTopN ?? 10) });
    const order = (rows: typeof agg.cpu) => [...rows].sort((a, b) => (b as any)[sort] - (a as any)[sort]);

    // Missing minutes inside the selection (recorded source only).
    const gaps: string[] = [];
    if (source === "recorded") {
        const have = new Set(minutes.map(m => Math.ceil(Date.parse(m.ts) / 60_000)));
        let runFrom: number | null = null;
        for (let t = fromMs + 60_000; t <= toMs + 60_000; t += 60_000) {
            const missing = t <= toMs && !have.has(t / 60_000) && t <= now;
            if (missing && runFrom == null) runFrom = t - 60_000;
            if (!missing && runFrom != null) { gaps.push(`${fmt(runFrom)}–${fmt(t - 60_000)}`); runFrom = null; }
        }
    }

    const sel = points.filter(p => { const t = Date.parse(p.ts); return t > fromMs && t <= toMs; });
    const sysGpu = avg(sel, p => p.sys.gpu?.devicePct);
    const sysCpu = avg(sel, p => p.sys.cpuPct);
    const pl = isNow && span <= 15 ? null : await ctx.fns.telemetry.collectorPowerlog({ fromMs, toMs, top: 10 });

    const row = (unit: "pct" | "bytes" | "ms") => (r: (typeof agg.cpu)[number]) => ({
        name: r.name, pid: r.pid, started: r.start ? fmt(r.start, true) : "—",
        value: fmtVal(r.value, unit), peak: fmtVal(r.peak, unit), minutes: `${r.minutes}/${minutes.length}`,
        series: r.series,
    });
    const model: Draw = {
        title: "Processes",
        subtitle: `${fmt(fromMs, true)}–${fmt(toMs)} · ${span} min · ${source === "ondemand" ? `latest collector snapshot, ${snapAt ? fmt(snapAt, true) : "—"}; a fresh one is requested` : source === "recorded" ? `recorded minutes: ${minutes.length} of ${span}` : "no process lists for this interval"}`,
        tabs: [
            { label: "CPU", href: ctx.fns.rpc.url({ fn: "telemetry.resources", params: { view: "cpu", hours: range.hours } }), selected: false },
            { label: "Memory", href: ctx.fns.rpc.url({ fn: "telemetry.resources", params: { view: "memory", hours: range.hours } }), selected: false },
            { label: "GPU", href: ctx.fns.rpc.url({ fn: "telemetry.resources", params: { view: "gpu", hours: range.hours } }), selected: false },
            { label: "Processes", href: href(base), selected: true },
        ],
        ranges: RANGES.map(r => ({ label: r.label, href: href({ ...base, hours: r.hours }), selected: r.hours === range.hours })),
        spans: SPANS.map(s => ({ label: s === 60 ? "1 h" : `${s} min`, href: href({ ...base, span: s }), selected: s === span })),
        sorts: SORTS.map(s => ({ label: s.label, href: href({ ...base, sort: s.key }), selected: s.key === sort })),
        nowHref: isNow ? null : href({ hours: range.hours, span, sort }),
        slots,
        source,
        collecting: config.processTopEnabled === true,
        cards: [
            { label: "Machine CPU", value: sysCpu == null ? "—" : `${Math.round(sysCpu)}%`, hint: "interval average, all cores" },
            { label: "System GPU", value: sysGpu == null ? "—" : `${Math.round(sysGpu)}%`, hint: "Device Utilization, whole GPU" },
            { label: "GPU by process", value: agg.gpu ? `${fmtVal(agg.gpu.reduce((a, r) => a + r.value, 0), "ms")}` : "—", hint: agg.gpu ? `sum of top ΔGPU over ${agg.coveredSec} s` : "ioreg unavailable" },
            source === "recorded"
                ? { label: "Gaps", value: gaps.length ? String(gaps.length) : "none", hint: gaps.length ? gaps.slice(0, 4).join(", ") + (gaps.length > 4 ? " …" : "") : "every minute recorded", tone: gaps.length ? "warn" : "default" }
                : { label: "Gaps", value: "—", hint: source === "ondemand" ? "on-demand reading, not recorded" : "no lists for this interval", tone: "warn" },
        ],
        tables: [
            { title: "CPU", unit: "% of one core, interval average", rows: order(agg.cpu).map(row("pct")) },
            { title: "RAM", unit: "RSS, interval maximum", rows: order(agg.rss).map(row("bytes")) },
            { title: "GPU", unit: "GPU ms over the interval (ΔaccumulatedGPUTime)", rows: agg.gpu ? order(agg.gpu).map(row("ms")) : [], empty: agg.gpu ? undefined : "ioreg AGXDeviceUserClient unavailable" },
        ],
        powerlog: pl == null ? null : pl.available ? {
            note: `macOS Powerlog, by app group (coalition), not by process: a group is not the culprit (Chrome launched from tmux lands in the Ghostty group); find the culprit by PID in the tables above · data lags ${Math.round(pl.lagSec / 60)} min · Powerlog intervals ${pl.coveredFrom ? `${fmt(pl.coveredFrom)}–${fmt(pl.coveredTo!)}` : "not found"} (wider than the selection)`,
            rows: pl.apps.map(a => ({ group: a.app, cpu: `${a.cpuSec} s`, gpu: `${a.gpuSec} s`, energy: `${a.energyJ} J` })),
        } : { note: pl.reason, rows: [] },
        notes: [
            "Process = pid + start time; only the executable name is stored, no paths or arguments.",
            "Usage counts only for processes and GPU clients seen in both snapshots; a counter reset, a new or a vanished process is not counted as usage.",
            "Each minute keeps only its own top, so totals are a lower bound; \"min\" is how many minutes the process was in the top.",
        ],
    };
    if (opts?.onlyModel) return model;
    return ctx.fns.telemetry.procsDraw(model);
}

function fmtVal(v: number, unit: "pct" | "bytes" | "ms"): string {
    if (unit === "pct") return `${v >= 10 ? Math.round(v) : v.toFixed(1)}%`;
    if (unit === "ms") return v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`;
    const gb = v / 1024 ** 3;
    return gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.round(v / 1024 ** 2)} MB`;
}
