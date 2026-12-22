/**
 * Runs a `/name args` chat command typed by a person, or says the text is not one.
 *
 * Called by agent.submitMessage before anything is written. Returns null when the text does not start with a
 * registered command name or alias (an unknown `/x` stays an ordinary message). Otherwise runs the command once per
 * requestId, shows its notice as a toast and opens its canvas, and returns what it asked to send to the agent.
 * A throw is reported as a red toast and the message is not sent.
 * @param opts.agentId Chat the command was typed in.
 * @param opts.text The whole message as typed.
 * @param opts.requestId Idempotency key; a repeat with the same key returns the first outcome without running again.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** Chat the command was typed in. */
        agentId: string;
        /** The whole message as typed. */
        text: string;
        /** Idempotency key; a repeat with the same key returns the first outcome without running again. */
        requestId?: string;
    },
): Promise<null | { command: string; message: string | null; error: string | null }> {
    const match = /^\/([a-z][a-z0-9-]*)(?:\s+([\s\S]*))?$/i.exec(String(opts.text ?? "").trim());
    if (!match) return null;
    const name = match[1]!.toLowerCase();
    const command: types.chat.RegisteredCommand | undefined = (ctx.state as any).chat?.commands?.[name];
    if (!command) return null;
    const requestId = String(opts.requestId ?? "").trim();
    const runs: Map<string, Promise<{ command: string; message: string | null; error: string | null }>> = (((ctx.state as any).chat ??= {}).commandRuns ??= new Map());
    const key = requestId ? `${opts.agentId}:${requestId}` : "";
    if (key && runs.has(key)) return await runs.get(key)!;
    const outcome = (async () => {
        const input: types.chat.CommandInput = { agentId: opts.agentId, name, args: String(match[2] ?? "").trim(), text: String(opts.text).trim(), requestId };
        try {
            let timer: ReturnType<typeof setTimeout> | undefined;
            const result = await Promise.race([
                Promise.resolve(command.run(ctx, session, input)),
                new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`/${name} took longer than 30 s`)), 30_000); }),
            ]).finally(() => clearTimeout(timer));
            if (result?.notice) ctx.fns.ui.notify({ agentId: opts.agentId, message: String(result.notice) });
            if (result?.canvas) await ctx.fns.canvas.show({ agentId: opts.agentId, args: result.canvas as any });
            const message = result?.message != null && String(result.message).trim() ? String(result.message).trim() : null;
            return { command: command.id, message, error: null };
        } catch (error: any) {
            const text = `/${name}: ${String(error?.message ?? error)}`;
            ctx.fns.ui.notify({ agentId: opts.agentId, message: text, level: "error" });
            ctx.fns.procs.log.warn({ event: "chat.command.failed", msg: text, agentId: opts.agentId });
            return { command: command.id, message: null, error: text };
        }
    })();
    if (key) {
        runs.set(key, outcome);
        if (runs.size > 500) runs.delete(runs.keys().next().value as string);
    }
    return await outcome;
}
