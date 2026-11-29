/** Postgres failover: fence before promote, any doubt stops for a human. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const { step, decision, database, link } = await ctx.fns.svg.flowHelpers({});
    const alert = step("Сбой primary", { id: "alert" });
    const quorum = decision("Есть кворум?", { id: "quorum" });
    const fence = step("Изолировать старый primary", { id: "fence" });
    const fenced = decision("Изоляция подтверждена?", { id: "fenced" });
    const promote = database("Promote реплики", { id: "promote" });
    const route = step("Переключить трафик", { id: "route" });
    const stop = step("СТОП · ручное восстановление", { id: "stop" });
    const body = await ctx.fns.diagramer.flow({
        sheet: d.id,
        compact: true,
        mainPath: ["alert", "quorum", "fence", "fenced", "promote", "route"],
        nodes: [alert, quorum, fence, fenced, promote, route, stop],
        edges: [
            link(alert, quorum),
            link(quorum, fence, "Да"),
            link(quorum, stop, "Нет", { bundle: "stop" }),
            link(fence, fenced),
            link(fenced, promote, "Да"),
            link(fenced, stop, "Нет", { bundle: "stop" }),
            link(promote, route),
        ],
    });
    return d.board({ title: "Postgres failover", body });
}
