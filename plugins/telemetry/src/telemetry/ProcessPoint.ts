// One minute-sample of the Hyper process (and, under `sys`, of the host).
// Bytes are bytes, percents are 0–100 of one core (process) or of the machine
// (sys). Nullable fields were not measurable at that moment (first sample has
// no CPU delta; ps or bun:jsc unavailable).
export type ProcessPoint = {
    ts: string;
    pid: number;
    startedAt: string;
    uptimeSec: number;
    cpuPct: number | null;
    osRss: number | null;
    bunRss: number;
    heapUsed: number;
    heapTotal: number;
    external: number;
    arrayBuffers: number;
    jscHeap: number | null;
    jscExtra: number | null;
    objects: number | null;
    promises: number | null;
    asyncGenerators: number | null;
    agents: number;
    activeSpans: number;
    /** The whole machine. GPU is system-wide only: macOS has no per-process GPU figure without root. */
    sys: {
        cores: number;
        cpuPct: number | null;
        load1: number;
        memFree: number;
        memTotal: number;
        /** Free space on the volume holding .runtime, percent; null if unreadable. */
        diskFreePct?: number | null;
        gpu?: { devicePct: number; rendererPct: number; tilerPct: number; memInUse: number | null } | null;
    };
};
