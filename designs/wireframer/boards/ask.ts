/** Renders the Ask agent board of the Wireframer self-design. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const w = ctx.fns.w;
    const muted = 'font-size:11px;color:var(--w-ink-muted)';
    const heading = w.heading({ widgetId: 'ask.title', title: 'Спросить агента', meta: 'Окно открывается на месте, под выбранным виджетом' });
    const anchor = w.card({ flush: true, body: w.list({ body: w.listRow({ widgetId: 'ask.anchor', label: 'Елена Орлова', detail: 'Гавань', hint: 'выбрано', selected: true }) }) });
    // The real form is w.composer; here it is a static picture of it, so its parts can be selected one by one.
    const popup = '<div data-widget-id="ask.popup" data-selection-label="Окно Ask agent" style="padding:6px;border:1px solid var(--w-border);border-radius:12px;background:var(--w-surface-raised);box-shadow:0 12px 36px #10182828">'
        + '<div style="display:grid;gap:4px;padding:6px 10px;border:1px solid var(--w-focus);border-radius:12px;background:var(--w-surface-document)">'
        + '<div data-widget-id="ask.popup.target" data-selection-label="Цель над текстом" style="' + muted + '">03 / Контакты › Елена Орлова</div>'
        + '<div data-widget-id="ask.popup.input" data-selection-label="Поле сообщения" style="min-height:40px;font-size:14px">Сделай имя жирным и добавь должность</div>'
        + '<div style="display:flex;align-items:center;justify-content:space-between"><span data-widget-id="ask.popup.keys" data-selection-label="Подсказка клавиш" style="' + muted + '">↵ — отправить · ⇧↵ — новая строка · Esc — закрыть</span>'
        + '<span data-widget-id="ask.popup.send" data-selection-label="Кнопка отправки">' + w.sendButton({}) + '</span></div></div></div>';
    const target = w.card({ widgetId: 'ask.target', title: 'Что получит агент', body: w.keyValue({ items: [
        { key: 'Дизайн', value: 'Mini CRM' },
        { key: 'Борд', value: 'contacts · 03 / Контакты' },
        { key: 'Виджет', value: 'contacts.all.elena' },
        { key: 'Файл', value: 'designs/mini-crm/boards/contacts.ts' },
    ] }), footer: w.badge({ widgetId: 'ask.target.pinned', text: 'Цель закрепляется при открытии окна', tone: 'info' }) });
    return d.board({ title: 'Спросить агента', body: heading + '<div class="wf-cols"><div style="display:grid;gap:8px;align-content:start">' + anchor + popup + '</div>' + target + '</div>' });
}
