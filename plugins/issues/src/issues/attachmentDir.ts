/**
 * Returns the folder that holds an issue's attached files: `<hyper home>/issues/<KEY>/`
 *
 * Attachments are plain files on disk, no table: the folder is the list. The key is checked, so the path never
 * leaves `<hyper home>/issues`.
 * @param opts.key Visible issue key such as `HYP-42`.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Visible issue key such as `HYP-42`. */
    key: string;
}): Promise<string> {
    const { join } = await import("node:path");
    const key = String(opts.key ?? "").trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9]*-\d+$/.test(key)) throw new Error(`issues.attachmentDir: not an issue key: ${opts.key}`);
    return join(await ctx.fns.memory.home({}), "issues", key);
}
