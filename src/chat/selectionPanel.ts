/**
 * Renders the hidden panel of selection buttons for one chat: a form that posts the pressed action to
 * POST /chat/action. The chat client fills in the selected text and message, shows it over the selection in an
 * agent reply and hides it again. Empty when no `$selection_*` action is registered.
 * @param opts.agentId Chat the panel belongs to.
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Chat the panel belongs to. */
    agentId: string;
}): string {
    const actions = ctx.fns.chat.listActions({ kind: "selection" });
    if (!actions.length) return "";
    const esc = (s: unknown) => ctx.fns.w.escape({ text: String(s ?? "") });
    // w.button ghost on w tokens: the same look as the message menu and the composer, dark theme included.
    // One layer below the popup layer, so the ⌘K palette and #app-popup always cover it.
    const buttons = actions.map(a => ctx.fns.w.button({ label: a.label, icon: a.icon, tone: "ghost", size: "sm", submit: { name: "id", value: a.id }, marks: { action: `selection-${a.id}` } })).join("");
    const style = "position:fixed;z-index:calc(var(--w-layer-popup) - 1);display:flex;align-items:center;gap:var(--w-s1);padding:var(--w-s1);border:var(--w-rule);border-radius:var(--w-radius-item);background:var(--w-surface-raised);box-shadow:var(--w-shadow-raised)";
    return `<form id="chat-selection" data-chat-selection hidden hx-post="/chat/action" hx-swap="none" role="toolbar" aria-label="Selected text" style="${style}"><input type="hidden" name="kind" value="selection"><input type="hidden" name="agentId" value="${esc(opts.agentId)}"><input type="hidden" name="messageIdx" value=""><input type="hidden" name="text" value=""><input type="hidden" name="requestId" value="">${buttons}</form>`;
}
