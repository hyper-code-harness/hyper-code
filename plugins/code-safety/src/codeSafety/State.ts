/** Cached runtime state stored at `ctx.state.codeSafety` for fast UI reads. */
export type State = {
    /** Latest Wingbox gate run cached by `codeSafety.gate` (fallback/latest). */
    lastGate?: types.codeSafety.GateResult | null;
    /** Cached Wingbox gate results keyed by resolved absolute workspace path. */
    byWorkspace?: Record<string, types.codeSafety.GateResult>;
    /** Currently active Wingbox gate scans keyed by resolved absolute workspace path. */
    runningByWorkspace?: Record<string, types.codeSafety.RunningGate>;
    /** Cancel callbacks for active scans keyed by resolved absolute workspace path. */
    cancelByWorkspace?: Record<string, () => void>;
    /** Workspaces whose most recent scan was explicitly cancelled by the user. */
    cancelledByWorkspace?: Record<string, boolean>;
    /** Epoch timestamps (ms) of the last completed background scan per workspace for rapid-click cooldown. */
    lastCompletedAtByWorkspace?: Record<string, number>;
    /** Whether persisted gate cache has been hydrated from disk in this process. */
    hydratedFromDisk?: boolean;
    /** Guards one-shot non-blocking binary probe from sync UI renderers. */
    probeInFlight?: boolean;
    /** Latest Wingbox impact run cached by `codeSafety.impact`. */
    lastImpact?: types.codeSafety.ImpactResult | null;
    /** Cached value of `codeSafety.guardWrites` for fast sync UI renders. */
    guardWrites?: boolean;
    /** Cached binary probe metadata for fast non-blocking progress renders. */
    lastBin?: {
        available: boolean;
        version: string | null;
        binSource: "setting" | "path" | "venv" | "none";
    };
    /** Cached settings snapshot for fast non-blocking progress renders. */
    lastMeta?: {
        enabled: boolean;
        failOn: "error" | "warning";
        dispatchRoots: string[];
    };
    /** Cached target autocomplete index per resolved workspace path. */
    targetIndexByWorkspace?: Record<string, {
        builtAt: number;
        indexMtimeMs: number | null;
        entries: Array<{
            target: string;
            kind: "file" | "symbol";
            meta?: string;
        }>;
    }>;
};
