/**
 * Draws the reasoning effort picker for the app popup from its model: the levels with their words, the current one marked.
 *
 * The pure half of agent.effortPicker (docs/draw-functions.md): it reads nothing and decides nothing, so a design
 * board or a test draws the picker with a model written by hand. A level posts itself to the agent's effort route.
 * @param opts.agentId Agent whose effort a row sets.
 * @param opts.model Model route of the agent, shown above the list.
 * @param opts.levels The levels this model offers, in order: the value a row sets, its words, its icon and whether it is the one asked for now.
 * @param opts.note A warning under the list: "Requested xhigh; this model applies high."
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Agent whose effort a row sets. */
    agentId: string;
    /** Model route of the agent, shown above the list. */
    model: string;
    /** The levels this model offers, in order. */
    levels: Array<{
        /** Value the row sets: auto, off, minimal, low, medium, high, xhigh, max. */ effort: string;
        /** On the row: "High", "Max". */ label: string;
        /** Under it: "Hard debugging and planning". */ detail: string;
        /** Phosphor icon of the row: "brain". */ icon: string;
        /** The level asked for now: the row is marked and says "current". */ current: boolean;
    }>;
    /** A warning under the list: "Requested xhigh; this model applies high." */
    note?: string;
}): string {
    const esc = (x: unknown) => ctx.fns.w.escape({ text: String(x ?? "") });
    const rows = opts.levels.map(level => ctx.fns.w.listRow({
        label: level.label, detail: level.detail, icon: level.icon, current: level.current, hint: level.current ? "current" : undefined,
        action: { post: `/agent/${encodeURIComponent(opts.agentId)}/effort`, vals: { effort: level.effort } }, attrs: { "data-action": "set-reasoning-effort" },
    })).join("");
    const note = opts.note ? ctx.fns.w.eventNote({ text: opts.note, icon: "warning", tone: "warning" }) : "";
    const html = ctx.fns.w.box({ mix: { layout: "stack", gap: "s3" }, body:
        ctx.fns.w.box({ mix: { layout: "stack", gap: "s1" }, body: ctx.fns.w.box({ body: esc(opts.model), mix: { mono: true, text: "small", ink: "faint" } }) + ctx.fns.w.box({ body: "Controls model-side reasoning for future turns of this agent.", mix: { ink: "muted" } }) })
        + ctx.fns.w.list({ body: rows, label: "Reasoning effort" }) + note });
    return ctx.fns.ui.popupContent({ title: "Reasoning effort", kind: "effort-picker", class: "w-full max-w-sm", html });
}
