/** A little person figure (head + body), coloured, optional name under it and a state: talk (green glow), muted, away (dimmed). */
export default function (_ctx: Context, d: types.wireframer.Scope, opts: { key: string; name?: string; colour: string; state?: "talk" | "muted" | "away"; size?: number }): string {
    const s = opts.size ?? 26;
    const fig = `<svg viewBox="0 0 20 28" width="${s * 20 / 28}" height="${s}" aria-hidden="true"><circle cx="10" cy="6" r="5" fill="${opts.colour}"/><path d="M2 27v-7a8 8 0 0 1 16 0v7z" fill="${opts.colour}"/></svg>`;
    return `<span class="pp${opts.state ? " " + opts.state : ""}" title="${opts.name ?? ""}" data-widget-id="${d.id}.p.${opts.key}">${fig}${opts.name ? `<i>${opts.name}</i>` : ""}</span>`;
}
