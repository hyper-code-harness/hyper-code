/**
 * Drop idle agents from the in-memory agent cache (ctx.state.agent); the database keeps everything.
 *
 * Use to bound the server's memory: every agent ever opened or run keeps its full transcript and event trace
 * in ctx.state.agent until a restart, and agents with images in their transcripts hold hundreds of MB each.
 * An evicted agent is read back from the database by session.load on its next use (worker claim, chat render,
 * message delivery). Idleness is the time since the agent's last stored message, so background UI polls, bulk row
 * updates and system events (a mass park or unpark) do not keep an agent in memory. An agent is kept when it is
 * running, queued, streaming, has a tool call in flight, has live subscribers or waiters, or holds a scratchpad
 * that differs from the stored one. The check and the removal happen with no await in between, after
 * re-confirming the cached object, its transcript length and its local activity flags. Dry run by default.
 * @param opts.dryRun Report what would be evicted without removing anything. @default true
 * @param opts.maxIdleMs Minimum time since the agent's last stored message, in milliseconds. @default 900000 @minimum 60000
 * @param opts.limit Maximum number of agents to evict in this call, largest first. @default 1000 @minimum 1
 * @param opts.maxBytes Estimated transcript bytes the cache may keep: above it, idle agents past graceMs are dropped least recently used first even before maxIdleMs.
 * @param opts.graceMs No agent whose live object was handed out (agent.getLive) more recently than this is dropped. @default 60000 @minimum 1000
 * @param opts.ids Only consider these agent ids.
 * @param opts.now Current time in epoch milliseconds, for tests.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Report what would be evicted without removing anything. @default true */
        dryRun?: boolean;
        /** Minimum time since the agent's last stored message, in milliseconds. @default 900000 @minimum 60000 */
        maxIdleMs?: number;
        /** Maximum number of agents to evict in this call, largest first. @default 1000 @minimum 1 */
        limit?: number;
        /** Estimated transcript bytes the cache may keep: above it, idle agents past graceMs are dropped least recently used first even before maxIdleMs. */
        maxBytes?: number;
        /** No agent whose live object was handed out (agent.getLive) more recently than this is dropped. @default 60000 @minimum 1000 */
        graceMs?: number;
        /** Only consider these agent ids. */
        ids?: string[];
        /** Current time in epoch milliseconds, for tests. */
        now?: number;
    },
): Promise<{
    dryRun: boolean;
    cached: number;
    estBytesCached: number;
    evicted: Array<{ id: string; idleMs: number; estBytes: number }>;
    skipped: Record<string, number>;
}> {
    const dryRun = opts.dryRun !== false;
    const now = opts.now ?? Date.now();
    const maxIdleMs = Math.max(60_000, Number(opts.maxIdleMs ?? 15 * 60_000));
    const limit = Math.max(1, Number(opts.limit ?? 1000));
    const graceMs = Math.max(1000, Number(opts.graceMs ?? 60_000));
    const maxBytes = opts.maxBytes == null ? Infinity : Math.max(0, Number(opts.maxBytes));
    // Kept by agent.getLive: access generation, last hand-out and last real use per agent.
    const live = (((ctx.state as any).session ??= {}).live ??= { loading: new Map(), gen: new Map(), touchedAt: new Map(), handedAt: new Map() });
    live.handedAt ??= new Map();
    const cache: Record<string, any> = ((ctx.state as any).agent ??= {});
    const toolRuns: Map<string, any> = (ctx.state as any).toolRuns ?? new Map();
    const busyByTool = new Set<string>();
    for (const run of toolRuns.values()) if (run?.agentId) busyByTool.add(String(run.agentId));

    const skipped: Record<string, number> = {};
    const skip = (reason: string) => { skipped[reason] = (skipped[reason] ?? 0) + 1; };
    const localBusy = (a: any): string | null => {
        if (!a) return "gone";
        if (a.isStreaming) return "streaming";
        if (a.abortController) return "running-locally";
        if (a.samplingAbortController) return "sampling";
        if (a.drainPromise) return "draining";
        if (live.loading.has(String(a.id))) return "loading";
        if (a.subscribers?.size) return "subscribers";
        if (a.waiters?.length) return "waiters";
        if (busyByTool.has(String(a.id))) return "tool-in-flight";
        return null;
    };

    let estBytesCached = 0;
    const sizes = new Map<string, number>();
    for (const [id, a] of Object.entries(cache)) {
        const size = estimate(a);
        sizes.set(id, size);
        estBytesCached += size;
    }

    const wanted = opts.ids ? opts.ids.filter((id) => id in cache) : Object.keys(cache);
    if (!wanted.length) return { dryRun, cached: Object.keys(cache).length, estBytesCached, evicted: [], skipped };
    const rows = (await ctx.fns.procs.db.select({
        sql: `SELECT id, run_state, run_token, next_run_at, archived_at, scratchpad,
                     GREATEST(COALESCE((SELECT m.ts FROM messages m WHERE m.agent_id = a.id ORDER BY m.idx DESC LIMIT 1), 0),
                              COALESCE(a.created_at, 0)) AS active_at,
                     EXISTS (SELECT 1 FROM agents c WHERE c.parent_id = a.id AND c.archived_at IS NULL AND c.run_state <> 'idle') AS child_running
                FROM agents a WHERE id = ANY(?::text[])`,
        params: [wanted],
    })) as any[];
    const byId = new Map(rows.map((r) => [String(r.id), r]));

    // Eligible = nothing holds it and nobody used it lately; the idle window or, above maxBytes, LRU decides.
    const eligible: Array<{ id: string; idleMs: number; estBytes: number }> = [];
    for (const id of wanted) {
        const a = cache[id];
        const row = byId.get(id);
        if (!row) { skip("no-db-row"); continue; }
        const busy = localBusy(a);
        if (busy) { skip(busy); continue; }
        if (String(row.run_state ?? "idle") !== "idle" || row.run_token) { skip("db-running"); continue; }
        if (row.next_run_at != null) { skip("db-queued"); continue; }
        if (row.child_running) { skip("child-running"); continue; }
        if (now - Number(live.handedAt.get(id) ?? 0) < graceMs) { skip("in-use"); continue; }
        const lastUse = Math.max(Number(row.active_at ?? 0), Number(live.touchedAt.get(id) ?? 0));
        const idleMs = now - lastUse;
        if (!(idleMs >= graceMs)) { skip("recent"); continue; }
        if (!sameJson(a.scratchpad ?? {}, parseJson(row.scratchpad) ?? {})) { skip("scratchpad-unsaved"); continue; }
        eligible.push({ id, idleMs, estBytes: sizes.get(id) ?? 0 });
    }
    const evicted: Array<{ id: string; idleMs: number; estBytes: number }> = [];
    let kept = estBytesCached;
    // Past the idle window: largest first, the biggest win per agent.
    for (const e of eligible.filter((x) => x.idleMs >= maxIdleMs).sort((x, y) => y.estBytes - x.estBytes)) {
        if (evicted.length >= limit) break;
        evicted.push(e); kept -= e.estBytes;
    }
    // Still above the byte budget: least recently used first among the rest.
    for (const e of eligible.filter((x) => x.idleMs < maxIdleMs).sort((x, y) => y.idleMs - x.idleMs)) {
        if (kept <= maxBytes || evicted.length >= limit) break;
        evicted.push(e); kept -= e.estBytes;
    }
    for (const e of eligible) if (!evicted.includes(e)) skip(e.idleMs >= maxIdleMs ? "limit" : "recent");

    if (dryRun || !evicted.length) return { dryRun, cached: Object.keys(cache).length, estBytesCached, evicted, skipped };

    // Second look right before removal: the rows above are a snapshot taken across an await. Re-read the
    // database state, then confirm and delete synchronously, so a claim or a new message cannot slip between.
    const snapshot = new Map(evicted.map((e) => [e.id, { obj: cache[e.id], gen: live.gen.get(e.id) ?? 0, msgs: cache[e.id]?.messages, evs: cache[e.id]?.events }]));
    const fresh = (await ctx.fns.procs.db.select({
        sql: `SELECT id, run_state, run_token, next_run_at,
                     GREATEST(COALESCE((SELECT m.ts FROM messages m WHERE m.agent_id = a.id ORDER BY m.idx DESC LIMIT 1), 0),
                              COALESCE(a.created_at, 0)) AS active_at FROM agents a WHERE id = ANY(?::text[])`,
        params: [evicted.map((e) => e.id)],
    })) as any[];
    const freshById = new Map(fresh.map((r) => [String(r.id), r]));
    const done: typeof evicted = [];
    for (const busyRun of ((ctx.state as any).toolRuns ?? new Map()).values()) if (busyRun?.agentId) busyByTool.add(String(busyRun.agentId));
    for (const e of evicted) {
        const snap = snapshot.get(e.id)!;
        const now2 = cache[e.id];
        const r = freshById.get(e.id);
        if (now2 !== snap.obj) { skip("replaced-during-check"); continue; }
        // Someone took a reference (agent.getLive) or synced the transcript while we awaited the database.
        if ((live.gen.get(e.id) ?? 0) !== snap.gen) { skip("used-during-check"); continue; }
        if (now2?.messages !== snap.msgs || now2?.events !== snap.evs) { skip("changed-during-check"); continue; }
        const busy = localBusy(now2);
        if (busy) { skip(busy); continue; }
        if (!r || String(r.run_state ?? "idle") !== "idle" || r.run_token || r.next_run_at != null) { skip("db-changed-during-check"); continue; }
        if (Number(r.active_at ?? 0) > now - graceMs) { skip("db-changed-during-check"); continue; }
        delete cache[e.id];
        live.touchedAt.delete(e.id);
        done.push(e);
    }
    if (done.length) {
        ctx.fns.procs.log.info({
            event: "agent.cache.evicted",
            msg: `${done.length} idle agent(s) dropped from memory`,
            count: done.length,
            estBytes: done.reduce((s, e) => s + e.estBytes, 0),
            ids: done.map((e) => e.id).join(","),
        });
    }
    return { dryRun, cached: Object.keys(cache).length, estBytesCached, evicted: done, skipped };
}

