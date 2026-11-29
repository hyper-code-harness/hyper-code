/** One deal: its details beside its history and tasks. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const panels = await ctx.fns.wireframer.cards({ board: d.id, items: [
        { id: "details", title: "Детали сделки", badge: { text: "В переговорах", tone: "success" }, rows: [
            ["amount", "Сумма", "480 000 ₽", ""],
            ["owner", "Ответственная", "Анна Смирнова", ""],
        ] },
        { id: "history", title: "История и задачи", rows: [
            ["pilot", "Отправить условия пилота", "Север · Анна Смирнова", "3 дек."],
            ["done", "Провели демо", "Заметка менеджера", "26 нояб."],
        ] },
    ] });
    return d.parts.frame({ title: "Север · внедрение CRM", action: "+ Заметка", body: `<div class="wf-cols">${panels}</div>` });
}
