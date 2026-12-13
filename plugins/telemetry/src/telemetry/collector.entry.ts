// Telemetry collector: a Bun Worker started by telemetry.collectorStart. It does
// everything that spawns processes or parses their output (ps, ioreg, statfs,
// Powerlog), so Hyper's main thread only reads the finished snapshot file.
//
// `*.entry.ts` is skipped by the procs scanner: this file is not a ctx.fns
// function. A Worker has no ctx, so it imports the pure helpers next to it
// directly (procParse, procDelta, gpuSample, powerlog — all ignore ctx).
//
// main → worker: { type: "init", cfg } · { type: "kick" } · { type: "powerlog", id, fromMs, toMs, top } · { type: "stop" }
// worker → main: { type: "snapshot", at, ok, kicked } · { type: "reply", id, result }
import { appendFile, mkdir, readdir, rename, rm, statfs, writeFile } from "node:fs/promises";
import procParse from "./procParse";
import procDelta from "./procDelta";
import gpuSample from "./gpuSample";
import powerlog from "./powerlog";

type Cfg = {
    /** .runtime/telemetry/process */
    dir: string;
    /** Directory whose file system is reported as disk free. */
    diskPath: string;
    everyMs: number;
    timeoutMs: number;
    topN: number;
    /** Append per-process top lists to procs-YYYY-MM-DD.ndjson (config processTopEnabled). */
    topEnabled: boolean;
    retentionDays: number;
    hyperPid: number;
    /** Test hook: replace the commands (e.g. ["sleep", "5"] to simulate a hung ps). */
    cmds?: { ps?: string[]; ioreg?: string[] };
    /** Test hook: extra delay inside every attempt, ms. */
    delayMs?: number;
};

declare const self: Worker;
let cfg: Cfg | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let busy: Promise<void> | null = null;
let prev: types.telemetry.ProcSnapshot | null = null;
let lastGood: types.telemetry.CollectorState | null = null;

async function run(cmd: string[], timeoutMs: number): Promise<{ text: string | null; error: string | null }> {
    try {
        const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "ignore", env: { ...process.env, LC_ALL: "C" } });
        let timedOut = false;
        const killer = setTimeout(() => { timedOut = true; proc.kill(9); }, timeoutMs);
        const text = await new Response(proc.stdout).text();
        const code = await proc.exited;
        clearTimeout(killer);
        if (timedOut) return { text: null, error: "timeout" };
        return code === 0 ? { text, error: null } : { text: null, error: `exit ${code}` };
    } catch (error: any) {
        return { text: null, error: String(error?.message ?? error).slice(0, 120) };
    }
}

async function read(c: Cfg, errors: string[]): Promise<types.telemetry.ProcSnapshot> {
    const at = Date.now();
    const mac = process.platform === "darwin";
    const [ps, io] = await Promise.all([
        run(c.cmds?.ps ?? ["ps", "-axco", "pid=,lstart=,time=,rss=,command="], c.timeoutMs),
        mac || c.cmds?.ioreg ? run(c.cmds?.ioreg ?? ["ioreg", "-r", "-c", "AGXDeviceUserClient", "-l"], c.timeoutMs) : Promise.resolve({ text: null, error: null }),
    ]);
    if (ps.error) errors.push(`ps: ${ps.error}`);
    if (io.error) errors.push(`ioreg-clients: ${io.error}`);
    return procParse(null as any, null, { at, ps: ps.text, ioreg: io.text });
}