// Rough size of the transcript and trace an agent holds: string lengths only, no serialization.
function estimate(a: any): number {
    let n = 0;
    for (const m of a?.messages ?? []) n += strings(m, 3);
    for (const e of a?.events ?? []) n += strings(e, 3);
    return n;
}

function strings(v: any, depth: number): number {
    if (typeof v === "string") return v.length;
    if (!v || typeof v !== "object" || depth <= 0) return 0;
    let n = 0;
    if (Array.isArray(v)) { for (const x of v) n += strings(x, depth - 1); return n; }
    for (const k in v) n += strings(v[k], depth - 1);
    return n;
}

function parseJson(raw: any): any {
    if (raw == null) return null;
    if (typeof raw !== "string") return raw;
    try { return JSON.parse(raw); } catch { return null; }
}

// Key-order-insensitive equality: jsonb reorders object keys.
function sameJson(x: any, y: any): boolean {
    if (x === y) return true;
    if (typeof x !== typeof y || x === null || y === null || typeof x !== "object") {
        return typeof x === "number" && typeof y === "number" ? Object.is(x, y) || x === y : x === y;
    }
    if (Array.isArray(x) !== Array.isArray(y)) return false;
    if (Array.isArray(x)) return x.length === y.length && x.every((v: any, i: number) => sameJson(v, y[i]));
    const kx = Object.keys(x).filter((k) => x[k] !== undefined);
    const ky = Object.keys(y).filter((k) => y[k] !== undefined);
    if (kx.length !== ky.length) return false;
    return kx.every((k) => Object.prototype.hasOwnProperty.call(y, k) && sameJson(x[k], y[k]));
}
