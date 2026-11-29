/** Cards, lists, tables and numbers of Hyper's widget library. Sample data only. */
export default async function (ctx: Context, d: types.wireframer.Scope): Promise<string> {
    const w = ctx.fns.w;
    const numbers = w.stats({ items: [
        { label: "Open tasks", value: 8 },
        { label: "Done this week", value: 31, sub: "+6", tone: "success" },
        { label: "Waiting on review", value: 3, tone: "warning" },
        { label: "Failed runs", value: 1, tone: "danger" },
    ] });
    const people = await ctx.fns.wireframer.cards({ board: d.id, items: [
        { id: "team", title: "Team", badge: { text: "4 people", tone: "neutral" }, selectedRow: "mira", rows: [
            ["mira", "Mira Lindqvist", "Design · lead", "3 tasks"],
            ["tomas", "Tomas Reyes", "Engineering", "5 tasks"],
            ["aiko", "Aiko Tanaka", "Research", "idle"],
        ] },
        { id: "today", title: "Today", badge: { text: "2 due", tone: "danger" }, rows: [
            ["review", "Review the onboarding flow", "Mira · 14:00", "due"],
            ["notes", "Send meeting notes", "Tomas", "due"],
        ] },
    ] });
    const facts = w.card({ widgetId: "content.facts", title: "Details", icon: "info", body: w.keyValue({ items: [
        { key: "Project", value: "Lighthouse" }, { key: "Owner", value: "Mira Lindqvist" },
        { key: "Started", value: "12 Nov 2026" }, { key: "Runs", value: 42 },
    ] }), footer: w.badge({ widgetId: "content.facts.state", text: "On track", tone: "success" }) });
    const table = w.card({ widgetId: "content.table", title: "Recent runs", flush: true, body: w.table({
        columns: [{ key: "run", label: "Run" }, { key: "agent", label: "Agent" }, { key: "took", label: "Took" }, { key: "result", label: "Result" }],
        rows: [
            { run: "#42", agent: "planner", took: "1 m 12 s", result: "ok" },
            { run: "#41", agent: "reviewer", took: "48 s", result: "ok" },
            { run: "#40", agent: "planner", took: "3 m 05 s", result: "failed" },
        ],
    }) });
    const trend = w.card({ widgetId: "content.trend", title: "Runs per day", body: `<div style="display:flex;align-items:center;gap:12px">`
        + w.sparkline({ values: [3, 5, 4, 8, 6, 9, 12, 10, 14], tone: "success", size: "lg" }) + w.sparkline({ values: [9, 7, 8, 5, 6, 3, 4, 2], tone: "danger", size: "lg" }) + `</div>` });
    const nothing = w.card({ widgetId: "content.empty", title: "Archive", body: w.empty({ icon: "archive", title: "Nothing archived yet", hint: "Finished tasks land here after a week" }) });
    return d.board({ title: "Content", body: w.heading({ widgetId: "content.title", title: "Content", meta: "Numbers, cards, lists, a table, an empty state" })
        + w.crumbs({ items: [{ label: "Projects" }, { label: "Lighthouse" }, { label: "Overview" }] })
        + numbers + `<div class="wf-cols">${people}</div><div class="wf-cols">${facts}${trend}</div>` + table + nothing });
}
