// Raw reading of every process (ps) and GPU client (ioreg) at one moment; two make a ProcMinute.
export type ProcSnapshot = {
    at: number;
    procs: Array<{ pid: number; start: number; name: string; cpuSec: number; rss: number }>;
    /** GPU user clients: creator pid, ioreg client id, accumulated GPU ns summed over AppUsage; null when ioreg is unavailable. */
    gpu: Array<{ pid: number; client: string; gpuNs: number }> | null;
};
