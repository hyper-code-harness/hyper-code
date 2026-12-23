/**
 * Estimates the token size of transcript messages, counting images by provider rules instead of base64 length
 *
 * Text and tool calls are chars/4. An image part (image, image_url, input_image) counts by 28×28 px patches when
 * its size is known, at most 4784; unknown size counts 1600. Base64 payloads never count as
 * text — counted as text, one screenshot looked like 150–330K tokens. Use wherever the context size is estimated
 * (auto-compaction, compaction, self-compaction); the provider's own usage is authoritative when present.
 * @param opts.messages Messages with string or part-array content and optional tool_calls.
 */
export default function (
    _ctx: Context,
    _session: Session | null,
    opts: {
        /** Messages with string or part-array content and optional tool_calls. */
        messages: any[];
    },
): number {
    const IMAGE = 1600;
    const isImage = (p: any) => p && typeof p === "object" && (p.type === "image" || p.type === "image_url" || p.type === "input_image");
    const imageTokens = (p: any) => {
        const w = Number(p.width ?? p.source?.width ?? 0), h = Number(p.height ?? p.source?.height ?? 0);
        return w > 0 && h > 0 ? Math.min(4784, Math.ceil(w / 28) * Math.ceil(h / 28)) : IMAGE;
    };
    const part = (p: any): number => {
        if (typeof p === "string") return p.length / 4;
        if (isImage(p)) return imageTokens(p);
        // A described image goes out as a thumbnail (at most 15×15 patches) with a few lines of text; an old ref goes whole.
        // An image a tool returned is stored as a ref and goes out as it was shown.
        if (p && typeof p === "object" && p.type === "image_ref" && p.view === "shown") return imageTokens(p);
        if (p && typeof p === "object" && p.type === "image_ref") return p.view === "file" ? 100 : p.view === "described" ? 375 : IMAGE;
        if (p && typeof p === "object" && typeof p.text === "string") return p.text.length / 4;
        // Unknown part: its JSON without long base64-looking strings.
        return JSON.stringify(p ?? "").replace(/"[A-Za-z0-9+/=]{1000,}"/g, '""').length / 4;
    };
    const content = (c: any): number => {
        if (c == null) return 0;
        if (typeof c === "string") {
            // Stored rows keep part arrays as JSON text.
            if (c.startsWith("[") && c.includes('"type":"image')) { try { return content(JSON.parse(c)); } catch { /* plain text */ } }
            return c.length / 4;
        }
        if (Array.isArray(c)) return c.reduce((n: number, p: any) => n + part(p), 0);
        return part(c);
    };
    return Math.ceil((opts.messages ?? []).reduce((n: number, m: any) => n + content(m?.content) + (m?.tool_calls?.length ? JSON.stringify(m.tool_calls).length / 4 : 0), 0));
}
