// The fenced blocks of a Markdown text that some `$fence_<lang>.ts` renders, in order. One parser for everyone who
// needs to find a block again — markdown.render, markdown.snapshotFences and the chat's "recompute" route — so the
// hash a snapshot is stored under is the hash it is looked up by.
// A fence may be indented (a block inside a list item): its body loses that indent, so the hash is the same as unindented.
const FENCE = /^([ \t]*)(`{3,}|~{3,})[ \t]*([A-Za-z][\w+-]*)([^\n]*)\n([\s\S]*?)^[ \t]*\2[ \t]*$/gm;

function dedent(body: string, indent: string): string {
    if (!indent) return body;
    return body.split("\n").map(line => line.startsWith(indent) ? line.slice(indent.length) : line.replace(/^[ \t]+/, "")).join("\n");
}

/**
 * Lists the fenced blocks of Markdown that a `$fence_<lang>` renderer answers, with a stable hash and whether each is a snapshot.
 *
 * A snapshot block draws something that depends on the world outside its text (code it runs, a database, files): a chat
 * answer keeps its original HTML instead of rendering it again. `all: true` also lists blocks no renderer answers
 * (their `snapshot` is false), so a stored snapshot is still found after its plugin is gone.
 * @param opts.source Markdown text.
 * @param opts.all Include blocks whose language no renderer answers. @default false
 */
export default function (ctx: Context, _session: Session | null, opts: { source: string; all?: boolean }): Array<{
    /** Fence language, lower-case. */
    lang: string;
    /** The rest of the opening fence line, trimmed. */
    info: string;
    /** The block's body, trimmed. */
    source: string;
    /** Stable id of the block: a hash of language, info and body. */
    hash: string;
    /** Start of the whole block (fences included) in the text. */
    start: number;
    /** End of the whole block in the text. */
    end: number;
    /** Whitespace before the opening fence (a block inside a list item); empty at top level. */
    indent: string;
    /** The block draws a snapshot of the world (its renderer says so for this block). */
    snapshot: boolean;
}> {
    const fences = (ctx.state as any)?.markdown?.fences as types.markdown.State["fences"] ?? {};
    const out = [];
    for (const m of String(opts.source ?? "").matchAll(FENCE)) {
        const lang = m[3]!.toLowerCase();
        const fence = fences[lang];
        if (!fence && !opts.all) continue;
        const indent = m[1] ?? "";
        const info = (m[4] ?? "").trim();
        const source = dedent(m[5] ?? "", indent).replace(/\n$/, "").trim();
        let snapshot = false;
        try {
            snapshot = typeof fence?.snapshot === "function" ? fence.snapshot({ source, info }) === true : fence?.snapshot === true;
        } catch {
            snapshot = false;
        }
        out.push({ lang, info, source, hash: Bun.hash(lang + "\n" + info + "\n" + source).toString(36), start: m.index!, end: m.index! + m[0]!.length, indent, snapshot });
    }
    return out;
}
