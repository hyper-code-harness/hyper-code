export type SourceSpan = {
    /** Zero-based inclusive UTF-16 offset in canonicalMarkdown. */
    startOffset: number;
    /** Zero-based exclusive UTF-16 offset in canonicalMarkdown. */
    endOffset: number;
    /** One-based inclusive line number in canonicalMarkdown. */
    startLine: number;
    /** One-based inclusive line number in canonicalMarkdown. */
    endLine: number;
};

export type CompiledInline =
    | { type: "text"; value: string; startOffset: number; endOffset: number }
    | { type: "link"; label: string; destination: string; title: string | null; startOffset: number; endOffset: number }
    | { type: "image"; alt: string; destination: string; title: string | null; startOffset: number; endOffset: number };

export type CompiledListItem = {
    type: "list_item";
    id: string;
    order: number;
    span: SourceSpan;
    markdown: string;
    marker: string;
    checked: boolean | null;
    text: string;
    inlines: CompiledInline[];
};

export type CompiledBlock =
    | { type: "heading"; id: string; order: number; span: SourceSpan; markdown: string; level: number; text: string; inlines: CompiledInline[] }
    | { type: "paragraph"; id: string; order: number; span: SourceSpan; markdown: string; text: string; inlines: CompiledInline[] }
    | { type: "list"; id: string; order: number; span: SourceSpan; markdown: string; ordered: boolean; start: number | null; items: CompiledListItem[] }
    | { type: "quote"; id: string; order: number; span: SourceSpan; markdown: string; text: string }
    | { type: "code"; id: string; order: number; span: SourceSpan; markdown: string; fenced: boolean; closed: boolean; language: string | null; code: string }
    | { type: "table"; id: string; order: number; span: SourceSpan; markdown: string; align: Array<"left" | "center" | "right" | null>; header: string[]; rows: string[][] }
    | { type: "link"; id: string; order: number; span: SourceSpan; markdown: string; label: string; destination: string; title: string | null }
    | { type: "image"; id: string; order: number; span: SourceSpan; markdown: string; alt: string; destination: string; title: string | null }
    | { type: "raw"; id: string; order: number; span: SourceSpan; markdown: string; reason: "html" | "malformed_table" | "unrecognized" };

/** Deterministic, provenance-preserving IR compiled from one browser Markdown capture. */
export type CompiledDocument = {
    schemaVersion: "websearch.compiled-document/v1";
    source: {
        requestedUrl: string;
        resolvedUrl: string;
        title: string;
        truncated: boolean;
        readAttempts: number;
    };
    /** LF-normalized Markdown captured from browser.snapshot. */
    canonicalMarkdown: string;
    /** Lowercase SHA-256 of canonicalMarkdown only. */
    documentHash: string;
    blocks: CompiledBlock[];
};
