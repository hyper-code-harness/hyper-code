/** Renders the design folder board of the Wireframer self-design. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const w = ctx.fns.w;
    const heading = w.heading({ widgetId: 'folder.title', title: 'Папка дизайна', meta: 'Одна папка — один дизайн, один файл — один борд. Ничего не монтируется' });
    const files: Array<[id: string, label: string, hint: string]> = [
        ['manifest', 'studio.json', 'название и порядок бордов'],
        ['overview', 'boards/overview.ts', '01'],
        ['deals', 'boards/deals.ts', '02'],
        ['contacts', 'boards/contacts.ts', '04'],
        ['more', 'ещё 4 борда', '03, 05–07'],
        ['frame', 'parts/frame.ts', 'общая шапка'],
        ['css', 'design.css', 'стили дизайна'],
    ];
    const tree = w.card({ widgetId: 'folder.tree', title: 'designs/mini-crm', flush: true, body: w.list({ body: files.map(([id, label, hint]) => w.listRow({ widgetId: 'folder.tree.' + id, label, hint })).join('') }) });
    const call = await w.code({ lang: 'ts', code: "wireframer.open({ file: 'designs/mini-crm' })" });
    const open = w.card({ widgetId: 'folder.open', title: 'Открыть', body: '<div data-widget-id="folder.open.call" data-selection-label="Вызов открытия">' + call + '</div>' + w.keyValue({ items: [
        { key: 'Борды', value: 7 },
        { key: 'Общие части', value: 'parts/frame.ts' },
        { key: 'Версия манифеста', value: 2 },
    ] }), footer: w.badge({ widgetId: 'folder.open.mounted', text: 'Читается из папки · не плагин', tone: 'success' }) });
    return d.board({ title: 'Папка дизайна', body: heading + '<div class="wf-cols">' + tree + open + '</div>' });
}
