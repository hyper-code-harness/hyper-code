/**
 * Lists the Hypers on hypermesh you may reach, from the control plane's catalog, as peer names for the other functions.
 *
 * Use to find whose Hyper to open: each entry's `name` (the team, e.g. "zlata") works as `peer` in chats, search, read,
 * send, reply and sql without configuring anything. The catalog shows what a hypermesh grant gives you (`access:
 * granted`); entering a Hyper still needs you to be its user. Cached for a minute; `refresh` asks again.
 * @param opts.query Filter by name, team, node or url (case-insensitive substring).
 * @param opts.refresh Ignore the one-minute cache. @default false
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Filter by name, team, node or url (case-insensitive substring). */
        query?: string;
        /** Ignore the one-minute cache. @default false */
        refresh?: boolean;
    },
): Promise<types.hyperchats.Hyper[]> {
    const url = String(await ctx.fns.settings.get({ module: "hyperchats", scopeType: "global", key: "catalogUrl" }) ?? "").trim();
    if (!url) return [];
    const parsed = new URL(url);
    const loopback = parsed.protocol === "http:" && parsed.hostname === "127.0.0.1";
    if (!loopback && !(parsed.protocol === "https:" && /(^|\.)hn\.hyper-mesh\.xyz$/.test(parsed.hostname))) throw new Error("hyperchats: catalogUrl must be an https hypermesh address");
    const state = ((ctx.state as any).hyperchats ??= {}) as { catalog?: { url: string; at: number; list: types.hyperchats.Hyper[] } };
    if (opts.refresh || !state.catalog || state.catalog.url !== url || Date.now() - state.catalog.at > 60_000) {
        const res = await fetch(url, { headers: { accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(10_000) }).catch(e => { throw new Error(`hyperchats: hypermesh catalog unreachable (${(e as Error).name})`); });
        if (res.status === 403) throw new Error("hyperchats: hypermesh does not see this machine as a person's device, so it lists no Hypers — configure hyperchats.peers instead");
        if (!res.ok) throw new Error(`hyperchats: hypermesh catalog answered ${res.status}`);
        const body: any = await res.json();
        const list = (Array.isArray(body?.services) ? body.services : [])
            .filter((s: any) => s?.kind === "hyper" && typeof s.url === "string" && /^https:\/\/[^/]+\.hn\.hyper-mesh\.xyz$/.test(s.url))
            .map((s: any) => ({ name: String(s.team), id: String(s.id), label: String(s.label ?? ""), team: String(s.team), node: String(s.node), url: String(s.url), online: s.online === true, up: s.up === true, mine: s.mine === true, access: s.access === "granted" ? "granted" : "visible" }) as types.hyperchats.Hyper);
        // A team with Hypers on two nodes: the bare team name would be ambiguous, so those get team/node.
        const count = new Map<string, number>();
        for (const h of list) count.set(h.team, (count.get(h.team) ?? 0) + 1);
        for (const h of list) if ((count.get(h.team) ?? 0) > 1) h.name = `${h.team}/${h.node}`;
        state.catalog = { url, at: Date.now(), list };
    }
    const q = opts.query?.trim().toLowerCase();
    return q ? state.catalog.list.filter(h => [h.name, h.team, h.node, h.url, h.label].some(v => v.toLowerCase().includes(q))) : state.catalog.list;
}
