/**
 * Act on one stall record from the watcher thread: remember it and stop a tool that keeps holding the process
 *
 * Runs on the main thread, so it only runs once the stall is over. Keeps the last 50 records for stall.current.
 * On stall.ended, when exactly one eval call was running at the start of the stall, that run gets the stall's
 * duration added to its hold; once the hold passes abortSuspectAfterMs it is stopped once with tools.abortRun (its
 * code then fails at its next ctx.fns call) and its chat gets a card saying why. Suspects are what was running,
 * not proven culprits: other tools wait on other processes and are never stopped, two evals stop none.
 * @param opts.record One line the watcher wrote to stalls.ndjson.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** One line the watcher wrote to stalls.ndjson. */
        record: types.stall.StallRecord;
    },
): Promise<{ stopped: string[] }> {
    const st = (ctx.state as any).stall as types.stall.State | undefined;
    const record = opts.record;
    const stopped: string[] = [];
    if (!st || !record?.type) return { stopped };
    st.recent.push(record);
    if (st.recent.length > 50) st.recent.splice(0, st.recent.length - 50);
    if (record.type === "stall.started") {
        st.open = record;
        ctx.fns.procs.log.warn({ event: "stall.started", msg: `main thread stopped answering ${record.durationMs ?? 0} ms ago`,
            since: record.since, suspects: (record.suspects ?? []).map(s => `${s.kind}:${s.label}`).join(", ") });
        return { stopped };
    }
    if (record.type !== "stall.ended") return { stopped };
    const started = st.open && st.open.since === record.since ? st.open : null;
    st.open = null;
    const durationMs = Number(record.durationMs ?? 0);
    ctx.fns.procs.log.warn({ event: "stall.ended", msg: `main thread did not answer for ${durationMs} ms`, since: record.since, durationMs });
    // Only in-process code can hold the main thread: an eval. Other tools (bash, grep, read) wait on another
    // process and are just running at the same time. With two evals running the culprit is unknown: stop none.
    const evals = (started?.suspects ?? []).filter(s => s.kind === "tool" && s.label === "eval" && s.runId);
    if (evals.length > 1) ctx.fns.procs.log.warn({ event: "stall.ambiguous", msg: `${evals.length} evals were running; none stopped`, since: record.since });
    for (const suspect of evals.length === 1 ? evals : []) {
        const runId = suspect.runId!;
        const hold = (st.holds.get(runId) ?? 0) + durationMs;
        st.holds.set(runId, hold);
        if (hold < st.config.abortSuspectAfterMs || st.aborted.has(runId)) continue;
        const run = ctx.fns.tools.abortRun({ id: runId }) as any;
        if (!run) continue;
        st.aborted.add(runId);
        stopped.push(runId);
        const seconds = Math.round(hold / 1000);
        ctx.fns.procs.log.warn({ event: "stall.tool-stopped", msg: `${suspect.label} held the process ${seconds} s`, agentId: suspect.agentId, runId });
        if (suspect.agentId) {
            await ctx.fns.session.appendEvent({ id: suspect.agentId, event: { type: "stall_stopped", tool: suspect.label, runId, heldMs: hold, codeHash: suspect.codeHash ?? null } as any })
                .catch(() => null);
            await ctx.fns.ui.notify({ agentId: suspect.agentId, level: "warn", message: `Stopped ${suspect.label}: it held Hyper for ${seconds} s` }).catch(() => null);
        }
    }
    if (st.holds.size > 500) for (const key of [...st.holds.keys()].slice(0, st.holds.size - 500)) st.holds.delete(key);
    return { stopped };
}
