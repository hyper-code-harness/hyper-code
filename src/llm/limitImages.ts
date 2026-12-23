// How many images one request may carry, by the protocol the request is sent with. A protocol that is not listed has
// no limit of its own. Past 20 images Claude applies a stricter size limit to every one of them, so older ones leave.
// They leave `step` at a time: dropping one per new image would change an old message, and with it the prompt cache,
// on every request.
const LIMITS: Record<string, { max: number; step: number }> = {
    anthropic: { max: 20, step: 10 },
};

/**
 * Keeps the number of images in one model request within what the provider takes
 *
 * The single place that decides which images of a long history are sent. Returns a copy of `messages` in which the
 * oldest images over the limit are replaced by one line of text per message; the stored transcript is never touched
 * and untouched messages keep their identity. The newest message that has images is what the model is asked about
 * now, so its images always stay. Call it on request messages right before the provider's converter.
 * @param opts.messages Request messages in canonical form (content as string or content-part array).
 * @param opts.api Protocol the request is sent with (llm.resolveEndpoint api); it selects the limit.
 * @param opts.max Most images to send, instead of the protocol's own limit. @minimum 1
 * @param opts.step Images leave this many at a time, to keep old messages unchanged between requests. @default the protocol's step, 1 with an explicit max @minimum 1
 */
export default function (_ctx: Context, _session: Session | null, opts: {
    /** Request messages in canonical form (content as string or content-part array). */
    messages: any[];
    /** Protocol the request is sent with (llm.resolveEndpoint api); it selects the limit. */
    api?: string;
    /** Most images to send, instead of the protocol's own limit. @minimum 1 */
    max?: number;
    /** Images leave this many at a time, to keep old messages unchanged between requests. @minimum 1 */
    step?: number;
}): { messages: any[]; omitted: number } {
    const known = LIMITS[String(opts.api ?? "")];
    const max = opts.max === undefined ? known?.max : Math.max(1, Math.floor(Number(opts.max)));
    if (!max) return { messages: opts.messages, omitted: 0 };
    const step = Math.max(1, Math.floor(Number(opts.step ?? (opts.max === undefined ? known?.step : 1) ?? 1)));
    const isImage = (part: any) => part?.type === "image" && typeof part.data === "string" && typeof part.mimeType === "string";
    const count = (message: any) => Array.isArray(message?.content) ? message.content.filter(isImage).length : 0;
    const total = opts.messages.reduce((sum: number, message: any) => sum + count(message), 0);
    const newest = opts.messages.reduce((found: number, message: any) => count(message) || found, 0);
    let left = Math.min(total - newest, Math.max(0, Math.ceil((total - max) / step) * step));
    if (left <= 0) return { messages: opts.messages, omitted: 0 };
    const omitted = left;
    const messages = opts.messages.map((message: any) => {
        if (left <= 0 || !count(message)) return message;
        let gone = 0;
        const content = message.content.filter((part: any) => {
            if (!isImage(part) || left <= 0) return true;
            left--; gone++; return false;
        });
        content.push({ type: "text", text: `[${gone} earlier image${gone === 1 ? "" : "s"} omitted from the model request]` });
        return { ...message, content };
    });
    return { messages, omitted };
}
