/**
 * Calls the remote secret store that owns a namespace (secrets/$point_provider.ts), or answers undefined when none is plugged in
 *
 * The single door to `secrets.provider.<namespace>` handlers: secrets.get, set, list and move use it, nothing else
 * calls a store's hook by name. With `namespace` omitted and op "stores" it lists the namespaces that have a store.
 * @param opts.op Operation: get, set, list, or stores (which namespaces have a store).
 * @param opts.namespace Namespace of the reference, e.g. hn for secret://hn/….
 * @param opts.args Operation arguments passed to the handler (ref, path, refresh, value, source, query, limit).
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Operation: get, set, list, or stores (which namespaces have a store). */
        op: "get" | "set" | "list" | "stores";
        /** Namespace of the reference, e.g. hn for secret://hn/…. */
        namespace?: string;
        /** Operation arguments passed to the handler (ref, path, refresh, value, source, query, limit). */
        args?: Record<string, unknown>;
    },
): Promise<any> {
    const handlers: Record<string, Map<string, unknown>> = (ctx.state as any).procs?.hooks?.handlers ?? {};
    const prefix = "secrets.provider.";
    if (opts.op === "stores") return Object.keys(handlers).filter(k => k.startsWith(prefix) && handlers[k]?.size).map(k => k.slice(prefix.length)).sort();
    const namespace = String(opts.namespace ?? "");
    if (!/^[A-Za-z0-9][\w.-]*$/.test(namespace) || !handlers[prefix + namespace]?.size) return undefined;
    return ctx.fns.procs.hooks.first({ name: prefix + namespace, opts: { ...(opts.args ?? {}), op: opts.op, namespace } });
}
