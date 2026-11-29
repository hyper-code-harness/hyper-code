/** Renders the proposed toolbar variants board of the Wireframer self-design. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const w = ctx.fns.w;
    const muted = 'font-size:11px;color:var(--w-ink-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis';
    const bar = 'display:flex;align-items:center;gap:6px;padding:4px 8px;border:1px solid var(--w-border);border-radius:8px;background:var(--w-surface-chrome)';
    const sep = '<span aria-hidden="true" style="width:1px;height:16px;background:var(--w-border)"></span>';
    const grow = '<span style="flex:1"></span>';
    const btn = (id: string, label: string, primary = false) => w.button({ widgetId: 'toolbar.' + id, label, size: 'sm', tone: primary ? 'primary' : 'ghost' });
    const text = (id: string, label: string, body: string, style = '') => '<span data-widget-id="toolbar.' + id + '" data-selection-label="' + label + '" style="' + muted + ';' + style + '">' + body + '</span>';
    const zoom = (v: string) => btn(v + '.zoomOut', '−') + btn(v + '.zoom', '62%') + btn(v + '.zoomIn', '+') + btn(v + '.fit', 'Fit');
    const variant = (id: string, name: string, note: string, body: string) => '<div data-widget-id="toolbar.' + id + '" data-selection-label="' + name + '" style="display:grid;gap:5px">'
        + '<div style="display:flex;align-items:baseline;gap:8px"><strong style="font-size:12px;white-space:nowrap">' + name + '</strong><span style="' + muted + '">' + note + '</span></div>' + body + '</div>';

    const a = variant('a', 'A · Три зоны', 'Слева — где я, в центре — чем работаю, справа — вид и действия',
        '<div style="' + bar + '">' + btn('a.design', 'Mini CRM ▾') + text('a.crumbs', 'Путь до выбранного', '03 / Контакты › Елена Орлова', 'flex:none')
        + grow + btn('a.select', 'Select', true) + btn('a.hand', 'Hand') + grow + zoom('a') + sep + btn('a.refresh', '⟳ Refresh') + btn('a.more', '⋯') + '</div>');

    const b = variant('b', 'B · Две строки', 'Вторая строка появляется при выборе и несёт действия над ним',
        '<div style="display:grid;gap:4px"><div style="' + bar + '">' + btn('b.design', 'Mini CRM ▾') + btn('b.boards', 'Boards 6 ▾') + grow + zoom('b') + sep + btn('b.refresh', '⟳ Refresh') + btn('b.more', '⋯') + '</div>'
        + '<div data-widget-id="toolbar.b.context" data-selection-label="Строка выбранного" style="' + bar + '">' + text('b.id', 'Id и файл выбранного', 'contacts.all.elena · contacts.ts', 'flex:1')
        + btn('b.ask', '✦ Ask agent', true) + btn('b.code', 'Code') + btn('b.copy', 'Copy id') + btn('b.parent', '↑ Parent') + btn('b.clear', '×') + '</div></div>');

    const c = variant('c', 'C · Палитра внизу', 'Сверху только статус, инструменты — плавающей плашкой над холстом',
        '<div style="display:grid;gap:4px"><div style="' + bar + '">' + text('c.path', 'Путь исходника', 'designs/mini-crm · 03 / Контакты › Елена Орлова', 'flex:1') + text('c.status', 'Статус превью', 'Превью актуально · 6 бордов') + '</div>'
        + '<div style="display:flex;justify-content:center"><div data-widget-id="toolbar.c.palette" data-selection-label="Плавающая палитра" style="' + bar + ';border-radius:999px;padding:4px 10px;box-shadow:0 6px 18px #10182833">'
        + btn('c.select', 'Select', true) + btn('c.hand', 'Hand') + btn('c.ask', '✦ Ask') + sep + zoom('c') + sep + btn('c.refresh', '⟳') + btn('c.more', '⋯') + '</div></div></div>');

    const heading = w.heading({ widgetId: 'toolbar.title', title: 'Меню: три варианта', meta: 'В меню «⋯»: исходник, сброс патчей, ссылка на борд, PNG', actions: w.badge({ widgetId: 'toolbar.proposal', text: 'Предложение', tone: 'warning' }) });
    return d.board({ title: 'Меню: варианты', body: heading + a + b + c });
}
