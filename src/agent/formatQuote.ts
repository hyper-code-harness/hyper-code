/**
 * Formats selected chat message text as a Markdown blockquote with an optional message citation.
 *
 * Normalizes line endings, trims outer whitespace, prefixes every line with `>` so multi-line
 * selections stay one continuous blockquote, and appends a `#m-<idx>` anchor link when a valid
 * message identifier is provided.
 * @param opts.text Selected plain text to quote.
 * @param opts.messageId Optional source message element id (e.g. `m-12`) or numeric index.
 */
export default function (
    _ctx: Context,
    _session: Session | null,
    opts: {
        /** Selected plain text to quote. */
        text: string;
        /** Optional source message element id (e.g. `m-12`) or numeric index. */
        messageId?: string | number | null;
    },
): string {
    const cleaned = String(opts.text ?? "").replace(/\r\n?/g, "\n").trim();
    if (!cleaned) return "";
    const lines = cleaned.split("\n").map(line => (line.length > 0 ? `> ${line}` : ">"));
    const ref = normalizeMessageRef(opts.messageId);
    if (ref) lines.push(`> — [#${ref}](#${ref})`);
    return `${lines.join("\n")}\n\n`;
}

function normalizeMessageRef(raw: string | number | null | undefined): string | null {
    if (raw == null) return null;
    const text = String(raw).trim();
    if (/^\d+$/.test(text)) return `m-${text}`;
    const match = /^#?(m-\d+)$/.exec(text);
    return match ? match[1]! : null;
}
