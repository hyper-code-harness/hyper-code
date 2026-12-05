/**
 * Routes a secret reference to the store that registered its prefix ($secretstore_<id>.ts), or answers that none does
 *
 * The single door to pluggable secret stores: secrets.get, set, list and move use it; nothing else calls a store's
 * functions. The longest registered prefix wins. Ops: owner (which store owns ref, or null), get ({ value, ttlMs }),
 * set ({ stored, version }), list ({ items } of one store), stores (every registered store, metadata only).
 * Stores still answering the legacy `secrets.provider.<ns>` hook are routed too, for one version.
 * @param opts.op owner, get, set, list or stores.
 * @param opts.ref Reference for owner / get / set.
 * @param opts.store Store id for list.
 * @param opts.args get: { refresh } · set: { value, source } · list: { query, limit }.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** owner, get, set, list or stores. */
        op: "owner" | "get" | "set" | "list" | "stores";
        /** Reference for owner / get / set. */
        ref?: string;
        /** Store id for list. */
        store?: string;
        /** get: { refresh } · set: { value, source } · list: { query, limit }. */
        args?: Record<string, unknown>;
    },
): Promise<any> {
    type Info = { id: string; prefix: string; label: string; module: string; canSet: boolean; canList: boolean; href?: string; legacy?: boolean };
    const registered: Record<string, types.secrets.SecretStore & { id: string; prefix: string; module: string; rel: string }> = (ctx.state as any).secrets?.stores ?? {};
    const hooks: Record<string, Map<string, unknown>> = (ctx.state as any).procs?.hooks?.handlers ?? {};
    const legacy = Object.keys(hooks).filter(k => k.startsWith("secrets.provider.") && hooks[k]?.size).map(k => k.slice("secrets.provider.".length));
    const all: Info[] = [
        ...Object.values(registered).map(s => ({ id: s.id, prefix: s.prefix, label: s.label, module: s.module, canSet: !!s.set, canList: !!s.list, ...(s.href ? { href: s.href } : {}) })),
        ...legacy.filter(ns => !Object.values(registered).some(s => s.prefix === `secret://${ns}/`))
            .map(ns => ({ id: ns, prefix: `secret://${ns}/`, label: ns, module: ns, canSet: true, canList: true, legacy: true })),
    ];
    if (opts.op === "stores") return all.sort((a, b) => a.id.localeCompare(b.id));

    const call = async (name: string, args: Record<string, unknown>) => {
        const fn: any = name.split(".").reduce((o: any, k) => o?.[k], ctx.fns);
        if (typeof fn !== "function") throw new Error(`secret store: handler ${name} is not loaded`);
        return fn(args);
    };
    const hook = (info: Info, op: string, args: Record<string, unknown>) =>
        ctx.fns.procs.hooks.first({ name: `secrets.provider.${info.id}`, opts: { ...args, op, namespace: info.id } });

    if (opts.op === "list") {
        const info = all.find(s => s.id === opts.store);
        if (!info?.canList) return { items: [] };
        const args = { query: String(opts.args?.query ?? ""), limit: Number(opts.args?.limit ?? 100) };
        const raw: any = info.legacy ? await hook(info, "list", args) : await call(registered[info.id]!.list!, args);
        const items: any[] = Array.isArray(raw) ? raw : Array.isArray(raw?.items) ? raw.items : [];
        return { items: items.filter(i => typeof i?.ref === "string" && i.ref.startsWith(info.prefix)).map(i => ({ ref: i.ref, name: String(i.name ?? i.ref.slice(info.prefix.length)), version: Number(i.version ?? 1), updatedAt: Number(i.updatedAt ?? 0) })) };
    }

    const ref = String(opts.ref ?? "").trim();
    const info = all.filter(s => ref.startsWith(s.prefix) && ref.length > s.prefix.length).sort((a, b) => b.prefix.length - a.prefix.length)[0];
    if (opts.op === "owner") return info ?? null;
    if (!info) return undefined;
    const path = ref.slice(info.prefix.length);
    const store = registered[info.id];

    if (opts.op === "get") {
        const refresh = Boolean(opts.args?.refresh);
        if (info.legacy) {
            const a: any = await hook(info, "get", { ref, path, refresh });
            return { value: a?.value == null ? null : String(a.value), ttlMs: Number(a?.ttlMs ?? 60_000) };
        }
        const v = await call(store!.get, { ref, path, refresh });
        return { value: v == null ? null : String(v), ttlMs: store!.ttlMs ?? 60_000 };
    }
    if (opts.op === "set") {
        const args = { ref, path, value: String(opts.args?.value ?? ""), source: String(opts.args?.source ?? "agent") };
        if (info.legacy) {
            const a: any = await hook(info, "set", args);
            if (!a?.stored) throw new Error(`secret store ${info.id} did not accept the value`);
            return { stored: true, version: Number(a.version ?? 1) };
        }
        if (!store!.set) throw new Error(`secret store ${info.id} is read-only`);
        const r: any = await call(store!.set, args);
        return { stored: true, version: Number(r?.version ?? 1) };
    }
    throw new Error(`secrets.store: unknown op ${opts.op}`);
}
