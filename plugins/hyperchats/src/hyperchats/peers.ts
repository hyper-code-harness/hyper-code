/**
 * Lists the remote Hypers configured for hyperchats (setting hyperchats.peers).
 *
 * Use first to pick a peer name for chats, search, read and send. Shows only names and addresses; whether
 * you may enter is decided by the remote Hyper on each call.
 */
export default async function (ctx: Context, _session: Session | null, _opts: {}): Promise<types.hyperchats.Peer[]> {
    const peers = await ctx.fns.settings.get({ module: "hyperchats", scopeType: "global", key: "peers" });
    return (Array.isArray(peers) ? peers : []).filter((p: any) => typeof p?.name === "string" && typeof p?.url === "string").map((p: any) => ({ name: p.name, url: p.url }));
}
