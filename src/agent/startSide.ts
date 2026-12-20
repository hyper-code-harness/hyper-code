const MAX_QUOTE_CHARS = 16_384;

/**
 * Creates a hidden side-fork of an agent, opens it in the parent's canvas, and optionally submits a question.
 *
 * The side chat inherits the parent's transcript and model configuration without modifying the parent's
 * messages, events, or run schedule. Because it is stored with `visibility: "hidden"` and `meta.kind = "side"`,
 * it stays out of the main sidebar rail and delegated team list while remaining discoverable through the
 * parent's canvas tabs and `$chatcard_sides` card. Triggering a side chat from inside an existing side chat
 * attaches the new tab to the root parent's canvas so nested side-chat iframes never open recursively.
 * @param opts.id Parent agent identifier.
 * @param opts.quote Optional selected message excerpt to quote in the side chat (capped at 16,384 chars).
 * @param opts.messageId Optional source message id (e.g. `m-12`) for the quote citation.
 * @param opts.question Optional immediate question to submit to the side chat (used by `/side` and `/btw`).
 * @param opts.title Optional explicit title for the side chat and its canvas tab.
 * @param opts.debounceMs Optional debounce delay when submitting `question`.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Parent agent identifier. */
        id: string;
        /** Optional selected message excerpt to quote in the side chat. */
        quote?: string;
        /** Optional source message id (e.g. `m-12`) for the quote citation. */
        messageId?: string;
        /** Optional immediate question to submit to the side chat (used by `/side` and `/btw`). */
        question?: string;
        /** Optional explicit title for the side chat and its canvas tab. */
        title?: string;
        /** Optional debounce delay when submitting `question`. */
        debounceMs?: number;
    },
): Promise<{ agent: types.agent.Agent; tab: types.canvas.Shown }> {
    const parentId = String(opts.id ?? "").trim();
    const parent = (ctx.state as any).agent?.[parentId] ?? await ctx.fns.session.load({ id: parentId });
    if (!parent) throw Object.assign(new Error(`agent not found: ${parentId}`), { code: "not_found" });

    const hostParent = await resolveHostParent(ctx, parent);
    const quote = String(opts.quote ?? "").trim().slice(0, MAX_QUOTE_CHARS).trimEnd();
    const messageId = String(opts.messageId ?? "").trim();
    const question = String(opts.question ?? "").trim();
    const formattedQuote = quote ? ctx.fns.agent.formatQuote({ text: quote, messageId: messageId || undefined }) : "";
    const title = buildSideTitle(opts.title, question, quote, parent.title || parent.id);

    const child = await ctx.fns.session.fork({ id: parent.id, title, visibility: "hidden" });
    child.meta = { ...(child.meta ?? {}), kind: "side" };
    child.scratchpad = {
        ...(child.scratchpad ?? {}),
        side: {
            parentId: hostParent.id,
            ...(quote ? { quote } : {}),
            ...(messageId ? { messageId } : {}),
            createdAt: Date.now(),
        },
    };
    await ctx.fns.session.save({ agent: child });

    if (question) {
        const text = formattedQuote ? `${formattedQuote}${question}` : question;
        await ctx.fns.agent.submitMessage({
            agentId: child.id,
            text,
            ...(opts.debounceMs != null ? { debounceMs: opts.debounceMs } : { debounceMs: 0 }),
        });
    }

    const tab = await ctx.fns.canvas.show({
        agentId: hostParent.id,
        kind: "agent.side",
        args: { sideAgentId: child.id },
        title,
    });

    return { agent: child, tab };
}

async function resolveHostParent(ctx: Context, parent: types.agent.Agent): Promise<types.agent.Agent> {
    if (parent.meta?.kind !== "side") return parent;
    const rootId = String((parent.scratchpad as any)?.side?.parentId ?? "").trim();
    if (!rootId || rootId === parent.id) return parent;
    const root = (ctx.state as any).agent?.[rootId] ?? await ctx.fns.session.load({ id: rootId });
    return root ?? parent;
}

function buildSideTitle(explicit: string | undefined, question: string, quote: string, fallback: string): string {
    const given = String(explicit ?? "").trim();
    if (given) return given.slice(0, 80);
    const seed = (question || quote).replace(/\s+/g, " ").trim();
    if (seed) return `Side: ${seed.slice(0, 44)}${seed.length > 44 ? "…" : ""}`;
    return `Side: ${String(fallback || "chat").slice(0, 44)}`;
}
