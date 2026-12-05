import { parseFragment, serialize } from "parse5";

// Assistant HTML is model/Markdown output and may be malformed. parse5 (the browser's own algorithm) closes every
// element inside the answer and drops stray close tags, so one bad answer cannot swallow the rest of the chat. A
// tokenizer error that means the tag itself is garbage (`<strong Why …` without '>') would turn the following prose
// into attributes, so such an answer is shown as plain code instead.
const FATAL_PARSE_ERRORS = new Set([
    "unexpected-character-in-attribute-name",
    "unexpected-equals-sign-before-attribute-name",
    "unexpected-character-in-unquoted-attribute-value",
    "missing-whitespace-between-attributes",
    "unexpected-solidus-in-tag",
    "eof-in-tag",
    "eof-in-comment",
    "eof-in-script-html-comment-like-text",
]);
function balanced(html: string): string | null {
    let fatal = false;
    const fragment = parseFragment(html, { onParseError: (err) => { if (FATAL_PARSE_ERRORS.has(err.code)) fatal = true; } });
    return fatal ? null : serialize(fragment);
}

const SLOT = /<div class="md-snapshot-slot">\uE000([a-z0-9]+)\uE000<\/div>/g;

/**
 * Turns one assistant event into the safe HTML body of the answer — the one path for the web chat and the mobile API.
 *
 * A respondHtml answer (`terminal`) is its stored HTML. Otherwise the Markdown is rendered now with the agent's
 * session, except snapshot blocks (markdown.fenceBlocks): they show the HTML stored when the answer was written
 * (`event.snapshots[hash]`) in a frame marked "snapshot", or their code marked "no snapshot" for older answers — they
 * never run on display. Everything that reaches the browser passes agent.sanitizeHtmlBody; the frame around a
 * snapshot is drawn after it (agent.snapshotFrameDraw). With `interactive` the frame gets a "recompute" button.
 * @param opts.event The assistant event (text, terminal, html, snapshots, ts, idx).
 * @param opts.agentId The agent it belongs to.
 * @param opts.renderSession The agent's render session (agent.renderSession); resolved here when omitted.
 * @param opts.interactive Add the recompute button to snapshot frames (web chat; not mobile). @default false
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    event: any;
    agentId: string;
    renderSession?: Session;
    interactive?: boolean;
}): Promise<string> {
    const ev = opts.event ?? {};
    if (ev.terminal && typeof ev.html === "string") return ctx.fns.agent.sanitizeHtmlBody({ html: ev.html });
    const text = String(ev.text ?? "");
    const session = opts.renderSession ?? await ctx.fns.agent.renderSession({ agentId: opts.agentId });
    const agentCtx: any = Object.create(ctx);
    agentCtx.session = session;
    const workspaceDir = String((session as any)?.agent?.workspaceDir || "") || process.cwd();
    const rendered = await (agentCtx as Context).fns.markdown.render({ source: text, fileBaseDir: workspaceDir, snapshotSlots: true });
    const normalized = balanced(rendered);
    if (normalized == null) return ctx.fns.w.code({ code: text });
    let safe = ctx.fns.agent.sanitizeHtmlBody({ html: normalized });
    if (!safe.includes("md-snapshot-slot")) return safe;

    const blocks = new Map(ctx.fns.markdown.fenceBlocks({ source: text, all: true }).map(b => [b.hash, b]));
    const stored: Record<string, string> = ev.snapshots && typeof ev.snapshots === "object" ? ev.snapshots : {};
    const frames = new Map<string, string>();
    for (const hash of new Set([...safe.matchAll(SLOT)].map(m => m[1]!))) {
        const block = blocks.get(hash);
        if (!block) continue;
        frames.set(hash, await ctx.fns.agent.snapshotFrame({
            agentId: opts.agentId, eventIdx: Number(ev.idx), block, html: typeof stored[hash] === "string" ? stored[hash] : null,
            ts: Number(ev.ts) || undefined, interactive: opts.interactive === true,
        }));
    }
    safe = safe.replace(SLOT, (full, hash) => frames.get(hash) ?? full);
    // A slot that Markdown wrapped in a paragraph (a block inside a list item) is unwrapped by the same replace.
    return safe.replace(/<p>\s*(<figure class="md-snapshot"[\s\S]*?<\/figure>)\s*<\/p>/g, "$1");
}
