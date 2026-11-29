type Model = Parameters<Context["fns"]["jobs"]["badgeDraw"]>[0];
type Opts = {
    /** Agent (chat) whose jobs are counted. */
    agentId: string;
    /** Return the model instead of drawing it — a test reads the words, not the HTML (docs/draw-functions.md). @default false */
    onlyModel?: boolean;
};

/**
 * Draws the chat input's background-jobs badge: an icon with the number of the chat's background commands running.
 *
 * The main function of the pair (docs/draw-functions.md): checks who may see the chat, counts its running bash/eval
 * jobs and returns jobs.badgeDraw of that model; with `onlyModel: true` it returns the model itself. Shown in the
 * chat input before the context ring while at least one job of the chat runs (also after the agent's turn has
 * ended); nothing is drawn (the model is null) otherwise. A click opens jobs.popup with the list, the logs and
 * Stop. Re-fetched by its live region (GET /jobs/:id/badge) when a job starts or ends.
 * @param opts.agentId Agent (chat) whose jobs are counted.
 * @param opts.onlyModel Return the model instead of drawing it. @default false
 */
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel: true }): Promise<Model | null>;
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel?: false }): Promise<string>;
export default async function (ctx: Context, _session: Session | null, opts: Opts): Promise<string | Model | null> {
    const model = await read();
    return opts.onlyModel ? model : model ? ctx.fns.jobs.badgeDraw(model) : "";

    async function read(): Promise<Model | null> {
        const agentId = String(opts.agentId ?? "");
        if (!agentId || !(await ctx.fns.jobs.canSee({ agentId }))) return null;
        const rows = await ctx.fns.procs.db.select({
            sql: "SELECT count(*)::int AS n, min(started_at) AS since FROM jobs WHERE agent_id = ? AND kind = 'exec' AND status = 'running'",
            params: [agentId],
        }) as Array<{ n: number; since: number | null }>;
        const n = Number(rows[0]?.n ?? 0);
        if (!n) return null;
        return { agentId, count: n, label: `${n} job${n === 1 ? "" : "s"} running in the background — click to see or stop` };
    }
}
