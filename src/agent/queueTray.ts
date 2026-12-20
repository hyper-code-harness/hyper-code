type Model = Parameters<Context["fns"]["agent"]["queueTrayDraw"]>[0];
type Opts = {
    /** Chat whose pending follow-up queue is drawn. */
    agentId: string;
    /** Return the model instead of drawing it — a test reads the data, not the HTML (docs/draw-functions.md). @default false */
    onlyModel?: boolean;
};

/**
 * Draws the live pending-message queue tray shown above the chat composer.
 *
 * The main function of the pair (docs/draw-functions.md): reads pending rows from
 * `agent_message_queue`, formats previews and disambiguated accessible labels, and returns
 * `agent.queueTrayDraw` of that model; with `onlyModel: true` it returns the model itself.
 * Served by GET /agent/:id/queue.
 * @param opts.agentId Chat whose pending follow-up queue is drawn.
 * @param opts.onlyModel Return the model instead of drawing it. @default false
 */
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel: true }): Promise<Model | null>;
export default function (ctx: Context, session: Session | null, opts: Opts & { onlyModel?: false }): Promise<string>;
export default async function (ctx: Context, _session: Session | null, opts: Opts): Promise<string | Model | null> {
    const model = await read();
    return opts.onlyModel ? model : model ? ctx.fns.agent.queueTrayDraw(model) : "";

    async function read(): Promise<Model | null> {
        const agentId = String(opts.agentId ?? "");
        const queued = await ctx.fns.agent.listQueuedMessages({ agentId });
        if (!queued.length) return null;
        const items = queued.map((item) => {
            const raw = item.text.replace(/\s+/g, " ").trim();
            const fileCount = item.attachments.length;
            const fallback = fileCount === 1
                ? item.attachments[0]?.meta?.fileName || "1 attachment"
                : fileCount > 1
                ? `${fileCount} attachments`
                : "(empty)";
            const fullText = raw || fallback;
            const preview = fullText.length > 110 ? `${fullText.slice(0, 109)}…` : fullText;
            const shortForAria = fullText.length > 48 ? `${fullText.slice(0, 47)}…` : fullText;
            const attachmentsLabel = raw && fileCount > 0 ? `+${fileCount} file${fileCount === 1 ? "" : "s"}` : undefined;
            return {
                id: item.id,
                preview,
                fullText,
                rawText: item.text,
                ...(attachmentsLabel ? { attachmentsLabel } : {}),
                editLabel: `Edit queued message: ${shortForAria}`,
                steerLabel: `Steer: ${shortForAria}`,
                removeLabel: `Remove queued message: ${shortForAria}`,
            };
        });
        return {
            agentId,
            heading: `Queued · ${items.length}`,
            hint: "⌘⇧↵ steer next",
            ...(items.length >= 2 ? { steerAllLabel: `Steer all ${items.length} queued messages` } : {}),
            items,
        };
    }
}
