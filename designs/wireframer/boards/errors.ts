/** Renders the proposed error-states board of the Wireframer self-design. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const w = ctx.fns.w;
    const heading = w.heading({ widgetId: 'errors.title', title: 'Ошибки рядом с бордом', meta: 'Сломанный борд становится карточкой на своём месте, остальные рисуются' });
    const text = (body: string) => '<div style="font-size:12px;color:var(--w-ink-muted);padding-bottom:8px">' + body + '</div>';
    const cards = [
        w.card({ widgetId: 'errors.missing', title: 'Файла борда нет', body: text('В studio.json есть notes, а boards/notes.ts не найден. Остальные борды показаны.') + w.badge({ widgetId: 'errors.missing.status', text: '03 / notes', tone: 'danger' }), footer: w.button({ widgetId: 'errors.missing.ask', label: 'Спросить агента', size: 'sm' }) }),
        w.card({ widgetId: 'errors.board', title: 'Ошибка в борде', body: text('tasks.ts: listRow без label. Остальные 5 бордов показаны как обычно.') + w.badge({ widgetId: 'errors.board.status', text: '05 / Задачи', tone: 'danger' }), footer: w.button({ widgetId: 'errors.board.ask', label: 'Спросить агента', size: 'sm' }) }),
        w.card({ widgetId: 'errors.duplicate', title: 'Дубликат id', body: text('contacts.action встречается дважды: выбор попадёт в первый.') + w.badge({ widgetId: 'errors.duplicate.status', text: '2 виджета', tone: 'warning' }), footer: w.button({ widgetId: 'errors.duplicate.show', label: 'Показать оба', size: 'sm' }) }),
    ].join('');
    return d.board({ title: 'Ошибки рядом с бордом', body: heading + '<div class="wf-grid">' + cards + '</div>' });
}
