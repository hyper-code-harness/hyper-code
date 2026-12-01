/**
 * Searches messages and files in every Hyper you can enter, at once, and merges the hits.
 *
 * Use when you do not know whose Hyper holds it. Asks each Hyper from hyperchats.hypers (granted ones) plus the
 * configured hyperchats.peers in parallel, a few at a time with a per-Hyper timeout; Hypers that do not let you in or
 * are too old are listed in `skipped` with the reason instead of failing the search. Hits keep `peer`, so open one with
 * hyperchats.read({ peer, chat, around: messageIdx }) or hyperchats.file.
 * @param opts.query Words or "phrase" to find.
 * @param opts.peers Only these peer names. @default every reachable Hyper
 * @param opts.limit Maximum hits overall. @default 30 @minimum 1 @maximum 200
 * @param opts.perPeer Maximum hits from one Hyper. @default 10 @minimum 1 @maximum 50
 * @param opts.files Search attached files too. @default true
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Words or "phrase" to find. */
        query: string;
        /** Only these peer names. @default every reachable Hyper */
        peers?: string[];
        /** Maximum hits overall. @default 30 @minimum 1 @maximum 200 */
        limit?: number;
        /** Maximum hits from one Hyper. @default 10 @minimum 1 @maximum 50 */
        perPeer?: number;
        /** Search attached files too. @default true */
        files?: boolean;
    },
): Promise<{ hits: types.hyperchats.SearchHit[]; searched: string[]; skipped: Array<{ peer: string; reason: string }> }> {
    const query = String(opts.query ?? "").trim();
    if (!query) throw new Error("hyperchats: empty query");
    let names = opts.peers?.length ? [...new Set(opts.peers)] : [];
    if (!names.length) {
        const configured = await ctx.fns.hyperchats.peers({});
        const discovered = await ctx.fns.hyperchats.hypers({}).catch(() => [] as types.hyperchats.Hyper[]);
        names = [...new Set([...configured.map(p => p.name), ...discovered.filter(h => h.access === "granted" && h.online).map(h => h.name)])];
    }
    const perPeer = Math.max(1, Math.min(50, opts.perPeer ?? 10));
    const searched: string[] = [];
    const skipped: Array<{ peer: string; reason: string }> = [];
    const all: types.hyperchats.SearchHit[] = [];
    const queue = [...names];
    const worker = async () => {
        for (let name = queue.shift(); name; name = queue.shift()) {
            try {
                const hits = await Promise.race([
                    ctx.fns.hyperchats.search({ peer: name, query, limit: perPeer, ...(opts.files === false ? { files: false } : {}) }),
                    Bun.sleep(15_000).then(() => { throw new Error("timed out"); }),
                ]);
                searched.push(name);
                all.push(...hits);
            } catch (e) {
                skipped.push({ peer: name, reason: String((e as Error).message ?? e).replace(/^hyperchats: /, "").slice(0, 160) });
            }
        }
    };
    await Promise.all(Array.from({ length: Math.min(6, names.length) }, worker));
    // Round-robin by rank so one chatty Hyper does not push the others out; files that match by name stay on top.
    const byPeer = new Map<string, types.hyperchats.SearchHit[]>();
    for (const h of all) byPeer.set(h.peer, [...(byPeer.get(h.peer) ?? []), h]);
    const merged: types.hyperchats.SearchHit[] = [];
    for (let i = 0; merged.length < all.length; i++) for (const list of byPeer.values()) if (list[i]) merged.push(list[i]!);
    return { hits: merged.slice(0, Math.max(1, Math.min(200, opts.limit ?? 30))), searched: searched.sort(), skipped: skipped.sort((a, b) => a.peer.localeCompare(b.peer)) };
}
