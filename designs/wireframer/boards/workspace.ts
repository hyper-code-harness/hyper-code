/** Renders the workspace board of the Wireframer self-design. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const w = ctx.fns.w;
    const muted = 'font-size:11px;color:var(--w-ink-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis';
    const tool = (id: string, label: string, pressed = false) => w.button({ widgetId: 'workspace.tool.' + id, label, size: 'sm', tone: pressed ? 'primary' : 'ghost' });
    const toolbar = '<div data-widget-id="workspace.toolbar" data-selection-label="Панель инструментов" style="display:flex;align-items:center;gap:6px;padding:4px 8px;border:1px solid var(--w-border);border-radius:8px;background:var(--w-surface-document)">'
        + '<span data-widget-id="workspace.source" data-selection-label="Путь исходника" style="' + muted + '">designs/mini-crm/boards/contacts.ts</span>'
        + tool('zoomOut', '−') + tool('fit', '62%') + tool('zoomIn', '+') + tool('hand', 'Hand') + tool('browse', 'Browse') + tool('select', 'Select', true)
        + '<span data-widget-id="workspace.status" data-selection-label="Статус выбора" style="' + muted + ';flex:1">Selected: Елена Орлова</span></div>';
    const boards: Array<{ id: string; caption: string; rows: Array<[id: string, label: string, detail: string, selected?: boolean]> }> = [
        { id: 'overview', caption: '01 / Обзор', rows: [['today', 'Сегодня', '3 задачи'], ['value', 'В работе', '4 сделки']] },
        { id: 'deals', caption: '02 / Сделки', rows: [['north', 'Север', 'Пилот'], ['harbor', 'Гавань', 'Договор']] },
        { id: 'contacts', caption: '03 / Контакты', rows: [['anna', 'Анна Смирнова', 'Север'], ['elena', 'Елена Орлова', 'Гавань', true]] },
    ];
    const ask = w.button({ widgetId: 'workspace.ask', label: '✦', size: 'sm', title: 'Ask agent' });
    const minis = boards.map(board => '<div data-widget-id="workspace.board.' + board.id + '" data-selection-label="Борд ' + board.caption + '"><div style="padding:0 0 5px 2px;font-size:11px;font-weight:700;color:#46576d">' + board.caption + '</div>'
        + w.card({ flush: true, body: w.list({ body: board.rows.map(([id, label, detail, selected]) => w.listRow({ widgetId: 'workspace.board.' + board.id + '.' + id, label, detail, selected: !!selected, end: selected ? ask : undefined })).join('') }) }) + '</div>').join('');
    const canvas = '<div data-widget-id="workspace.canvas" data-selection-label="Холст" style="flex:1;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;align-content:start;padding:14px;border-radius:8px;background:#e2e7ed">' + minis + '</div>';
    const hint = '<div data-widget-id="workspace.hint" data-selection-label="Подсказка" style="' + muted + '">Клик — выбрать виджет · клик по подписи — выбрать борд · перетаскивание — двигать холст · Enter или ✦ — спросить агента · Esc — снять выбор, ещё раз — выйти из Select</div>';
    return d.board({ title: 'Рабочая область', body: toolbar + canvas + hint });
}
