// The latest result of the telemetry collector (a Bun Worker, see
// collector.entry.ts), written atomically to .runtime/telemetry/process/snapshot.json.
// Hyper only reads it (telemetry.collectorSnapshot). Named *State*, not
// *Snapshot*: on macOS CollectorSnapshot.ts and collectorSnapshot.ts are one file.
export type CollectorState = {
    /** When this attempt started, epoch ms. */
    attemptAt: number;
    /** When the data below was last read successfully (ps worked), epoch ms. */
    at: number;
    /** True when every source answered in this attempt. */
    ok: boolean;
    /** Sources that failed in this attempt: "ps: timeout", "ioreg-clients: exit 1", … */
    errors: string[];
    /** How long the attempt took, ms. */
    tookMs: number;
    /** Hyper's own process as the OS sees it. */
    hyper: { pid: number; osRss: number | null };
    /** Machine-wide figures that need a spawn or a syscall. */
    sys: {
        diskFreePct: number | null;
        gpu: { devicePct: number; rendererPct: number; tilerPct: number; memInUse: number | null } | null;
    };
    /** Who used CPU/RAM/GPU over the last interval; null until two readings exist. */
    minute: types.telemetry.ProcMinute | null;
};
