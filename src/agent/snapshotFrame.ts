/**
 * Builds the frame of one snapshot block of an answer: its stored original, its code when none was stored, or the block run again now.
 *
 * `mode: "live"` runs the block's renderer right now with the agent's session and shows that result, marked as not
 * saved; nothing is written. Every body passes agent.sanitizeHtmlBody before the frame (agent.snapshotFrameDraw)
 * is drawn around it. Without `interactive` there is no button (mobile).
 * @param opts.agentId The agent whose answer holds the block.
 * @param opts.eventIdx Index of the assistant event, for the button.
 * @param opts.block The block (markdown.fenceBlocks entry).
 * @param opts.html The stored original HTML, or null when the answer predates snapshots.
 * @param opts.ts When the answer was written.
 * @param opts.mode Show the original (default) or run the block now.
 * @param opts.interactive Draw the button. @default false
 * @param opts.renderSession The agent's render session, for `live`; resolved when omitted.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    agentId: string;
    eventIdx: number;
    block: { lang: string; info: string; source: string; hash: string };
    html: string | null;
    ts?: number;
    mode?: "original" | "live";
    interactive?: boolean;
    renderSession?: Session;
}): Promise<string> {
    const { block } = opts;
    const post = "/agent/" + encodeURIComponent(opts.agentId) + "/snapshot";
    const vals = (mode: "original" | "live") => ({ idx: String(opts.eventIdx), hash: block.hash, mode });
    const button = (label: string, mode: "original" | "live") => opts.interactive ? { label, post, vals: vals(mode) } : undefined;
    const code = () => ctx.fns.w.code({ code: block.source, lang: block.lang });

    if (opts.mode === "live") {
        const fence = ((ctx.state as any)?.markdown?.fences as types.markdown.State["fences"])?.[block.lang];
        const back = button(opts.html != null ? "show original" : "show code", "original");
        if (!fence) return ctx.fns.agent.snapshotFrameDraw({ state: "failed", lang: block.lang, caption: "no renderer for this block now", body: await code(), action: back });
        try {
            const session = opts.renderSession ?? await ctx.fns.agent.renderSession({ agentId: opts.agentId });
            const html = await fence.render(ctx, session, { source: block.source, lang: block.lang, info: block.info });
            if (typeof html !== "string" || !html) throw new Error("empty");
            return ctx.fns.agent.snapshotFrameDraw({ state: "live", lang: block.lang, caption: "computed now · not saved", body: ctx.fns.agent.sanitizeHtmlBody({ html }), action: back });
        } catch (error: any) {
            const reason = String(error?.message ?? error).split("\n")[0]!.slice(0, 160);
            return ctx.fns.agent.snapshotFrameDraw({ state: "failed", lang: block.lang, caption: "recompute failed: " + reason, body: await code(), action: back });
        }
    }
    if (opts.html != null) {
        return ctx.fns.agent.snapshotFrameDraw({ state: "original", lang: block.lang, caption: "snapshot", ts: opts.ts, body: ctx.fns.agent.sanitizeHtmlBody({ html: opts.html }), action: button("recompute now", "live") });
    }
    return ctx.fns.agent.snapshotFrameDraw({ state: "missing", lang: block.lang, caption: "no snapshot — shown as code", body: await code(), action: button("compute now", "live") });
}
