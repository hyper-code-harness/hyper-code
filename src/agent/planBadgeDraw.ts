/**
 * Draws the plan element of a chat's message box from the plan's title and tasks the caller gives.
 *
 * The drawing half of agent.planBadge: it reads nothing, so a design board or a test draws every state with
 * literal tasks. With tasks it is a count pill ("2/4") — blue while a task is being worked on, grey when the plan
 * is paused or waits, green when every task is done; the tooltip names the plan and the current task. Without
 * tasks it is a quiet list icon that opens an empty list. A click opens agent.planPopup.
 * @param opts.agentId Chat whose plan popup the element opens.
 * @param opts.title Name of the plan, shown in the tooltip. @default "Plan"
 * @param opts.tasks Tasks of the plan in order, each with its title and status (done, active or anything else for not started).
 * @param opts.paused True when the plan is paused. @default false
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Chat whose plan popup the element opens. */
    agentId: string;
    /** Name of the plan, shown in the tooltip. @default "Plan" */
    title?: string;
    /** Tasks of the plan in order, each with its title and status (done, active or anything else for not started). */
    tasks?: Array<{ title?: string; status?: string }>;
    /** True when the plan is paused. @default false */
    paused?: boolean;
}): string {
    const agentId = String(opts.agentId ?? "");
    const tasks = opts.tasks ?? [];
    const open = { popup: { method: "agent.planPopup", params: { agentId } } };
    if (!tasks.length) return ctx.fns.w.iconButton({ icon: "list-checks", label: "No plan — click to add tasks", action: open, marks: { action: "plan", entity: "agent", id: agentId, status: "none" } });
    const done = tasks.filter(t => t.status === "done").length;
    const active = tasks.find(t => t.status === "active");
    const state = done === tasks.length ? "done" : opts.paused ? "paused" : active ? "working" : "waiting";
    const what = state === "done" ? "all done" : state === "paused" ? `paused at: ${active?.title ?? tasks.find(t => t.status !== "done")?.title ?? ""}` : `now: ${active?.title ?? tasks.find(t => t.status !== "done")?.title ?? ""}`;
    const name = String(opts.title || "Plan");
    return ctx.fns.w.badge({
        text: `${done}/${tasks.length}`,
        tone: state === "done" ? "success" : state === "working" ? "info" : "neutral",
        action: open,
        title: `${name} · ${done} of ${tasks.length} tasks done · ${what.length > 120 ? what.slice(0, 119) + "…" : what} — click to open`,
        marks: { action: "plan", entity: "agent", id: agentId, status: state },
    });
}
