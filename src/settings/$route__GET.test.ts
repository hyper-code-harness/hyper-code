import { describe, expect, test } from "bun:test";
import settingsGet from "./$route__GET";

interface SettingsStatusFixture {
    readonly openai: { readonly set: boolean };
    readonly anthropic: { readonly set: boolean };
    readonly anthropicOAuth: {
        readonly connected: boolean;
        readonly expiresAt: number | null;
        readonly needsReconnect: boolean;
        readonly loginStatus: "idle" | "pending" | "exchanging" | "failed";
        readonly error: string | null;
    };
    readonly kimi: { readonly set: boolean };
    readonly groq: { readonly set: boolean };
    readonly openrouter: { readonly set: boolean };
    readonly kimiCoding: { readonly loggedIn: boolean; readonly expSec: number | null; readonly loginPending: boolean };
    readonly codex: { readonly loggedIn: boolean; readonly email: string | null; readonly expSec: number | null; readonly loginPending: boolean };
}

interface AccountFixture {
    readonly provider: string;
    readonly account: string;
    readonly label: string;
    readonly model: string;
    readonly source: "file" | "oauth" | "keychain" | "node";
    readonly available: boolean;
    readonly usedPercent: number | null;
    readonly resetsAt: number | null;
    readonly planType: string | null;
    readonly resetCredits: null;
    readonly parkedAgents: number;
    readonly needsReconnect: boolean;
}

interface ButtonOpts {
    readonly label: string;
    readonly action?: { readonly href?: string };
    readonly marks?: { readonly action?: string };
}

function defaultStatus(overrides?: Partial<SettingsStatusFixture>): SettingsStatusFixture {
    return {
        openai: { set: false },
        anthropic: { set: false },
        anthropicOAuth: { connected: false, expiresAt: null, needsReconnect: false, loginStatus: "idle", error: null },
        kimi: { set: false },
        groq: { set: false },
        openrouter: { set: false },
        kimiCoding: { loggedIn: false, expSec: null, loginPending: false },
        codex: { loggedIn: false, email: null, expSec: null, loginPending: false },
        ...overrides,
    };
}

function makeCtx(opts: {
    readonly status?: Partial<SettingsStatusFixture>;
    readonly accounts?: readonly AccountFixture[];
    readonly listAccountsError?: Error;
}): Context {
    const status = defaultStatus(opts.status);
    const mock = {
        state: {},
        fns: {
            settings: {
                status: async () => status,
            },
            llm: {
                listAccounts: async () => {
                    if (opts.listAccountsError) throw opts.listAccountsError;
                    return [...(opts.accounts ?? [])];
                },
            },
            w: {
                button: (b: ButtonOpts) => {
                    const action = b.marks?.action ? ` data-action="${b.marks.action}"` : "";
                    if (b.action?.href) return `<a href="${b.action.href}"${action}>${b.label}</a>`;
                    return `<button${action}>${b.label}</button>`;
                },
            },
        },
    };
    return mock as unknown as Context;
}

function extractClaudeSection(html: string): string {
    const marker = "Claude (Claude Code subscription)";
    const start = html.indexOf(marker);
    expect(start).toBeGreaterThan(-1);
    const end = html.indexOf("</section>", start);
    expect(end).toBeGreaterThan(start);
    return html.slice(start, end);
}

describe("GET /settings — Claude subscription section", () => {
    const req = new Request("http://localhost:3010/settings");

    test("renders not logged in state with link to /llms", async () => {
        const ctx = makeCtx({});
        const page = await settingsGet(ctx, null, { req, params: {} });
        const section = extractClaudeSection(page.main);

        expect(section).toContain("— not logged in");
        expect(section).not.toContain("✓ logged in");
        expect(section).toContain('href="/llms"');
        expect(section).toContain("connect in LLMs");
    });

    test("renders logged in state with account and plan label", async () => {
        const ctx = makeCtx({
            accounts: [{
                provider: "claude-code",
                account: "default",
                label: "claude-code",
                model: "claude-code:",
                source: "keychain",
                available: true,
                usedPercent: 18,
                resetsAt: null,
                planType: "max",
                resetCredits: null,
                parkedAgents: 0,
                needsReconnect: false,
            }],
        });
        const page = await settingsGet(ctx, null, { req, params: {} });
        const section = extractClaudeSection(page.main);

        expect(section).toContain("✓ logged in");
        expect(section).toContain("main (Max)");
        expect(section).toContain('href="/llms"');
        expect(section).toContain("manage in LLMs");
    });

    test("renders multiple Claude accounts, marks partial reconnect, and escapes labels", async () => {
        const ctx = makeCtx({
            status: {
                anthropicOAuth: { connected: true, expiresAt: Date.now() + 3600_000, needsReconnect: false, loginStatus: "idle", error: null },
            },
            accounts: [
                {
                    provider: "claude-code",
                    account: "default",
                    label: "claude-code",
                    model: "claude-code:",
                    source: "keychain",
                    available: true,
                    usedPercent: 10,
                    resetsAt: null,
                    planType: "max",
                    resetCredits: null,
                    parkedAgents: 0,
                    needsReconnect: false,
                },
                {
                    provider: "anthropic-oauth",
                    account: "personal",
                    label: "<script>Personal</script>",
                    model: "anthropic-oauth/personal:",
                    source: "oauth",
                    available: false,
                    usedPercent: null,
                    resetsAt: null,
                    planType: "pro",
                    resetCredits: null,
                    parkedAgents: 0,
                    needsReconnect: true,
                },
            ],
        });
        const page = await settingsGet(ctx, null, { req, params: {} });
        const section = extractClaudeSection(page.main);

        expect(section).toContain("✓ logged in");
        expect(section).toContain("2 accounts · main (Max), &lt;script&gt;Personal&lt;/script&gt; (Pro) · reconnect required");
        expect(section).not.toContain("<script>");
    });

    test("renders reconnect required when all Claude accounts need reconnect", async () => {
        const ctx = makeCtx({
            accounts: [{
                provider: "anthropic-oauth",
                account: "default",
                label: "Claude managed",
                model: "anthropic-oauth:",
                source: "oauth",
                available: false,
                usedPercent: null,
                resetsAt: null,
                planType: "pro",
                resetCredits: null,
                parkedAgents: 0,
                needsReconnect: true,
            }],
        });
        const page = await settingsGet(ctx, null, { req, params: {} });
        const section = extractClaudeSection(page.main);

        expect(section).toContain("— reconnect required");
        expect(section).toContain("Claude managed (Pro)");
        expect(section).not.toContain("Claude managed (Pro) · reconnect required");
        expect(section).toContain("manage in LLMs");
    });

    test("falls back to anthropicOAuth status when listAccounts fails", async () => {
        const ctx = makeCtx({
            status: {
                anthropicOAuth: { connected: true, expiresAt: Date.now() + 600_000, needsReconnect: false, loginStatus: "idle", error: null },
            },
            listAccountsError: new Error("inventory unavailable"),
        });
        const page = await settingsGet(ctx, null, { req, params: {} });
        const section = extractClaudeSection(page.main);

        expect(section).toContain("✓ logged in");
        expect(section).toMatch(/\d+s left/);
        expect(section).toContain("manage in LLMs");
    });
});
