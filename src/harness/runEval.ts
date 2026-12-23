/** Shorter than the silence limit of a turn: longer code goes on as an ordinary background job that reports by itself. */
const WAIT_MS = 8 * 60_000;
const KILLED = "The code was stopped together with the turn. A Hyper function it had already called may still finish: check before repeating it.";

/**
 * Run the eval tool for a foreign agent in a process of its own, so that ending the turn really ends the code.
 *
 * Uses the background mode of the eval tool. Code the agent itself sent to the background (`background: true`) is an
 * ordinary job and survives the turn, as for any Hyper agent.
 * @param opts.agent Agent on whose behalf the code runs.
 * @param opts.args Arguments of the eval tool.
 * @param opts.signal Turn signal; aborting it kills the process.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent on whose behalf the code runs. */
        agent: types.agent.Agent;
        /** Arguments of the eval tool. */
        args: any;
        /** Turn signal; aborting it kills the process. */
        signal: AbortSignal;
    },
): Promise<{ output: string; isError: boolean }> {
    const { agent, args, signal } = opts;
    signal.throwIfAborted();
    if (args?.background === true) return await ctx.fns.tools.call({ name: "eval", args, agent });

    const asked = args?.background && typeof args.background === "object" ? args.background : {};
    // The job is found by this text: the eval tool does not return the id of a job it is still waiting for.
    const wake = `${asked.wake ? `${asked.wake}\n` : ""}This is the result of your eval call ${crypto.randomUUID().slice(0, 8)}, which outlasted its wait.`;
    const afterMs = Math.min(WAIT_MS, Number(asked.afterMs ?? WAIT_MS));
    let settled = false;
    let killing: Promise<void> | undefined;
    const kill = () => { killing = killJob(ctx, agent, wake, () => settled); };
    signal.addEventListener("abort", kill, { once: true });
    try {
        const r = await ctx.fns.tools.call({ name: "eval", args: { ...args, background: { afterMs, wake } }, agent });
        settled = true;
        if (!signal.aborted) return { output: r.output, isError: r.isError };
        await killing;
        return { output: `${r.output}\n${KILLED}`, isError: r.isError };
    } finally {
        settled = true;
        signal.removeEventListener("abort", kill);
    }
}

/** The turn may end while the job is still being started, so look until the call has settled. */
async function killJob(ctx: Context, agent: types.agent.Agent, wake: string, settled: () => boolean) {
    const own: Context = Object.assign(Object.create(ctx), { session: ctx.fns.session.forAgent({ agent }) });
    const until = Date.now() + 15_000;
    try {
        for (let last = false; ; last = settled()) {
            const jobs = await ctx.fns.procs.db.select({ sql: "SELECT id, status, spec FROM jobs WHERE agent_id = ? AND prompt = ?", params: [agent.id, wake] }) as any[];
            for (const job of jobs) {
                if (job.status === "running") await own.fns.jobs.cancel({ id: job.id });
                // Cancelled between the row and the start of the process: the process would still appear.
                else if (last && job.status === "cancelled") await ctx.fns.jobs.bashKill({ jobId: job.id, host: null, backend: job.spec?.backend, grace: 0 });
            }
            if (last || Date.now() > until) return;
            await Bun.sleep(200);
        }
    } catch (error: any) {
        ctx.fns.procs.log.warn({ event: "harness.eval.kill-failed", msg: String(error?.message ?? error), agentId: agent.id });
    }
}
