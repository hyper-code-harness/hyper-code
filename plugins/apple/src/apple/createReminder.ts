/**
 * Creates a new reminder in the local macOS Reminders app.
 *
 * Adds the reminder to the named list (or the default list when omitted), with optional notes,
 * due date (ISO string, converted to local macOS time) and priority (0 none, 1 high, 5 medium, 9 low).
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Reminder title. */
    title: string;
    /** Target Reminders list name; omit to use the default list. */
    list?: string;
    /** Optional notes/body text. */
    notes?: string;
    /** Optional due date/time as ISO string (e.g. "2026-12-20T10:00:00"). */
    due?: string;
    /** Priority: 0 none, 1–4 high, 5 medium, 6–9 low. @default 0 @minimum 0 @maximum 9 */
    priority?: number;
}): Promise<{ created: true; title: string; list: string }> {
    const title = opts.title?.trim();
    if (!title) throw new Error("apple.createReminder: title is required");
    const list = opts.list?.trim() ?? "";
    const notes = opts.notes ?? "";
    const priority = Math.max(0, Math.min(9, Math.trunc(opts.priority ?? 0)));
    let dueParts: string[] = ["", "", "", "", "", ""];
    if (opts.due) {
        const d = new Date(opts.due);
        if (Number.isNaN(d.getTime())) throw new Error(`apple.createReminder: invalid due date "${opts.due}"`);
        dueParts = [
            String(d.getFullYear()), String(d.getMonth() + 1), String(d.getDate()),
            String(d.getHours()), String(d.getMinutes()), String(d.getSeconds()),
        ];
    }
    const script = `
on run argv
    set rTitle to item 1 of argv
    set rList to item 2 of argv
    set rNotes to item 3 of argv
    set rPrio to (item 4 of argv) as integer
    set yStr to item 5 of argv
    tell application "Reminders"
        if rList is not "" then
            set targetList to list rList
        else
            set targetList to default list
        end if
        set props to {name:rTitle, body:rNotes, priority:rPrio}
        if yStr is not "" then
            set d to current date
            set day of d to 1
            set year of d to (yStr as integer)
            set month of d to ((item 6 of argv) as integer)
            set day of d to ((item 7 of argv) as integer)
            set hours of d to ((item 8 of argv) as integer)
            set minutes of d to ((item 9 of argv) as integer)
            set seconds of d to ((item 10 of argv) as integer)
            set props to props & {due date:d}
        end if
        make new reminder at end of reminders of targetList with properties props
        return name of targetList
    end tell
end run`;
    const { stdout } = await ctx.fns.apple.osascript({
        script,
        args: [title, list, notes, String(priority), ...dueParts],
    });
    return { created: true, title, list: stdout || list };
}
