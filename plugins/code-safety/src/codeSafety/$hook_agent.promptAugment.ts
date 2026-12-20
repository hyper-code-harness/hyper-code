type SettingsFns = {
    get?: (o: { module: string; scopeType: string; key: string }) => Promise<unknown>;
};

type AgentLive = {
    workspaceDir?: unknown;
    workspaceHost?: unknown;
};

type AgentFns = {
    getLive?: (o: { id: string; touch?: boolean }) => Promise<AgentLive | null | undefined>;
};

async function readBoolSetting(ctx: Context, key: string, envKey: string, defaultVal: boolean): Promise<boolean> {
    const settingsGet = (ctx.fns as { settings?: SettingsFns })?.settings?.get;
    if (typeof settingsGet === "function") {
        try {
            const val = await settingsGet({ module: "codeSafety", scopeType: "global", key });
            if (val !== undefined) return Boolean(val);
        } catch {
            // Optional settings module may be absent in isolated test contexts.
        }
    }
    const envVal = ctx.env?.[envKey];
    if (envVal !== undefined) return envVal !== "false" && envVal !== "0";
    return defaultVal;
}

async function resolveLocalAgentWorkspace(ctx: Context, agentId: string): Promise<string | null> {
    if (!agentId) return null;
    const getLive = (ctx.fns as { agent?: AgentFns })?.agent?.getLive;
    if (typeof getLive !== "function") return null;
    try {
        const agent = await getLive({ id: agentId, touch: false });
        if (!agent) return null;
        const host = typeof agent.workspaceHost === "string" ? agent.workspaceHost.trim() : "";
        if (host) return null;
        const dir = typeof agent.workspaceDir === "string" ? agent.workspaceDir.trim() : "";
        return dir || null;
    } catch {
        // Optional agent module may be absent in isolated test contexts.
        return null;
    }
}

/**
 * Answers `agent.promptAugment` with concise Code Safety (Wingbox) tool guidance whenever `codeSafety.enabled` is true.
 *
 * Returns `""` only when `codeSafety.enabled` is false. Appends the Write Guard note when `codeSafety.guardWrites` is true.
 *
 * @param opts.agentId Agent whose turn is being prepared.
 * @param opts.text Latest user message, verbatim.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent whose turn is being prepared. */
        agentId: string;
        /** Latest user message, verbatim. */
        text: string;
    },
): Promise<string> {
    const enabled = await readBoolSetting(ctx, "enabled", "CODE_SAFETY_ENABLED", true);
    if (!enabled) return "";
    const [guardWrites, agentWorkspace] = await Promise.all([
        readBoolSetting(ctx, "guardWrites", "CODE_SAFETY_GUARD_WRITES", false),
        resolveLocalAgentWorkspace(ctx, String(opts?.agentId ?? "").trim()),
    ]);
    const lines = [
        "## Code Safety (Wingbox)",
        "For blast radius, impact, callers, dependencies, code graph, or quality gates (or before editing shared code), call `ctx.fns.codeSafety.*` directly instead of shell `find` or `grep`.",
        "- Find targets: `ctx.fns.codeSafety.suggestTargets({ q, workspace? })`",
        "- Impact & callers: `ctx.fns.codeSafety.impact({ target, depth?, workspace? })`; quality gates: `ctx.fns.codeSafety.gate({ workspace? })`",
    ];
    if (agentWorkspace) {
        lines.push(`- Current workspace: \`${agentWorkspace}\` (pass \`workspace\` for this repo, or omit/pass Hyper's repo root when inspecting Hyper plugins).`);
    }
    if (guardWrites) {
        lines.push("- Write guard active: file writes are pre-checked by the Wingbox write guard.");
    }
    return lines.join("\n");
}
