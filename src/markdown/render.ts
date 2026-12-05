import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";

const ENTITIES: Record<string, string> = {
    "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": "\"", "&#39;": "'", "&#x27;": "'",
};
function decode(s: string): string {
    return s.replace(/&(amp|lt|gt|quot|#39|#x27);/g, (m) => ENTITIES[m] ?? m);
}

function escapeHtml(value: unknown): string {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function frontmatterTable(source: string): { source: string; html: string } | null {
    const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(source);
    if (!match) return null;
    try {
        const data = Bun.YAML.parse(match[1]!) as Record<string, unknown>;
        if (!data || Array.isArray(data) || typeof data !== "object") return null;
        const rows = Object.entries(data).map(([key, value]) => {
            const shown = typeof value === "string" ? value : Bun.YAML.stringify(value).trim();
            return `<tr><th>${escapeHtml(key)}</th><td>${escapeHtml(shown)}</td></tr>`;
        }).join("");
        const html = rows ? `<div class="md-frontmatter"><table><tbody>${rows}</tbody></table></div>` : "";
        return { source: source.slice(match[0].length), html };
    } catch {
        return null;
    }
}


// A fenced block whose language some `$fence_<lang>.ts` answers is replaced by
// that renderer's HTML before Markdown parsing; the rest stay code blocks and
// are highlighted below. A renderer that throws leaves its block as code.
// With `snapshotSlots` a block that is a snapshot of the world (markdown.fenceBlocks) does not run: it becomes a slot
// the chat fills with the HTML the answer stored when it was written.
async function preprocessFences(ctx: Context, session: Session | null, text: string, snapshotSlots: boolean): Promise<string> {
    const fences = (ctx.state as any)?.markdown?.fences as types.markdown.State["fences"];
    if (!fences || Object.keys(fences).length === 0) return text;
    const blocks = ctx.fns.markdown.fenceBlocks({ source: text });
    if (blocks.length === 0) return text;
    let out = text;
    for (const block of blocks.reverse()) {
        if (snapshotSlots && block.snapshot) {
            out = out.slice(0, block.start) + `\n${block.indent}<div class="md-snapshot-slot">${SLOT}${block.hash}${SLOT}</div>\n` + out.slice(block.end);
            continue;
        }
        try {
            const html = await fences[block.lang]!.render(ctx, session, { source: block.source, lang: block.lang, info: block.info });
            if (typeof html !== "string" || !html) continue;
            out = out.slice(0, block.start) + indentLines(html, block.indent) + out.slice(block.end);
        } catch {
            continue;
        }
    }
    return out;
}

/** A block inside a list item keeps its indent on every line, or Markdown would end the item at the HTML. */
function indentLines(html: string, indent: string): string {
    return indent ? html.split("\n").map(line => indent + line).join("\n") : html;
}

/** Marks a snapshot slot: private-use characters survive Markdown and the HTML sanitizer as ordinary text. */
const SLOT = "\uE000";

function isFilePath(path: string, baseDir: string): boolean {
    const under = (root: string) => !!root && root !== "/" && (path === root || path.startsWith(root.replace(/\/+$/, "") + "/"));
    if (under(resolve(baseDir)) || under(homedir())) return true;
    try { return existsSync(path); } catch { return false; }
}

function rewriteFileLinks(html: string, baseDir: string): string {
    return html.replace(/<a\b([^>]*?)\bhref="([^"]*)"([^>]*)>/gi, (full, before, href, after) => {
        const decoded = decode(String(href));
        let decodedUrl: string;
        try { decodedUrl = decodeURI(decoded); } catch { decodedUrl = decoded; }
        if (!decodedUrl || /^[a-z][a-z0-9+.-]*:/i.test(decodedUrl) || decodedUrl.startsWith("//") || decodedUrl.startsWith("#") || decodedUrl.startsWith("?") || decodedUrl.startsWith("/files/")) return full;
        const match = /^([^?#]*)([?#].*)?$/.exec(decodedUrl);
        const pathPart = match?.[1] ?? decodedUrl;
        const suffix = match?.[2] ?? "";
        // A root path is a file only when it is one: inside the workspace or home, or present on disk.
        // Anything else — /agent/<id>, /rpc/…, /llms — is a page of this app and keeps its link.
        if (pathPart.startsWith("/") && !isFilePath(pathPart, baseDir)) return full;
        const absolute = pathPart.startsWith("/") ? pathPart : resolve(baseDir, pathPart);
        const encoded = absolute.split("/").filter(Boolean).map(encodeURIComponent).join("/");
        return `<a${before}href="/files/absolute/${encoded}${escapeHtml(suffix)}"${after}>`;
    });
}


// GitHub-Flavored Markdown recognizes plain URLs, www-hosts and email
// addresses outside links/code. Bun's CommonMark renderer does not, so apply
// the extension to HTML text nodes after parsing; existing links and code stay untouched.
function autolinkTextNodes(html: string): string {
    const excluded = new Set(["a", "code", "pre", "script", "style"]);
    const stack: string[] = [];
    return html.split(/(<[^>]+>)/g).map(part => {
        if (part.startsWith("<")) {
            const close = /^<\s*\/\s*([a-z0-9-]+)/i.exec(part)?.[1]?.toLowerCase();
            const open = /^<\s*([a-z0-9-]+)/i.exec(part)?.[1]?.toLowerCase();
            if (close) {
                const at = stack.lastIndexOf(close);
                if (at >= 0) stack.splice(at, 1);
            } else if (open && excluded.has(open) && !/\/\s*>$/.test(part)) stack.push(open);
            return part;
        }
        return stack.length ? part : linkifyText(part);
    }).join("");
}

function linkifyText(text: string): string {
    const re = /(?:https?:\/\/|www\.)[a-z0-9](?:[a-z0-9_-]*\.)+[a-z0-9_-]+[^\s<]*|[a-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*\.)+[a-z]{2,}/gi;
    return text.replace(re, raw => {
        let value = raw;
        let trailing = "";
        while (/[?!.,:*_~]$/.test(value)) { trailing = value.slice(-1) + trailing; value = value.slice(0, -1); }
        while (value.endsWith(")") && (value.match(/\)/g)?.length ?? 0) > (value.match(/\(/g)?.length ?? 0)) {
            trailing = ")" + trailing;
            value = value.slice(0, -1);
        }
        const email = !/^(?:https?:\/\/|www\.)/i.test(value);
        const href = email ? `mailto:${value}` : /^www\./i.test(value) ? `http://${value}` : value;
        return `<a href="${escapeHtml(href)}">${value}</a>${trailing}`;
    });
}


/**
 * Renders Markdown to highlighted HTML; fenced blocks whose language has a `$fence_<lang>` renderer (such as mermaid) become diagrams.
 *
 * Fence renderers get the caller's session, so a block that reads files resolves them against the agent's workspace.
 * @param opts.source Markdown source.
 * @param opts.fileBaseDir Resolve ordinary Markdown links as local files relative to this directory.
 * @param opts.snapshotSlots Leave snapshot blocks as slots instead of running them. @default false
 */
export default async function (ctx: Context, session: Session | null, opts: { source: string; /** Resolve ordinary Markdown links as local files relative to this directory. */ fileBaseDir?: string;
    /** Do not run snapshot blocks (markdown.fenceBlocks): leave `<div class="md-snapshot-slot">\uE000<hash>\uE000</div>` for the caller to fill with the stored original. @default false */
    snapshotSlots?: boolean }): Promise<string> {
    let source = opts.source;
    const frontmatter = frontmatterTable(source);
    if (frontmatter) source = frontmatter.source;
    source = await preprocessFences(ctx, session, source, opts.snapshotSlots === true);
    let html = autolinkTextNodes(Bun.markdown.html(source));
    const re = /<pre><code class="language-([^"]+)">([\s\S]*?)<\/code><\/pre>/g;
    const replacements: Array<{ full: string; pretty: string }> = [];
    for (const m of html.matchAll(re)) {
        const [full, lang, raw] = m;
        const pretty = await ctx.fns.markdown.highlight({ code: decode(raw!), lang: lang! });
        replacements.push({ full: full!, pretty });
    }
    for (const { full, pretty } of replacements) html = html.replace(full, pretty);
    if (opts.fileBaseDir) html = rewriteFileLinks(html, opts.fileBaseDir);
    return (frontmatter?.html ?? "") + html;
}
