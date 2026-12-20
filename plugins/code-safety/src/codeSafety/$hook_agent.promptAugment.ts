type SettingsFns = {
    get?: (o: { module: string; scopeType: string; key: string }) => Promise<unknown>;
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

/**
 * Answers `agent.promptAugment` with concise Wingbox safety guidance when write guarding is active.
 *
 * Returns `""` when `codeSafety.enabled` or `codeSafety.guardWrites` is disabled.
 *
 * @param opts.agentId Agent whose turn is being prepared.
 * @param opts.text Latest user message, verbatim.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    _opts: {
        /** Agent whose turn is being prepared. */
        agentId: string;
        /** Latest user message, verbatim. */
        text: string;
    },
): Promise<string> {
    const enabled = await readBoolSetting(ctx, "enabled", "CODE_SAFETY_ENABLED", true);
    if (!enabled) return "";
    const guardWrites = await readBoolSetting(ctx, "guardWrites", "CODE_SAFETY_GUARD_WRITES", false);
    if (!guardWrites) return "";
    return [
        "## Code Safety (Wingbox Write Guard)",
        "Check callers and blast radius with `ctx.fns.codeSafety.impact({ target })` before editing shared `ctx.fns` functions; file writes are pre-checked by Wingbox safety gates.",
    ].join("\n");
}
