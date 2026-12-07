/**
 * Saves the self-compaction choice from the popup and reloads the page so the panel shows it.
 * @param opts.agentId Agent to switch.
 * @param opts.mode "on", "off" or "default" (follow the global setting).
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    /** Agent to switch. */
    agentId: string;
    /** "on", "off" or "default" (follow the global setting). */
    mode?: string;
}): Promise<Response> {
    const mode = String(opts.mode ?? "default");
    await ctx.fns.agent.setSelfCompaction({ id: String(opts.agentId), enabled: mode === "on" ? true : mode === "off" ? false : null });
    return new Response("", { status: 200, headers: { "HX-Refresh": "true" } });
}
