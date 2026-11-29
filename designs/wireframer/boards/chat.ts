/** Renders the chat loop board of the Wireframer self-design. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const w = ctx.fns.w;
    const heading = w.heading({ widgetId: 'chat.title', title: 'Сообщение и правка', meta: 'Чат слева, изменение исходника справа' });
    const wrap = (id: string, label: string, html: string) => '<div data-widget-id="' + id + '" data-selection-label="' + label + '">' + html + '</div>';
    const user = wrap('chat.user', 'Сообщение человека', w.message({ role: 'user', author: 'Николай', html: 'Сделай имя жирным и добавь должность<small data-widget-id="chat.user.caption" data-selection-label="Подпись цели" style="display:block;margin-top:.3em;opacity:.75">Mini CRM › 03 / Контакты › Елена Орлова</small>' }));
    const agent = wrap('chat.agent', 'Ответ агента', w.message({ role: 'agent', html: 'Поправил строку в <code>contacts.ts</code>, превью обновил в той же вкладке.' }));
    const before = await w.code({ lang: 'ts', diff: 'remove', code: "['elena', 'Елена Орлова', 'Гавань', '']" });
    const after = await w.code({ lang: 'ts', diff: 'add', code: "['elena', '**Елена Орлова**', 'Гавань · CFO', '']" });
    const edit = w.card({ widgetId: 'chat.edit', title: 'contacts.ts', body: wrap('chat.edit.before', 'Было', before) + wrap('chat.edit.after', 'Стало', after), footer: w.badge({ widgetId: 'chat.edit.scope', text: 'Изменена 1 строка · id сохранён', tone: 'success' }) });
    return d.board({ title: 'Сообщение и правка', body: heading + '<div class="wf-cols"><div style="display:grid;gap:8px;align-content:start">' + user + agent + '</div>' + edit + '</div>' });
}
