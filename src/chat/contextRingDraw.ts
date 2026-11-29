/**
 * Draws the context ring of a chat from its model: the fill, the colour and the words are final, the draw only places them.
 *
 * The pure half of chat.contextRing (docs/draw-functions.md): it reads nothing and decides nothing, so a design
 * board or a test draws the ring with a model written by hand. A click opens the compact form.
 * @param opts.agentId Agent whose compact form the ring opens.
 * @param opts.value How full the ring is, 0–100.
 * @param opts.tone Colour of the fill: neutral, warning or danger.
 * @param opts.title Tooltip and accessible name: "Context 76k of 200k · 38% — click to compact".
 * @param opts.label Text beside the ring ("12k"), when the model's window is not known.
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Agent whose compact form the ring opens. */
    agentId: string;
    /** How full the ring is, 0–100. */
    value: number;
    /** Colour of the fill: neutral, warning or danger. */
    tone: types.w.Tone;
    /** Tooltip and accessible name: "Context 76k of 200k · 38% — click to compact". */
    title: string;
    /** Text beside the ring ("12k"), when the model's window is not known. */
    label?: string;
}): string {
    return ctx.fns.w.ring({ value: opts.value, tone: opts.tone, size: 16, label: opts.label, title: opts.title, action: { popup: { method: "chat.compactPopup", params: { agentId: opts.agentId } } } });
}
