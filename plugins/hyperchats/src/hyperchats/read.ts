/**
 * Reads a remote chat's history as plain person/agent messages, with a cursor for paging and for new messages.
 *
 * Without cursors returns the newest page. `after` = the `next` of a previous call returns only what came later
 * (use it to follow a conversation); `before` = `older` pages back; `around` = a messageIdx from hyperchats.search.
 * Tool calls are collapsed to one line each unless `tools` is true. Attached files are listed in `files` — fetch one
 * with hyperchats.file. `running` says whether the agent is still working.
 * @param opts.peer Configured peer name.
 * @param opts.chat Chat id on the remote Hyper.
 * @param opts.after Event cursor: return events from this index on (the `next` of a previous read).
 * @param opts.before Event cursor: return events before this index (the `older` of a previous read).
 * @param opts.around Message index to centre the page on (from hyperchats.search).
 * @param opts.limit Maximum events per page. @default 60 @minimum 1 @maximum 200
 * @param opts.tools Include one-line tool calls. @default false
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Configured peer name. */
        peer: string;
        /** Chat id on the remote Hyper. */
        chat: string;
        /** Event cursor: return events from this index on (the `next` of a previous read). */
        after?: number;
        /** Event cursor: return events before this index (the `older` of a previous read). */
        before?: number;
        /** Message index to centre the page on (from hyperchats.search). */
        around?: number;
        /** Maximum events per page. @default 60 @minimum 1 @maximum 200 */
        limit?: number;
        /** Include one-line tool calls. @default false */
        tools?: boolean;
    },
): Promise<{ chat: string; messages: Array<{ idx: number; ts: number; role: "user" | "assistant" | "error" | "tool"; author: string | null; text: string; files?: Array<{ id: string; name: string; mimeType: string; size: number }> }>; next: number; older: number | null; running: boolean; partial: string | null }> {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(opts.chat)) throw new Error("hyperchats: invalid chat id");
    const qs = new URLSearchParams({ limit: String(Math.max(1, Math.min(200, opts.limit ?? 60))) });
    if (opts.after != null) qs.set("after", String(Math.max(0, Math.floor(opts.after))));
    else if (opts.before != null) qs.set("before", String(Math.max(0, Math.floor(opts.before))));
    else if (opts.around != null) qs.set("aroundMessageIdx", String(Math.max(0, Math.floor(opts.around))));
    const body = await ctx.fns.hyperchats.request({ peer: opts.peer, path: `/api/mobile/v1/agents/${encodeURIComponent(opts.chat)}/events?${qs}` });
    const messages = (body.events ?? []).flatMap((e: any) => {
        if (e.type === "user" || e.type === "assistant" || e.type === "error") {
            const text = String(e.text ?? "");
            const files = (Array.isArray(e.attachments) ? e.attachments : []).filter((a: any) => a?.id).map((a: any) => ({ id: String(a.id), name: String(a.name ?? "file"), mimeType: String(a.contentType ?? "application/octet-stream"), size: Number(a.size ?? 0) }));
            return text || files.length || e.type !== "assistant" ? [{ idx: Number(e.idx), ts: Number(e.ts), role: e.type, author: e.type === "user" ? (e.author?.name ?? null) : null, text, ...(files.length ? { files } : {}) }] : [];
        }
        if (opts.tools && e.type === "tool_call") return [{ idx: Number(e.idx), ts: Number(e.ts), role: "tool" as const, author: null, text: String(e.preview ?? e.name ?? "tool") }];
        return [];
    });
    return { chat: opts.chat, messages, next: Number(body.nextAfter ?? 0), older: body.hasOlder ? Number(body.olderBefore) : null, running: body.isRunning === true, partial: body.partial?.text ?? null };
}
