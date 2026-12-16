/** Shared header, period/source filter bar, and section tabs for LLM Usage boards. */
export default function (ctx: Context, d: types.wireframer.Scope, opts: { title: string; body: string; meta?: string }): string {
    const w = ctx.fns.w;
    const sections: Array<[string, string]> = [
        ["overview", "Обзор: токены и кэш"],
        ["relay", "Внешние клиенты (Node)"],
        ["attempts", "Попытки и покрытие"],
    ];

    const periodPills = [
        w.badge({ widgetId: d.id + ".p24h", text: "24ч", tone: "neutral" }),
        w.badge({ widgetId: d.id + ".p7d", text: "7д", tone: "neutral" }),
        w.badge({ widgetId: d.id + ".p14d", text: "14д", tone: "info" }),
        w.badge({ widgetId: d.id + ".p30d", text: "30д", tone: "neutral" }),
    ].join(" ");

    const sourcePills = [
        w.badge({ widgetId: d.id + ".sAll", text: "Все", tone: "info" }),
        w.badge({ widgetId: d.id + ".sLocal", text: "Local", tone: "neutral" }),
        w.badge({ widgetId: d.id + ".sNode", text: "Node", tone: "neutral" }),
    ].join(" ");

    const head = w.heading({
        widgetId: d.id + ".title",
        title: opts.title,
        meta: opts.meta ?? "UTC · токены, кэш и потребители (без цен и текстов)",
        actions: `<div class="lu-filters">${periodPills}<span class="lu-sep">·</span>${sourcePills}</div>`,
    }) + w.tabs({
        variant: "underline",
        active: d.id,
        items: sections.map(([id, label]) => ({
            id,
            label,
            attrs: { "data-widget-id": d.id + ".tab." + id },
        })),
    });

    return d.board({ title: opts.title, body: head + `<div class="wf-stack">${opts.body}</div>` });
}
