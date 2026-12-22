/**
 * Returns the known input context window of a model in tokens
 *
 * Maps a provider-qualified model id to a conservative input context window (Claude 200K, Codex/GPT-5+ 272K, long-context families 1M, common open models 128K). Returns null when unknown. Use to derive auto-compaction thresholds as a fraction of the model window.
 * @param opts.model Provider-qualified model such as `claude-code:claude-opus-5` or `codex:gpt-5.6-sol`.
 */
export default function (
    _ctx: Context,
    _session: Session | null,
    opts: {
        /** Provider-qualified model such as `claude-code:claude-opus-5` or `codex:gpt-5.6-sol`. */
        model: string;
    },
): number | null {
    const m = String(opts.model ?? "").toLowerCase();
    const id = m.includes(":") ? m.slice(m.indexOf(":") + 1) : m;
    const provider = /^([^:/]+)/.exec(m)?.[1] ?? "";
    // The 5.2/5.5/5.6 Claude family ships a 1M context window: Fable 5.2, Opus/Sonnet/Haiku 5.5, Opus/Sonnet 5.6
    // (platform.claude.com/docs/en/about-claude/models/overview; 5.6: max_input_tokens 1000000 in GET /v1/models).
    if (/fable-5-2|(opus|sonnet|haiku)-5-[56]/.test(id)) return 1_000_000;
    if (/claude|opus|sonnet|haiku|fable/.test(id)) return 200_000;
    if (provider === "codex" || /^gpt-(5|6)|daybreak/.test(id)) return 272_000;
    if (/^gpt-4\.1|gemini/.test(id)) return 1_000_000;
    if (/kimi|deepseek|qwen|glm|grok/.test(id)) return 128_000;
    return null;
}
