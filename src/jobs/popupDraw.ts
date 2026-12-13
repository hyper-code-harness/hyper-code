/**
 * Draws the background jobs of a chat for the app popup from its model: the list with clocks, last output and Kill, or one job with its log.
 *
 * The pure half of jobs.popup (docs/draw-functions.md): it reads nothing and decides nothing, so a design board or
 * a test draws either view with a model written by hand. A row's id opens that job; Kill and Stop open jobs.popup
 * again with `stop`.
 * @param opts.agentId Chat whose jobs these are: every button sends it along.
 * @param opts.title Title of the popup: "Background jobs · 1 running", "Job j_12".
 * @param opts.rows The list, in order: running jobs, then the finished ones; none says that nothing ran.
 * @param opts.job One job with its log, drawn instead of the list.
 * @param opts.notice What the last Stop did, above the list: "Stopped j_12.".
 * @param opts.problem Said instead of both when neither can be shown: "Not your chat.", "No job j_9 in this chat.".
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Chat whose jobs these are: every button sends it along. */
    agentId: string;
    /** Title of the popup: "Background jobs · 1 running", "Job j_12". */
    title: string;
    /** The list, in order: running jobs, then the finished ones; none says that nothing ran. */
    rows?: Array<{
        /** Id of the job: shown, and a click opens its log. */ id: string;
        /** The command, cut in the row and whole in its tooltip. */ command: string;
        /** Still running: a dot, a ticking clock and Kill. */ running: boolean;
        /** How a finished job ended, in place of the dot: its exit code ("0", "4") or its status ("cancelled"). */ exit?: string;
        /** Start of a running job's clock, ms since epoch. */ since?: number;
        /** What a finished job took: "12s", "2m 05s". */ time?: string;
        /** Last line of its output. */ output: string;
        /** Tooltip of the output: that line for a running job, "" for a finished one. */ tip: string;
    }>;
    /** One job with its log, drawn instead of the list. */
    job?: {
        /** Id of the job. */ id: string;
        /** The command. */ command: string;
        /** Its badge: "running", "exit 0", "exit 4", or a status, in its colour. */ status: { text: string; tone: "info" | "success" | "danger" | "neutral" };
        /** Still running: a Stop button beside Refresh. */ running: boolean;
        /** Start of a running job's clock, ms since epoch. */ since?: number;
        /** What a finished job took: "12s". */ time?: string;
        /** Machine it runs on, when not this one. */ host?: string;
        /** Said when only the end of a long log is shown: "Last 195 KB of 512 KB." */ cut?: string;
        /** The log as shown; "(no output yet)" for an empty one. */ log: string;
    };
    /** What the last Stop did, above the list: "Stopped j_12.". */
    notice?: string;
    /** Said instead of both when neither can be shown: "Not your chat.", "No job j_9 in this chat.". */
    problem?: string;
}): string {
    const esc = (text: unknown) => ctx.fns.w.escape({ text: String(text ?? "") });
    if (opts.problem) return ctx.fns.ui.popupContent({ title: opts.title, html: `<p class="text-sm text-error">${esc(opts.problem)}</p>` });
    const open = (params: Record<string, string>) => ({ popup: { method: "jobs.popup", params: { agentId: opts.agentId, ...params } } });
    const clock = (j: { since?: number; time?: string }) => j.since ? ctx.fns.w.timer({ since: j.since }) : esc(j.time ?? "");

    if (opts.job) {
        const job = opts.job;
        const stop = ctx.fns.w.button({ label: "Stop", icon: "stop", size: "sm", tone: "danger", action: { ...open({ stop: job.id }), confirm: `Stop ${job.id}?` }, marks: { action: "stop", entity: "job", id: job.id } });
        const head = `<div class="flex items-center gap-2 text-xs">${ctx.fns.w.badge({ text: job.status.text, tone: job.status.tone })}<span class="text-faint">${clock(job)}${job.host ? ` · on ${esc(job.host)}` : ""}</span><span class="font-mono text-3xs text-faint">${esc(job.id)}</span></div>
<div class="truncate font-mono text-xs" title="${esc(job.command)}">${esc(job.command)}</div>`;
        const actions = [ctx.fns.w.button({ label: "All jobs", icon: "arrow-left", size: "sm", tone: "ghost", action: open({}) }),
            ctx.fns.w.button({ label: "Refresh", icon: "arrow-clockwise", size: "sm", tone: "ghost", action: open({ id: job.id }) }),
            job.running ? stop : ""].join("");
        return ctx.fns.ui.popupContent({ title: opts.title, html: `<div class="flex flex-col gap-2"><div class="flex items-center gap-1">${actions}</div>${head}${job.cut ? `<p class="text-3xs text-faint">${esc(job.cut)}</p>` : ""}<pre class="max-h-[60vh] overflow-auto whitespace-pre-wrap break-all rounded bg-base-200 p-2 font-mono text-3xs">${esc(job.log)}</pre></div>` });
    }

    const rows = opts.rows ?? [];
    const draw = (row: (typeof rows)[number]) => {
        const live = row.running;
        const state = live ? ctx.fns.w.dot({ state: "running" }) : esc(row.exit ?? "");
        const kill = live ? ctx.fns.w.iconButton({ icon: "x", label: `Kill ${row.id}`, tone: "danger", size: 24, action: { ...open({ stop: row.id }), confirm: `Kill ${row.id}?` }, marks: { action: "stop", entity: "job", id: row.id } }) : "";
        return `<tr${live ? "" : " data-done"}><td>${state}</td><td>${ctx.fns.w.pressable({ html: esc(row.id), action: open({ id: row.id }), title: "Open the log" })}</td><td data-num>${clock(row)}</td><td data-grow title="${esc(row.command)}">${esc(row.command)}</td><td data-grow data-quiet title="${esc(row.tip)}">${esc(row.output)}</td><td>${kill}</td></tr>`;
    };
    const body = `${opts.notice ? `<p class="mb-2 text-xs text-muted">${esc(opts.notice)}</p>` : ""}${rows.length
        ? `<table class="w-procs"><thead><tr><th>S</th><th>ID</th><th data-num>Time</th><th>Command</th><th>Output</th><th></th></tr></thead><tbody>${rows.map(draw).join("")}</tbody></table>`
        : `<p class="text-sm text-muted">Nothing ran in the background in this chat.</p>`}`;
    return ctx.fns.ui.popupContent({ title: opts.title, html: body });
}
