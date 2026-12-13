/**
 * Draws an agent as a list row or a card: its chat icon, title, id, project and whether it runs.
 *
 * Reads nothing: the agent comes in as opts — agent.brief reads exactly these fields — so a design board draws a
 * row with literal values (docs/draw-functions.md).
 * @param opts.id Agent id: the row links to its chat, and it stands in where there is no title or project.
 * @param opts.title Title of the chat.
 * @param opts.icon Stored icon of the agent; empty draws the model's logo.
 * @param opts.model Model route of the agent, "provider:modelId".
 * @param opts.project Title of the agent's project.
 * @param opts.running The agent is working: a ring around its icon and a running dot.
 * @param opts.variant Row for lists, card for dashboards. @default "row"
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Agent id: the row links to its chat, and it stands in where there is no title or project. */
    id: string;
    /** Title of the chat. */
    title?: string;
    /** Stored icon of the agent; empty draws the model's logo. */
    icon?: string | null;
    /** Model route of the agent, "provider:modelId". */
    model?: string;
    /** Title of the agent's project. */
    project?: string | null;
    /** The agent is working: a ring around its icon and a running dot. */
    running?: boolean;
    /** Row for lists, card for dashboards. @default "row" */
    variant?: "row" | "card";
}): string {
    const esc = (v: unknown) => ctx.fns.w.escape({ text: String(v ?? "") });
    if ("agentId" in opts) throw new Error("w.agentRow: `agentId` is gone — the widget reads nothing; pass the agent itself: `w.agentRow(await agent.brief({ id }))`");
    const model = String(opts.model ?? "");
    const lead = ctx.fns.w.chatIcon({ icon: opts.icon ?? "", model, size: "sm", active: opts.running });
    if (opts.variant === "card") return ctx.fns.w.card({ body: `<div class="w-agent-card">${ctx.fns.w.chatIcon({ icon: opts.icon ?? "", model, size: "md", active: opts.running })}<div><div class="w-agent-title">${esc(opts.title || opts.id)}</div><div class="w-row-detail">${esc(opts.id)}${opts.project ? ` · ${esc(opts.project)}` : ""} · ${esc(model.split(":").pop())}</div></div></div>` });
    return ctx.fns.w.listRow({ label: String(opts.title || opts.id), lead, hint: opts.project ? String(opts.project) : String(opts.id), dot: opts.running ? "running" : undefined, action: { href: `/agent/${encodeURIComponent(opts.id)}` } });
}
