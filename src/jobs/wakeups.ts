/**
 * Lists a chat's active wake-ups, schedules and watches in plain words, soonest first.
 *
 * Reads the chat's running schedule jobs (agent.wake → at, agent.cron → cron, agent.watch → watch), leaves out the
 * usage-limit parking alarm (spec.park), and turns each into the words a person reads: what the agent will be
 * told, how it repeats ("every day at 08:00", "weekdays at 09:00", "every 15 min", "checks phone.incoming every
 * 5s"), when it fires next ("today 14:05", "tomorrow 08:00", "Tue 4 Mar 09:00") and a short form for the chat
 * input's alarm button. Times are in `timezone`, the server's zone by default. Used by jobs.badge, jobs.wakePopup
 * and the Wake-ups card of the chat panel.
 * @param opts.agentId Agent (chat) whose wake-ups are listed.
 * @param opts.now Reference time in ms for "today"/"tomorrow" and countdowns. @default Date.now()
 * @param opts.timezone IANA zone the times are written in. @default the server's time zone
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Agent (chat) whose wake-ups are listed. */
    agentId: string;
    /** Reference time in ms for "today"/"tomorrow" and countdowns. @default Date.now() */
    now?: number;
    /** IANA zone the times are written in. @default the server's time zone */
    timezone?: string;
}): Promise<Array<{
    /** Job id (tr_…). */
    id: string;
    /** at = one wake-up, cron = repeating schedule, watch = condition check. */
    kind: "at" | "cron" | "watch";
    /** Phosphor icon name without the ph- prefix: alarm, repeat or eye. */
    icon: "alarm" | "repeat" | "eye";
    /** First line of the message the agent receives, at most 140 characters. */
    what: string;
    /** How it repeats, in words. */
    repeat: string;
    /** When it fires next, in words. */
    when: string;
    /** Short time for the chat input button: "14:05", "Tue 08:00", "4 Mar". */
    short: string;
    /** Next run in ms (for a watch: the next check). */
    at: number;
    /** Label of the button that fires it now: "Run now" or "Check now". */
    runLabel: string;
}>> {
    const tz = opts.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
    const now = Number(opts.now ?? Date.now());
    const rows = await ctx.fns.procs.db.select({
        sql: `SELECT id, runner, next_at, deadline_at, spec, prompt FROM jobs
              WHERE agent_id = ? AND kind = 'schedule' AND status = 'running' AND runner IN ('at','cron','watch')
                AND COALESCE(spec->>'park', 'false') <> 'true'
              ORDER BY next_at ASC NULLS LAST, created_at ASC LIMIT 50`,
        params: [String(opts.agentId ?? "")],
    }) as Array<{ id: string; runner: "at" | "cron" | "watch"; next_at: string | number | null; deadline_at: string | number | null; spec: any; prompt: string | null }>;

    const part = (ts: number, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, ...o }).format(new Date(ts));
    const day = (ts: number) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ts));
    const clock = (ts: number) => part(ts, { hour: "2-digit", minute: "2-digit", hour12: false });
    const weekday = (ts: number) => part(ts, { weekday: "short" });
    const date = (ts: number) => part(ts, { day: "numeric", month: "short" });
    const daysAhead = (ts: number) => Math.round((Date.parse(day(ts)) - Date.parse(day(now))) / 86_400_000);
    const when = (ts: number) => {
        const d = daysAhead(ts);
        return d === 0 ? `today ${clock(ts)}` : d === 1 ? `tomorrow ${clock(ts)}` : d > 1 && d < 7 ? `${weekday(ts)} ${clock(ts)}` : `${weekday(ts)} ${date(ts)} ${clock(ts)}`;
    };
    const short = (ts: number) => {
        const d = daysAhead(ts);
        return d === 0 ? clock(ts) : d > 0 && d < 7 ? `${weekday(ts)} ${clock(ts)}` : date(ts);
    };
    const every = (ms: number) => ms % 3_600_000 === 0 ? `${ms / 3_600_000}h` : ms % 60_000 === 0 ? `${ms / 60_000} min` : `${Math.round(ms / 1000)}s`;
    const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const hm = (h: string, m: string) => `${h.padStart(2, "0")}:${m.padStart(2, "0")}`;
    const num = (s: string) => /^\d+$/.test(s);
    const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;
    const cronWords = (expr: string, zone?: string) => {
        const f = expr.trim().split(/\s+/);
        let text = `cron ${expr.trim()}`;
        if (f.length === 5) {
            const [m, h, dom, mon, dow] = f as [string, string, string, string, string];
            const anyDay = dom === "*" && mon === "*";
            if (num(m) && num(h) && anyDay && dow === "*") text = `every day at ${hm(h, m)}`;
            else if (num(m) && num(h) && anyDay && (dow === "1-5" || dow === "MON-FRI")) text = `weekdays at ${hm(h, m)}`;
            else if (num(m) && num(h) && anyDay && /^[0-7]$/.test(dow)) text = `every ${days[Number(dow) % 7]} at ${hm(h, m)}`;
            else if (num(m) && num(h) && anyDay && /^[0-7](,[0-7])+$/.test(dow)) text = `${dow.split(",").map((d) => days[Number(d) % 7]!.slice(0, 3)).join(", ")} at ${hm(h, m)}`;
            else if (/^\*\/\d+$/.test(m) && h === "*" && anyDay && dow === "*") text = `every ${m.slice(2)} min`;
            else if (m === "*" && h === "*" && anyDay && dow === "*") text = "every minute";
            else if (num(m) && /^\*\/\d+$/.test(h) && anyDay && dow === "*") text = `every ${h.slice(2)}h${m === "0" ? "" : ` at :${m.padStart(2, "0")}`}`;
            else if (num(m) && h === "*" && anyDay && dow === "*") text = `every hour at :${m.padStart(2, "0")}`;
            else if (num(m) && num(h) && num(dom) && mon === "*" && dow === "*") text = `monthly on the ${ordinal(Number(dom))} at ${hm(h, m)}`;
        }
        return zone && zone !== tz ? `${text} (${zone})` : text;
    };
    const watched = (spec: any) => {
        const o = spec?.opts ?? {};
        return spec?.predicate === "runtime.fn" ? String(o.name ?? "a function")
            : spec?.predicate === "file.exists" ? `file ${o.path ?? ""}`.trim()
            : spec?.predicate === "http.ok" ? String(o.url ?? "a URL")
            : spec?.predicate === "db.rows" ? "a database query" : "a condition";
    };

    return rows.map((r) => {
        const spec = typeof r.spec === "string" ? JSON.parse(r.spec) : (r.spec ?? {});
        const at = Number(r.next_at ?? 0);
        const what = (String(r.prompt ?? spec.title ?? "").split("\n").find((l) => l.trim()) ?? "").trim().slice(0, 140) || "(no message)";
        if (r.runner === "watch") {
            const deadline = Number(r.deadline_at ?? 0);
            return {
                id: String(r.id), kind: "watch" as const, icon: "eye" as const, what,
                repeat: `checks ${watched(spec)} every ${every(Number(spec.everyMs ?? 300_000))}`,
                when: `${spec.mode === "edge" ? "each time it turns true" : "once it turns true"}${deadline ? ` · until ${when(deadline)}` : ""}`,
                short: every(Number(spec.everyMs ?? 300_000)), at, runLabel: "Check now",
            };
        }
        const cron = r.runner === "cron";
        return {
            id: String(r.id), kind: r.runner, icon: cron ? "repeat" as const : "alarm" as const, what,
            repeat: cron ? cronWords(String(spec.expression ?? ""), spec.timezone ? String(spec.timezone) : undefined) : "once",
            when: at ? when(at) : "not scheduled", short: at ? short(at) : "—", at, runLabel: "Run now",
        };
    });
}
