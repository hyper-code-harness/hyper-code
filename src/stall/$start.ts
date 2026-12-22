// Start the stall watchdog before everything else (it is first in package.json procs.prod after procs/log), so a
// boot that hangs is caught too. Owns ctx.state.stall: the shared buffer, the heartbeat timer and the Worker.
import { mkdir } from "node:fs/promises";

/**
 * Start the stall watchdog: shared slots, the heartbeat and the watcher thread.
 */
export default async function (ctx: Context, _session: Session | null, _opts?: {}) {
    const config = ctx.fns.procs.config.resolve({ module: "stall" }) as ConfigOf<typeof import("./$config").default>;
    const dir = `${ctx.fns.procs.project.runtimeDir({})}/stalls`;
    const groups: Record<types.stall.SlotKind, [number, number]> = { tool: [0, 4], http: [4, 8], turn: [8, 11], job: [11, 14], sync: [14, 16] };
    const layout: types.stall.Layout = { headerBytes: 64, slotBytes: 16 + 240, labelBytes: 240, groups, slots: 16 };
    const st: types.stall.State = (ctx.state as any).stall = {
        enabled: false, sab: null, i32: null, f64: null, u8: null, layout: null,
        busy: [], slots: [], overflow: 0, worker: null, beatTimer: null, lastBeat: performance.now(),
        lag: { maxMs: 0, samples: [] }, holds: new Map(), recent: [], open: null, aborted: new Set<string>(), dir, file: `${dir}/stalls.ndjson`,
        config: {
            thresholdMs: Math.max(200, config.thresholdMs), beatMs: Math.max(20, Math.min(config.beatMs, 1000)),
            sampleAfterMs: Math.max(1000, config.sampleAfterMs), sampleEveryMs: Math.max(60_000, config.sampleEveryMs),
            abortSuspectAfterMs: Math.max(1000, config.abortSuspectAfterMs), quarantine: config.quarantine,
        },
    };
    if (!config.enabled || typeof SharedArrayBuffer === "undefined") {
        ctx.fns.procs.log.info({ event: "stall.disabled", msg: config.enabled ? "no SharedArrayBuffer" : "STALL_ENABLED=false" });
        return;
    }
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const sab = new SharedArrayBuffer(layout.headerBytes + layout.slots * layout.slotBytes);
    Object.assign(st, { enabled: true, sab, i32: new Int32Array(sab), f64: new Float64Array(sab), u8: new Uint8Array(sab), layout,
        busy: new Array(layout.slots).fill(false), slots: new Array(layout.slots).fill(null) });

    // The Worker exists before the first beat, so even a stall right after boot is seen.
    const worker = new Worker(new URL("./watcher.entry.ts", import.meta.url).href, { smol: true } as any);
    st.worker = worker;
    worker.onmessage = (event: MessageEvent) => {
        const data = event.data;
        if (data?.type === "record") void ctx.fns.stall.onRecord({ record: data.record }).catch((error: any) =>
            ctx.fns.procs.log.warn({ event: "stall.record-failed", msg: String(error?.message ?? error) }));
        else if (data?.type === "error") ctx.fns.procs.log.warn({ event: "stall.write-failed", msg: String(data.message) });
    };
    worker.onerror = (event: any) => ctx.fns.procs.log.warn({ event: "stall.worker-error", msg: String(event?.message ?? event) });
    worker.unref?.();
    worker.postMessage({ type: "init", sab, layout, pid: process.pid, dir, file: st.file, config: st.config });

    st.lastBeat = performance.now();
    st.beatTimer = setInterval(() => {
        const now = performance.now();
        const late = Math.max(0, now - st.lastBeat - st.config.beatMs);
        st.lastBeat = now;
        if (late > st.lag.maxMs) st.lag.maxMs = late;
        st.lag.samples.push(late);
        if (st.lag.samples.length > 4096) st.lag.samples.splice(0, st.lag.samples.length - 4096);
        Atomics.add(st.i32!, 0, 1);
    }, st.config.beatMs);
    st.beatTimer.unref?.();
    ctx.fns.procs.log.info({ event: "stall.started", msg: st.file, thresholdMs: st.config.thresholdMs });
}
