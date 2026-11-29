/** Renders the shelf board of the Reading Room journal. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const w=ctx.fns.w;
    const heading=w.heading({widgetId:'shelf.title',title:"Книжная полка",meta:"Личный читательский дневник"});
    const books = [
        { id: 'shelf.book.atlas', title: 'Атлас тихих улиц', author: 'Мира Ланская', genre: 'Эссе', pages: '64 из 192 стр.', status: 'Читаю сейчас', accent: '#32675c' },
        { id: 'shelf.book.light', title: 'Свет в мастерской', author: 'Лев Ратин', genre: 'Рассказы', pages: '208 стр.', status: 'На очереди', accent: '#b07445' },
        { id: 'shelf.book.river', title: 'Письма с реки', author: 'Ива Рин', genre: 'Роман', pages: '176 стр.', status: 'На очереди', accent: '#5479a0' },
    ];
    const tiles = books.map(book => w.tile({
        title: book.title, icon: 'book-open', attrs: { 'data-widget-id': book.id, 'data-selection-label': book.title },
        body: `<div style="display:grid;gap:12px;padding:12px;border-top:3px solid ${book.accent}"><div>${w.escape({text:book.author})}<br><small>${book.genre} · ${book.pages}</small></div><div>${w.badge({text:book.status,tone:book.status==='Читаю сейчас'?'success':'neutral'})}</div></div>`,
    })).join('');
    return d.board({ title: 'Книжная полка', body: `${heading}<div class="wf-grid">${tiles}</div>` });
}
