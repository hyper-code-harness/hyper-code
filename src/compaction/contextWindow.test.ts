import { expect, test } from "bun:test";
import contextWindow from "./contextWindow";

test("Claude 5.6 models have the 1M context window of the 5.5 family; older Claude stays at 200K", () => {
    const w = (model: string) => contextWindow(null as any, null, { model });
    for (const model of ["claude-code:claude-opus-5-6", "anthropic-oauth/gmail:claude-sonnet-5-6", "claude-code:claude-opus-5-5", "claude-code:claude-fable-5-2"]) {
        expect(w(model)).toBe(1_000_000);
    }
    for (const model of ["claude-code:claude-opus-5", "claude-code:claude-sonnet-4-6", "claude-code:claude-fable-5-1"]) {
        expect(w(model)).toBe(200_000);
    }
});
