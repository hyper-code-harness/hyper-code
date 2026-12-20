import { describe, expect, test } from "bun:test";
import { mkTestCtx } from "../_testCtx.entry";

describe("GET /settings and POST /settings/env", () => {
    test("renders all 5 API key rows with explicit labels, autocomplete=off, hints, and status dots", async () => {
        const ctx = await mkTestCtx();
        ctx.env.OPENAI_API_KEY = "sk-test-openai";
        ctx.env.GROQ_API_KEY = "gsk-test-groq";
        delete ctx.env.ANTHROPIC_API_KEY;
        delete ctx.env.KIMI_API_KEY;
        delete ctx.env.OPENROUTER_API_KEY;

        const res = await ctx.fns.procs.http.dispatch({ url: "/settings" });
        expect(res.status).toBe(200);
        const html = await res.text();

        expect(html).toContain('data-page="settings"');
        expect(html).toContain("data-settings-keys");
        expect(html).toContain('class="w-card"');

        const providers = [
            { slug: "openai", label: "OpenAI", key: "OPENAI_API_KEY", hint: "openai:gpt-…", set: true },
            { slug: "anthropic", label: "Anthropic", key: "ANTHROPIC_API_KEY", hint: "anthropic:claude-…", set: false },
            { slug: "kimi", label: "Kimi (Moonshot)", key: "KIMI_API_KEY", hint: "kimi:kimi-k2-…", set: false },
            { slug: "groq", label: "Groq", key: "GROQ_API_KEY", hint: "groq:llama-…", set: true },
            { slug: "openrouter", label: "OpenRouter", key: "OPENROUTER_API_KEY", hint: "openrouter:…", set: false },
        ];

        for (const p of providers) {
            expect(html).toContain(`for="env-key-${p.slug}"`);
            expect(html).toContain(`id="env-key-${p.slug}"`);
            expect(html).toContain(`aria-describedby="env-hint-${p.slug}"`);
            expect(html).toContain(`id="env-hint-${p.slug}" class="settings-key-prefix">${p.hint}</span>`);
            expect(html).toContain(`aria-label="Save ${p.label} API key"`);
            if (p.set) {
                expect(html).toContain(`aria-label="Clear ${p.label} API key"`);
                expect(html).toContain(`data-action="clear-env" data-id="${p.key}"`);
            } else {
                expect(html).not.toContain(`aria-label="Clear ${p.label} API key"`);
            }
        }

        // Every API key input disables autocomplete and text correction and uses Hyper's .w-input class.
        const keyInputs = html.match(/<input class="w-input settings-key-field"[^>]*>/g) ?? [];
        expect(keyInputs.length).toBe(5);
        for (const tag of keyInputs) {
            expect(tag).toContain('type="password"');
            expect(tag).toContain('autocomplete="off"');
            expect(tag).toContain('autocorrect="off"');
            expect(tag).toContain('autocapitalize="none"');
            expect(tag).toContain('spellcheck="false"');
        }

        // Clean status labels (Set / Not set) replace the legacy floating em-dash separator.
        expect(html).toContain('data-status="set"');
        expect(html).toContain('data-status="unset"');
        expect(html).toContain(">Set</span>");
        expect(html).toContain(">Not set</span>");
        expect(html).not.toContain(">—</span>");

        // Save button appears before Clear in DOM order so pressing Enter saves rather than clears.
        const openaiStart = html.indexOf('data-provider="openai"');
        const openaiEnd = html.indexOf("</form>", openaiStart);
        const openaiForm = html.slice(openaiStart, openaiEnd);
        expect(openaiForm.indexOf('data-action="save-env"')).toBeLessThan(openaiForm.indexOf('data-action="clear-env"'));

        // Subscription sections share the same .w-card framing and .w-dot status indicators.
        expect(html).toContain("Kimi coding subscription");
        expect(html).toContain("Codex (ChatGPT subscription)");
        expect(html).toContain('data-action="kimi-login"');
        expect(html).toContain('data-action="codex-login"');
    });

    test("POST /settings/env saves, preserves on empty Save, clears on clear=1, and rejects disallowed keys", async () => {
        const ctx = await mkTestCtx();
        ctx.env.OPENAI_API_KEY = "sk-existing";
        const saved: Array<Record<string, string>> = [];
        ctx.state.registry.settings.saveEnv = async (_c: Context, _s: Session | null, o: { entries: Record<string, string> }) => {
            saved.push(o.entries);
        };

        // Saving an empty or whitespace-only value without clear=1 must be a no-op and preserve the existing key.
        for (const emptyValue of ["", "   "]) {
            const emptyForm = new FormData();
            emptyForm.set("key", "OPENAI_API_KEY");
            emptyForm.set("value", emptyValue);
            const emptyRes = await ctx.fns.procs.http.dispatch({ method: "POST", url: "/settings/env", body: emptyForm });
            expect(emptyRes.status).toBe(303);
            expect(emptyRes.headers.get("location")).toBe("/settings");
        }
        expect(saved.length).toBe(0);
        expect(ctx.env.OPENAI_API_KEY).toBe("sk-existing");

        const saveForm = new FormData();
        saveForm.set("key", "OPENAI_API_KEY");
        saveForm.set("value", "sk-new-value");
        const saveRes = await ctx.fns.procs.http.dispatch({ method: "POST", url: "/settings/env", body: saveForm });
        expect(saveRes.status).toBe(303);
        expect(saveRes.headers.get("location")).toBe("/settings");
        expect(saved[0]).toEqual({ OPENAI_API_KEY: "sk-new-value" });

        // Clicking Clear clears the entry even if the text input still holds characters.
        const clearForm = new FormData();
        clearForm.set("key", "OPENAI_API_KEY");
        clearForm.set("value", "ignored-text");
        clearForm.set("clear", "1");
        const clearRes = await ctx.fns.procs.http.dispatch({ method: "POST", url: "/settings/env", body: clearForm });
        expect(clearRes.status).toBe(303);
        expect(saved[1]).toEqual({ OPENAI_API_KEY: "" });

        const badForm = new FormData();
        badForm.set("value", "no-key");
        const badRes = await ctx.fns.procs.http.dispatch({ method: "POST", url: "/settings/env", body: badForm });
        expect(badRes.status).toBe(400);

        // Arbitrary env variables and malformed keys are rejected with 400 and never reach saveEnv.
        for (const disallowedKey of ["PATH", "NODE_OPTIONS", "HYPER_OAUTH_ENCRYPTION_KEY", "bad-key"]) {
            const disallowedForm = new FormData();
            disallowedForm.set("key", disallowedKey);
            disallowedForm.set("value", "injected");
            const disallowedRes = await ctx.fns.procs.http.dispatch({ method: "POST", url: "/settings/env", body: disallowedForm });
            expect(disallowedRes.status).toBe(400);
        }
        expect(saved.length).toBe(2);
    });

    test("GET /settings blocks non-http(s) OAuth verification URLs and renders valid https URLs", async () => {
        const ctx = await mkTestCtx();

        // Non-http(s) URLs must never be rendered into href.
        (ctx.state as { settings?: Record<string, unknown> }).settings = {
            kimi: {
                status: "pending",
                verificationUri: "javascript:alert(1)",
                userCode: "KIMI-1234",
            },
            codex: {
                status: "pending",
                verificationUri: "data:text/html,<script>alert(1)</script>",
                verificationUriComplete: "/relative/path",
                userCode: "CODEX-5678",
            },
        };
        const blockedRes = await ctx.fns.procs.http.dispatch({ url: "/settings" });
        expect(blockedRes.status).toBe(200);
        const blockedHtml = await blockedRes.text();
        expect(blockedHtml).toContain("KIMI-1234");
        expect(blockedHtml).toContain("CODEX-5678");
        expect(blockedHtml).not.toContain("javascript:");
        expect(blockedHtml).not.toContain("data:text/html");
        expect(blockedHtml).not.toContain('href="/relative/path"');

        // Valid https URL renders normally, and unsafe verificationUriComplete falls back to safe verificationUri.
        (ctx.state as { settings?: Record<string, unknown> }).settings = {
            kimi: {
                status: "pending",
                verificationUri: "https://auth.kimi.com/device",
                verificationUriComplete: "javascript:alert(1)",
                userCode: "SAFE-9999",
            },
        };
        const safeRes = await ctx.fns.procs.http.dispatch({ url: "/settings" });
        expect(safeRes.status).toBe(200);
        const safeHtml = await safeRes.text();
        expect(safeHtml).toContain('href="https://auth.kimi.com/device"');
        expect(safeHtml).not.toContain("javascript:");
    });
});