async function writeSnapshot(c: Cfg, snap: types.telemetry.CollectorState) {
    await mkdir(c.dir, { recursive: true });
    const tmp = `${c.dir}/.snapshot.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(snap));
    await rename(tmp, `${c.dir}/snapshot.json`); // atomic: a reader never sees half a file
}

async function record(c: Cfg, minute: types.telemetry.ProcMinute) {
    const file = `${c.dir}/procs-${minute.ts.slice(0, 10)}.ndjson`;
    await appendFile(file, JSON.stringify(minute) + "\n");
    const cutoff = new Date(Date.now() - Math.max(1, c.retentionDays) * 86_400_000).toISOString().slice(0, 10);
    for (const name of await readdir(c.dir).catch(() => [] as string[])) {
        const m = name.match(/^procs-(\d{4}-\d{2}-\d{2})\.ndjson$/);
        if (m && m[1]! < cutoff) await rm(`${c.dir}/${name}`, { force: true }).catch(() => undefined);
    }
}

/** One attempt. On failure the last good data is kept with its own `at`. */
async function attempt(kicked: boolean) {
    const c = cfg;
    if (!c) return;
    const started = Date.now();
    const errors: string[] = [];
    if (c.delayMs) await Bun.sleep(c.delayMs);
    let cur = await read(c, errors);
    // A kick with no recent reading: take a second one 3 s later for a delta.
    if (kicked && (!prev || cur.at - prev.at > 300_000) && cur.procs.length) {
        prev = cur;
        await Bun.sleep(3000);
        cur = await read(c, errors);
    }
    const psOk = cur.procs.length > 0;
    let minute: types.telemetry.ProcMinute | null = null;
    if (psOk && prev && cur.at > prev.at && cur.at - prev.at <= 300_000) {
        minute = procDelta(null as any, null, { prev, cur, top: c.topN });
    }
    if (psOk) prev = cur;
    if (minute && c.topEnabled && !kicked) await record(c, minute).catch(e => errors.push(`record: ${e?.message ?? e}`));

    const gpu = await gpuSample(null as any, null, { timeoutMs: c.timeoutMs });
    let diskFreePct: number | null = null;
    try {
        const fs = await statfs(c.diskPath);
        if (fs.blocks > 0) diskFreePct = Math.round((fs.bavail / fs.blocks) * 1000) / 10;
    } catch (e: any) { errors.push(`statfs: ${e?.code ?? e}`); }

    const own = cur.procs.find(p => p.pid === c.hyperPid);
    const snap: types.telemetry.CollectorState = psOk || !lastGood
        ? {
            attemptAt: started, at: psOk ? cur.at : (lastGood?.at ?? 0), ok: errors.length === 0, errors,
            tookMs: Date.now() - started,
            hyper: { pid: c.hyperPid, osRss: own ? own.rss : null },
            sys: { diskFreePct, gpu },
            minute: minute ?? lastGood?.minute ?? null,
        }
        // ps failed: keep the last good figures, stamped with when they were read
        : { ...lastGood, attemptAt: started, ok: false, errors, tookMs: Date.now() - started };
    if (psOk) lastGood = snap;
    await writeSnapshot(c, snap);
    postMessage({ type: "snapshot", at: snap.at, ok: snap.ok, kicked });
}

/** Never two attempts at once: a tick during a slow one is skipped, a kick joins it. */
function tick(kicked = false) {
    if (busy) return busy;
    busy = attempt(kicked)
        .catch(e => { postMessage({ type: "snapshot", at: lastGood?.at ?? 0, ok: false, kicked, error: String(e?.message ?? e) }); })
        .finally(() => { busy = null; });
    return busy;
}

self.onmessage = (event: MessageEvent) => {
    const msg = event.data as any;
    if (msg?.type === "init") {
        cfg = msg.cfg as Cfg;
        if (timer) clearInterval(timer);
        void tick();
        timer = setInterval(() => void tick(), Math.max(1000, cfg.everyMs));
    } else if (msg?.type === "kick") {
        void tick(true);
    } else if (msg?.type === "powerlog") {
        let result: unknown;
        try { result = powerlog(null as any, null, { fromMs: msg.fromMs, toMs: msg.toMs, top: msg.top }); }
        catch (e: any) { result = { available: false, reason: String(e?.message ?? e) }; }
        postMessage({ type: "reply", id: msg.id, result });
    } else if (msg?.type === "stop") {
        if (timer) clearInterval(timer);
        timer = null;
        process.exit(0);
    }
};
