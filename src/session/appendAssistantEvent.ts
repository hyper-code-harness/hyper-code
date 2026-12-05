/**
 * Append assistant event for the runtime.
 *
 * Stores the Markdown text only: the chat renders it on every read (agent.answerHtml). `html` is kept only for a
 * respondHtml answer (`terminal: true`), whose HTML is the answer itself and cannot be rebuilt from the text.
 * `snapshots` keeps the HTML of blocks whose picture depends on the world (markdown.snapshotFences), by block hash.
 */
export default async function (ctx: Context, _session: Session | null, opts: {
        /** Agent identifier. */
id: string;
        /** Payload used by the operation. */
payload: { text: string; html?: string; terminal?: boolean; usage?: any; messageIdx?: number; instructionIndicators?: { statusLine?: string | null }; snapshots?: Record<string, string> };
        /** Ts used by the operation. */
ts?: number }) {
    const { html, ...payload } = opts.payload;
    return ctx.fns.session.appendEventWithHtml({ id: opts.id, type: "assistant", payload: payload.terminal ? { ...payload, html } : payload, ts: opts.ts });
}
