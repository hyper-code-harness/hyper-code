/** How an open tab keeps up with its folder, in the Wireframer self-design. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const w = ctx.fns.w;
    const heading = w.heading({ widgetId: 'refresh.title', title: 'Обновление превью', meta: 'Открытая вкладка следит за папкой дизайна и перерисовывается сама' });
    const saved = w.card({ widgetId: 'refresh.saved', title: 'Файл сохранён', flush: true, body: w.list({ body: [
        w.listRow({ widgetId: 'refresh.saved.source', label: 'boards/contacts.ts', detail: 'Агент или редактор сохранил борд', dot: 'success' }),
        w.listRow({ widgetId: 'refresh.saved.also', label: 'parts/, design.css, studio.json', detail: 'Любой файл дизайна считается так же' }),
        w.listRow({ widgetId: 'refresh.saved.same', label: 'Сохранение без изменений', detail: 'Ничего не перерисовывает' }),
    ].join('') }) });
    const kept = w.card({ widgetId: 'refresh.kept', title: 'После перерисовки', flush: true, body: w.list({ body: [
        w.listRow({ widgetId: 'refresh.kept.changed', label: 'Изменённый борд подсвечен', detail: 'Рамка гаснет через пару секунд', end: w.badge({ widgetId: 'refresh.kept.changed.badge', text: '04 / Контакты', tone: 'info' }) }),
        w.listRow({ widgetId: 'refresh.kept.camera', label: 'Камера на месте', detail: 'Масштаб и сдвиг те же' }),
        w.listRow({ widgetId: 'refresh.kept.selection', label: 'Выбор на месте', detail: 'contacts.all.elena' }),
    ].join('') }) });
    return d.board({ title: 'Обновление превью', body: heading + '<div class="wf-cols">' + saved + kept + '</div>' });
}
