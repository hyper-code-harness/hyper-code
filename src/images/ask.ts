const MAX_IMAGES = 20;
const MAX_BASE64 = 20 * 1024 * 1024;
const TIMEOUT_MS = 300_000;
/** Looks at the images when the chat runs on a model llm.call cannot send images to. */
const EYES = "claude-code:claude-sonnet-5-6";

/**
 * Answers a question about image files without putting the images into the current chat
 *
 * Use for a batch of images, or when only a conclusion is needed. By default it is one separate request that sees
 * the images and the question and nothing else, on any configured model that accepts images; the chat keeps its own
 * model. A chat model this request cannot send images to (Cursor, Antigravity, Google Ultra) is replaced by Claude
 * Sonnet 5.6 when no model is named; the result says which model answered. With withChat it is one request with the whole conversation in front, always on the chat's model (another
 * model would have to read the history again at full price). Either way nothing is stored, no tool runs, and stopping
 * the calling tool stops the request. Each image is sent at 1200 px unless size or crop says otherwise. Paths are local
 * to the Hyper machine. A named model is never replaced by another.
 * @param opts.images Files to look at, at most 20, each with an optional size or crop as in the read tool.
 * @param opts.question What to find out; include the context the model needs when withChat is off.
 * @param opts.model Provider-qualified model for the separate request. @default the model of the current chat, or Claude Sonnet 5.6 when that one cannot take images here
 * @param opts.withChat Send the question with this whole conversation instead of alone. @default false
 * @param opts.agent Agent that asks; defaults to the current session agent.
 */
export default async function (ctx: Context, session: Session | null, opts: {
    /** Files to look at, at most 20, each with an optional size or crop as in the read tool. */
    images: Array<{ path: string; size?: number; crop?: types.images.Rect }>;
    /** What to find out; include the context the model needs when withChat is off. */
    question: string;
    /** Provider-qualified model for the separate request. @default the model of the current chat */
    model?: string;
    /** Send the question with this whole conversation instead of alone. @default false */
    withChat?: boolean;
    /** Agent that asks; defaults to the current session agent. */
    agent?: types.agent.Agent;
}): Promise<{ answer: string; model: string; images: string[]; usage: any }> {
    const question = String(opts.question ?? "").trim();
    const list = Array.isArray(opts.images) ? opts.images : [];
    if (!question) throw new Error("images.ask: question is required");
    if (!list.length || list.length > MAX_IMAGES) throw new Error(`images.ask: pass 1 to ${MAX_IMAGES} images`);
    if (opts.withChat && opts.model) throw new Error("images.ask: withChat always runs on the chat's model; drop model or withChat");
    const agent: any = opts.agent ?? (session as any)?.agent;
    const seen: Awaited<ReturnType<typeof ctx.fns.images.view>>[] = [];
    // One at a time: decoding several large images at once would hold hundreds of megabytes.
    let total = 0;
    for (const item of list) {
        const view = await ctx.fns.images.view({ path: ctx.fns.workspace.resolve({ path: item.path }), size: item.size ?? 1200, crop: item.crop });
        total += view.image.data.length;
        if (total > MAX_BASE64) throw new Error("images.ask: the images are over 20 MB together; ask in smaller batches or with a smaller size");
        seen.push(view);
    }
    const captions = seen.map((view, i) => `Image ${i + 1}: ${view.caption}`).join("\n");
    const paths = list.map(item => item.path);
    // tools.call puts the Stop signal of the calling tool on ctx.
    const stop: AbortSignal | undefined = (ctx as any).signal;

    if (!opts.withChat) {
        let model = String(opts.model ?? agent?.model ?? "").trim() || undefined;
        if (!opts.model && model && !["anthropic", "responses", "openai", "mock"].includes((await ctx.fns.llm.resolveEndpoint({ model })).api)) model = EYES;
        const r = await ctx.fns.llm.call({ model, user: `${captions}\n\n${question}`, images: seen.map(view => ({ data: view.image.data, mimeType: view.image.mimeType })), noFallback: true, max_tokens: 4096, timeoutMs: TIMEOUT_MS, signal: stop });
        return { answer: r.text.trim(), model: String(r.model ?? model ?? ""), images: paths, usage: r.usage };
    }

    if (!agent?.id) throw new Error("images.ask: withChat needs an agent");
    const { api } = await ctx.fns.llm.resolveEndpoint({ model: agent.model });
    if (!["anthropic", "responses", "openai", "interactions", "mock"].includes(api)) throw new Error(`images.ask: ${agent.model} cannot take images; ask without withChat and name a model`);
    const text = `[images.ask] Look at the ${seen.length === 1 ? "image" : `${seen.length} images`} above and answer one question, using what you know from this chat. Answer in text only: tools are not run in this request, and the chat's own work does not continue here.\n${captions}\n\n${question}`;
    // A copy of the agent for this request only: same id, model, prompt and history, so the provider reads the chat from
    // its cache. Nothing is stored and no tool call is executed.
    const once: any = { ...agent, scratchpad: { ...(agent.scratchpad ?? {}) }, requestTail: [{ role: "user", content: [...seen.map(view => view.image), { type: "text", text }] }] };
    const r: any = await ctx.fns.llm.stream({ agent: once, signal: AbortSignal.any([AbortSignal.timeout(TIMEOUT_MS), ...(stop ? [stop] : [])]) });
    const answer = String(r?.text ?? "").trim();
    if (!answer) throw new Error("images.ask: the model gave no text answer");
    return { answer, model: String(agent.model), images: paths, usage: r?.usage ?? null };
}
