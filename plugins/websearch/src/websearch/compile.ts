const SCHEMA_VERSION = "websearch.compiled-document/v1" as const;

type Line = { text: string; start: number; end: number; number: number };
type Document = types.websearch.CompiledDocument;
type Block = Document["blocks"][number];
type Span = Block["span"];
type Inline = Extract<Block, { type: "paragraph" }>["inlines"][number];
type ListItem = Extract<Block, { type: "list" }>["items"][number];
type BlockInput = Block extends infer Candidate
    ? Candidate extends Block ? Omit<Candidate, "id" | "order"> : never
    : never;

function sha256(value: string): string {
    return new Bun.CryptoHasher("sha256").update(value).digest("hex");
}

function linesOf(markdown: string): Line[] {
    if (!markdown) return [];
    const lines: Line[] = [];
    let start = 0;
    let number = 1;
    for (let index = 0; index <= markdown.length; index += 1) {
        if (index !== markdown.length && markdown[index] !== "\n") continue;
        lines.push({ text: markdown.slice(start, index), start, end: index, number });
        start = index + 1;
        number += 1;
    }
    return lines;
}

function spanOf(lines: Line[], from: number, to: number): Span {
    return {
        startOffset: lines[from]!.start,
        endOffset: lines[to]!.end,
        startLine: lines[from]!.number,
        endLine: lines[to]!.number,
    };
}

function destination(value: string): { destination: string; title: string | null } {
    const trimmed = value.trim();
    const match = trimmed.match(/^(?:<([^>]+)>|(\S+?))(?:\s+["']([^"']*)["'])?$/);
    if (!match) return { destination: trimmed, title: null };
    return { destination: match[1]! ?? match[2]! ?? "", title: match[3]! ?? null };
}

function inlinesOf(text: string, absoluteStart: number): Inline[] {
    const inlines: Inline[] = [];
    const pattern = /(!?)\[([^\]\n]*)\]\(([^)\n]+)\)/g;
    let cursor = 0;
    for (const match of text.matchAll(pattern)) {
        const index = match.index ?? 0;
        if (index > cursor) {
            inlines.push({ type: "text", value: text.slice(cursor, index), startOffset: absoluteStart + cursor, endOffset: absoluteStart + index });
        }
        const target = destination(match[3]!);
        const common = {
            destination: target.destination,
            title: target.title,
            startOffset: absoluteStart + index,
            endOffset: absoluteStart + index + match[0]!.length,
        };
        if (match[1]!) inlines.push({ type: "image", alt: match[2]!, ...common });
        else inlines.push({ type: "link", label: match[2]!, ...common });
        cursor = index + match[0]!.length;
    }
    if (cursor < text.length) {
        inlines.push({ type: "text", value: text.slice(cursor), startOffset: absoluteStart + cursor, endOffset: absoluteStart + text.length });
    }
    if (inlines.length === 0 && text.length > 0) {
        inlines.push({ type: "text", value: text, startOffset: absoluteStart, endOffset: absoluteStart + text.length });
    }
    return inlines;
}

function splitTableRow(line: string): string[] {
    let value = line.trim();
    if (value.startsWith("|")) value = value.slice(1);
    if (value.endsWith("|") && !value.endsWith("\\|")) value = value.slice(0, -1);
    const cells: string[] = [];
    let cell = "";
    let escaped = false;
    for (const char of value) {
        if (escaped) {
            cell += char === "|" ? "|" : `\\${char}`;
            escaped = false;
        } else if (char === "\\") {
            escaped = true;
        } else if (char === "|") {
            cells.push(cell.trim());
            cell = "";
        } else {
            cell += char;
        }
    }
    if (escaped) cell += "\\";
    cells.push(cell.trim());
    return cells;
}

