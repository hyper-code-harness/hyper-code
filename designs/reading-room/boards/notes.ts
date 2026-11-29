/** The notes page of the Reading Room design: observations and one open question. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const w = ctx.fns.w;
    const heading = w.heading({ widgetId: "notes.title", title: "Заметки на полях", meta: "Мысли, к которым хочется вернуться" });
    const panels = await ctx.fns.wireframer.cards({ board: d.id, items: [
        { id: "observations", title: "Наблюдения", rows: [
            ["pace", "Пройти знакомый маршрут медленнее", "Атлас тихих улиц · глава 3", "стр. 42"],
            ["map", "Нарисовать карту района по памяти", "Атлас тихих улиц · глава 4", "стр. 61"],
        ] },
        { id: "question", title: "Вопрос к следующей главе", rows: [
            ["windows", "Почему рассказчик запоминает окна, а не дома?", "Вернуться после чтения", "стр. 64"],
        ] },
    ] });
    return d.board({ title: "Заметки на полях", body: heading + `<div class="wf-stack">${panels}</div>` });
}
