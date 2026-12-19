/**
 * Creates an event in a local or iCloud macOS Calendar through the Calendar app.
 *
 * Use for calendars managed by Apple Calendar (Google Calendar has its own google plugin). Start
 * and end are ISO date/time strings converted to local Mac time.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Exact name of the target calendar in macOS Calendar (e.g. "Home", "Work"). */
    calendar: string;
    /** Event title (summary). */
    title: string;
    /** Start date/time as ISO string (e.g. "2026-12-20T14:00:00"). */
    start: string;
    /** End date/time as ISO string; defaults to start + 1 hour. */
    end?: string;
    /** All-day event flag. @default false */
    allDay?: boolean;
    /** Optional event location. */
    location?: string;
    /** Optional event notes/description. */
    notes?: string;
}): Promise<{ created: true; calendar: string; title: string; start: string; end: string }> {
    const calendar = opts.calendar?.trim();
    const title = opts.title?.trim();
    if (!calendar) throw new Error("apple.createCalendarEvent: calendar is required");
    if (!title) throw new Error("apple.createCalendarEvent: title is required");
    const s = new Date(opts.start);
    if (Number.isNaN(s.getTime())) throw new Error(`apple.createCalendarEvent: invalid start "${opts.start}"`);
    const e = opts.end ? new Date(opts.end) : new Date(s.getTime() + 3600_000);
    if (Number.isNaN(e.getTime())) throw new Error(`apple.createCalendarEvent: invalid end "${opts.end}"`);
    if (e.getTime() < s.getTime()) throw new Error("apple.createCalendarEvent: end must be after start");
    const parts = (d: Date) => [
        String(d.getFullYear()), String(d.getMonth() + 1), String(d.getDate()),
        String(d.getHours()), String(d.getMinutes()), String(d.getSeconds()),
    ];
    const script = `
on mkDate(y, m, dd, hh, mm, ss)
    set d to current date
    set day of d to 1
    set year of d to (y as integer)
    set month of d to (m as integer)
    set day of d to (dd as integer)
    set hours of d to (hh as integer)
    set minutes of d to (mm as integer)
    set seconds of d to (ss as integer)
    return d
end mkDate

on run argv
    set calName to item 1 of argv
    set evTitle to item 2 of argv
    set isAllDay to (item 3 of argv) is "true"
    set evLoc to item 4 of argv
    set evNotes to item 5 of argv
    set sDate to mkDate(item 6 of argv, item 7 of argv, item 8 of argv, item 9 of argv, item 10 of argv, item 11 of argv)
    set eDate to mkDate(item 12 of argv, item 13 of argv, item 14 of argv, item 15 of argv, item 16 of argv, item 17 of argv)
    tell application "Calendar"
        set targetCal to calendar calName
        make new event at end of events of targetCal with properties {summary:evTitle, start date:sDate, end date:eDate, allday event:isAllDay, location:evLoc, description:evNotes}
        return name of targetCal
    end tell
end run`;
    const { stdout } = await ctx.fns.apple.osascript({
        script,
        args: [calendar, title, opts.allDay ? "true" : "false", opts.location ?? "", opts.notes ?? "", ...parts(s), ...parts(e)],
    });
    return { created: true, calendar: stdout || calendar, title, start: s.toISOString(), end: e.toISOString() };
}
