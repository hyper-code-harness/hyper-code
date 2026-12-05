/**
 * Moves a secret from one reference to another — e.g. from local storage into a team store (secret://hypermesh/…)
 *
 * Reads the value through secrets.get, writes it through secrets.set (so a plugged-in remote store receives it),
 * reads it back and compares, and only then — when `removeLocal` is set and the source is a local secret://
 * entry — deletes the local copy. The value never leaves the process: the answer says only whether it matched.
 * @param opts.from Source reference: secret://ns/name, op://… or env://….
 * @param opts.to Destination reference, e.g. secret://hypermesh/api-keys/brave/api_key.
 * @param opts.removeLocal Delete the local secret:// source after a verified copy. @default false
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Source reference: secret://ns/name, op://… or env://…. */
        from: string;
        /** Destination reference, e.g. secret://hypermesh/api-keys/brave/api_key. */
        to: string;
        /** Delete the local secret:// source after a verified copy. @default false */
        removeLocal?: boolean;
    },
): Promise<{ from: string; to: string; verified: boolean; removedLocal: boolean }> {
    const from = String(opts.from ?? "").trim();
    const to = String(opts.to ?? "").trim();
    if (!from || !to || from === to) throw new Error("secrets.move: from and to must be two different references");
    const value = await ctx.fns.secrets.get({ ref: from });
    if (value == null) throw new Error("secrets.move: the source secret could not be resolved");
    await ctx.fns.secrets.set({ ref: to, value, source: "move" });
    const back = await ctx.fns.secrets.get({ ref: to, refresh: true });
    const verified = back === value;
    if (!verified) throw new Error("secrets.move: the copy could not be read back identically; the source was kept");
    let removedLocal = false;
    const local = /^secret:\/\/([A-Za-z0-9][\w.-]*)\/([A-Za-z0-9][\w.:@-]*)$/.exec(from);
    if (opts.removeLocal && local && !(await ctx.fns.secrets.store({ op: "owner", ref: from }))) {
        await ctx.fns.procs.db.run({ sql: "DELETE FROM local_secrets WHERE namespace = ? AND name = ?", params: [local[1], local[2]] });
        (ctx.state as any).secrets?.values?.delete(`${local[1]}/${local[2]}`);
        removedLocal = true;
    }
    return { from, to, verified, removedLocal };
}
