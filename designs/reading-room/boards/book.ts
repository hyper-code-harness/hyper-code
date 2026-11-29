/** The book page of the Reading Room design: where the reader stopped and one line from the diary. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const w = ctx.fns.w;
    const heading = w.heading({ widgetId: "book.title", title: "Атлас тихих улиц", meta: "Мира Ланская · эссе · 192 страницы" });
    const panels = await ctx.fns.wireframer.cards({ board: d.id, items: [
        { id: "bookmark", title: "Закладка", badge: { text: "Страница 64", tone: "success" }, rows: [
            ["chapter", "Глава 4 · Окна", "Дальше — прогулка по старому рынку", ""],
        ] },
        { id: "excerpt", title: "Из читательского дневника", rows: [
            ["quote", "«Улица начинается там, где кто-то замедлил шаг».", "Заметка на полях", "стр. 42"],
        ] },
    ] });
    return d.board({ title: "Атлас тихих улиц", body: heading + `<div class="wf-stack">${panels}</div>` });
}
