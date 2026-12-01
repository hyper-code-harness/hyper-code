/**
 * Waits for the remote agent's answer after hyperchats.send and returns what the chat got since the cursor.
 *
 * Polls the chat's events after `after` (the `cursor` from send) until the agent stops working and has written an
 * answer, or until `waitMs` runs out. Returns the new messages, `done` (the agent finished) and `next` to continue
 * from. For a long task call again with `after: next`, or schedule a wake instead of waiting.
 * @param opts.peer Configured peer name.
 * @param opts.chat Chat id on the remote Hyper.
 * @param opts.after Cursor from hyperchats.send or the `next` of a previous reply/read.
 * @param opts.waitMs How long to wait for the answer. @default 120000 @minimum 0 @maximum 600000
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Configured peer name. */
        peer: string;
        /** Chat id on the remote Hyper. */
        chat: string;
        /** Cursor from hyperchats.send or the `next` of a previous reply/read. */
        after: number;
        /** How long to wait for the answer. @default 120000 @minimum 0 @maximum 600000 */
        waitMs?: number;
    },
): Promise<{ done: boolean; answer: string | null; messages: Array<{ idx: number; ts: number; role: string; author: string | null; text: string }>; next: number; partial: string | null }> {
    const deadline = Date.now() + Math.max(0, Math.min(600_000, opts.waitMs ?? 120_000));
    const seen = new Map<number, { idx: number; ts: number; role: string; author: string | null; text: string }>();
    let next = Math.max(0, Math.floor(opts.after));
    let delay = 1500;
    for (;;) {
        const page = await ctx.fns.hyperchats.read({ peer: opts.peer, chat: opts.chat, after: next, limit: 200 });
        for (const m of page.messages) seen.set(m.idx, m);
        if (page.next > next) next = page.next;
        const messages = [...seen.values()].sort((a, b) => a.idx - b.idx);
        const lastUser = messages.findLastIndex(m => m.role === "user");
        const answers = messages.slice(lastUser + 1).filter(m => m.role === "assistant" && m.text.trim());
        const done = !page.running && answers.length > 0;
        if (done || Date.now() >= deadline) {
            return { done, answer: answers.length ? answers.map(m => m.text).join("\n\n") : null, messages, next, partial: done ? null : page.partial };
        }
        await Bun.sleep(Math.min(delay, Math.max(0, deadline - Date.now())));
        delay = Math.min(5000, delay + 500);
    }
}
