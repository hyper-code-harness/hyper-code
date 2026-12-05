/**
 * Resolve a runtime secret through memory, encrypted local storage, then bootstrap provider
 *
 * Provides the mandatory transparent secret API for runtime and plugin code. It returns a memory-cached value, then encrypted Postgres storage, and only on first miss resolves env://, op://, or a legacy literal and persists it locally. Use this instead of calling secrets.resolve or 1Password directly.
 * @param opts.ref Stable env://, op:// or secret://namespace/name reference, or legacy literal.
 * @param opts.namespace Stable local namespace; defaults to the provider inferred from ref.
 * @param opts.name Stable local key; defaults to a SHA-256 digest of ref.
 * @param opts.refresh Bypass local and memory caches and refresh from the bootstrap provider. @default false
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Stable env://, op:// or secret://namespace/name reference, or legacy literal. */
        ref: string;
        /** Stable local namespace; defaults to the provider inferred from ref. */
        namespace?: string;
        /** Stable local key; defaults to a SHA-256 digest of ref. */
        name?: string;
        /** Bypass local and memory caches and refresh from the bootstrap provider. @default false */
        refresh?: boolean;
    },
): Promise<string | null> {
    const ref = String(opts.ref ?? "").trim();
        if (!ref) return null;
        // A plugged-in store ($secretstore_<id>.ts) owns every reference under its prefix;
        // its value stays in memory for the store's ttlMs and is never written locally.
        if (!ref.startsWith("env://") && await ctx.fns.secrets.store({ op: "owner", ref })) {
            const root = ((ctx.state as any).secrets ??= {});
            const remoteCache: Map<string, { value: string; until: number }> = (root.remote ??= new Map());
            const hit = remoteCache.get(ref);
            if (!opts.refresh && hit && hit.until > Date.now()) return hit.value;
            const answer: any = await ctx.fns.secrets.store({ op: "get", ref, args: { refresh: Boolean(opts.refresh) } });
            const value = answer?.value == null ? null : String(answer.value);
            const ttl = Math.max(0, Math.min(600_000, Number(answer?.ttlMs ?? 60_000)));
            if (value != null && ttl > 0) remoteCache.set(ref, { value, until: Date.now() + ttl });
            else remoteCache.delete(ref);
            return value;
        }
        // secret://<namespace>/<name> names an entry written by secrets.set or
        // secureInput.prompt({ saveAs }) — local storage only, no bootstrap.
        if (ref.startsWith("secret://")) {
            const parsed = ctx.fns.secrets.parseRef({ ref });
            const root = ((ctx.state as any).secrets ??= {});
            const cache: Map<string,string> = (root.values ??= new Map());
            const cacheKey = `${parsed.namespace}/${parsed.name}`;
            if (!opts.refresh && cache.has(cacheKey)) return cache.get(cacheKey)!;
            const local = await ctx.fns.secrets.getLocal(parsed);
            if (local != null) cache.set(cacheKey, local);
            return local;
        }
        const digest = new Bun.CryptoHasher("sha256").update(ref).digest("hex").slice(0, 32);
        const provider = ref.startsWith("op://") ? "op" : ref.startsWith("env://") ? "env" : "literal";
        const namespace = String(opts.namespace ?? `bootstrap:${provider}`).trim();
        const name = String(opts.name ?? digest).trim();
        const root = ((ctx.state as any).secrets ??= {});
        const cache: Map<string,string> = (root.values ??= new Map());
        const cacheKey = `${namespace}/${name}`;
        if (!opts.refresh && cache.has(cacheKey)) return cache.get(cacheKey)!;
        if (!opts.refresh) {
            const local = await ctx.fns.secrets.getLocal({ namespace, name });
            if (local != null) { cache.set(cacheKey, local); return local; }
        }
        const value = await ctx.fns.secrets.resolve({ ref });
        if (value == null) return null;
        await ctx.fns.secrets.putLocal({ namespace, name, value, source: provider + "-bootstrap" });
        cache.set(cacheKey, value);
        return value;
}
