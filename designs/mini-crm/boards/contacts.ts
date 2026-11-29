/** Contacts: everyone in one list, Elena selected. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const people = await ctx.fns.wireframer.cards({ board: d.id, items: [
        { id: "all", title: "Все контакты", selectedRow: "elena", rows: [
            ["elena", "Елена Орлова", "Север · руководитель отдела продаж", "1 сделка"],
            ["dmitry", "Дмитрий Волков", "Вектор · директор", "1 сделка"],
            ["maria", "Мария Ким", "Маяк · операционный менеджер", "2 сделки"],
        ] },
    ] });
    return d.parts.frame({ title: "Контакты", action: "+ Контакт", body: people });
}
