import { describe, expect, test } from "bun:test";
import compile from "./compile";

const page = (markdown: string, overrides: Record<string, unknown> = {}) => ({
    url: "https://example.test/final",
    title: "Example",
    markdown,
    truncated: false,
    attempts: 2,
    durationMs: 1,
    ...overrides,
});

function context(markdown: string, overrides: Record<string, unknown> = {}) {
    return {
        fns: { websearch: { read: async () => page(markdown, overrides) } },
    } as unknown as Context;
}

describe("websearch.compile", () => {
    test("compiles an article with exact provenance and recoverable links and images", async () => {
        const markdown = "# A story\n\nOpening [source](https://source.test).\n\n> quoted evidence\n\n![chart](https://img.test/chart.png)";
        const result = await compile(context(markdown), null, { url: "https://example.test/start" });
        expect(result.schemaVersion).toBe("websearch.compiled-document/v1");
        expect(result.source).toEqual({ requestedUrl: "https://example.test/start", resolvedUrl: "https://example.test/final", title: "Example", truncated: false, readAttempts: 2 });
        expect(result.blocks.map(block => block.type)).toEqual(["heading", "paragraph", "quote", "image"]);
        expect(result.blocks[0].span).toEqual({ startOffset: 0, endOffset: 9, startLine: 1, endLine: 1 });
        expect(result.blocks[1].type === "paragraph" && result.blocks[1].inlines[1]).toMatchObject({ type: "link", destination: "https://source.test" });
        expect(result.blocks[3]).toMatchObject({ type: "image", destination: "https://img.test/chart.png" });
        for (const block of result.blocks) expect(result.canonicalMarkdown.slice(block.span.startOffset, block.span.endOffset)).toBe(block.markdown);
    });

    test("compiles docs code, tasks, ordered lists, and tables", async () => {
        const markdown = [
            "## API", "", "1. Install", "2. Run", "", "- [x] tested", "- [ ] shipped", "", "```ts", "const n = 1;", "```", "", "| Name | Value |", "| :--- | ----: |", "| one | 1 |",
        ].join("\n");
        const result = await compile(context(markdown), null, { url: "https://docs.test" });
        expect(result.blocks.map(block => block.type)).toEqual(["heading", "list", "list", "code", "table"]);
        expect(result.blocks[1]).toMatchObject({ type: "list", ordered: true, start: 1 });
        expect(result.blocks[2].type === "list" && result.blocks[2].items.map(item => item.checked)).toEqual([true, false]);
        expect(result.blocks[3]).toMatchObject({ type: "code", language: "ts", closed: true, code: "const n = 1;" });
        expect(result.blocks[4]).toMatchObject({ type: "table", align: ["left", "right"], header: ["Name", "Value"], rows: [["one", "1"]] });
    });

    test("handles a table-heavy Hacker News capture without losing repeated rows", async () => {
        const markdown = "| score | title | comments |\n| ---: | --- | ---: |\n| 10 | Same | 2 |\n| 10 | Same | 2 |\n\n[next](https://news.ycombinator.com/news?p=2)";
        const result = await compile(context(markdown), null, { url: "https://news.ycombinator.com" });
        expect(result.blocks[0]).toMatchObject({ type: "table", rows: [["10", "Same", "2"], ["10", "Same", "2"]] });
        expect(result.blocks[1].type).toBe("link");
    });

    test("preserves unclosed fences and malformed tables honestly", async () => {
        const unclosed = await compile(context("```js\nconst broken = true;"), null, { url: "https://bad.test/fence" });
        expect(unclosed.blocks[0]).toMatchObject({ type: "code", fenced: true, closed: false, code: "const broken = true;" });
        const malformed = await compile(context("| a | b |\n| -- | --- |\n| 1 | 2 |"), null, { url: "https://bad.test/table" });
        expect(malformed.blocks[0]).toMatchObject({ type: "raw", reason: "malformed_table" });
        expect(malformed.blocks[0].markdown).toBe(malformed.canonicalMarkdown);
    });

    test("normalizes CRLF and lone CR before offsets, line ranges, and hashing", async () => {
        const result = await compile(context("# One\r\n\rTwo\r\nThree"), null, { url: "https://crlf.test" });
        expect(result.canonicalMarkdown).toBe("# One\n\nTwo\nThree");
        expect(result.blocks[1].span).toEqual({ startOffset: 7, endOffset: 16, startLine: 3, endLine: 4 });
    });

    test("is deterministic for repeated content and changes hash when Markdown changes", async () => {
        const markdown = "Same\n\nSame\n\nSame";
        const first = await compile(context(markdown), null, { url: "https://same.test" });
        const second = await compile(context(markdown), null, { url: "https://same.test" });
        const changed = await compile(context(`${markdown}!`), null, { url: "https://same.test" });
        expect(first).toEqual(second);
        expect(new Set(first.blocks.map(block => block.id)).size).toBe(3);
        expect(first.documentHash).not.toBe(changed.documentHash);
        expect(first.blocks.map(block => block.id)).not.toEqual(changed.blocks.map(block => block.id));
    });

    test("records redirect and truncation metadata without changing canonical content", async () => {
        const result = await compile(context("partial", { url: "https://final.test/article", title: "Final", truncated: true, attempts: 1 }), null, { url: "http://short.test/x" });
        expect(result.source).toEqual({ requestedUrl: "http://short.test/x", resolvedUrl: "https://final.test/article", title: "Final", truncated: true, readAttempts: 1 });
        expect(result.canonicalMarkdown).toBe("partial");
    });

    test("compiles an offline product page without inventing a product schema", async () => {
        const markdown = [
            "# TrailRunner Pro 2 Shoes", "",
            "![TrailRunner Pro 2 in black](https://shop.example.test/images/trp2-black.jpg \"Black colorway\")", "",
            "[Open product page](https://shop.example.test/products/trailrunner-pro-2)", "",
            "**Condition:** New", "", "**Price:** $89.99", "", "**Sale price:** $89.99 (originally $129.99)", "",
            "**Model:** TRP2", "", "**SKU:** SHOE-TRP2-BLK-42", "",
            "Rating: 4.7/5 from [328 verified reviews](https://shop.example.test/products/trailrunner-pro-2#reviews).", "",
            "## Available variants", "", "- Black / EU 42", "- Black / EU 42", "- Blue / EU 43", "",
            "## Specifications", "", "| Specification | Value |", "| :--- | :--- |", "| Upper | Recycled mesh |", "| Weight | 286 g |", "| Drop | 8 mm |", "",
            "## Shipping and availability", "", "In stock — ships within 2 business days.", "",
            "Free standard shipping. [See delivery details](https://shop.example.test/shipping).",
        ].join("\n");
        const first = await compile(context(markdown, {
            url: "https://shop.example.test/products/trailrunner-pro-2?variant=black-42",
            title: "TrailRunner Pro 2 Shoes | Example Shop",
            attempts: 3,
        }), null, { url: "https://shop.example.test/p/trp2" });
        const second = await compile(context(markdown), null, { url: "https://another-request.example/product" });

        expect(first.blocks.map(block => block.type)).toEqual([
            "heading", "image", "link", "paragraph", "paragraph", "paragraph", "paragraph", "paragraph", "paragraph",
            "heading", "list", "heading", "table", "heading", "paragraph", "paragraph",
        ]);
        expect(first.blocks.map(block => first.canonicalMarkdown.slice(block.span.startOffset, block.span.endOffset))).toEqual(
            first.blocks.map(block => block.markdown),
        );
        expect(first.blocks[1]).toMatchObject({
            type: "image", alt: "TrailRunner Pro 2 in black",
            destination: "https://shop.example.test/images/trp2-black.jpg", title: "Black colorway",
        });
        expect(first.blocks[2]).toMatchObject({
            type: "link", label: "Open product page",
            destination: "https://shop.example.test/products/trailrunner-pro-2",
        });
        expect(first.blocks[8]).toMatchObject({
            type: "paragraph",
            text: "Rating: 4.7/5 from [328 verified reviews](https://shop.example.test/products/trailrunner-pro-2#reviews).",
        });
        expect(first.blocks[8].type === "paragraph" && first.blocks[8].inlines[1]).toMatchObject({
            type: "link", label: "328 verified reviews",
            destination: "https://shop.example.test/products/trailrunner-pro-2#reviews",
        });
        expect(first.blocks[10]).toMatchObject({
            type: "list", ordered: false,
            items: [
                { text: "Black / EU 42", markdown: "- Black / EU 42" },
                { text: "Black / EU 42", markdown: "- Black / EU 42" },
                { text: "Blue / EU 43", markdown: "- Blue / EU 43" },
            ],
        });
        expect(first.blocks[12]).toMatchObject({
            type: "table", header: ["Specification", "Value"], align: ["left", "left"],
            rows: [["Upper", "Recycled mesh"], ["Weight", "286 g"], ["Drop", "8 mm"]],
        });
        expect(first.blocks[15].type === "paragraph" && first.blocks[15].inlines[1]).toMatchObject({
            type: "link", label: "See delivery details", destination: "https://shop.example.test/shipping",
        });
        expect(first.documentHash).toBe("3304534c508922dd038ce305eed94a946879669728027a2532d12d18f6eb95c0");
        expect(second.documentHash).toBe(first.documentHash);
        expect(Object.keys(first).sort()).toEqual(["blocks", "canonicalMarkdown", "documentHash", "schemaVersion", "source"]);
        expect(first).not.toHaveProperty("product");
        expect(first).not.toHaveProperty("price");
        expect(first).not.toHaveProperty("variants");
    });

    test("compiles more than 250 lines returned by the websearch.read mock", async () => {
        const markdown = Array.from({ length: 300 }, (_, index) => `Line ${index + 1}: offline catalogue entry`).join("\n\n");
        const result = await compile(context(markdown), null, { url: "https://shop.example.test/catalogue" });
        expect(result.blocks).toHaveLength(300);
        expect(result.blocks[250]).toMatchObject({
            type: "paragraph", markdown: "Line 251: offline catalogue entry",
            span: { startLine: 501, endLine: 501 },
        });
        expect(result.blocks[299]).toMatchObject({
            type: "paragraph", markdown: "Line 300: offline catalogue entry",
            span: { startLine: 599, endLine: 599 },
        });
        for (const block of result.blocks) {
            expect(result.canonicalMarkdown.slice(block.span.startOffset, block.span.endOffset)).toBe(block.markdown);
        }
    });


});
