// Parking: what to do when a subscription window is spent.
//
// The quota belongs to a credential, not to an agent — when one agent hits it,
// every other agent on the same provider+account is already out of quota too.
// Discovering that one failure at a time costs a wasted request and a red toast
// per agent, so the first failure parks every agent of the group that has work
// in hand (a queued or running turn). Idle agents are left alone: a wake-up
// would start them at the reset with nothing to continue. A repeat failure
// until the same reset changes nothing but the caller's pending run.
//
// Parked is deliberately NOT an error state: nothing is broken, and there is
// nothing for the user to fix. The agent keeps its unread messages (the run
// cursor never advanced), gets a wake-up at the reset moment, and continues on
// its own: the wake-up is a jobs row (runner at, spec.park); jobs.tickSchedule
// delivers it and clears the mark. The person's own wakes are separate jobs and
// are held back while the agent is parked, so nothing is overwritten.
/** Parks every agent sharing an exhausted subscription until its quota resets. */
/**
 * Park all agents that share an exhausted subscription credential.
 *
 * Marks each agent with a queued or running turn as parked (plus the caller), schedules a durable wake-up at the reset moment
 * with per-agent jitter, clears the pending run and emits one toast for the
 * whole group. Call it from the worker loop when llm.classifyError returns
 * kind "usage_limit". A synthetic "claude-pool" failure parks every local
 * claude-code and anthropic-oauth account, without recording synthetic usage;
 * when it names a model (that model's own cap, the accounts still have quota)
 * only the Claude agents on that model are parked. The agent whose call hit
 * the limit is always parked.
 *
 * @param opts.info Failure classification produced by llm.classifyError.
 * @param opts.originAgentId Agent whose request hit the limit; always parked, and the toast goes to it.
 * @param opts.fallbackMs Parking duration when the provider gives no reset time.
 * @param opts.now Current time in ms, for testing.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Classified failure; must have kind "usage_limit". */
        info: types.llm.FailureInfo;
        /** Id of the agent whose call hit the limit; always parked, and the toast goes to it. */
        originAgentId?: string;
        /** How long to park when resetsAt is unknown, ms. @default 3600000 @minimum 60000 */
        fallbackMs?: number;
        /** Current timestamp in ms; defaults to Date.now(). */
        now?: number;
    },
): Promise<{ provider: string; account: string; resetsAt: number; parked: string[] }> {
    const { info } = opts;
    if (info.kind !== "usage_limit") throw new Error(`parkOnUsageLimit: expected kind "usage_limit", got "${info.kind}"`);
    const now = opts.now ?? Date.now();
    const fallbackMs = Math.max(60_000, Number(opts.fallbackMs ?? 3_600_000));
    // A reset moment already in the past would refuse to schedule; treat it as
    // "soon" rather than failing to park at all.
    const resetsAt = info.resetsAt && info.resetsAt > now + 30_000 ? info.resetsAt : now + fallbackMs;

    const rows = (await ctx.fns.procs.db.select({
        // Only agents with work in hand: an idle agent has nothing to interrupt,
        // and a wake-up would hand it "continue the interrupted work" for no
        // reason (2026-12-15: 1700 idle agents woke at the reset and burned the
        // new window in an hour). An idle agent that gets a message later hits
        // the limit itself and is parked then.
        sql: `SELECT id, model, (scratchpad::jsonb->'parked'->>'resetsAt')::bigint AS "parkedResetsAt"
                FROM agents
               WHERE archived_at IS NULL AND model IS NOT NULL
                 AND (next_run_at IS NOT NULL OR run_state = 'running' OR id = ?)`,
        params: [opts.originAgentId ?? ""],
    })) as any[];

    // A model's own cap (Fable weekly limit, 2026-12) leaves every other model of the pool running.
    const limitModel = info.provider === "claude-pool" && info.model ? info.model : null;
    const targets = rows.filter((row) => {
        // The worker neither retries nor reports a usage_limit: an agent that hit
        // the limit but fell outside the group would stall without a trace.
        if (opts.originAgentId && String(row.id) === opts.originAgentId) return true;
        const parsed = splitModel(String(row.model ?? ""));
        return info.provider === "claude-pool"
            ? (parsed.provider === "claude-code" || parsed.provider === "anthropic-oauth") && (!limitModel || parsed.model === limitModel)
            : parsed.provider === info.provider && parsed.account === info.account;
    });

    const reason = `${info.provider}${limitModel ? ` ${limitModel}` : ""} usage limit resets — continue the interrupted work`;
    const parked: string[] = [];

    for (const row of targets) {
        const id = String(row.id);
        // Already parked until the same reset: a repeat 429 (an agent woken by a
        // message while its group waits) must not re-park the whole group — on
        // 2026-12-15 that rewrote 1700 agents every few seconds. The caller only
        // loses its pending run; its wake-up stays.
        if (row.parkedResetsAt != null && Number(row.parkedResetsAt) === resetsAt) {
            if (id === opts.originAgentId) {
                await ctx.fns.procs.db.run({
                    sql: "UPDATE agents SET next_run_at = NULL, last_error = NULL, updated_at = ? WHERE id = ? AND archived_at IS NULL",
                    params: [now, id],
                });
            }
            continue;
        }
        // Jitter: without it every agent of the group wakes in the same second
        // and hits the API simultaneously. A minute of slack also absorbs clock
        // skew and an imprecise resets_at.
        const at = resetsAt + 60_000 + (hash(id) % 240_000);
        try {
            const wake = await ctx.fns.jobs.schedule({ agentId: id, runner: "at", prompt: reason, nextAt: at, spec: { park: true } });
            const updated = await ctx.fns.session.mutateScratchpad({
                id,
                mutate: (scratchpad: Record<string, any>) => {
                    const replaced = scratchpad.parked?.wakeJobId ?? null;
                    scratchpad.parked = {
                        reason: "usage_limit",
                        provider: info.provider,
                        account: info.account,
                        model: String(row.model ?? ""),
                        planType: info.planType ?? null,
                        resetsAt,
                        wakeAt: at,
                        wakeJobId: wake.id,
                        parkedAt: now,
                        message: info.message,
                        ...(limitModel ? { limitModel } : {}),
                    };
                    return replaced;
                },
            });
            // A repeat 429 replaces the earlier parking wake-up instead of adding a second one.
            if (updated.result) await ctx.fns.jobs.cancel({ id: String(updated.result) });
            // Parking replaces the pending run and clears the error: this is a
            // wait, not a failure, and "send a message to retry" is bad advice.
            await ctx.fns.procs.db.run({
                sql: "UPDATE agents SET next_run_at = NULL, last_error = NULL, updated_at = ? WHERE id = ? AND archived_at IS NULL",
                params: [now, id],
            });
            const live = (ctx.state as any).agent?.[id];
            if (live) live.scratchpad = updated.scratchpad;
            await ctx.fns.session.appendEvent({
                id,
                event: {
                    type: "parked",
                    reason: "usage_limit",
                    provider: info.provider,
                    account: info.account,
                    planType: info.planType ?? null,
                    resetsAt,
                    wakeAt: at,
                    message: info.message,
                    ...(limitModel ? { limitModel } : {}),
                },
            });
            ctx.fns.events.refreshAgentMeta({ agentId: id, section: "wake", reason: "parked" });
            parked.push(id);
        } catch (error: any) {
            console.error(`parkOnUsageLimit: could not park ${id}:`, error?.message ?? error);
        }
    }

    // ONE toast for the group. Fourteen identical toasts is how the current
    // behaviour turns a single exhausted plan into noise.
    if (parked.length) {
        await ctx.fns.ui.notify({
            agentId: opts.originAgentId,
            level: "warn",
            message: `${info.provider}${info.account === "default" ? "" : `/${info.account}`}${limitModel ? ` · ${limitModel}` : ""}: limit reached — ${parked.length} agent(s) parked`,
            body: `${info.message}\nAgents will resume automatically: ${parked.join(", ")}`,
        }).catch(() => {});
    }

    // The quota indicator must show the wall too, not only the approach to it.
    if (info.provider !== "claude-pool") await ctx.fns.llm.recordUsage({
        provider: info.provider,
        account: info.account,
        spent: true,
        resetsAt,
        planType: info.planType ?? null,
        now,
    }).catch(() => undefined);

    return { provider: info.provider, account: info.account, resetsAt, parked };
}

// "codex/personal:gpt-5.6-sol" → provider codex, account personal, model gpt-5.6-sol.
function splitModel(model: string): { provider: string; account: string; model: string } {
    const m = /^([a-z][\w\-]*)(?:\/([\w\-.]+))?:(.*)$/.exec(model);
    return { provider: m ? m[1]! : "lmstudio", account: m?.[2] ?? "default", model: m ? m[3]! : model };
}

function hash(text: string): number {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return Math.abs(h);
}
