/**
 * One participant tile of the meeting stage. `d.parts.tile({ key, name, colour, state?, small?, video? })`.
 * state: talk (blue ring + wave badge) · muted (mic-slash badge) · hand (white hand pill, queue number) · warn (muted but talking).
 */
export default function (ctx: Context, d: types.wireframer.Scope, opts: { key: string; name: string; colour: string; state?: string; small?: boolean; video?: boolean; hand?: number; react?: string }): string {
    const id = (s: string) => `data-widget-id="${d.id}.tile.${opts.key}${s}"`;
    const ic = (name: string) => ctx.fns.w.icon({ name, size: 14 });
    const s = opts.state ?? "";
    return `<div class="mt-tile${s === "talk" ? " talk" : ""}${opts.small ? " sm" : ""}${opts.video ? " video" : ""}" ${id("")}>`
        + (opts.video ? `<span class="mt-videolbl">camera</span>` : `<span class="mt-ava" style="background:${opts.colour}">${opts.name[0]}</span>`)
        + (s === "muted" || s === "warn" ? `<span class="mt-badge" ${id(".muted")}>${ic("microphone-slash")}</span>` : "")
        + (s === "talk" ? `<span class="mt-badge on" ${id(".talking")}>${ic("waveform")}</span>` : "")
        + (opts.hand ? `<span class="mt-hand" ${id(".hand")}>${ic("hand")} ${opts.hand}</span>` : "")
        + (opts.react ? `<span class="mt-react" ${id(".react")}>${opts.react}</span>` : "")
        + `<span class="mt-name">${opts.name}</span></div>`;
}
