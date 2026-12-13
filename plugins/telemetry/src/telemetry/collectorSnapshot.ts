// Read side of the collector: the last snapshot file, never a collection.
import { readFile } from "node:fs/promises";

/**
 * Read the collector's latest snapshot without waiting for a new collection; optionally nudge the worker to refresh.
 *
 * Returns the parsed `snapshot.json` (null when the collector never wrote
 * one), its age in ms, and whether the collector worker is running. With
 * `kick: true` the worker is asked to collect now in the background; the
 * caller still gets the old snapshot immediately and a live refresh follows.
 *
 * @param opts.kick Ask the worker for a fresh collection in the background. @default false
 * @param opts.dir Snapshot directory; defaults to telemetry.processDir.
 */
export default async function (ctx: Context, _session: Session | null, opts?: {
    /** Ask the worker for a fresh collection in the background. @default false */
    kick?: boolean;
    /** Snapshot directory; defaults to telemetry.processDir. */
    dir?: string;
}): Promise<{ snapshot: types.telemetry.CollectorState | null; ageMs: number | null; running: boolean; kicked: boolean }> {
    const slot = (globalThis as any)[Symbol.for("hyper.telemetry.collector")] as { worker: Worker } | undefined;
    let kicked = false;
    if (opts?.kick && slot) {
        try { slot.worker.postMessage({ type: "kick" }); kicked = true; } catch { kicked = false; }
    }
    const dir = opts?.dir ?? ctx.fns.telemetry.processDir({});
    let snapshot: types.telemetry.CollectorState | null = null;
    try { snapshot = JSON.parse(await readFile(`${dir}/snapshot.json`, "utf8")); } catch { snapshot = null; }
    return { snapshot, ageMs: snapshot?.at ? Date.now() - snapshot.at : null, running: !!slot, kicked };
}
