/**
 * Generic Zulip REST call. Credentials use the transparent encrypted secret
 * store with 1Password only as first-use bootstrap.
 */
async function resolveConfig(ctx: Context, requested?: string) {
    const all = await ctx.fns.zulip.creds({});
    let instance = requested ?? ctx.env.ZULIP_INSTANCE;
    if (!instance) {
        if (all.length === 1) instance = all[0]!;
        else throw new Error(`Specify instance. Configured: ${all.join(", ") || "none"} (or set ZULIP_INSTANCE)`);
    }
    const selected = instance as string;
    if (!/^[a-zA-Z0-9._-]+$/.test(selected)) throw new Error(`Invalid Zulip instance: ${selected}`);
    if (!all.includes(selected)) throw new Error(`Unknown Zulip instance: ${selected}. Configured: ${all.join(", ") || "none"}`);

    const state = ((ctx.state as any).zulip ??= { creds: {}, instances: all });
    if (state.creds?.[selected]) return { ...state.creds[selected], instance: selected };
    state.creds ??= {};
    const vault = ctx.env.ZULIP_OP_VAULT || "hyper";
    const prefix = ctx.env.ZULIP_OP_ITEM_PREFIX || "zulip ";
    let cfg: any;
    try { cfg = JSON.parse(String(await ctx.fns.secrets.get({ ref: `op://${vault}/${prefix}${selected}.json/value`, namespace: "zulip", name: `instance:${selected}` }))); }
    catch (error: any) {
        throw new Error(`Could not resolve Zulip credentials for ${selected}: ${String(error?.message ?? error)}`);
    }
    if (!cfg?.url || !cfg?.email || !cfg?.apiKey) throw new Error(`Zulip credentials for ${selected} require url, email and apiKey`);
    return state.creds[selected] = {
        instance: selected,
        name: String(cfg.name ?? selected), url: String(cfg.url).replace(/\/$/, ""),
        email: String(cfg.email), apiKey: String(cfg.apiKey),
    };
}

type Target = { streamId?: number | string | null; channel?: string | null; topic?: string | null };

/** Channel / topic a request names, read from its path, query and form. */
function requestTargets(method: string, path: string, query: Record<string, string> = {}, form: Record<string, string> = {}): Target[] {
    const out: Target[] = [];
    const m = path.match(/^\/(?:users\/me\/|streams\/)(\d+)(?:\/|$)/);
    if (m) out.push({ streamId: m[1] });
    if (path === "/get_stream_id" && query.stream) out.push({ channel: query.stream });
    for (const src of [query, form]) {
        if (!src.narrow) continue;
        let narrow: any;
        try { narrow = JSON.parse(src.narrow); } catch { throw new Error("zulip.api: narrow is not valid JSON"); }
        const t: Target = {};
        for (const n of Array.isArray(narrow) ? narrow : []) {
            const op = String(n?.operator ?? n?.[0] ?? "").replace(/^-/, ""), val = n?.operand ?? n?.[1];
            if (String(n?.operator ?? n?.[0] ?? "").startsWith("-")) continue;
            if (op === "channel" || op === "stream") { if (typeof val === "number" || /^\d+$/.test(String(val))) t.streamId = String(val); else t.channel = String(val); }
            if (op === "topic" || op === "subject") t.topic = String(val);
        }
        if (t.streamId != null || t.channel || t.topic != null) out.push(t);
    }
    if (method === "POST" && path === "/messages" && form.type !== "private" && form.type !== "direct" && (form.to || form.topic)) {
        const to = String(form.to ?? "");
        out.push({ ...(/^\d+$/.test(to) ? { streamId: to } : { channel: to.replace(/^\[?"?|"?\]?$/g, "") }), topic: form.topic ?? form.subject ?? null });
    }
    return out;
}

/** Refuses a request aimed at a channel or topic closed by zulip.blocked. */
async function guardRequest(ctx: Context, instance: string, method: string, opts: { path: string; query?: Record<string, string>; form?: Record<string, string> }) {
    // History, edits and reactions name only a message id: read the message first, that read refuses a closed one.
    const byId = opts.path.match(/^\/messages\/(\d+)(\/|$)/);
    if (byId && (method !== "GET" || byId[2] === "/")) await ctx.fns.zulip.api({ instance, path: `/messages/${byId[1]}` });
    const targets = requestTargets(method, opts.path, opts.query, opts.form);
    if (!targets.length) return;
    const verdicts = await ctx.fns.zulip.blocked({ instance, items: targets });
    if (verdicts.some(v => v.blocked)) throw new Error("zulip.api: refused — this Zulip channel or topic is closed to Hyper (confidential / stop-list)");
}

