/** Deals: one column per stage with its total and its deals. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const stages = await ctx.fns.wireframer.cards({ board: d.id, items: [
        { id: "new", title: "Новые", badge: { text: "160 000 ₽", tone: "info" }, rows: [["vector", "Вектор · пилот", "Илья Волков", ""]] },
        { id: "negotiation", title: "Переговоры", badge: { text: "480 000 ₽", tone: "info" }, rows: [["north", "Север · внедрение CRM", "Анна Смирнова", ""]] },
        { id: "proposal", title: "Предложение", badge: { text: "320 000 ₽", tone: "info" }, rows: [["beacon", "Маяк · продление", "Мария Соколова", ""]] },
    ] });
    return d.parts.frame({ title: "Сделки", action: "+ Новая сделка", body: `<div class="wf-grid">${stages}</div>` });
}
