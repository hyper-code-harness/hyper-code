type Model = Parameters<Context["fns"]["jobs"]["popupDraw"]>[0];
type Opts = {
    /** Agent (chat) whose jobs are shown. */
    agentId: string;
    /** Show this job with its full log instead of the list. */
    id?: string;
    /** Cancel this running job first, then show the list. */
    stop?: string;
    /** Return the model instead of drawing it — a test reads the words, not the HTML (docs/draw-functions.md). @default false */
    onlyModel?: boolean;
};

/**
 * Opens the background jobs of a chat in the app popup: running ones with a live clock, the tail of their log and
 * Stop, then the recent finished ones with their exit code; `id` shows one job with its full log.
 *
 * Opened by the jobs badge next to the chat's Stop button. Only bash/eval jobs (kind exec) are listed; wake-ups,
 * crons and watches are not. Stop cancels the job without messaging the agent. Refused for a chat the signed-in
 * person may not see (jobs.canSee).
 *
 * The main function of the pair (docs/draw-functions.md): it answers jobs.popupDraw of the model — the list, or one
 * job — as the popup's HTML; with `onlyModel: true` it returns the model itself, after stopping the job when asked.
 * @param opts.agentId Agent (chat) whose jobs are shown.
 * @param opts.id Show this job with its full log instead of the list.
 * @param opts.stop Cancel this running job first, then show the list.
 * @param opts.onlyModel Return the model instead of drawing it. @default false
 */
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel: true }): Promise<Model>;
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel?: false }): Promise<Response>;
export default async function (ctx: Context, _session: Session | null, opts: Opts): Promise<Response | Model> {
    const model = await read();
    return opts.onlyModel ? model : new Response(ctx.fns.jobs.popupDraw(model), { headers: { "content-type": "text/html; charset=utf-8" } });

    async function read(): Promise<Model> {
        const agentId = String(opts.agentId ?? "");
        if (!agentId || !(await ctx.fns.jobs.canSee({ agentId }))) return { agentId, title: "Background jobs", problem: "Not your chat." };

        const mine = async (id: string) => {
            const job = await ctx.fns.jobs.get({ id }).catch(() => null);
            return job && job.agentId === agentId && job.kind === "exec" ? job : null;
        };
        let notice = "";
        if (opts.stop) {
            const job = await mine(String(opts.stop));
            if (!job) notice = `No job ${opts.stop} in this chat.`;
            else if (job.status === "running") {
                try { await ctx.fns.jobs.cancel({ id: job.id }); notice = `Stopped ${job.id}.`; }
                catch (error: any) { notice = `Could not stop ${job.id}: ${error?.message ?? error}`; }
            }
        }

        const secs = (ms: number) => ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${Math.floor(ms / 60_000)}m ${String(Math.round(ms / 1000) % 60).padStart(2, "0")}s`;
        // A running job ticks from its start; a finished one says what it took.
        const clock = (j: types.jobs.Job) => j.status === "running" ? { since: Number(j.startedAt ?? j.createdAt) } : { time: secs(Number(j.result?.ms ?? 0)) };

        if (opts.id) {
            const job = await mine(String(opts.id));
            if (!job) return { agentId, title: "Background jobs", problem: `No job ${opts.id} in this chat.` };
            // The last 200 KB of the log; a longer one says how much of it this is.
            const log = await ctx.fns.jobs.logs({ id: job.id, offset: -200_000, limit: 200_000 }).catch(() => null);
            const status: NonNullable<Model["job"]>["status"] = job.status === "running" ? { text: "running", tone: "info" }
                : job.status === "succeeded" ? { text: "exit 0", tone: "success" }
                : job.status === "failed" ? { text: `exit ${job.result?.exitCode ?? "?"}`, tone: "danger" }
                : { text: job.status, tone: "neutral" };
            return { agentId, title: `Job ${job.id}`, job: {
                id: job.id, command: String(job.title ?? ""), status, running: job.status === "running", ...clock(job),
                ...(job.host ? { host: String(job.host) } : {}),
                ...(log && log.offset > 0 ? { cut: `Last ${Math.round((log.bytes - log.offset) / 1024)} KB of ${Math.round(log.bytes / 1024)} KB.` } : {}),
                log: (log?.text ?? job.result?.tail ?? "").replace(/\r(?!\n)/g, "\n").trimEnd() || "(no output yet)",
            } };
        }

        const all = (await ctx.fns.jobs.list({ agentId, status: "all", limit: 60 })).filter((j) => j.kind === "exec");
        const running = all.filter((j) => j.status === "running");
        const done = all.filter((j) => j.status !== "running").slice(0, 8);
        const tails = await Promise.all(running.map((j) => ctx.fns.jobs.logs({ id: j.id, offset: -600, limit: 600 }).then((l) => l.text.replace(/\r(?!\n)/g, "\n").trimEnd().split("\n").pop() ?? "").catch(() => "")));
        // A process table like Activity Monitor / top: state, id, time, command, last output line, kill.
        const row = (j: types.jobs.Job, last?: string): NonNullable<Model["rows"]>[number] => {
            const live = j.status === "running";
            return {
                id: j.id, command: String(j.title ?? ""), running: live,
                ...(live ? {} : { exit: j.status === "succeeded" ? "0" : j.status === "failed" ? String(j.result?.exitCode ?? "?") : j.status }),
                ...clock(j),
                output: live ? last ?? "" : j.result?.tail?.trimEnd().split("\n").pop() ?? "",
                tip: last ?? "",
            };
        };
        return {
            agentId, title: running.length ? `Background jobs · ${running.length} running` : "Background jobs", ...(notice ? { notice } : {}),
            rows: [...running.map((j, i) => row(j, tails[i])), ...done.map((j) => row(j))],
        };
    }
}