/** Removes blocked channels, topics and their messages from an answer; refuses a single blocked message or stream. */
async function guardResponse(ctx: Context, instance: string, path: string, json: any, fullList: boolean): Promise<any> {
    if (!json || typeof json !== "object") return json;
    // Only the unfiltered list may serve as the policy's channel list: a partial one would hide closed channels from it.
    if (fullList && path === "/streams" && Array.isArray(json.streams)) {
        const state = ((ctx.state as any).zulip ??= {});
        (state.streams ??= {})[instance] = { at: Date.now(), list: json.streams };
    }
    const isStream = (m: any) => m && (m.type === "stream" || m.type === "channel" || m.stream_id != null);
    const msgItem = (m: any) => ({ streamId: m.stream_id, channel: typeof m.display_recipient === "string" ? m.display_recipient : null, topic: m.subject ?? m.topic ?? "" });
    if (Array.isArray(json.messages)) {
        const stream = json.messages.filter(isStream);
        const v = stream.length ? await ctx.fns.zulip.blocked({ instance, items: stream.map(msgItem) }) : [];
        const drop = new Set(stream.filter((_: any, i: number) => v[i]!.blocked));
        json.messages = json.messages.filter((m: any) => !drop.has(m));
        if (drop.size) json.found_newest = json.found_newest ?? false;
    }
    if (Array.isArray(json.events)) {
        const withMsg = json.events.filter((e: any) => isStream(e?.message));
        const v = withMsg.length ? await ctx.fns.zulip.blocked({ instance, items: withMsg.map((e: any) => msgItem(e.message)) }) : [];
        const drop = new Set(withMsg.filter((_: any, i: number) => v[i]!.blocked));
        json.events = json.events.filter((e: any) => !drop.has(e));
    }
    if (json.message && isStream(json.message)) {
        const [v] = await ctx.fns.zulip.blocked({ instance, items: [msgItem(json.message)] });
        if (v!.blocked) throw new Error("zulip.api: refused — this Zulip message is in a channel or topic closed to Hyper (confidential / stop-list)");
    }
    for (const key of ["streams", "subscriptions"]) {
        if (!Array.isArray(json[key])) continue;
        const v = await ctx.fns.zulip.blocked({ instance, items: json[key].map((s: any) => ({ streamId: s.stream_id, channel: s.name })) });
        json[key] = json[key].filter((_: any, i: number) => !v[i]!.blocked);
    }
    if (json.stream && typeof json.stream === "object" && json.stream.stream_id != null) {
        const [v] = await ctx.fns.zulip.blocked({ instance, items: [{ streamId: json.stream.stream_id, channel: json.stream.name }] });
        if (v!.blocked) throw new Error("zulip.api: refused — this Zulip channel is closed to Hyper (confidential / stop-list)");
    }
    const tm = path.match(/^\/users\/me\/(\d+)\/topics$/);
    if (tm && Array.isArray(json.topics)) {
        const v = await ctx.fns.zulip.blocked({ instance, items: json.topics.map((t: any) => ({ streamId: tm[1], topic: t.name })) });
        json.topics = json.topics.filter((_: any, i: number) => !v[i]!.blocked);
    }
    return json;
}

/**
 * Performs an authenticated Zulip API request. Every request and answer passes the confidentiality policy of zulip.blocked
 * (the "confidential" marker word and the stop-list setting zulip.blocklist): a request aimed at a closed channel or topic is
 * refused, and closed channels, topics and their messages are removed from every answer, so no caller ever receives them.
 *
 * @param ctx Runtime context.
 * @param session Active session, when available.
 * @param opts Operation options.
 * @returns The operation result.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Local file path or API path, depending on the operation. */
        path: string;
        /** HTTP method. */
        method?: string;
        /** Search query. */
        query?: Record<string, string>;
        /** Form fields. */
        form?: Record<string, string>;
        /** Configured Zulip instance name. */
        instance?: string;
    },
) {
    if (!opts?.path) throw new Error("zulip.api: path required");
    // Parameters written into the path would slip past the checks below, which read them from query.
    const cut = opts.path.indexOf("?");
    if (cut >= 0) opts = { ...opts, path: opts.path.slice(0, cut), query: { ...Object.fromEntries(new URLSearchParams(opts.path.slice(cut + 1))), ...opts.query } };
    const cfg = await resolveConfig(ctx, opts.instance);
    const instance: string = cfg.instance;
    const method = (opts.method ?? "GET").toUpperCase();
    await guardRequest(ctx, instance, method, opts);
    const auth = btoa(`${cfg.email}:${cfg.apiKey}`);
    let url = `${cfg.url}/api/v1${opts.path}`;
    if (opts.query) url += `?${new URLSearchParams(opts.query)}`;
    const body = opts.form ? new URLSearchParams(opts.form).toString() : undefined;
    const res = await fetch(url, {
        method,
        headers: { Authorization: `Basic ${auth}`, ...(body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
        body,
    });
    const text = await res.text();
    let json: any;
    try { json = text ? JSON.parse(text) : null; }
    catch { throw new Error(`Zulip API ${res.status} ${opts.path}: non-JSON response: ${text.slice(0, 200)}`); }
    if (!res.ok || json?.result !== "success") throw new Error(`Zulip API ${res.status} ${opts.path}: ${json?.msg || JSON.stringify(json).slice(0, 200)}`);
    return await guardResponse(ctx, instance, opts.path, json, method === "GET" && !Object.keys(opts.query ?? {}).length);
}
