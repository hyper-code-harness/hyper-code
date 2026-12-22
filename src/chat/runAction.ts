/**
 * Runs one chat action — a button over selected text or a message menu item — and returns what the chat should do.
 *
 * Use from POST /chat/action. Resolves the action by kind and id, reads the message text when the input has none,
 * caps selected text at 16 KB, runs it with a 30 s limit, opens a canvas tab and raises a notice when asked, and
 * remembers the outcome per agent and requestId so a repeated press runs once. A throw becomes `error` (and a log
 * line); the caller shows it as a red toast.
 * @param opts.kind Selection button or message menu item.
 * @param opts.id Registered action id, e.g. "quote" or "side.aside".
 * @param opts.agentId Chat the action was pressed in.
 * @param opts.messageIdx Index of the message it was pressed on.
 * @param opts.text Selected text; for a message action the message's own text is read when empty.
 * @param opts.requestId Idempotency key of the press. @default ""
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Selection button or message menu item. */
        kind: "selection" | "messageaction";
        /** Registered action id, e.g. "quote" or "side.aside". */
        id: string;
        /** Chat the action was pressed in. */
        agentId: string;
        /** Index of the message it was pressed on. */
        messageIdx: number;
        /** Selected text; for a message action the message's own text is read when empty. */
        text?: string;
        /** Idempotency key of the press. @default "" */
        requestId?: string;
    },
): Promise<{ action: string; result: types.chat.ChatActionResult; error: string | null }> {
    const action: types.chat.RegisteredChatAction | undefined = (ctx.state as any).chat?.actions?.[opts.kind]?.[opts.id];
    if (!action) throw new Error(`no ${opts.kind} action ${opts.id}`);
    if (!opts.agentId) throw new Error("chat action: agentId is required");
    const requestId = String(opts.requestId ?? "").trim();
    const runs: Map<string, Promise<any>> = (((ctx.state as any).chat ??= {}).actionRuns ??= new Map());
    const key = requestId ? `${opts.agentId}:${requestId}` : "";
    if (key && runs.has(key)) return await runs.get(key)!;
    const outcome = (async () => {
        let text = String(opts.text ?? "");
        if (!text && opts.kind === "messageaction") text = await messageText(ctx, opts.agentId, opts.messageIdx);
        if (text.length > 16_384) text = text.slice(0, 16_384);
        const input: types.chat.ChatActionInput = { kind: opts.kind, agentId: opts.agentId, messageIdx: Number(opts.messageIdx), text, requestId };
        try {
            let timer: ReturnType<typeof setTimeout> | undefined;
            const result = (await Promise.race([
                Promise.resolve(action.run(ctx, session, input)),
                new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${action.label} took longer than 30 s`)), 30_000); }),
            ]).finally(() => clearTimeout(timer))) ?? {};
            if (result.notice) ctx.fns.ui.notify({ agentId: opts.agentId, message: String(result.notice) });
            if (result.canvas) await ctx.fns.canvas.show({ agentId: opts.agentId, args: result.canvas as any });
            return { action: action.id, result, error: null };
        } catch (error: any) {
            const message = `${action.label}: ${String(error?.message ?? error)}`;
            ctx.fns.procs.log.warn({ event: "chat.action.failed", msg: message, agentId: opts.agentId, action: action.id });
            return { action: action.id, result: {}, error: message };
        }
    })();
    if (key) {
        runs.set(key, outcome);
        if (runs.size > 500) runs.delete(runs.keys().next().value as string);
    }
    return await outcome;
}

// The plain text of one stored message: a string, or the text parts of a multi-part content.
async function messageText(ctx: Context, agentId: string, idx: number): Promise<string> {
    const rows = await ctx.fns.procs.db.select({ sql: "SELECT content FROM messages WHERE agent_id = ? AND idx = ?", params: [agentId, Number(idx)] }) as any[];
    let content: any = rows[0]?.content ?? "";
    if (typeof content === "string" && /^\s*[\[{]/.test(content)) { try { content = JSON.parse(content); } catch { /* plain text */ } }
    if (typeof content === "string") return content;
    if (Array.isArray(content)) return content.filter((p: any) => p?.type === "text").map((p: any) => String(p.text ?? "")).join("\n");
    return String(content?.text ?? "");
}
