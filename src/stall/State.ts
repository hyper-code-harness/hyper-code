// ctx.state.stall — the main-thread side of the stall watchdog. The shared buffer holds a heartbeat counter the
// main thread bumps every beatMs and a fixed set of "what is running now" slots; a Worker thread reads both and
// writes a record when the heartbeat stops. See docs/stalls.md.
export type State = {
    enabled: boolean;
    sab: SharedArrayBuffer | null;
    i32: Int32Array | null;
    f64: Float64Array | null;
    u8: Uint8Array | null;
    layout: types.stall.Layout | null;
    busy: boolean[];
    /** What each slot holds, mirrored on the main thread for stall.current. */
    slots: Array<types.stall.Suspect | null>;
    /** Marks that found every slot of their kind taken. */
    overflow: number;
    worker: Worker | null;
    beatTimer: ReturnType<typeof setInterval> | null;
    lastBeat: number;
    /** How late the heartbeat timer fired, ms, since the last lag({ reset: true }). */
    lag: { maxMs: number; samples: number[] };
    /** Main-thread time each tool run has held the process during stalls, by run id. */
    holds: Map<string, number>;
    /** Last stall records the Worker reported, newest last. */
    recent: types.stall.StallRecord[];
    /** The stall.started record of the stall in progress, until its stall.ended arrives. */
    open: types.stall.StallRecord | null;
    /** Tool runs already stopped for holding the process, so they are stopped once. */
    aborted: Set<string>;
    dir: string;
    file: string;
    config: { thresholdMs: number; beatMs: number; sampleAfterMs: number; sampleEveryMs: number; abortSuspectAfterMs: number; quarantine: boolean };
};
