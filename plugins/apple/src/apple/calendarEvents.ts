/**
 * Lists events of the local macOS Calendar store (iCloud, Exchange, subscribed and local calendars) in a time window.
 *
 * Read straight from Calendar.sqlitedb; recurring events appear as their stored occurrences. Google
 * Calendar has its own plugin (google/gcal) — use this one for calendars only the Mac knows about.
 * Times are ISO UTC plus Europe/Lisbon wall time. Read-only.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Window start, ISO date or date-time. @default now minus 1 day */
    from?: string;
    /** Window end, ISO date or date-time. @default from plus 14 days */
    to?: string;
    /** Filter by title, location or notes fragment. */
    q?: string;
    /** Only events of calendars whose title contains this text. */
    calendar?: string;
    /** Maximum number of events. @default 100 @minimum 1 @maximum 2000 */
    limit?: number;
}): Promise<{
    from: string;
    to: string;
    count: number;
    events: Array<{ id: number; title: string; start: string | null; startLocal: string | null; end: string | null; endLocal: string | null; allDay: boolean; calendar: string | null; account: string | null; location: string | null; notes: string | null }>;
    calendars: Array<Record<string, unknown>>;
}> {
    return await ctx.fns.apple.request({ path: "/calendar/events", query: { from: opts.from, to: opts.to, q: opts.q, calendar: opts.calendar, limit: opts.limit } }) as any;
}
