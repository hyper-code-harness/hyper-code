/** Reactions picker and the More menu, open over the stage. */
export default function (ctx: Context, d: types.wireframer.Scope): string {
    const id = (s: string) => `data-widget-id="${d.id}.${s}"`;
    const I = (n: string) => ctx.fns.w.icon({ name: n, size: 16 });
    const t = d.parts.tile;
    const stage = `<div class="mt-stage">` + t({ key: "nr", name: "Nikolai", colour: "#5865f2", react: "👍" }) + t({ key: "as", name: "Anna", colour: "#e67e22", state: "talk", react: "🎉" })
        + t({ key: "iv", name: "Ivan", colour: "#16a085", state: "muted" }) + t({ key: "lp", name: "Guest (lapop)", colour: "#8e44ad", state: "muted" }) + `</div>`;
    const reactions = `<div class="mt-pop react" ${id("reactions")}>` + ["💖", "👍", "🎉", "👏", "😂", "🤔"].map((e, i) => `<span ${id("reaction." + i)}>${e}</span>`).join("") + `</div>`;
    const more = `<div class="mt-pop more" ${id("menu")}>`
        + [["gear-six", "Settings & devices"], ["squares-four", "Change layout"], ["arrows-out", "Full screen"], ["link", "Copy meeting link"], ["closed-captioning", "Live captions"], ["warning", "Report a problem"]]
            .map(([i, l], n) => `<div ${id("menu." + n)}>${I(i)} ${l}</div>`).join("") + `</div>`;
    const layout = `<div class="mt-pop layout" ${id("layout")}><b>Layout</b>` + [["Auto", true], ["Tiled", false], ["Spotlight (speaker)", false], ["Sidebar", false]].map(([l, s], n) => `<div ${id("layout." + n)}>${I(s ? "radio-button" : "circle")} ${l}</div>`).join("") + `<div class="mt-dim">Max tiles: 9</div></div>`;
    return d.board({ title: "Meeting — reactions & more", body: d.parts.meet({ stage, overlay: reactions + more + layout, on: ["react", "more", "noise"], caption: "Reactions: one click sends, the emoji floats over your tile ~3 s for everyone (the tile corner, not the chat). More → menu; «Change layout» opens the layout dialog." }) });
}
