/**
 * What every Mini CRM screen shares: the title row with its one action, the section tabs, then the screen itself.
 * Called from a board as `d.parts.frame({ title, body, action })`.
 */
export default function (ctx: Context, d: types.wireframer.Scope, opts: { title: string; body: string; action?: string }): string {
    const w = ctx.fns.w;
    const sections: Array<[id: string, label: string]> = [["overview", "Обзор"], ["deals", "Сделки"], ["contacts", "Контакты"], ["tasks", "Задачи"]];
    const action = opts.action ? w.button({ widgetId: d.id + ".action", label: opts.action, attrs: { "aria-disabled": true }, size: "sm" }) : undefined;
    const head = w.heading({ widgetId: d.id + ".title", title: opts.title, meta: "Мини-CRM · демо", actions: action })
        + w.tabs({
            variant: "underline",
            // the deal page belongs to the Deals section
            active: d.id === "deal" ? "deals" : d.id,
            items: sections.map(([id, label]) => ({ id, label: d.id === "overview" && id === "overview" ? "Overview" : label, attrs: { "data-widget-id": d.id + ".tab." + id } })),
        });
    return d.board({ title: opts.title, body: head + `<div class="wf-stack">${opts.body}</div>` });
}
