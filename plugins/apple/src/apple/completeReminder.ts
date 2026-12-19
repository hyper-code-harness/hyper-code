/**
 * Marks the first matching open Apple Reminder as completed by exact title.
 *
 * Searches within the specified list when given, otherwise across all lists. Throws if no open
 * reminder with that exact title exists.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Exact title of the open reminder to mark completed. */
    title: string;
    /** Optional list name to narrow the search. */
    list?: string;
}): Promise<{ completed: true; title: string; list: string }> {
    const title = opts.title?.trim();
    if (!title) throw new Error("apple.completeReminder: title is required");
    const list = opts.list?.trim() ?? "";
    const script = `
on run argv
    set rTitle to item 1 of argv
    set rList to item 2 of argv
    tell application "Reminders"
        if rList is not "" then
            set hits to (reminders of list rList whose name is rTitle and completed is false)
            if (count of hits) is 0 then error "no open reminder found"
            set completed of item 1 of hits to true
            return rList
        else
            repeat with l in lists
                set hits to (reminders of l whose name is rTitle and completed is false)
                if (count of hits) > 0 then
                    set completed of item 1 of hits to true
                    return name of l
                end if
            end repeat
            error "no open reminder found"
        end if
    end tell
end run`;
    const { stdout } = await ctx.fns.apple.osascript({ script, args: [title, list] });
    return { completed: true, title, list: stdout || list };
}
