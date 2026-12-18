/** New room: a modal over the floor (from «+ Room» on a floor). Name, floor, a unique icon, kind and who may enter. The same form edits a room. */
export default function (ctx: Context, d: types.wireframer.Scope): string {
    const id = (s: string) => `data-widget-id="${d.id}.${s}"`;
    const I = (n: string, size: 16 | 20 = 20) => ctx.fns.w.icon({ name: n, size });
    const taken: Record<string, string> = { "rocket-launch": "Nikolai's room", "sun-horizon": "Daily", "planet": "Ivan's room", "handshake": "Meeting room", "coffee": "Coffee break", "first-aid-kit": "Reception", "paint-brush": "Design" };
    const icons = ["lightbulb", "rocket-launch", "sun-horizon", "planet", "handshake", "coffee", "first-aid-kit", "paint-brush", "code", "bug", "chart-line-up", "megaphone",
        "book-open", "flask", "headphones", "leaf", "mountains", "anchor", "cube", "puzzle-piece"];
    const grid = `<div class="rs-grid" ${id("icons")}>` + icons.map(n => `<span class="rs-ic${n === "lightbulb" ? " sel" : ""}${taken[n] ? " taken" : ""}" title="${taken[n] ? "Used by " + taken[n] : n}" ${id("icon." + n)}>${I(n)}</span>`).join("") + `</div>`;
    const opt = (k: string, sel: boolean, icon: string, title: string, sub: string) => `<div class="rm-opt${sel ? " sel" : ""}" ${id("kind." + k)}>${I(icon, 16)}<div><b>${title}</b><span class="rm-dim">${sub}</span></div></div>`;
    const modal = `<b style="font-size:15px" ${id("form.title")}>New room on «Engineering»</b>
<div class="rm-field" ${id("name")}><span class="rm-dim">Name</span><div class="rm-input" style="margin:0;color:#e8eaed">Ideas</div></div>
<div class="rm-field"><span class="rm-dim">Icon — one per room, greyed = already used</span>${grid}</div>
<div class="rm-field"><span class="rm-dim">Kind</span><div class="rm-cols2">${opt("shared", true, "users-three", "Shared", "anyone on the floor drops in")}${opt("personal", false, "user", "Personal", "yours; others knock")}</div></div>
<div class="rm-field" ${id("access")}><span class="rm-dim">Who may enter</span><div class="rm-dim">☑ Floor members · ☐ Whole space · ☐ Guests by link (lobby)</div></div>
<div class="rm-ctrl" style="justify-content:flex-end"><span class="rm-btn" ${id("cancel")}>Cancel</span><span class="rm-btn pri" ${id("save")}>Create room</span></div>`;
    return d.parts.shell({ title: "Floor «Engineering» — new room", active: "floor.dev.new", body: `<div class="rm-dim">The floor plan stays behind the dialog.</div>`, modal });
}
