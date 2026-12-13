/**
 * Draws the rename form of a chat for the app popup from its model.
 *
 * The pure half of chat.renamePopup (docs/draw-functions.md): it reads nothing and decides nothing, so a design
 * board or a test draws the form with a model written by hand. The form sends the new name to chat.rename.
 * @param opts.agentId Chat being renamed: the form sends it along, and it is the hint in an empty field.
 * @param opts.heading Title of the popup: "Rename · Release notes".
 * @param opts.name Name in the field; "" for a chat that has none yet.
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Chat being renamed: the form sends it along, and it is the hint in an empty field. */
    agentId: string;
    /** Title of the popup: "Rename · Release notes". */
    heading: string;
    /** Name in the field; "" for a chat that has none yet. */
    name: string;
}): string {
    const esc = (v: unknown) => ctx.fns.w.escape({ text: v });
    const id = opts.agentId;
    const html = `<form hx-popup="chat.rename" hx-popup-params='${esc(JSON.stringify({ agentId: id }))}' class="space-y-3">
  <label class="block text-xs font-medium text-muted">Name<input name="title" value="${esc(opts.name)}" maxlength="120" autofocus class="mt-1 block w-full rounded-lg border border-ui-input bg-base-100 px-3 py-2 text-sm" placeholder="${esc(id)}"></label>
  ${ctx.fns.w.button({ label: "Save", tone: "primary", size: "md", submit: true, marks: { action: "rename-chat" } })}
</form>`;
    return ctx.fns.ui.popupContent({ title: opts.heading, html });
}
