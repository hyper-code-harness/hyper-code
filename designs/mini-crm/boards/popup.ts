/** The Ask agent form as it opens under a selected row (a static picture of it). */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const w = ctx.fns.w;
    const part = (id: string, label: string, body: string) => `<div data-widget-id="${id}" data-selection-label="${label}">${body}</div>`;
    const row = w.card({ title: "Требуют внимания", flush: true, body: w.list({ body: w.listRow({ widgetId: "popup.anchor", label: "Отправить условия пилота", detail: "Север · Анна Смирнова", hint: "3 дек.", selected: true }) }) });
    // A static picture of the real form (w.composer): the target above the text, the round send button inside the field.
    const form = `<div style="display:grid;gap:4px;padding:6px 10px;border:1px solid var(--w-focus);border-radius:12px;background:var(--w-surface-document)">`
        + `<div class="w-msg-caption" data-widget-id="popup.target" data-selection-label="Target line">01 / Обзор › Отправить условия пилота</div>`
        + part("popup.input", "Message field", `<div style="min-height:40px;color:var(--w-ink-faint)">What would you like to change?</div>`)
        + `<div style="display:flex;justify-content:flex-end">` + part("popup.send", "Send button", w.sendButton({})) + `</div></div>`;
    const popup = `<div class="crm-popup" data-widget-id="popup.card" data-selection-label="Ask agent popup">${form}</div>`;
    return d.board({ title: "Ask agent", body: row + popup });
}
