// Changing the model of a LIVE agent — previously impossible: the model was
// fixed at creation, so an exhausted subscription left the only choice of
// waiting. This is the manual half of the parking story: switch model, or
// switch to another credential of the same provider, and continue now.
/** Switches a running agent to another model or credential account. */
/**
 * Point an existing agent at a different model, provider or credential account.
 *
 * Validates the target through llm.resolveEndpoint (unknown provider or a
 * missing key fails here rather than on the next request), records a visible
 * transcript event, and lifts a usage-limit parking so the interrupted work
 * resumes immediately on the new model. Waiting work of an idle agent runs now:
 * an automatic retry scheduled for later is pulled to now, and messages left
 * unanswered by a failed turn are retried. Work the person discarded with Stop
 * (no error, no schedule) stays discarded.
 *
 * @param opts.id Agent whose model changes.
 * @param opts.model Target model as "provider[/account]:modelId".
 * @param opts.claudeAccount Explicit managed Claude account to make current for all local chats and incoming relay requests; model is stored without the account.
 * @param opts.scope Apply to this agent only, or to every agent sharing its parked credential (for a model-scoped Claude pool limit: every Claude agent on that model).
 * @param opts.now Current time in ms, for testing.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent identifier. */
        id: string;
        /** Target model string, e.g. "kimi-coding:k3" or "codex/personal:gpt-5.6-sol". */
        model: string;
        /** Explicit managed Claude account to use as the shared current subscription; requires the Claude pool and a Claude subscription model. */
        claudeAccount?: string;
        /** "agent" changes one agent; "provider" changes every agent parked on the same credential, or on the same model when the Claude pool limit was model-scoped. @default "agent" */
        scope?: "agent" | "provider";
        /** Current timestamp in ms; defaults to Date.now(). */
        now?: number;
    },
): Promise<{ changed: string[]; model: string; from: string | null }> {
    let model = String(opts.model ?? "").trim();
    const now = opts.now ?? Date.now();
    if (!model) throw new Error("setModel: model is required");

    const row = ((await ctx.fns.procs.db.select({
        sql: "SELECT id, model, scratchpad FROM agents WHERE id = ? AND archived_at IS NULL",
        params: [opts.id],
    })) as any[])[0];
    if (!row) throw new Error(`setModel: agent not found: ${opts.id}`);
    const from = row.model ? String(row.model) : null;
    const claude = /^(?:claude-code|anthropic-oauth)(?:\/[^:]+)?:(.+)$/.exec(model);
    if (opts.claudeAccount) {
        if (!claude) throw new Error("A Claude subscription model is required to select a shared Claude account");
        await ctx.fns.llm.claudePoolSelect({ preferredAccount: opts.claudeAccount });
    }
    // Fail here, loudly, instead of on the agent's next turn. A harness agent (agy) keeps its own sign-in: no key here.
    const endpoint = await ctx.fns.llm.resolveEndpoint({ model });
    if (!endpoint.apiKey && endpoint.kind !== "local" && endpoint.api !== "harness" && endpoint.provider !== "claude-code" && endpoint.provider !== "anthropic-oauth") {
        // Subscriptions signed in through Hyper's own OAuth have no key at this point by design: the stream
        // decrypts and refreshes the token right before the request. For them a stored sign-in is the credential.
        const oauth = OAUTH_STORE[endpoint.provider];
        const signedIn = oauth ? ((await ctx.fns.procs.db.select({
            sql: "SELECT 1 FROM oauth_credentials WHERE provider = ? AND (account = ? OR ? = 'default') LIMIT 1",
            params: [oauth, endpoint.account, endpoint.account],
        })) as any[]).length > 0 : false;
        if (!signedIn) throw new Error(`setModel: no credential for ${endpoint.provider}/${endpoint.account} — add a key or log in first`);
    }
    if (claude && (await ctx.fns.llm.claudePoolSelect({})).enabled) model = `claude-code:${claude[1]}`;

    let targets = [String(row.id)];
    if (opts.scope === "provider") {
        // "Move everyone off the credential that ran out" — the common case when
        // a whole group of agents was parked by one exhausted plan.
        let parked: any = null;
        try { parked = JSON.parse(String(row.scratchpad ?? "{}"))?.parked ?? null; } catch { parked = null; }
        if (parked?.provider) {
            const rows = (await ctx.fns.procs.db.select({
                sql: "SELECT id, model FROM agents WHERE archived_at IS NULL AND model IS NOT NULL",
                params: [],
            })) as any[];
            targets = rows
                .filter((r) => {
                    const parsed = splitModel(String(r.model ?? ""));
                    // A model-scoped pool limit moves only the agents on that model.
                    if (parked.provider === "claude-pool") return (parsed.provider === "claude-code" || parsed.provider === "anthropic-oauth")
                        && (!parked.limitModel || parsed.model === parked.limitModel);
                    return parsed.provider === parked.provider && parsed.account === (parked.account ?? "default");
                })
                .map((r) => String(r.id));
            if (!targets.includes(String(row.id))) targets.push(String(row.id));
        }
    }

    const changed: string[] = [];
    for (const id of targets) {
        const before = ((await ctx.fns.procs.db.select({ sql: "SELECT model, last_error FROM agents WHERE id = ?", params: [id] })) as any[])[0];
        const failed = before?.last_error != null;
        const previous = before?.model ? String(before.model) : null;
        const live = (ctx.state as any).agent?.[id];
        // The live object is what the next turn reads. A row edited behind the
        // process (SQL, migration) can already say the new model while the agent
        // in memory still runs the old one — that drift is exactly a switch.
        if (previous === model && (!live || live.model === model)) {
            if (opts.claudeAccount) {
                await ctx.fns.agent.unpark({ id, reason: "model-switch", now });
                await ctx.fns.session.appendEvent({ id, event: { type: "model_changed", from: model, to: model, account: opts.claudeAccount } });
                await resumeWaiting(ctx, id, now, failed);
                ctx.fns.events.refreshAgentMeta({ agentId: id, section: "wake", reason: "account-changed" });
                changed.push(id);
            }
            continue;
        }
        // The last error belonged to the old model; leaving it makes the status
        // bar keep shouting about a credential the agent no longer uses.
        await ctx.fns.procs.db.run({
            sql: "UPDATE agents SET model = ?, last_error = NULL, updated_at = ? WHERE id = ? AND archived_at IS NULL",
            params: [model, now, id],
        });
        const liveBefore = live?.model ?? previous;
        if (live) live.model = model;
        await ctx.fns.session.appendEvent({ id, event: { type: "model_changed", from: liveBefore, to: model } }).catch(() => undefined);
        // A new model means a new quota. If lifting the parking fails, roll the
        // model back and fail the operation — returning success with a new
        // model but an old wake/park mark strands the unanswered work.
        try {
            await ctx.fns.agent.unpark({ id, reason: "model-switch", now });
        } catch (error) {
            await ctx.fns.procs.db.run({
                sql: "UPDATE agents SET model = ?, updated_at = ? WHERE id = ? AND archived_at IS NULL",
                params: [previous, Date.now(), id],
            }).catch(() => undefined);
            if (live) live.model = previous;
            throw error;
        }
        await resumeWaiting(ctx, id, now, failed);
        ctx.fns.events.refreshAgentMeta({ agentId: id, section: "wake", reason: "model-changed" });
        changed.push(id);
        // A checkpoint the new model cannot read falls back to the full
        // transcript (compaction.portable); re-compact for the new window now
        // rather than overflowing on the next turn. Background, best effort.
        const switched = live ?? await ctx.fns.session.load({ id }).catch(() => null);
        if (switched) void ctx.fns.agent.autoCompactIfNeeded({ agent: switched }).catch(() => undefined);
    }
    if (changed.length) { try { ctx.fns.events.emitAgentsChanged({}); } catch {} }

    return { changed, model, from };
}

