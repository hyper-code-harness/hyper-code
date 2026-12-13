/**
 * Draws a person or an agent: photo, coloured initials, or the agent's own chat icon.
 *
 * Reads nothing: an agent's icon and model come in as opts (agent.brief reads them), so a design board draws any
 * face with literal values (docs/draw-functions.md).
 * @param opts.name Name for initials and the tooltip.
 * @param opts.src Photo URL.
 * @param opts.agent Draw an agent's face instead of initials: its stored icon and its model, as w.chatIcon takes them. An agent nobody knows — `{}` — is a robot.
 * @param opts.size Size in px. @default 24
 * @param opts.online The person is here now: a green ring around the face.
 */
export default function (ctx: Context, _session: Session | null, opts: {
    /** Name for initials and the tooltip. */
    name?: string;
    /** Photo URL. */
    src?: string;
    /** Draw an agent's face instead of initials: its stored icon and its model, as w.chatIcon takes them. An agent nobody knows — `{}` — is a robot. */
    agent?: { icon?: string | null; model?: string | null };
    /** Size in px. @default 24 */
    size?: 20 | 24 | 32 | 40;
    /** The person is here now: a green ring around the face. */
    online?: boolean;
}): string {
    const esc = (v: unknown) => ctx.fns.w.escape({ text: String(v ?? "") });
    if ("agentId" in opts) throw new Error("w.avatar: `agentId` is gone — the widget reads nothing; pass `agent: { icon, model }` (agent.brief reads them)");
    const size = opts.size ?? 24;
    const on = opts.online ? " data-online" : "";
    const name = String(opts.name ?? "");
    if (opts.agent) {
        const face = opts.agent.model != null ? ctx.fns.w.chatIcon({ icon: opts.agent.icon ?? "", model: String(opts.agent.model), size: size >= 32 ? "md" : "sm" }) : ctx.fns.w.icon({ name: "robot" });
        return `<span class="w-avatar" data-size="${size}"${on} data-kind="agent" title="${esc(name)}">${face}</span>`;
    }
    const src = opts.src ? ctx.fns.w.safeUrl({ url: opts.src, image: true }) : null;
    if (src) return `<span class="w-avatar" data-size="${size}"${on} title="${esc(name)}"><img src="${esc(src)}" alt="" referrerpolicy="no-referrer" loading="lazy"></span>`;
    const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join("") || "?";
    let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
    return `<span class="w-avatar" data-size="${size}"${on} style="--w-hue:${h}" title="${esc(name)}" aria-label="${esc(name)}">${esc(initials)}</span>`;
}
