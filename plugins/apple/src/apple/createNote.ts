/**
 * Creates a new plain-text note in the local macOS Notes app.
 *
 * Converts the title and body into simple escaped HTML for Apple Notes and places the note in
 * the named folder (default "Notes"). Never modifies or deletes existing notes.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Note title (first line / heading). */
    title: string;
    /** Plain-text note body. */
    body: string;
    /** Folder name in Apple Notes. @default "Notes" */
    folder?: string;
}): Promise<{ created: true; title: string; folder: string }> {
    const title = opts.title?.trim();
    if (!title) throw new Error("apple.createNote: title is required");
    const folder = opts.folder?.trim() || "Notes";
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const bodyHtml = `<h1>${esc(title)}</h1><div>${esc(opts.body ?? "").replace(/\r?\n/g, "<br>")}</div>`;
    const script = `
on run argv
    set fName to item 1 of argv
    set htmlBody to item 2 of argv
    tell application "Notes"
        set targetFolder to folder fName
        make new note at targetFolder with properties {body:htmlBody}
        return name of targetFolder
    end tell
end run`;
    const { stdout } = await ctx.fns.apple.osascript({ script, args: [folder, bodyHtml] });
    return { created: true, title, folder: stdout || folder };
}
