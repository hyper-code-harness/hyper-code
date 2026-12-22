/** One line of stalls.ndjson. */
export type StallRecord = {
    type: "stall.started" | "stall.ended" | "stall.sample" | "stall.hint";
    /** Epoch ms when the main thread last answered before this stall. */
    since: number;
    /** Epoch ms of this line. */
    at: number;
    /** stall.started: silence so far; stall.ended: how long the main thread did not answer, in ms. */
    durationMs?: number;
    pid: number;
    suspects?: types.stall.Suspect[];
    /** os.loadavg() at the start. */
    load?: number[];
    rssMb?: number;
    /** stall.sample: the native stack sample file. */
    file?: string;
    message?: string;
};
