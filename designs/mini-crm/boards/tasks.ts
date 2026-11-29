/** Tasks: today, then the rest of the week. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const lists = await ctx.fns.wireframer.cards({ board: d.id, items: [
        { id: "today", title: "Сегодня", rows: [["pilot", "Отправить условия пилота", "Север · Анна Смирнова", "3 дек."]] },
        { id: "week", title: "На этой неделе", rows: [["demo", "Подтвердить демо", "Вектор · Илья Волков", "4 дек."]] },
    ] });
    return d.parts.frame({ title: "Задачи", action: "+ Задача", body: lists });
}
