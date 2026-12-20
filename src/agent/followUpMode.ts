/**
 * Resolve the effective follow-up mode ("queue" | "steer") for an agent when busy.
 *
 * Checks the per-agent `agent.followUpMode` override first, then the global `agent.followUpMode`
 * declared setting, defaulting to `"queue"`.
 * @param opts.agentId Agent whose follow-up mode is resolved.
 */
export default async function (
    ctx: Context,
    _session: Session | null,
    opts: {
        /** Agent whose follow-up mode is resolved. */
        agentId: string;
    },
): Promise<"queue" | "steer"> {
    const agentId = String(opts.agentId ?? "");
    const getString = ctx.fns.settings?.getString;
    if (typeof getString !== "function") return "queue";
    // Optional per-agent override; falls back to global setting if unavailable.
    try {
        const perAgent = agentId
            ? await getString({ module: "agent", scopeType: "agent", scopeId: agentId, key: "followUpMode" })
            : undefined;
        if (perAgent === "steer" || perAgent === "queue") return perAgent;
        const globalVal = await getString({ module: "agent", scopeType: "global", key: "followUpMode" });
        if (globalVal === "steer" || globalVal === "queue") return globalVal;
        // Optional setting lookup; falls back to "queue" if unavailable.
    } catch {}
    return "queue";
}
