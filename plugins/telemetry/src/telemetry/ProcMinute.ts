// One interval of per-process load: who used CPU, memory and GPU between two
// snapshots. A process is keyed by pid + start time (pids are reused), its
// name is the executable's basename only — never a path, argument or URL.
type ProcRow = {
    pid: number;
    /** Process start, epoch ms (pid + start = one process). */
    start: number;
    /** Executable basename, no path, no arguments. */
    name: string;
    /** cpu: percent of one core over the interval; rss: bytes at the end; gpu: GPU ms over the interval. */
    value: number;
};

export type ProcMinute = {
    /** End of the interval (the later snapshot), ISO. */
    ts: string;
    /** Seconds between the two snapshots. */
    intervalSec: number;
    /** Top processes by CPU over the interval (Δ cpu time, both snapshots). */
    cpu: ProcRow[];
    /** Top processes by resident memory at the end of the interval. */
    rss: ProcRow[];
    /** Top processes by GPU time over the interval (Δ accumulatedGPUTime of clients seen in both snapshots), or null if ioreg was unavailable. */
    gpu: ProcRow[] | null;
};
