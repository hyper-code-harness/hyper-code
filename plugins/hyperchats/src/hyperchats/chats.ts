/**
 * Lists or finds chats on a remote Hyper by title, newest first.
 *
 * Use to find the chat you want to read or write to. `query` matches chat titles (prefix and typo-tolerant, as the
 * remote menu does); for words inside messages use hyperchats.search.
 * @param opts.peer Configured peer name.
 * @param opts.query Text to match against chat titles. @default ""
 * @param opts.limit Maximum chats. @default 30 @minimum 1 @maximum 200
 * @param opts.offset Skip this many chats for paging. @default 0 @minimum 0
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Configured peer name. */
        peer: string;
        /** Text to match against chat titles. @default "" */
        query?: string;
        /** Maximum chats. @default 30 @minimum 1 @maximum 200 */
        limit?: number;
        /** Skip this many chats for paging. @default 0 @minimum 0 */
        offset?: number;
    },
): Promise<{ chats: Array<{ id: string; title: string; project: string | null; runState: string; updatedAt: number }>; hasMore: boolean }> {
    const qs = new URLSearchParams({ limit: String(Math.max(1, Math.min(200, opts.limit ?? 30))), offset: String(Math.max(0, opts.offset ?? 0)) });
    if (opts.query?.trim()) qs.set("q", opts.query.trim());
    const body = await ctx.fns.hyperchats.request({ peer: opts.peer, path: `/api/mobile/v1/agents?${qs}` });
    return {
        chats: (body.agents ?? []).map((a: any) => ({ id: String(a.id), title: String(a.title ?? ""), project: a.projectTitle ?? null, runState: String(a.runState ?? "idle"), updatedAt: Number(a.updatedAt ?? 0) })),
        hasMore: body.hasMore === true,
    };
}
