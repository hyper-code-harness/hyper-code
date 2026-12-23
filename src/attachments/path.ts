/**
 * Returns where the file of an attachment row lies on this machine
 *
 * Use instead of reading storage_path: a row written since 2026-12-24 names its file by a key inside the blob folder
 * (blob_key), which stays right when the Hyper home moves; an older row has only the absolute path it was stored at.
 * @param opts.row Row of the attachments table.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Row of the attachments table. */
    row: { blob_key?: string | null; storage_path?: string | null };
}): Promise<string> {
    const key = String(opts.row?.blob_key ?? "");
    return key ? await ctx.fns.blobs.path({ key }) : String(opts.row?.storage_path ?? "");
}
