// Fold per-minute top lists of an interval into one table per resource. Each
// minute only kept its top N, so a process outside the top in some minute
// counts as zero there: the sums are lower bounds, and `minutes` says in how
// many minutes the process made the list.

type Minute = types.telemetry.ProcMinute;
export type ProcAgg = {
    pid: number;
    start: number;
    name: string;
    /** cpu: mean % of one core over the covered time; rss: max bytes; gpu: total GPU ms. */
    value: number;
    /** cpu: max per-minute %; rss: max; gpu: max per-minute ms. */
    peak: number;
    /** Minutes in which the process was in the top list. */
    minutes: number;
    /** One value per minute of `slots`, null where the process was not listed. */
    series: Array<number | null>;
};

/**
 * Aggregate per-minute top lists (CPU %, RSS, GPU ms) of an interval into per-process tables with peaks and per-minute series.
 *
 * Processes are keyed by pid + start time. CPU: time-weighted mean over all
 * covered minutes (absent = 0). RSS: maximum. GPU: sum of ms. Sorted
 * descending, cut to `top`.
 *
 * @param opts.minutes Recorded minutes of the interval, oldest first.
 * @param opts.top Rows per table. @default 10 @minimum 1 @maximum 50
 */
export default function (_ctx: Context, _session: Session | null, opts: {
    /** Recorded minutes of the interval, oldest first. */
    minutes: Minute[];
    /** Rows per table. @default 10 @minimum 1 @maximum 50 */
    top?: number;
}): { cpu: ProcAgg[]; rss: ProcAgg[]; gpu: ProcAgg[] | null; coveredSec: number; gpuMinutes: number } {
    const top = Math.max(1, Math.min(Number(opts.top ?? 10), 50));
    const ms = opts.minutes;
    const coveredSec = ms.reduce((a, m) => a + m.intervalSec, 0);
    const fold = (pick: (m: Minute) => Minute["cpu"] | null, how: "mean" | "max" | "sum") => {
        const acc = new Map<string, ProcAgg & { weighted: number }>();
        ms.forEach((m, i) => {
            for (const r of pick(m) ?? []) {
                const k = `${r.pid}@${r.start}`;
                const a = acc.get(k) ?? { pid: r.pid, start: r.start, name: r.name, value: 0, peak: 0, minutes: 0, series: ms.map(() => null), weighted: 0 };
                a.minutes++;
                a.peak = Math.max(a.peak, r.value);
                a.series[i] = r.value;
                a.weighted += how === "mean" ? r.value * m.intervalSec : r.value;
                acc.set(k, a);
            }
        });
        return [...acc.values()].map(({ weighted, ...a }) => ({
            ...a,
            value: how === "max" ? a.peak : how === "mean" ? (coveredSec ? Math.round((weighted / coveredSec) * 10) / 10 : 0) : Math.round(weighted * 10) / 10,
        })).sort((a, b) => b.value - a.value).slice(0, top);
    };
    const gpuMinutes = ms.filter(m => m.gpu).length;
    return {
        cpu: fold(m => m.cpu, "mean"),
        rss: fold(m => m.rss, "max"),
        gpu: gpuMinutes ? fold(m => m.gpu, "sum") : null,
        coveredSec: Math.round(coveredSec),
        gpuMinutes,
    };
}
