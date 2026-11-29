/** Overview: three counters and the tasks that need attention. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const counters = await ctx.fns.wireframer.cards({ board: d.id, items: [
        { id: "open", title: "Открытые сделки", badge: { text: "8", tone: "neutral" } },
        { id: "value", title: "В работе", badge: { text: "30 000 ₽", tone: "success" } },
        { id: "today", title: "Задачи на сегодня", badge: { text: "3 задачи", tone: "danger" } },
    ] });
    const attention = await ctx.fns.wireframer.cards({ board: d.id, items: [
        { id: "attention", title: "Требуют внимания", rows: [
            ["pilot", "Отправить условия пилота", "Север · Анна Смирнова", "3 дек."],
            ["demo", "Подтвердить демо", "Вектор · Илья Волков", "4 дек."],
        ] },
    ] });
    return d.parts.frame({ title: "Обзор", body: `<div class="wf-grid">${counters}</div>` + attention });
}
