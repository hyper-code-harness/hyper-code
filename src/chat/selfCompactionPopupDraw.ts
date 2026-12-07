/**
 * Draws the self-compaction switch of a chat for the app popup from its model.
 *
 * The pure half of chat.selfCompactionPopup (docs/draw-functions.md): three choices — on, off, follow the global
 * default — sent to chat.saveSelfCompaction, and the thresholds in force as one line of text.
 * @param opts.agentId Chat being switched.
 * @param opts.choice Current per-agent choice.
 * @param opts.globalOn Whether the global default is on.
 * @param opts.deltaK Growth threshold in thousands of tokens.
 * @param opts.pauseSec Pause before the sleep turn, seconds.
 * @param opts.criticalPercent Critical threshold, % of window.
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Chat being switched. */
    agentId: string;
    /** Current per-agent choice. */
    choice: "on" | "off" | "default";
    /** Whether the global default is on. */
    globalOn: boolean;
    /** Growth threshold in thousands of tokens. */
    deltaK: number;
    /** Pause before the sleep turn, seconds. */
    pauseSec: number;
    /** Critical threshold, % of window. */
    criticalPercent: number;
}): string {
    const esc = (v: unknown) => ctx.fns.w.escape({ text: v });
    const radio = (value: string, label: string) => `<label class="flex items-center gap-2 text-sm"><input type="radio" name="mode" value="${value}"${opts.choice === value ? " checked" : ""}>${esc(label)}</label>`;
    const html = `<form hx-popup="chat.saveSelfCompaction" hx-popup-params='${esc(JSON.stringify({ agentId: opts.agentId }))}' class="space-y-3">
  <p class="text-xs text-ui-muted">The agent sees how much its context grew and decides itself whether to fold finished work. Off: only ordinary auto-compaction. Existing folds stay either way.</p>
  <div class="space-y-1">${radio("on", "On")}${radio("off", "Off")}${radio("default", `Global default (${opts.globalOn ? "on" : "off"})`)}</div>
  <p class="text-2xs text-faint">Ask after +${esc(opts.deltaK)}K per run · sleep turn after ${esc(opts.pauseSec)} s of silence · interrupt at ${esc(opts.criticalPercent)}% of window</p>
  ${ctx.fns.w.button({ label: "Save", tone: "primary", size: "md", submit: true, marks: { action: "save-self-compaction" } })}
</form>`;
    return ctx.fns.ui.popupContent({ title: "Self-compaction", html });
}
