import { describe, expect, test } from "bun:test";
import formatQuote from "./formatQuote";

describe("agent.formatQuote", () => {
    const run = (text: string, messageId?: string | number | null) =>
        formatQuote({} as any, null, { text, messageId });

    test("formats single-line selection without citation", () => {
        expect(run("  hello world  ")).toBe("> hello world\n\n");
    });

    test("formats single-line selection with #m-<idx> citation", () => {
        expect(run("important finding", "m-12")).toBe("> important finding\n> — [#m-12](#m-12)\n\n");
        expect(run("important finding", 12)).toBe("> important finding\n> — [#m-12](#m-12)\n\n");
        expect(run("important finding", "#m-7")).toBe("> important finding\n> — [#m-7](#m-7)\n\n");
    });

    test("formats multi-line selection preserving internal blank lines and normalizing CRLF", () => {
        expect(run("line one\r\n\r\nline two\rline three", "m-4")).toBe(
            "> line one\n>\n> line two\n> line three\n> — [#m-4](#m-4)\n\n",
        );
    });

    test("returns empty string for blank selections and ignores invalid message ids", () => {
        expect(run("   \n\t  ", "m-1")).toBe("");
        expect(run("plain text", "bad-id")).toBe("> plain text\n\n");
        expect(run("plain text", null)).toBe("> plain text\n\n");
    });
});
