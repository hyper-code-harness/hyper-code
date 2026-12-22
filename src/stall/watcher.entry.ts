// Stall watcher: runs in its own Worker thread, so it keeps ticking while the main thread is stuck in a long
// synchronous call (a CPU loop, spawnSync, a huge JSON.parse). The main thread bumps an Int32 counter every
// beatMs; this thread measures, on its OWN monotonic clock, how long the counter has not moved. Past thresholdMs
// it writes stall.started at once (with what the slots say is running), stall.ended with the full duration when
// the counter moves again, and after sampleAfterMs one native stack sample of the process (macOS `sample`).
// Not a project function file (*.entry.ts is skipped by the scanner): it is loaded by stall/$start as a Worker.
import { appendFileSync, closeSync, existsSync, openSync, renameSync, statSync } from "node:fs";
import { loadavg } from "node:os";

type Init = {
    sab: SharedArrayBuffer;
    layout: { headerBytes: number; slotBytes: number; labelBytes: number; groups: Record<string, [number, number]>; slots: number };
    pid: number;
    dir: string;
    file: string;
    config: { thresholdMs: number; beatMs: number; sampleAfterMs: number; sampleEveryMs: number };
};

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const KEEP_FILES = 10;
let init: Init | null = null;
declare const self: { onmessage: ((event: MessageEvent) => void) | null };
declare function postMessage(message: unknown): void;

self.onmessage = (event: MessageEvent) => {
    if (event.data?.type === "init" && !init) { init = event.data as Init; start(init); }
};

function start(o: Init) {
    const i32 = new Int32Array(o.sab);
    const f64 = new Float64Array(o.sab);
    const u8 = new Uint8Array(o.sab);
    const decoder = new TextDecoder();
    const kindOf = (slot: number) => Object.entries(o.layout.groups).find(([, [a, b]]) => slot >= a && slot < b)?.[0] ?? "sync";

    // A torn read (the main thread was writing the slot when it stopped) is retried twice, then skipped: never spin.
    const suspects = () => {
        const out: any[] = [];
        for (let slot = 0; slot < o.layout.slots; slot++) {
            const base = o.layout.headerBytes + slot * o.layout.slotBytes;
            const gen = base >> 2;
            for (let attempt = 0; attempt < 3; attempt++) {
                const g1 = Atomics.load(i32, gen);
                if (g1 & 1) continue;
                const len = i32[gen + 1]!;
                if (!len) break;
                const startedAt = f64[(base + 8) >> 3]!;
                const text = decoder.decode(u8.slice(base + 16, base + 16 + Math.min(len, o.layout.labelBytes)));
                if (Atomics.load(i32, gen) !== g1) continue;
                const [label, agentId, runId, codeHash] = text.split("\t");
                out.push({ kind: kindOf(slot), label, ...(agentId ? { agentId } : {}), ...(runId ? { runId } : {}), ...(codeHash ? { codeHash } : {}), startedAt });
                break;
            }
        }
        return out;
    };

    const write = (record: any) => {
        try {
            if (existsSync(o.file) && statSync(o.file).size > MAX_FILE_BYTES) {
                for (let n = KEEP_FILES - 1; n >= 1; n--) {
                    const from = n === 1 ? o.file : `${o.file}.${n - 1}`;
                    if (existsSync(from)) renameSync(from, `${o.file}.${n}`);
                }
            }
            if (!existsSync(o.file)) closeSync(openSync(o.file, "a", 0o600));
            appendFileSync(o.file, JSON.stringify(record) + "\n");
        } catch (error: any) {
            postMessage({ type: "error", message: String(error?.message ?? error) });
        }
        postMessage({ type: "record", record });
    };

    let lastCount = Atomics.load(i32, 0);
    let lastChange = performance.now();
    let lastWall = Date.now();
    let lastMono = lastChange;
    let stall: { since: number; startMono: number; sampled: boolean } | null = null;
    let lastSampleAt = -Infinity;
    let sampling = false;
    const tickMs = Math.max(20, Math.min(100, Math.floor(o.config.thresholdMs / 5)));

    const sample = async (since: number) => {
        if (sampling) return;
        sampling = true;
        lastSampleAt = performance.now();
        try {
            if (process.platform !== "darwin") {
                write({ type: "stall.hint", since, at: Date.now(), pid: o.pid, message: "no native sampler on this platform; attach a profiler to pid " + o.pid });
                return;
            }
            const out = `${o.dir}/sample-${o.pid}-${Date.now()}.txt`;
            const child = Bun.spawn(["/usr/bin/sample", String(o.pid), "3", "-file", out], { stdout: "ignore", stderr: "ignore" });
            const timer = setTimeout(() => child.kill(), 10_000);
            const code = await child.exited;
            clearTimeout(timer);
            write({ type: "stall.sample", since, at: Date.now(), pid: o.pid, file: out, ...(code ? { message: `sample exited ${code}` } : {}) });
        } catch (error: any) {
            write({ type: "stall.sample", since, at: Date.now(), pid: o.pid, message: String(error?.message ?? error) });
        } finally {
            sampling = false;
        }
    };

    const tick = () => {
        const mono = performance.now();
        const wall = Date.now();
        // The machine slept: the wall clock jumped far more than this thread's clock. The main thread slept too.
        if (wall - lastWall - (mono - lastMono) > 2000 && !stall) lastChange = mono;
        lastWall = wall;
        lastMono = mono;
        const count = Atomics.load(i32, 0);
        if (count !== lastCount) {
            lastCount = count;
            if (stall) {
                write({ type: "stall.ended", since: stall.since, at: wall, durationMs: Math.round(mono - stall.startMono), pid: o.pid });
                stall = null;
            }
            lastChange = mono;
        } else {
            const silentMs = mono - lastChange;
            if (!stall && silentMs > o.config.thresholdMs) {
                const since = Math.round(wall - silentMs);
                stall = { since, startMono: lastChange, sampled: false };
                const mem = process.memoryUsage?.();
                write({ type: "stall.started", since, at: wall, durationMs: Math.round(silentMs), pid: o.pid, suspects: suspects(), load: loadavg().map(v => Math.round(v * 100) / 100), ...(mem ? { rssMb: Math.round(mem.rss / 1048576) } : {}) });
            }
            if (stall && !stall.sampled && silentMs > o.config.sampleAfterMs && mono - lastSampleAt > o.config.sampleEveryMs) {
                stall.sampled = true;
                void sample(stall.since);
            }
        }
        setTimeout(tick, tickMs);
    };
    setTimeout(tick, tickMs);
    postMessage({ type: "ready" });
}
