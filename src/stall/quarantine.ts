import { existsSync } from "node:fs";

/**
 * Hold the agents that were running code when the previous process froze and never recovered
 *
 * Call once at boot, after the database is up and before the agent worker starts (agent/$start does). Reads
 * stalls.ndjson: a stall.started of another process with no stall.ended means that process died stuck (killed by
 * a person or the supervisor). Every agent named among its tool or turn suspects is held instead of resumed: its
 * interrupted run is handed back idle with nothing queued, an active plan is paused (pauseReason "stall"), its
 * chat gets a stall_quarantine card and its owner a toast. Suspects are what was running, not proven culprits,
 * so nothing is cancelled: a message from the person or Continue resumes the agent. Each stall is handled once
 * (kv stall:quarantined:<pid>:<since>). Does nothing when stall.quarantine is off.
 * @param opts.file stalls.ndjson to read; defaults to this process's stall file.
 * @param opts.now Epoch ms for tests. @default Date.now()
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** stalls.ndjson to read; defaults to this process's stall file. */
        file?: string;
        /** Epoch ms for tests. @default Date.now() */
        now?: number;
    },
): Promise<{ stall: { pid: number; since: number; lastSeenAt: number } | null; held: string[] }> {
    const st = (ctx.state as any).stall as types.stall.State | undefined;
    if (st && st.config?.quarantine === false) return { stall: null, held: [] };
    const file = opts.file ?? st?.file ?? `${ctx.fns.procs.project.runtimeDir({})}/stalls/stalls.ndjson`;
    if (!existsSync(file)) return { stall: null, held: [] };
    const records: types.stall.StallRecord[] = [];
    for (const line of (await Bun.file(file).text()).split("\n")) {
        if (!line.trim()) continue;
        try { records.push(JSON.parse(line)); } catch { /* a line cut by the crash */ }
    }
    // The newest stall of another process; it is unfinished when no stall.ended with the same pid and since follows.
    let open: types.stall.StallRecord | null = null;
    let lastSeenAt = 0;
    for (const record of records) {
        if (record.pid === process.pid) continue;
        if (record.type === "stall.started") { open = record; lastSeenAt = Number(record.at); }
        else if (open && record.pid === open.pid && record.since === open.since) {
            if (record.type === "stall.ended") open = null;
            else lastSeenAt = Math.max(lastSeenAt, Number(record.at));
        }
    }
    if (!open) return { stall: null, held: [] };
    const stall = { pid: open.pid, since: Number(open.since), lastSeenAt };
    const key = `stall:quarantined:${open.pid}:${open.since}`;
    const claimed = await ctx.fns.procs.db.run({
        sql: "INSERT INTO kv(key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING",
        params: [key, String(opts.now ?? Date.now())],
    });
    if (!claimed.changes) return { stall, held: [] };

    const suspects = (open.suspects ?? []).filter(s => (s.kind === "tool" || s.kind === "turn") && s.agentId);
    const now = opts.now ?? Date.now();
    const minutes = Math.max(1, Math.round((Math.max(lastSeenAt, Number(open.at)) - Number(open.since)) / 60_000));
    const held: string[] = [];
    for (const agentId of [...new Set(suspects.map(s => String(s.agentId)))]) {
        const what = suspects.filter(s => s.agentId === agentId).map(s => s.label);
        const rows = await ctx.fns.procs.db.select({ sql: "SELECT id FROM agents WHERE id = ? AND archived_at IS NULL", params: [agentId] }) as any[];
        if (!rows.length) continue;
        // The dead process cannot finish this run: hand it back idle with nothing queued, so neither the stale-run
        // recovery nor the queue starts it again by itself.
        await ctx.fns.procs.db.run({
            sql: `UPDATE agents SET run_state = 'idle', run_token = NULL, run_started_at = NULL, run_heartbeat_at = NULL,
                    next_run_at = NULL, updated_at = ? WHERE id = ?`,
            params: [now, agentId],
        });
        await ctx.fns.session.mutateScratchpad({ id: agentId, mutate: (scratchpad: Record<string, any>, at: number) => {
            const plan = scratchpad.plan;
            const active = Array.isArray(plan?.tasks) ? plan.tasks.find((task: any) => task.status === "active") : null;
            if (!active || plan.pausedAt) return;
            if (active.activeSince) {
                active.elapsedMs = Math.max(0, Number(active.elapsedMs ?? 0)) + Math.max(0, at - Number(active.activeSince));
                active.activeSince = null;
            }
            plan.pausedAt = at;
            plan.pauseReason = "stall";
            plan.pauseNote = `Hyper was restarted while this agent ran ${what.join(", ")}`;
            plan.updatedAt = at;
        } });
        const live = (ctx.state as any).agent?.[agentId];
        if (live) {
            const fresh = await ctx.fns.session.load({ id: agentId }).catch(() => null);
            if (fresh?.scratchpad) live.scratchpad = fresh.scratchpad;
        }
        await ctx.fns.session.appendEvent({ id: agentId, event: {
            type: "stall_quarantine", since: stall.since, minutes, suspects: what,
            codeHash: suspects.find(s => s.agentId === agentId && s.codeHash)?.codeHash ?? null,
        } as any }).catch(() => null);
        await ctx.fns.ui.notify({ agentId, level: "warn", message: `Hyper was restarted after hanging ${minutes} min while this agent ran ${what.join(", ")}. It waits for you.` }).catch(() => null);
        held.push(agentId);
    }
    ctx.fns.procs.log.warn({ event: "stall.quarantine", msg: `previous process ${open.pid} died stuck; held ${held.length} agent(s)`, since: stall.since, held: held.join(",") });
    return { stall, held };
}
