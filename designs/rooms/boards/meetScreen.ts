/** Screen sharing: the shared screen takes the stage, people go to a filmstrip on the right. */
export default function (ctx: Context, d: types.wireframer.Scope): string {
    const id = (s: string) => `data-widget-id="${d.id}.${s}"`;
    const t = d.parts.tile;
    const stage = `<div class="mt-stage share"><div class="mt-screen" ${id("screen")}><div class="mt-screenbar">${ctx.fns.w.icon({ name: "screencast", size: 14 })} You are presenting · <span class="mt-link" ${id("stop")}>Stop presenting</span></div><span>Shared screen: localhost:3010 / Rooms</span></div>`
        + `<div class="mt-strip">` + t({ key: "nr", name: "Nikolai", colour: "#5865f2", small: true, video: true })
        + t({ key: "as", name: "Anna", colour: "#e67e22", state: "talk", small: true })
        + t({ key: "iv", name: "Ivan", colour: "#16a085", state: "muted", small: true })
        + t({ key: "lp", name: "Guest (lapop)", colour: "#8e44ad", state: "muted", small: true }) + `</div></div>`;
    return d.board({ title: "Meeting — screen sharing", body: d.parts.meet({ stage, on: ["screen", "noise"], caption: "Sharing → stage shows the screen, people move to a filmstrip; the speaker keeps the blue ring. Someone else sharing → «Anna is presenting», your Share button asks «Take over?»." }) });
}
