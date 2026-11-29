/**
 * Renders a run of cards with stable widget ids, an optional status badge and rows.
 *
 * A shortcut for the most common board content: each card is `<board>.<id>`, its badge `<board>.<id>.status` and each row `<board>.<id>.<rowId>`. Lay the result out with the `wf-grid` (three columns) or `wf-cols` (two columns) class, or leave it stacked.
 * @param opts.board ID prefix for cards in this board.
 * @param opts.items Cards with stable IDs, optional status badges and rows.
 */
export default async function (
    ctx: Context,
    session: Session | null,
    opts: {
        /** ID prefix for cards in this board. */
        board: string;
        /** Cards with stable IDs, optional status badges and rows. */
        items: Array<{ id: string; title: string; selectedRow?: string; badge?: { text: string; tone: "neutral" | "info" | "success" | "warning" | "danger" }; rows?: Array<[id: string, label: string, detail: string, hint: string]> }>;
    },
): Promise<string> {
    const w = ctx.fns.w;
    return opts.items.map(c => {
        const key = opts.board + "." + c.id;
        const badge = c.badge ? w.badge({ widgetId: key + ".status", text: c.badge.text, tone: c.badge.tone }) : "";
        const rows = c.rows ? w.list({ body: c.rows.map(([id, label, detail, hint]) => w.listRow({ widgetId: key + "." + id, selected: c.selectedRow === id, label, detail, hint })).join("") }) : "";
        return w.card({ widgetId: key, title: c.title, body: badge + rows });
    }).join("");
}
