/**
 * Draws the model picker popup of an agent from its model: the Subscription type → Model → Account picker and what a choice changes.
 *
 * The pure half of agent.modelPicker (docs/draw-functions.md): it reads nothing and decides nothing, so a design
 * board or a test draws the popup with a model written by hand. The picker itself is agent.modelPickerHtmlDraw.
 * @param opts.agentId Agent whose model is chosen, named under the picker.
 * @param opts.picker The picker as agent.modelPickerHtmlDraw takes it, in agent mode.
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Agent whose model is chosen, named under the picker. */
    agentId: string;
    /** The picker as agent.modelPickerHtmlDraw takes it, in agent mode. */
    picker: Parameters<Context["fns"]["agent"]["modelPickerHtmlDraw"]>[0];
}): string {
    const esc = (value: unknown) => ctx.fns.w.escape({ text: String(value ?? "") });
    const body = ctx.fns.agent.modelPickerHtmlDraw(opts.picker);
    // What a choice changes is said under a picker that has something to choose.
    const html = opts.picker.providers.length ? body + ctx.fns.w.box({ body: `Model changes apply to agent ${esc(opts.agentId)}. Chat history stays unchanged. Shared Claude account changes apply to ALL chats + relay.`, mix: { text: "small", ink: "faint", line: "top", padY: "s2" } }) : body;
    return ctx.fns.ui.popupContent({ title: "Subscription type, model and account", kind: "model-picker", class: "w-full max-w-3xl", html });
}
