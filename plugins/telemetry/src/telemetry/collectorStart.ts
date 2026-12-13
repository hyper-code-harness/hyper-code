// Owns the one collector Worker (collector.entry.ts). The handle lives on a
// process-wide symbol, so a REPL call or a plugin reload replaces the worker
// instead of adding a second one. Nothing here waits for a collection.
import { resolve } from "node:path";

const KEY = Symbol.for("hyper.telemetry.collector");

type Slot = { worker: Worker; startedAt: number; lastMessageAt: number | null; pending: Map<number, (v: unknown) => void>; seq: number };

/**
 * Start, restart or stop the telemetry collector Worker that runs ps, ioreg, statfs and Powerlog off the main thread.
 *
 * Exactly one worker exists: a new start terminates the previous one. The
 * worker writes `.runtime/telemetry/process/snapshot.json` every interval;
 * Hyper reads it with telemetry.collectorSnapshot and never waits for a
 * collection. Per-process lists are appended to disk only when config
 * processTopEnabled is true.
 *
 * @param opts.stop Stop the worker instead of (re)starting it. @default false
 * @param opts.everyMs Collection interval in ms; defaults to config processSampleMs. @minimum 1000
 * @param opts.timeoutMs Kill a hung ps/ioreg after this many ms. @default 2000 @minimum 100 @maximum 10000
 * @param opts.dir Snapshot directory; defaults to telemetry.processDir (tests pass a temp dir).
 * @param opts.test Test hooks passed to the worker: replacement commands and an extra delay per attempt.
 */
export default async function (ctx: Context, _session: Session | null, opts?: {
    /** Stop the worker instead of (re)starting it. @default false */
    stop?: boolean;
    /** Collection interval in ms; defaults to config processSampleMs. @minimum 1000 */
    everyMs?: number;
    /** Kill a hung ps/ioreg after this many ms. @default 2000 @minimum 100 @maximum 10000 */
    timeoutMs?: number;
    /** Snapshot directory; defaults to telemetry.processDir (tests pass a temp dir). */
    dir?: string;
    /** Test hooks passed to the worker: replacement commands and an extra delay per attempt. */
    test?: { cmds?: { ps?: string[]; ioreg?: string[] }; delayMs?: number };
}): Promise<{ running: boolean; replaced: boolean; everyMs: number }> {
    const g = globalThis as any;
    const old = g[KEY] as Slot | undefined;
    if (old) {
        try { old.worker.postMessage({ type: "stop" }); } catch { /* already gone */ }
        setTimeout(() => { try { old.worker.terminate(); } catch { /* gone */ } }, 500).unref?.();
        for (const done of old.pending.values()) done({ available: false, reason: "collector restarted" });
        g[KEY] = undefined;
    }
    const config = ctx.fns.procs.config.resolve({ module: "telemetry" }) as ConfigOf<typeof import("./$config").default>;
    const everyMs = Math.max(1000, Number(opts?.everyMs ?? config.processSampleMs ?? 60_000));
    if (opts?.stop) return { running: false, replaced: !!old, everyMs };

    const dir = opts?.dir ?? ctx.fns.telemetry.processDir({});
    const worker = new Worker(resolve(import.meta.dir, "collector.entry.ts"));
    const slot: Slot = { worker, startedAt: Date.now(), lastMessageAt: null, pending: new Map(), seq: 0 };
    worker.onmessage = (event: MessageEvent) => {
        const msg = event.data as any;
        slot.lastMessageAt = Date.now();
        if (msg?.type === "reply") {
            const done = slot.pending.get(msg.id);
            slot.pending.delete(msg.id);
            done?.(msg.result);
        } else if (msg?.type === "snapshot" && msg.kicked) {
            try { ctx.fns.procs.events.refresh({ topic: "telemetry-process", reason: "collector" }); } catch { /* no live page open */ }
        }
    };
    worker.onerror = (event: ErrorEvent) => {
        void ctx.fns.procs.log.warn({ event: "telemetry.collector.error", msg: String(event?.message ?? event) });
    };
    worker.unref?.();
    worker.postMessage({
        type: "init",
        cfg: {
            dir,
            diskPath: ctx.fns.procs.project.runtimeDir({}),
            everyMs,
            timeoutMs: Math.max(100, Math.min(Number(opts?.timeoutMs ?? 2000), 10_000)),
            topN: Number(config.processTopN ?? 10),
            topEnabled: config.processTopEnabled === true,
            retentionDays: Number(config.processRetentionDays ?? 8),
            hyperPid: process.pid,
            ...(opts?.test ?? {}),
        },
    });
    g[KEY] = slot;
    return { running: true, replaced: !!old, everyMs };
}
