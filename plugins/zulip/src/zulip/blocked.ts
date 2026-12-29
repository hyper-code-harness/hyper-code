/** One channel or topic to check against the confidentiality policy. */
type Item = {
    /** Zulip stream id of the channel. */
    streamId?: number | string | null;
    /** Channel name (used when streamId is absent, or together with it). */
    channel?: string | null;
    /** Topic name; omit to check the channel as a whole. */
    topic?: string | null;
};
type Entry = { instance?: string; streamId?: number | string; channel?: string; topic?: string; note?: string };

const STREAMS_TTL_MS = 60_000;
const UNKNOWN_TTL_MS = 3_000;
const norm = (s: unknown) => String(s ?? "").trim().replace(/^✔\s*/, "").toLowerCase();

/**
 * Decides whether Zulip channels or topics are closed to Hyper by the confidentiality policy of the zulip plugin:
 * a channel whose name or description contains the marker word (setting zulip.confidentialMarker, default "confidential",
 * case-insensitive), a topic whose name contains it, or a stop-list entry (setting zulip.blocklist: whole channel by
 * streamId/channel, or one topic of it). zulip.api applies this to every request and answer; integrations call it before
 * they link a channel or topic to anything (a CRM organization, a project) so a blocked one is never linked.
 * Channel names and descriptions are read through zulip.api /streams and kept for a minute; when they cannot be read
 * the call throws instead of guessing (fail closed). Returns one verdict per item, in order; never returns content.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Configured Zulip instance name (connect, hs, fhir, …). */
    instance: string;
    /** Channels / topics to check, at most a few thousand per call. */
    items: Item[];
}): Promise<Array<{ blocked: boolean; reason?: string }>> {
    const instance = String(opts?.instance ?? "").trim();
    if (!instance) throw new Error("zulip.blocked: instance required");
    const items = opts?.items ?? [];
    if (!items.length) return [];

    const markerRaw = await ctx.fns.settings.get({ module: "zulip", scopeType: "global", key: "confidentialMarker" });
    const marker = norm(markerRaw) || "confidential";
    let list: unknown = await ctx.fns.settings.get({ module: "zulip", scopeType: "global", key: "blocklist" });
    if (typeof list === "string") {
        try { list = list.trim() ? JSON.parse(list) : []; }
        catch { throw new Error("zulip.blocked: setting zulip.blocklist is not valid JSON — Zulip reads refused until it is fixed"); }
    }
    if (list != null && !Array.isArray(list)) throw new Error("zulip.blocked: setting zulip.blocklist must be an array — Zulip reads refused until it is fixed");
    const entries = ((list ?? []) as Entry[]).filter(e => e && (!e.instance || e.instance === instance));

    // Stream names/descriptions: zulip.api keeps the raw /streams answer in ctx.state.zulip.streams.
    const needStreams = items.some(i => i.streamId != null || i.channel);
    let streams: Array<{ stream_id: number; name: string; description?: string; rendered_description?: string }> = [];
    if (needStreams) {
        const cached = (ctx.state as any).zulip?.streams?.[instance];
        // A channel missing from the kept list may be new: reread, at most every few seconds.
        const unknown = cached && items.some(i => i.streamId != null && !cached.list.some((s: any) => String(s.stream_id) === String(i.streamId)));
        const ttl = unknown ? UNKNOWN_TTL_MS : STREAMS_TTL_MS;
        if (!cached || Date.now() - cached.at > ttl) await ctx.fns.zulip.api({ instance, path: "/streams" });
        const fresh = (ctx.state as any).zulip?.streams?.[instance];
        if (!fresh) throw new Error(`zulip.blocked: channel list of ${instance} unavailable — refusing to read unverified channels`);
        streams = fresh.list;
    }
    const byId = new Map(streams.map(s => [String(s.stream_id), s]));
    const byName = new Map(streams.map(s => [norm(s.name), s]));

    return items.map(item => {
        const s = (item.streamId != null ? byId.get(String(item.streamId)) : undefined) ?? (item.channel ? byName.get(norm(item.channel)) : undefined);
        const id = s ? String(s.stream_id) : item.streamId != null ? String(item.streamId) : null;
        const names = [item.channel, s?.name].filter(Boolean).map(norm);
        if (names.some(n => n.includes(marker)) || norm(s?.description).includes(marker) || norm(s?.rendered_description).includes(marker))
            return { blocked: true, reason: "channel marked confidential" };
        if (item.topic != null && norm(item.topic).includes(marker)) return { blocked: true, reason: "topic marked confidential" };
        for (const e of entries) {
            const sameChannel = (e.streamId != null && id != null && String(e.streamId) === id) || (!!e.channel && names.includes(norm(e.channel)));
            const channelUnknown = id == null && names.length === 0;
            if (!e.topic) { if (sameChannel) return { blocked: true, reason: "channel on the stop-list" }; continue; }
            if (item.topic == null || norm(item.topic) !== norm(e.topic)) continue;
            if (sameChannel || channelUnknown) return { blocked: true, reason: "topic on the stop-list" };
        }
        return { blocked: false };
    });
}
