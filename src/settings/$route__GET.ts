type LoginState = {
    status?: string;
    verificationUri?: string;
    verificationUriComplete?: string;
    userCode?: string;
    error?: string;
} | undefined;

type ProviderKeyRow = {
    slug: string;
    label: string;
    key: string;
    set: boolean;
    hint: string;
};

/** Handles the HTTP route  GET endpoint. */
export default async function (ctx: Context, _session: Session | null, _opts: {
        /** Incoming HTTP request. */ req: Request;
        /** Route parameters captured from the request path. */ params: Record<string, string> }) {
    const [s, listedClaude] = await Promise.all([
        ctx.fns.settings.status({}),
        ctx.fns.llm.listAccounts({ provider: "claude-code" }).catch(() => []),
    ]);
    const settingsState = (ctx.state as { settings?: { kimi?: LoginState; codex?: LoginState } }).settings;
    const kc = settingsState?.kimi;
    const cx = settingsState?.codex;
    const expHuman = (e: number | null) =>
        e ? `${Math.max(0, e - Math.floor(Date.now() / 1000))}s left` : "—";

    const esc = (v: unknown): string => ctx.fns.w.escape({ text: v });
    const code = (text: string): string => `<code class="settings-code">${esc(text)}</code>`;

    const envRow = (row: ProviderKeyRow): string => {
        const inputId = `env-key-${row.slug}`;
        const labelId = `env-label-${row.slug}`;
        const hintId = `env-hint-${row.slug}`;
        const saveBtn = ctx.fns.w.button({
            label: "Save",
            submit: true,
            marks: { action: "save-env", id: row.key },
            attrs: { "aria-label": `Save ${row.label} API key` },
        });
        const clearBtn = row.set
            ? ctx.fns.w.button({
                label: "Clear",
                tone: "ghost",
                submit: { name: "clear", value: "1" },
                marks: { action: "clear-env", id: row.key },
                attrs: { "aria-label": `Clear ${row.label} API key` },
            })
            : "";
        return `<form method="POST" action="/settings/env" class="settings-key-row" data-provider="${esc(row.slug)}" aria-labelledby="${esc(labelId)}">
  <input type="hidden" name="key" value="${esc(row.key)}">
  <div class="settings-key-meta">
    <label id="${esc(labelId)}" for="${esc(inputId)}" class="settings-key-label">${esc(row.label)}</label>
    ${row.hint ? `<span id="${esc(hintId)}" class="settings-key-prefix">${esc(row.hint)}</span>` : ""}
  </div>
  <input class="w-input settings-key-field" data-width="fill" ${ctx.fns.w.marks({ field: "value" })} id="${esc(inputId)}" name="value" type="password" value="" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" placeholder="${row.set ? "Paste new key to replace" : "Paste API key"}"${row.hint ? ` aria-describedby="${esc(hintId)}"` : ""}>
  <span class="settings-key-status" data-status="${row.set ? "set" : "unset"}">${ctx.fns.w.dot({ state: row.set ? "done" : "idle", label: row.set ? "Set" : "Not set" })}</span>
  <div class="settings-key-actions">${saveBtn}${clearBtn}</div>
</form>`;
    };

    const safeVerificationUrl = (raw: string | undefined): string | null => {
        if (!raw) return null;
        const checked = ctx.fns.w.safeUrl({ url: raw });
        return checked && /^https?:\/\//i.test(checked) ? checked : null;
    };

    const loginBox = (state: LoginState, host: string): string => {
        if (state?.status === "pending" && state.verificationUri && state.userCode) {
            const url = safeVerificationUrl(state.verificationUriComplete) ?? safeVerificationUrl(state.verificationUri);
            const body = url
                ? `Open <a class="w-link" target="_blank" rel="noopener noreferrer" href="${esc(url)}">${esc(url)}</a> and enter code ${code(state.userCode)}.`
                : `Enter code ${code(state.userCode)} on ${esc(host)}.`;
            return `<div class="settings-notice" data-tone="info" role="status">
  <p class="settings-notice-title">Authorize on ${esc(host)}</p>
  <p class="settings-notice-body">${body}</p>
  <p class="settings-notice-meta">Polling — page auto-refreshes.</p>
</div>
<script>setTimeout(() => location.reload(), 3000);</script>`;
        }
        if (state?.status === "failed") {
            return `<div class="settings-notice" data-tone="danger" role="alert">Login failed: ${esc(state.error ?? "")}</div>`;
        }
        if (state?.status === "expired") {
            return `<div class="settings-notice" data-tone="warning" role="status">Device code expired — start again.</div>`;
        }
        return "";
    };

    const claudeAccounts = listedClaude.filter(a => a.provider === "claude-code" || a.provider === "anthropic-oauth");
    const claudeConnected = claudeAccounts.length > 0 || s.anthropicOAuth.connected;
    const claudePending = s.anthropicOAuth.loginStatus === "pending";
    const claudeNeedsReconnect = claudeAccounts.length > 0
        ? claudeAccounts.every(a => a.needsReconnect)
        : s.anthropicOAuth.needsReconnect;
    const claudeDot = claudeConnected
        ? (claudeNeedsReconnect
            ? { state: "warning" as const, label: "Reconnect required" }
            : { state: "done" as const, label: "Logged in" })
        : claudePending
            ? { state: "running" as const, label: "Login pending" }
            : { state: "idle" as const, label: "Not logged in" };
    const claudeAccountsText = claudeAccounts.length === 0
        ? (s.anthropicOAuth.connected
            ? (s.anthropicOAuth.expiresAt ? expHuman(Math.floor(s.anthropicOAuth.expiresAt / 1000)) : "Claude managed")
            : "")
        : claudeAccounts.length === 1
            ? formatClaudeAccount(claudeAccounts[0]!, false)
            : `${claudeAccounts.length} accounts · ${claudeAccounts.map(a => formatClaudeAccount(a, !claudeNeedsReconnect)).join(", ")}`;
    // The dot already says "Login pending" when nothing is connected; beside an existing account the pending login is added to the summary.
    const claudeMeta = [claudeAccountsText, claudePending && claudeConnected ? "login pending" : ""].filter(Boolean).join(" · ");
    const claudeErrorBox = s.anthropicOAuth.loginStatus === "failed" && s.anthropicOAuth.error
        ? `<div class="settings-notice" data-tone="danger" role="alert">Login failed: ${esc(s.anthropicOAuth.error)}</div>`
        : "";

    const providerRows: ProviderKeyRow[] = [
        { slug: "openai", label: "OpenAI", key: "OPENAI_API_KEY", set: s.openai.set, hint: "openai:gpt-…" },
        { slug: "anthropic", label: "Anthropic", key: "ANTHROPIC_API_KEY", set: s.anthropic.set, hint: "anthropic:claude-…" },
        { slug: "kimi", label: "Kimi (Moonshot)", key: "KIMI_API_KEY", set: s.kimi.set, hint: "kimi:kimi-k2-…" },
        { slug: "groq", label: "Groq", key: "GROQ_API_KEY", set: s.groq.set, hint: "groq:llama-…" },
        { slug: "openrouter", label: "OpenRouter", key: "OPENROUTER_API_KEY", set: s.openrouter.set, hint: "openrouter:…" },
    ];

    const apiKeysSection = `<section class="settings-section">
  ${ctx.fns.w.heading({
      title: "API keys (provider-prefixed models)",
      meta: `Saved into ${code(".env")} and applied to the running process.`,
  })}
  ${ctx.fns.w.card({
      flush: true,
      body: `<div class="settings-keys-wrap"><div class="settings-keys" data-settings-keys>${providerRows.map(envRow).join("\n")}</div></div>`,
  })}
</section>`;

    const kimiBody = `<div class="settings-sub-row">
  <div class="settings-sub-status" data-status="${s.kimiCoding.loggedIn ? "connected" : "disconnected"}">
    ${ctx.fns.w.dot({ state: s.kimiCoding.loggedIn ? "done" : "idle", label: s.kimiCoding.loggedIn ? "Logged in" : "Not logged in" })}
    ${s.kimiCoding.loggedIn ? `<span class="settings-sub-meta">${esc(expHuman(s.kimiCoding.expSec))}</span>` : ""}
  </div>
  <div class="settings-sub-actions">
    <form method="POST" action="/settings/kimi/login" class="settings-inline-form">
      ${ctx.fns.w.button({ label: s.kimiCoding.loggedIn ? "Re-login" : "Log in", submit: true, marks: { action: "kimi-login" } })}
    </form>
    ${s.kimiCoding.loggedIn ? `<form method="POST" action="/settings/kimi/logout" class="settings-inline-form">
      ${ctx.fns.w.button({ label: "Log out", tone: "ghost", submit: true, marks: { action: "logout" } })}
    </form>` : ""}
  </div>
</div>`;

    const kimiSection = `<section class="settings-section">
  ${ctx.fns.w.heading({
      title: "Kimi coding subscription",
      meta: `Prefix ${code("kimi-coding:…")} · OAuth device flow using ${code("~/.kimi/credentials/kimi-code.json")}. Access tokens auto-refresh.`,
  })}
  ${ctx.fns.w.card({ flush: true, body: kimiBody })}
  ${loginBox(kc, "auth.kimi.com")}
</section>`;

    const codexBody = `<div class="settings-sub-row">
  <div class="settings-sub-status" data-status="${s.codex.loggedIn ? "connected" : "disconnected"}">
    ${ctx.fns.w.dot({ state: s.codex.loggedIn ? "done" : "idle", label: s.codex.loggedIn ? "Logged in" : "Not logged in" })}
    ${s.codex.email ? `<span class="settings-sub-meta">${esc(s.codex.email)} · ${esc(expHuman(s.codex.expSec))}</span>` : ""}
  </div>
  <div class="settings-sub-actions">
    <form method="POST" action="/settings/codex/login" class="settings-inline-form">
      ${ctx.fns.w.button({ label: s.codex.loggedIn ? "Re-login" : "Log in", submit: true, marks: { action: "codex-login" } })}
    </form>
    ${s.codex.loggedIn ? `<form method="POST" action="/settings/codex/logout" class="settings-inline-form">
      ${ctx.fns.w.button({ label: "Log out", tone: "ghost", submit: true, marks: { action: "logout" } })}
    </form>` : ""}
  </div>
</div>
<p class="settings-sub-note">Once logged in, create new agents with model prefix ${code("codex:")} (e.g. ${code("codex:gpt-5.4")}) — they hit ${code("chatgpt.com/backend-api/codex")} through your subscription, no per-token billing. The dropdown on <a href="/agent/new" class="w-link">+ new</a> picks up codex models from the ${code("/codex/models")} whitelist. Note: ${code("openai:")} models (standard ${code("api.openai.com")}) still need a separate platform key.</p>`;

    const codexSection = `<section class="settings-section">
  ${ctx.fns.w.heading({
      title: "Codex (ChatGPT subscription)",
      meta: `Spawns ${code("codex login --device-auth")}; tokens land in ${code("~/.codex/auth.json")} (same file the ${code("codex")} CLI uses).`,
  })}
  ${ctx.fns.w.card({ flush: true, body: codexBody })}
  ${loginBox(cx, "auth.openai.com")}
</section>`;

    const claudeBody = `<div class="settings-sub-row">
  <div class="settings-sub-status" data-status="${claudeConnected && !claudeNeedsReconnect ? "connected" : "disconnected"}">
    ${ctx.fns.w.dot(claudeDot)}
    ${claudeMeta ? `<span class="settings-sub-meta">${esc(claudeMeta)}</span>` : ""}
  </div>
  <div class="settings-sub-actions">
    ${ctx.fns.w.button({ label: claudeConnected ? "Manage in LLMs" : "Connect in LLMs", action: { href: "/llms" }, marks: { action: "claude-manage" } })}
  </div>
</div>
<p class="settings-sub-note">Uses your Claude Pro or Max subscription through ${code("claude")} CLI credentials (Keychain) or managed Anthropic OAuth. Agents use the ${code("claude-code:")} or ${code("anthropic-oauth:")} model prefix — no per-token API billing. Note: ${code("anthropic:")} models still need an ${code("ANTHROPIC_API_KEY")} above.</p>`;

    const claudeSection = `<section class="settings-section">
  ${ctx.fns.w.heading({
      title: "Claude (Claude Code subscription)",
      meta: `Prefix ${code("claude-code:…")} / ${code("anthropic-oauth:…")} · accounts are managed on the LLMs page.`,
  })}
  ${ctx.fns.w.card({ flush: true, body: claudeBody })}
  ${claudeErrorBox}
</section>`;

    const main = ctx.fns.w.page({
        page: "settings",
        title: "Settings",
        body: `<div class="settings-sections">
${apiKeysSection}
${kimiSection}
${codexSection}
${claudeSection}
</div>`,
    });
    return { title: "settings", main };
}

type ClaudeAccountSummary = Awaited<ReturnType<Context["fns"]["llm"]["listAccounts"]>>[number];

function claudePlanName(plan: string): string {
    const p = plan.toLowerCase();
    if (p === "pro") return "Pro";
    if (p === "max") return "Max";
    if (p === "team") return "Team";
    if (p === "enterprise") return "Enterprise";
    return plan;
}

function formatClaudeAccount(a: ClaudeAccountSummary, showReconnect: boolean): string {
    const defaultLabel = a.account === "default" ? a.provider : `${a.provider} · ${a.account}`;
    const name = a.label && a.label !== defaultLabel
        ? a.label
        : (a.account === "default" ? "main" : a.account);
    const plan = a.planType ? ` (${claudePlanName(a.planType)})` : "";
    const reconnect = showReconnect && a.needsReconnect ? " · reconnect required" : "";
    return `${name}${plan}${reconnect}`;
}
