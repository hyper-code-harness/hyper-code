/**
 * Explicitly enable or pause metadata-only Brave Search accounting as the signed-in instance owner
 *
 * Use POST /rpc from an authenticated owner session with a valid CSRF token. New installations start with collection enabled after applying the Brave accounting migration. An owner can pause and resume it without changing its original coverage timestamp or losing records. In-flight requests may finish accounting after pausing.
 * @param opts.enabled Pass true to resume or false to pause without deleting history.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Pass true to resume or false to pause without deleting history. */
        enabled: boolean;
    },
): Promise<{ enabled: boolean }> {
    await ctx.fns.braveUsage.ownerAccess({});
    const req = session?.req;
    if (req?.method !== 'POST' || !await ctx.fns.auth.verifyCsrf({ req, token: req.headers.get('x-csrf-token') ?? '' })) {
        throw new Error('Brave accounting changes require an owner POST with a valid CSRF token');
    }
    if (typeof opts.enabled !== 'boolean') throw new Error('Set enabled to true or false explicitly');
    const [schema] = await ctx.fns.procs.db.select({ sql: "SELECT to_regclass('brave_usage_control') IS NOT NULL AS ready" });
    if (!schema?.ready) throw new Error('Apply the Brave accounting migration before changing collection');
    await ctx.fns.procs.db.run({ sql: 'UPDATE brave_usage_control SET enabled = ? WHERE singleton', params: [opts.enabled] });
    return { enabled: opts.enabled };
}
