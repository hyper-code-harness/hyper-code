/**
 * POST /chat/action — runs a selection button or a message menu item (form fields kind, id, agentId, messageIdx,
 * text, requestId) and answers with no body: the result travels in HX-Trigger as `hyper-chat-action` (composer
 * insert, clipboard) and `hyper-toast` (notice or error), which the chat client applies.
 * @param opts.req The form post.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** The form post. */
    req: Request;
}): Promise<Response> {
    const form = await opts.req.formData();
    const field = (name: string) => String(form.get(name) ?? "");
    const kind = field("kind") === "messageaction" ? "messageaction" : "selection";
    const id = field("id");
    const agentId = field("agentId");
    let run: Awaited<ReturnType<typeof ctx.fns.chat.runAction>>;
    try {
        run = await ctx.fns.chat.runAction({ kind, id, agentId, messageIdx: Number(field("messageIdx")) || 0, text: field("text"), requestId: field("requestId") });
    } catch (error: any) {
        return ctx.fns.procs.ui.respond({ status: 400, toast: { message: String(error?.message ?? error), level: "error" } });
    }
    const events: Record<string, unknown> = {};
    const { composer, clipboard } = run.result;
    if (composer?.insert || clipboard) events["hyper-chat-action"] = { agentId, composer: composer ?? null, clipboard: clipboard ?? null };
    if (run.error) events["hyper-toast"] = { message: run.error, level: "error" };
    const ascii = JSON.stringify(events).replace(/[\u007f-\uffff]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
    return new Response("", { status: 200, headers: { "content-type": "text/html; charset=utf-8", ...(Object.keys(events).length ? { "HX-Trigger": ascii } : {}) } });
}
