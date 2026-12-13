/**
 * Draws the subagents of a chat for the app popup from its model: a row per child with its state, time, what it is doing and its plan count.
 *
 * The pure half of agent.teamPopup (docs/draw-functions.md): it reads nothing and decides nothing, so a design
 * board or a test draws the list with a model written by hand. A running row carries Stop, which opens
 * agent.teamPopup again with `stop`.
 * @param opts.agentId Parent chat: Stop sends it along.
 * @param opts.title Title of the popup: "Subagents · 2 working".
 * @param opts.rows The children in the order they are listed; none says "No subagents in this chat.".
 * @param opts.notice What the last Stop did, above the list: "Stopped ab.".
 * @param opts.problem Said instead of the list when it cannot be shown: "Not your chat.", "No chat ab.".
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Parent chat: Stop sends it along. */
    agentId: string;
    /** Title of the popup: "Subagents · 2 working". */
    title: string;
    /** The children in the order they are listed; none says "No subagents in this chat.". */
    rows?: Array<{
        /** Id of the child: shown, and the link to its chat. */ id: string;
        /** Its name in the row: the title, or the id of a child without one. */ name: string;
        /** Tooltip of the name: the title in full; "" for a child without one. */ tip: string;
        /** Its dot: running (the row also gets Stop), error for a failed or stopped child, done for the rest. */ state: "running" | "error" | "done";
        /** Start of a running child's clock, ms since epoch. */ since?: number;
        /** What a finished child took: "2m 05s"; "" when unknown. */ time?: string;
        /** The task in work, or the status with the last summary: "done · wrote the report". */ doing: string;
        /** Plan count: "1/3"; "" without a plan. */ plan: string;
    }>;
    /** What the last Stop did, above the list: "Stopped ab.". */
    notice?: string;
    /** Said instead of the list when it cannot be shown: "Not your chat.", "No chat ab.". */
    problem?: string;
}): string {
    const esc = (text: unknown) => ctx.fns.w.escape({ text: String(text ?? "") });
    if (opts.problem) return ctx.fns.ui.popupContent({ title: opts.title, html: `<p class="text-sm text-error">${esc(opts.problem)}</p>` });
    const open = (params: Record<string, string>) => ({ popup: { method: "agent.teamPopup", params: { agentId: opts.agentId, ...params } } });
    const rows = opts.rows ?? [];
    const draw = (row: (typeof rows)[number]) => {
        const live = row.state === "running";
        const state = ctx.fns.w.dot({ state: row.state });
        const time = row.since ? ctx.fns.w.timer({ since: row.since }) : esc(row.time ?? "");
        const kill = live ? ctx.fns.w.iconButton({ icon: "x", label: `Stop ${row.name}`, tone: "danger", size: 24, action: { ...open({ stop: row.id }), confirm: `Stop ${row.name}?` }, marks: { action: "stop", entity: "agent", id: row.id } }) : "";
        return `<tr${live ? "" : " data-done"}><td>${state}</td><td><a href="/agent/${encodeURIComponent(row.id)}" title="Open the chat">${esc(row.id)}</a></td><td data-num>${time}</td><td data-grow title="${esc(row.tip)}">${esc(row.name)}</td><td data-grow data-quiet title="${esc(row.doing)}">${esc(row.doing)}</td><td data-num>${esc(row.plan)}</td><td>${kill}</td></tr>`;
    };
    const body = `${opts.notice ? `<p class="mb-2 text-xs text-muted">${esc(opts.notice)}</p>` : ""}${rows.length
        ? `<table class="w-procs"><thead><tr><th>S</th><th>ID</th><th data-num>Time</th><th>Name</th><th>Doing</th><th data-num>Plan</th><th></th></tr></thead><tbody>${rows.map(draw).join("")}</tbody></table>`
        : `<p class="text-sm text-muted">No subagents in this chat.</p>`}`;
    return ctx.fns.ui.popupContent({ title: opts.title, html: body });
}
