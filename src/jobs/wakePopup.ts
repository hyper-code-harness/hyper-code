type Model = Parameters<Context["fns"]["jobs"]["wakePopupDraw"]>[0];
type Opts = {
    /** Chat whose wake-ups are shown. */
    agentId: string;
    /** Fire this wake-up or schedule now (a watch: check now), then show the list. */
    run?: string;
    /** Ask to confirm cancelling this one: its row shows "Cancel it / Keep". */
    ask?: string;
    /** Cancel this wake-up, schedule or watch, then show the list. */
    cancel?: string;
    /** "add" — create a wake-up from the form fields below. */
    action?: "add";
    /** Form: what the agent is told when it fires. */
    prompt?: string;
    /** Form: in (once after amount+unit), at (once at a date and time), every (interval), daily or weekdays (at time). @default "in" */
    repeat?: "in" | "at" | "every" | "daily" | "weekdays";
    /** Form: how many units for repeat=in. @default 30 */
    amount?: string | number;
    /** Form: min, h or d for repeat=in. @default "min" */
    unit?: "min" | "h" | "d";
    /** Form: local date and time "YYYY-MM-DDTHH:MM" for repeat=at, in the server's zone. */
    at?: string;
    /** Form: 5m, 10m, 15m, 30m, 1h, 2h, 3h, 4h, 6h or 12h for repeat=every. @default "1h" */
    interval?: string;
    /** Form: "HH:MM" for repeat=daily and weekdays. @default "09:00" */
    time?: string;
    /** Reference time in ms (tests). @default Date.now() */
    now?: number;
    /** Return the model instead of drawing it (docs/draw-functions.md). @default false */
    onlyModel?: boolean;
};

