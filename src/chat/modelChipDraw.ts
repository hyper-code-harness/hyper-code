/**
 * Draws the model and effort chips of the chat input from their model: the words are final, the draw only places them.
 *
 * The pure half of chat.modelChip (docs/draw-functions.md): it reads nothing and decides nothing, so a design board
 * or a test draws the chips with a model written by hand. The first chip opens the provider/account/model picker,
 * the second the reasoning-effort picker; without `effort` only the first is drawn.
 * @param opts.agentId Agent the two pickers are opened for.
 * @param opts.model The model chip: its words and the route that picks the logo.
 * @param opts.effort The effort chip; absent when the model has no levels to choose from.
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Agent the two pickers are opened for. */
    agentId: string;
    /** The model chip: its words and the route that picks the logo. */
    model: {
        /** On the chip: "Opus 4.5". */ name: string;
        /** The model route, "anthropic:claude-opus-4-5" — picks the provider's logo (ui.modelLogo). */ route: string;
        /** Tooltip: "Provider, account and model · anthropic:claude-opus-4-5". */ title: string;
        /** Accessible name: "Change model: anthropic:claude-opus-4-5". */ label: string;
    };
    /** The effort chip; absent when the model has no levels to choose from. */
    effort?: {
        /** On the chip: "High", "Auto", "Max". */ name: string;
        /** Tooltip: "Reasoning effort · auto → medium". */ title: string;
        /** Accessible name: "Change reasoning effort: auto". */ label: string;
    };
}): string {
    const w = ctx.fns.w;
    const params = { agentId: opts.agentId };
    const effortChip = opts.effort ? w.disclosure({
        label: opts.effort.name,
        popup: { method: "agent.effortPicker", params },
        lead: w.icon({ name: "brain", size: 14 }),
        title: opts.effort.title,
        attrs: { "aria-label": opts.effort.label, "data-chat-part": "effort", "data-action": "open-popup" },
    }) : "";
    return w.disclosure({
        label: opts.model.name,
        popup: { method: "agent.modelPicker", params },
        lead: ctx.fns.ui.modelLogo({ model: opts.model.route, bare: true, compact: true }),
        title: opts.model.title,
        attrs: { "aria-label": opts.model.label, "data-chat-part": "model", "data-action": "open-popup" },
    }) + effortChip;
}
