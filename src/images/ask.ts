const MAX_IMAGES = 20;

/**
 * Answers a question about image files without putting the images into the current chat
 *
 * Use for a batch of images, or when only a conclusion is needed. By default it is one separate request that sees
 * the images and the question and nothing else, on any configured model that accepts images; the chat keeps its own
 * model. With withChat the question goes to a hidden fork, which knows the whole conversation and always runs on the
 * chat's model (another model would have to read the history again at full price); the fork is archived afterwards.
 * Each image is sent at 1200 px unless size or crop says otherwise. There is no silent fallback to another model.
 * @param opts.images Files to look at, at most 20, each with an optional size or crop as in the read tool.
 * @param opts.question What to find out; include the context the model needs when withChat is off.
 * @param opts.model Provider-qualified model for the separate request. @default the model of the current chat
 * @param opts.withChat Ask a fork that knows this conversation instead of a separate request. @default false
 * @param opts.agent Agent that asks; defaults to the current session agent.
 */
export default async function (ctx: Context, session: Session | null, opts: {
    /** Files to look at, at most 20, each with an optional size or crop as in the read tool. */
    images: Array<{ path: string; size?: number; crop?: types.images.Rect }>;
    /** What to find out; include the context the model needs when withChat is off. */
    question: string;
    /** Provider-qualified model for the separate request. @default the model of the current chat */
    model?: string;
    /** Ask a fork that knows this conversation instead of a separate request. @default false */
    withChat?: boolean;
    /** Agent that asks; defaults to the current session agent. */
    agent?: types.agent.Agent;
}): Promise<{ answer: string; model: string; images: string[]; usage: any }> {
    const question = String(opts.question ?? "").trim();
    const list = Array.isArray(opts.images) ? opts.images : [];
    if (!question) throw new Error("images.ask: question is required");
    if (!list.length || list.length > MAX_IMAGES) throw new Error(`images.ask: pass 1 to ${MAX_IMAGES} images`);
    if (opts.withChat && opts.model) throw new Error("images.ask: a fork always runs on the chat's model; drop model or withChat");
    const agent: any = opts.agent ?? (session as any)?.agent;
    const seen: Awaited<ReturnType<typeof ctx.fns.images.view>>[] = [];
    // One at a time: decoding several large images at once would hold hundreds of megabytes.
    for (const item of list) seen.push(await ctx.fns.images.view({ path: ctx.fns.workspace.resolve({ path: item.path }), size: item.size ?? 1200, crop: item.crop }));
    const total = seen.reduce((n, view) => n + view.image.data.length, 0);
    if (total > 20 * 1024 * 1024) throw new Error("images.ask: the images are over 20 MB together; ask in smaller batches or with a smaller size");
    const captions = seen.map((view, i) => `Image ${i + 1}: ${view.caption}`).join("\n");
    const paths = list.map(item => item.path);

    if (!opts.withChat) {
        const model = String(opts.model ?? agent?.model ?? "").trim() || undefined;
        const r = await ctx.fns.llm.call({ model, user: `${captions}\n\n${question}`, images: seen.map(view => ({ data: view.image.data, mimeType: view.image.mimeType })), noFallback: true, max_tokens: 4096, timeoutMs: 300_000 });
        return { answer: r.text.trim(), model: String(r.model ?? model ?? ""), images: paths, usage: r.usage };
    }

    if (!agent?.id) throw new Error("images.ask: withChat needs an agent");
    if (agent.scratchpad?.imagesAsk) throw new Error("images.ask: this is already a fork that looks at images; open them with read");
    const fork: any = await ctx.fns.session.fork({ id: agent.id, title: `images: ${question.slice(0, 44)}`, visibility: "hidden" });
    try {
        const marked: any = await ctx.fns.session.mutateScratchpad({ id: fork.id, mutate: (scratchpad: Record<string, any>) => { scratchpad.imagesAsk = { hostId: agent.id }; } });
        fork.scratchpad = marked.scratchpad;
        const now = Date.now();
        await ctx.fns.procs.db.run({ sql: "UPDATE agents SET run_state = 'running', run_started_at = ?, updated_at = ? WHERE id = ?", params: [now, now, fork.id] });
        const text = `You are a fork of this chat, made to look at ${seen.length === 1 ? "one image" : `${seen.length} images`} and answer one question. Do not continue the chat's own work and change nothing. Your answer goes back to the chat, which does not see the images.\n${captions}\n\n${question}`;
        const row = await ctx.fns.session.appendMessage({ id: fork.id, message: { role: "user", content: [...seen.map(view => view.image), { type: "text", text }] } as any });
        await ctx.fns.session.syncAgentState({ agent: fork });
        const r: any = await ctx.fns.agent.run({ agent: fork, userText: text, userMessageAlreadyAppended: true });
        // The question stays readable in the archived fork; the image bytes do not stay in the database.
        await ctx.fns.session.updateMessageContent({ id: fork.id, idx: row.idx, content: text });
        const answer = String(r?.text ?? "").trim();
        if (!answer) throw new Error("images.ask: the fork gave no answer");
        return { answer, model: String(fork.model), images: paths, usage: r?.usage ?? null };
    } finally {
        await ctx.fns.procs.db.run({ sql: "UPDATE agents SET run_state = 'idle', run_started_at = NULL, updated_at = ? WHERE id = ?", params: [Date.now(), fork.id] });
        await ctx.fns.session.archive({ id: fork.id });
    }
}
