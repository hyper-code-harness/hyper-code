/**
 * Return the one live in-memory object of an agent, loading it from the database on first use.
 *
 * Use instead of reading or writing ctx.state.agent[id] by hand: concurrent callers for an agent that is not
 * in memory share one database load and get the same object, so two copies of an agent never diverge. Every
 * call bumps the access generation agent.evictIdle re-checks before it drops an agent; touch also marks a real
 * use — opening the chat, a turn, a message — which starts evictIdle's grace period and idle window. Background
 * polls pass touch: false: their short read is covered by the generation check, and they never keep a session
 * in memory however often they poll. With agent, registers a just-created object instead of loading.
 * @param opts.id Agent identifier.
 * @param opts.touch Count this call as a real use of the agent for the idle window. @default true
 * @param opts.agent Freshly created agent object to register as the live one (agent.start).
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent identifier. */
        id: string;
        /** Count this call as a real use of the agent for the idle window. @default true */
        touch?: boolean;
        /** Freshly created agent object to register as the live one (agent.start). */
        agent?: types.agent.Agent;
    },
): Promise<types.agent.Agent | null> {
    const id = String(opts.id ?? "");
    if (!id) return null;
    const cache: Record<string, types.agent.Agent> = ((ctx.state as any).agent ??= {});
    const live = (((ctx.state as any).session ??= {}).live ??= { loading: new Map(), gen: new Map(), touchedAt: new Map(), handedAt: new Map() });
    live.handedAt ??= new Map();
    const mark = () => {
        // Every hand-out bumps the generation: agent.evictIdle drops nothing handed out during its check.
        live.gen.set(id, (live.gen.get(id) ?? 0) + 1);
        // Only a real use starts the grace period and the idle window; a background poll holds its reference
        // for one short read, which the generation check already covers, so polling never pins a session.
        if (opts.touch !== false) {
            const now = Date.now();
            live.handedAt.set(id, now);
            live.touchedAt.set(id, now);
        }
    };
    if (opts.agent) {
        cache[id] = opts.agent;
        mark();
        return opts.agent;
    }
    const cached = cache[id];
    if (cached) { mark(); return cached; }
    let loading: Promise<types.agent.Agent | null> | undefined = live.loading.get(id);
    if (!loading) {
        loading = (async () => {
            try {
                const loaded = await ctx.fns.session.load({ id });
                // Someone (an older code path writing the cache directly) put an object here while we read:
                // that one is live already, keep it.
                if (cache[id]) return cache[id];
                if (loaded) cache[id] = loaded;
                return loaded;
            } finally {
                live.loading.delete(id);
            }
        })();
        live.loading.set(id, loading);
    }
    const agent = await loading;
    if (agent) mark();
    return agent;
}
