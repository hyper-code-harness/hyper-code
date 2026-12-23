/**
 * Returns where a stored blob lies on this machine, from the key blobs.put gave
 *
 * Use whenever a stored file is opened: the key is what the database keeps, the folder comes from the Hyper home of
 * the running instance, so the files can be moved to another home or machine together with the database. A key that
 * would lead out of the blob folder is refused.
 * @param opts.key Key returned by blobs.put: `<agent folder>/<file name>`.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Key returned by blobs.put: `<agent folder>/<file name>`. */
    key: string;
}): Promise<string> {
    const { join } = await import("node:path");
    const key = String(opts.key ?? "");
    const parts = key.split("/");
    if (!key || key.startsWith("/") || key.includes("\\") || key.includes("\0") || parts.some(part => part === "" || part === "." || part === ".."))
        throw new Error("blobs.path: not a blob key");
    return join(await ctx.fns.memory.home({}), "blobs", key);
}
