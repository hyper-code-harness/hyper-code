// Anthropic rejects the WHOLE request when one image is larger than 8000 px on
// a side (or 5 MB base64): "messages.N.content.M.image.source.base64.data: At
// least one of the image dimensions exceed max allowed size". Such an image in
// the history (a tall screenshot read by a tool) then breaks every later turn.
// This fits images into the limits on a COPY of the request messages; the
// durable transcript and the files on disk are never touched.

const MAX_SIDE = 8000;
const MAX_BASE64 = 5 * 1024 * 1024;
// Verdicts for every image of a long history (most are "fits", a few bytes
// each), so a turn does not re-decode 100+ screenshots.
const CACHE_LIMIT = 1000;

type Part = { type: string; [key: string]: unknown };
type Fitted = { part: Part; changed: boolean; omitted?: string };

/**
 * Fits oversized images in request messages to Anthropic's image limits
 *
 * Returns a copy of `messages` in which every image part whose width or height exceeds `maxSide` px (default 8000, Anthropic's hard limit) or whose base64 exceeds 5 MB is replaced by a proportionally downscaled copy (longest side `targetSide`, default 2000). An image that cannot be decoded or resized becomes a short text part explaining the omission, so one bad attachment never fails the whole request. Input messages are never mutated; untouched messages keep their identity. Resized results are cached by content hash. Use before converting a transcript for the Anthropic API.
 * @param opts.messages Request messages in canonical form (content as string or content-part array).
 * @param opts.maxSide Largest accepted width or height in pixels. @default 8000 @minimum 100 @maximum 8000
 * @param opts.targetSide Longest side of the downscaled copy in pixels. @default 2000 @minimum 100 @maximum 8000
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Request messages in canonical form (content as string or content-part array). */
        messages: any[];
        /** Largest accepted width or height in pixels. @default 8000 @minimum 100 @maximum 8000 */
        maxSide?: number;
        /** Longest side of the downscaled copy in pixels. @default 2000 @minimum 100 @maximum 8000 */
        targetSide?: number;
    },
): Promise<{ messages: any[]; resized: number; omitted: number }> {
    const maxSide = Math.min(MAX_SIDE, Math.max(100, Math.floor(Number(opts.maxSide ?? MAX_SIDE))));
    const targetSide = Math.min(maxSide, Math.max(100, Math.floor(Number(opts.targetSide ?? 2000))));
    const Image: any = (Bun as any).Image;
    const state: any = ((ctx.state as any).llm ??= {});
    const cache: Map<string, Fitted> = (state.fittedImages ??= new Map());
    let resized = 0, omitted = 0;

    const fit = async (part: Part): Promise<Fitted> => {
        const data = String(part.data ?? "");
        const key = `${Bun.hash(data)}:${maxSide}:${targetSide}`;
        const hit = cache.get(key);
        if (hit) return hit.changed ? hit : { part, changed: false };
        let result: Fitted;
        try {
            if (typeof Image !== "function") throw new Error("Bun.Image is not available");
            const bytes = Buffer.from(data, "base64");
            const meta = await new Image(bytes).metadata();
            const width = Number(meta?.width ?? 0), height = Number(meta?.height ?? 0);
            if (!width || !height) throw new Error("unreadable image dimensions");
            if (width <= maxSide && height <= maxSide && data.length <= MAX_BASE64) {
                result = { part, changed: false };
            } else {
                const format = String(meta.format ?? "");
                const image = new Image(bytes).resize(targetSide, targetSide, { fit: "inside" });
                const [out, mimeType] = format === "jpeg" ? [await image.jpeg({ quality: 85 }).bytes(), "image/jpeg"]
                    : format === "webp" ? [await image.webp().bytes(), "image/webp"]
                    : [await image.png().bytes(), "image/png"];
                const next = Buffer.from(out).toString("base64");
                if (next.length > MAX_BASE64) throw new Error("still larger than 5 MB after resizing");
                result = { part: { ...part, data: next, mimeType }, changed: true };
                ctx.fns.procs.log.info({ event: "llm.fitImages.resized", from: `${width}x${height}`, to: targetSide, bytes: out.length });
            }
        } catch (error: any) {
            const reason = String(error?.message ?? error).slice(0, 160);
            result = { part: { type: "text", text: `[image omitted from the model request: it exceeds the provider's image limits and could not be resized (${reason})]` }, changed: true, omitted: reason };
            ctx.fns.procs.log.warn({ event: "llm.fitImages.omitted", reason });
        }
        cache.set(key, result.changed ? result : { part: { type: "image" }, changed: false });
        if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
        return result;
    };

    const messages: any[] = [];
    for (const message of opts.messages) {
        const content = message?.content;
        if (!Array.isArray(content) || !content.some((p: any) => p?.type === "image" && typeof p.data === "string")) { messages.push(message); continue; }
        let changed = false;
        const parts: Part[] = [];
        for (const p of content) {
            if (p?.type !== "image" || typeof p.data !== "string") { parts.push(p); continue; }
            const r = await fit(p);
            if (r.changed) { changed = true; if (r.omitted) omitted++; else resized++; }
            parts.push(r.part);
        }
        messages.push(changed ? { ...message, content: parts } : message);
    }
    return { messages, resized, omitted };
}