// A switch is the person saying "continue on this model now". Without this an
// idle agent kept its old schedule: a provider Retry-After of several days became
// a silent queue date, and Stop + switch still waited for it (cfux, HYPE-3, 2026-12).
// Only waiting work moves: a later schedule, or unanswered messages of a failed
// turn. A running agent, and work discarded with Stop, are left alone.
async function resumeWaiting(ctx: Context, id: string, now: number, failed: boolean): Promise<void> {
    const unanswered = failed
        ? ` OR (a.next_run_at IS NULL AND (SELECT COALESCE(MAX(m.idx), -1) FROM messages m
                 WHERE m.agent_id = a.id AND m.role = 'user' AND m.excluded_from_cursor = 0) > a.last_processed_msg_idx)`
        : "";
    const resumed = await ctx.fns.procs.db.run({
        sql: `UPDATE agents a SET next_run_at = ?, updated_at = ?
               WHERE a.id = ? AND a.archived_at IS NULL AND a.run_state = 'idle' AND a.run_token IS NULL
                 AND (a.next_run_at > ?${unanswered})`,
        params: [now, now, id, now],
    });
    if (resumed.changes) { try { ctx.fns.agent.wakeWorker({}); } catch {} }
}

function splitModel(model: string): { provider: string; account: string; model: string } {
    const m = /^([a-z][\w\-]*)(?:\/([\w\-.]+))?:(.*)$/.exec(model);
    return { provider: m ? m[1]! : "lmstudio", account: m?.[2] ?? "default", model: m ? m[3]! : model };
}

/** Providers whose token lives in oauth_credentials and is fetched lazily by their stream: provider → stored provider name. */
const OAUTH_STORE: Record<string, string> = { "google-ultra": "google-ultra", xai: "xai-oauth" };
