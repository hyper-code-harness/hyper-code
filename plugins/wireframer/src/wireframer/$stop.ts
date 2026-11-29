// What this plugin keeps running: the folder watchers of open designs, and a stylesheet build that is in flight.
/**
 * Stop watching design folders and stop the stylesheet builds that are running.
 */
export default async function (ctx: Context, _session: Session | null, _opts?: {}) {
    await ctx.fns.wireframer.unwatch({});
    for (const kill of [...(((ctx.state as any).wireframer?.styleKills as Set<() => void> | undefined) ?? [])]) { try { kill(); } catch {} }
}
