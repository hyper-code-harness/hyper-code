/**
 * Linear-style small marks: a status circle by category, priority bars, a person's or agent's face
 *
 * Pure: returns markup only. Used by every issues view.
 */
export default function (ctx: Context, _session: Session | null, _opts: {} = {}) {
    const w = ctx.fns.w;
    const esc = (text: unknown) => ctx.fns.procs.ui.escape({ text });
    const svg = (body: string) => `<svg class="li-ico" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">${body}</svg>`;
    const status = (category: string) => ({
        backlog: svg(`<circle cx="7" cy="7" r="6" fill="none" stroke="#9ca3af" stroke-width="1.5" stroke-dasharray="2 2"/>`),
        todo: svg(`<circle cx="7" cy="7" r="6" fill="none" stroke="#9ca3af" stroke-width="1.5"/>`),
        started: svg(`<circle cx="7" cy="7" r="6" fill="none" stroke="#f2c94c" stroke-width="1.5"/><path d="M7 3a4 4 0 0 1 0 8z" fill="#f2c94c"/>`),
        review: svg(`<circle cx="7" cy="7" r="6" fill="none" stroke="#26b5ce" stroke-width="1.5"/><path d="M7 3a4 4 0 1 1-4 4h4z" fill="#26b5ce"/>`),
        done: svg(`<circle cx="7" cy="7" r="7" fill="#5e6ad2"/><path d="M4 7.2l2 2 4-4.2" stroke="#fff" stroke-width="1.6" fill="none"/>`),
        canceled: svg(`<circle cx="7" cy="7" r="7" fill="#9ca3af"/><path d="M4.8 4.8l4.4 4.4M9.2 4.8l-4.4 4.4" stroke="#fff" stroke-width="1.5"/>`),
    } as Record<string, string>)[category] ?? "";
    const priority = (p: number) => p === 1
        ? svg(`<rect x="1" y="1" width="12" height="12" rx="3" fill="#f2994a"/><path d="M7 3.5v4.2M7 9.6v.6" stroke="#fff" stroke-width="1.6"/>`)
        : p === 0 ? svg(`<path d="M2 7h2M6 7h2M10 7h2" stroke="#9ca3af" stroke-width="1.5"/>`)
        : svg([[2, 8, 4], [6, 5, 7], [10, 2, 10]].map(([x, y, h], i) => `<rect x="${x}" y="${y}" width="2.5" height="${h}" rx="1" fill="${i < 5 - p ? "#6b7280" : "#d1d5db"}"/>`).join(""));
    const actor = (a: types.issues.Person | null | undefined, size: 20 | 24 = 20) => !a
        ? `<span class="li-face" title="Unassigned">${svg(`<circle cx="7" cy="7" r="6" fill="none" stroke="#9ca3af" stroke-width="1.2" stroke-dasharray="1.5 1.5"/>`)}</span>`
        : `<span class="li-face"${a.kind === "agent" ? ` data-agent-chat="${esc(a.ref.slice(6))}" role="link" tabindex="0"` : ""} title="${a.kind === "agent" ? `Agent · ${esc(a.name)} — open chat` : `Person · ${esc(a.name)}`}">${a.kind === "agent" ? w.avatar({ agent: { model: a.model ?? null, icon: a.icon ?? null }, size, online: a.running }) : w.avatar({ name: a.name, src: a.picture ?? undefined, size })}</span>`;
    const priorities = ["No priority", "Urgent", "High", "Medium", "Low"];
    const when = (iso: string | null | undefined) => {
        if (!iso) return "";
        const d = new Date(iso), ms = Date.now() - d.getTime();
        if (ms < 60_000) return "just now";
        if (ms < 3_600_000) return `${Math.floor(ms / 60_000)} min ago`;
        if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)} h ago`;
        return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    };
    return { status, priority, actor, priorities, when, esc };
}