function tableAlignment(line: string): Array<"left" | "center" | "right" | null> | null {
    const cells = splitTableRow(line);
    if (cells.length === 0 || cells.some(cell => !/^:?-{3,}:?$/.test(cell))) return null;
    return cells.map((cell) => cell.startsWith(":") && cell.endsWith(":") ? "center" : cell.endsWith(":") ? "right" : cell.startsWith(":") ? "left" : null);
}

function isFence(line: string): RegExpMatchArray | null {
    return line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
}

function isList(line: string): RegExpMatchArray | null {
    return line.match(/^(\s{0,3})([-+*]|(\d+)[.)])\s+(.*)$/);
}

function startsBlock(lines: Line[], index: number): boolean {
    const text = lines[index]!?.text ?? "";
    return /^ {0,3}#{1,6}(?:\s+|$)/.test(text)
        || Boolean(isFence(text))
        || /^ {0,3}>/.test(text)
        || Boolean(isList(text))
        || /^(?: {4}|\t)/.test(text)
        || /^\s*</.test(text)
        || (index + 1 < lines.length && text.includes("|") && tableAlignment(lines[index + 1]!.text) !== null);
}

function compileBlocks(markdown: string): Block[] {
    const lines = linesOf(markdown);
    const blocks: Block[] = [];
    const add = (block: BlockInput) => {
        const order = blocks.length;
        const typed = block as Block;
        blocks.push({ ...typed, id: `b${order}-${sha256(`${typed.type}\0${typed.span.startOffset}\0${typed.markdown}`).slice(0, 16)}`, order } as Block);
    };
    let index = 0;
    while (index < lines.length) {
        if (lines[index]!.text.trim() === "") { index += 1; continue; }
        const start = index;
        const heading = lines[index]!.text.match(/^ {0,3}(#{1,6})(?:\s+(.*)|\s*)$/);
        if (heading) {
            const text = (heading[2]! ?? "").replace(/\s+#+\s*$/, "");
            const textAt = lines[index]!.text.indexOf(text, heading[1]!.length);
            const span = spanOf(lines, index, index);
            add({ type: "heading", span, markdown: markdown.slice(span.startOffset, span.endOffset), level: heading[1]!.length, text, inlines: inlinesOf(text, lines[index]!.start + Math.max(0, textAt)) });
            index += 1;
            continue;
        }

        const fence = isFence(lines[index]!.text);
        if (fence) {
            const marker = fence[1]!;
            const info = fence[2]!.trim();
            let closed = false;
            index += 1;
            while (index < lines.length) {
                const close = lines[index]!.text.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
                if (close && close[1]![0] === marker[0]! && close[1]!.length >= marker.length) { closed = true; index += 1; break; }
                index += 1;
            }
            const end = Math.max(start, index - 1);
            const span = spanOf(lines, start, end);
            const bodyStart = lines[start]!.end < markdown.length ? lines[start]!.end + 1 : lines[start]!.end;
            const bodyEnd = closed ? Math.max(bodyStart, lines[end]!.start - 1) : span.endOffset;
            add({ type: "code", span, markdown: markdown.slice(span.startOffset, span.endOffset), fenced: true, closed, language: info ? info.split(/\s+/)[0]! : null, code: markdown.slice(bodyStart, bodyEnd) });
            continue;
        }

        if (/^(?: {4}|\t)/.test(lines[index]!.text)) {
            while (index + 1 < lines.length && (/^(?: {4}|\t)/.test(lines[index + 1]!.text) || lines[index + 1]!.text === "")) index += 1;
            const span = spanOf(lines, start, index);
            const code = lines.slice(start, index + 1).map(line => line.text.replace(/^(?: {4}|\t)/, "")).join("\n");
            add({ type: "code", span, markdown: markdown.slice(span.startOffset, span.endOffset), fenced: false, closed: true, language: null, code });
            index += 1;
            continue;
        }

        if (/^ {0,3}>/.test(lines[index]!.text)) {
            while (index + 1 < lines.length && /^ {0,3}>/.test(lines[index + 1]!.text)) index += 1;
            const span = spanOf(lines, start, index);
            add({ type: "quote", span, markdown: markdown.slice(span.startOffset, span.endOffset), text: lines.slice(start, index + 1).map(line => line.text.replace(/^ {0,3}> ?/, "")).join("\n") });
            index += 1;
            continue;
        }

        const list = isList(lines[index]!.text);
        if (list) {
            const ordered = Boolean(list[3]!);
            const items: ListItem[] = [];
            while (index < lines.length) {
                const itemStart = index;
                const match = isList(lines[index]!.text);
                if (!match || Boolean(match[3]!) !== ordered) break;
                index += 1;
                while (index < lines.length && lines[index]!.text.trim() !== "" && !isList(lines[index]!.text) && !startsBlock(lines, index)) index += 1;
                const itemEnd = index - 1;
                const itemSpan = spanOf(lines, itemStart, itemEnd);
                const task = match[4]!.match(/^\[([ xX])\]\s+(.*)$/);
                const firstText = task ? task[2]! : match[4]!;
                const continuation = lines.slice(itemStart + 1, itemEnd + 1).map(line => line.text.trim()).join("\n");
                const text = continuation ? `${firstText}\n${continuation}` : firstText;
                const itemOrder = items.length;
                const itemMarkdown = markdown.slice(itemSpan.startOffset, itemSpan.endOffset);
                items.push({
                    type: "list_item",
                    id: `b${blocks.length}-i${itemOrder}-${sha256(`${itemSpan.startOffset}\0${itemMarkdown}`).slice(0, 12)}`,
                    order: itemOrder,
                    span: itemSpan,
                    markdown: itemMarkdown,
                    marker: match[2]!,
                    checked: task ? task[1]!.toLowerCase() === "x" : null,
                    text,
                    inlines: inlinesOf(firstText, lines[itemStart]!.start + lines[itemStart]!.text.indexOf(firstText)),
                });
            }
            const end = items[items.length - 1]!.span.endLine - 1;
            const span = spanOf(lines, start, end);
            add({ type: "list", span, markdown: markdown.slice(span.startOffset, span.endOffset), ordered, start: ordered ? Number(list[3]!) : null, items });
            continue;
        }

        if (index + 1 < lines.length && lines[index]!.text.includes("|") && lines[index + 1]!.text.includes("|")) {
            const align = tableAlignment(lines[index + 1]!.text);
            if (align) {
                const header = splitTableRow(lines[index]!.text);
                index += 2;
                const rows: string[][] = [];
                while (index < lines.length && lines[index]!.text.includes("|") && lines[index]!.text.trim() !== "") {
                    rows.push(splitTableRow(lines[index]!.text));
                    index += 1;
                }
                const end = index - 1;
                const span = spanOf(lines, start, end);
                add({ type: "table", span, markdown: markdown.slice(span.startOffset, span.endOffset), align, header, rows });
                continue;
            }
            if (/^\s*\|?\s*:?-+/.test(lines[index + 1]!.text)) {
                index += 2;
                while (index < lines.length && lines[index]!.text.includes("|") && lines[index]!.text.trim() !== "") index += 1;
                const span = spanOf(lines, start, index - 1);
                add({ type: "raw", span, markdown: markdown.slice(span.startOffset, span.endOffset), reason: "malformed_table" });
                continue;
            }
        }

        if (/^\s*</.test(lines[index]!.text)) {
            while (index + 1 < lines.length && lines[index + 1]!.text.trim() !== "") index += 1;
            const span = spanOf(lines, start, index);
            add({ type: "raw", span, markdown: markdown.slice(span.startOffset, span.endOffset), reason: "html" });
            index += 1;
            continue;
        }

        index += 1;
        while (index < lines.length && lines[index]!.text.trim() !== "" && !startsBlock(lines, index)) index += 1;
        const end = index - 1;
        const span = spanOf(lines, start, end);
        const raw = markdown.slice(span.startOffset, span.endOffset);
        const text = lines.slice(start, end + 1).map(line => line.text).join("\n");
        const inlines = inlinesOf(text, span.startOffset);
        if (inlines.length === 1 && inlines[0]!!.type === "link" && inlines[0]!!.startOffset === span.startOffset && inlines[0]!!.endOffset === span.endOffset) {
            add({ type: "link", span, markdown: raw, label: inlines[0]!!.label, destination: inlines[0]!!.destination, title: inlines[0]!!.title });
        } else if (inlines.length === 1 && inlines[0]!!.type === "image" && inlines[0]!!.startOffset === span.startOffset && inlines[0]!!.endOffset === span.endOffset) {
            add({ type: "image", span, markdown: raw, alt: inlines[0]!!.alt, destination: inlines[0]!!.destination, title: inlines[0]!!.title });
        } else {
            add({ type: "paragraph", span, markdown: raw, text, inlines });
        }
    }
    return blocks;
}

/**
 * Reads one public page and deterministically compiles its captured Markdown into a typed, provenance-preserving block document without an LLM.
 *
 * Use when downstream code needs stable block IDs, exact Markdown offsets and line ranges, or structured headings, lists, quotes, code, tables, links, and images. The compiler only interprets syntax recoverable from websearch.read Markdown; malformed or unsupported constructs remain canonical Markdown and may be emitted as raw blocks. It never claims DOM selectors because the reader does not expose them.
 *
 * @param opts.url Public HTTP or HTTPS page to read and compile.
 * @param opts.maxChars Maximum captured Markdown characters passed through websearch.read. @default 50000 @minimum 1000 @maximum 50000
 * @param opts.settleMs Delay after navigation before the first page snapshot. @default 600 @minimum 0 @maximum 10000
 * @param opts.stabilizeMs Pause between snapshots while captured content is growing. @default 700 @minimum 0 @maximum 5000
 * @param opts.maxAttempts Maximum snapshots used to stabilize the page capture. @default 4 @minimum 1 @maximum 10
 * @param opts.readable Prefer article/main content over the full page body. @default true
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Public HTTP or HTTPS page to read and compile. */
        url: string;
        /** Maximum captured Markdown characters passed through websearch.read. @default 50000 @minimum 1000 @maximum 50000 */
        maxChars?: number;
        /** Delay after navigation before the first page snapshot. @default 600 @minimum 0 @maximum 10000 */
        settleMs?: number;
        /** Pause between snapshots while captured content is growing. @default 700 @minimum 0 @maximum 5000 */
        stabilizeMs?: number;
        /** Maximum snapshots used to stabilize the page capture. @default 4 @minimum 1 @maximum 10 */
        maxAttempts?: number;
        /** Prefer article/main content over the full page body. @default true */
        readable?: boolean;
    },
): Promise<types.websearch.CompiledDocument> {
    const requestedUrl = String(opts.url ?? "").trim();
    if (!/^https?:\/\//i.test(requestedUrl)) throw new Error("websearch.compile: url must be HTTP or HTTPS");
    const page = await ctx.fns.websearch.read({
        url: requestedUrl,
        maxChars: opts.maxChars ?? 50_000,
        settleMs: opts.settleMs,
        stabilizeMs: opts.stabilizeMs,
        maxAttempts: opts.maxAttempts,
        readable: opts.readable,
    });
    const canonicalMarkdown = String(page.markdown ?? "").replace(/\r\n?/g, "\n");
    return {
        schemaVersion: SCHEMA_VERSION,
        source: {
            requestedUrl,
            resolvedUrl: page.url,
            title: page.title,
            truncated: page.truncated,
            readAttempts: page.attempts,
        },
        canonicalMarkdown,
        documentHash: sha256(canonicalMarkdown),
        blocks: compileBlocks(canonicalMarkdown),
    };
}
