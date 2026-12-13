// CPU / Memory / GPU of the Hyper process and of the machine, from the minute
// samples (telemetry.processRecord). Builds a finished model and hands it to
// resourcesDraw. Machine and process are kept apart and never summed: Hyper's
// share is shown INSIDE the machine figure, with "everything else" as the rest.

const RANGES = [
    { hours: 1, label: "Hour", slotMin: 1 },
    { hours: 24, label: "Day", slotMin: 5 },
    { hours: 168, label: "Week", slotMin: 30 },
] as const;

const VIEWS = [
    { view: "cpu", label: "CPU" },
    { view: "memory", label: "Memory" },
    { view: "gpu", label: "GPU" },
    { view: "procs", label: "Processes" },
] as const;

/**
 * Show CPU, memory or GPU load of the Hyper process and of the whole machine over the last hour, day or week.
 *
 * Canvas page over the once-a-minute process samples. `cpu`: Hyper CPU in
 * percent of one core next to machine CPU across all cores and load average.
 * `memory`: Hyper RSS as the OS counts it (ps) and as Bun reports it, heap,
 * external, JSC extra, Promise and AsyncFunctionGenerator counts, and the
 * machine's used memory split into Hyper and everything else. `gpu`: machine
 * GPU device/renderer/tiler utilization and GPU memory in use (system-wide,
 * never attributed to Hyper). Restarts (process id changes) are dashed red
 * rules, missing samples are shaded gaps. `procs`: pick a minute or interval
 * and see the top processes by CPU, RAM and GPU in it (telemetry.procs).
 * @view
 * @live telemetry-process
 * @param opts.view Which resource to show: cpu, memory, gpu or procs. @default "cpu"
 * @param opts.at procs only: end of the selection, epoch ms; defaults to now.
 * @param opts.span procs only: selection length in minutes (1, 5, 15, 60). @default 5
 * @param opts.sort procs only: table order (value, peak, minutes). @default "value"
 * @param opts.hours Window ending now: 1, 24 or 168 hours. @default 24
 * @param opts.onlyModel Return the model instead of HTML. @default false
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Which resource to show: cpu, memory, gpu or procs. @default "cpu" */
    view?: "cpu" | "memory" | "gpu" | "procs";
    /** procs only: end of the selection, epoch ms; defaults to now. */
    at?: number;
    /** procs only: selection length in minutes (1, 5, 15, 60). @default 5 */
    span?: 1 | 5 | 15 | 60;
    /** procs only: table order (value, peak, minutes). @default "value" */
    sort?: "value" | "peak" | "minutes";
    /** Window ending now: 1, 24 or 168 hours. @default 24 */
    hours?: 1 | 24 | 168;
    /** Return the model instead of HTML. @default false */
    onlyModel?: boolean;
}): Promise<string | Parameters<Context["fns"]["telemetry"]["resourcesDraw"]>[0] | Parameters<Context["fns"]["telemetry"]["procsDraw"]>[0]> {
    if (opts?.view === "procs") {
        const hours = opts.hours === 24 || opts.hours === 168 ? opts.hours : 1;
        return ctx.fns.telemetry.procs({ hours, at: opts.at, span: opts.span, sort: opts.sort, onlyModel: opts.onlyModel });
    }
    const view = VIEWS.some(v => v.view === opts?.view) ? opts!.view as "cpu" | "memory" | "gpu" : "cpu";
    const range = RANGES.find(r => r.hours === Number(opts?.hours)) ?? RANGES[1];
    const points = await ctx.fns.telemetry.processHistory({ hours: range.hours });
    const model = await ctx.fns.telemetry.resourcesModel({ view, hours: range.hours, slotMin: range.slotMin, points, now: Date.now() });
    const href = (params: Record<string, unknown>) => ctx.fns.rpc.url({ fn: "telemetry.resources", params });
    model.tabs = VIEWS.map(v => ({ label: v.label, href: href({ view: v.view, hours: range.hours }), selected: v.view === view }));
    model.ranges = RANGES.map(r => ({ label: r.label, href: href({ view, hours: r.hours }), selected: r.hours === range.hours }));
    if (opts?.onlyModel) return model;
    return ctx.fns.telemetry.resourcesDraw(model);
}
