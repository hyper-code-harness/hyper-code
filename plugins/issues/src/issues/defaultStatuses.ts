/**
 * Returns the statuses a new Issues project starts with, in board order
 */
export default function (_ctx: Context, _session: Session | null, _opts: {} = {}): types.issues.StatusDef[] {
    return [
        { name: "Backlog", category: "backlog" },
        { name: "Todo", category: "todo" },
        { name: "In Progress", category: "started" },
        { name: "In Review", category: "review" },
        { name: "Done", category: "done" },
        { name: "Canceled", category: "canceled" },
    ];
}
