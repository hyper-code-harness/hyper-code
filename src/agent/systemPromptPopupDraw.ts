/**
 * Draws the System prompt popup of a chat from its model: which base prompt the chat runs on, the picker to switch it and the current text.
 *
 * The pure half of agent.systemPromptPopup (docs/draw-functions.md): it reads nothing and decides nothing, so a
 * design board or a test draws the popup with a model written by hand. The form sends the chosen name back to
 * agent.systemPromptPopup.
 * @param opts.agentId Chat whose prompt it is: the form sends it along.
 * @param opts.prompt What the chat runs on: its name, the choices, the text and its size, and what the last switch did.
 * @param opts.problem Said instead of the form when it cannot be shown: "No chat ab.".
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Chat whose prompt it is: the form sends it along. */
    agentId: string;
    /** What the chat runs on; absent when `problem` is said instead. */
    prompt?: {
        /** Name of the prompt in use, in bold: "full", or "own text" for one given at creation. */
        current: string;
        /** The choices of the picker, in order: the name a choice sends, its label ("Lean · mine · 1,204t") and which one is chosen; `disabled` for the one that only says where the text came from. */
        options: Array<{ value: string; label: string; selected: boolean; disabled?: boolean }>;
        /** Size of the current text in tokens, as shown: "12,480". */
        tokens: string;
        /** The current text, unfolded on demand. */
        text: string;
        /** What the switch just asked for did, in green or red: "Switched to lean. It applies from the next turn." */
        notice?: { tone: "success" | "error"; text: string };
        /** Name of a prompt the chat was set to that no longer exists; the popup says the chat runs on full. */
        missing?: string;
    };
    /** Said instead of the form when it cannot be shown: "No chat ab.". */
    problem?: string;
}): string {
    const esc = (s: unknown) => ctx.fns.w.escape({ text: s });
    const prompt = opts.prompt;
    if (!prompt) return ctx.fns.ui.popupContent({ title: "System prompt", html: `<p class="text-sm text-error">${esc(opts.problem)}</p>` });
    const notice = prompt.notice ? `<p class="text-xs ${prompt.notice.tone === "success" ? "text-success" : "text-error"}">${esc(prompt.notice.text)}</p>` : "";
    const missing = prompt.missing ? `<p class="text-xs text-warning">"${esc(prompt.missing)}" no longer exists; the chat runs on full.</p>` : "";
    const options = prompt.options.map(o => `<option value="${esc(o.value)}"${o.selected ? " selected" : ""}${o.disabled ? " disabled" : ""}>${esc(o.label)}</option>`).join("");
    const html = `<form hx-popup="agent.systemPromptPopup" hx-popup-params='${esc(JSON.stringify({ agentId: opts.agentId }))}' class="space-y-3">
${notice}${missing}
<p class="text-sm">This chat runs on <b>${esc(prompt.current)}</b>. Switching restarts the provider's prompt cache once.</p>
<select name="name" class="select select-bordered w-full bg-base-100">${options}</select>
<div>${ctx.fns.w.button({ label: "Switch", tone: "primary", size: "md", submit: true, marks: { action: "switch-system-prompt" } })}</div>
<details class="rounded-md border border-base-300"><summary class="cursor-pointer px-3 py-2 text-sm">Current text · ${esc(prompt.tokens)}t</summary><pre class="max-h-96 overflow-auto border-t border-base-300 bg-base-200 p-3 text-2xs whitespace-pre-wrap">${esc(prompt.text)}</pre></details>
</form>`;
    return ctx.fns.ui.popupContent({ title: "System prompt", html });
}
