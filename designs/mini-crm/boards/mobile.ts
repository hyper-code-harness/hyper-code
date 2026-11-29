/** The contacts list on a phone: the same data in one narrow column. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const w = ctx.fns.w;
    const head = w.heading({ widgetId: d.id + ".title", title: "Контакты", meta: "3 человека", actions: w.button({ widgetId: d.id + ".add", label: "+", size: "sm", attrs: { "aria-disabled": true } }) });
    const people = await ctx.fns.wireframer.cards({ board: d.id, items: [
        { id: "all", title: "Все контакты", selectedRow: "elena", rows: [
            ["elena", "Елена Орлова", "Север · продажи", ""],
            ["dmitry", "Дмитрий Волков", "Вектор · директор", ""],
            ["maria", "Мария Ким", "Маяк · операции", ""],
        ] },
    ] });
    return d.board({ title: "Контакты · телефон", width: 390, body: head + people });
}
