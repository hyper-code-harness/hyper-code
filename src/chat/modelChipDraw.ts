/**
 * Draws the model and effort chips of the chat input from values the caller gives.
 *
 * The drawing half of chat.modelChip: it reads nothing, so a design board or a test draws the chips with literal
 * values. "Opus 4.5 ▾" opens the provider/account/model picker; "High ▾" next to it opens the reasoning-effort
 * picker and is left out when the model has no levels to choose from.
 * @param opts.agentId Agent the two pickers are opened for.
 * @param opts.model Model route of the agent, "provider:modelId".
 * @param opts.effort Reasoning effort the person asked for: auto, off, minimal, low, medium, high or xhigh. @default "auto"
 * @param opts.applied Level actually used while the effort is "auto"; named in the tooltip.
 * @param opts.supported Effort levels the model offers; with none besides "auto" and "off" the effort chip is not drawn.
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Agent the two pickers are opened for. */
    agentId: string;
    /** Model route of the agent, "provider:modelId". */
    model: string;
    /** Reasoning effort the person asked for: auto, off, minimal, low, medium, high or xhigh. @default "auto" */
    effort?: string;
    /** Level actually used while the effort is "auto"; named in the tooltip. */
    applied?: string;
    /** Effort levels the model offers; with none besides "auto" and "off" the effort chip is not drawn. */
    supported?: string[];
}): string {
    const id = String(opts.agentId ?? "");
    const model = String(opts.model ?? "");
    const name = (model.split(":").pop() || model).replace(/^claude-/, "").replace(/-(\d+)-(\d+)$/, " $1.$2").replace(/-/g, " ").replace(/^\w/, c => c.toUpperCase());
    const requested = String(opts.effort ?? "auto");
    const applied = String(opts.applied ?? "");
    const names: Record<string, string> = { auto: "Auto", off: "Off", minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "Max" };
    const w = ctx.fns.w;
    const effortChip = (opts.supported ?? []).filter(e => e !== "off" && e !== "auto").length > 0 ? w.disclosure({
        label: names[requested] ?? requested,
        popup: { method: "agent.effortPicker", params: { agentId: id } },
        lead: w.icon({ name: "brain", size: 14 }),
        title: `Reasoning effort · ${requested === "auto" ? `auto → ${applied}` : requested}`,
        attrs: { "aria-label": `Change reasoning effort: ${requested}`, "data-chat-part": "effort", "data-action": "open-popup" },
    }) : "";
    return w.disclosure({
        label: name,
        popup: { method: "agent.modelPicker", params: { agentId: id } },
        lead: ctx.fns.ui.modelLogo({ model, bare: true, compact: true }),
        title: `Provider, account and model · ${model}`,
        attrs: { "aria-label": `Change model: ${model}`, "data-chat-part": "model", "data-action": "open-popup" },
    }) + effortChip;
}
