/**
 * Returns a bounded transcript event page for the native mobile chat. `aroundMessageIdx=N` (a mention's messageIdx) returns the
 * page centred on the event of that message, with `targetEventIdx` to scroll to and `hasNewer` when the tail is not in the page.
 */
export default async function (ctx: Context, _session: Session | null, opts: { req: Request; params: Record<string, string> }) {
    const id = opts.params.id!;
    const exists = ((await ctx.fns.procs.db.select({ sql: "SELECT 1 FROM agents WHERE id = ?", params: [id] })) as any[])[0];
    if (!exists) return Response.json({ error: "not_found", message: "Agent not found" }, { status: 404 });

    const url = new URL(opts.req.url);
    const afterRaw = url.searchParams.get("after");
    const beforeRaw = url.searchParams.get("before");
    const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") ?? 80) || 80));
    const maxIdx = await ctx.fns.session.getMaxEventIdx({ id });
    // Initial chat load is a backwards page ending at the current tail. Asking
    // getEvents from index zero with a limit returns the *oldest* page, which
    // made a newly opened native chat look reversed/stale and then advanced its
    // polling cursor past the unseen middle. Explicit `after` remains the live
    // incremental path; explicit `before` remains older-history pagination.
    // A mention points at a message index; find the transcript event that rendered it.
    const aroundRaw = url.searchParams.get("aroundMessageIdx");
    let targetEventIdx: number | null = null;
    if (aroundRaw != null && /^\d+$/.test(aroundRaw)) {
        // Compare the number, not the JSON text: a payload rewritten through jsonb writes `"messageIdx": 5` with a space.
        const rows = await ctx.fns.procs.db.select({
            sql: `SELECT idx FROM events WHERE agent_id = ? AND type IN ('user', 'assistant')
                    AND CASE WHEN payload IS JSON OBJECT THEN payload::jsonb->>'messageIdx' END = ?
                  ORDER BY idx ASC LIMIT 1`,
            params: [id, String(Number(aroundRaw))],
        }) as any[];
        targetEventIdx = rows[0] ? Number(rows[0].idx) : null;
    }
    const events = targetEventIdx != null
        ? await ctx.fns.session.getEvents({ id, fromIdx: Math.max(0, targetEventIdx - Math.floor(limit / 2)), limit })
        : beforeRaw != null
        ? await ctx.fns.session.getEvents({ id, beforeIdx: Math.max(0, Number(beforeRaw) || 0), limit })
        : afterRaw != null
            ? await ctx.fns.session.getEvents({ id, fromIdx: Math.max(0, Number(afterRaw) || 0), limit })
            : await ctx.fns.session.getEvents({ id, beforeIdx: maxIdx + 1, limit });
    const status = ((await ctx.fns.procs.db.select({ sql: "SELECT run_state, next_run_at, last_error FROM agents WHERE id = ?", params: [id] })) as any[])[0];
    const isRunning = status?.run_state === "running" || status?.run_state === "claimed" || status?.next_run_at != null;

    const toolPreview = (name: string, args: any): string => {
        const value = args && typeof args === "object" ? args : {};
        const first = (...keys: string[]) => keys.map((key) => value[key]).find((item) => typeof item === "string" && item.length > 0);
        const basename = (path: string) => path.replace(/\\/g, "/").split("/").filter(Boolean).pop() || path;
        switch (name) {
            case "read": return `Read ${basename(first("path", "file") || "file")}`;
            case "write": return `Write ${basename(first("path", "file") || "file")}`;
            case "edit": return `Edit ${basename(first("path", "file") || "file")}`;
            case "grep": return `Search ${first("pattern", "query") || "files"}`;
            case "find": return `Find ${first("pattern", "query") || "files"}`;
            case "bash": return `Run ${first("command")?.split("\n")[0] || "command"}`;
            case "eval": return `Evaluate ${first("code")?.split("\n")[0] || "code"}`;
            default: {
                const subject = first("path", "file", "query", "name", "id", "url");
                return subject ? `${name} ${subject}` : name;
            }
        }
    };

    const authors = new Map<string, Awaited<ReturnType<typeof ctx.fns.auth.author>>>();
    for (const event of events) {
        if (event.type !== "user" || typeof event.actor !== "string" || authors.has(event.actor)) continue;
        authors.set(event.actor, await ctx.fns.auth.author({ userId: event.actor }));
    }

    const mentioned = new Map<number, string[]>();
    for (const event of events) {
        if ((event.type === "user" || event.type === "assistant") && typeof event.text === "string" && event.text.includes("@")) {
            mentioned.set(Number(event.idx), await ctx.fns.mentions.parse({ text: event.text }));
        }
    }


    // Event payloads keep data, not markup. The answer's HTML comes from the same path as the web chat (agent.answerHtml):
    // rendered with the agent's session, snapshot blocks from their stored original, everything sanitized.
    const renderSession = events.some((event: any) => event.type === "assistant" && !event.terminal) ? await ctx.fns.agent.renderSession({ agentId: id }) : undefined;
    const answerHtml = new Map<number, string>();
    for (const event of events as any[]) if (event.type === "assistant") answerHtml.set(Number(event.idx), await ctx.fns.agent.answerHtml({ event, agentId: id, renderSession }));
    // Chips of shown canvas tabs, only for a client that asks (?canvas=1): an older app draws an unknown event as an empty row.
    const withCanvas = url.searchParams.get("canvas") === "1";
    const mobileEvents = events
        .filter((event: any) => ["user", "assistant", "error", "tool_call", "tool_result", "stop"].includes(String(event.type)) || (withCanvas && event.type === "canvas_shown"))
        .map((event: any) => ({
            idx: Number(event.idx),
            ts: Number(event.ts),
            type: String(event.type),
            text: typeof event.text === "string" ? event.text : (typeof event.error === "string" ? event.error : null),
            mentions: mentioned.get(Number(event.idx)) ?? [],
            html: answerHtml.get(Number(event.idx)) ?? null,
            author: typeof event.actor === "string" ? authors.get(event.actor) ?? null : null,
            name: typeof event.name === "string" ? event.name : null,
            preview: event.type === "tool_call"
                ? toolPreview(String(event.name || "Tool"), event.args)
                : (typeof event.text === "string" ? event.text.slice(0, 180) : null),
            isError: event.isError === true,
            ...(event.type === "canvas_shown" ? { canvas: { itemId: Number(event.itemId), kind: String(event.kind ?? ""), title: String(event.title ?? "Canvas") } } : {}),
            attachments: Array.isArray(event.attachments) ? event.attachments.map((attachment: any) => ({
                id: attachment.id == null ? null : String(attachment.id),
                name: attachment.name ?? attachment.fileName ?? null,
                contentType: attachment.contentType ?? attachment.mimeType ?? null,
                size: attachment.size == null ? null : Number(attachment.size),
            })) : [],
        }));

    const liveAgent = (ctx.state as any).agent?.[id];
    const stream = liveAgent?.scratchpad?.mobileStream;
    const partial = isRunning && typeof stream?.text === "string" && stream.text.length > 0
        ? { text: stream.text, revision: Number(stream.revision ?? 0), startedAt: Number(stream.startedAt ?? Date.now()) }
        : null;

    return Response.json({
        version: 1,
        agentId: id,
        events: mobileEvents,
        // A page around a mention may end before the tail: continue from its last event, not past the unseen middle.
        nextAfter: targetEventIdx != null && events.length ? Number(events[events.length - 1]!.idx) + 1 : maxIdx + 1,
        targetEventIdx,
        hasNewer: targetEventIdx != null && events.length > 0 && Number(events[events.length - 1]!.idx) < maxIdx,
        olderBefore: events.length > 0 ? Number(events[0]?.idx ?? 0) : null,
        hasOlder: events.length > 0 && Number(events[0]?.idx ?? 0) > 0,
        isRunning,
        runState: status?.run_state || "idle",
        lastError: status?.last_error || null,
        partial,
    });
}
