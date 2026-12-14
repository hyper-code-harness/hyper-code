/**
 * Reads the full plain text of one Apple Note by id (from apple.notes); locked notes return body null.
 *
 * The body is decoded from the gzip+protobuf store; formatting, drawings and attachments are dropped. Read-only.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Note id returned by apple.notes. */
    id: number;
}): Promise<{ id: number; title: string; folder: string | null; modifiedAt: string | null; modifiedAtLocal: string | null; createdAt: string | null; locked: boolean; body: string | null }> {
    if (!Number.isInteger(opts.id) || opts.id <= 0) throw new Error("apple.note: id must be a positive integer");
    return await ctx.fns.apple.request({ path: "/notes/get", query: { id: opts.id } }) as any;
}