/**
 * Shows a chat's wake-ups, schedules and watches in the app popup, fires or cancels one, and adds a new one.
 *
 * Opened by the alarm beside the chat input (jobs.badge) and the Wake-ups card of the chat panel. Lists what is
 * active (jobs.wakeups) with Run now (Check now for a watch) and Cancel, which asks "Cancel it / Keep" in the row
 * first. The form adds a wake-up without writing cron: once in N minutes/hours/days, once at a date and time, every
 * 5 min…12 h, every day or on weekdays at a time — through agent.wake and agent.cron, in the server's time zone. A
 * refused add draws the form again with the reason and the draft. Use agent.wake / agent.cron / jobs.cancel directly
 * when no page is needed.
 * @param opts.agentId Chat whose wake-ups are shown.
 * @param opts.run Fire this one now, then show the list.
 * @param opts.ask Ask to confirm cancelling this one.
 * @param opts.cancel Cancel this one, then show the list.
 * @param opts.action "add" creates a wake-up from the form fields.
 * @param opts.prompt Form: what the agent is told when it fires.
 * @param opts.repeat Form: in, at, every, daily or weekdays. @default "in"
 * @param opts.amount Form: how many units for repeat=in. @default 30
 * @param opts.unit Form: min, h or d. @default "min"
 * @param opts.at Form: local "YYYY-MM-DDTHH:MM" for repeat=at.
 * @param opts.interval Form: 5m…12h for repeat=every. @default "1h"
 * @param opts.time Form: "HH:MM" for daily and weekdays. @default "09:00"
 * @param opts.now Reference time in ms. @default Date.now()
 * @param opts.onlyModel Return the model instead of drawing it. @default false
 */
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel: true }): Promise<Model | null>;
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel?: false }): Promise<Response>;
export default async function (ctx: Context, _session: Session | null, opts: Opts): Promise<Response | Model | null> {
    const agentId = String(opts.agentId ?? "");
    const html = (body: string) => new Response(body, { headers: { "content-type": "text/html; charset=utf-8" } });
    if (!agentId || !(await ctx.fns.jobs.canSee({ agentId }))) {
        return opts.onlyModel ? null : html(ctx.fns.ui.popupContent({ title: "Wake-ups", html: `<p class="text-sm text-error">Not your chat.</p>` }));
    }
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const now = Number(opts.now ?? Date.now());
    const pad = (n: number) => String(n).padStart(2, "0");
    const local = (ts: number) => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
    const repeat = (["in", "at", "every", "daily", "weekdays"] as const).find((r) => r === opts.repeat) ?? "in";
    const unit = (["min", "h", "d"] as const).find((u) => u === opts.unit) ?? "min";
    const draft: Model["draft"] = {
        prompt: String(opts.prompt ?? ""), repeat, unit,
        amount: String(opts.amount ?? "30"), at: String(opts.at || local(now + 3_600_000)),
        interval: String(opts.interval || "1h"), time: String(opts.time || "09:00"),
    };
    let notice = "", error = "";

    const mine = async (id: string) => {
        const rows = await ctx.fns.procs.db.select({
            sql: "SELECT id, runner FROM jobs WHERE id = ? AND agent_id = ? AND kind = 'schedule' AND status = 'running' AND runner IN ('at','cron','watch')",
            params: [id, agentId],
        }) as Array<{ id: string; runner: string }>;
        return rows[0] ?? null;
    };
    const changed = (reason: string) => {
        ctx.fns.events.refreshAgentMeta({ agentId, section: "automation", reason });
        ctx.fns.procs.events.refresh({ topic: `agent:${agentId}`, reason });
    };

    if (opts.run) {
        const job = await mine(String(opts.run));
        if (!job) notice = "It is no longer scheduled.";
        else {
            await ctx.fns.procs.db.run({ sql: "UPDATE jobs SET next_at = ?, updated_at = ? WHERE id = ? AND status = 'running'", params: [now, Date.now(), job.id] });
            ctx.fns.agent.wakeWorker({});
            changed("trigger-run");
            notice = job.runner === "watch" ? "Checking now." : job.runner === "cron" ? "Running now; the schedule stays." : "Running now.";
        }
    } else if (opts.cancel) {
        const job = await mine(String(opts.cancel));
        if (!job) notice = "It is no longer scheduled.";
        else {
            try { await ctx.fns.jobs.cancel({ id: job.id }); changed("trigger-cancelled"); notice = "Cancelled."; }
            catch (e: any) { notice = `Could not cancel: ${String(e?.message ?? e)}`; }
        }
    } else if (opts.action === "add") {
        const prompt = draft.prompt.trim();
        const [hh, mm] = draft.time.split(":").map((s) => Number(s));
        const timeOk = /^\d{1,2}:\d{2}$/.test(draft.time) && hh! < 24 && mm! < 60;
        const intervals: Record<string, string> = { "5m": "*/5 * * * *", "10m": "*/10 * * * *", "15m": "*/15 * * * *", "30m": "*/30 * * * *", "1h": "0 * * * *", "2h": "0 */2 * * *", "3h": "0 */3 * * *", "4h": "0 */4 * * *", "6h": "0 */6 * * *", "12h": "0 */12 * * *" };
        const amount = Math.floor(Number(draft.amount));
        try {
            if (!prompt) error = "Write what the agent should do then.";
            else if (repeat === "in") {
                const ms = amount * (unit === "d" ? 86_400_000 : unit === "h" ? 3_600_000 : 60_000);
                if (!(amount >= 1) || ms > 366 * 86_400_000) error = "Give a number from 1, at most a year ahead.";
                else await ctx.fns.agent.wake({ id: agentId, inMs: ms, prompt });
            } else if (repeat === "at") {
                const at = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(draft.at) ? new Date(draft.at).getTime() : NaN;
                if (!Number.isFinite(at)) error = "Pick a date and time.";
                else if (at <= now) error = "That time has passed — pick a later one.";
                else await ctx.fns.agent.wake({ id: agentId, at, prompt });
            } else if (repeat === "every") {
                const expression = intervals[draft.interval];
                if (!expression) error = "Pick an interval from the list.";
                else await ctx.fns.agent.cron({ id: agentId, expression, timezone, prompt });
            } else if (!timeOk) error = "Give the time as HH:MM.";
            else await ctx.fns.agent.cron({ id: agentId, expression: `${mm} ${hh} * * ${repeat === "weekdays" ? "1-5" : "*"}`, timezone, prompt });
        } catch (e: any) { error = String(e?.message ?? e); }
        if (!error) {
            changed("trigger-created");
            notice = "Added.";
            draft.prompt = "";
        }
    }

    const wakes = await ctx.fns.jobs.wakeups({ agentId, now, timezone });
    const left = (ms: number) => {
        const s = Math.max(0, Math.ceil(ms / 1000));
        return `${Math.floor(s / 60)}m ${pad(s % 60)}s`;
    };
    const model: Model = {
        agentId, timezone,
        title: wakes.length ? `Wake-ups · ${wakes.length}` : "Wake-ups",
        ...(notice ? { notice } : {}),
        ...(error ? { error } : {}),
        rows: wakes.map((w) => ({
            id: w.id, icon: w.icon, what: w.what, repeat: w.repeat, when: w.when, runLabel: w.runLabel,
            ...(w.kind !== "watch" && w.at > now && w.at - now < 3_600_000 ? { countdown: { at: w.at, text: left(w.at - now) } } : {}),
            ...(opts.ask && opts.ask === w.id ? { asking: true } : {}),
        })),
        draft,
    };
    return opts.onlyModel ? model : html(ctx.fns.jobs.wakePopupDraw(model));
}
