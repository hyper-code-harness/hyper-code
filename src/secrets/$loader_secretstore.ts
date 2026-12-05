// `$secretstore_<id>.ts` — a plugin plugs a secret store into Hyper (types.secrets.SecretStore).
// The file registers a reference prefix (default `secret://<id>/`) and the functions that
// read / write / list it; secrets.store routes every reference by its longest registered prefix.

/**
 * Registers `$secretstore_<id>` files in ctx.state.secrets.stores, checking their shape and that no two stores claim one prefix.
 * @param opts.entries The classified store files to register.
 */
export default async function (ctx: Context, _session: Session | null, opts: { entries: any[] }): Promise<void> {
    const root = ((ctx.state as any).secrets ??= {});
    const stores: Record<string, types.secrets.SecretStore & { id: string; prefix: string; module: string; rel: string }> = (root.stores ??= {});
    const fnName = /^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)+$/;
    for (const entry of opts.entries) {
        const id = String(entry.name ?? "");
        const where = String(entry.rel ?? id);
        if (!/^[a-z][a-z0-9-]{0,62}$/.test(id)) throw new Error(`${where}: $secretstore_ id must look like hypermesh or gcp`);
        const def: any = entry.fn ?? entry.mod?.default ?? (await import(String(entry.abs) + `?t=${Date.now()}`)).default;
        if (!def || typeof def !== "object") throw new Error(`${where}: $secretstore_ file must default-export a store object`);
        if (typeof def.label !== "string" || !def.label.trim()) throw new Error(`${where}: store needs a label`);
        if (typeof def.get !== "string" || !fnName.test(def.get)) throw new Error(`${where}: store.get must name a function, e.g. "plugin.storeGet"`);
        for (const k of ["set", "list"]) if (def[k] !== undefined && (typeof def[k] !== "string" || !fnName.test(def[k]))) throw new Error(`${where}: store.${k} must name a function`);
        if (def.ttlMs !== undefined && !(Number.isFinite(def.ttlMs) && def.ttlMs >= 0 && def.ttlMs <= 600_000)) throw new Error(`${where}: store.ttlMs must be 0..600000`);
        if (def.href !== undefined && !/^\/(?!\/)/.test(String(def.href))) throw new Error(`${where}: store.href must be a local path`);
        const prefix = String(def.prefix ?? `secret://${id}/`);
        if (!/^[a-z][a-z0-9+.-]*:\/\/([A-Za-z0-9][\w.-]*\/)?$/.test(prefix) || prefix.startsWith("env://") || prefix === "secret://")
            throw new Error(`${where}: store.prefix must look like secret://<ns>/ (env:// and bare secret:// cannot be taken)`);
        const module = String(entry.moduleDir ?? "").replaceAll("/", ".");
        const taken = Object.values(stores).find(s => s.prefix === prefix && s.id !== id);
        if (taken) throw new Error(`${where}: prefix ${prefix} is already registered by store ${taken.id} (${taken.rel})`);
        for (const [k, s] of Object.entries(stores)) if (s.rel === where && k !== id) delete stores[k];   // renamed file
        stores[id] = { ...def, id, prefix, module, rel: where };
        ctx.fns.procs.log.debug({ event: "load.secretstore", msg: `${id} → ${prefix}`, from: where });
    }
}
