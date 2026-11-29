// The folder watchers of open designs are the only thing this plugin keeps running.
/**
 * Stop watching design folders.
 */
export default async function (ctx: Context, _session: Session | null, _opts?: {}) {
    await ctx.fns.wireframer.unwatch({});
}
